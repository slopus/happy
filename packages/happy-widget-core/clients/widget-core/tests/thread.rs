use happy_widget_core::{WidgetListener, WidgetThread};
use hc_genui::widget::PREAMBLE;
use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Mutex};
use std::time::Duration;

struct Tell(Mutex<Sender<Result<String, String>>>);
impl WidgetListener for Tell {
    fn on_render(&self, r: String, _: Option<String>) {
        let _ = self.0.lock().unwrap().send(Ok(r));
    }
    fn on_error(&self, m: String) {
        let _ = self.0.lock().unwrap().send(Err(m));
    }
}
const TICKER: &str = "t = Text(text='0')\ndef step() -> None:\n    t.text += '!'\ndef main() -> Component:\n    ui.every(0.1, step)\n    return t\n";

#[test]
fn a_widget_ticks_on_its_own_thread_until_paused_or_closed() {
    let (to, from) = channel();
    let w = WidgetThread::start(
        PREAMBLE.to_owned(),
        TICKER.to_owned(),
        None,
        None,
        Arc::new(Tell(Mutex::new(to))),
    );
    let next = || from.recv_timeout(Duration::from_secs(5)).unwrap().unwrap();
    next();
    assert!(next().contains("0!"));
    w.set_paused(true);
    std::thread::sleep(Duration::from_millis(150));
    while from.try_recv().is_ok() {}
    assert!(
        from.recv_timeout(Duration::from_millis(400)).is_err(),
        "it ticked while paused"
    );
    w.set_paused(false);
    next();
    w.close();
    while let Ok(r) = from.recv_timeout(Duration::from_secs(5)) {
        r.unwrap();
    }
    assert!(
        matches!(
            from.try_recv(),
            Err(std::sync::mpsc::TryRecvError::Disconnected)
        ),
        "the thread is still there"
    );
}

#[test]
fn deep_recursion_is_an_error_not_a_crash() {
    let (to, from) = channel();
    let code = "def f(n):\n    return f(n + 1)\nf(0)".to_owned();
    let _w = WidgetThread::start(
        PREAMBLE.to_owned(),
        code,
        None,
        None,
        Arc::new(Tell(Mutex::new(to))),
    );
    assert!(
        from.recv_timeout(Duration::from_secs(5))
            .unwrap()
            .unwrap_err()
            .contains("RecursionError")
    );
}
