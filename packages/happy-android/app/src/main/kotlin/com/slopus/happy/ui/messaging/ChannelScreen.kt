package com.slopus.happy.ui.messaging

import androidx.compose.animation.Crossfade
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.IconButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.attachments.AttachmentPreview
import com.slopus.happy.messaging.ChannelMessage
import com.slopus.happy.messaging.ChannelView
import com.slopus.happy.messaging.MessagingDraftFile
import com.slopus.happy.ui.chat.LocalMessageLift
import com.slopus.happy.ui.chat.MessageLift
import com.slopus.happy.ui.chat.MessageLiftOverlay
import com.slopus.happy.ui.chat.MessageLiftSpec
import com.slopus.happy.ui.chat.liftBackdrop
import com.slopus.happy.ui.chat.liftClear
import com.slopus.happy.ui.chat.OwnPeerBubble
import com.slopus.happy.ui.chat.ownPeerBubble
import com.slopus.happy.ui.components.GlassBarLayout
import com.slopus.happy.ui.components.GlassSpec
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.LoadingIndicator
import com.slopus.happy.ui.components.StatePage
import com.slopus.happy.ui.components.Toast
import com.slopus.happy.ui.components.glassFade
import com.slopus.happy.ui.components.rememberGlassBlur
import com.slopus.happy.ui.components.rememberGlassSource
import com.slopus.happy.ui.conversation.BarStatus
import com.slopus.happy.ui.conversation.ConversationBar
import com.slopus.happy.ui.conversation.ConversationJump
import com.slopus.happy.ui.conversation.ConversationScreenTags
import com.slopus.happy.ui.conversation.ProsePalette
import com.slopus.happy.ui.conversation.SendFlight
import com.slopus.happy.ui.conversation.SendFlightOverlay
import com.slopus.happy.ui.conversation.aboveKeyboard
import com.slopus.happy.ui.conversation.keyboardPadding
import com.slopus.happy.ui.conversation.rememberKeyboardLift
import com.slopus.happy.ui.conversation.riding
import com.slopus.happy.ui.stickers.ComposerPanelHost
import com.slopus.happy.ui.stickers.LocalStickers
import com.slopus.happy.ui.stickers.StickerPanel
import com.slopus.happy.ui.stickers.rememberComposerPanel
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle

object ChannelTags {
    const val TRANSCRIPT = "channel.transcript"
    const val TITLE = com.slopus.happy.ui.conversation.ConversationScreenTags.TITLE
    const val SUBTITLE = com.slopus.happy.ui.conversation.ConversationScreenTags.STATUS
    const val DETAILS = "channel.details"
    const val FIELD = com.slopus.happy.ui.conversation.ConversationComposerTags.INPUT
    const val SEND = com.slopus.happy.ui.conversation.ConversationComposerTags.PRIMARY
    const val DIVIDER = com.slopus.happy.ui.conversation.SeparatorTags.UNREAD
    const val EDITING = "channel.editing"
    const val EDIT_CANCEL = "channel.editCancel"
    const val REPLYING = "channel.replying"
    const val REPLY_CANCEL = "channel.replyCancel"
    const val FORWARDING = "channel.forwarding"
    const val FORWARD_CANCEL = "channel.forwardCancel"
    const val JOIN = "channel.join"
    const val MENTIONS = com.slopus.happy.ui.autocomplete.AutocompleteTags.LIST
    fun message(id: String) = "channel.message.$id"
    const val FACE = "channel.face"
    const val MENU_REPLY = "channel.menu.reply"
    const val MENU_FORWARD = "channel.menu.forward"
    const val MENU_EDIT = "channel.menu.edit"
    const val MENU_DELETE = "channel.menu.delete"
    const val MENU_UNREAD = "channel.menu.unread"
    const val MENU_COPY_LINK = "channel.menu.copyLink"
    const val MENU_SHARE = "channel.menu.share"
    const val MENU_PIN = "channel.menu.pin"
    const val MENU_AGENT = "channel.menu.agent"
    const val START = "channel.start"
    const val WALLPAPER = "channel.wallpaper"
}

/** The editing banner and the reply bar over the composer. The bar, the messages and the composer are the agent chat's. */
object ChannelSpec {
    val quiet = happyTextStyle(fontSize = 13, lineHeight = 18)
    val replyName = happyTextStyle(fontSize = 13, lineHeight = 18, weight = androidx.compose.ui.text.font.FontWeight.SemiBold)
}

/** What the page does; each is the channel feed's, or the holder's around it. */
@Stable
class ChannelScreenActions(
    val onBack: () -> Unit = {},
    val onDetails: () -> Unit = {},
    val onSend: (text: String, mentions: List<String>, everyone: Boolean) -> Unit = { _, _, _ -> },
    val onEdit: (ChannelMessage, text: String, mentions: List<String>) -> Unit = { _, _, _ -> },
    val onDelete: (ChannelMessage) -> Unit = {},
    /** The next message answers this one, or none with null ([com.slopus.happy.messaging.ChannelFeed.reply]); null where the server takes no replies. */
    val onReply: ((ChannelMessage?) -> Unit)? = null,
    /** Picks where to forward a message; null where the server forwards none. */
    val onForward: ((ChannelMessage) -> Unit)? = null,
    /** Takes away what the next send was to forward here ([com.slopus.happy.messaging.ChannelFeed.dropForward]). */
    val onDropForward: () -> Unit = {},
    /** Opens a forwarded message's original in its own channel. */
    val onOpenForwarded: ((com.slopus.happy.conversation.ConversationRow.Forwarded) -> Unit)? = null,
    val onMarkUnread: (ChannelMessage) -> Unit = {},
    val onRetry: (id: String) -> Unit = {},
    val onDiscard: (id: String) -> Unit = {},
    val onLoadOlder: () -> Unit = {},
    /** A window's newest end came on screen ([com.slopus.happy.messaging.ChannelFeed.loadNewer]). */
    val onLoadNewer: () -> Unit = {},
    /** The way down from a window ([com.slopus.happy.messaging.ChannelFeed.jumpToLatest]). */
    val onJumpToLatest: () -> Unit = {},
    /** What reaction chips do; null where the server keeps no reactions. */
    val reactions: com.slopus.happy.ui.conversation.ReactionActions? = null,
    /** Pins or unpins a message ([com.slopus.happy.conversation.PinBoard]). */
    val onSetPinned: (messageId: String, pinned: Boolean) -> Unit = { _, _ -> },
    val onAtEnd: (Boolean) -> Unit = {},
    val onRetryOpen: () -> Unit = {},
    val onNoticeClosed: () -> Unit = {},
    /** Opens a person, as the app does everywhere else (their member profile); null where there is none to open. */
    val onOpenPerson: ((userId: String) -> Unit)? = null,
    /** Opens an artifact a message's card shows; null where nothing opens one. */
    val onOpenArtifact: ((com.slopus.happy.conversation.ConversationRow.Artifact) -> Unit)? = null,
    /** Where an artifact card's cover is read; null where none is, and each card keeps its kind's tile. */
    val artifactCovers: com.slopus.happy.feed.FeedCovers? = null,
    val artifactThumbnails: com.slopus.happy.ui.artifacts.ArtifactThumbnails? = null,
    /** Joins the public channel read before joining ([ChannelView.preview]). */
    val onJoin: () -> Unit = {},
    /** Brings a message a reply quotes on screen ([com.slopus.happy.messaging.ChannelFeed.goTo]); null where nothing does. */
    val onOpenMessage: ((messageId: String) -> Unit)? = null,
    /** Opens a Space an agent posted; null where Spaces don't open here. */
    val onOpenSpace: ((com.slopus.happy.spaces.SpaceResult) -> Unit)? = null,
    /** Opens the reader's own @happy agent's conversation, by its ID. */
    val onOpenAgent: ((agentId: String) -> Unit)? = null,
)

/**
 * "Happy (for Ann) is thinking…" while one member's @happy agent works on a
 * message here, "2 Happy agents are thinking…" for more, by whom they act
 * for ([owners]), by what the server calls them; null for none.
 */
@Composable
internal fun agentThinkingWords(owners: List<String>, agentName: String = LocalChannelAgent.current.name): String? = when (owners.size) {
    0 -> null
    1 -> stringResource(R.string.messaging_agent_thinking, owners[0], agentName)
    else -> pluralStringResource(R.plurals.messaging_agents_thinking, owners.size, owners.size, agentName)
}

/** The picture the bar over the composer shows of [message]: its first photo, or its first recording's first frame. */
internal fun barFile(message: ChannelMessage?) = message?.attachments?.firstOrNull { it.kind != com.slopus.happy.messaging.MessagingFileKind.Document }

internal fun barPicture(message: ChannelMessage) = barFile(message)?.let { MessagingMediaAccess.ref("bar/${message.channelId}", message.id, 0, it) }

/** What the page under the bar shows. */
private enum class ChannelPhase { Missing, Failed, Loading, Rows }

/**
 * A channel's or DM's page, the agent chat's page
 * ([com.slopus.happy.ui.conversation.ConversationScreen]) with people in
 * it. Spec:
 *
 * - **Bar**: the agent chat's own ([ConversationBar]) on the same glass:
 *   Back, then "# name" (a DM: its people's names) in title large over one
 *   status line, both one button that opens the details (people, topic,
 *   settings); at the end one 48 action with a 24 people glyph, which
 *   opens them too. The status line is the channel's topic, else how many
 *   members; a group DM's how many members; a DM with one person their
 *   role, else "Direct message". Someone typing, else a member's @happy
 *   agent at work ("Happy (for Ann) is thinking…"), says so in its place.
 *   A DM with one person ([person]) has their status's emoji after their
 *   name, and in the line "online" or "last seen …", then the status's
 *   words; the link while it isn't live takes the line over.
 *   No faces, no divider.
 * - **Transcript**: the agent chat's list, running under the bar and the
 *   dock, its newest row resting on the composer from the first frame.
 *   Opened on unread messages, it is put on "New messages" before it is
 *   first laid out ([ChannelTranscript]).
 * - **Dock**: the agent chat's composer ("Message #name") floating over
 *   the transcript on glass, riding the keyboard, there while the messages
 *   load so nothing moves when they come; `@` offers the members. While
 *   the next message answers one, or forwards one here, a bar over it
 *   says so ([AttachedBar]).
 * - **Bubbles**: the reader's own filled blue with white words
 *   ([OwnPeerBubble]); everyone else's neutral ([peerBubblePalette]).
 * - **Wallpaper**: a tile repeated over the whole page under the bar, the
 *   messages and the dock, fixed while they scroll ([ChannelWallpaperSpec]).
 * - Loading, a failed load and a missing channel are held under the bar's
 *   foot, as the agent chat's are; the last two have no composer.
 *
 * [me] is the reader; [people] the team's names and faces.
 */
@Composable
internal fun ChannelScreen(
    view: ChannelView,
    me: String?,
    people: Map<String, TeamUser>,
    actions: ChannelScreenActions,
    notice: String? = null,
    listState: LazyListState = rememberLazyListState(),
    draftFiles: List<MessagingDraftFile> = emptyList(),
    draftText: String? = null,
    onDraftChange: (String) -> Unit = {},
    onAddAttachments: ((List<AttachmentPreview>) -> Unit)? = null,
    onPasteAttachments: ((List<android.net.Uri>) -> Unit)? = null,
    media: MessagingMediaAccess? = null,
    onRemoveAttachment: (String) -> Unit = {},
    onRetryAttachment: (String) -> Unit = {},
    onSendAttached: (String, List<String>, Boolean) -> Boolean = { _, _, _ -> false },
    onAttachmentError: (Int) -> Unit = {},
    bubbleColor: String? = null,
    /** What the messages' Happy references read as ([ChannelReferences]); null reads them as written. */
    references: ChannelReferences? = null,
    /** The channel's call; null where the server offers no calls, and nothing of them shows. */
    call: ChannelCall? = null,
    callActions: ChannelCallActions = ChannelCallActions(),
    /** The channel's calls, each a card in the transcript; null where none are read. */
    callHistory: com.slopus.happy.calls.CallHistorySnapshot? = null,
    callCards: ChannelCallCards = ChannelCallCards(),
    /** Join, asked from the preview's bar, is on its way. */
    joining: Boolean = false,
    /** Who else is in the channel now, at the head of the bar's actions ([com.slopus.happy.ui.viewers.ViewersSlot]). */
    viewers: @Composable () -> Unit = {},
    /** The channel's pins under its bar ([com.slopus.happy.ui.conversation.PinnedBar]); nothing where the server keeps none. */
    pinned: @Composable () -> Unit = {},
    /** The channel's pins, for each message's Pin or Unpin. */
    pins: List<com.slopus.happy.conversation.MessagePin> = emptyList(),
    /** The other people typing here by name ([com.slopus.happy.conversation.TypingBoard]), said in place of the status line. */
    typing: List<String> = emptyList(),
    /** The channel's read receipts (§5): one tick or two on the reader's messages, and who read each; null where the server keeps none. */
    receipts: com.slopus.happy.conversation.ReceiptBoard? = null,
    /** The channels the reader is in, by ID: what a forwarded message's original channel is called. */
    channelNames: Map<String, String> = emptyMap(),
    /** Counts each time a message to forward was just brought here: the composer takes the focus. */
    composeAsks: Int = 0,
    /** The other person of a one-to-one DM as they are now; null in any other chat, before they are read and on a server without either. */
    person: com.slopus.happy.presence.PersonNow? = null,
    /** The link, said in a one-to-one DM's status line while it isn't live: a presence heard before it dropped may be long over. */
    link: com.slopus.happy.connection.LinkState = com.slopus.happy.connection.LinkState.Online,
) {
    val colors = HappyTheme.colors
    var callConfirm by remember { mutableStateOf(false) }
    val channel = view.channel
    val someone = stringResource(R.string.messaging_someone)
    val nameOf: (String) -> String = { id -> people[id]?.name?.takeIf { it.isNotBlank() } ?: someone }
    val dmPeople = channel?.others(me).orEmpty()
    val names = when {
        channel == null -> ""
        channel.isDm -> dmPeople.joinToString(", ", transform = nameOf).ifEmpty { stringResource(R.string.messaging_you) }
        else -> channel.name.orEmpty()
    }
    val title = if (channel != null && !channel.isDm) "# $names" else names
    val members = channel?.memberCount ?: 0
    // Who is typing, else whose @happy is at work, says itself in the status line's place.
    val agentName = LocalChannelAgent.current.name
    val thinking = agentThinkingWords(view.agentsWorking.map { nameOf(it.ownerUserId) }.distinct())
    val direct = person?.takeIf { channel?.isDm == true && dmPeople.size == 1 }
    val linkWords = if (direct == null) null else com.slopus.happy.ui.chat.linkStatusWords(link)
    val now = direct?.let { listOfNotNull(com.slopus.happy.ui.presence.presenceWords(it.presence), it.status?.text?.ifEmpty { null }) }.orEmpty().joinToString(" · ")
    val status = linkWords ?: com.slopus.happy.ui.conversation.typingWords(typing) ?: thinking ?: now.ifEmpty { null } ?: when {
        channel == null -> ""
        channel.isDm && dmPeople.size <= 1 -> dmPeople.firstOrNull()?.let { people[it]?.role } ?: stringResource(R.string.messaging_direct_message)
        !channel.isDm && channel.topic.isNotBlank() -> channel.topic
        members > 0 -> pluralStringResource(R.plurals.messaging_member_count, members, members)
        else -> ""
    }
    var editingId by rememberSaveable(view.channel?.id) { mutableStateOf<String?>(null) }
    val editing = view.messages.firstOrNull { it.id == editingId && !it.deleted }
    // The message the next one answers, kept with the draft; a member's, and never an edit's.
    val replies = actions.onReply.takeIf { view.joined != null }
    var replyAsks by remember { mutableIntStateOf(0) }
    val replying = view.replyToId?.takeIf { replies != null && editing == null }?.let { id -> replyQuote(id, view.quoted(id), nameOf, references, agentName, ::barPicture) }?.takeUnless { it.deleted }
    val forwarding = view.forward?.takeIf { view.joined != null && editing == null }?.let { forward ->
        val from = com.slopus.happy.ui.conversation.forwardedName(forwardedLine(forward.from, nameOf, agentName = agentName) { null })
        replyQuote(forward.message.id, forward.message, nameOf, references, agentName, ::barPicture).copy(author = from)
    }
    val attached = forwarding?.let { ComposerAttached(ComposerAttached.Kind.Forward, it) } ?: replying?.let { ComposerAttached(ComposerAttached.Kind.Reply, it) }
    val attachedFile = barFile(forwarding?.let { view.forward?.message } ?: view.replyToId?.let(view::quoted))
    val draft = rememberChannelDraft(editing, people, draftText, onDraftChange)
    // The agent chat's page: the dock floats over the transcript, which scrolls on under its glass and the bar's.
    val keyboard = rememberKeyboardLift()
    // Emoji and stickers in the keyboard's place, where the server has stickers and the member one to send.
    val stickers = LocalStickers.current
    val panel = rememberComposerPanel(keyboard)
    // Everything here is a bubble, so the page has a wallpaper under them ([ChannelWallpaperSpec]); the glass tints with its ground.
    val ground = ChannelWallpaperSpec.ground(colors)
    val wallpaper = rememberChannelWallpaper(colors)
    val glass = rememberGlassSource(ground)
    val blurs = rememberGlassBlur()
    glass.travel = keyboard.travel
    var dock by remember { mutableIntStateOf(0) }
    val dockHeight = with(LocalDensity.current) { dock.toDp() }
    val lift = remember { MessageLift() }
    val blur = with(LocalDensity.current) { MessageLiftSpec.blur.toPx() }
    val flight = remember { SendFlight() }
    // The reader's own bubbles are filled, everyone else's gray ([OwnPeerBubble]).
    val bubble = remember(colors) { ownPeerBubble(colors) }
    val phase = when {
        view.missing -> ChannelPhase.Missing
        view.failed && view.messages.isEmpty() -> ChannelPhase.Failed
        !view.loaded && view.messages.isEmpty() -> ChannelPhase.Loading
        else -> ChannelPhase.Rows
    }
    val composes = phase == ChannelPhase.Loading || phase == ChannelPhase.Rows

    Box(Modifier.fillMaxSize()) {
        CompositionLocalProvider(LocalMessageLift provides lift) {
            GlassBarLayout(
                // Under the editor, TalkBack has the editor alone.
                modifier = Modifier.testTag(ConversationScreenTags.SCREEN).fillMaxSize().background(ground)
                    .then(if (draft.caret != null) Modifier.clearAndSetSemantics {} else Modifier),
                ground = ground,
                source = glass,
                // Under the bar the wallpaper goes on, as see-through as the bar's ground would be.
                backdrop = { drawRect(wallpaper) },
                // Only the transcript runs under the bar; the other states are held below the bar's foot.
                feathered = phase == ChannelPhase.Rows,
                bar = {
                    Column {
                    ConversationBar(
                        title = title,
                        status = BarStatus(status, dot = null, spins = linkWords != null),
                        mark = direct?.status?.emoji,
                        onBack = actions.onBack,
                        onDetails = actions.onDetails,
                        detailsLabel = stringResource(R.string.messaging_details),
                        modifier = Modifier.liftBackdrop(lift, blur),
                    ) {
                        com.slopus.happy.ui.feedback.FeedbackHeaderButton()
                        // In this channel's call, its panel has the controls; a call going on is joined from the panel.
                        viewers()
                        if (call != null && call.active == null && call.live == null && channel != null) ChannelCallButton { callConfirm = true }
                        IconButton(onClick = actions.onDetails, modifier = Modifier.testTag(ChannelTags.DETAILS)) {
                            Icon(Ionicon.PeopleOutline, 24.dp, colors.text, contentDescription = stringResource(R.string.messaging_details))
                        }
                    }
                    Box(Modifier.liftBackdrop(lift, blur)) { pinned() }
                    }
                },
            ) { top ->
                Box(Modifier.fillMaxSize()) {
                    ChannelWallpaper(wallpaper, Modifier.matchParentSize())
                    val barFoot = top - GlassSpec.feather
                    // The chat blurs behind a held message; the composer stays sharp ([liftClear]).
                    Crossfade(phase, Modifier.liftBackdrop(lift, blur), label = "transcript") { shown ->
                        when (shown) {
                            ChannelPhase.Missing -> StatePage(
                                title = null, body = stringResource(R.string.messaging_missing), icon = Ionicon.AlertCircleOutline,
                                modifier = Modifier.padding(top = barFoot),
                            )
                            ChannelPhase.Failed -> StatePage(
                                title = stringResource(R.string.messaging_load_failed),
                                body = stringResource(R.string.messaging_tap_to_retry),
                                icon = Ionicon.AlertCircleOutline,
                                action = stringResource(R.string.common_retry) to actions.onRetryOpen,
                                modifier = Modifier.padding(top = barFoot),
                            )
                            ChannelPhase.Loading -> LoadingIndicator(
                                Modifier.padding(top = barFoot).keyboardPadding(keyboard, dockHeight).testTag(ConversationScreenTags.LOADING),
                            )
                            ChannelPhase.Rows -> CompositionLocalProvider(LocalChannelCallCards provides callCards) {
                                ChannelTranscript(
                                    view, me, people, nameOf, listState, actions, Modifier, media, onAttachmentError, glass, keyboard, flight, bubble,
                                    bar = top, dock = dockHeight, onEdit = { editingId = it.id }, references = references,
                                    onReply = replies?.let { reply -> { message -> editingId = null; reply(message); replyAsks++ } }, channelNames = channelNames,
                                    calls = callHistory, joinedCallId = call?.active?.callId, pins = pins, receiptBoard = receipts,
                                )
                            }
                        }
                    }
                    if (call != null && phase == ChannelPhase.Rows) {
                        ChannelCallPanel(
                            call, me, people, isDm = channel?.isDm == true, actions = callActions,
                            modifier = Modifier.align(Alignment.TopCenter).padding(top = barFoot),
                        )
                    }
                    if (composes) {
                        // What scrolls under the dock goes soft and pale over it, as under the agent chat's.
                        Box(
                            Modifier
                                .align(Alignment.BottomCenter)
                                .aboveKeyboard(keyboard)
                                .fillMaxWidth()
                                .height(dockHeight)
                                .glassFade(glass, ground, blurs)
                                .testTag(ConversationScreenTags.FADE),
                        )
                        if (phase == ChannelPhase.Rows) Box(Modifier.matchParentSize().aboveKeyboard(keyboard)) { ConversationJump(listState, activity = null, dock = dockHeight, away = view.hasNewer, onJump = actions.onJumpToLatest) }
                        Column(
                            Modifier
                                .align(Alignment.BottomCenter)
                                .riding(keyboard)
                                .fillMaxWidth()
                                .keyboardPadding(keyboard)
                                .onSizeChanged { dock = it.height }
                                .liftClear(lift)
                                .windowInsetsPadding(WindowInsets.navigationBars),
                        ) {
                            if (view.joined == null && view.preview != null) {
                                // Read before joining (a shared folder's): Join in the composer's place.
                                Box(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp)) {
                                    com.slopus.happy.ui.components.RoundButton(
                                        stringResource(R.string.messaging_join_channel, view.preview.name.orEmpty()),
                                        actions.onJoin,
                                        modifier = Modifier.testTag(ChannelTags.JOIN),
                                        loading = joining,
                                    )
                                }
                            } else ChannelComposerDock(
                                placeholder = when {
                                    channel == null -> ""
                                    channel.isDm -> stringResource(R.string.messaging_message_dm_placeholder, names)
                                    else -> stringResource(R.string.messaging_message_placeholder, names)
                                },
                                members = view.members.map { it.userId }.filter { it != me },
                                people = people,
                                self = me,
                                everyone = channel?.isDm == false && com.slopus.happy.ui.conversation.LocalConversationFeatures.current.channelMentions,
                                glass = glass,
                                flight = flight,
                                editing = editing,
                                draft = draft,
                                panel = panel.takeIf { stickers?.available == true },
                                barFoot = barFoot,
                                draftFiles = draftFiles,
                                onAddAttachments = onAddAttachments,
                                onPasteAttachments = onPasteAttachments,
                                onRemoveAttachment = onRemoveAttachment,
                                onRetryAttachment = onRetryAttachment,
                                onCancelEdit = { editingId = null },
                                attached = attached,
                                loadPicture = if (media == null || attachedFile == null) null else { _ -> media.thumbnail(attachedFile) ?: throw IllegalStateException("No preview") },
                                attachAsks = replyAsks + composeAsks,
                                onCancelAttached = { if (attached?.kind == ComposerAttached.Kind.Forward) actions.onDropForward() else replies?.invoke(null) },
                                onSend = { text, mentions, everyone ->
                                    val edited = editing
                                    if (edited != null) {
                                        actions.onEdit(edited, text, mentions)
                                        editingId = null
                                        true
                                    } else if (draftFiles.isNotEmpty()) {
                                        onSendAttached(text, mentions, everyone)
                                    } else {
                                        actions.onSend(text, mentions, everyone)
                                        true
                                    }
                                },
                            )
                        }
                    }
                    SendFlightOverlay(
                        flight, bubble, remember(bubble.ink) { ProsePalette.of(com.slopus.happy.ui.theme.onFillColors(bubble.ink)) },
                        paddingHorizontal = com.slopus.happy.ui.chat.PeerSpec.paddingHorizontal, paddingVertical = com.slopus.happy.ui.chat.PeerSpec.paddingVertical,
                        corner = com.slopus.happy.ui.chat.PeerSpec.radius,
                    )
                    if (stickers != null && composes) ComposerPanelHost(panel, offered = stickers.available) {
                        // A sticker can't go with a forward: with one waiting there are only emoji.
                        StickerPanel(stickers, panel, onInsert = { panel.field?.insert(it) }, onErase = { panel.field?.erase() }, sends = forwarding == null)
                    }
                }
            }
        }
        CompositionLocalProvider(LocalMessageLift provides null) { MessageLiftOverlay(lift) }
        // Over the bar, which is drawn over the page's content and would hide them.
        Toast(notice, actions.onNoticeClosed)
        call?.failure?.let { failure -> Toast(callRefusalWords(failure), callActions.onFailureClosed) }
        ChannelComposerEditor(draft)
        if (callConfirm && call != null) {
            ChannelCallConfirm(join = false, busy = call.busyElsewhere, onConfirm = callActions.onStart, onDismiss = { callConfirm = false })
        }
    }
}
