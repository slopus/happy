package com.slopus.happy.widgets

import android.util.Log
import uniffi.happy_widget_core.WidgetListener
import uniffi.happy_widget_core.WidgetThread

/**
 * [WidgetInterpreter] over the shared Rust core, the one happy-ios and the
 * web run. Its source isn't public: its library is in the app only where the
 * build was given one (`widget-core/README.md`). Without it no script starts,
 * and a widget shows the card its server compiled.
 */
object CoreWidgetInterpreter : WidgetInterpreter {
    private const val TAG = "Widgets"

    private val available: Boolean by lazy {
        try {
            System.loadLibrary("happy_widget_core")
            true
        } catch (e: UnsatisfiedLinkError) {
            Log.w(TAG, "The widget core isn't in this build", e)
            false
        }
    }

    override fun start(preamble: String, script: WidgetScript, listener: WidgetInterpreter.Listener): WidgetInterpreter.Running {
        check(available) { "The widget core isn't in this build" }
        return Running(WidgetThread.start(preamble, script.code, script.ui, script.images, Listener(listener)))
    }

    private class Running(private val thread: WidgetThread) : WidgetInterpreter.Running {
        override fun tap(handler: Long) = thread.tap(handler)

        override fun setPaused(paused: Boolean) = thread.setPaused(paused)

        override fun close() {
            thread.shutdown()
            thread.destroy()
        }
    }

    private class Listener(private val to: WidgetInterpreter.Listener) : WidgetListener {
        override fun onRender(render: String, sidebar: String?) = to.rendered(render, sidebar)

        override fun onError(message: String) = to.failed(message)
    }
}
