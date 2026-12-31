package com.slopus.happy.ui.layout

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.hoverable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsHoveredAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.AwaitPointerEventScope
import androidx.compose.ui.input.pointer.PointerEvent
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerIcon
import androidx.compose.ui.input.pointer.pointerHoverIcon
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.node.ModifierNodeElement
import androidx.compose.ui.node.PointerInputModifierNode
import androidx.compose.ui.platform.InspectorInfo
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.coerceIn
import androidx.compose.ui.unit.dp
import androidx.window.layout.FoldingFeature
import androidx.window.layout.WindowInfoTracker
import com.slopus.happy.R
import com.slopus.happy.model.settings.LocalSettingsValues
import com.slopus.happy.ui.tablet.TabletShellSpec
import com.slopus.happy.ui.theme.HappyTheme
import kotlin.math.abs
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.collectLatest

/**
 * A fold that runs down the window, in the window's own coordinates.
 * [separating]: half open, or a gap between two screens, so nothing may lie
 * across it; else a flat screen's crease, which only controls keep off.
 */
data class Hinge(val left: Dp, val right: Dp, val separating: Boolean)

/** The window's [Hinge]; null without one, or where it runs across. */
val LocalHinge = staticCompositionLocalOf<Hinge?> { null }

@Composable
fun rememberHinge(): Hinge? {
    val given = LocalHinge.current
    val context = LocalContext.current
    val density = LocalDensity.current
    val hinge by produceState<Hinge?>(null, context, density) {
        try {
            WindowInfoTracker.getOrCreate(context).windowLayoutInfo(context).collect { info ->
                value = info.displayFeatures.filterIsInstance<FoldingFeature>().firstOrNull { it.orientation == FoldingFeature.Orientation.VERTICAL }?.let {
                    with(density) { Hinge(it.bounds.left.toDp(), it.bounds.right.toDp(), it.isSeparating) }
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // No window to ask (a preview, a test): none.
        }
    }
    return given ?: hinge
}

/** Where a panel [width] wide ends; over a separating hinge the next begins [gap] later and the divider is [held]. */
data class PanelPlace(val width: Dp, val gap: Dp = 0.dp, val held: Boolean = false)

/**
 * How wide the panels beside each other are: the home list, the main panel,
 * and in it a task's content and its conversation. A rule of the room there
 * is, never of the device (research/foldable-layout.md, "Panels").
 */
object PanelRules {
    /** The least of the home list, dragged; as it comes it is [TabletShellSpec.sidebarWidth]. */
    val homeMin = 280.dp
    val homeMax = 480.dp
    /** The main panel's least beside it. */
    val mainMin = 400.dp
    /** The least the content keeps beside its conversation: a phone's width. */
    val contentMin = 360.dp
    val conversationMin = 340.dp
    /** The least room both stand side by side in. */
    val pairMin = contentMin + conversationMin
    /** A window lower than this (Material's compact height: a phone on its side) isn't made room in. */
    val heightMin = 480.dp
    /** A divider's touch target, and so how far its middle keeps from a hinge is half of it. */
    val target = 48.dp

    private fun roomy(window: WindowLayout) = window.height >= heightMin

    fun homeRange(window: Dp, pair: Boolean): ClosedRange<Dp> =
        homeMin..(window - if (pair) pairMin else mainMin).coerceIn(homeMin, homeMax)

    /** The home list's width by the person's [width] or, null, as it comes. */
    fun homePreferred(window: Dp, width: Dp?): Dp = (width ?: TabletShellSpec.sidebarWidth(window)).coerceIn(homeRange(window, pair = false))

    /** As narrow as a home list of [preferred] gets by itself for the [pair][pairMin] before it goes. */
    private fun homeLeast(preferred: Dp): Dp = minOf(preferred, TabletShellSpec.sidebarMinWidth)

    /** The home list's width, [pair] when content and conversation are beside it; null where it gives them its room. */
    fun home(window: WindowLayout, preferred: Dp, pair: Boolean): Dp? = when {
        !pair || !fits(window, preferred) -> preferred
        window.width - homeLeast(preferred) < pairMin -> null
        else -> minOf(preferred, window.width - pairMin)
    }

    /** Whether content and conversation stand side by side, with a home list of [home] wanted beside them or none. */
    fun fits(window: WindowLayout, home: Dp?): Boolean = when {
        home != null && window.width - homeLeast(home) >= pairMin -> true
        window.width < pairMin -> false
        else -> roomy(window) || (home == null && window.isTablet)
    }

    fun conversationRange(page: Dp): ClosedRange<Dp> = conversationMin..(page - contentMin).coerceAtLeast(conversationMin)

    fun conversationPreferred(window: Dp, width: Dp?): Dp = width ?: TabletShellSpec.sidebarWidth(window)

    /**
     * A panel [preferred] wide from its edge of a room [room] wide, held to
     * [range]. It ends at a separating [hinge] where both sides are usable
     * there; a flat one's crease keeps the divider's whole target off it.
     */
    fun place(preferred: Dp, range: ClosedRange<Dp>, hinge: ClosedRange<Dp>?, separating: Boolean, room: Dp): PanelPlace {
        val width = preferred.coerceIn(range)
        if (hinge == null) return PanelPlace(width)
        val split = PanelPlace(hinge.start, hinge.endInclusive - hinge.start, held = true)
        val usable = hinge.start >= homeMin && room - hinge.endInclusive >= homeMin
        if (separating && usable) return split
        val before = hinge.start - target / 2
        val after = hinge.endInclusive + target / 2
        if (width <= before || width >= after) return PanelPlace(width)
        val beside = listOf(before, after).filter { it in range }.minByOrNull { abs((it - width).value) }
        return when {
            beside != null -> PanelPlace(beside)
            usable -> split
            else -> PanelPlace(width)
        }
    }
}

/** The hinge as measured from the window's start edge, or its end. */
fun Hinge.fromStart(window: Dp, direction: LayoutDirection): ClosedRange<Dp> = if (direction == LayoutDirection.Ltr) left..right else (window - right)..(window - left)
fun Hinge.fromEnd(window: Dp, direction: LayoutDirection): ClosedRange<Dp> = fromStart(window, if (direction == LayoutDirection.Ltr) LayoutDirection.Rtl else LayoutDirection.Ltr)

/** The panels whose width is the person's, each kept on the device by itself. */
enum class Panel(internal val read: (LocalSettingsValues) -> Float?, internal val write: LocalSettingsValues.(Float?) -> LocalSettingsValues) {
    Home({ it.homePanelWidth }, { copy(homePanelWidth = it) }),
    Conversation({ it.conversationPanelWidth }, { copy(conversationPanelWidth = it) }),
}

/** Where the widths are kept ([com.slopus.happy.config.LocalSettings]). */
class PanelWidths(val values: StateFlow<LocalSettingsValues>, val change: ((LocalSettingsValues) -> LocalSettingsValues) -> Unit)

/** Null keeps a width only as long as its page. */
val LocalPanelWidths = staticCompositionLocalOf<PanelWidths?> { null }

/**
 * A divider and the [width] the person gave the panel beside it, null as it
 * comes. While it is dragged ([target]) the panels are moved as they are and
 * only the divider's place is new, frame by frame; they are laid out at their
 * new width once the finger rests, or lets go. So neither a transcript nor a
 * web page is laid out for a frame of the drag.
 */
@Stable
class PanelDivider internal constructor(width: Dp?, private val save: (Dp?) -> Unit) {
    var width by mutableStateOf(width)
        internal set
    /** Where the finger has it, as the panel's width in pixels; null at rest. */
    var target by mutableStateOf<Float?>(null)
        internal set

    /** How much wider than the [laid] pixels the panel is to look. Read where it is placed. */
    fun moved(laid: Int): Int = target?.let { it.toInt() - laid } ?: 0

    internal fun settle(width: Dp?) {
        this.width = width
        target = null
        save(width)
    }

    internal companion object {
        const val RESTS_MILLIS = 120L
    }
}

@Composable
fun rememberPanelDivider(panel: Panel): PanelDivider {
    val widths = LocalPanelWidths.current
    val density = LocalDensity.current
    val stored = widths?.values?.collectAsState()?.value?.let(panel.read)?.dp
    val divider = remember(widths, panel) {
        PanelDivider(widths?.values?.value?.let(panel.read)?.dp) { width -> widths?.change?.invoke { panel.write(it, width?.value) } }
    }
    if (widths != null) LaunchedEffect(divider, stored) { if (divider.target == null) divider.width = stored }
    LaunchedEffect(divider, density) {
        snapshotFlow { divider.target }.collectLatest { target ->
            if (target == null) return@collectLatest
            delay(PanelDivider.RESTS_MILLIS)
            divider.width = with(density) { target.toDp() }
        }
    }
    return divider
}

/**
 * [divider]'s touch target, [PanelRules.target] wide and as high as the
 * panels, its middle over the hairline between them, which the panels draw.
 * It lies over both panels' edges and takes from them only what is its own: a
 * sideways drag, and a double tap on what takes no tap. Taps, scrolls and long
 * presses there are the panels'; what is held before it is dragged is the
 * divider's only next to the line. [laid] is the panel's width as it is laid
 * out, and [toEnd] whether it grows as the divider goes toward the end.
 */
@Composable
fun PanelDividerHandle(divider: PanelDivider, laid: Dp, range: ClosedRange<Dp>, toEnd: Boolean, words: String, modifier: Modifier = Modifier) {
    val density = LocalDensity.current
    val sign = if (toEnd == (LocalLayoutDirection.current == LayoutDirection.Ltr)) 1f else -1f
    val now by rememberUpdatedState(laid)
    val within by rememberUpdatedState(range)
    val hover = remember { MutableInteractionSource() }
    val hovered by hover.collectIsHoveredAsState()
    val reset = stringResource(R.string.panel_reset)
    // Gone while it is dragged (a fold, a call): where it is stays, and nothing hangs.
    androidx.compose.runtime.DisposableEffect(divider) { onDispose { divider.target = null } }
    Box(
        modifier.width(PanelRules.target).fillMaxHeight().then(SharesTouches).pointerInput(divider, sign) {
            var tapped = Long.MIN_VALUE / 2
            awaitEachGesture {
                val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                val held = abs(down.position.x - size.width / 2) <= NEAR.toPx()
                val free = awaitPointerEvent(PointerEventPass.Final).changes.none { it.isConsumed }
                val press = if (held) pressed(down.id, viewConfiguration.touchSlop) else withTimeoutOrNull(viewConfiguration.longPressTimeoutMillis) { pressed(down.id, viewConfiguration.touchSlop) }
                when (press) {
                    is Press.Tap -> {
                        val again = down.uptimeMillis - tapped <= viewConfiguration.doubleTapTimeoutMillis
                        tapped = if (free && !again) press.at else Long.MIN_VALUE / 2
                        if (free && again) divider.settle(null)
                    }
                    is Press.Drag -> {
                        var width = now.toPx() + press.by * sign
                        fun follow() { divider.target = width.coerceIn(within.start.toPx(), within.endInclusive.toPx()) }
                        follow()
                        while (true) {
                            val change = awaitPointerEvent(PointerEventPass.Initial).changes.firstOrNull { it.id == down.id } ?: break
                            width += change.positionChange().x * sign
                            change.consume()
                            if (!change.pressed) break
                            follow()
                        }
                        divider.settle(divider.target?.toDp())
                    }
                    else -> Unit
                }
            }
        },
        contentAlignment = Alignment.Center,
    ) {
        val lit = hovered || divider.target != null
        Box(Modifier.width(NEAR * 2).fillMaxHeight().hoverable(hover).pointerHoverIcon(resize), contentAlignment = Alignment.Center) {
            if (lit) Box(Modifier.width(3.dp).fillMaxHeight().background(HappyTheme.colors.textSecondary).testTag(LIT))
        }
        Box(
            Modifier.width(PanelRules.target).height(PanelRules.target * 2).semantics {
                contentDescription = words
                progressBarRangeInfo = ProgressBarRangeInfo(now.value.coerceIn(range.start.value, range.endInclusive.value), range.start.value..range.endInclusive.value)
                setProgress { divider.settle(it.dp.coerceIn(range)); true }
                customActions = listOf(CustomAccessibilityAction(reset) { divider.settle(null); true })
            },
        ) { Box(Modifier.fillMaxSize()) }
    }
}

/** How near the line what is held and then dragged is the divider's: less than the panels' own 16 inset, where their words start. */
private val NEAR = 12.dp
internal const val LIT = "panel.divider.lit"
private val resize = PointerIcon(android.view.PointerIcon.TYPE_HORIZONTAL_DOUBLE_ARROW)

private sealed interface Press {
    class Tap(val at: Long) : Press
    class Drag(val by: Float) : Press
}

/** What the finger that is down does: a tap, a sideways drag, which it then takes from the panels, or null, something of theirs. */
private suspend fun AwaitPointerEventScope.pressed(id: androidx.compose.ui.input.pointer.PointerId, slop: Float): Press? {
    var moved = Offset.Zero
    while (true) {
        val change = awaitPointerEvent(PointerEventPass.Initial).changes.firstOrNull { it.id == id } ?: return null
        if (!change.pressed) return Press.Tap(change.uptimeMillis)
        if (change.isConsumed) return null
        moved += change.positionChange()
        if (abs(moved.y) > slop && abs(moved.y) >= abs(moved.x)) return null
        if (abs(moved.x) > slop) {
            change.consume()
            return Press.Drag(moved.x - slop * if (moved.x > 0) 1 else -1)
        }
    }
}

/** What lies under this has its touches too, after it. */
private object SharesTouches : ModifierNodeElement<SharesTouches.Node>() {
    override fun create() = Node()
    override fun update(node: Node) = Unit
    override fun hashCode() = 1
    override fun equals(other: Any?) = other === this
    override fun InspectorInfo.inspectableProperties() = Unit

    class Node : Modifier.Node(), PointerInputModifierNode {
        override fun onPointerEvent(pointerEvent: PointerEvent, pass: PointerEventPass, bounds: IntSize) = Unit
        override fun onCancelPointerInput() = Unit
        override fun sharePointerInputWithSiblings() = true
    }
}
