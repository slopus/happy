package com.slopus.happy.ui.automata

import android.annotation.SuppressLint
import android.graphics.Matrix
import android.view.MotionEvent
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.wrapContentSize
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import com.slopus.happy.R
import com.slopus.happy.automata.ArrowLine
import com.slopus.happy.automata.ArrowRoute
import com.slopus.happy.automata.AutomatonCanvasSource
import com.slopus.happy.automata.CanvasActivity
import com.slopus.happy.automata.CanvasArrow
import com.slopus.happy.automata.CanvasBox
import com.slopus.happy.automata.CanvasCamera
import com.slopus.happy.automata.CanvasContent
import com.slopus.happy.automata.CanvasGeometry
import com.slopus.happy.automata.CanvasState
import com.slopus.happy.automata.CanvasWidget
import com.slopus.happy.automata.CanvasXY
import com.slopus.happy.automata.GridRect
import com.slopus.happy.chat.markdown.parseMessageMarkdown
import com.slopus.happy.conversation.AutomatonLogLine
import com.slopus.happy.shares.AutomatonInfo
import com.slopus.happy.ui.automations.AutomatonStatusPill
import com.slopus.happy.conversation.MediaItem
import com.slopus.happy.genui.Action
import com.slopus.happy.genui.FormAnswer
import com.slopus.happy.genui.GenUiColors
import com.slopus.happy.genui.GenUiForms
import com.slopus.happy.genui.GenUiMessage
import com.slopus.happy.genui.GenUiPicture
import com.slopus.happy.genui.Tone
import com.slopus.happy.ui.chat.MarkdownSpec
import com.slopus.happy.ui.chat.MarkdownView
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.conversation.MediaPreview
import com.slopus.happy.ui.conversation.rememberMediaOpener
import com.slopus.happy.ui.genui.GenUiFormHost
import com.slopus.happy.ui.genui.GenUiHost
import com.slopus.happy.ui.genui.GenUiState
import com.slopus.happy.ui.genui.GenUiView
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlin.math.pow

/*
 * An automaton's canvas on a phone (desktop's `HappyAgentAutomatonPage`
 * canvas, iOS's canvas view): the dotted grid, the automaton's own card at
 * the origin, its widgets at their grid places and the arrows between them,
 * seen through a camera that pinch, pan, a double tap (fit everything) and
 * Recenter (the card) move. Nothing on it is edited here but its forms.
 *
 * Fast by construction: the camera is read in the draw phase only (the
 * world's one graphicsLayer, the grid's drawBehind), so a pan or a zoom
 * composes and lays out nothing; the widgets are laid out once, at 100%,
 * and the layer scales them.
 */

object AutomatonCanvasSpec {
    val cardRadius = 14.dp
    val cardPadding = 12.dp
    val face = 56.dp
    val titleBar = 32.dp
    val needsInputRing = 2.dp
    val gridDot = 1.5.dp
    val button = 44.dp
    val buttonMargin = 16.dp
    const val GLIDE_MILLIS = 520
    const val LOG_LINES = 5
    const val MARKDOWN_SCALE = 15f / 16f
}

object AutomatonCanvasTags {
    const val CANVAS = "automaton.canvas"
    const val WORLD = "automaton.canvas.world"
    const val CARD = "automaton.canvas.card"
    const val WIDGET = "automaton.canvas.widget."
    const val RECENTER = "automaton.canvas.recenter"
    const val LOADING = "automaton.canvas.loading"
}

/**
 * Where the canvas is seen from: kept by the screen across Chat and Canvas,
 * so a switch back finds it where it was and the toggle can glide it to a
 * form. Gestures move [camera] in place; [glide] animates it.
 */
@Stable
class CanvasView(
    /** The screen's: a form's answer on its way outlives a switch to the chat. */
    internal val scope: CoroutineScope,
) {
    var camera by mutableStateOf(CanvasCamera())
    /** The viewport in dp, and the bar's room over it; zero until laid out. */
    var width = 0f
        internal set
    var height = 0f
        internal set
    internal var top = 0f
    internal var bottom = 0f
    /** The camera has been placed once (fitted), so later visits keep it. */
    var placed by mutableStateOf(false)
        internal set
    /** A widget to glide to once the canvas can (the toggle's needs-input switch); null for none. */
    var focus by mutableStateOf<GridRect?>(null)

    // Each card's local choices and half-filled form, kept across switches and let go once its form was answered.
    private val cards = HashMap<String, GenUiState>()
    private val spent = mutableStateMapOf<String, Int>()

    internal fun card(widgetId: String): GenUiState = cards.getOrPut("$widgetId/${spent[widgetId] ?: 0}") { GenUiState() }

    /** The server has [widgetId]'s answer: the card shows what it says from here, a form open again included. */
    internal fun answered(widgetId: String) {
        cards.remove("$widgetId/${spent[widgetId] ?: 0}")
        spent[widgetId] = (spent[widgetId] ?: 0) + 1
    }

    private val progress = Animatable(0f)
    private var gliding: Job? = null

    internal val laidOut: Boolean get() = width > 0f && height > 0f

    fun fit(rects: List<GridRect>) = CanvasCamera.fitting(rects, width, height, top, bottom)
    fun focusing(rect: GridRect) = CanvasCamera.focusing(rect, width, height, top, bottom)

    /** Stops a glide: a gesture takes the camera from here. */
    fun stop() {
        gliding?.cancel()
        gliding = null
    }

    /**
     * Glides to [target]: its centre moving straight and its scale
     * geometrically, so a zoom out and in reads as one move, not a swing.
     */
    suspend fun glide(target: CanvasCamera) {
        val from = camera
        val centre = CanvasXY(width / 2, (top + height - bottom) / 2)
        val a = from.canvas(centre)
        val b = target.canvas(centre)
        progress.snapTo(0f)
        progress.animateTo(1f, tween(AutomatonCanvasSpec.GLIDE_MILLIS, easing = FastOutSlowInEasing)) {
            val t = value
            val scale = from.scale * (target.scale / from.scale).pow(t)
            val p = CanvasXY(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)
            camera = CanvasCamera(scale, CanvasXY(centre.x - p.x * scale, centre.y - p.y * scale))
        }
        camera = target
    }

    internal fun track(job: Job) {
        stop()
        gliding = job
    }
}

/** What the canvas does outside itself: a card's message goes to the chat, a link to the browser. */
@Immutable
class CanvasActions(
    val onMessage: (String) -> Unit = {},
    val onOpenWeb: (String) -> Unit = {},
    /** A form's answer reached the server: a reply to it is owed. */
    val onAnswered: () -> Unit = {},
)

/**
 * The canvas, full-bleed under the screen's glass bar ([top] is the bar's
 * room, which fits and focuses keep clear).
 */
@Composable
fun AutomatonCanvasView(
    automaton: AutomatonInfo,
    state: CanvasState,
    source: AutomatonCanvasSource,
    log: List<AutomatonLogLine>,
    view: CanvasView,
    top: Dp,
    actions: CanvasActions,
    modifier: Modifier = Modifier,
) {
    val colors = HappyTheme.colors
    val density = LocalDensity.current
    val scope = rememberCoroutineScope()
    val widgets = state.shown.widgets
    val rects = remember(widgets) { listOf(CanvasGeometry.BASE) + widgets.map { it.rect } }
    val bounds = remember(rects) { CanvasGeometry.bounds(rects) }
    val currentRects by rememberUpdatedState(rects)
    val bottom = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
    view.top = top.value
    view.bottom = bottom.value
    var size by remember { mutableStateOf(Size.Zero) }
    val dot = colors.textSecondary.copy(alpha = 0.35f)
    val media = rememberMediaOpener()

    // Placed once it is laid out and read: everything fitted; later, a form the toggle asked for glided to.
    LaunchedEffect(view, state.loaded, size) {
        if (!state.loaded || !view.laidOut || view.placed) return@LaunchedEffect
        view.camera = view.fit(currentRects)
        view.placed = true
    }
    LaunchedEffect(view, view.focus, view.placed, size) {
        val rect = view.focus ?: return@LaunchedEffect
        if (!view.placed) return@LaunchedEffect
        view.focus = null
        view.track(scope.launch { view.glide(view.focusing(rect)) })
    }

    Box(
        modifier
            .fillMaxSize()
            .background(colors.surface)
            .clipToBounds()
            .onSizeChanged {
                with(density) {
                    view.width = it.width.toDp().value
                    view.height = it.height.toDp().value
                }
                size = Size(it.width.toFloat(), it.height.toFloat())
            }
            // The grid follows the camera in the draw phase alone.
            .drawBehind { drawGrid(view.camera, dot, density.density) }
            // Two fingers move the canvas wherever they land, a widget that scrolls or a page included.
            .pointerInput(view) {
                awaitEachGesture {
                    awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                    do {
                        val event = awaitPointerEvent(PointerEventPass.Initial)
                        if (event.changes.count { it.pressed && it.previousPressed } < 2) continue
                        view.stop()
                        val d = density.density
                        val pan = event.calculatePan()
                        val centroid = event.calculateCentroid(useCurrent = false)
                        view.camera = view.camera.zoomed(event.calculateZoom(), CanvasXY(centroid.x / d, centroid.y / d)).panned(pan.x / d, pan.y / d)
                        event.changes.forEach { it.consume() }
                    } while (event.changes.any { it.pressed })
                }
            }
            .pointerInput(view) {
                detectTransformGestures { centroid, pan, zoom, _ ->
                    view.stop()
                    val d = density.density
                    view.camera = view.camera.zoomed(zoom, CanvasXY(centroid.x / d, centroid.y / d)).panned(pan.x / d, pan.y / d)
                }
            }
            .pointerInput(view) {
                detectTapGestures(onDoubleTap = { view.track(scope.launch { view.glide(view.fit(currentRects)) }) })
            }
            .testTag(AutomatonCanvasTags.CANVAS),
    ) {
        if (!state.loaded) {
            CircularProgressIndicator(Modifier.align(Alignment.Center).size(28.dp).testTag(AutomatonCanvasTags.LOADING), color = colors.textSecondary, strokeWidth = 2.dp)
        } else {
            // A widget's box is the size its agent laid it out for: the camera, not the phone's text size, makes it larger.
            CompositionLocalProvider(LocalDensity provides Density(density.density, 1f)) { World(bounds, view) {
                RootCard(automaton, log, place(bounds, CanvasGeometry.BASE))
                for (widget in widgets) key(widget.id) {
                    WidgetCard(widget, place(bounds, widget.rect)) {
                        WidgetContent(widget, state, source, view, actions, media)
                    }
                }
                Arrows(state.shown.arrows, widgets, bounds)
            } }
        }
        CanvasButton(
            Ionicon.LocateOutline, stringResource(R.string.automaton_recenter),
            Modifier.align(Alignment.BottomEnd).padding(end = AutomatonCanvasSpec.buttonMargin, bottom = AutomatonCanvasSpec.buttonMargin + bottom).testTag(AutomatonCanvasTags.RECENTER),
        ) { view.track(scope.launch { view.glide(view.focusing(CanvasGeometry.BASE)) }) }
    }
    MediaPreview(media)
}

/** Everything on the canvas, laid out once at 100% in [bounds], and moved by the camera's one layer. */
@Composable
private fun World(bounds: CanvasBox, view: CanvasView, content: @Composable BoxScope.() -> Unit) {
    Box(
        Modifier
            .wrapContentSize(Alignment.TopStart, unbounded = true)
            .graphicsLayer {
                val camera = view.camera
                transformOrigin = TransformOrigin(0f, 0f)
                scaleX = camera.scale
                scaleY = camera.scale
                translationX = (camera.offset.x + bounds.x * camera.scale) * density
                translationY = (camera.offset.y + bounds.y * camera.scale) * density
            }
            .requiredSize(bounds.w.dp, bounds.h.dp)
            .testTag(AutomatonCanvasTags.WORLD),
        content = content,
    )
}

/** [rect]'s place in the world laid out from [bounds]' corner. */
private fun place(bounds: CanvasBox, rect: GridRect): Modifier {
    val box = CanvasGeometry.box(rect)
    return Modifier.offset((box.x - bounds.x).dp, (box.y - bounds.y).dp).requiredSize(box.w.dp, box.h.dp)
}

/** The grid's dots at its pitch for the camera's scale, over the whole viewport. */
private fun DrawScope.drawGrid(camera: CanvasCamera, color: Color, density: Float) {
    val pitch = CanvasGeometry.gridPitch(camera.scale) * camera.scale * density
    if (pitch <= 0f) return
    val ox = (camera.offset.x * density).mod(pitch)
    val oy = (camera.offset.y * density).mod(pitch)
    val radius = AutomatonCanvasSpec.gridDot.toPx() / 2
    var y = oy
    while (y < size.height) {
        var x = ox
        while (x < size.width) {
            drawCircle(color, radius, Offset(x, y))
            x += pitch
        }
        y += pitch
    }
}

@Composable
private fun CanvasButton(icon: Ionicon, label: String, modifier: Modifier, onClick: () -> Unit) {
    val colors = HappyTheme.colors
    Box(
        modifier
            .size(AutomatonCanvasSpec.button)
            .clip(CircleShape)
            .background(colors.surfaceHigh.copy(alpha = 0.92f))
            .border(0.5.dp, colors.divider, CircleShape)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, 20.dp, colors.text, contentDescription = label)
    }
}

// The automaton's card

@Composable
private fun RootCard(automaton: AutomatonInfo, log: List<AutomatonLogLine>, modifier: Modifier) {
    val colors = HappyTheme.colors
    val shape = RoundedCornerShape(AutomatonCanvasSpec.cardRadius)
    Column(
        modifier
            .clip(shape)
            .background(colors.surfaceHigh)
            .border(0.5.dp, colors.divider, shape)
            .padding(16.dp)
            .testTag(AutomatonCanvasTags.CARD),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        AutomatonFace(AutomatonSign.of(automaton), AutomatonCanvasSpec.face, 16.dp)
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            if (automaton.restricted) Icon(Ionicon.LockClosed, 14.dp, colors.textSecondary, contentDescription = stringResource(R.string.automations_restricted))
            Text(automaton.name, style = happyTextStyle(20, 26, weight = FontWeight.SemiBold), color = colors.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        automaton.status?.let { AutomatonStatusPill(it) }
        val title = automaton.status?.title?.takeIf { it.isNotBlank() }
        val summary = automaton.status?.summary?.takeIf { it.isNotBlank() }
        title?.let { Text(it, style = happyTextStyle(15, 20, weight = FontWeight.Medium), color = colors.text, maxLines = 3, overflow = TextOverflow.Ellipsis) }
        summary?.let { Text(it, style = happyTextStyle(13, 18), color = colors.textSecondary, maxLines = 4, overflow = TextOverflow.Ellipsis) }
        val lines = log.takeLast(AutomatonCanvasSpec.LOG_LINES)
        if (lines.isNotEmpty()) {
            Box(Modifier.fillMaxWidth().padding(top = 2.dp).height(0.5.dp).background(colors.divider))
            Text(stringResource(R.string.automaton_log), style = happyTextStyle(12, 16, weight = FontWeight.SemiBold), color = colors.textSecondary)
            for (line in lines) {
                Text(line.text, style = happyTextStyle(12, 16), color = colors.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

// Widgets

@Composable
private fun WidgetCard(widget: CanvasWidget, modifier: Modifier, content: @Composable () -> Unit) {
    val colors = HappyTheme.colors
    val shared = if (colors.dark) GenUiColors.Dark else GenUiColors.Light
    val shape = RoundedCornerShape(AutomatonCanvasSpec.cardRadius)
    val ring = if (widget.needsInput) Modifier.border(AutomatonCanvasSpec.needsInputRing, shared.ink(Tone.Accent), shape) else Modifier.border(0.5.dp, colors.divider, shape)
    Column(
        modifier
            .clip(shape)
            .background(colors.surfaceHigh)
            .then(ring)
            .testTag(AutomatonCanvasTags.WIDGET + widget.id),
    ) {
        widget.title?.takeIf { it.isNotBlank() }?.let { title ->
            Row(
                Modifier.fillMaxWidth().padding(start = AutomatonCanvasSpec.cardPadding, end = AutomatonCanvasSpec.cardPadding, top = 10.dp, bottom = 2.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                if (widget.needsInput) Box(Modifier.size(7.dp).clip(CircleShape).background(shared.ink(Tone.Accent)))
                Text(title, style = happyTextStyle(13, 18, weight = FontWeight.SemiBold), color = colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        // The rest of the card, whatever the title left.
        Box(Modifier.fillMaxWidth().weight(1f)) { content() }
    }
}

@Composable
private fun WidgetContent(
    widget: CanvasWidget,
    state: CanvasState,
    source: AutomatonCanvasSource,
    view: CanvasView,
    actions: CanvasActions,
    media: com.slopus.happy.ui.conversation.MediaOpener,
) {
    when (val content = widget.content) {
        is CanvasContent.GenUi -> if (content.render == null) Loading() else GenUiWidget(widget, content, source, view, actions)
        is CanvasContent.Markdown -> content.text?.let { MarkdownWidget(it) } ?: Loading()
        is CanvasContent.Activity -> state.activities[content.activityId]?.let { ActivityWidget(it, source, actions) } ?: Loading()
        is CanvasContent.Html -> HtmlWidget(widget, content, source, view)
        is CanvasContent.File -> FileWidget(widget, content, source, media)
        is CanvasContent.Unknown -> Unavailable()
    }
}

@Composable
private fun Loading() {
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        CircularProgressIndicator(Modifier.size(20.dp), color = HappyTheme.colors.textSecondary, strokeWidth = 2.dp)
    }
}

@Composable
private fun Unavailable() {
    Text(
        stringResource(R.string.automaton_widget_unavailable),
        style = happyTextStyle(13, 18), color = HappyTheme.colors.textSecondary,
        modifier = Modifier.padding(AutomatonCanvasSpec.cardPadding),
    )
}

/** A Gen UI card; a form answers through the canvas (`POST …/form`), as a chat form does through its call. */
@Composable
private fun GenUiWidget(widget: CanvasWidget, content: CanvasContent.GenUi, source: AutomatonCanvasSource, view: CanvasView, actions: CanvasActions) {
    val pictures = remember(content.images) { GenUiPicture.list(content.images) }
    val document = remember(content.render, pictures) { GenUiMessage.document(content.render, pictures.keys) }
    val state = view.card(widget.id)
    val form = rememberUpdatedState(content.form)
    val couldNotSend = stringResource(R.string.genui_form_send_failed)
    val onAnswered by rememberUpdatedState(actions.onAnswered)
    val forms = remember(widget.id, document, couldNotSend) {
        if (!GenUiForms.isForm(document)) return@remember null
        val order = GenUiForms.inputs(document).map { it.second.name }
        GenUiFormHost(
            form = { form.value },
            served = { true },
            send = { element, values, draft ->
                if (draft.sending == null) {
                    val id = draft.idFor(JsonObject(mapOf("element" to JsonPrimitive(element), "values" to values)))
                    draft.begin(element)
                    view.scope.launch {
                        val answer = source.submit(widget.id, id, element, values)
                        draft.settle(answer, order, couldNotSend)
                        if (answer is FormAnswer.Taken || answer is FormAnswer.Closed) view.answered(widget.id)
                        if (answer is FormAnswer.Taken) onAnswered()
                    }
                }
            },
        )
    }
    val host = remember(widget.id, pictures, forms, actions) { cardHost(pictures, forms, actions, "canvas/${source.automatonId}/${widget.id}") { index -> source.media(widget.id, index) } }
    Column(Modifier.fillMaxSize().widgetScroll().padding(vertical = 8.dp)) {
        GenUiView(document, Modifier, host, state, inset = AutomatonCanvasSpec.cardPadding)
    }
}

/** An activity's card as its feed shows it, its author's header left out. */
@Composable
private fun ActivityWidget(activity: CanvasActivity, source: AutomatonCanvasSource, actions: CanvasActions) {
    val pictures = remember(activity.images) { GenUiPicture.list(activity.images) }
    val document = remember(activity.render, pictures) { activity.render?.let { GenUiMessage.document(it, pictures.keys) } }
    val state = remember(activity.id) { GenUiState() }
    val host = remember(activity.id, pictures, actions) { cardHost(pictures, null, actions, "activity/${activity.id}") { index -> source.activityMedia(activity.id, index) } }
    Column(Modifier.fillMaxSize().widgetScroll().padding(vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(Modifier.padding(horizontal = AutomatonCanvasSpec.cardPadding), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(
                activity.status.title, style = happyTextStyle(15, 20, weight = FontWeight.SemiBold), color = HappyTheme.colors.text,
                maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false),
            )
            AutomatonStatusPill(activity.status)
        }
        document?.let { GenUiView(it, Modifier, host, state, inset = AutomatonCanvasSpec.cardPadding) }
    }
}

/** The host a canvas card draws through: messages to the chat, https links out, pictures from [read]. */
private fun cardHost(
    pictures: Map<String, GenUiPicture>,
    forms: GenUiFormHost?,
    actions: CanvasActions,
    cacheKey: String,
    read: suspend (Int) -> ByteArray,
): GenUiHost = GenUiHost(
    supports = { action ->
        when (action) {
            is Action.Message, is Action.Copy -> true
            is Action.Open -> GenUiMessage.safeHttps(action.url)
            is Action.Unsupported -> false
            else -> forms != null && GenUiMessage.enables(action, false)
        }
    },
    onAction = { _, action ->
        when (action) {
            is Action.Message -> actions.onMessage(action.text)
            is Action.Open -> if (GenUiMessage.safeHttps(action.url)) actions.onOpenWeb(action.url)
            else -> Unit
        }
    },
    cached = { null },
    load = { file -> pictures[file]?.let { picture -> runCatching { read(picture.index) }.getOrNull() } },
    key = { file -> pictures[file]?.let { "$cacheKey/${it.index}" } },
    form = forms,
)

@Composable
private fun MarkdownWidget(text: String) {
    val blocks = remember(text) { parseMessageMarkdown(text) }
    val density = LocalDensity.current
    // Set as desktop's cards are, 15 on 24: in the chat's own 16 on 25 what fills a box there runs past its foot
    // here. The chat's margins over the first block and under the last are the card's own padding.
    CompositionLocalProvider(LocalDensity provides Density(density.density, density.fontScale * AutomatonCanvasSpec.MARKDOWN_SCALE)) {
        Column(
            Modifier.fillMaxSize().widgetScroll()
                .padding(start = AutomatonCanvasSpec.cardPadding, end = AutomatonCanvasSpec.cardPadding, top = AutomatonCanvasSpec.cardPadding - MarkdownSpec.textMarginTop, bottom = AutomatonCanvasSpec.cardPadding - MarkdownSpec.textMarginBottom),
        ) {
            MarkdownView(blocks)
        }
    }
}

/** A file's card; a tap opens it in the app's viewer, or another app where it has none. */
@Composable
private fun FileWidget(widget: CanvasWidget, content: CanvasContent.File, source: AutomatonCanvasSource, media: com.slopus.happy.ui.conversation.MediaOpener) {
    val colors = HappyTheme.colors
    val key = "canvas:${source.automatonId}:${widget.id}:${content.digest}"
    val item = remember(content) { MediaItem(kind = "file", name = content.name, mimeType = content.mediaType, size = content.size.toDouble()) }
    val opening = media.state(key)
    Column(
        Modifier.fillMaxSize().clickable { media.open(key, item, inApp = true) { source.file(widget.id) } }.padding(AutomatonCanvasSpec.cardPadding),
        verticalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(Modifier.size(56.dp).clip(RoundedCornerShape(12.dp)).background(colors.surfaceHighest), contentAlignment = Alignment.Center) {
            if (opening is com.slopus.happy.ui.conversation.MediaOpening.Reading) {
                CircularProgressIndicator(Modifier.size(22.dp), color = colors.textSecondary, strokeWidth = 2.dp)
            } else {
                Icon(Ionicon.DocumentOutline, 28.dp, colors.textSecondary)
            }
        }
        Text(content.name, style = happyTextStyle(14, 19, weight = FontWeight.Medium), color = colors.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
        Text(fileLine(androidx.compose.ui.platform.LocalContext.current, content), style = happyTextStyle(12, 16), color = colors.textSecondary, maxLines = 1)
        Text(stringResource(R.string.automaton_open_file), style = happyTextStyle(13, 18, weight = FontWeight.SemiBold), color = colors.textLink)
    }
}

private fun fileLine(context: android.content.Context, content: CanvasContent.File): String {
    val kind = content.name.substringAfterLast('.', "").uppercase().ifEmpty { content.mediaType.substringAfter('/').uppercase() }
    return "$kind · ${android.text.format.Formatter.formatShortFileSize(context, content.size)}"
}

/**
 * A page run sandboxed: its scripts on, nothing of the app's (no files, no
 * storage, no new windows), from no origin, and never navigating away.
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
private fun HtmlWidget(widget: CanvasWidget, content: CanvasContent.Html, source: AutomatonCanvasSource, view: CanvasView) {
    val html by produceState<String?>(null, widget.id, content.digest) {
        value = runCatching { source.html(widget.id) }.getOrNull()
    }
    val page = html
    if (page == null) {
        Loading()
        return
    }
    AndroidView(
        factory = { context ->
            CanvasWebView(context) { view.camera.scale }.apply {
                settings.javaScriptEnabled = true
                settings.allowFileAccess = false
                settings.allowContentAccess = false
                settings.domStorageEnabled = false
                settings.javaScriptCanOpenWindowsAutomatically = false
                settings.setSupportMultipleWindows(false)
                settings.setGeolocationEnabled(false)
                webViewClient = object : WebViewClient() {
                    // A widget follows no navigation, so it never loads an invite either.
                    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = true
                }
                setBackgroundColor(android.graphics.Color.TRANSPARENT)
                isVerticalScrollBarEnabled = false
            }
        },
        update = { web ->
            if (web.tag != content.digest) {
                web.tag = content.digest
                web.loadDataWithBaseURL(null, page, "text/html", "utf-8", null)
            }
        },
        onRelease = { it.destroy() },
        modifier = Modifier.fillMaxSize(),
    )
}

/**
 * A page inside the canvas's scaled layer. Compose hands a view its touches moved to the view's corner but not
 * scaled back with the layer, so at any zoom but 100% they would land off what is under the finger: they are
 * scaled back here.
 */
private class CanvasWebView(context: android.content.Context, private val scale: () -> Float) : WebView(context) {
    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        val by = 1f / scale()
        val own = MotionEvent.obtain(event).apply { transform(Matrix().apply { setScale(by, by) }) }
        try {
            return super.dispatchTouchEvent(own)
        } finally {
            own.recycle()
        }
    }
}

/** Scrolls what a widget's box is too short for; one it all fits in leaves the drag to the canvas. */
@Composable
private fun Modifier.widgetScroll(): Modifier {
    val scroll = rememberScrollState()
    return verticalScroll(scroll, enabled = scroll.canScrollForward || scroll.canScrollBackward)
}

// Arrows

@Composable
private fun BoxScope.Arrows(arrows: List<CanvasArrow>, widgets: List<CanvasWidget>, bounds: CanvasBox) {
    if (arrows.isEmpty()) return
    val colors = HappyTheme.colors
    val shared = if (colors.dark) GenUiColors.Dark else GenUiColors.Light
    val measurer = rememberTextMeasurer()
    val labelStyle = TextStyle(fontSize = 12.sp, color = colors.text)
    val labelFill = colors.surfaceHigh
    val routes = remember(arrows, widgets) {
        val rects = widgets.associate { it.id to it.rect } + (CanvasGeometry.BASE_ID to CanvasGeometry.BASE)
        arrows.mapNotNull { arrow ->
            val from = rects[arrow.from.widget] ?: return@mapNotNull null
            val to = rects[arrow.to.widget] ?: return@mapNotNull null
            arrow to CanvasGeometry.route(
                arrow.shape,
                CanvasGeometry.anchor(from, arrow.from.side, arrow.from.index), arrow.from.side,
                CanvasGeometry.anchor(to, arrow.to.side, arrow.to.index), arrow.to.side,
            )
        }
    }
    androidx.compose.foundation.Canvas(Modifier.matchParentSize()) {
        val d = density
        fun at(p: CanvasXY) = Offset((p.x - bounds.x) * d, (p.y - bounds.y) * d)
        for ((arrow, route) in routes) {
            val color = arrowColor(arrow.color, colors.text, shared)
            val width = arrow.width.coerceIn(1, 3)
            val path = Path().apply {
                at(route.start).let { moveTo(it.x, it.y) }
                for (segment in route.segments) when (segment) {
                    is ArrowRoute.Segment.Line -> at(segment.to).let { lineTo(it.x, it.y) }
                    is ArrowRoute.Segment.Curve -> {
                        val c1 = at(segment.c1)
                        val c2 = at(segment.c2)
                        val to = at(segment.to)
                        cubicTo(c1.x, c1.y, c2.x, c2.y, to.x, to.y)
                    }
                }
            }
            val dashes = CanvasGeometry.dashes(arrow.line, width).map { it * d }.toFloatArray()
            drawPath(
                path, color,
                style = Stroke(
                    width * d,
                    cap = if (arrow.line == ArrowLine.Dotted) StrokeCap.Round else StrokeCap.Butt,
                    join = StrokeJoin.Round,
                    pathEffect = if (dashes.isEmpty()) null else PathEffect.dashPathEffect(dashes),
                ),
            )
            if (arrow.headEnd) drawHead(CanvasGeometry.head(route.end, route.endDirection, width).map(::at), color)
            if (arrow.headStart) drawHead(CanvasGeometry.head(route.start, route.startDirection, width).map(::at), color)
            arrow.label?.takeIf { it.isNotBlank() }?.let { label ->
                val laid = measurer.measure(label, labelStyle.copy(color = color))
                val middle = at(route.middle)
                val padX = 6 * d
                val padY = 2 * d
                val topLeft = Offset(middle.x - laid.size.width / 2f, middle.y - laid.size.height / 2f)
                drawRoundRect(
                    labelFill, Offset(topLeft.x - padX, topLeft.y - padY),
                    Size(laid.size.width + padX * 2, laid.size.height + padY * 2), CornerRadius(6 * d),
                )
                drawText(laid, topLeft = topLeft)
            }
        }
    }
}

private fun DrawScope.drawHead(corners: List<Offset>, color: Color) {
    if (corners.size < 3) return
    drawPath(Path().apply { moveTo(corners[0].x, corners[0].y); lineTo(corners[1].x, corners[1].y); lineTo(corners[2].x, corners[2].y); close() }, color)
}

/** An arrow's colour name as the theme has it: text, muted, accent, or a chart colour (`chart-1`…`chart-6`). */
internal fun arrowColor(name: String, text: Color, shared: GenUiColors): Color = when {
    name == "text" -> text
    name == "accent" -> shared.ink(Tone.Accent)
    name.startsWith("chart-") -> name.removePrefix("chart-").toIntOrNull()?.let { n -> shared.palette[Math.floorMod(n - 1, shared.palette.size)] } ?: shared.muted
    else -> shared.muted
}
