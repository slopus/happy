//! The `raw` component: render primitives written by the author as one nested tree, checked
//! against the render catalog and passed through with keys the compiler gives them
//! (`docs/genui/components/raw.md`).

use crate::catalog::RENDER_CATALOG;
use crate::json::{Json, Object};
use crate::schema::describe;
use crate::validate::action_errors;

/// The most elements one `raw` node holds.
pub const MAX_ELEMENTS: usize = 400;
/// The deepest a `raw` tree nests, its root at 1.
pub const MAX_DEPTH: usize = 16;

/// The keys of a nested render element.
const ELEMENT_KEYS: [&str; 4] = ["type", "props", "children", "slots"];
/// The props of an `image` the server fills in from the picture it names.
const MEASURED: [&str; 3] = ["width", "height", "thumbhash"];

/// Every reason the tree `root` of the `raw` node at `at` is not one the render catalog allows,
/// each named by its path, such as `root<raw>.root<box>.children[0]<text>.props.role`.
pub(crate) fn errors(root: &Json, at: &str) -> Vec<String> {
    let mut check = Check {
        errors: Vec::new(),
        count: 0,
    };
    check.element(root, &format!("{at}.root"), 1);
    if check.count > MAX_ELEMENTS {
        check
            .errors
            .push(format!("{at}.root: more than {MAX_ELEMENTS} elements"));
    }
    check.errors
}

struct Check {
    errors: Vec<String>,
    count: usize,
}

impl Check {
    fn element(&mut self, element: &Json, path: &str, depth: usize) {
        let Some(fields) = element.as_object() else {
            self.errors
                .push(format!("{path}: expected a render element object"));
            return;
        };
        let ty = fields.get("type");
        let Some((name, primitive)) = ty
            .and_then(Json::as_str)
            .and_then(|t| RENDER_CATALOG.primitives.get(t).map(|p| (t, p)))
        else {
            self.errors.push(format!(
                "{path}: unknown render primitive {}",
                ty.map_or_else(|| "undefined".to_owned(), Json::stringify)
            ));
            return;
        };
        let at = format!("{path}<{name}>");
        self.count += 1;
        // An input's props are resolved by the compiler from its component, never written.
        if name == "input" {
            self.errors.push(format!(
                "{at}: write a form's fields as textfield, toggle and select components, not raw"
            ));
            return;
        }
        if name == "html" {
            self.errors
                .push(format!("{at}: write a page as an html component, not raw"));
            return;
        }
        if depth > MAX_DEPTH {
            self.errors
                .push(format!("{at}: nested deeper than {MAX_DEPTH}"));
            return;
        }
        for (key, _) in fields.iter() {
            if !ELEMENT_KEYS.contains(&key) {
                self.errors.push(format!("{at}.{key}: unknown property"));
            }
        }
        let empty = Json::Object(Object::new());
        let props = fields.get("props").unwrap_or(&empty);
        let checked = if name == "image" {
            self.image_props(props, &at)
        } else {
            props.clone()
        };
        self.errors
            .extend(describe(&primitive.props, &checked, &format!("{at}.props")));
        action_errors(&checked, &format!("{at}.props"), &mut self.errors);
        if let Some(children) = fields.get("children") {
            if !primitive.children {
                self.errors.push(format!("{at}: {name} takes no children"));
            } else if let Some(children) = children.as_array() {
                for (i, child) in children.iter().enumerate() {
                    self.element(child, &format!("{at}.children[{i}]"), depth + 1);
                }
            } else {
                self.errors.push(format!("{at}.children: expected array"));
            }
        }
        if let Some(slots) = fields.get("slots") {
            let Some(slots) = slots.as_object() else {
                self.errors.push(format!("{at}.slots: expected object"));
                return;
            };
            for (slot, elements) in slots.iter() {
                let Some(rule) = primitive.slot(slot) else {
                    self.errors
                        .push(format!("{at}.slots.{slot}: {name} has no such slot"));
                    continue;
                };
                let Some(elements) = elements.as_array() else {
                    self.errors
                        .push(format!("{at}.slots.{slot}: expected array"));
                    continue;
                };
                if let Some(max) = rule.max
                    && elements.len() > max
                {
                    self.errors
                        .push(format!("{at}.slots.{slot}: at most {max}"));
                }
                for (i, child) in elements.iter().enumerate() {
                    let child_at = format!("{at}.slots.{slot}[{i}]");
                    if let Some(allowed) = &rule.allowed
                        && let Some(t) = child.get("type").and_then(Json::as_str)
                        && !allowed.iter().any(|a| a == t)
                    {
                        self.errors
                            .push(format!("{child_at}: must be one of {}", allowed.join(", ")));
                    }
                    self.element(child, &child_at, depth + 1);
                }
            }
        }
    }

    /// An image's props as the render catalog checks them: the author names the picture in
    /// `file` and the server measures it, so the measured props are refused and stand-ins take
    /// their place. Only the compiler translates the author's `preview` into `viewer`.
    fn image_props(&mut self, props: &Json, at: &str) -> Json {
        let Some(fields) = props.as_object() else {
            return props.clone();
        };
        let mut checked = Object::new();
        for (key, value) in fields.iter() {
            if MEASURED.contains(&key) {
                self.errors.push(format!(
                    "{at}.props.{key}: filled in by the server from the picture; leave it out"
                ));
            } else if key == "viewer" {
                self.errors
                    .push(format!("{at}.props.viewer: not available in raw"));
            } else if key == "preview" {
                if value.as_bool().is_none() {
                    self.errors
                        .push(format!("{at}.props.preview: expected boolean"));
                }
            } else {
                checked.insert(key, value.clone());
            }
        }
        checked.insert("width", Json::Number(1.0));
        checked.insert("height", Json::Number(1.0));
        checked.insert("thumbhash", Json::from(""));
        Json::Object(checked)
    }
}

/// Every picture a valid `raw` tree names, as (prop path, `file`), in document order.
pub(crate) fn images(root: &Json, at: &str) -> Vec<(String, String)> {
    fn visit(element: &Json, path: &str, out: &mut Vec<(String, String)>) {
        let ty = element
            .get("type")
            .and_then(Json::as_str)
            .unwrap_or_default();
        let at = format!("{path}<{ty}>");
        if ty == "image" {
            let file = element
                .get("props")
                .and_then(|p| p.get("file"))
                .and_then(Json::as_str)
                .unwrap_or_default();
            out.push((format!("{at}.props.file"), file.to_owned()));
        }
        for (i, child) in element
            .get("children")
            .and_then(Json::as_array)
            .unwrap_or_default()
            .iter()
            .enumerate()
        {
            visit(child, &format!("{at}.children[{i}]"), out);
        }
        if let Some(slots) = element.get("slots").and_then(Json::as_object) {
            for (slot, elements) in slots.iter() {
                for (i, child) in elements.as_array().unwrap_or_default().iter().enumerate() {
                    visit(child, &format!("{at}.slots.{slot}[{i}]"), out);
                }
            }
        }
    }
    let mut out = Vec::new();
    visit(root, &format!("{at}.root"), &mut out);
    out
}
