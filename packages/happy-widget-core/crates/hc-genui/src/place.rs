//! Where a card is shown, and what its author changes there (`docs/genui/SPEC.md`, Places): a
//! node's `in` names places, such as `sidebar`, each with the props that differ there. The
//! document of a place is made from the author's before it is compiled, so it is laid out as if it
//! had been written that way, and clients only pick which render document to draw.

use std::collections::HashMap;

use crate::compile::{identity, node_keys};
use crate::json::{Json, Object};

/// The key of a node's overrides.
pub(crate) const IN: &str = "in";
const HIDDEN: &str = "hidden";
const LISTS: [&str; 2] = ["children", "actions"];

/// The places a node may name in its `in`.
pub const PLACES: [&str; 1] = ["sidebar"];

/// Why a node's `in` is refused, each reason worded to follow the node's path.
pub(crate) fn errors(overrides: &Json) -> Vec<String> {
    let Some(places) = overrides.as_object() else {
        return vec![
            ".in: expected an object of places, such as {\"sidebar\": {\"hidden\": true}}"
                .to_string(),
        ];
    };
    let mut errors = Vec::new();
    for (place, props) in places.iter() {
        if !PLACES.contains(&place) {
            errors.push(format!(
                ".in.{place}: not a place; `in` takes only {}",
                PLACES.join(", ")
            ));
            continue;
        }
        let Some(props) = props.as_object() else {
            errors.push(format!(".in.{place}: expected object"));
            continue;
        };
        for (name, value) in props.iter() {
            if name != HIDDEN {
                errors.push(format!(
                    ".in.{place}.{name}: cannot differ by place; `in.{place}` takes only hidden"
                ));
            } else if value.as_bool().is_none() {
                errors.push(format!(".in.{place}.{HIDDEN}: expected boolean"));
            }
        }
    }
    errors
}

/// The document to compile for `place`, from a valid document: `None` when nothing in it differs
/// there. What is hidden there is left out, with all it holds, and so is a container left with
/// nothing to show. Every node keeps the key it has in the whole document. Refused when nothing
/// is left to show.
pub fn placed(document: &Json, place: &str) -> Result<Option<Json>, String> {
    let Some(root) = document.get("root") else {
        return Ok(None);
    };
    if !differs(root, place) {
        return Ok(None);
    }
    let root = visible(root, place, &node_keys(document))
        .ok_or_else(|| format!("The card hides everything it shows in the {place}."))?;
    let mut out = document.as_object().cloned().unwrap_or_default();
    out.insert("root", root);
    Ok(Some(Json::Object(out)))
}

fn hidden(node: &Json, place: &str) -> bool {
    node.get(IN)
        .and_then(|i| i.get(place))
        .and_then(|p| p.get(HIDDEN))
        == Some(&Json::Bool(true))
}

fn list<'a>(node: &'a Json, name: &str) -> &'a [Json] {
    node.get(name).and_then(Json::as_array).unwrap_or_default()
}

fn differs(node: &Json, place: &str) -> bool {
    hidden(node, place)
        || LISTS
            .iter()
            .any(|name| list(node, name).iter().any(|n| differs(n, place)))
}

fn visible(node: &Json, place: &str, keys: &HashMap<usize, String>) -> Option<Json> {
    if hidden(node, place) {
        return None;
    }
    let mut out = Object::new();
    let mut emptied = false;
    let mut left = 0;
    for (name, value) in node.as_object()?.iter() {
        if name == IN {
            continue;
        }
        let Some(nodes) = value.as_array().filter(|_| LISTS.contains(&name)) else {
            out.insert(name, value.clone());
            continue;
        };
        let shown: Vec<Json> = nodes
            .iter()
            .filter_map(|n| visible(n, place, keys))
            .collect();
        emptied |= shown.is_empty() && !nodes.is_empty();
        left += shown.len();
        if !shown.is_empty() {
            out.insert(name, Json::Array(shown));
        }
    }
    // A heading over nothing says nothing; a card's header may be all it is there to show.
    let headed = node.get("type").and_then(Json::as_str) == Some("card")
        && ["title", "subtitle", "badge"]
            .iter()
            .any(|p| node.get(p).is_some());
    if emptied && left == 0 && !headed {
        return None;
    }
    if let Some(key) = keys.get(&identity(node)) {
        out.insert("id", Json::from(key.as_str()));
    }
    Some(Json::Object(out))
}
