package com.slopus.happy.automata

import androidx.compose.runtime.Immutable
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
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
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
    val title: String,
    val state: String,
    val outcome: String?,
    val label: String?,
    val render: JsonElement?,
    val images: JsonElement?,
    val updatedAt: Long,
) {
    companion object {
        fun parse(o: JsonObject): CanvasActivity? = CanvasActivity(
            o["id"].str ?: return null, o["title"].str.orEmpty(), o["state"].str ?: "ongoing", o["outcome"].str,
            o["status"].obj?.get("label").str, o["render"], o["images"], o["updatedAt"].long ?: 0,
        )
    }
}

@Immutable
data class CanvasState(
    val loaded: Boolean = false,
    /** False on a server without canvases. */
    val available: Boolean = true,
    val canvas: CanvasSnapshot = CanvasSnapshot(),
    /** The activities its widgets show, by ID, as last read. */
    val activities: Map<String, CanvasActivity> = emptyMap(),
) {
    /** The widgets waiting on a person, in the canvas's order. */
    val needingInput: List<CanvasWidget> get() = canvas.widgets.filter { it.needsInput }
}

/**
 * One automaton's canvas, followed while a screen holds it: read on every
 * connect, then kept current from `automaton.canvas`. A `genui` widget an
 * event leaves without its render, or a `markdown` one without its text, is
 * read whole; until then it keeps what it had while its version holds.
 */
class AutomatonCanvasSource(
    val automatonId: String,
    private val backend: AutomataBackend,
    private val scope: CoroutineScope,
) {
    private val state = MutableStateFlow(CanvasState())
    val canvas: StateFlow<CanvasState> = state.asStateFlow()

    private val asks = Channel<Unit>(Channel.CONFLATED)
    private val completing = HashSet<Pair<String, String>>()
    private val reading = HashSet<String>()
    @Volatile private var generation = 0L

    init {
        scope.launch { for (ask in asks) read() }
    }

    fun refresh() {
        asks.trySend(Unit)
    }

    private suspend fun read() {
        val started = generation
        val answer = try {
            backend.canvas(automatonId)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            if (!state.value.loaded) state.update { it.copy(loaded = true) }
            return
        }
        if (started != generation) return refresh()
        if (answer == null) {
            state.update { it.copy(loaded = true, available = false) }
            return
        }
        state.update { current ->
            val held = current.canvas.widgets.associateBy { it.id }
            current.copy(loaded = true, available = true, canvas = answer.copy(widgets = answer.widgets.map { it.mergedOver(held[it.id]) }))
        }
        follow()
    }

    fun receive(change: CanvasChange) {
        if (change.automatonId != automatonId) return
        generation++
        state.update { it.copy(canvas = change.applied(it.canvas)) }
        follow()
    }

    /** An `activity.*` event: an activity a widget shows is read again. */
    fun activityChanged(event: AgentEvent) {
        val id = event.data["activity"].obj?.get("id").str ?: event.data["activityId"].str ?: return
        if (state.value.canvas.widgets.any { (it.content as? CanvasContent.Activity)?.activityId == id }) readActivity(id)
    }

    /** Reads whole every partial widget and every activity not read yet. */
    @Synchronized
    private fun follow() {
        for (widget in state.value.canvas.widgets) {
            if (widget.content.partial && completing.add(widget.id to widget.version)) scope.launch { complete(widget.id) }
            val activity = (widget.content as? CanvasContent.Activity)?.activityId ?: continue
            if (activity !in state.value.activities) readActivity(activity)
        }
    }

    private suspend fun complete(widgetId: String) {
        val whole = try { backend.widget(automatonId, widgetId) } catch (e: CancellationException) { throw e } catch (_: Exception) { null } ?: return
        state.update { current ->
            val at = current.canvas.widgets.indexOfFirst { it.id == widgetId }
            if (at < 0) return@update current
            val shown = current.canvas.widgets[at]
            // A newer one came meanwhile: it reads itself.
            if (shown.version != whole.version && !shown.content.partial) return@update current
            current.copy(canvas = current.canvas.copy(widgets = current.canvas.widgets.toMutableList().also { it[at] = whole }))
        }
    }

    private fun readActivity(id: String) {
        synchronized(reading) { if (!reading.add(id)) return }
        scope.launch {
            try {
                val read = try { backend.activity(id) } catch (e: CancellationException) { throw e } catch (_: Exception) { null }
                read?.let(CanvasActivity::parse)?.let { activity -> state.update { it.copy(activities = it.activities + (id to activity)) } }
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
            follow()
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

    /** A fixture's canvas, shown as if read. */
    internal fun seed(canvas: CanvasSnapshot, activities: Map<String, CanvasActivity> = emptyMap()) {
        generation++
        state.value = CanvasState(true, true, canvas, activities)
    }

    internal companion object {
        /** A submission's body, for tests. */
        fun body(id: String, element: String, values: JsonObject, version: String): JsonObject = buildJsonObject {
            put("id", id); put("element", element); put("values", values); put("version", version)
        }
    }
}
