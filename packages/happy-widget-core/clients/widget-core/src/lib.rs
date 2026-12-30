//! Runs a widget's script on the client (README.md). The script changes a typed component tree;
//! after each entry (start, tap, tick) the tree is validated and compiled by the same compiler
//! the server uses, and the client draws the render document it already knows how to draw.
//!
//! A [`Widget`] is one interpreter and belongs to one thread. It never blocks on the host: it
//! has no network, files, or secrets, and says when it next wants to be woken ([`Frame::due`]).

#[cfg(not(target_arch = "wasm32"))]
mod native;
#[cfg(all(target_arch = "wasm32", target_os = "unknown"))]
mod web;

#[cfg(not(target_arch = "wasm32"))]
pub use native::{WidgetListener, WidgetThread};

#[cfg(not(target_arch = "wasm32"))]
uniffi::setup_scaffolding!();

use std::collections::HashMap;
use std::time::Duration;

use hc_genui::{Image, compile_with_pages, placed, validate_placed_document};
use monty::MontyRepl;
use monty_types::{CompileOptions, MontyObject, PrintWriter, ResourceLimits, ResourceTracker};
use serde_json::Value;

pub const MAX_CODE_BYTES: usize = 64 * 1024;
pub const MAX_PREAMBLE_BYTES: usize = 256 * 1024;
/// The name of the `tool` action a button with `on_tap` compiles to; its input is `{handler}`.
pub const TAP: &str = "widget.tap";

/// What the client draws after an entry.
#[derive(Clone, Debug, PartialEq)]
pub struct Frame {
    /// The render document, or `None` when it is the one already drawn.
    pub render: Option<String>,
    /// The render document for the sidebar, when the card differs there; with none, a new
    /// `render` is drawn there too. Only ever given with `render`.
    pub sidebar: Option<String>,
    /// When to call [`Widget::tick`] next, in the caller's milliseconds; `None` for never.
    pub due: Option<f64>,
}

/// The files a tree may show, by the `src` that names them.
#[derive(Clone, Debug, Default)]
pub struct Files {
    pub images: HashMap<String, Image>,
    /// The page of an `html`, by `src`.
    pub pages: HashMap<String, String>,
}

pub struct Widget {
    repl: MontyRepl,
    files: Files,
    drawn: (String, Option<String>),
}

fn text(e: impl std::fmt::Display) -> String {
    e.to_string()
}

impl Widget {
    /// Starts a script after `preamble`, the helper code the server serves by its hash; the
    /// caller has checked that hash. With `ui`, the authoring root node the server sent, the script begins
    /// with that tree in `ui.root`; without it, its `main()` returns the first tree. `now` is
    /// any monotonic clock in milliseconds, the same for every call.
    pub fn start(
        preamble: &str,
        code: &str,
        ui: Option<&str>,
        files: Files,
        now: f64,
    ) -> Result<(Self, Frame), String> {
        if code.len() > MAX_CODE_BYTES {
            return Err(format!("the script is over {MAX_CODE_BYTES} bytes"));
        }
        if preamble.len() > MAX_PREAMBLE_BYTES {
            return Err(format!("the preamble is over {MAX_PREAMBLE_BYTES} bytes"));
        }
        let limits = ResourceLimits {
            max_feed_duration: Some(Duration::from_millis(250)),
            max_memory: Some(16 * 1024 * 1024),
            max_recursion_depth: 100,
            ..ResourceLimits::default()
        };
        let mut repl = MontyRepl::new(
            "widget.py",
            ResourceTracker::new(limits),
            CompileOptions::default(),
        );
        repl.feed_run(preamble, vec![], PrintWriter::Disabled)
            .map_err(text)?;
        let mut widget = Self {
            repl,
            files,
            drawn: Default::default(),
        };
        let tree = ui.map_or(MontyObject::none(), |s| MontyObject::string(s.to_owned()));
        widget.call("_begin", vec![tree, MontyObject::float(now)])?;
        widget
            .repl
            .feed_run(code, vec![], PrintWriter::Disabled)
            .map_err(text)?;
        if ui.is_none() {
            widget.call("_main", vec![])?;
        }
        let frame = widget.frame()?;
        Ok((widget, frame))
    }

    /// Runs a button's `on_tap`. A handler no longer on screen does nothing.
    pub fn tap(&mut self, handler: i64, now: f64) -> Result<Frame, String> {
        self.call(
            "_tap",
            vec![MontyObject::int(handler), MontyObject::float(now)],
        )?;
        self.frame()
    }

    /// Runs the timers that are due.
    pub fn tick(&mut self, now: f64) -> Result<Frame, String> {
        self.call("_tick", vec![MontyObject::float(now)])?;
        self.frame()
    }

    fn call(&mut self, name: &str, args: Vec<MontyObject>) -> Result<MontyObject, String> {
        self.repl
            .call_function(name, args, PrintWriter::Disabled)
            .map_err(text)
    }

    fn frame(&mut self) -> Result<Frame, String> {
        let out = self.call("_frame", vec![])?;
        self.known_attributes()?;
        let out = out
            .as_ref()
            .as_str()
            .ok_or("the frame is not text")?
            .to_owned();
        let out: Value = serde_json::from_str(&out).map_err(text)?;
        let document =
            validate_placed_document(&out["ui"].to_string()).map_err(|e| e.join("\n"))?;
        let render = self.compile(&document)?;
        let sidebar = placed(&document, "sidebar")?
            .map(|d| self.compile(&d))
            .transpose()?;
        let due = out["due"].as_f64();
        let next = (render, sidebar);
        if next == self.drawn {
            return Ok(Frame {
                render: None,
                sidebar: None,
                due,
            });
        }
        self.drawn.clone_from(&next);
        Ok(Frame {
            render: Some(next.0),
            sidebar: next.1,
            due,
        })
    }

    fn compile(&self, document: &hc_genui::Json) -> Result<String, String> {
        let files = &self.files;
        compile_with_pages(document, &files.images, &files.pages).map(|r| r.stringify())
    }

    /// Refuses a property no component of that kind has, such as `stat.vlaue = "4"`.
    fn known_attributes(&mut self) -> Result<(), String> {
        let nodes = self.call("_attributes", vec![])?;
        for entry in nodes.as_ref().items().unwrap_or_default() {
            let entry = entry.items().unwrap_or_default();
            let [kind, fields, node] = entry.as_slice() else {
                return Err("the tree could not be read".to_owned());
            };
            let fields = fields.items().unwrap_or_default();
            for (name, _) in node.pairs().unwrap_or_default() {
                let name = name.as_str().unwrap_or_default();
                let known =
                    name.starts_with('_') || fields.iter().any(|f| f.as_str() == Some(name));
                if !known {
                    return Err(format!(
                        "{} has no {name:?}",
                        kind.as_str().unwrap_or("component")
                    ));
                }
            }
        }
        Ok(())
    }
}

/// The files a card may show, by `src`: each an entry of the widget's `images` or `pages`, or
/// for a page any object with its `file` and `mimeType: "text/html"`.
fn files(json: Option<&str>) -> Result<Files, String> {
    let mut files = Files::default();
    let Some(json) = json else {
        return Ok(files);
    };
    let all: HashMap<String, Value> = serde_json::from_str(json).map_err(text)?;
    for (src, i) in all {
        let Some(file) = i["file"].as_str().map(str::to_owned) else {
            return Err(format!("the file {src:?} has no `file`"));
        };
        if i["mimeType"] == "text/html" {
            files.pages.insert(src, file);
            continue;
        }
        let side = |k: &str| i[k].as_u64().and_then(|n| u32::try_from(n).ok());
        let (Some(width), Some(height)) = (side("width"), side("height")) else {
            return Err(format!("the picture {src:?} has no size"));
        };
        let image = Image {
            file,
            width,
            height,
            thumbhash: i["thumbhash"].as_str().unwrap_or_default().to_owned(),
            animated: i["animated"] == true,
        };
        files.images.insert(src, image);
    }
    Ok(files)
}
