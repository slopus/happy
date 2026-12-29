package com.slopus.happy.widgets

import androidx.compose.runtime.Immutable
import com.slopus.happy.chat.num
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import com.slopus.happy.genui.Action
import com.slopus.happy.genui.GenUiForms
import com.slopus.happy.genui.GenUiMessage
import com.slopus.happy.genui.RenderDocument
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.mapLatest
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject

/**
 * A widget's `script`: code that runs on this phone and draws the card.
 * With [ui], the authoring tree the server compiled its `render` from, it
 * changes that tree; without, its `main()` makes one. [files] are the
 * pictures and pages it may show, by the `src` it shows each with: its name
 * where it was attached under one, else its `media/<n>`, as [ui] has it.
 * [ui] and [files] are JSON for the interpreter, never read here.
 */
@Immutable
data class WidgetScript(val code: String, val ui: String?, val files: String?) {
    companion object {
        /** The `tool` action a script's button compiles to; its input is `{handler}`. */
        const val TAP = "widget.tap"

        /** The script as the server sends it; null for none, or one that isn't whole. */
        fun parse(value: JsonElement?): WidgetScript? {
            val o = value.obj ?: return null
            val code = o["code"].str?.takeIf { it.isNotBlank() } ?: return null
            val ui = o["ui"].takeIf { it !is JsonNull }
            if (ui != null && ui !is JsonObject) return null
            return WidgetScript(code, ui?.toString(), (o["files"] as? JsonObject)?.toString())
        }

        /** The handler a [TAP] names; null for every other action. */
        fun handler(action: Action): Long? {
            if (action !is Action.Tool || action.name != TAP) return null
            return action.input["handler"].num?.toLong()
        }
    }
}

/** What runs a widget's script: the shared core ([CoreWidgetInterpreter]), or a test's own. */
fun interface WidgetInterpreter {
    /** Starts [script] after [preamble] on a thread of its own; throws where this build has no interpreter. */
    fun start(preamble: String, script: WidgetScript, listener: Listener): Running

    /** Told on the script's own thread. */
    interface Listener {
        /** A new render document, as JSON, and the [sidebar]'s own where the card differs there. */
        fun rendered(json: String, sidebar: String? = null)
        /** It failed; the last render stands. Failing before the first one, it never started. */
        fun failed(message: String)
    }

    interface Running {
        fun tap(handler: Long)
        /** Holds its timers; its state is kept. */
        fun setPaused(paused: Boolean)
        /** Ends it and its thread. */
        fun close()
    }
}

/**
 * One widget's script, shared by every place that shows the widget: it
 * starts when the first does ([show]), once its server's preamble is on the
 * phone, and is paused while none does. A new preamble never restarts it; one
 * that failed before it drew anything starts again on a new preamble alone.
 */
class WidgetRun internal constructor(
    private val script: WidgetScript,
    /** The hash of the preamble the server names now; null for none. */
    private val hashes: Flow<String?>,
    /** The preamble a hash names, however long that takes. */
    private val preamble: suspend (hash: String) -> String,
    private val pictures: Set<String>,
    private val interpreter: WidgetInterpreter,
    /** Runs one thing at a time, in order: all that touches the script goes through it, never the main thread. */
    private val control: CoroutineScope,
    private val log: (String, Throwable?) -> Unit,
) : WidgetInterpreter.Listener {
    /**
     * [document] is its last render, null before the first, and [sidebar] that render's own for the
     * sidebar, where it has one; [failed] where the last thing it did was an error.
     */
    @Immutable
    data class State(val document: RenderDocument? = null, val sidebar: RenderDocument? = null, val failed: Boolean = false) {
        /** What [place] draws: the whole card, unless the place has its own. */
        fun document(place: Widget.Place?): RenderDocument? = if (place == Widget.Place.Sidebar) sidebar ?: document else document
    }

    private val stateFlow = MutableStateFlow(State())
    val state: StateFlow<State> = stateFlow.asStateFlow()

    // These are control's alone, but closed, which the script's thread reads.
    private var running: WidgetInterpreter.Running? = null
    /** Waits for the preamble, while a place shows it. */
    private var starting: Job? = null
    private var startedWith: String? = null
    private var failedWith: String? = null
    private var places = 0
    @Volatile private var closed = false

    /** One more place shows it. */
    fun show() = inOrder {
        if (++places > 1 || closed) return@inOrder
        if (running != null) running?.setPaused(false) else start()
    }

    /** That place no longer does: off screen, gone, or the app in the background. */
    fun hide() = inOrder {
        if (--places > 0) return@inOrder
        starting?.cancel()
        running?.setPaused(true)
    }

    fun tap(handler: Long) = inOrder { running?.tap(handler) }

    internal fun close() = inOrder {
        closed = true
        stop()
    }

    override fun rendered(json: String, sidebar: String?) {
        if (closed) return
        val document = read(json) ?: return failed("a render that can't be drawn")
        // As the server's: a sidebar's card that can't be read leaves it the whole one.
        stateFlow.value = State(document, sidebar?.let(::read))
    }

    private fun read(json: String): RenderDocument? =
        runCatching { GenUiMessage.document(Json.parseToJsonElement(json), pictures) }.getOrNull()?.takeIf { it.drawable && !GenUiForms.isForm(it) }

    override fun failed(message: String) = failed(message, null)

    private fun failed(message: String, cause: Throwable?) {
        if (closed) return
        log("A widget's script failed: $message", cause)
        stateFlow.update { it.copy(failed = true) }
        // It never started, so its thread has ended: only another preamble may do better.
        if (stateFlow.value.document == null) inOrder {
            stop()
            failedWith = startedWith
            if (places > 0 && !closed) start()
        }
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    private fun start() {
        starting = control.launch {
            val (hash, text) = hashes.distinctUntilChanged().filter { it == null || it != failedWith }.mapLatest { hash ->
                // An older server's: no script of it can start.
                stateFlow.value = State(failed = hash == null)
                hash?.let { it to preamble(it) }
            }.filterNotNull().first()
            startedWith = hash
            start(text)
        }
    }

    private fun start(preamble: String) {
        try {
            running = interpreter.start(preamble, script, this)
        } catch (e: Exception) {
            failed("it couldn't start", e)
        } catch (e: LinkageError) {
            failed("it couldn't start", e)
        }
    }

    private fun stop() {
        starting?.cancel()
        running?.close()
        running = null
    }

    private fun inOrder(body: () -> Unit) {
        control.launch { body() }
    }
}

/**
 * The scripts of one server's [widgets]: one [WidgetRun] for each version of
 * a widget, kept through scrolling and screens, and closed once the widget
 * changes or is deleted, and when the session ends.
 */
class WidgetScripts(
    private val interpreter: WidgetInterpreter,
    private val widgets: StateFlow<WidgetsState?>,
    /** The preamble a hash names ([WidgetTexts.text]). */
    private val preamble: suspend (hash: String) -> String,
    dispatcher: CoroutineDispatcher = Dispatchers.Default.limitedParallelism(1),
    private val log: (String, Throwable?) -> Unit = { message, e -> android.util.Log.w("Widgets", message, e) },
) {
    // Not the session's: what closes the scripts runs after the session has ended.
    private val control = CoroutineScope(dispatcher)
    /** By widget ID: the version it runs, and its run. Guarded by itself. */
    private val runs = HashMap<String, Pair<String, WidgetRun>>()
    private var ended = false

    /** [widget]'s run, not started until shown; null without a script, or where it is no longer the server's version. */
    fun of(widget: Widget): WidgetRun? {
        val script = widget.script ?: return null
        return synchronized(runs) {
            if (ended || widgets.value?.widget(widget.id)?.version != widget.version) return null
            val held = runs[widget.id]
            if (held?.first == widget.version) return held.second
            held?.second?.close()
            val hashes = widgets.map { it?.widget(widget.id)?.preamble }
            WidgetRun(script, hashes, preamble, widget.pictures.keys, interpreter, control, log).also { runs[widget.id] = widget.version to it }
        }
    }

    /** Closes what [widgets] no longer holds, and everything when cancelled, for good. */
    suspend fun follow() {
        try {
            widgets.collect { state -> close { id, version -> state?.widget(id)?.version != version } }
        } finally {
            synchronized(runs) { ended = true }
            close { _, _ -> true }
        }
    }

    private fun close(gone: (id: String, version: String) -> Boolean) = synchronized(runs) {
        val each = runs.entries.iterator()
        while (each.hasNext()) {
            val (id, held) = each.next()
            if (!gone(id, held.first)) continue
            held.second.close()
            each.remove()
        }
    }
}
