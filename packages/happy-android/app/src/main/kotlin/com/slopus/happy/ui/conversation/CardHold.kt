package com.slopus.happy.ui.conversation

import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerEventTimeoutCancellationException
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.onLongClick
import androidx.compose.ui.semantics.semantics
import com.slopus.happy.ui.chat.CopyMenuAction
import com.slopus.happy.ui.components.HappyDropdownMenu
import com.slopus.happy.ui.components.HappyMenuItem
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.MenuSpec
import com.slopus.happy.ui.theme.HappyTheme

object CardHoldTags {
    const val MENU = "message.cardMenu"
}

/**
 * [card], which a message showed and which has no words to hold: a hold on it opens its message's
 * [offered] in the app's menu. The hold takes the finger from the card's own tap; with [over]
 * false (a Gen UI card, whose fields keep their own holds) only one nothing on the card took.
 * With nothing offered, the card alone.
 */
@Composable
internal fun CardHold(offered: List<CopyMenuAction>, over: Boolean = true, card: @Composable () -> Unit) {
    if (offered.isEmpty()) return card()
    var open by remember { mutableStateOf(false) }
    val haptics = LocalHapticFeedback.current
    fun hold() {
        haptics.performHapticFeedback(HapticFeedbackType.LongPress)
        open = true
    }
    Box(
        Modifier
            .semantics { onLongClick { hold(); true } }
            .pointerInput(over) {
                val pass = if (over) PointerEventPass.Initial else PointerEventPass.Main
                awaitEachGesture {
                    awaitFirstDown(requireUnconsumed = !over, pass = pass)
                    try {
                        withTimeout(viewConfiguration.longPressTimeoutMillis) { waitForUpOrCancellation(pass) }
                    } catch (_: PointerEventTimeoutCancellationException) {
                        hold()
                        // What follows, the lift with it, is the hold's: the card hears no tap.
                        do {
                            val event = awaitPointerEvent(PointerEventPass.Initial)
                            event.changes.forEach { it.consume() }
                        } while (event.changes.any { it.pressed })
                    }
                }
            },
    ) {
        card()
        HappyDropdownMenu(expanded = open, onDismissRequest = { open = false }, modifier = Modifier.testTag(CardHoldTags.MENU)) {
            for (action in offered) {
                HappyMenuItem(action.label, { open = false; action.onClick() }, Modifier.testTag(action.tag), leading = { Icon(action.icon, MenuSpec.icon, HappyTheme.colors.text) })
            }
        }
    }
}
