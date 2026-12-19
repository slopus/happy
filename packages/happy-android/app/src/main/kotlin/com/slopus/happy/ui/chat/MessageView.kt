package com.slopus.happy.ui.chat

import android.content.ClipData
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.DisableSelection
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.ui.platform.LocalHapticFeedback
import com.slopus.happy.ui.components.PageProgressIndicator as CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.chat.AgentEvent
import com.slopus.happy.chat.AgentQuestionAnswer
import com.slopus.happy.chat.ChatMessage
import com.slopus.happy.chat.ChatRow
import com.slopus.happy.chat.PermissionStatus
import com.slopus.happy.chat.ToolState
import com.slopus.happy.chat.UserDisplay
import com.slopus.happy.ui.attachments.FileMessageView
import com.slopus.happy.ui.components.onSeen
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.AppMono
import com.slopus.happy.ui.theme.happyTextStyle
import java.text.DateFormat
import java.util.Date
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

object MessageTags {
    const val USER = "message.user"
    const val USER_AUTHOR = "message.user.author"
    const val USER_BODY = "message.user.body"
    const val USER_BUBBLE = "message.user.bubble"
    const val USER_STATUS = "message.user.status"
    const val USER_FAILED = "message.user.failed"
    const val USER_RETRY = "message.user.retry"
    const val USER_DISCARD = "message.user.discard"
    const val COMMAND_CHIP = "message.user.command"
    const val GOAL_ROW = "message.user.goal"
    const val AGENT = "message.agent"
    const val AGENT_COPY = "message.agent.copy"
    const val EVENT = "message.event"
}

/** MessageView.tsx's stylesheet. */
object MessageSpec {
    val userPaddingHorizontal = 16.dp
    val userPaddingTop = 6.dp
    val bubblePaddingHorizontal = 12.dp
    val bubblePaddingVertical = 4.dp
    val bubbleRadius = 12.dp
    val bubbleMarginBottom = 4.dp
    /** Goal and command bubbles keep 6 below, above their chip or row. */
    val bubbleMarginBottomAnnotated = 6.dp
    const val PENDING_OPACITY = 0.45f
    const val PENDING_STATUS_GRACE_MS = 2_000L
    val status = happyTextStyle(fontSize = 11, lineHeight = 14)
    val statusHeight = 14.dp
    val statusMarginTop = 2.dp
    val statusMarginBottom = 4.dp
    /** A failed send's status, Retry and Discard sit 12 apart on the status line (Android only). */
    val failedGap = 12.dp
    val failedAction = happyTextStyle(fontSize = 11, lineHeight = 14, weight = FontWeight.SemiBold)
    val author = happyTextStyle(fontSize = 14, lineHeight = 20, weight = FontWeight.SemiBold)
    val authorMarginBottom = 4.dp
    val authorPaddingHorizontal = 12.dp
    val goalGap = 8.dp
    val goalIcon = 16.dp
    const val GOAL_OPACITY = 0.72f
    val goalText = happyTextStyle(fontSize = 14)
    val chipPaddingHorizontal = 10.dp
    val chipPaddingVertical = 2.dp
    val chipRadius = 10.dp
    const val CHIP_OPACITY = 0.65f
    val chipText = happyTextStyle(fontSize = 13, family = AppMono)
    val agentMarginHorizontal = 16.dp
    val agentMarginVertical = 10.dp
    val copyHeight = 20.dp
    val copyIcon = 16.dp
    val eventMarginHorizontal = 8.dp
    val eventPaddingVertical = 8.dp
    val eventText = happyTextStyle(fontSize = 14)
}

/** What a row needs from the screen. */
class MessageCallbacks(
    /** Pressing an `<options>` choice sends it as the next message. */
    val onOptionPress: (String) -> Unit = {},
    val onToolPress: (ChatMessage.ToolCallMessage) -> Unit = {},
    /** A patch tool's file card, by the patch's own file key; null leaves the cards inert. */
    val onToolFilePress: ((ChatMessage.ToolCallMessage, String) -> Unit)? = null,
    /** Answers a tool's permission request; [mode] is the permission mode the composer switches to after. */
    val onPermission: PermissionHandler = { _, _ -> },
    /** A failed send, by its localId. */
    val onRetry: (String) -> Unit = {},
    val onDiscard: (String) -> Unit = {},
    /** A failed send's row is in front of the person ([onSeen]). */
    val onSendFailureShown: (ChatRow.User) -> Unit = {},
    /** Answers / dismisses an agent communication; throws on failure. */
    val onAnswerQuestion: suspend (communicationId: String, answers: Map<String, AgentQuestionAnswer>, kind: String) -> Unit = { _, _, _ -> },
    val onCancelQuestion: suspend (communicationId: String, kind: String) -> Unit = { _, _ -> },
)

/**
 * Called with a row's key every time that row composes (a tool's body
 * reports "tool:" and its id too). Tests use it to pin that a changed
 * message recomposes its own row and nothing else.
 */
val LocalChatRowObserver = staticCompositionLocalOf<((String) -> Unit)?> { null }

/** One chat row, dispatched by kind (MessageView.tsx `RenderBlock`). */
@Composable
fun MessageView(row: ChatRow, bubble: BubblePalette, callbacks: MessageCallbacks, modifier: Modifier = Modifier, reveal: TextReveal? = null) {
    LocalChatRowObserver.current?.let { observe -> SideEffect { observe(row.key) } }
    // `messageContainer` / `messageContent`: each message centred and held to layout.maxWidth.
    val layout = LocalWindowLayout.current
    Box(modifier.fillMaxWidth()) {
        val content = Modifier.contentMaxWidth(layout)
        when (row) {
            is ChatRow.User -> UserMessage(row, bubble, callbacks, content)
            is ChatRow.AgentText -> AgentMessage(row, callbacks, content, reveal)
            is ChatRow.Event -> EventMessage(row.message.event, content)
            is ChatRow.Tool -> if (row.message.tool.name == "file") FileMessageView(row.message.tool.input, content) else ToolView(row.message, callbacks, content)
        }
    }
}

/**
 * A user message (`UserMessageFrame` + `UserTextBlock`). Spec: the column
 * is right-aligned with 16 side padding and 6 on top (left-aligned for
 * another participant, with their name above in 14/20 semibold, 12 in, 4
 * below). The bubble: palette background with a hairline border in the
 * palette's border colour, padding 12/4, radius 12, 4 below (6 above a
 * goal row or command chip), markdown inside. A pending message is dimmed
 * to 0.45 once its status shows: at once when queued behind a busy turn,
 * else after a 2 s grace from creation. The status line (11/14, always 14
 * high, 2 above and 4 below, agentEventText; textDestructive for a refusal)
 * says "Sending…", "Sends after this turn" or "Not sent: reason".
 * Goal: the goal in the bubble, then locate-outline 16 and "Sent as goal"
 * (14, agentEventText) 8 apart at 0.72. Command: its args in a bubble if
 * any, then a chip "/name" (mono 13, input text) with padding 10/2, radius
 * 10, a 1 divider border, at 0.65. Long press opens the Copy menu
 * ([LongPressCopyable]). [attachments] (a conversation's photos) go under
 * the body, above the status line, and are not dimmed while pending.
 * A message between people ([peer]) stands in its run as [PeerSpec] says,
 * its author's name inside the bubble and never over it.
 */
@Composable
fun UserMessage(
    row: ChatRow.User,
    bubble: BubblePalette,
    callbacks: MessageCallbacks,
    modifier: Modifier = Modifier,
    attachments: (@Composable () -> Unit)? = null,
    /** Draws the bubble's words instead of [MarkdownView]: a conversation's laid-out row ([com.slopus.happy.ui.conversation.ProseColumn]). */
    body: (@Composable (List<com.slopus.happy.chat.markdown.MarkdownBlock>) -> Unit)? = null,
    /** False drops the status line: a conversation's own bubble says everything with its mark. */
    statusLine: Boolean = true,
    /** Tapping the bubble sends a refused message again. */
    onRetry: (() -> Unit)? = null,
    /** A refused message's long-press menu also offers to throw it away. */
    onDiscard: (() -> Unit)? = null,
    /** Tapping the bubble does this instead, said as [tapLabel]: a long message opens or is cut back. */
    onTap: (() -> Unit)? = null,
    tapLabel: String? = null,
    menuExtras: List<CopyMenuAction> = emptyList(),
    /** A message between people (a channel, a DM): how it stands in its run ([PeerSpec]). */
    peer: PeerBubble? = null,
    /** Files the message carries, inside the bubble over its words. */
    cards: (@Composable () -> Unit)? = null,
    /** What closes the bubble under its words: the card of an artifact they name. */
    closing: (@Composable () -> Unit)? = null,
    /** Between the words' last line and [closing]: a web link's preview stands further off than an artifact's card. */
    closingGap: Dp = PeerSpec.closingGap,
) {
    val message = row.message
    val colors = HappyTheme.colors
    val chat = ChatTheme.colors
    val fromOther = message.isOtherParticipant
    val delivery = row.delivery.takeIf { !fromOther }
    val deleted = peer?.deleted == true
    val mediaOnly = peer?.mediaOnly == true
    // An own bubble's mark says it is on its way: no dimming, no "Sending…".
    val showPending = delivery == null &&
        rememberPendingStatusVisible(message.pending, message.meta?.queuedWhileBusy == true, message.createdAt)
    val queued = message.pending && message.meta?.queuedWhileBusy == true
    val copyText = when (val display = row.display) {
        is UserDisplay.Text -> display.text
        is UserDisplay.Goal -> display.goal
        is UserDisplay.Command -> if (display.args != null) "/${display.commandName} ${display.args}" else "/${display.commandName}"
    }
    val alignment = if (fromOther) Alignment.Start else Alignment.End
    val statusText = when {
        message.sendError != null -> stringResource(R.string.message_send_failed, message.sendError.ifEmpty { stringResource(R.string.chat_send_failed) })
        (showPending || delivery != null) && queued -> stringResource(R.string.message_sends_after_this_turn)
        showPending -> stringResource(R.string.message_sending)
        else -> ""
    }
    val hairline = with(LocalDensity.current) { 1f.toDp() }
    val bubbleShape = peer?.shape ?: RoundedCornerShape(MessageSpec.bubbleRadius)
    // Held, it lifts over the chat (iOS 8c2a92172); its words are laid out again there to select.
    val lift = rememberLiftSource(row.key)
    val haptics = LocalHapticFeedback.current
    // Set below, once the bubble can lay itself out to select: a refused or folded bubble's own tap retries or opens it, so it takes the hold too.
    val hold = remember { arrayOfNulls<() -> Unit>(1) }
    val retryLabel = stringResource(R.string.common_retry)

    /** [selectable]: laid out again to select in the lift, its words composed, its time and mark not selectable. */
    @Composable
    fun Bubble(blocks: List<com.slopus.happy.chat.markdown.MarkdownBlock>, marginBottom: Dp, foot: Boolean = false, selectable: Boolean = false) {
        Box(
            modifier = Modifier
                .padding(bottom = marginBottom)
                .then(if (selectable) Modifier else Modifier.testTag(MessageTags.USER_BUBBLE))
                // Between people a bubble has its depth and no outline, and is only so wide ([PeerSpec]).
                .then(if (peer != null) Modifier.peerWidth(peer.maxWidth) else Modifier)
                .then(if (peer != null) Modifier.peerDepth(bubbleShape, colors.dark) else Modifier)
                .clip(bubbleShape)
                .background(bubble.background)
                .then(if (peer != null) Modifier else Modifier.border(hairline, bubble.border, bubbleShape))
                .then(
                    if ((onTap ?: onRetry) != null && !selectable) {
                        Modifier.combinedClickable(
                            role = Role.Button,
                            onClickLabel = if (onTap != null) tapLabel else retryLabel,
                            hapticFeedbackEnabled = false,
                            onLongClick = if (lift != null) ({ hold[0]?.invoke() }) else null,
                            onClick = onTap ?: onRetry!!,
                        )
                    } else {
                        Modifier
                    },
                )
                .then(
                    if (peer != null) Modifier.peerPadding()
                    else Modifier.padding(horizontal = MessageSpec.bubblePaddingHorizontal, vertical = MessageSpec.bubblePaddingVertical),
                ),
        ) {
            com.slopus.happy.ui.theme.WithHappyColors(if (bubble.filled) com.slopus.happy.ui.theme.OnFillColors else colors) {
            val colors = HappyTheme.colors
            // The foot stacks these: the name, the files, the words.
            val words = @Composable {
                val name = peer?.name
                if (name != null && !selectable) PeerName(name, peer.nameColor, tight = deleted || cards == null && blocks.firstOrNull() is com.slopus.happy.chat.markdown.MarkdownBlock.Text, onOpen = peer.onOpen)
                if (cards != null && !selectable) cards()
                when {
                    deleted -> PeerDeleted()
                    blocks.isEmpty() && cards != null -> {}
                    body != null && !selectable -> body(blocks)
                    else -> MarkdownView(blocks, onOptionPress = callbacks.onOptionPress)
                }
                // Its gap is from the words' last line, not from their paragraph's own margin under it.
                if (closing != null && !selectable && !deleted) ClosingCard(if (peer != null && com.slopus.happy.chat.markdown.MarkdownBlock.Text::class.isInstance(blocks.lastOrNull())) MarkdownSpec.textMarginBottom else 0.dp, closingGap, closing)
            }
            if (foot && (delivery != null || peer != null)) {
                val slot = remember { TrailingSlot() }
                val time = peerTime(rememberMessageTime(row.time ?: message.createdAt), peer)
                // A message just sent flies here from the composer (SendFlight); a conversation's words say where themselves.
                val flight = com.slopus.happy.ui.conversation.LocalSendFlight.current
                val lands = if (flight != null && body == null) Modifier.onPlaced { flight.place(row.key, it, prose = null) } else Modifier
                // Between people the bubble has none of a paragraph's margins: its words start and end at its padding.
                val paragraph = com.slopus.happy.chat.markdown.MarkdownBlock.Text::class
                val named = peer?.name != null && !selectable
                val carded = cards != null && !selectable
                val trimTop = if (peer != null && !named && (deleted || !carded && paragraph.isInstance(blocks.firstOrNull()))) MarkdownSpec.textMarginTop else 0.dp
                val closed = closing != null && !selectable && !deleted
                val trimBottom = if (peer != null && !closed && (deleted || onTap == null && paragraph.isInstance(blocks.lastOrNull()))) MarkdownSpec.textMarginBottom else 0.dp
                val ink = if (bubble.filled) Color.White.copy(alpha = PeerSpec.OWN_TIME) else colors.textSecondary
                BubbleFoot(
                    slot,
                    status = {
                        val before = if (peer != null) PeerSpec.timeGap else DeliverySpec.gap
                        // Read by a person (§5): the checks in the bubble's accent, white on a filled one.
                        val accent = if (bubble.filled) Color.White else bubble.indicator
                        DisableSelection { if (delivery != null) MessageStatus(time, delivery, ink, deliveryScale(), before = before, accent = accent) else PeerTime(time, ink, before = before) }
                    },
                    modifier = if (selectable) Modifier else lands,
                    trimTop = trimTop,
                    trimBottom = trimBottom,
                    foot = if (peer != null) PeerSpec.footBaseline else null,
                    end = if (peer != null && delivery != null) PeerSpec.markInset else 0.dp,
                ) {
                    CompositionLocalProvider(LocalTrailingSlot provides slot) { words() }
                }
            } else {
                words()
            }
            }
        }
    }

    // Between people, the rows of a run sit close and the runs apart; the face stands beside the run's last, foot to foot.
    val frame: @Composable (@Composable androidx.compose.foundation.layout.ColumnScope.() -> Unit) -> Unit = { content ->
        Column(
            modifier = modifier
                .testTag(MessageTags.USER)
                .fillMaxWidth()
                .then(
                    when {
                        peer == null -> Modifier.padding(horizontal = MessageSpec.userPaddingHorizontal).padding(top = MessageSpec.userPaddingTop)
                        // Each row has its gap above it and none under: no gap is counted twice.
                        else -> Modifier.padding(
                            // The reader's own end on one line everywhere, [PeerSpec.far] in; another's start where their side is.
                            start = when {
                                peer.own -> PeerSpec.far
                                !peer.named -> PeerSpec.sideDirect
                                else -> PeerSpec.lane
                            },
                            end = PeerSpec.far,
                            top = if (peer.startsRun) PeerSpec.runGap else PeerSpec.lineGap,
                        )
                    },
                ),
            horizontalAlignment = alignment,
        ) {
            if (peer?.faced == true) {
                Row(verticalAlignment = Alignment.Bottom) {
                    Box(Modifier.size(PeerSpec.face).opensPerson(peer.onOpen.takeIf { peer.face != null }).testTag(PeerTags.FACE_SLOT)) { peer.face?.invoke() }
                    Spacer(Modifier.size(PeerSpec.faceGap))
                    Column(Modifier.weight(1f), horizontalAlignment = alignment, content = content)
                }
            } else {
                content()
            }
        }
    }
    frame {
        if (fromOther && peer == null) {
            Text(
                text = message.author?.name.orEmpty(),
                style = MessageSpec.author,
                color = colors.text,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier
                    .padding(bottom = MessageSpec.authorMarginBottom)
                    .testTag(MessageTags.USER_AUTHOR)
                    .padding(horizontal = MessageSpec.authorPaddingHorizontal),
            )
        }
        val discardLabel = stringResource(R.string.common_discard)
        val liftBlocks = when (val display = row.display) {
            is UserDisplay.Text -> display.blocks
            is UserDisplay.Goal -> display.blocks
            is UserDisplay.Command -> display.argBlocks.takeIf { display.args != null }
        }
        val menuActions = listOfNotNull(
            onRetry?.let { CopyMenuAction(retryLabel, Ionicon.RefreshOutline, MessageTags.USER_RETRY, it) },
            onDiscard?.let { CopyMenuAction(discardLabel, Ionicon.TrashOutline, MessageTags.USER_DISCARD, it) },
        ) + menuExtras
        val selectable: @Composable () -> Unit = {
            Column(Modifier.fillMaxWidth(), horizontalAlignment = alignment) {
                if (liftBlocks != null) Bubble(liftBlocks, 0.dp, foot = true, selectable = true) else Text(copyText, style = MessageSpec.author, color = colors.text)
            }
        }
        hold[0] = lift?.let { source ->
            {
                haptics.light()
                source.lift(copyText, menuActions, card = false, selectable = selectable)
            }
        }
        LongPressCopyable(
            text = copyText,
            lift = lift,
            selectable = selectable,
            actions = menuActions,
            modifier = Modifier
                .testTag(MessageTags.USER_BODY)
                .alpha(if (showPending) MessageSpec.PENDING_OPACITY else 1f),
            horizontalAlignment = alignment,
        ) {
            when (val display = row.display) {
                is UserDisplay.Text -> if (!mediaOnly) Bubble(display.blocks, if (peer != null) 0.dp else MessageSpec.bubbleMarginBottom, foot = true)
                is UserDisplay.Goal -> {
                    Bubble(display.blocks, MessageSpec.bubbleMarginBottomAnnotated, foot = true)
                    Row(
                        modifier = Modifier
                            .padding(bottom = 4.dp)
                            .testTag(MessageTags.GOAL_ROW)
                            .alpha(MessageSpec.GOAL_OPACITY),
                        horizontalArrangement = Arrangement.spacedBy(MessageSpec.goalGap),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(Ionicon.LocateOutline, MessageSpec.goalIcon, chat.agentEventText)
                        Text(stringResource(R.string.message_sent_as_goal), style = MessageSpec.goalText, color = chat.agentEventText)
                    }
                }
                is UserDisplay.Command -> {
                    if (display.args != null) Bubble(display.argBlocks, MessageSpec.bubbleMarginBottomAnnotated, foot = true)
                    val chipShape = RoundedCornerShape(MessageSpec.chipRadius)
                    Box(
                        modifier = Modifier
                            .padding(bottom = 4.dp)
                            .testTag(MessageTags.COMMAND_CHIP)
                            .alpha(MessageSpec.CHIP_OPACITY)
                            .clip(chipShape)
                            .background(bubble.background)
                            .border(1.dp, colors.divider, chipShape)
                            .padding(horizontal = MessageSpec.chipPaddingHorizontal, vertical = MessageSpec.chipPaddingVertical),
                    ) {
                        Text("/${display.commandName}", style = MessageSpec.chipText, color = if (bubble.filled) Color.White else colors.input.text)
                    }
                }
            }
            if (mediaOnly) attachments?.invoke()
        }
        if (!mediaOnly) attachments?.invoke()
        val failed = row.failedLocalId
        if (peer != null) {
            // The run's spacing is the row's own.
        } else if (!statusLine) {
            Spacer(Modifier.height(MessageSpec.statusMarginBottom))
        } else if (failed == null) {
            StatusLine(statusText, if (message.sendError != null) colors.textDestructive else chat.agentEventText)
        } else {
            Row(
                modifier = Modifier.testTag(MessageTags.USER_FAILED).onSeen(failed) { callbacks.onSendFailureShown(row) },
                horizontalArrangement = Arrangement.spacedBy(MessageSpec.failedGap),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                StatusLine(statusText, colors.textDestructive, Modifier.weight(1f, fill = false))
                FailedAction(stringResource(R.string.common_retry), MessageTags.USER_RETRY) { callbacks.onRetry(failed) }
                FailedAction(stringResource(R.string.common_discard), MessageTags.USER_DISCARD) { callbacks.onDiscard(failed) }
            }
        }
    }
}

@Composable
private fun StatusLine(text: String, color: Color, modifier: Modifier = Modifier) {
    Text(
        text = text,
        style = MessageSpec.status,
        color = color,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        modifier = modifier
            .padding(top = MessageSpec.statusMarginTop, bottom = MessageSpec.statusMarginBottom)
            .testTag(MessageTags.USER_STATUS)
            .heightIn(min = MessageSpec.statusHeight),
    )
}

/** A failed send's Retry / Discard: the status line's size, semibold, in the text colour. */
@Composable
private fun FailedAction(label: String, tag: String, onClick: () -> Unit) {
    Text(
        text = label,
        style = MessageSpec.failedAction,
        color = HappyTheme.colors.text,
        maxLines = 1,
        modifier = Modifier
            .padding(top = MessageSpec.statusMarginTop, bottom = MessageSpec.statusMarginBottom)
            .testTag(tag)
            .heightIn(min = MessageSpec.statusHeight)
            .clickable(role = Role.Button, onClick = onClick),
    )
}

/** Puts plain text on the clipboard (expo-clipboard `setStringAsync`). */
@Composable
internal fun rememberCopyText(): (String) -> Unit {
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    return remember(clipboard, scope) {
        { text -> scope.launch { clipboard.setClipEntry(ClipEntry(ClipData.newPlainText(text, text))) } }
    }
}

/** `usePendingStatusVisible`: queued sends say so at once, others after the grace period. */
@Composable
private fun rememberPendingStatusVisible(pending: Boolean, queuedWhileBusy: Boolean, createdAt: Long): Boolean {
    val delayed = pending && !queuedWhileBusy
    var graceElapsed by remember(createdAt, delayed) {
        mutableStateOf(delayed && System.currentTimeMillis() - createdAt >= MessageSpec.PENDING_STATUS_GRACE_MS)
    }
    LaunchedEffect(createdAt, delayed) {
        if (!delayed || graceElapsed) return@LaunchedEffect
        delay(MessageSpec.PENDING_STATUS_GRACE_MS - (System.currentTimeMillis() - createdAt))
        graceElapsed = true
    }
    return pending && (queuedWhileBusy || graceElapsed)
}

/**
 * Agent text (`AgentTextBlock`). Spec: 16 side margins, 10 above and below;
 * the markdown, selectable; under it a copy button the width of its 16
 * glyph and 20 high at the text's left edge, copy-outline swapping to a
 * checkmark for 1.5 s after a copy. While the words stream, [reveal]
 * draws them in as Telegram does ([TextReveal]): the copy button shows
 * once they are all there.
 */
@Composable
fun AgentMessage(row: ChatRow.AgentText, callbacks: MessageCallbacks, modifier: Modifier = Modifier, reveal: TextReveal? = null) {
    // Held, it lifts over the chat on a card (iOS 8c2a92172), where Select puts handles on its words.
    val lift = rememberLiftSource(row.key)
    val haptics = LocalHapticFeedback.current
    // The reveal's height is a node of its own, so a frame of it measures that node alone.
    Box(
        modifier
            .revealHeight(reveal)
            .liftSource(lift)
            .then(
                if (lift != null) {
                    Modifier.combinedClickable(
                        interactionSource = remember { MutableInteractionSource() },
                        indication = null,
                        hapticFeedbackEnabled = false,
                        onClick = {},
                        onLongClick = {
                            haptics.light()
                            lift.lift(row.message.text, card = true) { AgentSelectable(row.blocks, callbacks) }
                        },
                    )
                } else {
                    Modifier
                },
            ),
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = MessageSpec.agentMarginHorizontal, vertical = MessageSpec.agentMarginVertical)
                .testTag(MessageTags.AGENT),
        ) {
            CompositionLocalProvider(LocalTextReveal provides reveal) {
                if (lift != null) {
                    MarkdownView(row.blocks, modifier = Modifier.fillMaxWidth(), onOptionPress = callbacks.onOptionPress)
                } else {
                    SelectionContainer {
                        MarkdownView(row.blocks, modifier = Modifier.fillMaxWidth(), onOptionPress = callbacks.onOptionPress)
                    }
                }
            }
            MessageCopyButton(row.message.text)
        }
    }
}

/** An answer's words as the lift lays them out to select: AgentMessage's margins, without its copy button. */
@Composable
fun AgentSelectable(blocks: List<com.slopus.happy.chat.markdown.MarkdownBlock>, callbacks: MessageCallbacks) {
    MarkdownView(
        blocks,
        modifier = Modifier.fillMaxWidth().padding(horizontal = MessageSpec.agentMarginHorizontal, vertical = MessageSpec.agentMarginVertical),
        onOptionPress = callbacks.onOptionPress,
    )
}

@Composable
private fun MessageCopyButton(text: String) {
    val copy = rememberCopyText()
    var copied by remember { mutableStateOf(false) }
    LaunchedEffect(copied) {
        if (copied) {
            delay(1500)
            copied = false
        }
    }
    Box(
        modifier = Modifier
            .testTag(MessageTags.AGENT_COPY)
            .height(MessageSpec.copyHeight)
            .clickable(role = Role.Button, onClickLabel = stringResource(R.string.common_copy)) {
                copy(text)
                copied = true
            },
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            icon = if (copied) Ionicon.Checkmark else Ionicon.CopyOutline,
            size = MessageSpec.copyIcon,
            color = HappyTheme.colors.text,
            contentDescription = stringResource(if (copied) R.string.common_copied else R.string.common_copy),
        )
    }
}

/**
 * An agent event (`AgentEventBlock`). Spec: 8 side margins, 8 above and
 * below, centred 14pt text in agentEventText: the mode switch, the agent's
 * message, the usage limit's end time, or "Unknown event".
 */
@Composable
fun EventMessage(event: AgentEvent, modifier: Modifier = Modifier) {
    val text = when (event) {
        is AgentEvent.Switch -> stringResource(R.string.message_switched_to_mode, event.mode)
        is AgentEvent.Message -> event.message
        is AgentEvent.LimitReached -> stringResource(
            R.string.message_usage_limit_until,
            DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(event.endsAt * 1000)),
        )
        else -> stringResource(R.string.message_unknown_event)
    }
    Box(
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = MessageSpec.eventMarginHorizontal)
            .testTag(MessageTags.EVENT)
            .padding(vertical = MessageSpec.eventPaddingVertical),
        contentAlignment = Alignment.Center,
    ) {
        Text(text, style = MessageSpec.eventText, color = ChatTheme.colors.agentEventText, textAlign = TextAlign.Center)
    }
}

/**
 * What closes a bubble under its words ([UserMessage]'s `closing`),
 * [gap] under their last line, [margin] being the
 * paragraph's own margin already under it: the time can't stand on the
 * words' last line any more, so it goes on a line of its own under it
 * ([TrailingSlot] is cleared once this is measured).
 */
@Composable
private fun ClosingCard(margin: Dp, gap: Dp, content: @Composable () -> Unit) {
    val slot = LocalTrailingSlot.current
    androidx.compose.ui.layout.Layout(content) { measurables, constraints ->
        val placeables = measurables.map { it.measure(constraints) }
        slot?.line = null
        // [gap] under the words' last line: the paragraph's own [margin] under it counts toward it.
        val top = gap.roundToPx() - margin.roundToPx()
        val height = placeables.sumOf { it.height }
        layout(placeables.maxOfOrNull { it.width } ?: 0, (height + top).coerceAtLeast(0)) {
            var y = top
            placeables.forEach { it.place(0, y); y += it.height }
        }
    }
}
