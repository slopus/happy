package com.slopus.happy.testing

import android.graphics.Bitmap
import java.nio.ByteBuffer
import org.robolectric.annotation.GraphicsMode
import org.robolectric.config.ConfigurationRegistry
import org.robolectric.nativeruntime.DefaultNativeRuntimeLoader
import org.robolectric.pluginapi.TestEnvironmentLifecyclePlugin

/**
 * Looks up the native runtime's java.nio classes on the test's main thread
 * before the test runs, so no two threads ever race to look them up first.
 *
 * Robolectric's native runtime (libnativehelper's JniConstants) finds its
 * classes the first time native code needs one, with the JNIEnv in a global
 * that every caller writes before waiting on the one-time lookup. When that
 * first time is a bitmap drawn on a worker ([com.slopus.happy.ui.start.GrainCache]'s
 * grain field) while the main thread draws too, the lookup runs on one thread
 * with the other's JNIEnv, FindClass fails, and the JVM aborts:
 * "JniConstants: Class not found: java/nio/ShortBuffer" (or FloatBuffer).
 * A whole suite hid it, since an earlier test had already looked them up on
 * one thread; a run of one class didn't. The lookup is once per process, so
 * the first test of each worker JVM pays for it (a 1×1 bitmap).
 *
 * Registered in META-INF/services; runs before every test's application
 * state is set up.
 */
class NativeRuntimeWarmup : TestEnvironmentLifecyclePlugin {
    override fun onSetupApplicationState() {
        if (warmed || ConfigurationRegistry.get(GraphicsMode.Mode::class.java) != GraphicsMode.Mode.NATIVE) return
        // Robolectric would load it right after this, for the same mode; loading is once per process.
        DefaultNativeRuntimeLoader.injectAndLoad()
        Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888).run {
            copyPixelsFromBuffer(ByteBuffer.allocate(byteCount))
            recycle()
        }
        warmed = true
    }

    private companion object {
        @Volatile var warmed = false
    }
}
