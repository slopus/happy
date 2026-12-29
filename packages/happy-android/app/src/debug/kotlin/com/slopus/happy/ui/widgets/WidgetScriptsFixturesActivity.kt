package com.slopus.happy.ui.widgets

import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.util.Log
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.lifecycle.lifecycleScope
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.widgets.CoreWidgetInterpreter
import com.slopus.happy.widgets.Widget
import com.slopus.happy.widgets.WidgetInterpreter
import com.slopus.happy.widgets.WidgetScripts
import com.slopus.happy.widgets.WidgetsState
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject

/**
 * The Widgets page over `assets/widgets/scripts.json`: a snapshot, a snapshot its script
 * changes, a script alone, and one that fails. Logs (tag `WidgetScripts`) each script's time from
 * start to its first render, and from a tap to its render and to the frame that draws it.
 *
 * `adb shell am start -n com.slopus.happy.dev/com.slopus.happy.ui.widgets.WidgetScriptsFixturesActivity`,
 * with `--ei widgets.copies 20` for that many of the script alone instead; then
 * `--es widgets.do update` (a new version of each) or `delete` (of all).
 */
class WidgetScriptsFixturesActivity : ComponentActivity() {
    private val widgets = MutableStateFlow<WidgetsState?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val served = Widget.parseAll(Json.parseToJsonElement(assets.open("widgets/scripts.json").bufferedReader().use { it.readText() }).jsonObject)
        val copies = intent.getIntExtra(COPIES, 0)
        widgets.value = WidgetsState(true, if (copies == 0) served else served.first { it.codeOnly }.let { one -> List(copies) { one.copy(id = "copy-$it", name = "Copy $it") } })
        val scripts = WidgetScripts(::timed, widgets)
        lifecycleScope.launch { scripts.follow() }
        val host = WidgetHost(widgets, load = { null }, onOpenWeb = {}, scripts = scripts)
        setContent {
            HappyTheme {
                CompositionLocalProvider(LocalWidgetHost provides host) {
                    WidgetsScreen(widgets.collectAsState().value?.widgets.orEmpty(), null, { false }, onBack = ::finish)
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val held = widgets.value ?: return
        when (intent.getStringExtra(DO)) {
            "update" -> widgets.value = held.copy(widgets = held.widgets.map { it.copy(version = it.version + "1") })
            "delete" -> widgets.value = held.copy(widgets = emptyList())
        }
    }

    private fun timed(script: com.slopus.happy.widgets.WidgetScript, listener: WidgetInterpreter.Listener): WidgetInterpreter.Running {
        val started = SystemClock.elapsedRealtimeNanos()
        var tapped = 0L
        var drawn = false
        fun since(from: Long) = "%.1f ms".format((SystemClock.elapsedRealtimeNanos() - from) / 1e6)
        val running = CoreWidgetInterpreter.start(script, object : WidgetInterpreter.Listener {
            override fun rendered(json: String) {
                val tap = tapped
                tapped = 0
                val what = if (!drawn) "start" else if (tap != 0L) "tap" else null
                val from = if (!drawn) started else tap
                drawn = true
                if (what != null) Log.i(TAG, "$what to render ${since(from)}")
                listener.rendered(json)
                if (what != null && Build.VERSION.SDK_INT >= 29) window.decorView.post {
                    window.decorView.viewTreeObserver.registerFrameCommitCallback { Log.i(TAG, "$what to frame ${since(from)}") }
                    window.decorView.invalidate()
                }
            }

            override fun failed(message: String) {
                Log.i(TAG, "failed after ${since(started)}: $message")
                listener.failed(message)
            }
        })
        return object : WidgetInterpreter.Running by running {
            override fun tap(handler: Long) {
                tapped = SystemClock.elapsedRealtimeNanos()
                running.tap(handler)
            }
        }
    }

    private companion object {
        const val TAG = "WidgetScripts"
        const val COPIES = "widgets.copies"
        const val DO = "widgets.do"
    }
}
