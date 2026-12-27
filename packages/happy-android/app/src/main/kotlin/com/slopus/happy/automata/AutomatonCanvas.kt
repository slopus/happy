package com.slopus.happy.automata

import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.bool
import com.slopus.happy.chat.long
import com.slopus.happy.chat.num
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import com.slopus.happy.genui.FormAnswer
import com.slopus.happy.genui.GenUiForm
import com.slopus.happy.genui.GenUiForms
import com.slopus.happy.shares.AutomatonState
import com.slopus.happy.shares.AutomatonStatus
import com.slopus.happy.shares.SharesStore
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.onSubscription
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/*
 * An automaton's canvas (happy-cluster API.md, "Canvas"): widgets its agent
 * lays out on a grid of 24-point units around the automaton's own card
 * (`base`), and arrows between grid points on their borders. People read it
 * and answer its forms; they don't edit it on a phone.
 */

/** What a widget shows. */
@Immutable
sealed interface CanvasContent {
    val kind: String

    /** A Gen UI card, drawn as an activity's, its pictures at the widget's media route; [render] null until read whole. */
    data class GenUi(val render: JsonElement?, val images: JsonElement?, val form: GenUiForm?) : CanvasContent {
        override val kind get() = "genui"
    }

    /** One of the automaton's tree's activities, live. */
    data class Activity(val activityId: String) : CanvasContent {
        override val kind get() = "activity"
    }

    /** A page, read from `…/html` and run sandboxed. */
    data class Html(val digest: String, val size: Long) : CanvasContent {
        override val kind get() = "html"
    }

    /** Markdown; [text] null until read whole. */
    data class Markdown(val text: String?) : CanvasContent {
        override val kind get() = "markdown"
    }

    /** A file for the app's viewer, read from `…/file`. */
    data class File(val digest: String, val name: String, val mediaType: String, val size: Long) : CanvasContent {
        override val kind get() = "file"
    }

    /** A kind this app doesn't know: an empty card with its title. */
    data class Unknown(override val kind: String) : CanvasContent

    /** The whole content still has to be read (`GET …/canvas/widgets/{id}`). */
    val partial: Boolean get() = (this is GenUi && render == null) || (this is Markdown && text == null)

    companion object {
        fun parse(value: JsonElement?): CanvasContent {
            val o = value.obj ?: return Unknown("")
            return when (val kind = o["kind"].str.orEmpty()) {
                "genui" -> GenUi(o["render"]?.obj, o["images"], GenUiForm.parse(o["form"]))
                "activity" -> Activity(o["activityId"].str.orEmpty())
                "html" -> Html(o["digest"].str.orEmpty(), o["size"].long ?: 0)
                "markdown" -> Markdown(o["text"].str)
                "file" -> File(o["digest"].str.orEmpty(), o["name"].str.orEmpty(), o["mediaType"].str ?: "application/octet-stream", o["size"].long ?: 0)
                else -> Unknown(kind)
            }
        }
    }
}

/** A box on the grid, in units, from the top-left of the automaton's card. */
@Immutable
data class GridRect(val x: Int, val y: Int, val w: Int, val h: Int)

@Immutable
data class CanvasWidget(
    val id: String,
    val rect: GridRect,
    val title: String? = null,
    val content: CanvasContent,
    /** It holds a form nobody submitted. */
    val needsInput: Boolean = false,
    /** Placed by the server, such as an open activity's card. */
    val auto: Boolean = false,
    val version: String = "",
) {
    /** This widget as an event told it, over what was read whole: its render or text kept while its version holds. */
    fun mergedOver(held: CanvasWidget?): CanvasWidget {
        if (held == null || !content.partial || held.version != version) return this
        return when {
            content is CanvasContent.GenUi && held.content is CanvasContent.GenUi -> copy(content = content.copy(render = held.content.render, images = held.content.images))
            content is CanvasContent.Markdown && held.content is CanvasContent.Markdown -> copy(content = held.content)
            else -> this
        }
    }

    companion object {
        fun parse(value: JsonElement?): CanvasWidget? {
            val o = value.obj ?: return null
            val id = o["id"].str ?: return null
            val rect = GridRect(o["x"].num?.toInt() ?: return null, o["y"].num?.toInt() ?: return null, o["w"].num?.toInt() ?: return null, o["h"].num?.toInt() ?: return null)
            return CanvasWidget(id, rect, o["title"].str, CanvasContent.parse(o["content"]), o["needsInput"].bool == true, o["auto"].bool == true, o["version"].str.orEmpty())
        }
    }
}

/** A grid point on a widget's border (`base` names the automaton's card). */
@Immutable
data class CanvasPoint(val widget: String, val side: CanvasSide, val index: Int) {
    companion object {
        fun parse(value: JsonElement?): CanvasPoint? {
            val o = value.obj ?: return null
            return CanvasPoint(o["widget"].str ?: return null, CanvasSide.of(o["side"].str) ?: return null, o["index"].num?.toInt() ?: return null)
        }
    }
}

enum class CanvasSide(val wire: String) {
    Top("top"), Right("right"), Bottom("bottom"), Left("left");

    companion object {
        fun of(wire: String?) = entries.firstOrNull { it.wire == wire }
    }
}

enum class ArrowShape { Straight, Elbow, Curved }
enum class ArrowLine { Solid, Dashed, Dotted }

@Immutable
data class CanvasArrow(
    val id: String,
    val from: CanvasPoint,
    val to: CanvasPoint,
    val shape: ArrowShape = ArrowShape.Straight,
    val line: ArrowLine = ArrowLine.Solid,
    /** 1, 2 or 3. */
    val width: Int = 2,
    /** `text`, `muted`, `accent` or `chart-1` … `chart-6`. */
    val color: String = "muted",
    /** An arrowhead at the start, at the end. */
    val headStart: Boolean = false,
    val headEnd: Boolean = true,
    val label: String? = null,
) {
    companion object {
        fun parse(value: JsonElement?): CanvasArrow? {
            val o = value.obj ?: return null
            val heads = o["heads"].str ?: "end"
            return CanvasArrow(
                o["id"].str ?: return null, CanvasPoint.parse(o["from"]) ?: return null, CanvasPoint.parse(o["to"]) ?: return null,
                when (o["shape"].str) { "elbow" -> ArrowShape.Elbow; "curved" -> ArrowShape.Curved; else -> ArrowShape.Straight },
                when (o["line"].str) { "dashed" -> ArrowLine.Dashed; "dotted" -> ArrowLine.Dotted; else -> ArrowLine.Solid },
                (o["width"].num?.toInt() ?: 2).coerceIn(1, 3), o["color"].str ?: "muted",
                headStart = heads == "start" || heads == "both", headEnd = heads == "end" || heads == "both",
                label = o["label"].str,
            )
        }
    }
}

/** `GET /v0/automata/{id}/canvas`: widgets and arrows in the order they were made. */
@Immutable
data class CanvasSnapshot(val widgets: List<CanvasWidget> = emptyList(), val arrows: List<CanvasArrow> = emptyList(), val version: String? = null) {
    companion object {
        fun parse(o: JsonObject): CanvasSnapshot = CanvasSnapshot(
            o["widgets"].arr.orEmpty().mapNotNull(CanvasWidget::parse),
            o["arrows"].arr.orEmpty().mapNotNull(CanvasArrow::parse),
            o["version"].str,
        )
    }
}

/** `automaton.canvas`: one change, its upserts and removals. */
data class CanvasChange(
    val automatonId: String,
    val version: String?,
    val widgets: List<CanvasWidget>,
    val arrows: List<CanvasArrow>,
    val removedWidgets: List<String>,
    val removedArrows: List<String>,
) {
    /** [canvas] with this change laid over it: upserts replace in place or go last; a removed widget takes its arrows. */
    fun applied(canvas: CanvasSnapshot): CanvasSnapshot {
        val gone = removedWidgets.toSet()
        val widgets = canvas.widgets.filter { it.id !in gone }.toMutableList()
        val arrows = canvas.arrows.filter { it.id !in removedArrows && it.from.widget !in gone && it.to.widget !in gone }.toMutableList()
        for (widget in this.widgets) {
            val at = widgets.indexOfFirst { it.id == widget.id }
            if (at < 0) widgets += widget else widgets[at] = widget.mergedOver(widgets[at])
        }
        for (arrow in this.arrows) {
            val at = arrows.indexOfFirst { it.id == arrow.id }
            if (at < 0) arrows += arrow else arrows[at] = arrow
        }
        return CanvasSnapshot(widgets, arrows, version ?: canvas.version)
    }

    companion object {
        fun parse(data: JsonObject): CanvasChange? {
            val automatonId = data["automatonId"].str ?: return null
            val upserted = data["upserted"].obj
            val removed = data["removed"].obj
            return CanvasChange(
                automatonId, data["version"].str,
                upserted?.get("widgets").arr.orEmpty().mapNotNull(CanvasWidget::parse),
                upserted?.get("arrows").arr.orEmpty().mapNotNull(CanvasArrow::parse),
                removed?.get("widgets").arr.orEmpty().mapNotNull { it.str },
                removed?.get("arrows").arr.orEmpty().mapNotNull { it.str },
            )
        }
    }
}

/** An activity an `activity` widget shows, as read: its card, its state, its pictures. */
@Immutable
data class CanvasActivity(
    val id: String,
    /** Its title, state and pill, which an automaton's status is made of too. */
    val status: AutomatonStatus,
    val render: JsonElement?,
    val images: JsonElement?,
) {
    companion object {
        fun parse(o: JsonObject): CanvasActivity? = CanvasActivity(
            o["id"].str ?: return null, AutomatonStatus.parse(o) ?: return null, o["render"], o["images"],
        )
    }
}

@Immutable
data class CanvasState(
    val loaded: Boolean = false,
    /** False on a server without canvases. */
    val available: Boolean = true,
    /** Every widget and arrow the server holds; what shows is [shown]. */
    val canvas: CanvasSnapshot = CanvasSnapshot(),
    /** The activities its widgets show, by ID, as last read; null for one that is gone. */
    val activities: Map<String, CanvasActivity?> = emptyMap(),
) {
    /**
     * [canvas] as people see it, desktop's rule: an activity's card leaves once the activity has completed or is
     * gone, and every arrow to or from what isn't shown leaves with it.
     */
    val shown: CanvasSnapshot = run {
        val widgets = canvas.widgets.filter { widget ->
            val id = (widget.content as? CanvasContent.Activity)?.activityId ?: return@filter true
            id !in activities || activities[id].let { it != null && it.status.state != AutomatonState.Completed }
        }
        val ids = widgets.mapTo(hashSetOf(CanvasGeometry.BASE_ID)) { it.id }
        CanvasSnapshot(widgets, canvas.arrows.filter { it.from.widget in ids && it.to.widget in ids }, canvas.version)
    }

    /** The widgets waiting on a person, in the canvas's order. */
    val needingInput: List<CanvasWidget> get() = shown.widgets.filter { it.needsInput }
}

/**
 * One automaton's canvas, followed while a screen holds it ([follow]): read
 * on every connect, then kept current from `automaton.canvas`. A `genui`
 * widget an event leaves without its render, or a `markdown` one without its
 * text, is read whole; until then it keeps what it had while its version
 * holds.
 */
class AutomatonCanvasSource(
    val automatonId: String,
    private val backend: AutomataBackend,
    private val events: SharedFlow<AgentEvent>?,
    private val scope: CoroutineScope,
    private val retryAfter: Long = 1_000,
) {
    private val state = MutableStateFlow(CanvasState())
    val canvas: StateFlow<CanvasState> = state.asStateFlow()

    private val asks = Channel<Unit>(Channel.CONFLATED)
    private val completing = HashSet<Pair<String, String>>()
    /** Each activity being read, and whether it changed since that read began. */
    private val reading = HashMap<String, Boolean>()
    @Volatile private var generation = 0L

    /** Follows the canvas until cancelled. */
    suspend fun follow(): Unit = coroutineScope {
        launch { for (ask in asks) read() }
        if (events == null) {
            refresh()
            awaitCancellation()
        }
        events.onSubscription { emit(AgentEvent(null, AgentEvent.HELLO, JsonObject(emptyMap()))) }.collect(::receive)
    }

    fun refresh() {
        asks.trySend(Unit)
    }

    private fun receive(event: AgentEvent) {
        when {
            event.type == AgentEvent.HELLO -> refresh()
            event.type == SharesStore.AUTOMATON_CANVAS -> CanvasChange.parse(event.data)?.let(::receive)
            event.type.startsWith("activity.") -> activityChanged(event)
        }
    }

    /** Reads the canvas whole, asking again while the link or the server fails; a change that came meanwhile is newer, so it is read again. */
    private suspend fun read() {
        var tries = 0
        while (true) {
            val started = generation
            val answer = try {
                backend.canvas(automatonId)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (e is AgentApiException && e.status in 400..499) null
                else {
                    delay(minOf(retryAfter shl minOf(tries++, 5), retryAfter * 30))
                    continue
                }
            }
            if (started != generation) continue
            if (answer == null) {
                state.update { it.copy(loaded = true, available = false, canvas = CanvasSnapshot()) }
                return
            }
            synchronized(this) { completing.clear() }
            state.update { current ->
                val held = current.canvas.widgets.associateBy { it.id }
                current.copy(loaded = true, available = true, canvas = answer.copy(widgets = answer.widgets.map { it.mergedOver(held[it.id]) }))
            }
            // Their events may have been missed too.
            for (widget in answer.widgets) (widget.content as? CanvasContent.Activity)?.let { readActivity(it.activityId) }
            complete()
            return
        }
    }

    internal fun receive(change: CanvasChange) {
        if (change.automatonId != automatonId) return
        generation++
        state.update { it.copy(canvas = change.applied(it.canvas)) }
        complete()
    }

    /** An `activity.*` event: an activity a widget shows is read again. */
    private fun activityChanged(event: AgentEvent) {
        val id = event.data["activity"].obj?.get("id").str ?: event.data["activityId"].str ?: return
        if (state.value.canvas.widgets.any { (it.content as? CanvasContent.Activity)?.activityId == id }) readActivity(id)
    }

    /** Reads whole every partial widget, and every activity not read yet. */
    @Synchronized
    private fun complete() {
        for (widget in state.value.canvas.widgets) {
            if (widget.content.partial && completing.add(widget.id to widget.version)) scope.launch { complete(widget.id, widget.version) }
            val activity = (widget.content as? CanvasContent.Activity)?.activityId ?: continue
            if (activity !in state.value.activities) readActivity(activity)
        }
    }

    private suspend fun complete(widgetId: String, version: String) {
        val whole = try {
            backend.widget(automatonId, widgetId)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // Asked again with the next event or connect.
            synchronized(this) { completing.remove(widgetId to version) }
            null
        } ?: return
        state.update { current ->
            val at = current.canvas.widgets.indexOfFirst { it.id == widgetId }
            if (at < 0) return@update current
            val shown = current.canvas.widgets[at]
            // A newer one came meanwhile: it reads itself.
            if (shown.version != whole.version && shown.version != version) return@update current
            current.copy(canvas = current.canvas.copy(widgets = current.canvas.widgets.toMutableList().also { it[at] = whole }))
        }
    }

    private fun readActivity(id: String) {
        synchronized(reading) {
            if (id in reading) {
                reading[id] = true
                return
            }
            reading[id] = false
        }
        scope.launch {
            try {
                do {
                    synchronized(reading) { reading[id] = false }
                    try {
                        val read = backend.activity(id)?.let(CanvasActivity::parse)
                        state.update { it.copy(activities = it.activities + (id to read)) }
                    } catch (e: CancellationException) {
                        throw e
                    } catch (_: Exception) {
                        // What it last said stands; the next connect reads it again.
                    }
                } while (synchronized(reading) { (reading[id] == true).also { again -> if (!again) reading.remove(id) } })
            } finally {
                synchronized(reading) { reading.remove(id) }
            }
        }
    }

    /**
     * Sends a widget's answers once for the version shown (`POST …/form`), as
     * a chat form's are ([GenUiForms.answer]); the widget the server answers
     * with is shown at once.
     */
    suspend fun submit(widgetId: String, id: String, element: String, values: JsonObject): FormAnswer {
        val widget = state.value.canvas.widgets.firstOrNull { it.id == widgetId } ?: return FormAnswer.Refused(null)
        val body = buildJsonObject {
            put("id", id)
            put("element", element)
            put("values", values)
            put("version", widget.version)
        }
        val (status, answer) = try {
            backend.submitForm(automatonId, widgetId, body)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            return FormAnswer.Retry
        }
        CanvasWidget.parse(answer.obj?.get("widget"))?.let { next ->
            generation++
            state.update { current ->
                val widgets = current.canvas.widgets.map { if (it.id == next.id) next.mergedOver(it) else it }
                current.copy(canvas = current.canvas.copy(widgets = widgets))
            }
            complete()
        }
        return GenUiForms.answer(status, answer)
    }

    /** An `html` widget's page. */
    suspend fun html(widgetId: String): String = backend.html(automatonId, widgetId)

    /** A `file` widget's bytes, for the viewer. */
    suspend fun file(widgetId: String): ByteArray = backend.file(automatonId, widgetId)

    /** A `genui` widget's picture `media/<index>`. */
    suspend fun media(widgetId: String, index: Int): ByteArray = backend.media(automatonId, widgetId, index)

    /** An activity's picture `media/<index>`, for an `activity` widget's card. */
    suspend fun activityMedia(activityId: String, index: Int): ByteArray = backend.activityMedia(activityId, index)
}
