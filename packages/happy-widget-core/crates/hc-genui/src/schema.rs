//! The value checks behind the validators, and their errors in the order and words Happy Agent
//! reports them: its validator walks a TypeBox schema with `Value.Errors`, and this walks the
//! same shapes the same way, so a document gets the same list of reasons from either.

use std::collections::HashSet;

use crate::json::{Json, Object, number_text};

/// A value type, as the catalogs describe them.
#[derive(Clone, Debug)]
pub enum Schema {
    String,
    Number,
    Boolean,
    Unknown,
    Null,
    Literal(Json),
    Union(Vec<Schema>),
    Array {
        items: Box<Schema>,
        min: Option<usize>,
        max: Option<usize>,
    },
    /// An object whose every value has one type.
    Record(Box<Schema>),
    /// A closed object: its props, in order, and nothing else.
    Object(Vec<Prop>),
}

#[derive(Clone, Debug)]
pub struct Prop {
    pub name: String,
    pub schema: Schema,
    pub required: bool,
}

impl Schema {
    /// One of `variants`; a single variant is that variant itself.
    pub fn union(mut variants: Vec<Schema>) -> Schema {
        if variants.len() == 1 {
            variants.remove(0)
        } else {
            Schema::Union(variants)
        }
    }

    fn is_object(&self) -> bool {
        matches!(self, Schema::Object(_) | Schema::Record(_))
    }

    /// Whether `value` has this type.
    pub fn check(&self, value: &Json) -> bool {
        let mut out = Vec::new();
        visit(self, value, &mut Vec::new(), &mut out);
        out.is_empty()
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Kind {
    Required,
    UnknownProperty,
    Object,
    Array,
    Items,
    String,
    Number,
    Boolean,
    Literal,
    Union,
    Null,
}

struct Problem<'a> {
    kind: Kind,
    schema: &'a Schema,
    path: Vec<String>,
    value: Option<&'a Json>,
}

/// Whether a key is one JavaScript's `/^(.*)$/` matches: one without a line terminator.
fn single_line(key: &str) -> bool {
    !key.contains(['\n', '\r', '\u{2028}', '\u{2029}'])
}

fn visit<'a>(
    schema: &'a Schema,
    value: &'a Json,
    path: &mut Vec<String>,
    out: &mut Vec<Problem<'a>>,
) {
    let mut problem = |kind, schema| {
        out.push(Problem {
            kind,
            schema,
            path: path.clone(),
            value: Some(value),
        })
    };
    match schema {
        Schema::Unknown => {}
        Schema::String if value.as_str().is_none() => problem(Kind::String, schema),
        Schema::Number if !value.as_f64().is_some_and(f64::is_finite) => {
            problem(Kind::Number, schema)
        }
        Schema::Boolean if value.as_bool().is_none() => problem(Kind::Boolean, schema),
        Schema::Null if *value != Json::Null => problem(Kind::Null, schema),
        Schema::Literal(c) if value != c => problem(Kind::Literal, schema),
        Schema::String | Schema::Number | Schema::Boolean | Schema::Null | Schema::Literal(_) => {}
        Schema::Union(variants) => {
            if !variants.iter().any(|v| v.check(value)) {
                problem(Kind::Union, schema);
            }
        }
        Schema::Array { items, min, max } => {
            let Some(list) = value.as_array() else {
                return problem(Kind::Array, schema);
            };
            if min.is_some_and(|m| list.len() < m) {
                problem(Kind::Items, schema);
            }
            if max.is_some_and(|m| list.len() > m) {
                problem(Kind::Items, schema);
            }
            for (i, item) in list.iter().enumerate() {
                path.push(i.to_string());
                visit(items, item, path, out);
                path.pop();
            }
        }
        Schema::Record(values) => {
            let Some(object) = value.as_object() else {
                return problem(Kind::Object, schema);
            };
            for (k, v) in object.iter().filter(|(k, _)| single_line(k)) {
                path.push(k.to_owned());
                visit(values, v, path, out);
                path.pop();
            }
        }
        Schema::Object(props) => {
            let Some(object) = value.as_object() else {
                return problem(Kind::Object, schema);
            };
            for p in props.iter().filter(|p| p.required) {
                if !object.contains_key(&p.name) {
                    path.push(p.name.clone());
                    out.push(Problem {
                        kind: Kind::Required,
                        schema: &p.schema,
                        path: path.clone(),
                        value: None,
                    });
                    path.pop();
                }
            }
            for (k, v) in object.iter() {
                if !props.iter().any(|p| p.name == k) {
                    path.push(k.to_owned());
                    out.push(Problem {
                        kind: Kind::UnknownProperty,
                        schema,
                        path: path.clone(),
                        value: Some(v),
                    });
                    path.pop();
                }
            }
            for p in props {
                if let Some(v) = object.get(&p.name) {
                    path.push(p.name.clone());
                    visit(&p.schema, v, path, out);
                    path.pop();
                }
            }
        }
    }
}

/// `badge.tone` and `items[0].title` under `prefix`, from a path's segments.
pub fn join_path(prefix: &str, segments: &[String]) -> String {
    let mut path = prefix.to_owned();
    for segment in segments {
        if !segment.is_empty() && segment.bytes().all(|b| b.is_ascii_digit()) {
            path.push_str(&format!("[{segment}]"));
        } else if path.is_empty() {
            path.push_str(segment);
        } else {
            path.push('.');
            path.push_str(segment);
        }
    }
    path
}

/// What is wrong with `value` against `schema`, one line per place, under `prefix`.
pub fn describe(schema: &Schema, value: &Json, prefix: &str) -> Vec<String> {
    let mut problems = Vec::new();
    visit(schema, value, &mut Vec::new(), &mut problems);
    let mut lines = Vec::new();
    let mut seen = HashSet::new();
    for p in problems {
        let path = join_path(prefix, &p.path);
        if !seen.insert(path.clone()) {
            continue;
        }
        if p.kind == Kind::Union
            && let Some(value) = p.value
            && let Some(variant) = matching_variant(p.schema, value)
        {
            lines.extend(describe(variant, value, &path));
            continue;
        }
        let at = if path.is_empty() { "document" } else { &path };
        lines.push(format!("{at}: {}", reason(&p)));
    }
    lines
}

/// The one variant of a union a value was evidently meant to be, so its errors can be told
/// precisely: the only object variant for an object, or the one whose `type` it names.
fn matching_variant<'a>(schema: &'a Schema, value: &Json) -> Option<&'a Schema> {
    let Schema::Union(variants) = schema else {
        return None;
    };
    let object: &Object = value.as_object()?;
    let objects: Vec<&Schema> = variants.iter().filter(|v| v.is_object()).collect();
    if objects.len() == 1 {
        return Some(objects[0]);
    }
    let named = object.get("type");
    let matches: Vec<&Schema> = objects
        .into_iter()
        .filter(|v| match v {
            Schema::Object(props) => props.iter().any(|p| {
                p.name == "type" && matches!(&p.schema, Schema::Literal(c) if Some(c) == named)
            }),
            _ => false,
        })
        .collect();
    (matches.len() == 1).then(|| matches[0])
}

fn const_text(value: &Json) -> String {
    match value {
        Json::String(s) => s.clone(),
        Json::Number(n) => number_text(*n),
        other => other.stringify(),
    }
}

fn reason(p: &Problem<'_>) -> String {
    match p.kind {
        Kind::Required => "required".into(),
        Kind::UnknownProperty => "unknown property".into(),
        Kind::Object => "expected object".into(),
        Kind::Array => "expected array".into(),
        Kind::Items => {
            let (min, max) = match p.schema {
                Schema::Array { min, max, .. } => (*min, *max),
                _ => (None, None),
            };
            let len = p.value.and_then(Json::as_array).map_or(0, <[Json]>::len);
            format!(
                "{len} items, allowed {}..{}",
                min.unwrap_or(0),
                max.map_or_else(|| "any".to_owned(), |m| m.to_string())
            )
        }
        Kind::String => "expected string".into(),
        Kind::Number => "expected number".into(),
        Kind::Boolean => "expected boolean".into(),
        Kind::Literal => match p.schema {
            Schema::Literal(c) => format!("expected {}", c.stringify()),
            _ => "invalid value".into(),
        },
        Kind::Union => match p.schema {
            Schema::Union(variants)
                if !variants.is_empty()
                    && variants.iter().all(|v| matches!(v, Schema::Literal(_))) =>
            {
                let names: Vec<String> = variants
                    .iter()
                    .filter_map(|v| match v {
                        Schema::Literal(c) => Some(const_text(c)),
                        _ => None,
                    })
                    .collect();
                format!(
                    "{} is not one of {}",
                    p.value
                        .map_or_else(|| "undefined".to_owned(), Json::stringify),
                    names.join(", ")
                )
            }
            _ => "matches none of the allowed shapes".into(),
        },
        Kind::Null => "invalid value".into(),
    }
}
