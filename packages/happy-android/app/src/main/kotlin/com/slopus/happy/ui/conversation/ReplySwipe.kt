package com.slopus.happy.ui.conversation

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.Easing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedback
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.drawText
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.messageId
import com.slopus.happy.ui.chat.LocalMessageLift
import com.slopus.happy.ui.chat.MessageLift
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlin.math.abs

object ReplySwipeSpec {
    /** How far a finger goes sideways before the message is its: 0.4 cm, whatever the screen's density. */
    val begins = (160 * 0.4f / 2.54f).dp
    /** And how many times farther sideways than up or down. */
    const val STEEPNESS = 3f
    /** Let go this far, it replies. */
    val replies = 50.dp
    /** The message goes no farther. */
    val travel = 80.dp
    val icon = 32.dp
    val glyph = 18.dp
    /** The icon shows from here, whole at [replies]. */
    val iconFrom = 20.dp
    const val RETURN_MS = 180
    val returnEasing = Easing { t -> 1 - (1 - t) * (1 - t) }
    /** A row taller than this has the icon where the finger is, not in its middle, which may be off the screen. */
    val tall = 160.dp
}

/** Where a sideways drag stands before the message is its. */
internal enum class SwipeStart { Waiting, Begins, Never }

/** What a finger [x] (toward the reply, so positive) and [y] from where it came down means, all in dp. */
internal fun swipeStart(x: Float, y: Float, slop: Float): SwipeStart = when {
    // The other way is the drawer's, or back's.
    x < -slop -> SwipeStart.Never
    x >= ReplySwipeSpec.begins.value -> if (x > abs(y) * ReplySwipeSpec.STEEPNESS) SwipeStart.Begins else SwipeStart.Never
    else -> SwipeStart.Waiting
}

/** Whether a finger there (as [swipeStart] has it) is on its way to a reply, and so holds nothing: the slop past, sideways. */
internal fun holdsNothing(x: Float, y: Float, slop: Float): Boolean = x >= slop && x > abs(y) * ReplySwipeSpec.STEEPNESS

/**
 * Swipe to reply, in every chat ([ConversationTranscript]): a message dragged
 * toward the start side follows the finger, all its rows together, a round
 * reply icon growing in from the end; let go past [ReplySwipeSpec.replies] it
 * is answered as its menu's Reply does. The drag is by the message's ID, so a
 * row that changes, moves or goes meanwhile leaves nothing shifted and no
 * other message answered. Right to left it is mirrored, as the drawer and the
 * swipe back are.
 */
@Stable
internal class ReplySwipe(private val list: LazyListState, private val lift: MessageLift?, private val scope: CoroutineScope) {
    /** What answers a message now, by its ID; null for one that takes no reply. */
    var reply: (String) -> (() -> Unit)? = { null }

    /** The message moved, and the row under the finger, which has the icon. */
    var messageId by mutableStateOf<String?>(null)
        private set
    var row by mutableStateOf<String?>(null)
        private set
    /** How far, in pixels toward the start side. */
    var offset by mutableFloatStateOf(0f)
        private set
    /** Where in [row] the finger came down. */
    var touchY = 0f
        private set

    private var down: Triple<String, String, Float>? = null
    private var returning: Job? = null

    /** A finger is down on [row] of [messageId]. */
    fun touched(messageId: String, row: String, y: Float) {
        down = Triple(messageId, row, y)
    }

    private fun back() {
        returning?.cancel()
        returning = scope.launch {
            Animatable(offset).animateTo(0f, tween(ReplySwipeSpec.RETURN_MS, easing = ReplySwipeSpec.returnEasing)) { offset = value }
            messageId = null
            row = null
        }
    }

    /** The list's: after what is in it (a code block, a table, a recording's scrubber) had its say of each move, before the drawer and back. */
    fun gesture(rtl: Boolean, haptics: HapticFeedback): Modifier = Modifier.pointerInput(this, rtl) {
        val side = if (rtl) 1f else -1f
        awaitEachGesture {
            // Before the rows, which then say which of them it is on.
            val first = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
            down = null
            val scrolling = list.isScrollInProgress
            awaitPointerEvent(PointerEventPass.Main)
            val (id, on, y) = down ?: return@awaitEachGesture
            if (scrolling || reply(id) == null) return@awaitEachGesture
            val slop = viewConfiguration.touchSlop.toDp().value
            var began = false
            var past = false
            var let = false
            try {
                while (true) {
                    // Once the message is the finger's, before what is in the list, which then scrolls and takes no tap or hold.
                    val change = awaitPointerEvent(if (!began) PointerEventPass.Main else PointerEventPass.Initial).changes.firstOrNull { it.id == first.id } ?: break
                    // Someone else's: the list scrolls, a table is dragged, the message was held; or the touch was cancelled.
                    if (change.isConsumed) break
                    if (!change.pressed) {
                        let = began
                        if (let) change.consume()
                        break
                    }
                    val moved = change.position - first.position
                    if (!began) {
                        if (list.isScrollInProgress || lift?.lifted != null) break
                        when (swipeStart((moved.x * side).toDp().value, moved.y.toDp().value, slop)) {
                            SwipeStart.Waiting -> continue
                            SwipeStart.Never -> break
                            SwipeStart.Begins -> Unit
                        }
                        began = true
                        returning?.cancel()
                        touchY = y
                        messageId = id
                        row = on
                    }
                    // From where it begins, not from the move that began it: a flick's few moves, or a slow frame's one, go far past that.
                    offset = (moved.x * side - ReplySwipeSpec.begins.toPx()).coerceIn(0f, ReplySwipeSpec.travel.toPx())
                    val over = offset >= ReplySwipeSpec.replies.toPx()
                    if (over && !past) haptics.performHapticFeedback(HapticFeedbackType.KeyboardTap)
                    past = over
                    change.consume()
                }
            } finally {
                if (began) back()
            }
            // Asked again: it may have been deleted meanwhile.
            if (let && past) reply(id)?.invoke()
        }
    }
}

@Composable
internal fun rememberReplySwipe(list: LazyListState, reply: ((String) -> (() -> Unit)?)?): ReplySwipe? {
    val lift = LocalMessageLift.current
    val scope = rememberCoroutineScope()
    val latest by rememberUpdatedState(reply)
    val swipe = remember(list, lift) { ReplySwipe(list, lift, scope).apply { this.reply = { id -> latest?.invoke(id) } } }
    return swipe.takeIf { reply != null }
}

/** The list's side of [swipe]. */
@Composable
internal fun Modifier.replySwipe(swipe: ReplySwipe?): Modifier {
    if (swipe == null) return this
    val haptics = LocalHapticFeedback.current
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    return then(remember(swipe, rtl, haptics) { swipe.gesture(rtl, haptics) })
}

/** What says a message, and so is swiped to answer it; its reactions move with it. Tools, thinking, forms and cards are none. */
private val ConversationRow.swiped: Boolean
    get() = this is ConversationRow.User || this is ConversationRow.Text || this is ConversationRow.Picture || this is ConversationRow.Media ||
        this is ConversationRow.Collaborator || this is ConversationRow.ReactionBar

/** [row]'s side of [swipe]: it says when a finger is on it, moves with its message, and has the icon, on the ground bubbles have over the [wallpaper]. */
@Composable
internal fun Modifier.swipedToReply(swipe: ReplySwipe?, row: ConversationRow, wallpaper: Boolean): Modifier {
    val id = row.messageId
    if (swipe == null || id == null || !row.swiped) return this
    val side = if (LocalLayoutDirection.current == LayoutDirection.Rtl) 1f else -1f
    val touch = Modifier.pointerInput(swipe, id, row.key, side) {
        awaitEachGesture {
            val first = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
            swipe.touched(id, row.key, first.position.y)
            if (swipe.reply(id) == null) return@awaitEachGesture
            // The finger coming down, which what is in the row takes for its tap.
            awaitPointerEvent(PointerEventPass.Final)
            // A slow drag is no hold and no tap: last of all, so only what is in the row hears it and the list may still scroll.
            while (true) {
                val change = awaitPointerEvent(PointerEventPass.Final).changes.firstOrNull { it.id == first.id } ?: break
                if (change.isConsumed || !change.pressed) break
                val moved = change.position - first.position
                if (holdsNothing((moved.x * side).toDp().value, moved.y.toDp().value, viewConfiguration.touchSlop.toDp().value)) {
                    change.consume()
                    break
                }
            }
        }
    }
    val colors = HappyTheme.colors
    // At rest a row costs nothing more than hearing the finger.
    val moves by remember(swipe, id) { derivedStateOf { swipe.messageId == id } }
    if (!moves) return this.then(touch)
    val icon = if (swipe.row == row.key) rememberReplyGlyph() else null
    val ground = if (wallpaper) com.slopus.happy.ui.chat.peerBubblePalette(colors).background else colors.surfaceHighest
    return this.then(touch)
        .drawWithContent {
            drawContent()
            if (icon != null) drawReplyIcon(icon, swipe.offset, side, swipe.touchY, ground, colors.text)
        }
        .graphicsLayer { translationX = swipe.offset * side }
}

@Composable
private fun rememberReplyGlyph(): TextLayoutResult {
    val typesetter = Typesetter.of(LocalContext.current)
    val geometry = rememberProseGeometry(typesetter)
    return remember(geometry) { typesetter.glyph(Ionicon.ArrowUndoOutline, ReplySwipeSpec.glyph, geometry) }
}

/** The icon in the room the message leaves at its end side, in the middle of it. */
private fun androidx.compose.ui.graphics.drawscope.DrawScope.drawReplyIcon(glyph: TextLayoutResult, offset: Float, side: Float, touchY: Float, ground: Color, tint: Color) {
    val from = ReplySwipeSpec.iconFrom.toPx()
    val shown = ((offset - from) / (ReplySwipeSpec.replies.toPx() - from)).coerceIn(0f, 1f)
    if (shown <= 0f) return
    val radius = ReplySwipeSpec.icon.toPx() / 2
    val x = if (side < 0) size.width - offset / 2 else offset / 2
    val y = if (size.height <= ReplySwipeSpec.tall.toPx()) size.height / 2 else touchY.coerceIn(radius, size.height - radius)
    scale(shown, pivot = Offset(x, y)) {
        drawCircle(ground, radius, Offset(x, y), alpha = shown)
        translate(x - glyph.size.width / 2f, y - glyph.size.height / 2f) { drawText(glyph, tint, alpha = shown) }
    }
}
