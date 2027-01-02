package com.slopus.happy.ui.connection

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.EaseOut
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.MotionDurationScale
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.toRect
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.layoutId
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.hideFromAccessibility
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.ui.components.GlassSpec
import com.slopus.happy.ui.components.HomeCardSpec
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.TopBarSpec
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlin.math.roundToInt

object HomeSearchSpec {
    /** The pill's sides, the cards'. */
    val side = HomeCardSpec.inset
    /** Under the resting pill, before the list's first row and that row's own room. */
    val below = 4.dp
    /** The pill's height and the X's: a row's, more where large text needs it. */
    val minHeight = 48.dp
    private val textRoom = 8.dp
    val glyph = 20.dp
    val glyphGap = 8.dp
    /** The magnifier from the open pill's start. */
    val lead = 14.dp
    /** Between the open pill and the X. */
    val gap = 8.dp
    val closeGlyph = 24.dp
    /** The clear button's room at the open pill's end. */
    val clear = 48.dp
    /** What of a [com.slopus.happy.ui.components.StatePage]'s own room above its content the pill may stand in. */
    val stateOverlap = 40.dp

    /** Critically damped, never past its end; within a hundredth of it after about 0.34 s. */
    val spring = spring<Float>(dampingRatio = 1f, stiffness = 380f, visibilityThreshold = 0.001f)

    /** The cross-fade that stands in for the travel with animations off. */
    const val STILL_MS = 200

    @Composable
    fun height(): Dp = with(LocalDensity.current) { heightOf(this) }

    /** The text's line and its room, no taller than the bar's row. */
    internal fun heightOf(density: Density): Dp = with(density) {
        val text = AgentSearchSpec.field
        val line = text.fontSize.toDp() * (text.lineHeight.value / text.fontSize.value)
        (line + textRoom * 2).coerceIn(minHeight, TopBarSpec.height)
    }

    /** The open pill's top, centred in the bar's row, whose foot is at [foot] px. */
    internal fun openTop(foot: Float, density: Density): Float = with(density) {
        foot - (TopBarSpec.height.toPx() + heightOf(this).toPx()) / 2
    }
}

/** What the travel is measured from, in px, horizontally from the pill's start. */
@Immutable
data class HomeSearchMetrics(
    /** The resting pill, the cards' width. */
    val width: Float,
    val height: Float,
    /** The pill's top at rest, and in the header's row. */
    val restTop: Float,
    val openTop: Float,
    /** The magnifier, its gap and the placeholder. */
    val group: Float,
    val lead: Float,
    val gap: Float,
)

/** Home's search at one moment of its travel ([homeSearchFrame]). */
@Immutable
data class HomeSearchFrame(
    val top: Float,
    val width: Float,
    /** The magnifier's start; the placeholder keeps its gap after it. */
    val glyphStart: Float,
    /** The X's scale, and its centre from the pill's start: its end stays where the resting pill's was. */
    val closeScale: Float,
    val closeCenter: Float,
    val closeAlpha: Float,
)

/**
 * Where the pill, its words and the X stand at [progress] of the way from
 * the list (0) to the header's row (1). The pill goes up and gives up its
 * end to the X, whose own end never moves, so the room between them opens
 * with it.
 */
fun homeSearchFrame(progress: Float, m: HomeSearchMetrics): HomeSearchFrame {
    val p = progress.coerceIn(0f, 1f)
    return HomeSearchFrame(
        top = lerp(m.restTop, m.openTop, p),
        width = m.width - (m.height + m.gap) * p,
        glyphStart = lerp((m.width - m.group) / 2, m.lead, p),
        closeScale = p,
        closeCenter = m.width - m.height * p / 2,
        closeAlpha = (p / 0.3f).coerceAtMost(1f),
    )
}

/** How far the header and the list have gone up with the pill: its own way, and none for one resting above the header's row. */
fun homeSearchShift(progress: Float, restTop: Float, openTop: Float): Float =
    (restTop - openTop).coerceAtLeast(0f) * progress.coerceIn(0f, 1f)

/** The header's own controls: gone by three quarters of the way, as Telegram's are. */
fun homeSearchHeaderAlpha(progress: Float): Float = 1 - ((progress - 0.2f) / 0.55f).coerceIn(0f, 1f)

/** The results over the list, which show once the header has begun to go; their ground covers the list as they come. */
fun homeSearchResultsAlpha(progress: Float): Float = ((progress - 0.25f) / 0.75f).coerceIn(0f, 1f)

private fun lerp(from: Float, to: Float, t: Float) = from + (to - from) * t

/**
 * The one progress the phone's search moves by, 0 in the list and 1 in the
 * header: interrupted, it turns round from where it is with the speed it
 * has. Read it while laying out or drawing, never while composing;
 * [started] is for that. With [still] (animations off) nothing travels:
 * everything fades between its two places.
 */
@Stable
class HomeSearchTravel(open: Boolean, val still: Boolean) {
    private val animation = Animatable(if (open) 1f else 0f, visibilityThreshold = 0.001f)
    val progress: Float get() = animation.value.coerceIn(0f, 1f)

    /** Away from the list, or fully in the header: these change once each a way. */
    val started by derivedStateOf { animation.value > 0f }
    val arrived by derivedStateOf { animation.value >= 1f }

    /** The resting pill's top in the page, null while the list has it scrolled away. */
    private var rest by mutableStateOf<Float?>(null)
    private var page: LayoutCoordinates? = null
    private var owner: Any? = null

    /** The pill's rest, or its place in the header when it has none: then it only fades there ([Modifier.passesUnder]). */
    internal fun restTop(openTop: Float) = rest ?: openTop

    internal suspend fun go(open: Boolean) {
        val target = if (open) 1f else 0f
        // Animations off end every animation at once; the fade is the one that stays.
        if (still) withContext(FullDuration) { animation.animateTo(target, tween(HomeSearchSpec.STILL_MS, easing = EaseOut)) }
        else animation.animateTo(target, HomeSearchSpec.spring)
    }

    internal fun pagePlaced(coordinates: LayoutCoordinates) {
        page = coordinates
    }

    internal fun restPlaced(by: Any, coordinates: LayoutCoordinates) {
        val page = page?.takeIf { it.isAttached } ?: return
        owner = by
        rest = page.localPositionOf(coordinates, Offset.Zero).y
    }

    /** Home's states cross-fade, so the pill of the one leaving may go after the next one's came. */
    internal fun restGone(by: Any) {
        if (owner !== by) return
        owner = null
        rest = null
    }

    private object FullDuration : MotionDurationScale {
        override val scaleFactor = 1f
    }
}

@Composable
fun rememberHomeSearchTravel(open: Boolean, still: Boolean): HomeSearchTravel {
    val travel = remember(still) { HomeSearchTravel(open, still) }
    val scope = rememberCoroutineScope()
    // Not in the effect itself: the way back takes over from the way out, and with it its speed.
    LaunchedEffect(travel, open) { scope.launch { travel.go(open) } }
    return travel
}

/** The header's own controls while the pill pushes them off: up by its way, fading; while search is [open] nothing can touch them. */
internal fun Modifier.searchPushesOff(travel: HomeSearchTravel, open: Boolean): Modifier =
    graphicsLayer {
        val openTop = HomeSearchSpec.openTop(size.height, this)
        translationY = if (travel.still) 0f else -homeSearchShift(travel.progress, travel.restTop(openTop), openTop)
        alpha = if (travel.still) 1 - travel.progress else homeSearchHeaderAlpha(travel.progress)
    }.then(if (open) Modifier.clearAndSetSemantics { hideFromAccessibility() } else Modifier)

/** Home's page under the bar whose foot is at [foot]: it goes up with the pill, and the results cover it. */
@Composable
internal fun HomeSearchPage(travel: HomeSearchTravel, foot: Dp, content: @Composable () -> Unit) {
    Box(
        Modifier.fillMaxSize().graphicsLayer {
            val openTop = HomeSearchSpec.openTop(foot.toPx(), this)
            translationY = if (travel.still) 0f else -homeSearchShift(travel.progress, travel.restTop(openTop), openTop)
        },
    ) {
        // Inside the layer, so a rest measured from here is the same wherever the page has gone.
        Box(Modifier.fillMaxSize().onPlaced(travel::pagePlaced)) { content() }
    }
}

/** The results over the page, standing still at their place as they fade in. */
internal fun Modifier.searchResultsFade(travel: HomeSearchTravel): Modifier =
    graphicsLayer { alpha = if (travel.still) travel.progress else homeSearchResultsAlpha(travel.progress) }

/**
 * Home's search at rest: a pill as wide as the cards and
 * [HomeSearchSpec.height] tall, its magnifier and "Search" centred
 * together, a button that opens search. It is the list's first item, and
 * scrolls under the header's glass with it. From the tap until search has
 * come back it is [HomeSearchOverlay]'s to draw, from this very place.
 * [away] is composed, never read while drawing: a draw between the tap and
 * the composition that brings the overlay would show neither.
 */
@Composable
internal fun HomeSearchRest(travel: HomeSearchTravel, away: Boolean, onOpen: () -> Unit, modifier: Modifier = Modifier) {
    val owner = remember { Any() }
    DisposableEffect(travel) { onDispose { travel.restGone(owner) } }
    Box(modifier.fillMaxWidth(), contentAlignment = Alignment.TopCenter) {
        SearchPill(
            query = "",
            modifier = Modifier
                .contentMaxWidth(LocalWindowLayout.current)
                .padding(horizontal = HomeSearchSpec.side)
                .onGloballyPositioned { travel.restPlaced(owner, it) }
                .graphicsLayer { alpha = if (away && !travel.still) 0f else 1f }
                .clip(CircleShape)
                // Away it has no ripple: the tap's own, never drawn while it is hidden, would play once it is back.
                .clickable(interactionSource = null, indication = if (away && !travel.still) null else LocalIndication.current, role = Role.Button, onClick = onOpen)
                .testTag(AgentHomeTags.SEARCH),
        )
    }
}

/**
 * Home's search from the moment it is tapped until it is back in the list:
 * the resting pill itself, over the bar whose foot is at [foot], on its way
 * between the two ([homeSearchFrame]). [open], it holds the text field, its
 * caret at the pill's leading edge from the start.
 */
@Composable
internal fun HomeSearchOverlay(
    travel: HomeSearchTravel,
    foot: Dp,
    open: Boolean,
    query: String,
    onQueryChange: (String) -> Unit,
    onOpen: () -> Unit,
    onClose: () -> Unit,
) {
    Box(
        Modifier
            .fillMaxSize()
            .graphicsLayer { alpha = if (travel.still) travel.progress else 1f }
            .passesUnder(travel, foot),
        contentAlignment = Alignment.TopCenter,
    ) {
        // The header's row is search's while it is open: touches beside the pill don't reach what it pushed off.
        if (open) Box(Modifier.fillMaxWidth().height(foot).pointerInput(Unit) {})
        SearchPill(
            query = query,
            modifier = Modifier.contentMaxWidth(LocalWindowLayout.current).padding(horizontal = HomeSearchSpec.side),
            travel = Travelling(travel, foot, onOpen, onClose),
            field = if (open) onQueryChange else null,
        )
    }
}

private class Travelling(val travel: HomeSearchTravel, val foot: Dp, val onOpen: () -> Unit, val onClose: () -> Unit)

/** Resting under the header, the pill is as hidden by it as the list's rows are, and comes out from there as it goes. */
private fun Modifier.passesUnder(travel: HomeSearchTravel, foot: Dp): Modifier = drawWithContent {
    val bar = foot.toPx()
    val feather = GlassSpec.feather.toPx()
    val p = travel.progress
    if (travel.still || p >= 1f || travel.restTop(HomeSearchSpec.openTop(bar, this)) >= bar + feather) return@drawWithContent drawContent()
    val shown = (p * 2).coerceAtMost(1f)
    val stops = Array(MASK_STEPS + 1) { i ->
        val t = i.toFloat() / MASK_STEPS
        t to Color.Black.copy(alpha = 1 - GlassSpec.featherAlpha(t) * (1 - shown))
    }
    drawIntoCanvas { it.saveLayer(size.toRect(), Paint()) }
    drawContent()
    drawRect(Brush.verticalGradient(*stops, startY = bar, endY = bar + feather), blendMode = BlendMode.DstIn)
    drawIntoCanvas { it.restore() }
}

private const val MASK_STEPS = 8

private enum class Part { Ground, Glyph, Words, Field, Clear, Close }

/** The pill, drawn the same in the list (no [travel], its own height) and on its way (over the whole page). */
@Composable
private fun SearchPill(
    query: String,
    modifier: Modifier,
    travel: Travelling? = null,
    field: ((String) -> Unit)? = null,
) {
    val colors = HappyTheme.colors
    val words = stringResource(R.string.tools_names_search)
    Layout(
        modifier = modifier,
        content = {
            Box(
                Modifier.layoutId(Part.Ground).then(if (travel != null) Modifier.testTag(AgentSearchTags.PILL) else Modifier)
                    .background(colors.surfaceHigh, CircleShape)
                    // On its way back a tap turns it round.
                    .then(if (travel != null && field == null) Modifier.clip(CircleShape).clickable(role = Role.Button, onClickLabel = words, onClick = travel.onOpen) else Modifier),
            )
            Icon(Ionicon.SearchOutline, HomeSearchSpec.glyph, colors.textSecondary, Modifier.layoutId(Part.Glyph).then(if (travel != null) Modifier.testTag(AgentSearchTags.GLYPH) else Modifier))
            if (query.isEmpty()) Text(
                words,
                style = AgentSearchSpec.field,
                color = colors.input.placeholder,
                maxLines = 1,
                // On its way it is the field's hint, which says it itself.
                modifier = Modifier.layoutId(Part.Words).then(if (travel != null) Modifier.clearAndSetSemantics {} else Modifier),
            )
            if (field != null) AgentSearchField(query, field, Modifier.layoutId(Part.Field).semantics { contentDescription = words }, placeholder = "")
            if (field != null && query.isNotEmpty()) Box(Modifier.layoutId(Part.Clear), contentAlignment = Alignment.Center) {
                // Quieter than the X beside it, which ends the search.
                IconButton({ field("") }, Modifier.testTag(AgentSearchTags.CLEAR)) {
                    Icon(Ionicon.CloseCircle, HomeSearchSpec.glyph, colors.textSecondary, contentDescription = stringResource(R.string.agent_search_clear))
                }
            }
            if (travel != null) {
                val close = stringResource(R.string.conversation_close)
                Box(
                    Modifier.layoutId(Part.Close)
                        .testTag(AgentSearchTags.CLOSE)
                        .clip(CircleShape)
                        .background(colors.surfaceHigh)
                        .clickable(role = Role.Button, onClick = travel.onClose)
                        .semantics { contentDescription = close },
                    contentAlignment = Alignment.Center,
                ) { Icon(Ionicon.Close, HomeSearchSpec.closeGlyph, colors.text) }
            }
        },
    ) { measurables, constraints ->
        fun part(id: Part) = measurables.firstOrNull { it.layoutId == id }
        val height = HomeSearchSpec.heightOf(this).roundToPx()
        val glyph = part(Part.Glyph)!!.measure(Constraints())
        val hint = part(Part.Words)?.measure(Constraints())
        val glyphGap = HomeSearchSpec.glyphGap.roundToPx()
        val lead = HomeSearchSpec.lead.roundToPx()
        val gap = HomeSearchSpec.gap.roundToPx()
        val openTop = if (travel == null) 0f else HomeSearchSpec.openTop(travel.foot.toPx(), this)
        val metrics = HomeSearchMetrics(
            width = constraints.maxWidth.toFloat(),
            height = height.toFloat(),
            restTop = travel?.travel?.restTop(openTop) ?: 0f,
            openTop = openTop,
            group = (glyph.width + glyphGap + (hint?.width ?: 0)).toFloat(),
            lead = lead.toFloat(),
            gap = gap.toFloat(),
        )
        // Only this layout reads the progress: a frame of the travel measures the ground and places the rest.
        val frame = homeSearchFrame(if (travel == null) 0f else if (travel.travel.still) 1f else travel.travel.progress, metrics)
        val ground = part(Part.Ground)!!.measure(Constraints.fixed(frame.width.roundToInt().coerceAtLeast(0), height))
        // The field is as wide as it ends from the start.
        val textStart = lead + glyph.width + glyphGap
        val clear = part(Part.Clear)?.measure(Constraints.fixed(HomeSearchSpec.clear.roundToPx(), height))
        val fieldWidth = constraints.maxWidth - height - gap - textStart - (clear?.width ?: lead)
        val text = part(Part.Field)?.measure(Constraints.fixed(fieldWidth.coerceAtLeast(0), height))
        val close = part(Part.Close)?.measure(Constraints.fixed(height, height))
        layout(constraints.maxWidth, if (travel == null) height else constraints.maxHeight) {
            val top = frame.top.roundToInt()
            val start = frame.glyphStart.roundToInt()
            ground.placeRelative(0, top)
            glyph.placeRelative(start, top + (height - glyph.height) / 2)
            hint?.placeRelative(start + glyph.width + glyphGap, top + (height - hint.height) / 2)
            text?.placeRelative(textStart, top)
            clear?.placeRelative(ground.width - clear.width, top)
            close?.placeRelativeWithLayer((frame.closeCenter - height / 2f).roundToInt(), top) {
                scaleX = frame.closeScale
                scaleY = frame.closeScale
                alpha = frame.closeAlpha
            }
        }
    }
}
