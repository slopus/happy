package com.slopus.happy.ui.spaces

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.awaitTouchSlopOrCancellation
import androidx.compose.foundation.gestures.horizontalDrag
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.foundation.gestures.awaitLongPressOrCancellation
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.ui.input.key.*
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.ui.cards.CardListSpec
import com.slopus.happy.ui.theme.HappyTheme
import kotlin.math.abs

/** One shared gesture on the phone drawer and tablet list. A drag reveals an action, never removes a row. */
@Composable
internal fun SpaceShortcut(
    row: AgentFeedRow.OpenSpace, open: () -> Unit,
    content: @Composable (Modifier, () -> Unit) -> Unit,
) {
    val shortcuts = LocalOpenedSpaces.current ?: return content(Modifier, open)
    val remove = stringResource(R.string.spaces_remove_shortcut, row.title)
    val label = stringResource(R.string.friends_remove)
    val textStyle = CardListSpec.subtitle
    val density = LocalDensity.current
    val measurer = rememberTextMeasurer()
    val width = remember(label, density, textStyle) {
        with(density) { maxOf(88.dp, measurer.measure(label, textStyle).size.width.toDp() + 36.dp) }
    }
    val expanded = shortcuts.revealed == row.id
    val direction = if (LocalLayoutDirection.current == LayoutDirection.Rtl) -1f else 1f
    val fill = HappyTheme.colors.textDestructive
    val ink = if (fill.luminance() > 0.179f) Color.Black else Color.White
    DisposableEffect(shortcuts, row.id) {
        onDispose { if (shortcuts.revealed == row.id) shortcuts.revealed = null }
    }
    var removeBounds by remember(row.id) { mutableStateOf<Rect?>(null) }
    var drag by remember(row.id) { mutableStateOf<Float?>(null) }
    val amount by animateFloatAsState(drag ?: if (expanded) 1f else 0f,
        animationSpec = if (drag != null) snap() else tween(160), label = "spaceShortcut")
    val action = Modifier.onPreviewKeyEvent { event ->
        val revealKey = if (direction == 1f) Key.DirectionLeft else Key.DirectionRight
        when {
            event.type != KeyEventType.KeyDown -> false
            event.key == Key.Delete || event.key == Key.Menu || event.key == revealKey -> {
                shortcuts.revealed = row.id
                true
            }
            event.key == Key.Escape && expanded -> { shortcuts.revealed = null; true }
            else -> false
        }
    }.semantics {
        customActions = listOf(CustomAccessibilityAction(remove) { shortcuts.remove(row.id); true })
    }
    Box(Modifier.fillMaxWidth().clipToBounds().testTag("space.shortcut.${row.id}")
        .pointerInput(shortcuts, row.id) {
            awaitEachGesture {
                val down = awaitFirstDown(requireUnconsumed = false)
                if (awaitLongPressOrCancellation(down.id) != null) {
                    shortcuts.revealed = row.id
                    waitForUpOrCancellation(PointerEventPass.Initial)?.consume()
                }
            }
        }
        .pointerInput(shortcuts, row.id, width, direction) {
            val distance = width.toPx()
            awaitEachGesture {
                val down = awaitFirstDown(requireUnconsumed = false)
                val wasOpen = shortcuts.revealed == row.id
                if (wasOpen) shortcuts.insideDown = down.uptimeMillis
                var dx = 0f
                val slop = awaitTouchSlopOrCancellation(down.id) { change, over ->
                    // Leave vertical movement to the list, and right drags on closed rows to the drawer.
                    if (abs(over.x) > abs(over.y) && (wasOpen || over.x * direction < 0f)) {
                        dx = over.x * direction
                        change.consume()
                    }
                } ?: return@awaitEachGesture
                val initial = if (wasOpen) 1f else 0f
                drag = (initial - dx / distance).coerceIn(0f, 1f)
                try {
                    val completed = horizontalDrag(slop.id) { change ->
                        dx += change.positionChange().x * direction
                        drag = (initial - dx / distance).coerceIn(0f, 1f)
                        change.consume()
                    }
                    if (completed) shortcuts.revealed = if (initial - dx / distance >= 0.5f) row.id else null
                } finally { drag = null }
            }
        }) {
        Box(Modifier.fillMaxWidth().padding(end = width * amount)) {
            content(action) {
                val closeOnly = shortcuts.revealed == row.id
                shortcuts.revealed = null
                if (!closeOnly && shortcuts.allowOpen()) open()
            }
        }
        if (amount > 0f) Box(Modifier.matchParentSize(), contentAlignment = Alignment.CenterEnd) {
            Box(Modifier.offset(x = width * (1f - amount)).width(width).fillMaxHeight()
                .onGloballyPositioned { removeBounds = it.boundsInRoot() }
                .testTag("space.remove.${row.id}").clip(CircleShape)
                .clickable(enabled = expanded, role = Role.Button, onClickLabel = remove) { shortcuts.remove(row.id, bounds = removeBounds) }
                .padding(4.dp).background(fill, CircleShape), contentAlignment = Alignment.Center) {
                Text(label, color = ink, style = textStyle, maxLines = 1)
            }
        }
    }
}

/** A second down over Remove can land on a task as the section collapses. Intercept just that area. */
@Composable
internal fun Modifier.guardRemovedSpace(shortcuts: OpenedSpaces?): Modifier {
    if (shortcuts == null) return this
    val coordinates = remember { arrayOfNulls<LayoutCoordinates>(1) }
    return onGloballyPositioned { coordinates[0] = it }.pointerInput(shortcuts) {
        awaitEachGesture {
            val first = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
            val layout = coordinates[0]?.takeIf { it.isAttached } ?: return@awaitEachGesture
            if (shortcuts.guards(layout.localToRoot(first.position))) {
                first.consume()
                waitForUpOrCancellation(PointerEventPass.Initial)?.consume()
            }
        }
    }
}
