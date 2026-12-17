//! The core's own tokio runtime: two workers drive the relay's sockets, timers and tasks, so a
//! call from the app's threads only enters it to spawn or write.

use std::sync::OnceLock;

fn runtime() -> &'static tokio::runtime::Runtime {
    static RUNTIME: OnceLock<tokio::runtime::Runtime> = OnceLock::new();
    RUNTIME.get_or_init(|| {
        tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .thread_name("happy-calls")
            .enable_all()
            .build()
            .expect("the calls runtime starts")
    })
}

/// Runs `f` inside the runtime, where moq spawns its drivers. A caller already inside one
/// (a test) keeps its own.
pub(crate) fn enter<R>(f: impl FnOnce() -> R) -> R {
    match tokio::runtime::Handle::try_current() {
        Ok(_) => f(),
        Err(_) => {
            let _guard = runtime().enter();
            f()
        }
    }
}
