//! The two catalogs, read from the spec in `docs/genui/` at build time: the authoring components
//! a model writes and the render primitives a client draws, with their limits.

use std::collections::HashMap;
use std::sync::LazyLock;

use crate::json::{self, Json, Object};
use crate::schema::{Prop, Schema};

const AUTHORING: &str = include_str!("../../../docs/genui/catalog.json");
const RENDER: &str = include_str!("../../../docs/genui/render/catalog.json");

/// A list of nodes a component takes beside its props.
#[derive(Clone, Debug)]
pub struct Slot {
    pub name: String,
    /// The types it allows; any when `None`.
    pub allowed: Option<Vec<String>>,
    pub max: Option<usize>,
}

/// What a validator needs to know about one component or primitive.
#[derive(Clone, Debug)]
pub struct Component {
    /// The props as one closed object.
    pub props: Schema,
    /// Whether it takes `children`.
    pub children: bool,
    /// The slots it takes, in catalog order.
    pub slots: Vec<Slot>,
}

impl Component {
    pub fn slot(&self, name: &str) -> Option<&Slot> {
        self.slots.iter().find(|s| s.name == name)
    }
}

pub struct Limits {
    pub max_elements: usize,
    pub max_depth: usize,
    pub max_document_bytes: usize,
}

pub struct Catalog {
    pub components: HashMap<String, Component>,
    pub limits: Limits,
}

pub struct RenderCatalog {
    pub primitives: HashMap<String, Component>,
    pub viewer_item: Schema,
    pub limits: Limits,
}

fn read(text: &str) -> Object {
    match json::parse(text) {
        Ok(Json::Object(o)) => o,
        _ => panic!("a Gen UI catalog in docs/genui is not a JSON object"),
    }
}

fn limit(limits: &Json, key: &str) -> usize {
    limits.get(key).and_then(Json::as_f64).unwrap_or(0.0) as usize
}

/// The schema for one catalog type, with the catalog's definitions written in place.
fn schema_of(ty: &Json, definitions: &Object) -> Schema {
    match ty {
        Json::String(name) => match name.as_str() {
            "string" | "markdown" => Schema::String,
            "number" => Schema::Number,
            "boolean" => Schema::Boolean,
            "any" => Schema::Unknown,
            other => schema_of(
                definitions
                    .get(other)
                    .unwrap_or_else(|| panic!("the Gen UI catalog has no type {other}")),
                definitions,
            ),
        },
        Json::Object(o) => {
            if let Some(c) = o.get("const") {
                if *c == Json::Null {
                    Schema::Null
                } else {
                    Schema::Literal(c.clone())
                }
            } else if let Some(Json::Array(values)) = o.get("enum") {
                Schema::union(values.iter().cloned().map(Schema::Literal).collect())
            } else if let Some(items) = o.get("array") {
                Schema::Array {
                    items: Box::new(schema_of(items, definitions)),
                    min: o.get("min").and_then(Json::as_f64).map(|n| n as usize),
                    max: o.get("max").and_then(Json::as_f64).map(|n| n as usize),
                }
            } else if let Some(values) = o.get("map") {
                Schema::Record(Box::new(schema_of(values, definitions)))
            } else if let Some(Json::Array(alternatives)) = o.get("oneOf") {
                Schema::union(
                    alternatives
                        .iter()
                        .map(|a| schema_of(a, definitions))
                        .collect(),
                )
            } else if let Some(Json::Object(props)) = o.get("object") {
                object_schema(props, definitions)
            } else {
                panic!("the Gen UI catalog has a type the validator does not know")
            }
        }
        _ => panic!("the Gen UI catalog has a type the validator does not know"),
    }
}

fn object_schema(props: &Object, definitions: &Object) -> Schema {
    Schema::Object(
        props
            .iter()
            .map(|(name, prop)| Prop {
                name: name.to_owned(),
                schema: schema_of(prop.get("type").unwrap_or(&Json::Null), definitions),
                required: prop.get("required") == Some(&Json::Bool(true)),
            })
            .collect(),
    )
}

fn empty() -> Object {
    Object::new()
}

/// The names of the shared icon set (`docs/genui/icons/`), as the authoring catalog lists them.
pub static ICONS: LazyLock<Vec<String>> = LazyLock::new(|| {
    read(AUTHORING)
        .get("icons")
        .and_then(Json::as_array)
        .map(|names| {
            names
                .iter()
                .filter_map(Json::as_str)
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default()
});

/// The authoring catalog: every component, by type.
pub static CATALOG: LazyLock<Catalog> = LazyLock::new(|| {
    let catalog = read(AUTHORING);
    let definitions = catalog
        .get("definitions")
        .and_then(Json::as_object)
        .cloned()
        .unwrap_or_else(empty);
    let components = catalog
        .get("components")
        .and_then(Json::as_object)
        .cloned()
        .unwrap_or_else(empty)
        .iter()
        .map(|(name, c)| {
            let props = c.get("props").and_then(Json::as_object).cloned();
            let slots = c.get("slots").and_then(Json::as_object).cloned();
            let component = Component {
                props: object_schema(&props.unwrap_or_else(empty), &definitions),
                children: c.get("children") != Some(&Json::Null),
                slots: slots
                    .unwrap_or_else(empty)
                    .iter()
                    .map(|(slot, rule)| Slot {
                        name: slot.to_owned(),
                        allowed: rule.get("allowed").and_then(Json::as_array).map(|a| {
                            a.iter()
                                .filter_map(Json::as_str)
                                .map(str::to_owned)
                                .collect()
                        }),
                        max: rule.get("max").and_then(Json::as_f64).map(|n| n as usize),
                    })
                    .collect(),
            };
            (name.to_owned(), component)
        })
        .collect();
    let limits = catalog.get("limits").cloned().unwrap_or(Json::Null);
    Catalog {
        components,
        limits: Limits {
            max_elements: limit(&limits, "maxElements"),
            max_depth: limit(&limits, "maxDepth"),
            max_document_bytes: limit(&limits, "maxDocumentBytes"),
        },
    }
});

/// The render catalog: every primitive, by type.
pub static RENDER_CATALOG: LazyLock<RenderCatalog> = LazyLock::new(|| {
    let catalog = read(RENDER);
    let definitions = catalog
        .get("definitions")
        .and_then(Json::as_object)
        .cloned()
        .unwrap_or_else(empty);
    let primitives = catalog
        .get("primitives")
        .and_then(Json::as_object)
        .cloned()
        .unwrap_or_else(empty)
        .iter()
        .map(|(name, p)| {
            let props = p.get("props").and_then(Json::as_object).cloned();
            let slots = p.get("slots").and_then(Json::as_object).cloned();
            let primitive = Component {
                props: object_schema(&props.unwrap_or_else(empty), &definitions),
                children: p.get("children") == Some(&Json::Bool(true)),
                slots: slots
                    .unwrap_or_else(empty)
                    .iter()
                    .map(|(slot, max)| Slot {
                        name: slot.to_owned(),
                        allowed: None,
                        max: max.as_f64().map(|n| n as usize),
                    })
                    .collect(),
            };
            (name.to_owned(), primitive)
        })
        .collect();
    let limits = catalog.get("limits").cloned().unwrap_or(Json::Null);
    RenderCatalog {
        primitives,
        viewer_item: schema_of(
            catalog.get("viewerItem").unwrap_or(&Json::Null),
            &definitions,
        ),
        limits: Limits {
            max_elements: limit(&limits, "maxElements"),
            max_depth: 0,
            max_document_bytes: limit(&limits, "maxDocumentBytes"),
        },
    }
});
