package com.slopus.happy.ui.conversation

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Color
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.MessageFocus
import com.slopus.happy.conversation.messageId
import kotlinx.coroutines.delay

/**
 * Telegram's way to a linked message (`ChatActivity.scrollToMessageId`, its
 * `highlightMessageId`): the list brings it to the middle of the room
 * between the bar and the dock (its top under the bar when it is taller
 * than that), then its rows flash a tint, in over [IN_MS], held [HOLD_MS],
 * out over [OUT_MS]. The tint is drawn behind the rows (the link colour at
 * [ALPHA]), never laid out: the flash only redraws.
 */
object TranscriptFocusSpec {
    const val IN_MS = 150
    const val HOLD_MS = 600
    const val OUT_MS = 900
    const val ALPHA = 0.16f
}

/** The message whose rows flash now, and how far ([flash], 0 to 1). */
@Stable
internal class TranscriptFocus {
    var messageId by mutableStateOf<String?>(null)
        private set
    val flash = Animatable(0f)

    /** Brings [focus] to the middle of [list], whose rows are [rows] after [lead] items, and flashes it; nothing where it isn't among them. */
    suspend fun show(focus: MessageFocus, rows: List<ConversationRow>, list: LazyListState, lead: Int) {
        // Newest first: the message's newest row is its foot, its oldest its top.
        val newest = rows.indexOfFirst { it.messageId == focus.messageId }.takeIf { it >= 0 } ?: return
        val oldest = rows.indexOfLast { it.messageId == focus.messageId } + lead
        list.scrollToItem(newest + lead)
        val info = list.layoutInfo
        val room = info.viewportSize.height - info.beforeContentPadding - info.afterContentPadding
        val foot = info.visibleItemsInfo.firstOrNull { it.index == newest + lead }
        val top = info.visibleItemsInfo.firstOrNull { it.index == oldest }
        if (foot != null && top != null && top.offset + top.size - foot.offset <= room) {
            list.scrollBy(centring(foot.offset, top.offset + top.size, room).toFloat())
        } else {
            list.scrollToItem(oldest)
            // Taller than the room: its top under the bar.
            list.layoutInfo.visibleItemsInfo.firstOrNull { it.index == oldest }?.let { list.scrollBy((it.offset + it.size - room).toFloat()) }
        }
        messageId = focus.messageId
        flash.snapTo(0f)
        flash.animateTo(1f, tween(TranscriptFocusSpec.IN_MS, easing = LinearEasing))
        delay(TranscriptFocusSpec.HOLD_MS.toLong())
        flash.animateTo(0f, tween(TranscriptFocusSpec.OUT_MS, easing = LinearEasing))
        messageId = null
    }

    companion object {
        /** How far a newest-first list scrolls so the message from [foot] to [top] (from the room's newest end) stands in the middle of [room]. */
        fun centring(foot: Int, top: Int, room: Int): Int = (foot + top) / 2 - room / 2
    }
}

/** The tint behind a row of [messageId] while [focus] flashes it; read as it draws, so the flash only redraws. */
internal fun Modifier.focusFlash(focus: TranscriptFocus, messageId: String?, tint: Color): Modifier =
    if (messageId == null) this else drawBehind {
        if (focus.messageId == messageId) drawRect(tint, alpha = focus.flash.value * TranscriptFocusSpec.ALPHA)
    }
