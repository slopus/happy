package com.slopus.happy.ui.widgets

import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.util.Log
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.lifecycleScope
import com.slopus.happy.ui.components.Screen
import com.slopus.happy.ui.components.StackHeader
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.data.WriteSeal
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.widgets.CoreWidgetInterpreter
import com.slopus.happy.widgets.Widget
import com.slopus.happy.widgets.WidgetInterpreter
import com.slopus.happy.widgets.WidgetPreambles
import com.slopus.happy.widgets.WidgetScripts
import com.slopus.happy.widgets.WidgetsState
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject

/**
 * The Widgets page over `assets/widgets/scripts.json`: a snapshot, a snapshot its script
 * changes, one whose chart hides in the sidebar, a script alone, and one that fails. Logs (tag `WidgetScripts`) each script's time from
 * start to its first render, and from a tap to its render and to the frame that draws it.
 *
 * `adb shell am start -n com.slopus.happy.dev/com.slopus.happy.ui.widgets.WidgetScriptsFixturesActivity`,
 * with `--es widgets.places places` for that widget whole and as the sidebar draws it, or
 * `--ei widgets.copies 20` for that many of the script alone instead; then
 * `--es widgets.do update` (a new version of each) or `delete` (of all).
 *
 * Their preamble comes through [WidgetPreambles] from a server in memory, which logs what it is
 * asked: `--es widgets.preamble down`, `corrupt`, `other` (a new hash) or `none` (an older server)
 * at launch, then `--es widgets.do recover` or `deploy` (a new hash under the same versions).
 */
class WidgetScriptsFixturesActivity : ComponentActivity() {
    private val widgets = MutableStateFlow<WidgetsState?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val served = Widget.parseAll(Json.parseToJsonElement(assets.open("widgets/scripts.json").bufferedReader().use { it.readText() }).jsonObject)
        val copies = intent.getIntExtra(COPIES, 0)
        widgets.value = WidgetsState(true, if (copies == 0) served else served.first { it.codeOnly }.let { one -> List(copies) { one.copy(id = "copy-$it", name = "Copy $it") } })
        server = PreambleServer(intent.getStringExtra(PREAMBLE))
        widgets.value = named(widgets.value!!, server.hash)
        val directory = noBackupFilesDir.resolve("widget-fixtures.preambles")
        val preambles = WidgetPreambles(directory, WriteSeal(), server::ask, reread = { widgets.value = named(widgets.value!!, server.hash) }) { message, e -> Log.i(TAG, "$message: $e") }
        val scripts = WidgetScripts(::timed, widgets, preambles::text)
        lifecycleScope.launch { scripts.follow() }
        val host = WidgetHost(widgets, load = { null }, onOpenWeb = {}, scripts = scripts)
        setContent {
            HappyTheme {
                CompositionLocalProvider(LocalWidgetHost provides host) {
                    val shown = widgets.collectAsState().value?.widgets.orEmpty()
                    if (intent.hasExtra(PLACES)) Places(shown.filter { it.id == intent.getStringExtra(PLACES) })
                    else WidgetsScreen(shown, null, { false }, onBack = ::finish)
                }
            }
        }
    }

    private lateinit var server: PreambleServer

    /** What a server's preamble routes answer, over the asset the widget core's build brings (`widget-core/README.md`). */
    private inner class PreambleServer(private var trouble: String?) {
        private var text = runCatching { assets.open("widgets/preamble.py").use { it.readBytes() } }.getOrDefault(ByteArray(0)) +
            (if (trouble == "other") "\n# Another one.\n" else "").toByteArray()
        val hash: String? get() = if (trouble == "none") null else WidgetPreambles.hashOf(text)

        suspend fun ask(path: String): ByteArray {
            Log.i(TAG, "asked for ${path.takeLast(12)}")
            delay(50)
            return when {
                trouble == "down" -> throw java.io.IOException("the server is down")
                trouble == "corrupt" -> text.copyOf(text.size - 1)
                !path.endsWith("/${WidgetPreambles.hashOf(text)}") -> throw AgentApiException(404, "not_found", "No such preamble.")
                else -> text
            }
        }

        fun recover() { trouble = null }

        fun deploy() { text += "\n# Deployed.\n".toByteArray() }
    }

    private fun named(state: WidgetsState, preamble: String?) = state.copy(widgets = state.widgets.map { it.copy(preamble = preamble) })

    /** Each of [widgets] whole, then as the sidebar draws it. */
    @Composable
    private fun Places(widgets: List<Widget>) = Screen(header = { StackHeader("Whole, then sidebar", onBack = ::finish) }) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(28.dp)) {
            for (widget in widgets) for (place in listOf(null, Widget.Place.Sidebar)) WidgetCard(widget, place = place)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val held = widgets.value ?: return
        when (intent.getStringExtra(DO)) {
            "update" -> widgets.value = held.copy(widgets = held.widgets.map { it.copy(version = it.version + "1") })
            "delete" -> widgets.value = held.copy(widgets = emptyList())
            "recover" -> server.recover()
            "deploy" -> { server.deploy(); widgets.value = named(held, server.hash) }
        }
    }

    private fun timed(preamble: String, script: com.slopus.happy.widgets.WidgetScript, listener: WidgetInterpreter.Listener): WidgetInterpreter.Running {
        val started = SystemClock.elapsedRealtimeNanos()
        var tapped = 0L
        var drawn = false
        fun since(from: Long) = "%.1f ms".format((SystemClock.elapsedRealtimeNanos() - from) / 1e6)
        val running = CoreWidgetInterpreter.start(preamble, script, object : WidgetInterpreter.Listener {
            override fun rendered(json: String, sidebar: String?) {
                val tap = tapped
                tapped = 0
                val what = if (!drawn) "start" else if (tap != 0L) "tap" else null
                val from = if (!drawn) started else tap
                drawn = true
                if (what != null) Log.i(TAG, "$what to render ${since(from)}")
                listener.rendered(json, sidebar)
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
        const val PREAMBLE = "widgets.preamble"
        const val PLACES = "widgets.places"
    }
}
