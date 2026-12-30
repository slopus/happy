//! iOS and Android: each widget runs on a thread of its own, which also keeps its timers.

use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::Arc;
use std::sync::mpsc::{RecvTimeoutError, Sender, channel};
use std::time::{Duration, Instant};

use crate::{Frame, Widget, files};

/// Room for deeply nested scripts: a phone's default thread stack is 512 KiB, and running out
/// of stack ends the whole app.
const STACK: usize = 8 * 1024 * 1024;

/// Told what to draw, always on the widget's own thread: hop to the main one.
#[uniffi::export(with_foreign)]
pub trait WidgetListener: Send + Sync {
    /// A new render document, as JSON, and the sidebar's own when the card differs there. With
    /// no `sidebar`, `render` is drawn there too, whatever came before.
    fn on_render(&self, render: String, sidebar: Option<String>);
    /// The script failed. The last render stands; a script that fails to start never had one.
    fn on_error(&self, message: String);
}

enum Message {
    Tap(i64),
    Paused(bool),
    Close,
}

/// A running script. Closing or dropping it ends its thread.
#[derive(uniffi::Object)]
pub struct WidgetThread {
    to: Sender<Message>,
}

#[uniffi::export]
impl WidgetThread {
    /// Starts `code` on a new thread, after `preamble`, whose hash the caller has checked. `ui` is the server's authoring root node as JSON, or
    /// `None` for a script whose `main()` makes the tree; `files` maps `src` to
    /// the file it names, `{file, mimeType, width, height, thumbhash, animated}`.
    #[uniffi::constructor]
    pub fn start(
        preamble: String,
        code: String,
        ui: Option<String>,
        files: Option<String>,
        listener: Arc<dyn WidgetListener>,
    ) -> Arc<Self> {
        let (to, from) = channel();
        let told = Arc::clone(&listener);
        let spawned = std::thread::Builder::new()
            .name("happy-widget".to_owned())
            .stack_size(STACK)
            .spawn(move || {
                let ran = catch_unwind(AssertUnwindSafe(|| {
                    run(&preamble, &code, ui, files, &from, &*told)
                }));
                if ran.is_err() {
                    told.on_error("the interpreter failed".to_owned());
                }
            });
        if let Err(e) = spawned {
            listener.on_error(e.to_string());
        }
        Arc::new(Self { to })
    }

    /// A tap on the button whose `widget.tap` action names `handler`.
    pub fn tap(&self, handler: i64) {
        let _ = self.to.send(Message::Tap(handler));
    }

    /// Holds the timers while the widget is off screen; its state is kept.
    pub fn set_paused(&self, paused: bool) {
        let _ = self.to.send(Message::Paused(paused));
    }

    /// Ends the script and its thread.
    pub fn close(&self) {
        let _ = self.to.send(Message::Close);
    }
}

impl Drop for WidgetThread {
    fn drop(&mut self) {
        self.close();
    }
}

fn run(
    preamble: &str,
    code: &str,
    ui: Option<String>,
    held: Option<String>,
    from: &std::sync::mpsc::Receiver<Message>,
    listener: &dyn WidgetListener,
) {
    let clock = Instant::now();
    let now = || clock.elapsed().as_secs_f64() * 1000.0;
    let mut due = None;
    let show = |result: Result<Frame, String>, due: &mut Option<f64>| match result {
        Ok(frame) => {
            *due = frame.due;
            if let Some(render) = frame.render {
                listener.on_render(render, frame.sidebar);
            }
        }
        // A failing script stops ticking, so it cannot fail forever; a tap may still run.
        Err(message) => {
            *due = None;
            listener.on_error(message);
        }
    };
    let begun = files(held.as_deref())
        .and_then(|files| Widget::start(preamble, code, ui.as_deref(), files, now()));
    let mut widget = match begun {
        Ok((widget, frame)) => {
            show(Ok(frame), &mut due);
            widget
        }
        Err(message) => return listener.on_error(message),
    };
    let mut paused = false;
    loop {
        let message = match due.filter(|_| !paused) {
            None => from.recv().map_err(|_| RecvTimeoutError::Disconnected),
            Some(at) => from.recv_timeout(Duration::from_secs_f64((at - now()).max(0.0) / 1000.0)),
        };
        match message {
            Ok(Message::Tap(handler)) => show(widget.tap(handler, now()), &mut due),
            Ok(Message::Paused(to)) => paused = to,
            Err(RecvTimeoutError::Timeout) => show(widget.tick(now()), &mut due),
            Ok(Message::Close) | Err(RecvTimeoutError::Disconnected) => return,
        }
    }
}
