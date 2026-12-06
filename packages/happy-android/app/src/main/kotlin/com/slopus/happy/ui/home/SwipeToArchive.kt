package com.slopus.happy.ui.home

import androidx.compose.animation.core.Animatable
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
 */
@Composable
internal fun SwipeToArchive(
    enabled: Boolean,
    onArchive: () -> Unit,
    modifier: Modifier = Modifier,
    leave: Boolean = false,
    workspace: Boolean = false,
    content: @Composable androidx.compose.foundation.layout.BoxScope.() -> Unit,
) {
    val colors = HappyTheme.colors
    val actionWidth = with(LocalDensity.current) { FlatRowSpec.swipeAction.toPx() }
    val offset = remember { Animatable(0f) }
    val scope = rememberCoroutineScope()
    Box(modifier = modifier.fillMaxWidth().clipToBounds()) {
        // Drawn only once the row moves: at rest its red would fringe a card's rounded corners.
        Box(modifier = Modifier.matchParentSize().drawWithContent { if (offset.value < 0f) drawContent() }, contentAlignment = Alignment.CenterEnd) {
            Column(
                modifier = Modifier
                    .width(FlatRowSpec.swipeAction)
                    .fillMaxHeight()
                    .testTag(FlatRowTags.ARCHIVE_ACTION)
                    .background(colors.status.error)
                    .clickable(enabled = enabled) {
                        scope.launch { offset.animateTo(0f) }
                        onArchive()
                    },
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center,
            ) {
                Icon(if (leave) Ionicon.ExitOutline else Ionicon.ArchiveOutline, size = FlatRowSpec.swipeIcon, color = Color.White)
                Text(
                    text = stringResource(
                        when {
                            leave -> R.string.task_leave
                            workspace -> R.string.agent_home_archive_workspace
                            else -> R.string.session_info_archive_session
                        },
                    ),
                    style = FlatRowSpec.swipeText,
                    color = Color.White,
                    textAlign = TextAlign.Center,
                    maxLines = 2,
                    modifier = Modifier.padding(top = 4.dp),
                )
            }
        }
        Box(
            modifier = Modifier
                .offset { IntOffset(offset.value.roundToInt(), 0) }
                .pointerInput(enabled, actionWidth) {
                    if (!enabled) return@pointerInput
                    val move = { delta: Float -> scope.launch { offset.snapTo((offset.value + delta).coerceIn(-actionWidth, 0f)) } }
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
                        horizontalDrag(start.id) { change ->
                            tracker.addPointerInputChange(change)
                            move(change.positionChange().x)
                            change.consume()
                        }
                        val open = offset.value < -actionWidth / 2 || tracker.calculateVelocity().x < -1000f
                        scope.launch { offset.animateTo(if (open) -actionWidth else 0f) }
                    }
                },
            content = content,
        )
    }
}
