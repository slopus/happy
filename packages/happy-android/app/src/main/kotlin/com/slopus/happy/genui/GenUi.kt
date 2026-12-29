package com.slopus.happy.genui

import androidx.compose.runtime.Immutable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull

// Gen UI render documents (task_375 genui/RENDER.md, render/catalog.json):
// what the daemon compiles a model's Gen UI document into, a flat map of
// keyed elements of 16 primitives. The document carries no dimensions; the
// client owns every number. Parsing never fails: an unknown primitive is
// dropped with its subtree, an unknown prop or enum value takes its default,
// an element missing a required prop is dropped, and a document with nothing
// drawable is its `fallback` text.

enum class Direction { Column, Row }

enum class BoxRole { Plain, Card, Header, Actions, Notice, Section, Item, Record, Tile, Mosaic }

enum class Gap { None, Inline, Tight, Related, Labeled, Heading, Items, Blocks }

enum class Align { Start, Center, End, Baseline, Stretch }

enum class Justify { Start, Between, End }

enum class Divide { None, Full, Inset }

enum class Leading { None, Icon, Thumb, Number }

enum class Density { Table, Pairs }

enum class Shape { Landscape, Square, Portrait }

enum class TextRole { Title, Subtitle, Heading, Prompt, Body, Note, Label, Value, Delta, Item, Detail, Trailing, Column, Rowhead, Cell, Number, Ordinal }

enum class Overflow { Wrap, Clamp, Truncate }

enum class TextAlign { Start, End }

enum class IconRole { Leading, Inline }

enum class ImageRole { Figure, Tile, Thumb, Cover }

enum class ButtonVariant { Primary, Secondary, Plain, Chip }

/** What a press wraps, so its pressed and chosen states can cover the whole of it. */
enum class PressRole { Plain, Item, Tile }

enum class StepStatus { Done, Active, Pending, Failed }

/** The most height an author gives a chart, a picture, a mosaic or a carousel's pictures; the client owns the numbers. */
enum class MaxHeight { Short, Medium, Tall }

/** When an animated picture plays (RENDER.md, Animated pictures); a still one has none. */
enum class Animate { Always, Once, Hover, OnceHover }

enum class PlotKind { Line, Area, Bar, Donut }

/** The catalog's icon names. */
enum class IconName(val wire: String) {
    Check("check"), X("x"), Alert("alert"), Info("info"), Clock("clock"), Calendar("calendar"), User("user"),
    Users("users"), File("file"), Folder("folder"), Code("code"), Terminal("terminal"), GitBranch("git-branch"),
    GitCommit("git-commit"), GitPullRequest("git-pull-request"), Link("link"), Search("search"), Star("star"),
    Heart("heart"), Download("download"), Upload("upload"), Play("play"), Pause("pause"), Image("image"),
    Chart("chart"), Globe("globe"), Bolt("bolt"), Bug("bug"), Lock("lock"), Sparkles("sparkles"),
    ArrowRight("arrow-right"), ArrowUpRight("arrow-up-right"), ArrowUp("arrow-up"), ArrowDown("arrow-down"),
    ArrowDownRight("arrow-down-right"), ChevronRight("chevron-right"), Dollar("dollar"), MapPin("map-pin"), Copy("copy"),
    ;

    companion object {
        fun of(wire: String?): IconName? = entries.firstOrNull { it.wire == wire }
    }
}

@Immutable
sealed interface Action {
    data class Message(val text: String) : Action
    data class Open(val url: String) : Action
    data class Copy(val text: String) : Action

    /** Opens a page on a computer, through that computer; where the server's links are off, it can't run. */
    data class OpenLink(val link: com.slopus.happy.links.PlaceLink.Computer) : Action
    data class Tool(val name: String, val input: JsonObject) : Action

    /** Opens the Happy Agent secret form on [secret]; the person types the values. */
    data class Secret(val secret: SecretPrefill) : Action

    /** Opens Happy Cloud's form for a [kind] secret on [secret], its prefill as written. */
    data class ClusterSecret(val kind: ClusterSecretKind, val secret: JsonObject) : Action

    /** Opens the page of plugin [id], where the person may install it, or the setup of one of its installations ([installationId]). */
    data class Plugin(val id: String, val installationId: String? = null) : Action

    /** Opens the connection's Billing page, or its Settings where Billing isn't offered; the tap changes nothing. */
    data object Billing : Action

    /** Publishes every one of [pages] together, or none (a `request_handbook_review` card's approval). */
    data class HandbookApply(val pages: List<HandbookPage>) : Action

    /**
     * Sends the card's form (FORMS.md): every input's answer, checked here
     * first. [values] are fixed answers the server merges in; never sent.
     */
    data class Submit(val values: JsonObject) : Action

    /** An action this build can't run, or one written wrong: its button is drawn, disabled. */
    data class Unsupported(val type: String?) : Action
}

@Immutable
data class Span(val text: String, val strong: Boolean = false, val emphasis: Boolean = false, val code: Boolean = false, val link: String? = null)

@Immutable
data class GridColumn(val fill: Boolean, val end: Boolean)

@Immutable
data class ViewerRef(val group: String, val index: Int)

@Immutable
data class ViewerItem(val file: String, val width: Int, val height: Int, val thumbhash: String, val alt: String, val caption: String?)

/** A plot colour: a 1-based palette index, a named colour ([Tone]), or the muted grey (neither). */
@Immutable
data class PlotColor(val index: Int?, val tone: Tone? = null) {
    companion object {
        val Muted = PlotColor(null)
    }
}

@Immutable
data class Tick(val value: Double, val label: String)

@Immutable
data class Axis(val min: Double, val max: Double, val ticks: List<Tick>)

@Immutable
data class PlotSeries(val name: String, val values: List<Double?>, val labels: List<String?>, val color: PlotColor)

@Immutable
data class Slice(val label: String, val value: Double, val color: PlotColor)

@Immutable
data class LegendRow(val label: String, val color: PlotColor, val value: String?, val share: String?)

@Immutable
data class Center(val value: String, val label: String)

/** One primitive. [children] are element keys, in order. */
@Immutable
sealed interface Element {
    val children: List<String> get() = emptyList()

    data class Box(
        val direction: Direction = Direction.Column,
        val role: BoxRole = BoxRole.Plain,
        val gap: Gap = Gap.None,
        val tone: Tone? = null,
        val align: Align = Align.Stretch,
        val justify: Justify = Justify.Start,
        val equal: Boolean = false,
        val wrap: Boolean = false,
        val divide: Divide = Divide.None,
        val leading: Leading = Leading.None,
        val grow: Boolean = false,
        override val children: List<String> = emptyList(),
        /** A mosaic's. */
        val maxHeight: MaxHeight? = null,
        /** A card that is all its one [Html]: no padding, clipped to its corners. */
        val flush: Boolean = false,
    ) : Element

    data class Grid(
        val columns: List<GridColumn>, val density: Density, val divide: Boolean, val header: Boolean, override val children: List<String>,
    ) : Element

    /** [maxHeight] caps its cards' pictures. */
    data class Scroll(val shape: Shape, override val children: List<String>, val maxHeight: MaxHeight? = null) : Element

    data class Switch(val compact: List<String>, val regular: List<String>) : Element

    /** [fixed] text keeps its natural width in a row; its siblings give way. */
    data class Text(val spans: List<Span>, val role: TextRole, val tone: Tone?, val overflow: Overflow, val align: TextAlign, val fixed: Boolean = false) : Element

    data class Icon(val name: IconName, val tone: Tone, val role: IconRole) : Element

    data class Image(
        val file: String, val width: Int, val height: Int, val thumbhash: String, val alt: String, val shape: Shape,
        val role: ImageRole, val overlay: String?, val viewer: ViewerRef?, val maxHeight: MaxHeight? = null,
        val animate: Animate? = null,
    ) : Element

    /** A web page of the widget's, exactly as tall as [height] says; [title] stands where it can't be drawn. */
    data class Html(val file: String, val title: String, val height: MaxHeight) : Element

    data class Pill(val text: String, val tone: Tone, val icon: IconName?) : Element

    data class Button(
        val label: String, val action: Action, val icon: IconName?, val variant: ButtonVariant, val tone: Tone, val group: String?,
    ) : Element

    /** A press with no [action] draws its children, not tappable. */
    data class Press(val action: Action?, val role: PressRole, val group: String?, override val children: List<String>) : Element

    data class Bar(val value: Double, val tone: Tone) : Element

    data class Marker(val status: StepStatus, val rail: Boolean) : Element

    data class Spark(val values: List<Double>, val tone: Tone) : Element

    data class Plot(
        val kind: PlotKind, val x: List<String>, val y: Axis?, val series: List<PlotSeries>, val stacked: Boolean,
        val slices: List<Slice>, val legend: List<LegendRow>, val center: Center?, val summary: String,
        /** The plot's, its axis labels included, or the donut's ring's. */
        val maxHeight: MaxHeight? = null,
    ) : Element

    data class Code(val text: String, val language: String?, val title: String?) : Element

    /**
     * One answer of the document's form (FORMS.md "Render document"): its
     * [name] keys the answer. [default] is as written (a string, a boolean,
     * or a select's value or values); [layout] is resolved for a select.
     */
    data class Input(
        val name: String,
        val label: String,
        val kind: InputKind,
        val help: String? = null,
        val required: Boolean = false,
        val placeholder: String? = null,
        val default: JsonElement? = null,
        val minLength: Int? = null,
        val maxLength: Int? = null,
        val min: Double? = null,
        val max: Double? = null,
        val description: String? = null,
        val options: List<InputOption> = emptyList(),
        val multiple: Boolean = false,
        val layout: SelectLayout = SelectLayout.List,
        val other: OtherOption? = null,
        val submitOnPick: Boolean = false,
    ) : Element
}

enum class InputKind { Text, Multiline, Email, Url, Number, Date, Toggle, Select }

enum class SelectLayout { List, Chips, Dropdown, Cards }

/** A select's option; [image] is a render image, drawn as a cover in `cards` and a thumb elsewhere. */
@Immutable
data class InputOption(val value: String, val label: String, val description: String? = null, val icon: IconName? = null, val image: Element.Image? = null)

/** A select's free-form answer: one more option that opens a text field. */
@Immutable
/** A select's free answer; a null [label] is the app's own "Other". */
data class OtherOption(val label: String?, val placeholder: String?)

@Immutable
data class RenderDocument(
    val fallback: String?,
    val root: String?,
    val elements: Map<String, Element>,
    val viewers: Map<String, List<ViewerItem>>,
) {
    /** Whether [root] names an element that can be drawn; otherwise the host shows [fallback]. */
    val drawable: Boolean get() = root != null && root in elements
}

/** The `genuiRender` format this build draws (API.md: a client that doesn't draw a version shows the summary). */
const val GEN_UI_RENDER_VERSION = 1

/** Where a `gen_ui` artifact version or vault app keeps the render document the computer compiled. */
const val GEN_UI_RENDER_PATH = ".genui/render.json"

object GenUi {
    private val json = Json { ignoreUnknownKeys = true; isLenient = true }

    /** Text that isn't a render document gives one with nothing to draw and no fallback. */
    fun parse(text: String): RenderDocument {
        val obj = runCatching { json.parseToJsonElement(text) }.getOrNull() as? JsonObject ?: return RenderDocument(null, null, emptyMap(), emptyMap())
        return document(obj)
    }

    /** A document of a `genuiRender` other than [GEN_UI_RENDER_VERSION] keeps only its fallback. */
    fun document(obj: JsonObject): RenderDocument {
        if (obj.number("genuiRender") != GEN_UI_RENDER_VERSION.toDouble()) return RenderDocument(obj.string("fallback"), null, emptyMap(), emptyMap())
        val raw = obj.obj("elements") ?: JsonObject(emptyMap())
        val parsed = raw.mapNotNull { (key, value) -> element(value)?.let { key to it } }.toMap()
        val viewers = obj.obj("viewers")?.mapNotNull { (group, items) ->
            // Dropping one bad item would move every following image's index.
            if (items !is JsonArray) return@mapNotNull null
            group to items.map { item ->
                if (item !is JsonObject) return@mapNotNull null
                viewerItem(item) ?: return@mapNotNull null
            }
        }?.toMap() ?: emptyMap()
        return RenderDocument(obj.string("fallback"), obj.string("root"), prune(parsed), viewers)
    }

    /** One element, or null when its type is unknown or a required prop is missing. */
    fun element(value: JsonElement): Element? {
        val o = value as? JsonObject ?: return null
        val p = o.obj("props") ?: JsonObject(emptyMap())
        val children = o.keys("children")
        return runCatching { elementOf(o.string("type"), p, children, o.obj("slots")) }.getOrNull()
    }

    private fun elementOf(type: String?, p: JsonObject, children: List<String>, slots: JsonObject?): Element? = when (type) {
        "box" -> Element.Box(
            p.enum("direction", Direction.Column), p.enum("role", BoxRole.Plain), p.enum("gap", Gap.None), p.tone(),
            p.enum("align", Align.Stretch), p.enum("justify", Justify.Start), p.bool("equal"), p.bool("wrap"),
            p.enum("divide", Divide.None), p.enum("leading", Leading.None), p.bool("grow"), children, p.enumOrNull<MaxHeight>("maxHeight"),
            p.bool("flush"),
        )
        "grid" -> {
            val columns = p.objects("columns").map { GridColumn(it.string("width") == "fill", it.string("align") == "end") }
            if (columns.isEmpty()) null else Element.Grid(columns, p.enum("density", Density.Table), p.bool("divide"), p.bool("header"), children)
        }
        "scroll" -> Element.Scroll(p.enum("shape", Shape.Landscape), children, p.enumOrNull<MaxHeight>("maxHeight"))
        "switch" -> Element.Switch(slots.slot("compact"), slots.slot("regular"))
        "text" -> {
            val spans = p.objects("spans").mapNotNull { s ->
                s.string("text")?.let { Span(it, s.bool("strong"), s.bool("emphasis"), s.bool("code"), s.string("link")) }
            }
            if (spans.isEmpty()) null
            else Element.Text(spans, p.enum("role", TextRole.Body), p.tone(), p.enum("overflow", Overflow.Wrap), p.enum("align", TextAlign.Start), p.bool("fixed"))
        }
        "icon" -> IconName.of(p.string("name"))?.let { Element.Icon(it, p.enum("tone", Tone.Neutral), p.enum("role", IconRole.Leading)) }
        "image" -> {
            val file = p.string("file")
            val width = p.number("width")
            val height = p.number("height")
            val thumbhash = p.string("thumbhash")
            val alt = p.string("alt")
            val shape = p.enum("shape", Shape.Landscape)
            if (file == null || width == null || height == null || thumbhash == null || alt == null) null
            else Element.Image(
                file, width.toInt(), height.toInt(), thumbhash, alt, shape, p.enum("role", ImageRole.Figure),
                p.string("overlay"),
                p.obj("viewer")?.let { v ->
                    val group = v.string("group") ?: return@let null
                    val index = v.number("index")?.takeIf { it >= 0 && it == it.toInt().toDouble() } ?: return@let null
                    ViewerRef(group, index.toInt())
                },
                p.enumOrNull<MaxHeight>("maxHeight"), p.enumOrNull<Animate>("animate"),
            )
        }
        "html" -> p.string("file")?.let { file -> p.string("title")?.let { Element.Html(file, it, p.enum("height", MaxHeight.Medium)) } }
        "pill" -> p.string("text")?.let { Element.Pill(it, p.enum("tone", Tone.Neutral), IconName.of(p.string("icon"))) }
        "button" -> p.string("label")?.let { label ->
            Element.Button(
                label, p.action(), IconName.of(p.string("icon")), p.enum("variant", ButtonVariant.Secondary), p.enum("tone", Tone.Neutral), p.string("group"),
            )
        }
        "press" -> Element.Press(p.action().takeIf { it !is Action.Unsupported }, p.enum("role", PressRole.Plain), p.string("group"), children)
        "bar" -> p.number("value")?.let { Element.Bar(it.coerceIn(0.0, 1.0), p.enum("tone", Tone.Neutral)) }
        "marker" -> Element.Marker(p.enum("status", StepStatus.Pending), p.bool("rail"))
        "spark" -> {
            val values = p.array("values").mapNotNull { (it as? JsonPrimitive)?.doubleOrNull }
            if (values.size < 2) null else Element.Spark(values, p.enum("tone", Tone.Neutral))
        }
        "plot" -> plot(p)
        "code" -> p.string("text")?.let { Element.Code(it, p.string("language"), p.string("title")) }
        "input" -> input(p)
        else -> null
    }

    /** A form input name: `^[a-z][a-z0-9_]{0,63}$`. */
    private val INPUT_NAME = Regex("[a-z][a-z0-9_]{0,63}")

    /** An input, or null without a valid name and label, a kind this build knows, or (a select) any option. */
    private fun input(p: JsonObject): Element.Input? {
        val name = p.string("name")?.takeIf { INPUT_NAME.matches(it) } ?: return null
        val label = p.string("label") ?: return null
        val kind = p.enumOrNull<InputKind>("kind") ?: return null
        val options = p.objects("options").mapNotNull { o ->
            val value = o.string("value") ?: return@mapNotNull null
            InputOption(
                value, o.string("label") ?: value, o.string("description"), IconName.of(o.string("icon")),
                o.obj("image")?.let { image(it, ImageRole.Thumb) },
            )
        }.distinctBy { it.value }
        if (kind == InputKind.Select && options.isEmpty()) return null
        val multiple = kind == InputKind.Select && p.bool("multiple")
        // The compiler resolves it; an unknown one (or a multiple dropdown) is a list, an absent one resolved as authored.
        val layout = when {
            p.string("layout") != null -> p.enumOrNull<SelectLayout>("layout")?.takeIf { !(multiple && it == SelectLayout.Dropdown) } ?: SelectLayout.List
            options.size > 8 && !multiple -> SelectLayout.Dropdown
            else -> SelectLayout.List
        }
        val other = p.obj("other")?.let { OtherOption(it.string("label"), it.string("placeholder")) }
        return Element.Input(
            name, label, kind, p.string("help"), p.bool("required"), p.string("placeholder"), p["default"]?.takeIf { it !is JsonNull },
            p.number("minLength")?.toInt(), p.number("maxLength")?.toInt(), p.number("min"), p.number("max"), p.string("description"),
            options, multiple, layout, other, kind == InputKind.Select && !multiple && other == null && p.bool("submitOnPick"),
        )
    }

    /** A render image's props (`file`, `width`, `height`, `thumbhash`, `alt`), or null when one is missing. */
    private fun image(p: JsonObject, role: ImageRole): Element.Image? {
        val file = p.string("file") ?: return null
        val width = p.number("width") ?: return null
        val height = p.number("height") ?: return null
        val thumbhash = p.string("thumbhash") ?: return null
        val alt = p.string("alt") ?: return null
        return Element.Image(file, width.toInt(), height.toInt(), thumbhash, alt, p.enum("shape", Shape.Landscape), p.enum("role", role), null, null)
    }

    private fun plot(p: JsonObject): Element.Plot? {
        val kind = p.enum("kind", PlotKind.Line)
        val series = p.objects("series").mapNotNull { s ->
            val name = s.string("name") ?: return@mapNotNull null
            if (s["values"] !is JsonArray) return@mapNotNull null
            PlotSeries(
                name,
                s.array("values").map { (it as? JsonPrimitive)?.doubleOrNull },
                s.array("labels").map { (it as? JsonPrimitive)?.takeIf { v -> v !is JsonNull && v.isString }?.content },
                color(s["color"]) ?: return@mapNotNull null,
            )
        }
        if (series.isEmpty()) return null
        val y = p.obj("y")?.let { y ->
            val min = y.number("min")
            val max = y.number("max")
            if (min == null || max == null) null
            else Axis(min, max, y.objects("ticks").mapNotNull { t -> t.number("value")?.let { v -> t.string("label")?.let { Tick(v, it) } } })
        }
        if (kind != PlotKind.Donut && y == null) return null
        return Element.Plot(
            kind,
            p.array("x").mapNotNull { (it as? JsonPrimitive)?.content },
            y,
            series,
            p.bool("stacked"),
            p.objects("slices").mapNotNull { s ->
                val label = s.string("label") ?: return@mapNotNull null
                val value = s.number("value") ?: return@mapNotNull null
                Slice(label, value, color(s["color"]) ?: return@mapNotNull null)
            },
            p.objects("legend").mapNotNull { l ->
                val label = l.string("label") ?: return@mapNotNull null
                LegendRow(label, color(l["color"]) ?: return@mapNotNull null, l.string("value"), l.string("share"))
            },
            p.obj("center")?.let { c -> c.string("value")?.let { v -> c.string("label")?.let { Center(v, it) } } },
            p.string("summary") ?: "",
            p.enumOrNull<MaxHeight>("maxHeight"),
        )
    }

    /** A palette index, `muted`, or a colour name; a name the theme doesn't have is muted. */
    private fun color(value: JsonElement?): PlotColor? {
        val prim = value as? JsonPrimitive ?: return null
        if (prim.isString) {
            val tone = tone(prim.content)
            return if (tone == null || tone == Tone.Muted) PlotColor.Muted else PlotColor(null, tone)
        }
        return prim.intOrNull?.let { PlotColor(it) }
    }

    private fun tone(name: String): Tone? = Tone.entries.firstOrNull { it.name.equals(name, ignoreCase = true) }

    /** An optional tone: absent is null (the role's own colour); present but unknown is neutral. */
    private fun JsonObject.tone(): Tone? = string("tone")?.let { tone(it) ?: Tone.Neutral }

    private fun viewerItem(o: JsonObject): ViewerItem? {
        val file = o.string("file") ?: return null
        return ViewerItem(file, o.number("width")?.toInt() ?: 0, o.number("height")?.toInt() ?: 0, o.string("thumbhash") ?: "", o.string("alt") ?: "", o.string("caption"))
    }

    /**
     * Drops references a renderer can't follow: keys of dropped or missing
     * elements, and any edge that would revisit an element (a cycle, or one
     * element under two parents), so drawing is a finite tree walk.
     */
    private fun prune(elements: Map<String, Element>): Map<String, Element> {
        val seen = HashSet<String>()
        val out = LinkedHashMap<String, Element>()
        fun keep(keys: List<String>): List<String> = keys.filter { it in elements && seen.add(it) }
        fun visit(key: String) {
            val e = elements.getValue(key)
            val pruned = when (e) {
                is Element.Box -> e.copy(children = keep(e.children))
                is Element.Grid -> e.copy(children = keep(e.children))
                is Element.Scroll -> e.copy(children = keep(e.children))
                is Element.Press -> e.copy(children = keep(e.children))
                is Element.Switch -> e.copy(compact = keep(e.compact), regular = keep(e.regular))
                else -> e
            }
            out[key] = pruned
            val next = when (pruned) {
                is Element.Switch -> pruned.compact + pruned.regular
                else -> pruned.children
            }
            next.forEach(::visit)
        }
        // Every element is a possible root; walking from each unseen one keeps the first parent of each.
        for (key in elements.keys) if (seen.add(key)) visit(key)
        return out
    }

    private fun JsonObject?.slot(name: String): List<String> = when (val v = this?.get(name)) {
        is JsonPrimitive -> if (v.isString) listOf(v.content) else emptyList()
        is JsonArray -> v.mapNotNull { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.content }
        else -> emptyList()
    }

    /** The element's action; a missing, unknown or malformed one is [Action.Unsupported], never dropped. */
    private fun JsonObject.action(): Action {
        val a = obj("action") ?: return Action.Unsupported(null)
        val type = a.string("type")
        return when (type) {
            "message" -> a.string("text")?.let { Action.Message(it) }
            "open" -> a.string("url")?.let { Action.Open(it) }
            "open_link" -> com.slopus.happy.links.PlaceLink.computer(a["link"])?.let { Action.OpenLink(it) }
            "copy" -> a.string("text")?.let { Action.Copy(it) }
            "tool" -> a.string("name")?.let { Action.Tool(it, a.obj("input") ?: JsonObject(emptyMap())) }
            "secret" -> GenUiActions.secret(a.obj("secret"))
            "cluster_secret" -> GenUiActions.clusterSecret(a.obj("secret"))
            "plugin" -> GenUiActions.plugin(a.obj("plugin"))
            "billing" -> GenUiActions.billing(a)
            "handbook_apply" -> GenUiActions.handbookApply(a)
            "submit" -> when (val values = a["values"]) {
                null -> Action.Submit(JsonObject(emptyMap()))
                is JsonObject -> Action.Submit(values)
                else -> null
            }
            else -> null
        } ?: Action.Unsupported(type)
    }

    private fun JsonObject.keys(key: String): List<String> = array(key).mapNotNull { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.content }
    private fun JsonObject.string(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.content
    private fun JsonObject.number(key: String): Double? = (this[key] as? JsonPrimitive)?.takeIf { !it.isString }?.doubleOrNull?.takeIf { it.isFinite() }
    private fun JsonObject.bool(key: String): Boolean = (this[key] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull ?: false
    private fun JsonObject.obj(key: String): JsonObject? = this[key] as? JsonObject
    private fun JsonObject.array(key: String): List<JsonElement> = this[key] as? JsonArray ?: emptyList()
    private fun JsonObject.objects(key: String): List<JsonObject> = array(key).filterIsInstance<JsonObject>()

    private inline fun <reified E : Enum<E>> JsonObject.enumOrNull(key: String): E? {
        val raw = string(key)?.replace("-", "") ?: return null
        return enumValues<E>().firstOrNull { it.name.equals(raw, ignoreCase = true) }
    }

    private inline fun <reified E : Enum<E>> JsonObject.enum(key: String, default: E): E = enumOrNull<E>(key) ?: default
}
