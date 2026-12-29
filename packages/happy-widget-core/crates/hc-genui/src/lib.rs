//! Gen UI: the documents a model writes as JSON and Happy clients draw natively, specified in
//! `docs/genui/`. A model writes a nested authoring document, the entry `index.genui.json`; on
//! every write it is validated against the authoring catalog, its pictures are resolved to
//! measured files of the same version, and it is compiled into a flat render document of
//! primitives, stored beside it as `.genui/render.json`. Clients draw only the render document.
//!
//! This crate is pure: the caller reads the bytes and measures the pictures. Its validator and
//! compiler match Happy Agent's (`packages/happy-agent-modules/sources/impl/genUi/`), reason for
//! reason and byte for byte.

pub mod action;
mod catalog;
mod chart;
pub mod compile;
mod diff;
pub mod form;
pub mod guide;
pub mod json;
mod markdown;
mod place;
mod raw;
mod schema;
pub mod validate;
pub mod widget;

use std::collections::HashMap;

pub use action::{Action, ActionError, HandbookPage, action_at, has_action, has_handbook_apply};
pub use compile::{
    COMPILER_VERSION, Image, ImageSource, compile, compile_with_pages, image_sources, page_sources,
};
pub use json::Json;
pub use place::{PLACES, placed};
pub use validate::{
    describe_errors, is_form, render_limit_errors, validate_document, validate_placed_document,
    validate_render_document,
};

/// Whether `name` is an icon of the shared icon set, such as `check` or `git-branch`. A document
/// may name others, which draw nothing; a field that must draw one checks it here.
pub fn is_icon(name: &str) -> bool {
    catalog::ICONS.iter().any(|icon| icon == name)
}

/// The authoring document's path in a bundle.
pub const ENTRY_PATH: &str = "index.genui.json";
/// Where a version keeps what is derived from its document. Models never see it and nobody
/// writes it; it is compiled again on every change.
pub const DERIVED_FOLDER: &str = ".genui";
/// The render document clients draw.
pub const RENDER_PATH: &str = ".genui/render.json";
/// The largest authoring document, in bytes.
pub const MAX_DOCUMENT_BYTES: u64 = 256 * 1024;
/// The largest page an `html` of a widget's card shows, in bytes.
pub const MAX_PAGE_BYTES: usize = 2 * 1024 * 1024;

/// The picture types an image may name.
pub const PICTURE_TYPES: [&str; 5] = [
    "image/png",
    "image/jpeg",
    "image/webp",
    "image/gif",
    "image/avif",
];

/// Whether a path of a Gen UI bundle is derived data: `.genui` or anything under it.
pub fn is_derived_path(path: &str) -> bool {
    path == DERIVED_FOLDER
        || path
            .strip_prefix(DERIVED_FOLDER)
            .is_some_and(|rest| rest.starts_with('/'))
}

/// A file of the version an image may name, as measured.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Picture {
    pub mime_type: String,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub thumbhash: Option<String>,
    pub animated: bool,
}

/// Reads an entry's bytes as UTF-8 text, a leading byte order mark dropped as a text decoder
/// drops it, and refuses it with every reason unless it is a valid authoring document.
pub fn read_entry(path: &str, bytes: &[u8]) -> Result<Json, String> {
    let bytes = bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes);
    let text = std::str::from_utf8(bytes).map_err(|_| format!("\"{path}\" must be UTF-8 text."))?;
    validate_document(text).map_err(|errors| describe_errors(path, &errors))
}

/// Whether an image `src` names something remote, by its URL scheme.
pub fn is_remote(src: &str) -> bool {
    let Some((scheme, _)) = src.split_once(':') else {
        return false;
    };
    let mut chars = scheme.chars();
    chars.next().is_some_and(|c| c.is_ascii_alphabetic())
        && chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '.' | '-'))
}

/// The stored render document of a valid authoring document whose pictures are files of the
/// same version, found by path with `file`. Refuses, naming each node and prop path, an image
/// that is not a measured picture of the version: remote images are never fetched, so every
/// `src` must be a path relative to the document. Refuses a document whose render document is
/// over the render limits.
pub fn compile_entry(
    document: &Json,
    entry_path: &str,
    file: impl Fn(&str) -> Option<Picture>,
) -> Result<String, String> {
    if is_form(document) {
        return Err(describe_errors(
            entry_path,
            &["document: a stored document holds no form; inputs and submit actions are only for a card the gen_ui tool shows".to_owned()],
        ));
    }
    let mut images: HashMap<String, Image> = HashMap::new();
    let mut errors = Vec::new();
    for source in image_sources(document) {
        if images.contains_key(&source.src) {
            continue;
        }
        let quoted = |s: &str| Json::from(s).stringify();
        if is_remote(&source.src) {
            errors.push(format!(
                "{}: {} is a remote image, and remote images are not fetched; add the picture as a file of the artifact, such as \"assets/photo.jpg\", and use that path",
                source.path,
                quoted(&source.src)
            ));
            continue;
        }
        let mut path = source.src.as_str();
        while let Some(rest) = path.strip_prefix("./") {
            path = rest;
        }
        let found = if is_derived_path(path) {
            None
        } else {
            file(path)
        };
        let Some(picture) = found else {
            errors.push(format!(
                "{}: the artifact has no file {}",
                source.path,
                quoted(path)
            ));
            continue;
        };
        match (picture.width, picture.height, picture.thumbhash) {
            (Some(width), Some(height), Some(thumbhash))
                if PICTURE_TYPES.contains(&picture.mime_type.as_str()) =>
            {
                images.insert(
                    source.src.clone(),
                    Image {
                        file: path.to_owned(),
                        width,
                        height,
                        thumbhash,
                        animated: picture.animated,
                    },
                );
            }
            _ => errors.push(format!(
                "{}: {} is not a PNG, JPEG, WebP, GIF, or AVIF picture that could be decoded",
                source.path,
                quoted(path)
            )),
        }
    }
    if !errors.is_empty() {
        return Err(describe_errors(entry_path, &errors));
    }
    let render = compile(document, &images)?;
    let over = render_limit_errors(&render);
    if !over.is_empty() {
        return Err(describe_errors(entry_path, &over));
    }
    Ok(format!("{}\n", render.stringify()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn derived_paths_are_the_genui_folder_and_below() {
        assert!(is_derived_path(".genui"));
        assert!(is_derived_path(".genui/render.json"));
        assert!(!is_derived_path(".genuine"));
        assert!(!is_derived_path("assets/.genui/x"));
    }

    #[test]
    fn remote_sources_are_told_by_their_scheme() {
        assert!(is_remote("https://x.dev/a.png"));
        assert!(is_remote("data:image/png;base64,AA"));
        assert!(!is_remote("assets/a.png"));
        assert!(!is_remote("./a:b.png"));
        assert!(!is_remote("1x:a.png"));
    }
}
