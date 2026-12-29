//! The form of a render document (`docs/genui/FORMS.md`): its inputs, the elements that send it,
//! and the check of a submission against them. A server reads the form from the card it
//! recorded, never from the client, so a client can neither add an answer nor change a fixed
//! one: it names the element it activated and sends the inputs' answers, and [`Form::check`]
//! returns the answer to record, the element's fixed `values` merged in.

use std::collections::HashSet;

use serde_json::{Map, Value, json};

use crate::validate::{MAX_TEXT, valid_date, valid_decimal};

/// One field of the form, as the compiler resolved it.
#[derive(Clone, Debug, PartialEq)]
pub struct Input {
    /// Its render key.
    pub key: String,
    /// The answer's key.
    pub name: String,
    /// `text`, `multiline`, `email`, `url`, `number`, `date`, `toggle` or `select`.
    pub kind: String,
    pub label: String,
    props: Map<String, Value>,
}

/// An element that sends the form: a `button` or `press` with a `submit` action, or a select
/// that submits on a pick.
#[derive(Clone, Debug, PartialEq)]
pub struct Trigger {
    /// Its render key, what a submission names as its `element`.
    pub key: String,
    /// What it says, when it says something: a button's label, a pressed row's first text.
    pub label: Option<String>,
    /// The fixed answers it adds; none for a pick.
    pub values: Map<String, Value>,
    /// Whether it is a select that submits on a pick, keyed as its input.
    pub pick: bool,
}

/// A document's form: every input and every element that sends it, in document order.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Form {
    pub inputs: Vec<Input>,
    pub triggers: Vec<Trigger>,
}

/// A submission that passed the check: the element that sent it and every answer, by name.
#[derive(Clone, Debug, PartialEq)]
pub struct Answer {
    pub element: String,
    pub values: Map<String, Value>,
}

/// Why an answer to one field, by its name, was refused.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FieldError {
    pub name: String,
    pub message: String,
}

/// Why a submission was refused.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Refused {
    /// The element names nothing that sends the form.
    NoElement,
    /// `values` is not an object.
    NotAnObject,
    /// These fields' answers, each by name.
    Fields(Vec<FieldError>),
}

fn text(props: &Map<String, Value>, key: &str) -> Option<String> {
    props.get(key).and_then(Value::as_str).map(str::to_owned)
}

/// The text of the first `text` element at or below `key`, its spans joined.
fn first_text(
    elements: &Map<String, Value>,
    key: &str,
    seen: &mut HashSet<String>,
) -> Option<String> {
    if !seen.insert(key.to_owned()) {
        return None;
    }
    let element = elements.get(key)?;
    if element["type"] == "text" {
        let spans = element["props"]["spans"].as_array()?;
        return Some(spans.iter().filter_map(|s| s["text"].as_str()).collect());
    }
    children(element)
        .into_iter()
        .find_map(|child| first_text(elements, &child, seen))
}

/// An element's children, then its slots', in order.
fn children(element: &Value) -> Vec<String> {
    let mut out: Vec<String> = element["children"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|c| c.as_str().map(str::to_owned))
        .collect();
    if let Some(slots) = element["slots"].as_object() {
        for ids in slots.values() {
            out.extend(
                ids.as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|c| c.as_str().map(str::to_owned)),
            );
        }
    }
    out
}

impl Form {
    /// The form of a render document, its elements walked from the root; `None` when it has no
    /// input and no `submit` action, so is no form.
    pub fn read(render: &Value) -> Option<Form> {
        let elements = render["elements"].as_object()?;
        let mut form = Form::default();
        let mut stack = vec![render["root"].as_str()?.to_owned()];
        let mut seen = HashSet::new();
        while let Some(key) = stack.pop() {
            if !seen.insert(key.clone()) {
                continue;
            }
            let Some(element) = elements.get(&key) else {
                continue;
            };
            let props = element["props"].as_object().cloned().unwrap_or_default();
            match element["type"].as_str() {
                Some("input") => {
                    let pick = props.get("submitOnPick") == Some(&Value::Bool(true));
                    if let (Some(name), Some(kind)) = (text(&props, "name"), text(&props, "kind")) {
                        if pick {
                            form.triggers.push(Trigger {
                                key: key.clone(),
                                label: None,
                                values: Map::new(),
                                pick,
                            });
                        }
                        form.inputs.push(Input {
                            key: key.clone(),
                            name,
                            kind,
                            label: text(&props, "label").unwrap_or_default(),
                            props,
                        });
                    }
                }
                Some(ty @ ("button" | "press")) if props["action"]["type"] == "submit" => {
                    let label = if ty == "button" {
                        text(&props, "label")
                    } else {
                        first_text(elements, &key, &mut HashSet::new())
                    };
                    form.triggers.push(Trigger {
                        key: key.clone(),
                        label,
                        values: props["action"]["values"]
                            .as_object()
                            .cloned()
                            .unwrap_or_default(),
                        pick: false,
                    });
                }
                _ => {}
            }
            stack.extend(children(element).into_iter().rev());
        }
        (!form.inputs.is_empty() || !form.triggers.is_empty()).then_some(form)
    }

    /// The element that sends the form by `key`.
    pub fn trigger(&self, key: &str) -> Option<&Trigger> {
        self.triggers.iter().find(|t| t.key == key)
    }

    pub fn input(&self, name: &str) -> Option<&Input> {
        self.inputs.iter().find(|i| i.name == name)
    }

    /// Checks a submission sent by the element `element` with the inputs' answers `values`:
    /// every input answered as its kind takes, by name, and nothing else. Returns the answer to
    /// record, empty text as `null` and the element's fixed values merged in, or each field
    /// refused by its name.
    pub fn check(&self, element: &str, values: &Value) -> Result<Answer, Refused> {
        let trigger = self.trigger(element).ok_or(Refused::NoElement)?;
        let given = values.as_object().ok_or(Refused::NotAnObject)?;
        let mut errors = Vec::new();
        let mut answers = Map::new();
        for input in &self.inputs {
            let refuse = |message: &str| FieldError {
                name: input.name.clone(),
                message: message.to_owned(),
            };
            let Some(value) = given.get(&input.name) else {
                errors.push(refuse("No answer was sent for this field."));
                continue;
            };
            match input.answer(value) {
                Ok(answer) => {
                    if trigger.pick
                        && trigger.key == input.key
                        && answer["selected"].as_array().map_or(0, Vec::len) != 1
                    {
                        errors.push(refuse("Pick one option."));
                        continue;
                    }
                    answers.insert(input.name.clone(), answer);
                }
                Err(message) => errors.push(refuse(&message)),
            }
        }
        for name in given.keys() {
            if self.input(name).is_none() {
                errors.push(FieldError {
                    name: name.clone(),
                    message: "The form has no input by this name.".into(),
                });
            }
        }
        if !errors.is_empty() {
            return Err(Refused::Fields(errors));
        }
        for (name, value) in &trigger.values {
            answers.insert(name.clone(), value.clone());
        }
        Ok(Answer {
            element: element.to_owned(),
            values: answers,
        })
    }

    /// One line per answer, for the agent: each input by its label and name, an option by its
    /// label and value, then the element's fixed values by name.
    pub fn describe(&self, values: &Map<String, Value>) -> Vec<String> {
        let mut lines = Vec::new();
        for input in &self.inputs {
            let shown = values
                .get(&input.name)
                .map_or_else(|| "(no answer)".to_owned(), |v| input.shown(v));
            lines.push(format!("- {} ({}): {shown}", input.label, input.name));
        }
        for (name, value) in values {
            if self.input(name).is_none() {
                lines.push(format!("- {name}: {value}"));
            }
        }
        lines
    }
}

impl Input {
    fn number(&self, key: &str) -> Option<f64> {
        self.props.get(key).and_then(Value::as_f64)
    }

    fn required(&self) -> bool {
        self.props.get("required") == Some(&Value::Bool(true))
    }

    /// The answer `value` gives this input, as recorded, or why it is refused.
    fn answer(&self, value: &Value) -> Result<Value, String> {
        match self.kind.as_str() {
            "toggle" => {
                let on = value.as_bool().ok_or("Answer true or false.")?;
                if self.required() && !on {
                    return Err("This must be on.".into());
                }
                Ok(Value::Bool(on))
            }
            "select" => self.selected(value),
            _ => self.text(value),
        }
    }

    fn text(&self, value: &Value) -> Result<Value, String> {
        let typed = match value {
            Value::Null => "",
            Value::String(s) => s.as_str(),
            _ => return Err("Answer with text, or null for no answer.".into()),
        };
        if typed.trim().is_empty() {
            if self.required() {
                return Err("This field is required.".into());
            }
            return Ok(Value::Null);
        }
        let length = typed.chars().count();
        match self.kind.as_str() {
            "number" => {
                let n = typed
                    .trim()
                    .parse::<f64>()
                    .ok()
                    .filter(|_| valid_decimal(typed.trim()))
                    .ok_or("Enter a number.")?;
                if let Some(min) = self.number("min")
                    && n < min
                {
                    return Err(format!("Enter {} or more.", show_number(min)));
                }
                if let Some(max) = self.number("max")
                    && n > max
                {
                    return Err(format!("Enter {} or less.", show_number(max)));
                }
            }
            "date" if !valid_date(typed) => return Err("Pick a date, YYYY-MM-DD.".into()),
            "date" => {}
            kind => {
                let most = self.number("maxLength").map_or(MAX_TEXT, |m| m as usize);
                if length > most {
                    return Err(format!("At most {most} characters."));
                }
                if let Some(least) = self.number("minLength")
                    && length < least as usize
                {
                    return Err(format!("At least {least} characters."));
                }
                if kind == "email" && !email(typed) {
                    return Err("Enter an email address.".into());
                }
                if kind == "url" && !web_address(typed) {
                    return Err("Enter a web address starting with https:// or http://.".into());
                }
            }
        }
        Ok(Value::String(typed.to_owned()))
    }

    fn selected(&self, value: &Value) -> Result<Value, String> {
        let shape = "Answer with {\"selected\": [values], \"other\": text or null}.";
        let object = value.as_object().ok_or(shape)?;
        if object.keys().any(|k| k != "selected" && k != "other") {
            return Err(shape.into());
        }
        let selected = match object.get("selected") {
            None => Vec::new(),
            Some(list) => list
                .as_array()
                .ok_or(shape)?
                .iter()
                .map(|v| v.as_str().map(str::to_owned).ok_or(shape))
                .collect::<Result<Vec<_>, _>>()?,
        };
        let options: Vec<&str> = self.props["options"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|o| o["value"].as_str())
            .collect();
        let mut picked = HashSet::new();
        for value in &selected {
            if !options.contains(&value.as_str()) {
                return Err(format!("{value:?} is not one of the options."));
            }
            if !picked.insert(value.as_str()) {
                return Err(format!("{value:?} is picked twice."));
            }
        }
        let other = match object.get("other") {
            None | Some(Value::Null) => None,
            Some(Value::String(s)) if s.trim().is_empty() => None,
            Some(Value::String(s)) => Some(s.clone()),
            Some(_) => return Err(shape.into()),
        };
        if other.is_some() && self.props.get("other").is_none() {
            return Err("This field takes no answer of your own.".into());
        }
        if other.as_ref().is_some_and(|o| o.chars().count() > MAX_TEXT) {
            return Err(format!("At most {MAX_TEXT} characters."));
        }
        let count = selected.len() + usize::from(other.is_some());
        let multiple = self.props.get("multiple") == Some(&Value::Bool(true));
        if !multiple && count > 1 {
            return Err("Pick one answer.".into());
        }
        if self.required() && count == 0 {
            return Err("This field is required.".into());
        }
        // An optional select left unanswered owes no minimum; a required one is refused above.
        if count > 0
            && let Some(min) = self.number("min")
            && (count as f64) < min
        {
            return Err(format!("Pick at least {}.", show_number(min)));
        }
        if let Some(max) = self.number("max")
            && count as f64 > max
        {
            return Err(format!("Pick at most {}.", show_number(max)));
        }
        Ok(json!({ "selected": selected, "other": other }))
    }

    /// An answer in words: text as written, a toggle as yes or no, options by label and value.
    fn shown(&self, value: &Value) -> String {
        match self.kind.as_str() {
            "toggle" => match value.as_bool() {
                Some(true) => "yes".into(),
                Some(false) => "no".into(),
                None => value.to_string(),
            },
            "select" => {
                let mut parts: Vec<String> = value["selected"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                    .map(|picked| {
                        let label = self.props["options"]
                            .as_array()
                            .into_iter()
                            .flatten()
                            .find(|o| o["value"] == picked)
                            .and_then(|o| o["label"].as_str())
                            .unwrap_or(picked);
                        format!("{label} ({picked})")
                    })
                    .collect();
                if let Some(other) = value["other"].as_str() {
                    let label = self.props["other"]["label"].as_str().unwrap_or("Other");
                    parts.push(format!("{label}: {}", Value::from(other)));
                }
                if parts.is_empty() {
                    "(no answer)".into()
                } else {
                    parts.join(", ")
                }
            }
            _ => match value {
                Value::Null => "(no answer)".into(),
                other => other.to_string(),
            },
        }
    }
}

fn show_number(n: f64) -> String {
    crate::json::number_text(n)
}

/// An address with one `@`, something before it, and a dotted domain after it, without spaces.
fn email(text: &str) -> bool {
    let Some((local, domain)) = text.split_once('@') else {
        return false;
    };
    !local.is_empty()
        && !domain.contains('@')
        && domain.contains('.')
        && !domain.starts_with('.')
        && !domain.ends_with('.')
        && !text.chars().any(char::is_whitespace)
}

/// An `http` or `https` URL with a host.
fn web_address(text: &str) -> bool {
    url::Url::parse(text)
        .is_ok_and(|u| matches!(u.scheme(), "http" | "https") && u.host_str().is_some())
}
