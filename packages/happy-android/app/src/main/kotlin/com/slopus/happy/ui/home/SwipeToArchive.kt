package com.slopus.happy.ui.home

import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.draw.clip
import androidx.compose.runtime.derivedStateOf
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.layout.layout
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.getValue
import androidx.compose.foundation.layout.requiredWidth
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.awaitHorizontalTouchSlopOrCancellation
import androidx.compose.foundation.gestures.horizontalDrag
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.input.pointer.util.addPointerInputChange
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.theme.HappyTheme
import kotlin.math.roundToInt
import kotlinx.coroutines.launch

/**
 * Swipeable with a right action: dragging left uncovers a 112 Archive
 * button (error red, white archive glyph over "Archive Session") and stops
 * there; it never overshoots. Releasing past half way leaves it open.
 * With [leave] it leaves a task instead: an exit glyph over "Leave task"
 * (happy-ios 36b11c5bf, as Happy Desktop's row control does). With
 * [workspace] it archives a worktree's workspace: the archive glyph over
 * "Archive workspace". A swipe right on a closed row uncovers nothing, so
 * the row leaves it alone: the phone's navigation drawer around home takes
 * it, as it does anywhere else on the screen.
 *
 * With [card], a row inside a home card (iOS SidebarSwipeLayout's motion):
 * the 84 action grows in from the card's trailing edge as far as the row has
 * moved, a pill inset 6 with radius 12, the error red at 18% under its 22
 * glyph in the error red, centred in its last 84 and labelled for TalkBack. Let go past half the action, the row stays
 * open on it; past 55% of the row, the action fills it and acts at once.
 * With [remove] it takes the row out of the new sidebar (iOS's arranged
 * swipe): a remove glyph labelled "Remove from sidebar".
 */
@Composable
internal fun SwipeToArchive(
    enabled: Boolean,
    onArchive: () -> Unit,
    modifier: Modifier = Modifier,
    leave: Boolean = false,
    workspace: Boolean = false,
    remove: Boolean = false,
    card: Boolean = false,
    content: @Composable androidx.compose.foundation.layout.BoxScope.() -> Unit,
) {
    val colors = HappyTheme.colors
    val density = LocalDensity.current
    val actionWidth = with(density) { (if (card) CardSwipeSpec.action else FlatRowSpec.swipeAction).toPx() }
    val offset = remember { Animatable(0f) }
    val scope = rememberCoroutineScope()
    // The gesture outlives a recomposition: it acts as the row is when let go, not as it was when first shown.
    val act by rememberUpdatedState(onArchive)
    var rowWidth by remember { mutableFloatStateOf(0f) }
    Box(modifier = modifier.fillMaxWidth().clipToBounds().onSizeChanged { rowWidth = it.width.toFloat() }) {
        // Drawn only once the row moves: at rest its red would fringe a card's rounded corners. A card's
        // isn't even composed until then, so no row at rest holds an Archive for TalkBack or a lookup.
        val moved by remember { derivedStateOf { offset.value < 0f } }
        if (!card || moved) Box(modifier = Modifier.matchParentSize().drawWithContent { if (offset.value < 0f) drawContent() }, contentAlignment = Alignment.CenterEnd) {
            Column(
                modifier = Modifier
                    // In a card the action is as wide as the row has moved.
                    .then(
                        if (card) Modifier.layout { measurable, constraints ->
                            val width = (-offset.value).roundToInt().coerceIn(0, constraints.maxWidth)
                            val placeable = measurable.measure(constraints.copy(minWidth = width, maxWidth = width))
                            layout(width, placeable.height) { placeable.place(0, 0) }
                        } else Modifier.width(FlatRowSpec.swipeAction),
                    )
                    .fillMaxHeight()
                    // A card's is a pill inset in the row, so the card's corners never meet a square edge.
                    .then(if (card) Modifier.padding(CardSwipeSpec.pillInset).clip(RoundedCornerShape(CardSwipeSpec.pillRadius)) else Modifier)
                    .testTag(FlatRowTags.ARCHIVE_ACTION)
                    .background(if (card) colors.status.error.copy(alpha = CardSwipeSpec.TINT) else colors.status.error)
                    .clickable(enabled = enabled) {
                        scope.launch { offset.animateTo(0f) }
                        onArchive()
                    },
                // A card's glyph keeps to the action's last 84, however far the row has gone.
                horizontalAlignment = if (card) Alignment.End else Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center,
            ) {
                val ink = if (card) colors.status.error else Color.White
                Column(
                    modifier = if (card) Modifier.requiredWidth(CardSwipeSpec.action - CardSwipeSpec.pillInset * 2) else Modifier,
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    val title = stringResource(
                        when {
                            remove -> R.string.sidebar_layout_remove
                            leave -> R.string.task_leave
                            workspace -> R.string.agent_home_archive_workspace
                            card -> R.string.session_archive_action
                            else -> R.string.session_info_archive_session
                        },
                    )
                    val glyph = when {
                        remove -> Ionicon.RemoveCircleOutline
                        leave -> Ionicon.ExitOutline
                        else -> Ionicon.ArchiveOutline
                    }
                    Icon(glyph, size = if (card) CardSwipeSpec.icon else FlatRowSpec.swipeIcon, color = ink, contentDescription = title.takeIf { card })
                    // A card's pill is its glyph alone: the title is what TalkBack says.
                    if (!card) Text(
                        text = title,
                        style = FlatRowSpec.swipeText,
                        color = ink,
                        textAlign = TextAlign.Center,
                        maxLines = 2,
                        modifier = Modifier.padding(top = 4.dp),
                    )
                }
            }
        }
        Box(
            modifier = Modifier
                .offset { IntOffset(offset.value.roundToInt(), 0) }
                .pointerInput(enabled, actionWidth) {
                    if (!enabled) return@pointerInput
                    // A card's row goes as far as the finger does, up to its width; a flat row stops at its action.
                    val reach = { if (card) rowWidth.coerceAtLeast(actionWidth) else actionWidth }
                    val move = { delta: Float -> scope.launch { offset.snapTo((offset.value + delta).coerceIn(-reach(), 0f)) } }
                    awaitEachGesture {
                        val down = awaitFirstDown(requireUnconsumed = false)
                        // Left unconsumed, a swipe right on a closed row goes on to the drawer.
                        val start = awaitHorizontalTouchSlopOrCancellation(down.id) { change, over ->
                            if (over < 0f || offset.value < 0f) {
                                change.consume()
                                move(over)
                            }
                        } ?: return@awaitEachGesture
                        val tracker = VelocityTracker().apply { addPointerInputChange(start) }
                        val completed = horizontalDrag(start.id) { change ->
                            tracker.addPointerInputChange(change)
                            move(change.positionChange().x)
                            change.consume()
                        }
                        if (!completed) {
                            // Taken away (the system's gesture, a call), not let go: the row closes and nothing is done.
                            scope.launch { offset.animateTo(0f) }
                            return@awaitEachGesture
                        }
                        val velocity = tracker.calculateVelocity().x
                        if (card && -offset.value >= cardFullThreshold(rowWidth, actionWidth)) {
                            // Let go filled: it archives, and the row closes behind it.
                            act()
                            scope.launch { offset.animateTo(0f) }
                            return@awaitEachGesture
                        }
                        val flick = if (card) with(density) { CardSwipeSpec.flick.toPx() } else 1000f
                        val open = when {
                            velocity < -flick -> true
                            card && velocity > flick -> false
                            else -> offset.value < -actionWidth / 2
                        }
                        scope.launch { offset.animateTo(if (open) -actionWidth else 0f) }
                    }
                },
            content = content,
        )
    }
}

/** What a row's swipe does, for TalkBack, which can't swipe it: an action of the row's own, called [label]. */
internal fun Modifier.swipeAction(label: String, act: () -> Unit): Modifier = semantics(mergeDescendants = true) {
    customActions = listOf(CustomAccessibilityAction(label) { act(); true })
}

/** A home card row's swipe (iOS SidebarSwipeLayout). */
internal object CardSwipeSpec {
    /** The action's width while the row stands open on it. */
    val action = 84.dp
    val icon = 22.dp
    val pillInset = 6.dp
    val pillRadius = 12.dp
    /** The pill is the error red at this opacity over the card, its glyph the error red itself. */
    const val TINT = 0.18f
    /** How far across the row a swipe archives when let go. */
    const val FULL_FRACTION = 0.55f
    /** A flick this fast (a second) opens or closes the row however little it moved. */
    val flick = 400.dp
}

/** The swipe, in pixels, past which letting go archives a card row [width] wide. */
internal fun cardFullThreshold(width: Float, action: Float): Float = maxOf(action + 1f, width * CardSwipeSpec.FULL_FRACTION)

