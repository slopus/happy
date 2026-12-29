//! The preamble of widget scripts (`clients/widget-core/README.md`): the component classes, `ui`
//! and the timers, in Monty. The server serves it, and clients run it before each script, so it
//! changes without an app release. `widget/generate.py` writes it from the component catalog.
//!
//! Apps already released call into it, so these keep their names, arguments and results forever:
//! `_begin(tree, now)`, `_main()`, `_frame()`, `_tap(handler, now)`, `_tick(now)` and
//! `_attributes()`; a tap's action stays the `tool` `widget.tap` with `{handler}`. It may only use
//! what the oldest supported app's interpreter runs, and only make trees its compiler knows.

/// What runs before every script.
pub const PREAMBLE: &str = include_str!("../widget/preamble.py");
/// The types a script is checked against, those of [`PREAMBLE`].
pub const STUB: &str = include_str!("../widget/preamble.pyi");

/// The base styles of a widget's web pages (`docs/widgets.md`, Web pages), served and kept by its
/// hash as [`PREAMBLE`] is: clients draw `<!doctype html><style>`, this, `</style>`, then the page.
///
/// Every page already written is drawn with the newest one and may rely on all it holds, so it is
/// only added to: a variable, a class or a rule stays as it is. All of it is in `@layer happy`,
/// so a page's own rules always win.
pub const PAGE_STYLE: &str = include_str!("../widget/page.css");

#[cfg(test)]
mod tests {
    use super::PAGE_STYLE;

    #[test]
    fn the_page_style_is_one_layer_that_stays_inside_its_element() {
        let rules = PAGE_STYLE.split_once("*/").unwrap().1.trim();
        assert!(rules.starts_with("@layer happy {") && rules.ends_with('}'));
        assert!(!PAGE_STYLE.contains('<') && !PAGE_STYLE.contains("url("));
        for kept in ["--happy-font:", "--happy-mono:"] {
            assert!(PAGE_STYLE.contains(kept), "{kept}");
        }
    }
}
