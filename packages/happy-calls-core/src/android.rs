//! Android: initializes moq-tokio's platform TLS verifier when the JVM loads the library, so the
//! relay is verified against the OS trust store with no Kotlin setup. Adapted from moq-ffi's
//! `android.rs` (MIT OR Apache-2.0). Best effort: without the app's Context it falls back to
//! the bundled roots.

use std::ffi::c_void;

use jni::sys::{self, JNI_VERSION_1_6, jint};
use jni::{Env, JavaVM, jni_sig, jni_str};

/// Called by the JVM on `System.loadLibrary("happy_calls_core")`.
#[unsafe(no_mangle)]
pub extern "system" fn JNI_OnLoad(vm: *mut sys::JavaVM, _reserved: *mut c_void) -> jint {
    // SAFETY: per the JNI spec the JVM hands `JNI_OnLoad` a valid `JavaVM` pointer.
    let vm = unsafe { JavaVM::from_raw(vm) };
    if let Err(error) = vm.attach_current_thread(platform_tls) {
        tracing::warn!(%error, "the platform TLS verifier could not be initialized; using bundled roots");
    }
    JNI_VERSION_1_6
}

fn platform_tls(env: &mut Env) -> Result<(), Box<dyn std::error::Error>> {
    let app = env
        .call_static_method(
            jni_str!("android/app/ActivityThread"),
            jni_str!("currentApplication"),
            jni_sig!("()Landroid/app/Application;"),
            &[],
        )?
        .l()?;
    if app.is_null() {
        return Err("ActivityThread.currentApplication() returned null".into());
    }
    moq_tokio::tls::init_android(env, app)?;
    Ok(())
}
