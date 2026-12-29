//! The web: one instance per Web Worker, which is the widget's thread (web/worker.js).

use wasm_bindgen::prelude::*;

use crate::{Frame, Widget, images};

#[wasm_bindgen]
pub struct WebWidget {
    widget: Widget,
    frame: Frame,
}

#[wasm_bindgen]
impl WebWidget {
    #[wasm_bindgen(constructor)]
    pub fn new(
        preamble: &str,
        code: &str,
        ui: Option<String>,
        pictures: Option<String>,
        now: f64,
    ) -> Result<WebWidget, JsError> {
        let (widget, frame) = images(pictures.as_deref())
            .and_then(|images| Widget::start(preamble, code, ui.as_deref(), images, now))
            .map_err(|e| JsError::new(&e))?;
        Ok(Self { widget, frame })
    }
    pub fn tap(&mut self, handler: f64, now: f64) -> Result<(), JsError> {
        #[expect(
            clippy::cast_possible_truncation,
            reason = "a handler is a small whole number"
        )]
        let handler = handler as i64;
        self.frame = self
            .widget
            .tap(handler, now)
            .map_err(|e| JsError::new(&e))?;
        Ok(())
    }
    pub fn tick(&mut self, now: f64) -> Result<(), JsError> {
        self.frame = self.widget.tick(now).map_err(|e| JsError::new(&e))?;
        Ok(())
    }
    /// The new render document, or `undefined` when nothing changed.
    pub fn render(&mut self) -> Option<String> {
        self.frame.render.take()
    }
    /// The sidebar's own render document when the card differs there. Read it with each new
    /// `render()`: `undefined` then means `render` is drawn there too.
    pub fn sidebar(&mut self) -> Option<String> {
        self.frame.sidebar.take()
    }
    /// When to tick next, on `now`'s clock.
    pub fn due(&self) -> Option<f64> {
        self.frame.due
    }
}
