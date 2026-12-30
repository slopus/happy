//! The spec's guide for authors: how to write a document (`USAGE.md`) and each component's
//! reference (`components/<type>.md`). A refusal carries the parts it is about, since a cluster
//! model has no copy of the spec to open.

macro_rules! components {
    ($($name:literal),* $(,)?) => {
        /// Every component's reference, by type.
        pub const COMPONENTS: &[(&str, &str)] = &[$((
            $name,
            include_str!(concat!("../../../docs/genui/components/", $name, ".md")),
        )),*];
    };
}

components!(
    "badge",
    "button",
    "callout",
    "card",
    "chart",
    "choices",
    "code",
    "diff",
    "gallery",
    "html",
    "image",
    "keyvalue",
    "list",
    "progress",
    "raw",
    "row",
    "section",
    "select",
    "stack",
    "stat",
    "steps",
    "table",
    "text",
    "textfield",
    "toggle",
);

const USAGE: &str = include_str!("../../../docs/genui/USAGE.md");

/// How to write a document, without its closing pointer to the spec's other files.
pub fn usage() -> &'static str {
    match USAGE.find("Full props and behaviour for each component are in") {
        Some(end) => USAGE[..end].trim_end(),
        None => USAGE.trim_end(),
    }
}

/// The reference of the component `name`.
pub fn component(name: &str) -> Option<&'static str> {
    COMPONENTS
        .iter()
        .find(|(n, _)| *n == name)
        .map(|(_, text)| text.trim_end())
}
