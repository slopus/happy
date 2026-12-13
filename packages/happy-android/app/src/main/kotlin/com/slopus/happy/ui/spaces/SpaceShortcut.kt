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
import androidx.compose.ui.AbsoluteAlignment
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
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
    var drag by remember(row.id) { mutableStateOf<Float?>(null) }
    val amount by animateFloatAsState(drag ?: if (expanded) 1f else 0f,
        animationSpec = if (drag != null) snap() else tween(160), label = "spaceShortcut")
    val action = Modifier.semantics {
        customActions = listOf(CustomAccessibilityAction(remove) { shortcuts.remove(row.id); true })
    }
    Box(Modifier.fillMaxWidth().clipToBounds().testTag("space.shortcut.${row.id}")
        .pointerInput(shortcuts, row.id, width) {
            val distance = width.toPx()
            awaitEachGesture {
                val down = awaitFirstDown(requireUnconsumed = false)
                val wasOpen = shortcuts.revealed == row.id
                var dx = 0f
                val slop = awaitTouchSlopOrCancellation(down.id) { change, over ->
                    // Leave vertical movement to the list, and right drags on closed rows to the drawer.
                    if (abs(over.x) > abs(over.y) && (wasOpen || over.x < 0f)) {
                        dx = over.x
                        change.consume()
                    }
                } ?: return@awaitEachGesture
                val initial = if (wasOpen) 1f else 0f
                drag = (initial - dx / distance).coerceIn(0f, 1f)
                try {
                    val completed = horizontalDrag(slop.id) { change ->
                        dx += change.positionChange().x
                        drag = (initial - dx / distance).coerceIn(0f, 1f)
                        change.consume()
                    }
                    if (completed) shortcuts.revealed = if (initial - dx / distance >= 0.5f) row.id else null
                } finally { drag = null }
            }
        }) {
        Box(Modifier.fillMaxWidth().absolutePadding(right = width * amount)) {
            content(action) { if (expanded) shortcuts.revealed = null else open() }
        }
        if (amount > 0f) Box(Modifier.matchParentSize(), contentAlignment = AbsoluteAlignment.CenterRight) {
            Box(Modifier.absoluteOffset(x = width * (1f - amount)).width(width).fillMaxHeight()
                .testTag("space.remove.${row.id}").clip(CircleShape)
                .clickable(enabled = expanded, role = Role.Button, onClickLabel = remove) { shortcuts.remove(row.id) }
                .padding(4.dp).background(HappyTheme.colors.textDestructive, CircleShape), contentAlignment = Alignment.Center) {
                Text(label, color = Color.White, style = textStyle, maxLines = 1)
            }
        }
    }
}
