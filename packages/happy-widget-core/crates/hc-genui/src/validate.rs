//! Checking documents: an authoring document against the authoring catalog, strictly, with every
//! problem named by its node path; and a render document against the render catalog.

use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

use crate::catalog::{CATALOG, Component, RENDER_CATALOG};
use crate::guide;
use crate::json::{self, Json, Object};
use crate::place;
use crate::schema::{Prop, Schema, describe};

/// The keys of a node that are not its props.
const NODE_KEYS: [&str; 3] = ["type", "id", place::IN];

/// The most reasons one refusal lists; a document with more is far from valid anyway.
const MAX_LISTED_ERRORS: usize = 30;
/// The most component references one refusal carries.
pub const MAX_GUIDES: usize = 3;

fn prop(name: &str, schema: Schema, required: bool) -> Prop {
    Prop {
        name: name.to_owned(),
        schema,
        required,
    }
}

/// An authoring document's outer shape; its nodes are checked one by one by type.
static DOCUMENT: LazyLock<Schema> = LazyLock::new(|| {
    Schema::Object(vec![
        prop("genui", Schema::Literal(Json::Number(1.0)), true),
        prop("fallback", Schema::String, false),
        prop("root", Schema::Unknown, true),
    ])
});

fn strings() -> Schema {
    Schema::Array {
        items: Box::new(Schema::String),
        min: None,
        max: None,
    }
}

/// A render document's outer shape.
static RENDER_DOCUMENT: LazyLock<Schema> = LazyLock::new(|| {
    Schema::Object(vec![
        prop("genuiRender", Schema::Literal(Json::Number(1.0)), true),
        prop("compiler", Schema::String, true),
        prop("fallback", Schema::String, false),
        prop("root", Schema::String, true),
        prop(
            "viewers",
            Schema::Record(Box::new(Schema::Array {
                items: Box::new(RENDER_CATALOG.viewer_item.clone()),
                min: None,
                max: None,
            })),
            false,
        ),
        prop("elements", Schema::Record(Box::new(Schema::Unknown)), true),
    ])
});

/// A render element's shape before its type is known.
static ELEMENT: LazyLock<Schema> = LazyLock::new(|| {
    Schema::Object(vec![
        prop("type", Schema::String, true),
        prop("props", Schema::Unknown, true),
        prop("children", strings(), false),
        prop("slots", Schema::Record(Box::new(strings())), false),
    ])
});

/// A node's optional stable name: 1–64 letters, digits, `_` or `-`.
fn valid_id(id: &Json) -> bool {
    id.as_str().is_some_and(|s| {
        (1..=64).contains(&s.len())
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    })
}

/// The text a JavaScript template literal makes of a value that may be absent.
fn shown(value: Option<&Json>) -> String {
    value.map_or_else(|| "undefined".to_owned(), Json::stringify)
}

/// Checks a Gen UI document against the catalog as strictly as `docs/genui/genui.schema.json`
/// and the rules of `docs/genui/SPEC.md`: every node's type and props, children only on
/// containers, slots only with the types they allow, unique ids, and the node, depth and size
/// limits. Each error names the node it is about by its path from the root and the types along
/// it, such as `root<card>.children[0]<stat>.value: expected string`. A valid document is
/// returned parsed. A node's `in` is refused: only a widget's card is shown in several places
/// ([`validate_placed_document`]).
pub fn validate_document(text: &str) -> Result<Json, Vec<String>> {
    validate(text, false)
}

/// [`validate_document`] of a card that is shown in several places, whose nodes may say in `in`
/// what differs in each ([`crate::placed`]).
pub fn validate_placed_document(text: &str) -> Result<Json, Vec<String>> {
    validate(text, true)
}

fn validate(text: &str, placed: bool) -> Result<Json, Vec<String>> {
    let limits = &CATALOG.limits;
    if text.len() > limits.max_document_bytes {
        return Err(vec![format!(
            "document: larger than {} bytes",
            limits.max_document_bytes
        )]);
    }
    let parsed = json::parse(text).map_err(|e| vec![format!("document: not JSON ({e})")])?;
    if parsed.as_object().is_none() {
        return Err(vec!["document: expected object".into()]);
    }
    let mut walk = Walk {
        errors: describe(&DOCUMENT, &parsed, ""),
        ids: HashSet::new(),
        count: 0,
        placed,
        inputs: Vec::new(),
        submits: Vec::new(),
    };
    if let Some(root) = parsed.get("root") {
        walk.visit(root, "root", 1, None);
    }
    if walk.count > limits.max_elements {
        walk.errors
            .push(format!("document: more than {} nodes", limits.max_elements));
    }
    form_errors(&walk.inputs, &walk.submits, &mut walk.errors);
    if walk.errors.is_empty() {
        Ok(parsed)
    } else {
        Err(walk.errors)
    }
}

/// A list of nodes a component takes: its name, the types it allows, and how many.
type List<'a> = (&'a str, Option<&'a [String]>, Option<usize>);

struct Walk {
    errors: Vec<String>,
    ids: HashSet<String>,
    count: usize,
    /// Whether nodes may take an `in`.
    placed: bool,
    /// The form's inputs, in document order.
    inputs: Vec<Seen>,
    /// The `submit` actions, in document order: where each is, and the names its `values` give.
    submits: Vec<(String, Vec<String>)>,
}

/// An input the walk met: its answer's name, its node path, and whether it is a select that
/// submits on a pick.
struct Seen {
    name: String,
    path: String,
    submit_on_pick: bool,
}

impl Walk {
    fn visit(&mut self, node: &Json, path: &str, depth: usize, allowed: Option<&[String]>) {
        let Some(fields) = node.as_object() else {
            self.errors.push(format!("{path}: expected a node object"));
            return;
        };
        let ty = fields.get("type");
        let Some((name, component)) = ty
            .and_then(Json::as_str)
            .and_then(|t| CATALOG.components.get(t).map(|c| (t, c)))
        else {
            self.errors
                .push(format!("{path}: unknown type {}", shown(ty)));
            return;
        };
        let at = format!("{path}<{name}>");
        if let Some(allowed) = allowed
            && !allowed.iter().any(|a| a == name)
        {
            self.errors
                .push(format!("{at}: must be one of {}", allowed.join(", ")));
        }
        self.count += 1;
        if depth > CATALOG.limits.max_depth {
            self.errors.push(format!(
                "{at}: nested deeper than {}",
                CATALOG.limits.max_depth
            ));
            return;
        }
        if let Some(id) = fields.get("id") {
            if !valid_id(id) {
                self.errors
                    .push(format!("{at}.id: must be 1–64 letters, digits, _ or -"));
            } else if let Some(id) = id.as_str()
                && !self.ids.insert(id.to_owned())
            {
                self.errors.push(format!(
                    "{at}.id: {} is used twice",
                    Json::from(id).stringify()
                ));
            }
        }
        if name == "html" && !self.placed {
            self.errors
                .push(format!("{at}: only a widget's card takes html"));
        }
        if let Some(overrides) = fields.get(place::IN) {
            if self.placed {
                let refused = place::errors(overrides);
                self.errors
                    .extend(refused.into_iter().map(|e| format!("{at}{e}")));
            } else {
                self.errors
                    .push(format!("{at}.in: only a widget's card takes in"));
            }
        }
        let mut lists: Vec<List<'_>> = Vec::new();
        if component.children {
            lists.push(("children", None, None));
        }
        for slot in &component.slots {
            match lists.iter_mut().find(|(n, _, _)| *n == slot.name) {
                Some(entry) => *entry = (entry.0, slot.allowed.as_deref(), slot.max),
                None => lists.push((&slot.name, slot.allowed.as_deref(), slot.max)),
            }
        }
        if fields.contains_key("children") && !component.children {
            self.errors.push(format!("{at}: {name} takes no children"));
        }
        let props: Object = fields
            .iter()
            .filter(|(k, _)| {
                !NODE_KEYS.contains(k) && !lists.iter().any(|(n, _, _)| n == k) && *k != "children"
            })
            .map(|(k, v)| (k, v.clone()))
            .collect();
        let props = Json::Object(props);
        self.errors.extend(describe(&component.props, &props, &at));
        action_errors(&props, &at, &mut self.errors);
        rule_errors(name, &props, &at, &mut self.errors);
        if INPUTS.contains(&name)
            && let Some(input) = props.get("name").and_then(Json::as_str)
        {
            self.inputs.push(Seen {
                name: input.to_owned(),
                path: at.clone(),
                submit_on_pick: name == "select"
                    && props.get("submitOnPick") == Some(&Json::Bool(true)),
            });
        }
        submits(&props, &at, &mut self.submits);
        for (list_name, list_allowed, max) in lists {
            let Some(list) = fields.get(list_name) else {
                continue;
            };
            let Some(items) = list.as_array() else {
                self.errors
                    .push(format!("{at}.{list_name}: expected array"));
                continue;
            };
            if let Some(max) = max
                && items.len() > max
            {
                self.errors.push(format!("{at}.{list_name}: at most {max}"));
            }
            for (i, child) in items.iter().enumerate() {
                self.visit(
                    child,
                    &format!("{at}.{list_name}[{i}]"),
                    depth + 1,
                    list_allowed,
                );
            }
        }
    }
}

/// Whether `value` is a whole number from `min` to `max`.
fn whole(value: &Json, min: f64, max: f64) -> bool {
    value
        .as_f64()
        .is_some_and(|n| n.fract() == 0.0 && (min..=max).contains(&n))
}

/// The lines of a text, a final newline ending the last rather than starting another.
pub(crate) fn line_count(text: &str) -> usize {
    text.strip_suffix('\n').unwrap_or(text).split('\n').count()
}

/// The most lines `before` and `after` of a `diff` each take.
pub(crate) const MAX_DIFF_LINES: usize = 2000;

/// The rules of a component's props that their shapes cannot say: how many labels each kind of
/// chart takes, a diff's two forms, and a `raw` tree against the render catalog.
fn rule_errors(name: &str, props: &Json, at: &str, errors: &mut Vec<String>) {
    match name {
        "chart" => {
            let kind = props.get("kind").and_then(Json::as_str).unwrap_or_default();
            let labels = props
                .get("labels")
                .and_then(Json::as_array)
                .map_or(0, <[Json]>::len);
            let most = match kind {
                "bar" => 36,
                "hbar" | "donut" => 24,
                _ => 120,
            };
            if labels > most {
                errors.push(format!(
                    "{at}.labels: a {kind} chart takes at most {most} labels"
                ));
            }
            let format = props.get("format");
            if let Some(decimals) = format.and_then(|f| f.get("decimals"))
                && !whole(decimals, 0.0, 4.0)
            {
                errors.push(format!(
                    "{at}.format.decimals: must be a whole number from 0 to 4"
                ));
            }
            let bound = |key| props.get(key).and_then(Json::as_f64);
            if let (Some(low), Some(high)) = (bound("yMin"), bound("yMax"))
                && low >= high
            {
                errors.push(format!("{at}.yMin: must be below yMax"));
            }
            if kind == "hbar" {
                if props.get("maxHeight").is_some() {
                    errors.push(format!(
                        "{at}.maxHeight: an hbar chart is as tall as its rows and takes no maxHeight"
                    ));
                }
                let first = props
                    .get("series")
                    .and_then(Json::as_array)
                    .and_then(<[Json]>::first)
                    .and_then(|s| s.get("values"))
                    .and_then(Json::as_array)
                    .unwrap_or_default();
                if let Some(i) = first
                    .iter()
                    .position(|v| v.as_f64().is_some_and(|v| v < 0.0))
                {
                    errors.push(format!(
                        "{at}.series[0].values[{i}]: an hbar chart takes no negative values"
                    ));
                }
                if bound("yMax").is_some_and(|v| v <= 0.0) {
                    errors.push(format!("{at}.yMax: must be above 0 for an hbar chart"));
                }
            }
        }
        "diff" => {
            let has = |key| props.get(key).is_some();
            match (has("diff"), has("before"), has("after")) {
                (true, false, false) | (false, true, true) => {}
                (true, _, _) => errors.push(format!(
                    "{at}: give either diff, or before and after, not both"
                )),
                _ => errors.push(format!("{at}: needs diff, or both before and after")),
            }
            for key in ["before", "after"] {
                if let Some(text) = props.get(key).and_then(Json::as_str)
                    && line_count(text) > MAX_DIFF_LINES
                {
                    errors.push(format!(
                        "{at}.{key}: more than {MAX_DIFF_LINES} lines; give the change as diff"
                    ));
                }
            }
            if let Some(context) = props.get("context")
                && !whole(context, 0.0, 20.0)
            {
                errors.push(format!("{at}.context: must be a whole number from 0 to 20"));
            }
        }
        "raw" => {
            if let Some(root) = props.get("root") {
                errors.extend(crate::raw::errors(root, at));
            }
        }
        "textfield" | "toggle" | "select" => input_errors(name, props, at, errors),
        _ => {}
    }
}

/// The form's input components.
pub(crate) const INPUTS: [&str; 3] = ["textfield", "toggle", "select"];
/// The most inputs one card holds.
pub const MAX_INPUTS: usize = 32;
/// The most characters a text answer takes, and a text field's `maxLength` when it gives none.
pub const MAX_TEXT: usize = 20_000;
/// The most options a `cards` select shows.
const MAX_CARDS: usize = 12;

/// Whether `name` is an answer's key: a lowercase letter, then up to 63 lowercase letters,
/// digits or `_`.
pub(crate) fn valid_name(name: &str) -> bool {
    let mut bytes = name.bytes();
    bytes.next().is_some_and(|b| b.is_ascii_lowercase())
        && name.len() <= 64
        && bytes.all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
}

/// Whether `value` is an option's value: 1–64 letters, digits, `_`, `.`, `:` or `-`.
pub(crate) fn valid_option(value: &str) -> bool {
    (1..=64).contains(&value.len())
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b':' | b'-'))
}

/// Whether `text` is a decimal number as a person types one, such as `-12.5`.
pub(crate) fn valid_decimal(text: &str) -> bool {
    !text.is_empty()
        && text
            .bytes()
            .all(|b| b.is_ascii_digit() || matches!(b, b'.' | b'-' | b'+' | b'e' | b'E'))
        && text.parse::<f64>().is_ok_and(f64::is_finite)
}

/// Whether `text` is a calendar date written `YYYY-MM-DD`.
pub(crate) fn valid_date(text: &str) -> bool {
    let b = text.as_bytes();
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' {
        return false;
    }
    let number = |range: std::ops::Range<usize>| {
        text.get(range)
            .filter(|t| t.bytes().all(|b| b.is_ascii_digit()))
            .and_then(|t| t.parse::<u32>().ok())
    };
    let (Some(year), Some(month), Some(day)) = (number(0..4), number(5..7), number(8..10)) else {
        return false;
    };
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let days = match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if leap => 29,
        2 => 28,
        _ => return false,
    };
    (1..=days).contains(&day)
}

fn chars(text: &str) -> usize {
    text.chars().count()
}

/// The rules of an input's props that their shapes cannot say.
fn input_errors(name: &str, props: &Json, at: &str, errors: &mut Vec<String>) {
    let text = |key: &str| props.get(key).and_then(Json::as_str);
    let longest = |key: &str, most: usize, errors: &mut Vec<String>| {
        if text(key).is_some_and(|t| chars(t) > most) {
            errors.push(format!("{at}.{key}: at most {most} characters"));
        }
    };
    if let Some(answer) = text("name")
        && !valid_name(answer)
    {
        errors.push(format!(
            "{at}.name: must be a lowercase letter, then up to 63 lowercase letters, digits or _"
        ));
    }
    longest("label", 200, errors);
    longest("help", 500, errors);
    longest("placeholder", 200, errors);
    match name {
        "textfield" => {
            let kind = text("kind").unwrap_or("text");
            let measured = !matches!(kind, "number" | "date");
            let length = |key: &str, errors: &mut Vec<String>| {
                let value = props.get(key)?;
                if !measured {
                    errors.push(format!("{at}.{key}: not for a {kind} field"));
                    return None;
                }
                if !whole(value, 0.0, MAX_TEXT as f64) {
                    errors.push(format!(
                        "{at}.{key}: must be a whole number from 0 to {MAX_TEXT}"
                    ));
                    return None;
                }
                value.as_f64()
            };
            let least = length("minLength", errors);
            let most = length("maxLength", errors);
            if let (Some(least), Some(most)) = (least, most)
                && least > most
            {
                errors.push(format!("{at}.minLength: must not be above maxLength"));
            }
            let bound = |key: &str, errors: &mut Vec<String>| {
                let value = props.get(key).and_then(Json::as_f64)?;
                if kind != "number" {
                    errors.push(format!("{at}.{key}: only for a number field"));
                    return None;
                }
                Some(value)
            };
            let low = bound("min", errors);
            let high = bound("max", errors);
            if let (Some(low), Some(high)) = (low, high)
                && low > high
            {
                errors.push(format!("{at}.min: must not be above max"));
            }
            if let Some(default) = text("default") {
                match kind {
                    "number" if !valid_decimal(default) => {
                        errors.push(format!("{at}.default: must be a decimal number"));
                    }
                    "date" if !valid_date(default) => {
                        errors.push(format!("{at}.default: must be a date, YYYY-MM-DD"));
                    }
                    _ if measured && chars(default) > most.map_or(MAX_TEXT, |m| m as usize) => {
                        errors.push(format!("{at}.default: longer than maxLength"));
                    }
                    _ => {}
                }
            }
        }
        "toggle" => longest("description", 500, errors),
        _ => select_errors(props, at, errors),
    }
}

fn select_errors(props: &Json, at: &str, errors: &mut Vec<String>) {
    let options = props
        .get("options")
        .and_then(Json::as_array)
        .unwrap_or_default();
    let mut values = HashSet::new();
    for (i, option) in options.iter().enumerate() {
        let field = |key: &str| option.get(key).and_then(Json::as_str);
        if let Some(value) = field("value") {
            if !valid_option(value) {
                errors.push(format!(
                    "{at}.options[{i}].value: must be 1–64 letters, digits, _, ., : or -"
                ));
            } else if !values.insert(value) {
                errors.push(format!(
                    "{at}.options[{i}].value: {} is used twice",
                    Json::from(value).stringify()
                ));
            }
        }
        if field("label").is_some_and(|t| chars(t) > 200) {
            errors.push(format!("{at}.options[{i}].label: at most 200 characters"));
        }
        if field("description").is_some_and(|t| chars(t) > 500) {
            errors.push(format!(
                "{at}.options[{i}].description: at most 500 characters"
            ));
        }
    }
    let flag = |key: &str| props.get(key) == Some(&Json::Bool(true));
    let multiple = flag("multiple");
    let other = props.get("other");
    if let Some(other) = other {
        for (key, most) in [("label", 200), ("placeholder", 200)] {
            if other
                .get(key)
                .and_then(Json::as_str)
                .is_some_and(|t| chars(t) > most)
            {
                errors.push(format!("{at}.other.{key}: at most {most} characters"));
            }
        }
    }
    let answers = options.len() + usize::from(other.is_some());
    let count = |key: &str, errors: &mut Vec<String>| {
        let value = props.get(key)?;
        if !multiple {
            errors.push(format!("{at}.{key}: only with multiple"));
            return None;
        }
        if !whole(value, 0.0, answers as f64) {
            errors.push(format!(
                "{at}.{key}: must be a whole number from 0 to {answers}, the answers it offers"
            ));
            return None;
        }
        value.as_f64()
    };
    let least = count("min", errors);
    let most = count("max", errors);
    if let (Some(least), Some(most)) = (least, most)
        && least > most
    {
        errors.push(format!("{at}.min: must not be above max"));
    }
    match props.get("layout").and_then(Json::as_str) {
        Some("dropdown") if multiple => errors.push(format!(
            "{at}.layout: a dropdown is single-choice; use list or chips with multiple"
        )),
        Some("cards") if options.len() > MAX_CARDS => errors.push(format!(
            "{at}.options: a cards select takes at most {MAX_CARDS} options"
        )),
        _ => {}
    }
    let defaults: Vec<&Json> = match props.get("default") {
        Some(Json::Array(list)) => list.iter().collect(),
        Some(single) => vec![single],
        None => Vec::new(),
    };
    if !multiple && defaults.len() > 1 {
        errors.push(format!(
            "{at}.default: a single-choice select picks one option at first"
        ));
    }
    for (i, value) in defaults.iter().enumerate() {
        if let Some(value) = value.as_str()
            && !values.contains(value)
        {
            let at = match props.get("default") {
                Some(Json::Array(_)) => format!("{at}.default[{i}]"),
                _ => format!("{at}.default"),
            };
            errors.push(format!(
                "{at}: {} is not one of the options' values",
                Json::from(value).stringify()
            ));
        }
    }
    if flag("submitOnPick") {
        if multiple {
            errors.push(format!(
                "{at}.submitOnPick: only for a single-choice select"
            ));
        }
        if other.is_some() {
            errors.push(format!(
                "{at}.submitOnPick: not with other, whose answer is typed"
            ));
        }
    }
}

/// Every `submit` action in `value`, a node's props, with where it is and the names its `values`
/// give.
fn submits(value: &Json, path: &str, out: &mut Vec<(String, Vec<String>)>) {
    if let Some(items) = value.as_array() {
        for (i, item) in items.iter().enumerate() {
            submits(item, &format!("{path}[{i}]"), out);
        }
        return;
    }
    let Some(fields) = value.as_object() else {
        return;
    };
    for (key, field) in fields.iter() {
        let at = format!("{path}.{key}");
        if key == "action" && field.get("type").and_then(Json::as_str) == Some("submit") {
            let names = field
                .get("values")
                .and_then(Json::as_object)
                .map(|values| values.keys().map(str::to_owned).collect())
                .unwrap_or_default();
            out.push((at.clone(), names));
        }
        submits(field, &at, out);
    }
}

/// The rules of a form as a whole: unique answer names, at most [`MAX_INPUTS`] inputs, fixed
/// answers that are not inputs, and a way to send it.
fn form_errors(inputs: &[Seen], submits: &[(String, Vec<String>)], errors: &mut Vec<String>) {
    let mut names = HashSet::new();
    for input in inputs {
        if !names.insert(input.name.as_str()) {
            errors.push(format!(
                "{}.name: {} is used twice; every input of a card has its own name",
                input.path,
                Json::from(input.name.as_str()).stringify()
            ));
        }
    }
    if inputs.len() > MAX_INPUTS {
        errors.push(format!(
            "document: {} inputs, more than {MAX_INPUTS}",
            inputs.len()
        ));
    }
    for (path, given) in submits {
        for name in given {
            if names.contains(name.as_str()) {
                errors.push(format!(
                    "{path}.values.{name}: an input already has this name"
                ));
            }
        }
    }
    let picks: Vec<&Seen> = inputs.iter().filter(|i| i.submit_on_pick).collect();
    if let Some(pick) = picks.first()
        && inputs.len() > 1
    {
        errors.push(format!(
            "{}.submitOnPick: only when the select is the card's only input",
            pick.path
        ));
    }
    if let Some(first) = inputs.first()
        && submits.is_empty()
        && picks.is_empty()
    {
        errors.push(format!(
            "{}: a form needs a submit action, such as a card button with {{\"type\": \"submit\"}}, unless its only input is a select with submitOnPick",
            first.path
        ));
    }
}

/// Whether an authoring document is a form: it has an input or a `submit` action.
pub fn is_form(document: &Json) -> bool {
    fn visit(value: &Json) -> bool {
        match value {
            Json::Array(items) => items.iter().any(visit),
            Json::Object(fields) => {
                fields
                    .get("type")
                    .and_then(Json::as_str)
                    .is_some_and(|t| INPUTS.contains(&t) || t == "submit" || t == "input")
                    || fields.iter().any(|(_, v)| visit(v))
            }
            _ => false,
        }
    }
    document.get("root").is_some_and(visit)
}

/// The rules of the actions in `value` that their shapes cannot say: an environment
/// `cluster_secret`'s `files` each name one of its `public.variables`, once.
pub(crate) fn action_errors(value: &Json, path: &str, errors: &mut Vec<String>) {
    if let Some(items) = value.as_array() {
        for (i, item) in items.iter().enumerate() {
            action_errors(item, &format!("{path}[{i}]"), errors);
        }
        return;
    }
    let Some(fields) = value.as_object() else {
        return;
    };
    for (key, field) in fields.iter() {
        let at = format!("{path}.{key}");
        if key == "action"
            && field.get("type").and_then(Json::as_str) == Some("cluster_secret")
            && let Some(secret) = field.get("secret")
            && let Some(files) = secret.get("files").and_then(Json::as_array)
        {
            let variables: Vec<&str> = secret
                .get("public")
                .and_then(|p| p.get("variables"))
                .and_then(Json::as_array)
                .unwrap_or_default()
                .iter()
                .filter_map(Json::as_str)
                .collect();
            let mut seen = HashSet::new();
            for (i, name) in files.iter().enumerate() {
                let Some(name) = name.as_str() else {
                    continue;
                };
                let shown = Json::from(name).stringify();
                if !variables.contains(&name) {
                    errors.push(format!(
                        "{at}.secret.files[{i}]: {shown} is not one of public.variables"
                    ));
                } else if !seen.insert(name) {
                    errors.push(format!("{at}.secret.files[{i}]: {shown} is used twice"));
                }
            }
        }
        action_errors(field, &at, errors);
    }
}

/// Checks a render document, which only the compiler writes, against the render catalog: every
/// primitive's props, children and slots, and a tree reached from `root` in which each element
/// has one parent and nothing cycles.
pub fn validate_render_document(value: &Json) -> Vec<String> {
    let mut errors = Vec::new();
    if !RENDER_DOCUMENT.check(value) {
        errors.extend(describe(&RENDER_DOCUMENT, value, ""));
        let elements_ok = value
            .get("elements")
            .is_some_and(|e| Schema::Record(Box::new(Schema::Unknown)).check(e));
        if value.as_object().is_none() || !elements_ok {
            return errors;
        }
    }
    let empty = Object::new();
    let elements = value
        .get("elements")
        .and_then(Json::as_object)
        .unwrap_or(&empty);
    errors.extend(check_tree(
        elements,
        value.get("root"),
        &RENDER_CATALOG.primitives,
    ));
    errors.extend(render_limit_errors(value));
    errors
}

/// Where a render document is over the render catalog's limits, worded for the author of the
/// authoring document it came from.
pub fn render_limit_errors(document: &Json) -> Vec<String> {
    let limits = &RENDER_CATALOG.limits;
    let mut errors = Vec::new();
    let count = document
        .get("elements")
        .and_then(Json::as_object)
        .map_or(0, Object::len);
    if count > limits.max_elements {
        errors.push(format!(
            "document: compiles to {count} render elements, more than {}; show fewer rows or items, or split it into more than one document",
            limits.max_elements
        ));
    }
    let bytes = document.stringify().len() + 1;
    if bytes > limits.max_document_bytes {
        errors.push(format!(
            "document: compiles to {bytes} bytes, more than {}; show less text, or split it into more than one document",
            limits.max_document_bytes
        ));
    }
    errors
}

fn type_of(element: Option<&Json>) -> Option<&str> {
    element?.get("type")?.as_str()
}

/// The rules of a flat render document's elements, by the render catalog.
fn check_tree(
    elements: &Object,
    root: Option<&Json>,
    catalog: &HashMap<String, Component>,
) -> Vec<String> {
    let mut errors = Vec::new();
    let root_key = root.and_then(Json::as_str);
    if let Some(r) = root_key
        && !elements.contains_key(r)
    {
        errors.push("root: must name an element".into());
    }
    let empty = Object::new();
    let mut parents: HashMap<&str, &str> = HashMap::new();
    let mut references: HashMap<&str, Vec<&str>> = HashMap::new();
    for (key, element) in elements.iter() {
        if !ELEMENT.check(element) {
            errors.extend(describe(&ELEMENT, element, key));
            continue;
        }
        let ty = type_of(Some(element)).unwrap_or_default();
        let Some(component) = catalog.get(ty) else {
            errors.push(format!(
                "{key}: unknown type {}",
                Json::from(ty).stringify()
            ));
            continue;
        };
        let props = element.get("props").unwrap_or(&Json::Null);
        let at = format!("{key}.props");
        errors.extend(describe(&component.props, props, &at));
        action_errors(props, &at, &mut errors);
        let mut refs: Vec<&str> = element
            .get("children")
            .and_then(Json::as_array)
            .unwrap_or_default()
            .iter()
            .filter_map(Json::as_str)
            .collect();
        if element.get("children").is_some() && !component.children {
            errors.push(format!("{key}: {ty} takes no children"));
        }
        let slots = element
            .get("slots")
            .and_then(Json::as_object)
            .unwrap_or(&empty);
        for (slot, ids) in slots.iter() {
            let ids: Vec<&str> = ids
                .as_array()
                .unwrap_or_default()
                .iter()
                .filter_map(Json::as_str)
                .collect();
            let Some(rule) = component.slot(slot) else {
                errors.push(format!("{key}.slots.{slot}: unknown slot"));
                continue;
            };
            if let Some(max) = rule.max
                && ids.len() > max
            {
                errors.push(format!("{key}.slots.{slot}: at most {max}"));
            }
            if let Some(allowed) = &rule.allowed {
                for id in &ids {
                    if let Some(t) = type_of(elements.get(id))
                        && !allowed.iter().any(|a| a == t)
                    {
                        errors.push(format!(
                            "{key}.slots.{slot}: {id} must be one of {}",
                            allowed.join(", ")
                        ));
                    }
                }
            }
            refs.extend(ids);
        }
        for r in &refs {
            if !elements.contains_key(r) {
                errors.push(format!(
                    "{key}: references missing element {}",
                    Json::from(*r).stringify()
                ));
                continue;
            }
            if let Some(parent) = parents.get(r) {
                errors.push(format!("{r}: used by both {parent} and {key}"));
            }
            parents.insert(r, key);
        }
        references.insert(key, refs);
    }
    for key in elements.keys() {
        if Some(key) != root_key && !parents.contains_key(key) {
            errors.push(format!("{key}: not reachable from root"));
        }
    }
    if let Some(r) = root_key
        && elements.contains_key(r)
    {
        fn visit<'a>(
            key: &'a str,
            trail: &mut Vec<&'a str>,
            references: &HashMap<&'a str, Vec<&'a str>>,
            elements: &Object,
            errors: &mut Vec<String>,
        ) {
            if trail.contains(&key) {
                errors.push(format!("{key}: cycle"));
                return;
            }
            trail.push(key);
            for r in references.get(key).map(Vec::as_slice).unwrap_or_default() {
                if elements.contains_key(r) {
                    visit(r, trail, references, elements, errors);
                }
            }
            trail.pop();
        }
        visit(r, &mut Vec::new(), &references, elements, &mut errors);
    }
    errors
}

/// A refusal of the Gen UI file at `path` that says what to fix, one reason per line, followed
/// by the reference of each component the reasons name (at most [`MAX_GUIDES`]), or by how to
/// write a document when they name none.
pub fn describe_errors(path: &str, errors: &[String]) -> String {
    let listed = &errors[..errors.len().min(MAX_LISTED_ERRORS)];
    let mut named: Vec<&str> = Vec::new();
    for e in listed {
        // Inside a `raw` tree the names are render primitives, whose reference is `raw`'s.
        let e = e
            .find("<raw>")
            .map_or(e.as_str(), |end| &e[..end + "<raw>".len()]);
        for name in e
            .split('<')
            .skip(1)
            .filter_map(|s| s.split_once('>'))
            .map(|(n, _)| n)
        {
            if !named.contains(&name) && guide::component(name).is_some() {
                named.push(name);
            }
        }
    }
    named.truncate(MAX_GUIDES);
    let follows = if named.is_empty() {
        "how to write a Gen UI document follows"
    } else {
        "the reference of each component they name follows"
    };
    let mut lines = vec![format!(
        "\"{path}\" is not a valid Gen UI document, so nothing was saved. Fix these and write it again; {follows}:"
    )];
    lines.extend(listed.iter().map(|e| format!("- {e}")));
    if errors.len() > MAX_LISTED_ERRORS {
        lines.push(format!("- and {} more", errors.len() - MAX_LISTED_ERRORS));
    }
    let guides: Vec<&str> = if named.is_empty() {
        vec![guide::usage()]
    } else {
        named.iter().filter_map(|n| guide::component(n)).collect()
    };
    let mut text = lines.join("\n");
    for g in guides {
        text.push_str("\n\n");
        text.push_str(g);
    }
    text
}
