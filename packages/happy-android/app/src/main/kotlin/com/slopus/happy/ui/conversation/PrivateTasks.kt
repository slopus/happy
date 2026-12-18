package com.slopus.happy.ui.conversation

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.components.HappyDropdownMenu
import com.slopus.happy.ui.components.HappyMenuItem
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.connection.RowTile
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import java.text.DateFormat
import java.util.Date

object PrivateTaskTags {
    /** New work's Shared | Private, at the bar's end. */
    const val TOGGLE = "privateTask.mode"
    fun mode(private: Boolean) = if (private) "privateTask.mode.private" else "privateTask.mode.shared"
    /** New work's self-destruct timer, while private. */
    const val TIMER = "privateTask.timer"
    const val NOTE = "privateTask.note"
    /** The agent page's card: when it deletes itself, and Delete. */
    const val CARD = "privateTask.card"
    const val CARD_TIMER = "privateTask.card.timer"
    const val DELETE = "privateTask.delete"
}

/** The self-destruct timers every client offers a private task, as ms after it is set; null is Off. */
enum class SelfDestructTimer(val afterMs: Long?, val label: Int) {
    Off(null, R.string.private_task_off),
    Hour(3_600_000L, R.string.private_task_hour),
    Day(86_400_000L, R.string.private_task_day),
    Week(7 * 86_400_000L, R.string.private_task_week),
    Month(30 * 86_400_000L, R.string.private_task_month);

    companion object {
        fun of(afterMs: Long?): SelfDestructTimer = entries.firstOrNull { it.afterMs == afterMs } ?: Off
    }
}

/**
 * New work's mode at the bar's end where the server makes private tasks:
 * Shared | Private, Material 3's single-choice segmented buttons, a people
 * glyph on Shared and a lock on Private. Shared is an ordinary task;
 * Private is its owner's alone. Each segment is read by its name alone.
 * A pick ticks.
 */
@Composable
internal fun TaskModeSwitch(private: Boolean, enabled: Boolean, onChange: (Boolean) -> Unit) {
    val colors = HappyTheme.colors
    val haptics = LocalHapticFeedback.current
    val modes = listOf(
        Triple(false, R.string.private_task_shared, Ionicon.PeopleOutline),
        Triple(true, R.string.private_task_toggle, Ionicon.LockClosedOutline),
    )
    SingleChoiceSegmentedButtonRow(Modifier.testTag(PrivateTaskTags.TOGGLE).padding(end = 4.dp)) {
        modes.forEachIndexed { index, (mode, label, glyph) ->
            val name = stringResource(label)
            SegmentedButton(
                selected = private == mode,
                onClick = {
                    if (private != mode) {
                        haptics.performHapticFeedback(HapticFeedbackType.SegmentTick)
                        onChange(mode)
                    }
                },
                enabled = enabled,
                shape = SegmentedButtonDefaults.itemShape(index, modes.size),
                icon = { Icon(glyph, 16.dp, colors.text) },
                modifier = Modifier.testTag(PrivateTaskTags.mode(mode)).semantics { contentDescription = name },
            ) {
                Text(name, style = happyTextStyle(fontSize = 13, weight = FontWeight.SemiBold), color = colors.text, maxLines = 1)
            }
        }
    }
}

/** When a private task deletes itself ("Deletes Dec 19, 3:00 PM"), or Off. */
@Composable
internal fun selfDestructText(at: Long?): String =
    if (at == null) stringResource(R.string.private_task_off)
    else stringResource(R.string.private_task_deletes_at, DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(Date(at)))

/**
 * A private task's own card on its agent page: when it deletes itself, a
 * menu of the timers to change or clear it, then Delete, asked once.
 */
@Composable
internal fun PrivateTaskCard(selfDestructAt: Long?, onTimer: (SelfDestructTimer) -> Unit, onDelete: () -> Unit) {
    val colors = HappyTheme.colors
    var menu by remember { mutableStateOf(false) }
    var asking by remember { mutableStateOf(false) }
    Card(PrivateTaskTags.CARD) {
        Box {
            Row(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = AgentPageSpec.row)
                    .clickable(role = Role.Button) { menu = true }
                    .padding(end = AgentPageSpec.trailing)
                    .testTag(PrivateTaskTags.CARD_TIMER),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.width(AgentPageSpec.textX), contentAlignment = Alignment.Center) {
                    GlyphTile(Ionicon.TimerOutline, RowTile.Red)
                }
                Text(stringResource(R.string.private_task_self_destruct), style = AgentPageSpec.title, color = colors.text, maxLines = 1, modifier = Modifier.weight(1f).padding(end = 12.dp))
                Text(selfDestructText(selfDestructAt), style = AgentPageSpec.title, color = colors.textSecondary, maxLines = 1)
            }
            HappyDropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                SelfDestructTimer.entries.forEach { timer ->
                    HappyMenuItem(stringResource(timer.label), onClick = {
                        menu = false
                        onTimer(timer)
                    })
                }
            }
        }
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = AgentPageSpec.row)
                .clickable(role = Role.Button) { asking = true }
                .padding(end = AgentPageSpec.trailing)
                .testTag(PrivateTaskTags.DELETE),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.width(AgentPageSpec.textX), contentAlignment = Alignment.Center) {
                GlyphTile(Ionicon.TrashOutline, RowTile.Red)
            }
            Text(stringResource(R.string.private_task_delete), style = AgentPageSpec.title, color = colors.textDestructive, maxLines = 1, modifier = Modifier.weight(1f))
        }
    }
    if (asking) {
        HappyAlert(
            Alert(
                stringResource(R.string.private_task_delete_title),
                stringResource(R.string.private_task_delete_message),
                listOf(
                    AlertButton(stringResource(R.string.common_cancel)),
                    AlertButton(stringResource(R.string.private_task_delete), destructive = true, onClick = onDelete),
                ),
            ),
            onDismiss = { asking = false },
        )
    }
}
