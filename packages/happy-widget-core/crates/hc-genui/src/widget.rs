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
