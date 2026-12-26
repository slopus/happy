package com.slopus.happy.ui.conversation

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.wrapContentHeight
import com.slopus.happy.conversation.SlashCommands
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import com.slopus.happy.connection.LinkState
import com.slopus.happy.ui.automata.recedes
import com.slopus.happy.ui.automata.revealed
import com.slopus.happy.ui.chat.LocalMessageLift
import com.slopus.happy.ui.chat.MessageLift
import com.slopus.happy.ui.chat.MessageLiftOverlay
import com.slopus.happy.ui.chat.MessageLiftSpec
import com.slopus.happy.ui.chat.liftBackdrop
import com.slopus.happy.ui.chat.liftClear
import com.slopus.happy.ui.chat.linkStatusWords
import com.slopus.happy.ui.components.PageProgressIndicator as CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.rememberCoroutineScope
import kotlinx.coroutines.launch
import androidx.compose.ui.layout.layout
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import kotlin.math.roundToInt
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.tween
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.conversation.Activity
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.named
import com.slopus.happy.conversation.messageId
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.conversation.ConversationViewing
import com.slopus.happy.conversation.MediaRef
import com.slopus.happy.conversation.Mode
import com.slopus.happy.conversation.NewWork
import com.slopus.happy.conversation.ScrollPlace
import com.slopus.happy.conversation.WorkChoice
import com.slopus.happy.ui.chat.NewWorkChoicePanel
import com.slopus.happy.ui.chat.NewWorkRoom
import com.slopus.happy.ui.chat.art
import com.slopus.happy.ui.chat.MessageCallbacks
import com.slopus.happy.ui.chat.SessionStatusColors
import com.slopus.happy.ui.chat.PrimaryAction
import com.slopus.happy.ui.chat.resolvePrimaryAction
import com.slopus.happy.ui.components.GlassBarLayout
import com.slopus.happy.ui.components.GlassSpec
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.LoadingIndicator
import com.slopus.happy.ui.components.StateArt
import com.slopus.happy.ui.components.StatePage
import com.slopus.happy.ui.components.rememberReduceMotion
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.stickers.ComposerPanelHost
import com.slopus.happy.ui.stickers.LocalStickerArt
import com.slopus.happy.ui.stickers.LocalStickers
import com.slopus.happy.ui.stickers.StickerOffersDock
import com.slopus.happy.ui.stickers.StickerPanel
import com.slopus.happy.ui.stickers.rememberComposerPanel
import com.slopus.happy.ui.theme.HappyTheme
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import com.slopus.happy.ui.components.GlassSource
import com.slopus.happy.ui.components.RecomposeProbe
import com.slopus.happy.ui.chat.ListReveal
import com.slopus.happy.ui.chat.LocalRevealHost
import com.slopus.happy.ui.chat.RevealHost
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Stable
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.ui.graphics.graphicsLayer
import com.slopus.happy.ui.components.glassFade
import com.slopus.happy.ui.components.glassSource
import com.slopus.happy.ui.components.rememberGlassBlur
import com.slopus.happy.ui.components.rememberGlassSource
import java.io.File

object ConversationScreenTags {
    const val SCREEN = "conversation.screen"
    const val BAR = "conversation.bar"
    const val TITLE = "conversation.bar.title"
    /** A private task's lock before the title. */
    const val TITLE_LOCK = "conversation.bar.titleLock"
    const val TITLE_MARK = "conversation.title.mark"
    /** The title and status together: a tap opens the agent page. */
    const val TITLE_BUTTON = "conversation.bar.titleButton"
    const val SUBTITLE = "conversation.bar.subtitle"
    const val STATUS = "conversation.bar.status"
    const val BACK = "conversation.bar.back"
    const val LIST = "conversation.list"
    const val LOADING = "conversation.loading"
    const val EMPTY = "conversation.empty"
    const val ERROR = "conversation.error"
    const val READ_ONLY = "conversation.readOnly"
    const val OLDER = "conversation.older"
    const val NEWER = "conversation.newer"
    const val MENU_COPY_LINK = "conversation.menu.copyLink"
    const val MENU_REPLY = "conversation.menu.reply"
    const val MENU_FORWARD = "conversation.menu.forward"
    const val MENU_SHARE = "conversation.menu.share"
    const val MENU_PIN = "conversation.menu.pin"
    const val OLDER_FAILED = "conversation.older.failed"
    const val OLDER_RETRY = "conversation.older.retry"
    /** The fade behind the dock. */
    const val FADE = "conversation.fade"

    /** [RecomposeProbe] marks: the screen, the bar's title, the dock, the composer, the transcript and each row (`row:<key>`). */
    const val PROBE_SCREEN = "screen"
    const val PROBE_BAR = "bar"
    const val PROBE_DOCK = "dock"
    const val PROBE_COMPOSER = "composer"
    const val PROBE_TRANSCRIPT = "transcript"
    fun probeRow(key: String) = "row:$key"
    /** An answer's text inside its row, which a delta does recompose. */
    fun probeText(key: String) = "text:$key"
}

class ConversationScreenActions(
    val onBack: () -> Unit = {},
    /** The chat's details; only once the chat exists. */
    val onDetails: () -> Unit = {},
    val onDraftChange: (String) -> Unit = {},
    /** The words and the attached pictures' files; true when the message was taken (the composer then clears). */
    val onSend: (String, List<com.slopus.happy.attachments.AttachmentPreview>) -> Boolean = { _, _ -> false },
    /** A Cloud composer waits for its durable local receipt. */
    val onSubmit: (suspend (String, List<com.slopus.happy.attachments.AttachmentPreview>, List<com.slopus.happy.attachments.PendingPicture>, com.slopus.happy.conversation.ToolRequest?) -> Boolean)? = null,
    /** [onSend] with gallery photos still being read: drawn from their thumbnails, they go once read. */
    val onSendPending: (String, List<com.slopus.happy.attachments.AttachmentPreview>, List<com.slopus.happy.attachments.PendingPicture>) -> Boolean =
        { words, attachments, _ -> onSend(words, attachments) },
    /** The composer picked another model, effort or permission mode. */
    val onModeChange: (Mode) -> Unit = {},
    val onStop: () -> Unit = {},
    val onRetrySend: (String) -> Unit = {},
    val onDiscardSend: (String) -> Unit = {},
    /** Each outgoing picture's way to the computer, for the rings in the bubble. */
    val uploads: com.slopus.happy.conversation.UploadBoard? = null,
    /** Takes a picture out of a message still on its way. */
    val onRemovePicture: (messageId: String, index: Int) -> Unit = { _, _ -> },
    val onRetryFailure: (String) -> Unit = {},
    /** A failure card is on the screen, the conversation in front. */
    val onFailureShown: (ConversationRow.Failure) -> Unit = {},
    val onAnswer: suspend (questionId: String, answers: Map<String, List<String>>) -> Unit = { _, _ -> },
    /** Older history; `retry` after a failed page (Retry), which nothing else asks again. */
    val onLoadOlder: (retry: Boolean) -> Unit = {},
    /** History could not be read: ask again. */
    val onRetryLoad: () -> Unit = {},
    val loadMedia: suspend (MediaRef) -> ByteArray = { throw IllegalStateException() },
    /** One byte range of a presented item, so a recording streams; null where ranges can't be asked for. */
    val loadMediaRange: (suspend (MediaRef, LongRange) -> TransportResponse)? = null,
    /** The connection's media kept on this phone, with Telegram's download ring on each tile; null where nothing is kept. */
    val kept: com.slopus.happy.conversation.KeptMedia? = null,
    val onOpenSpace: ((com.slopus.happy.spaces.SpaceResult) -> Unit)? = null,
    val onOpenArtifact: ((com.slopus.happy.conversation.ConversationRow.Artifact) -> Unit)? = null,
    /** What a `gen_ui` tool result's block acts through; null where nothing does. */
    val genUi: com.slopus.happy.ui.genui.GenUiInline? = null,
    /** Where artifact cards' covers and stills are read; null where none are. */
    val artifactCovers: com.slopus.happy.feed.FeedCovers? = null,
    /** An older computer's pictures for artifact cards without a still; null where none are. */
    val artifactThumbnails: com.slopus.happy.ui.artifacts.ArtifactThumbnails? = null,
    /** The newest message is on screen while the app is up: unread clears. */
    val onVisible: (Boolean) -> Unit = {},
    /** How a secret request is made and answered; null where this build cannot. */
    val secrets: SecretRequestActions? = null,
    /** A new chat's Task or Bot and name changed. */
    val onChoiceChange: (WorkChoice) -> Unit = {},
    /** Runs one of the agent's slash commands, with what was typed after its name; true when it went. */
    val onCommand: (name: String, arguments: String?) -> Boolean = { _, _ -> false },
    /** Opens a finished turn on its work, or folds it again, by its run. */
    val onToggleTurn: (String) -> Unit = {},
    /** Opens a person's long message whole, or cuts it back, by its row's key. */
    val onToggleMessage: (String) -> Unit = {},
    /** Opens a tool call on its own screen, by its id. */
    val onOpenTool: ((String) -> Unit)? = null,
    /** Opens the run a pipeline's result tells of. */
    val onOpenPipelineRun: ((com.slopus.happy.pipelines.PipelineRunNotice) -> Unit)? = null,
    /** How a workspace's folders read, for naming one of its files from the attach sheet; null where they can't. */
    val workspace: ((workspaceId: String) -> com.slopus.happy.ui.files.WorkspaceSource)? = null,
    /** Reports a message that couldn't be shown as a bug. */
    val onReportUndisplayable: ((com.slopus.happy.conversation.ConversationRow.Undisplayable) -> Unit)? = null,
    /** A window's newest end came on screen ([com.slopus.happy.conversation.Conversation.loadNewer]). */
    val onLoadNewer: () -> Unit = {},
    /** The way down from a window ([com.slopus.happy.conversation.Conversation.jumpToLatest]). */
    val onJumpToLatest: () -> Unit = {},
    /** What a held message offers besides Copy and Select, by its ID and whether it is the reader's own. */
    val messageExtras: @Composable (messageId: String, own: Boolean) -> com.slopus.happy.ui.chat.LiftExtras? = { _, _ -> null },
    /** What a held picture, file or card of a message offers for it, by its ID ([ConversationRowActions.cardMenu]). */
    val cardMenu: @Composable (messageId: String) -> List<com.slopus.happy.ui.chat.CopyMenuAction> = { emptyList() },
    /** What reaction chips do; null where the server keeps no reactions. */
    val reactions: ReactionActions? = null,
    /** The reader's own messages the server holds, on screen now: their receipts are asked for ([com.slopus.happy.conversation.ReceiptBoard.show]). */
    val onOwnShown: (messageIds: List<String>) -> Unit = {},
    /** Opens a forwarded message's original in its own channel. */
    val onOpenForwarded: ((ConversationRow.Forwarded) -> Unit)? = null,
    /** Brings the message a reply quotes on screen, by its ID; null where nothing does. */
    val onOpenReply: ((String) -> Unit)? = null,
    /** What a swipe of a message does, by its ID ([ReplySwipe]): what its menu's Reply does, or null where it has none. */
    val swipeReply: ((messageId: String) -> (() -> Unit)?)? = null,
)

/** A reply or a forward waiting over an agent's composer ([com.slopus.happy.ui.messaging.AttachedBar]): what it reads, its picture, and closing it. */
class AttachedShown(
    val attached: com.slopus.happy.ui.messaging.ComposerAttached,
    val loadPicture: (suspend (MediaRef) -> ByteArray)? = null,
    /** Counts each time one was just put there, which brings the composer the focus. */
    val asks: Int = 0,
    val onCancel: () -> Unit = {},
)

/** Files another app shared with this chat, already the app's own: [onTaken] hears how many there was no room for. */
class SharedIn(val files: List<com.slopus.happy.attachments.AttachmentPreview>, val onTaken: (leftOut: Int) -> Unit)

/**
 * One conversation with a paired agent, in Android's own forms: a Material 3
 * top app bar in the transcript's surface colour, scrolled or not (back
 * arrow; the chat's title, or "New chat" before its first send, with the
 * connection or activity state always under it, never in the content, a
 * tap on either opening the agent's page ([AgentPageScreen]);
 * compose, then a three-dot menu for permissions and chat details), the transcript newest at
 * the bottom, and the dock above the keyboard and navigation bar: the open
 * question ([ConversationQuestionCard]), then [ConversationComposer], with
 * the message being forwarded here in its bar between them ([AttachedShown]:
 * what is typed is then its comment, never a command or an answer). A
 * subagent or archived chat has a line saying so instead. Past the oldest
 * row a 32 slot: a spinner while a page loads; after a failed page
 * "Couldn't load earlier messages." and a Retry text button, and nothing
 * asks again until Retry. Away from the newest message, [ConversationJump]
 * leads back, its arrow shimmering while the agent works. Before history is
 * read a spinner sits centred; an empty chat and one that could not be read
 * say so in bodyLarge, 32 in. A new chat asks what it will be in the middle
 * instead ([NewWorkChoicePanel]).
 */
@Composable
fun ConversationScreen(
    state: ConversationState,
    actions: ConversationScreenActions,
    modifier: Modifier = Modifier,
    bubbleColor: String? = null,
    /** The link as the header shows it, debounced: on its way somewhere, said with a spinner (iOS 7aee3a9b8). */
    link: LinkState = LinkState.Online,
    /** The computer's accounts' plan usage by provider id, for the model label's warning. */
    usage: Map<String, com.slopus.happy.conversation.AccountUsage> = emptyMap(),
    /** A model or effort list opened: ask the computer again for these accounts' readings. */
    onRefreshUsage: (List<String>) -> Unit = {},
    /** "+"'s sheet is up as the screen first opens. */
    opensAttach: Boolean = false,
    /** The person's role on the team lets them write here; false puts a line saying so in the composer's place. */
    roleCanSend: Boolean = true,
    /** Where the reader left this conversation, to open there again; null keeps nothing. */
    place: TranscriptPlace? = null,
    /** Who else is on the chat, at the head of the bar's actions ([com.slopus.happy.ui.viewers.ViewersSlot]). */
    viewers: @Composable () -> Unit = {},
    /** The conversation's pins under its bar ([PinnedBar]); nothing where the server keeps none. */
    pinned: @Composable () -> Unit = {},
    /** The other people typing here by name ([com.slopus.happy.conversation.TypingBoard]), said in the bar's status line. */
    typing: List<String> = emptyList(),
    /** The reader's own messages' read receipts (§5), their ticks; null where the server keeps none. */
    receipts: com.slopus.happy.conversation.ReceiptsShown? = null,
    /** The team, in name order, whom an `@` in the composer can mention; [self], the reader, is never offered. */
    people: List<com.slopus.happy.agent.TeamUser> = emptyList(),
    self: String? = null,
    /** A draft task, the person's alone until its first message: its status line says "Draft". */
    draft: Boolean = false,
    /**
     * What its task is to the person ([com.slopus.happy.agent.TaskAccess]): archived for good or being
     * archived puts a line saying so in the composer's place; one being brought back takes words while its
     * own agent is still archived. Null for no task's.
     */
    task: com.slopus.happy.agent.TaskAccess? = null,
    /** A private task, its owner's alone: a lock by its title. */
    privateTask: Boolean = false,
    /** The server's home cards, which new work shows in its picture's and note's place ([HomeCardsRoom]); null or empty for none. */
    homeCards: HomeCardsShown? = null,
    /** The GenUI forms waiting here ([com.slopus.happy.ui.forms.FormTray]), over the composer; nothing where the server raises none. */
    formTray: @Composable () -> Unit = {},
    /** New work opened as the New Tab page: its cards under the block, and the In: / To: row over the composer ([NewTabCards]). */
    newTab: NewTabShown? = null,
    /** The channel message that goes with the next send, in its bar over the composer; null for none. */
    forwarding: AttachedShown? = null,
    /** The message the next one answers, over the composer; never beside [forwarding]. */
    replying: AttachedShown? = null,
    /** What another app shared here, for the composer to take once; null for nothing. */
    shared: SharedIn? = null,
    /** The name of a channel the reader is in, by its ID: where a forwarded message's original is. */
    channelNames: Map<String, String> = emptyMap(),
    /** What the conversations messages were forwarded from are called, for this reader. */
    origins: com.slopus.happy.references.References? = null,
    /** Always use bubbles: the agent's words and work are bubbles too ([AgentBubbles]), over the channels' wallpaper. */
    bubbles: Boolean = false,
    /** With [bubbles], the agent's face beside them ([LocalAgentFace]): the Chief of Staff's alone. */
    face: (@Composable (androidx.compose.ui.unit.Dp) -> Unit)? = null,
    /**
     * An automaton's chat ([com.slopus.happy.ui.automata.AutomatonPane]): its replies signed with its name and
     * face, a composer without the agent's settings, its Chat and Canvas toggle at the bar's end, and its canvas
     * in the transcript's place while shown. Null for every other chat.
     */
    automaton: com.slopus.happy.ui.automata.AutomatonPane? = null,
    /** Whether this is an automaton's chat isn't known yet: its bar and a spinner, nothing of either kind of chat. */
    deciding: Boolean = false,
    /** While [deciding], the answer isn't coming on its own: a page that says so in the spinner's place, whose Retry asks again. */
    onDecide: (() -> Unit)? = null,
) {
    RecomposeProbe.mark(ConversationScreenTags.PROBE_SCREEN)
    val colors = HappyTheme.colors
    val listState = rememberLazyListState()
    // Left within the hour, it opens where the reader was; left, it keeps where they are.
    val jumpThreshold = with(LocalDensity.current) { ConversationJumpSpec.threshold.toPx() }
    DisposableEffect(place) { onDispose { place?.leave(listState, jumpThreshold) } }
    // The composer's text: this screen's while typing; a draft from elsewhere replaces it.
    var text by rememberSaveable { mutableStateOf(state.draft) }
    var arrivals by rememberSaveable { mutableStateOf(state.draftArrivals) }
    if (state.draftArrivals != arrivals) {
        arrivals = state.draftArrivals
        text = state.draft
    }
    // The reader's own bubble is the filled accent a channel's is ([OwnPeerBubble]), in both themes: [bubbleColor] no longer colours it.
    val bubble = remember(colors) { com.slopus.happy.ui.chat.ownPeerBubble(colors) }
    val workspaceId = state.agent?.workspaceId
    val workspace = remember(actions, workspaceId) { workspaceId?.let { id -> actions.workspace?.invoke(id) } }
    // "/" opens the agent's commands over the composer, as desktop's palette does; a new chat's, the computer's skills.
    val commands by rememberUpdatedState(state.commands)
    val onCommand by rememberUpdatedState(actions.onCommand)
    // "@" offers the team, as desktop's mention list does, in a new chat as in one under way,
    val team by rememberUpdatedState(people)
    val reader by rememberUpdatedState(self)
    // and the reader's Surfaces and chats; "#" the channels. Those who wrote here are offered first.
    val places = com.slopus.happy.ui.autocomplete.LocalMentionPlaces.current
    val written by rememberUpdatedState(state.rows)
    val commandSource = remember(state.agent?.id, places) {
        ConversationCommands(
            state.agent?.id, { commands }, { team }, { reader },
            places = places,
            present = { written.mapNotNullTo(HashSet()) { (it as? com.slopus.happy.conversation.ConversationRow.User)?.author?.takeIf(String::isNotEmpty) } },
        ) { command -> onCommand(command.name, null) }
    }
    val autocomplete = com.slopus.happy.ui.autocomplete.rememberComposerAutocomplete(
        text,
        onTextChange = {
            text = it
            actions.onDraftChange(it)
        },
        source = commandSource,
    )
    val legacy = remember(actions) {
        MessageCallbacks(
            onOptionPress = { actions.onSend(it, emptyList()) },
            onRetry = actions.onRetrySend,
            onDiscard = actions.onDiscardSend,
        )
    }
    val answerScope = rememberCoroutineScope()
    val onAnswer by rememberUpdatedState(actions.onAnswer)
    val asks = remember { AskActions(answerScope) { id, answers -> onAnswer(id, answers) } }
    LaunchedEffect(state.question?.id) { asks.keepOnly(state.question?.id) }
    val pictures = rememberPictureViewer()
    val media = rememberMediaOpener()
    val store = rememberConversationMediaStore(actions.loadMedia, actions.loadMediaRange, actions.kept)
    // The viewer pages through what the transcript holds when it opens.
    // Every person's bubble here is a DM's ([peopleRows]): the reader's own at the end, another
    // member's at the start with their name and face.
    val someone = stringResource(R.string.messaging_someone)
    val placedRows = remember(state.rows, self, people, someone, receipts, channelNames, origins) {
        com.slopus.happy.conversation.withReceipts(peopleRows(state.rows, self, people, someone, channelNames, origins), receipts?.states, receipts?.enabled == true)
    }
    Typesetter.of(androidx.compose.ui.platform.LocalContext.current).let { it.bubbles = bubbles; it.faced = face != null }
    val stickers = LocalStickers.current
    val drawsStickers = LocalStickerArt.current != null
    val shown = remember(placedRows, state.times, bubbles, drawsStickers) { if (bubbles) AgentBubbles.of(placedRows, state.times, drawsStickers) else AgentBubbles(placedRows, emptyMap()) }
    val shownRows = shown.rows
    val rows by rememberUpdatedState(shownRows)
    val pictureLabel = stringResource(R.string.conversation_picture)
    val videoLabel = stringResource(R.string.artifact_video)
    val folds = remember(listState) { FoldHold(listState) }
    val videos = rememberVideoOpening(store::video)
    val exporter = rememberMediaExporter()
    val mediaDirectory = mediaDirectory(androidx.compose.ui.platform.LocalContext.current)
    val rowActions = remember(actions, legacy, pictures, media, store, pictureLabel, videoLabel, asks, folds, videos, exporter, bubbles, drawsStickers) {
        ConversationRowActions(
            legacy = legacy,
            onRetryFailure = actions.onRetryFailure,
            onFailureShown = actions.onFailureShown,
            // A sticker is words, not a download to wait for a tap: read whatever the automatic rules say.
            loadMedia = if (!drawsStickers) store::bytes else { ref -> if (ref.item.sticker != null) store.file(ref) else store.bytes(ref) },
            onOpenArtifact = actions.onOpenArtifact,
            onOpenSpace = actions.onOpenSpace,
            onOpenPicture = { key -> pictures.show(ConversationViewing.entries(rows, pictureLabel, videoLabel, stickers = drawsStickers), key) },
            loadVideo = store::poster,
            onOpenMedia = { ref -> media.open(ref.key, ref.item, inApp = true) { store.file(ref) } },
            mediaOpening = { ref -> media.state(ref.key) },
            asks = asks,
            onToggleTurn = { turn ->
                folds.toggle(turn, rows)
                actions.onToggleTurn(turn)
            },
            onToggleMessage = { key ->
                folds.toggleMessage(key, rows)
                actions.onToggleMessage(key)
            },
            uploads = actions.uploads,
            onRemovePicture = actions.onRemovePicture,
            onOpenTool = actions.onOpenTool,
            kept = store.kept,
            videos = videos,
            genUi = actions.genUi,
            artifactCovers = actions.artifactCovers,
            artifactThumbnails = actions.artifactThumbnails,
            onOpenPipelineRun = actions.onOpenPipelineRun,
            onReportUndisplayable = actions.onReportUndisplayable,
            onOpenForwarded = actions.onOpenForwarded,
            onOpenReply = actions.onOpenReply,
            swipeReply = actions.swipeReply,
            messageExtras = actions.messageExtras,
            cardMenu = actions.cardMenu,
            tileMenu = { row -> actions.cardMenu(row.messageId) },
            wallpaper = bubbles,
            reactions = actions.reactions,
            personFace = { person -> com.slopus.happy.ui.messaging.PersonFace(team.firstOrNull { it.id == person.id }, person.id, 28.dp) },
            exports = MediaExports(
                exporter,
                stage = { key -> ConversationViewerSource(ConversationViewing.entries(rows, pictureLabel, videoLabel, stickers = drawsStickers), store).shareable(key, mediaDirectory) },
                stageFile = { ref -> store.stage(ref, mediaDirectory.parentFile!!) },
            ),
        )
    }
    val atNewest by remember { derivedStateOf { listState.firstVisibleItemIndex == 0 } }
    val visible by rememberUpdatedState(actions.onVisible)
    com.slopus.happy.ui.components.StartedEffect(atNewest, state.created) {
        if (state.created) visible(atNewest)
        try { kotlinx.coroutines.awaitCancellation() } finally { visible(false) }
    }

    // The dock floats over the transcript, which scrolls on under its glass; the list keeps the
    // dock's height free at its newest end, so the last message is never left under it. The bar
    // is glass too, over the same recording: older messages scroll on under it, softened.
    val ground = if (bubbles) com.slopus.happy.ui.messaging.ChannelWallpaperSpec.ground(colors) else colors.surface
    val wallpaper = if (bubbles) com.slopus.happy.ui.messaging.rememberChannelWallpaper(colors) else null
    val glass = rememberGlassSource(ground)
    val blurs = rememberGlassBlur()
    var dock by remember { mutableIntStateOf(0) }
    // The keyboard draws the dock and the transcript higher while it animates (a translation each
    // frame, nothing laid out), and is in the layout only at one end, read where things are laid
    // out and placed: it settling composes nothing.
    val keyboard = rememberKeyboardLift()
    // Emoji and stickers in the keyboard's place, where the server has stickers and the member one to send.
    val panel = rememberComposerPanel(keyboard)
    // The composer's pictures, held here so the New Tab's row can send them with the words.
    val composerPictures = com.slopus.happy.ui.attachments.rememberComposerImages(enabled = true)
    LaunchedEffect(shared) {
        val taken = shared?.files?.take(composerPictures?.state?.remaining?.coerceAtLeast(0) ?: 0) ?: return@LaunchedEffect
        composerPictures?.state?.images?.addAll(taken)
        shared.onTaken(shared.files.size - taken.size)
    }
    // The New Tab's cards and row, while the page is still new work; they go as its block does.
    val tab = newTab?.takeIf { state.newWork != null }
    val tabScope = rememberCoroutineScope()
    // The room under the bar, for whether the In: / To: row fits over the composer with the keyboard up.
    var screenHeight by remember { mutableIntStateOf(0) }
    var headerBottom by remember { mutableIntStateOf(0) }
    val headerFoot = remember { { headerBottom } }
    val sendTab: () -> Unit = {
        val shown = tab
        if (shown != null && !shown.sending) tabScope.launch {
            val pictures = composerPictures?.images.orEmpty().toList()
            if (shown.onSend(text, pictures)) {
                composerPictures?.state?.images?.removeAll(pictures.toSet())
                text = ""
                actions.onDraftChange("")
            }
        }
    }
    // The transcript slides under the bar as it rides: the bar blurs what the whole way passes under it once.
    glass.travel = keyboard.travel
    // A message sent at the newest end flies from the composer to its row.
    val flight = remember { SendFlight() }
    val dockHeight = with(LocalDensity.current) { dock.toDp() }
    // Return in new work's name: on to the composer.
    var nameReturns by remember { mutableIntStateOf(0) }
    // The composer open (focused, or holding words or pictures): the New Tab's Go to cards step back.
    var composerOpen by remember { mutableStateOf(false) }
    // An automaton's chat hides most of what its agent writes: a page that shows nothing isn't an empty chat yet.
    val seeking = automaton != null && state.loaded && state.rows.isEmpty() && state.hasMore && !state.olderFailed
    LaunchedEffect(seeking, state.loadingOlder) { if (seeking && !state.loadingOlder) actions.onLoadOlder(false) }
    val phase = when {
        deciding && onDecide != null -> TranscriptPhase.Failed
        deciding || !state.loaded || seeking -> TranscriptPhase.Loading
        state.error != null && state.rows.isEmpty() -> TranscriptPhase.Failed
        state.rows.isEmpty() -> TranscriptPhase.Empty
        else -> TranscriptPhase.Rows
    }
    // The composer's words full screen (iOS ComposerEditorViewController): the caret it opened on,
    // packed start and end, or -1 while it is down; kept across a rotation.
    var editing by rememberSaveable { mutableLongStateOf(-1L) }
    val editorAt = if (editing < 0) null else TextRange((editing ushr 32).toInt(), (editing and 0xffffffffL).toInt())
    var returned by remember { mutableStateOf<ComposerReturn?>(null) }
    val onComposerText: (String) -> Unit = {
        text = it
        actions.onDraftChange(it)
    }
    // A held message lifts over the chat, blurred and veiled behind it above the composer (iOS 8c2a92172).
    val lift = remember { MessageLift() }
    val blur = with(LocalDensity.current) { MessageLiftSpec.blur.toPx() }
    // An automaton's canvas grows in over the chat, which recedes under it, and the composer goes with the chat.
    val canvasShown = automaton?.canvasShown == true
    val reveal = com.slopus.happy.ui.automata.rememberCanvasReveal(canvasShown)
    val chatShown by remember { derivedStateOf { reveal.value < 1f } }
    // A reply or a forward put there asks for the keyboard once: not again as the composer comes back from the canvas.
    val attached = forwarding ?: replying
    LaunchedEffect(attached?.asks) { if ((attached?.asks ?: 0) > 0) nameReturns++ }
    LaunchedEffect(canvasShown) {
        if (canvasShown) {
            nameReturns = 0
            // The emoji and stickers go with the composer.
            panel.close()
        }
    }
    val canvasDrawn by remember { derivedStateOf { reveal.value > 0f } }
    // The canvas has a recording of its own: a source holds one content, and in the chat's the canvas would stay drawn after it goes.
    val canvasGlass = if (automaton != null) rememberGlassSource(colors.surface) else null
    Box(modifier.fillMaxSize()) {
        CompositionLocalProvider(
            LocalMessageLift provides lift,
            LocalAgentFace provides face.takeIf { bubbles },
            com.slopus.happy.ui.automata.LocalAutomatonSign provides automaton?.sign,
        ) {
            GlassBarLayout(
                // Under the editor, TalkBack has the editor alone.
                modifier = Modifier.testTag(ConversationScreenTags.SCREEN).fillMaxSize().background(ground)
                    .then(if (editorAt != null) Modifier.clearAndSetSemantics {} else Modifier),
                // A canvas is on the plain page, wallpaper or not.
                ground = if (canvasShown) colors.surface else ground,
                source = canvasGlass?.takeIf { canvasDrawn } ?: glass,
                backdrop = wallpaper?.takeIf { !canvasShown }?.let { { drawRect(it) } },
                // Only the transcript runs under the bar; the other states are held below the bar's foot.
                feathered = phase == TranscriptPhase.Rows || canvasShown,
                // The New Tab's cards scroll on under a clear header, to the top of the screen ([NewTabRoom]).
                clear = tab != null && phase != TranscriptPhase.Rows,
                bar = {
                    // One status line, under the title and nowhere else: the
                    // link while it isn't live, otherwise what the agent
                    // is doing. Its room is always kept, so neither the title nor
                    // the transcript moves when the link or the work changes.
                    // Others typing say so, the agent among them while it works (happy-cluster's §6); alone, it says what it does.
                    val typingNow = typingWords(if (typing.isNotEmpty() && state.working) typing + state.title.orEmpty().ifBlank { stringResource(R.string.conversation_untitled) } else typing)
                    val working = typingNow ?: state.thinkingSince?.let { com.slopus.happy.ui.automata.thinkingLabel(it) } ?: activityLabel(state.activity)
                    val syncing = state.syncing || (state.created && (!state.loaded || state.error != null))
                    // The link on its way, or the chat still catching up: said with the spinner, as home's title says it.
                    val linkWords = linkStatusWords(if (link == LinkState.Online && syncing) LinkState.Syncing else link)
                    val dot = when {
                        linkWords != null -> null
                        state.activity == null -> colors.status.connected
                        state.activity == Activity.AwaitingAnswer -> SessionStatusColors.attention
                        else -> SessionStatusColors.thinking
                    }
                    // While work runs (not on a question) the title and the status shimmer, as desktop's busy
                    // tab and working line do; both keep their colours, with the sheen wiping through.
                    val running = activityShimmers(state.activity)
                    // The header's foot in the window, Back, the Shared | Private pill and what is pinned under them
                    // included, measured as it is laid out: the New Tab never draws above it.
                    Column(Modifier.onGloballyPositioned { headerBottom = it.boundsInRoot().bottom.roundToInt() }) {
                    ConversationBar(
                        // An existing chat is never "New chat", not even before it's read: blank until then.
                        title = automaton?.automaton?.name?.takeIf { it.isNotBlank() } ?: state.title?.takeIf { it.isNotBlank() } ?: when {
                            // A draft's placeholder, never its title: italic and secondary ([placeholder]).
                            draft -> stringResource(R.string.agent_search_new_task)
                            !state.created -> stringResource(R.string.session_new_chat)
                            state.loaded -> stringResource(R.string.conversation_untitled)
                            else -> ""
                        },
                        placeholder = draft && state.title.isNullOrBlank(),
                        status = BarStatus(
                            linkWords ?: working ?: stringResource(if (draft) R.string.pins_draft else R.string.status_online),
                            dot.takeUnless { draft && linkWords == null && working == null },
                            linkWords == null && state.activity != null,
                            shimmer = linkWords == null && running,
                            spins = linkWords != null,
                        ),
                        onBack = actions.onBack,
                        // The title opens the agent's page, as iOS's header capsule and Telegram's do.
                        // An automaton's page is its canvas: nothing of the agent behind it opens from here.
                        onDetails = actions.onDetails.takeIf { automaton == null && !deciding },
                        // New work, a draft made at once included, is Back alone until its first send.
                        shown = state.created && state.newWork == null,
                        running = running,
                        locked = privateTask || automaton?.automaton?.restricted == true || state.newWork?.choice?.privacy?.private == true,
                        // The New Tab's header is clear, its cards scrolling under Back.
                        floating = tab != null && phase != TranscriptPhase.Rows,
                        modifier = Modifier.liftBackdrop(lift, blur),
                    ) {
                        if (state.created && !deciding) viewers()
                        if (automaton != null) com.slopus.happy.ui.automata.AutomatonToggle(automaton)
                        // New work's Shared | Private, where its server makes private tasks.
                        state.newWork?.takeIf { it.privateTasks && it.choice.kind == com.slopus.happy.conversation.WorkKind.Task && tab?.sendsElsewhere != true }?.let { work ->
                            TaskModeSwitch(work.choice.private, enabled = !work.locked) { private -> actions.onChoiceChange(work.choice.copy(private = private)) }
                        }
                    }
                    if (!deciding && !canvasShown) Box(Modifier.liftBackdrop(lift, blur)) { pinned() }
                    }
                },
            ) { top ->
                Box(Modifier.fillMaxSize().onSizeChanged { screenHeight = it.height }) {
                    if (wallpaper != null) com.slopus.happy.ui.messaging.ChannelWallpaper(wallpaper, Modifier.matchParentSize())
                    val barFoot = top - GlassSpec.feather
                    // The loader fades into the transcript, and every state into the next.
                    // The chat blurs behind a held message; the composer stays sharp ([liftClear]).
                    if (chatShown) Crossfade(phase, Modifier.liftBackdrop(lift, blur).recedes(reveal), label = "transcript") { at ->
                        when (at) {
                            TranscriptPhase.Loading -> LoadingIndicator(
                                Modifier.padding(top = barFoot).keyboardPadding(keyboard, dockHeight).testTag(ConversationScreenTags.LOADING),
                            )
                            TranscriptPhase.Failed -> StatePage(
                                title = stringResource(R.string.conversation_load_failed),
                                body = state.error?.let { problemText(it) },
                                icon = Ionicon.CloudOfflineOutline,
                                action = stringResource(R.string.common_retry) to {
                                    onDecide?.invoke()
                                    if (onDecide == null || state.error != null) actions.onRetryLoad()
                                },
                                tag = ConversationScreenTags.ERROR,
                                modifier = Modifier.padding(top = barFoot).keyboardPadding(keyboard, dockHeight),
                            )
                            // New work is asked in the middle instead. Read live: fading out under the first message, it says nothing.
                            TranscriptPhase.Empty -> if (state.created && state.rows.isEmpty() && state.newWork == null) {
                                StatePage(
                                    title = null,
                                    body = stringResource(R.string.conversation_empty),
                                    art = StateArt.Ready,
                                    tag = ConversationScreenTags.EMPTY,
                                    modifier = Modifier.padding(top = barFoot).keyboardPadding(keyboard, dockHeight),
                                )
                            } else {
                                Box(Modifier.fillMaxSize())
                            }
                            TranscriptPhase.Rows -> ConversationTranscript(
                                shownRows, state.hasMore, state.loadingOlder, state.olderFailed, listState, bubble, rowActions, actions.onLoadOlder, top, dockHeight, glass, keyboard, flight, folds, place,
                                focus = state.focus,
                                newer = if (state.newerHidden) NewerEnd(state.loadingNewer, actions.onLoadNewer) else null,
                                onOwnShown = actions.onOwnShown.takeIf { receipts != null },
                                runs = shown.runs,
                            )
                        }
                    }
                    if (automaton != null && canvasGlass != null && canvasDrawn) com.slopus.happy.ui.automata.AutomatonCanvasPane(automaton, state.log, top, Modifier.revealed(reveal).glassSource(canvasGlass))
                    // New work: Task or Bot and a name under the kind's picture, centred between the bar and the
                    // composer, riding the keyboard with it; it fades once the work is made.
                    // As last chosen, for the fade after it is made.
                    val last = remember { arrayOfNulls<NewWork>(1) }
                    // Where the server has home cards, a task's new work shows them in the picture's and note's
                    // place; made, they go with it rather than the wand fading out in their place.
                    val cards = homeCards?.takeIf { it.cards.isNotEmpty() }
                    val cardsWork = state.newWork?.takeIf { !it.bots && !it.choice.privacy.private }
                    val cardsShowing = remember { booleanArrayOf(false) }
                    if (state.newWork != null) cardsShowing[0] = cards != null && cardsWork != null
                    // The New Tab's room holds either, from the top of the screen to the composer: its cards rest
                    // under the header's measured foot and scroll on under it ([NewTabRoom]).
                    // The In: / To: row's room is the room's own foot ([NewTabRoom]): under Thread its scroll runs on over it.
                    val tabRoom = Modifier.keyboardPadding(keyboard, (dockHeight - NewTabSpec.target).coerceAtLeast(0.dp))
                    if (cards != null && cardsWork != null) {
                        HomeCardsRoom(
                            cards,
                            bottomPadding = dockHeight,
                            modifier = (if (newTab != null) Modifier else Modifier.riding(keyboard, 0.5f)).padding(top = barFoot).keyboardPadding(keyboard),
                            collapsedModifier = Modifier.padding(bottom = dockHeight),
                            newTab = newTab?.let { tab -> { above -> NewTabRoom(tab, keyboard, Modifier.padding(bottom = (dockHeight - NewTabSpec.target).coerceAtLeast(0.dp)), aboveFillsBlock = false, headerBottom = headerFoot, composing = composerOpen, above = above) } },
                        )
                    } else if (!cardsShowing[0]) (state.newWork?.also { last[0] = it } ?: last[0])?.let { shown ->
                        if (newTab != null) {
                            NewTabRoom(newTab, keyboard, tabRoom, visible = state.newWork != null, headerBottom = headerFoot, composing = composerOpen) {
                                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                    com.slopus.happy.ui.chat.NewWorkArt(shown.choice.art)
                                    Spacer(Modifier.height(com.slopus.happy.ui.chat.NewWorkSpec.artToKind))
                                    NewWorkChoicePanel(shown, onChange = actions.onChoiceChange, onReturn = { nameReturns++ })
                                }
                            }
                        } else {
                            NewWorkRoom(state.newWork != null, Modifier.riding(keyboard, 0.5f).padding(top = barFoot).keyboardPadding(keyboard, dockHeight), art = shown.choice.art) {
                                NewWorkChoicePanel(shown, onChange = actions.onChoiceChange, onReturn = { nameReturns++ })
                            }
                        }
                    }
                    // What scrolls under the dock goes soft and pale over the dock's top 48, full width. The fade
                    // starts at the dock's top, as Telegram's lies inside its input zone (ChatActivityFadeView),
                    // so the newest message, which rests above the dock, is never under it.
                    if (chatShown && !deciding) Box(
                        Modifier
                            .align(Alignment.BottomCenter)
                            .aboveKeyboard(keyboard)
                            .fillMaxWidth()
                            .height(dockHeight)
                            .graphicsLayer { alpha = 1f - reveal.value }
                            .glassFade(glass, ground, blurs)
                            .testTag(ConversationScreenTags.FADE),
                    )
                    if (phase == TranscriptPhase.Rows && chatShown) Box(Modifier.matchParentSize().aboveKeyboard(keyboard)) {
                        ConversationJump(listState, state.activity, dockHeight, away = state.newerHidden, onJump = actions.onJumpToLatest)
                    }
                    if (chatShown && !deciding) Column(
                        Modifier
                            .align(Alignment.BottomCenter)
                            .graphicsLayer {
                                alpha = 1f - reveal.value
                                translationY = reveal.value * dock
                            }
                            .riding(keyboard)
                            .fillMaxWidth()
                            .keyboardPadding(keyboard)
                            .onSizeChanged { dock = it.height }
                            .liftClear(lift)
                            .windowInsetsPadding(WindowInsets.navigationBars),
                    ) {
                        RecomposeProbe.mark(ConversationScreenTags.PROBE_DOCK)
                        if (phase == TranscriptPhase.Rows && state.error != null && !state.syncing) {
                            Row(Modifier.fillMaxWidth().background(ground).padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                                Text(stringResource(R.string.conversation_load_failed), Modifier.weight(1f), style = MaterialTheme.typography.bodySmall, color = colors.textSecondary)
                                TextButton(onClick = actions.onRetryLoad, modifier = Modifier.testTag(ConversationScreenTags.ERROR)) {
                                    Text(stringResource(R.string.common_retry))
                                }
                            }
                        }
                        // A secret's form stays over the composer; any other question waits in the transcript.
                        state.question?.takeIf { it.secret != null }?.let { question ->
                            ConversationQuestionCard(
                                question = question,
                                onAnswer = { answers -> actions.onAnswer(question.id, answers) },
                                secrets = actions.secrets,
                                // Half the screen at most, so a short one keeps the bar and the composer in view.
                                maxHeight = minOf(ConversationQuestionSpec.maxHeight, androidx.compose.ui.platform.LocalConfiguration.current.screenHeightDp.dp / 2),
                            )
                        }
                        formTray()
                        // Its task's own say first: a task coming back takes words though its agent still reads archived.
                        val taskClosed = task?.writable == false
                        val canSend = state.canSend || (task?.writable == true && task.agentId == state.agent?.id && state.agent?.archived == true)
                        if (canSend && roleCanSend && !taskClosed) {
                            // Over the transcript, in the pill's width and 8 above it (the composer's own margin under it).
                            ComposerSuggestionDock(autocomplete, backdrop = glass)
                            // On the New Tab's Channel or DM what is sent goes there, as words: no sticker is. Nor does one go with a forward.
                            if (tab?.sendsElsewhere != true && forwarding == null) StickerOffersDock(text, backdrop = glass) { onComposerText("") }
                        }
                        if ((state.created && !canSend) || !roleCanSend || taskClosed) {
                            Text(
                                stringResource(
                                    when {
                                        task?.state == com.slopus.happy.agent.TaskAccess.State.Archiving -> R.string.conversation_task_archiving
                                        taskClosed -> R.string.conversation_task_archived
                                        state.created && state.agent?.archived == true -> R.string.conversation_archived
                                        state.created && !state.canSend -> R.string.conversation_read_only
                                        else -> R.string.conversation_role_read_only
                                    },
                                ),
                                style = MaterialTheme.typography.bodyMedium,
                                color = colors.textSecondary,
                                textAlign = TextAlign.Center,
                                modifier = Modifier.contentMaxWidth(LocalWindowLayout.current).padding(16.dp).testTag(ConversationScreenTags.READ_ONLY),
                            )
                        } else {
                            // The In: / To: row keeps its room and fades, frame by frame, over the last of the room the
                            // keyboard leaves it and the composer under the bar: it never reaches the bar.
                            if (tab != null) {
                                // The row's top in the window as laid out; the keyboard on its way draws it higher.
                                var rowTop by remember { mutableIntStateOf(Int.MAX_VALUE) }
                                val density = LocalDensity.current
                                val rowAlpha = remember(density) {
                                    {
                                        with(density) {
                                            val most = rowTop - headerBottom - com.slopus.happy.ui.chat.NewWorkSpec.margin.roundToPx()
                                            NewTabSpec.shown(most - keyboard.lift, most, NewTabSpec.fade.toPx())
                                        }
                                    }
                                }
                                val rowGone by remember(rowAlpha) { derivedStateOf { rowAlpha() < NewTabSpec.GONE_ALPHA } }
                                NewTabTargetRow(
                                    tab,
                                    onSend = sendTab,
                                    modifier = Modifier
                                        .onGloballyPositioned { rowTop = it.positionInRoot().y.roundToInt() }
                                        .graphicsLayer { alpha = rowAlpha() }
                                        // Under Thread it is empty room the cards scroll over: nothing to take a touch.
                                        .then(if (rowGone && tab.sendsElsewhere) Modifier.untouched() else Modifier),
                                )
                            }
                            if (attached != null) com.slopus.happy.ui.messaging.AttachedBar(attached.attached, attached.loadPicture, attached.onCancel, glass)
                            ConversationComposer(
                                state = state,
                                text = text,
                                onTextChange = onComposerText,
                                onSend = { words, attachments ->
                                    place?.cancel()
                                    // A forward goes with what is typed as its comment: no command, no answer, and here.
                                    if (forwarding != null) {
                                        flight.grounded = true
                                        return@ConversationComposer actions.onSubmit?.invoke(words, attachments, emptyList(), null) ?: actions.onSend(words, attachments)
                                    }
                                    // Channel or DM on the New Tab: the words go where its row says, not to new work.
                                    if (tab != null && tab.sendsElsewhere) {
                                        flight.grounded = true
                                        return@ConversationComposer tab.onSend(words, attachments).also { went -> if (went) actions.onDraftChange("") }
                                    }
                                    // "/name" and what follows runs that command; its words are never a message. A new chat's
                                    // first skill is its first message, drawn as one while the agent is made (Conversation.send).
                                    val invoked = if (attachments.isEmpty() && state.created) SlashCommands.invocation(words.trim(), state.commands) else null
                                    if (invoked != null) {
                                        flight.grounded = true
                                        if (invoked.command.isSkill && actions.onSubmit != null) {
                                            val name = invoked.command.name
                                            return@ConversationComposer actions.onSubmit(
                                                com.slopus.happy.conversation.Conversation.skillText(name, invoked.arguments), attachments, emptyList(),
                                                com.slopus.happy.conversation.Conversation.skillRequest(name),
                                            )
                                        }
                                        return@ConversationComposer actions.onCommand(invoked.command.name, invoked.arguments)
                                    }
                                    // A question waiting takes what is typed as its answer, as on desktop: each
                                    // prompt its ticks, else the words. Words no prompt needed still go as a message, as an answer to a message does.
                                    val waiting = state.question?.takeIf { it.secret == null && !state.answering && replying == null }
                                    val answered = waiting != null && attachments.isEmpty() && words.isNotBlank() && asks.typed(waiting, words.trim())
                                    flight.grounded = answered
                                    // The words went as the answer: the draft they were goes with them, as a send's does.
                                    if (answered) actions.onDraftChange("")
                                    answered || (actions.onSubmit?.invoke(words, attachments, emptyList(), null) ?: actions.onSend(words, attachments))
                                },
                                onSendPending = { words, attachments, pending ->
                                    place?.cancel()
                                    flight.grounded = false
                                    actions.onSubmit?.invoke(words, attachments, pending, null) ?: actions.onSendPending(words, attachments, pending)
                                },
                                onSent = { text = "" },
                                onStop = actions.onStop,
                                onModeChange = actions.onModeChange,
                                // The same centred column as the messages; the bar above stays full width.
                                modifier = Modifier.contentMaxWidth(LocalWindowLayout.current),
                                backdrop = glass,
                                opensAttach = opensAttach,
                                focusAsks = nameReturns,
                                // A forward goes with no words of its own.
                                extraContent = forwarding != null,
                                flight = flight,
                                cursor = autocomplete.cursor,
                                usage = usage,
                                onRefreshUsage = onRefreshUsage,
                                onExpand = { at -> if (editing < 0) editing = (at.start.toLong() shl 32) or at.end.toLong() },
                                returned = returned,
                                // Sideways with the keyboard up, one row once the full card would leave the transcript too little.
                                barFoot = barFoot,
                                workspace = workspace,
                                pictures = composerPictures,
                                choosesMode = automaton == null,
                                placeholder = automaton?.automaton?.name?.takeIf { it.isNotBlank() }?.let { stringResource(R.string.messaging_message_dm_placeholder, it) }
                                    ?: stringResource(R.string.session_input_placeholder),
                                onOpenChange = { composerOpen = it },
                                panel = panel.takeIf { stickers?.available == true && tab?.sendsElsewhere != true },
                            )
                        }
                    }
                    SendFlightOverlay(
                        flight, bubble, remember(bubble.ink) { ProsePalette.of(com.slopus.happy.ui.theme.onFillColors(bubble.ink)) },
                        paddingHorizontal = com.slopus.happy.ui.chat.PeerSpec.paddingHorizontal, paddingVertical = com.slopus.happy.ui.chat.PeerSpec.paddingVertical,
                        corner = com.slopus.happy.ui.chat.PeerSpec.radius,
                    )
                    if (stickers != null) ComposerPanelHost(panel, offered = stickers.available) {
                        StickerPanel(stickers, panel, onInsert = { panel.field?.insert(it) }, onErase = { panel.field?.erase() }, sends = forwarding == null)
                    }
                    PictureViewerHost(pictures, store, actions.cardMenu)
                    MediaPreview(media)
                }
            }
        }
        CompositionLocalProvider(LocalMessageLift provides null) { MessageLiftOverlay(lift) }
        ComposerEditor(
            opened = editorAt,
            text = text,
            onTextChange = onComposerText,
            onClose = { selection, focused ->
                returned = ComposerReturn(selection, focused, (returned?.serial ?: 0) + 1)
                editing = -1L
            },
        )
    }
}

@Composable
internal fun ConversationTranscript(
    rows: List<ConversationRow>,
    hasMore: Boolean,
    loadingOlder: Boolean,
    olderFailed: Boolean,
    listState: androidx.compose.foundation.lazy.LazyListState,
    bubble: com.slopus.happy.ui.chat.BubblePalette,
    actions: ConversationRowActions,
    onLoadOlder: (retry: Boolean) -> Unit,
    /** The glass bar's height over the list's oldest end, which scrolls on under it. */
    bar: Dp,
    /** The dock's height over the list's newest end, kept clear. */
    dock: Dp,
    glass: GlassSource,
    keyboard: KeyboardLift,
    flight: SendFlight,
    folds: FoldHold,
    place: TranscriptPlace?,
    modifier: Modifier = Modifier,
    ridesKeyboard: Boolean = true,
    /** A message to bring on screen and flash ([TranscriptFocus]). */
    focus: com.slopus.happy.conversation.MessageFocus? = null,
    /** The rows are a window around an older message: its newest end reads on. */
    newer: NewerEnd? = null,
    /** Told the reader's own messages the server holds as they come on screen ([com.slopus.happy.conversation.ownCommitted]); null asks nothing. */
    onOwnShown: ((List<String>) -> Unit)? = null,
    /** How each of the agent's rows stands among its bubbles ([AgentBubbles.runs]); empty where it has none. */
    runs: Map<String, AgentRun> = emptyMap(),
) {
    if (onOwnShown != null) {
        val shown by rememberUpdatedState(onOwnShown)
        // Each own committed message's ID by its row's key, made as the rows change and not as they scroll.
        val own = remember(rows) {
            rows.mapNotNull { row -> (row as? ConversationRow.User)?.takeIf { com.slopus.happy.conversation.ownCommitted(it) }?.let { it.key to it.messageId } }.toMap()
        }
        val current by rememberUpdatedState(own)
        LaunchedEffect(listState) {
            // Reads the index too, so a message committed while on screen is told.
            androidx.compose.runtime.snapshotFlow {
                val index = current
                listState.layoutInfo.visibleItemsInfo.mapNotNull { index[it.key] }
            }.collect { shown(it) }
        }
    }
    val nearOldest by remember {
        derivedStateOf {
            val info = listState.layoutInfo
            val last = info.visibleItemsInfo.lastOrNull()?.index ?: return@derivedStateOf true
            last >= info.totalItemsCount - 1 - info.visibleItemsInfo.size
        }
    }
    RecomposeProbe.mark(ConversationScreenTags.PROBE_TRANSCRIPT)
    val loadOlder by rememberUpdatedState(onLoadOlder)
    LaunchedEffect(nearOldest, hasMore, loadingOlder, olderFailed) {
        if (nearOldest && hasMore && !loadingOlder && !olderFailed) loadOlder(false)
    }
    val reveal = remember(listState) { ListReveal(listState) }
    flight.atNewest = { listState.firstVisibleItemIndex == 0 && listState.firstVisibleItemScrollOffset == 0 }
    val nearNewest by remember { derivedStateOf { listState.firstVisibleItemIndex <= 1 } }
    val loadNewer by rememberUpdatedState(newer?.onLoad)
    LaunchedEffect(nearNewest, newer != null, newer?.loading) {
        if (nearNewest && newer != null && !newer.loading) loadNewer?.invoke()
    }
    val focused = remember(listState) { TranscriptFocus() }
    val shown by rememberUpdatedState(rows)
    val lead = if (newer != null) 1 else 0
    LaunchedEffect(focus) { if (focus != null) focused.show(focus, shown, listState, lead) }
    CompositionLocalProvider(LocalRevealHost provides reveal, LocalSendFlight provides flight) {
        TranscriptList(rows, loadingOlder, olderFailed, listState, bubble, actions, onLoadOlder, bar, dock, glass, keyboard, reveal, flight, folds, place, modifier, ridesKeyboard, focused, newer, runs)
    }
}

/** A window's newest end ([com.slopus.happy.conversation.ConversationState.newerHidden]): a spinner while [loading], and what reads on. */
@androidx.compose.runtime.Immutable
internal class NewerEnd(val loading: Boolean, val onLoad: () -> Unit)

@Composable
private fun TranscriptList(
    rows: List<ConversationRow>,
    loadingOlder: Boolean,
    olderFailed: Boolean,
    listState: androidx.compose.foundation.lazy.LazyListState,
    bubble: com.slopus.happy.ui.chat.BubblePalette,
    actions: ConversationRowActions,
    onLoadOlder: (retry: Boolean) -> Unit,
    bar: Dp,
    dock: Dp,
    glass: GlassSource,
    keyboard: KeyboardLift,
    reveal: ListReveal,
    flight: SendFlight,
    folds: FoldHold,
    place: TranscriptPlace?,
    modifier: Modifier,
    ridesKeyboard: Boolean,
    focus: TranscriptFocus,
    newer: NewerEnd?,
    runs: Map<String, AgentRun>,
) {
    val density = LocalDensity.current
    val tint = HappyTheme.colors.textLink
    place?.apply(rows, listState)
    folds.apply(rows)
    // Rows arriving at the newest end come in as Telegram's do; with Reduce Motion they just appear.
    val motion = remember(listState) { TranscriptMotion(listState) }
    motion.update(rows, still = rememberReduceMotion())
    val generation = motion.generation
    val swipe = rememberReplySwipe(listState, actions.swipeReply)
    LaunchedEffect(motion, generation) { if (generation > 0) motion.run() }
    com.slopus.happy.ui.chat.NewestFirstChatList(
        state = listState,
        contentPadding = if (ridesKeyboard) remember(bar, dock, keyboard, density) { KeyboardPadding(bar, dock + 8.dp, keyboard, density) } else PaddingValues(top = bar, bottom = dock + 8.dp),
        modifier = modifier.fillMaxSize().then(if (ridesKeyboard) Modifier.aboveKeyboard(keyboard) else Modifier).glassSource(glass).drawnLower { reveal.lag() + motion.lift() }.testTag(ConversationScreenTags.LIST).replySwipe(swipe),
    ) {
        if (newer != null) item(key = NEWER_KEY, contentType = NEWER_KEY) {
            Box(Modifier.fillMaxWidth().height(32.dp).testTag(ConversationScreenTags.NEWER), contentAlignment = Alignment.Center) {
                if (newer.loading) CircularProgressIndicator(Modifier.size(16.dp), color = HappyTheme.colors.textSecondary, strokeWidth = 2.dp)
            }
        }
        items(rows, key = ConversationRow::key, contentType = { it::class }) { row ->
            val moves = when {
                // Its words are on their way from the composer: it shows once they land.
                flight.claim(row) -> {
                    motion.flies(row.key)
                    Modifier.graphicsLayer { alpha = if (flight.hides(row.key)) 0f else 1f }
                }
                motion.entering(row.key) -> motion.enter(row.key)
                else -> Modifier
            }
            // The same modifier while nothing it draws changes: another row's change leaves this one uncomposed.
            val flash = remember(focus, row.messageId, tint) { Modifier.focusFlash(focus, row.messageId, tint) }
            ConversationRowView(row, bubble, actions, moves.then(flash).swipedToReply(swipe, row, actions.wallpaper), run = runs[row.key])
        }
        item(key = OLDER_KEY, contentType = OLDER_KEY) {
            Box(Modifier.fillMaxWidth().heightIn(min = 32.dp).testTag(ConversationScreenTags.OLDER), contentAlignment = Alignment.Center) {
                when {
                    loadingOlder -> CircularProgressIndicator(Modifier.size(16.dp), color = HappyTheme.colors.textSecondary, strokeWidth = 2.dp)
                    olderFailed -> Row(
                        Modifier.testTag(ConversationScreenTags.OLDER_FAILED),
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(stringResource(R.string.conversation_older_failed), style = MaterialTheme.typography.bodySmall, color = HappyTheme.colors.textSecondary)
                        TextButton(onClick = { onLoadOlder(true) }, modifier = Modifier.testTag(ConversationScreenTags.OLDER_RETRY)) {
                            Text(stringResource(R.string.common_retry))
                        }
                    }
                }
            }
        }
    }
}

/**
 * A turn opens or folds under the finger (iOS `foldMoved`): its fold control
 * stays where it was on screen, so the rows it brings or takes move the
 * others and not it, and the list stops following the newest row. A
 * person's long message opens down from its top, as desktop's does: the
 * row over it stays, or, that row off the screen, the message's foot.
 */
internal class FoldHold(private val list: androidx.compose.foundation.lazy.LazyListState) {
    private var held: Held? = null

    /** [key]'s row is put back [offset] from the list's end once [turned] says the rows have changed. */
    private class Held(val key: Any, val offset: Int, val turned: (List<ConversationRow>) -> Boolean)

    /** [turn]'s control is tapped while the list shows [rows]. */
    fun toggle(turn: String, rows: List<ConversationRow>) {
        val key = ConversationRow.traceKey(turn)
        val trace = list.layoutInfo.visibleItemsInfo.firstOrNull { it.key == key }
        val open = (rows.firstOrNull { it.key == key } as? ConversationRow.Trace)?.open
        held = if (trace != null && open != null) Held(key, trace.offset) { (it.firstOrNull { row -> row.key == key } as? ConversationRow.Trace)?.open != open } else null
    }

    /** The person's message [key] is tapped open or shut while the list shows [rows]. */
    fun toggleMessage(key: String, rows: List<ConversationRow>) {
        val info = list.layoutInfo
        val message = info.visibleItemsInfo.firstOrNull { it.key == key }
        val opened = (rows.firstOrNull { it.key == key } as? ConversationRow.User)?.opened
        // The row over it, where it is or, past the screen's edge (a folded message is seventy lines), where it would be.
        val index = rows.indexOfFirst { it.key == key } + 1
        val overKey = rows.getOrNull(index)?.key ?: OLDER_KEY.takeIf { index == rows.size }
        held = if (message != null && opened != null && overKey != null) {
            Held(overKey, message.offset + message.size + info.mainAxisItemSpacing) { (it.firstOrNull { row -> row.key == key } as? ConversationRow.User)?.opened != opened }
        } else {
            null
        }
    }

    /** The rows composed now: once the row has turned, the held one is put back where it was, before they are laid out. */
    fun apply(rows: List<ConversationRow>) {
        val held = held ?: return
        if (!held.turned(rows)) return
        this.held = null
        // Past the rows is the list's own "older" item.
        val index = rows.indexOfFirst { it.key == held.key }.takeIf { it >= 0 } ?: rows.size.takeIf { held.key == OLDER_KEY } ?: return
        list.requestScrollToItem(index, -held.offset)
    }
}

/**
 * Where the reader left [agentId]'s conversation ([ScrollPlace]): opened
 * again while the app runs, its first rows shown open on that row, scrolled
 * as far into it, or on the newest row as before if it isn't among them. A
 * send before they show lets the place go; the jump and a drag come only
 * with them. Left with the jump hidden, at or near the newest message, it
 * keeps nothing, so it opens there and follows what arrives.
 */
class TranscriptPlace(private val places: MutableMap<String, ScrollPlace>, private val agentId: String) {
    /** Where the list is to open, until its first rows are composed. */
    private var opensAt = places[agentId]

    /** The rows composed now: the first of them are put on the place before they are laid out. */
    fun apply(rows: List<ConversationRow>, list: androidx.compose.foundation.lazy.LazyListState) {
        val place = opensAt?.takeIf { rows.isNotEmpty() } ?: return
        opensAt = null
        val index = rows.indexOfFirst { it.key == place.key }
        if (index >= 0) list.requestScrollToItem(index, place.offset)
    }

    /** The person sent before the rows showed: it opens on the newest row. */
    fun cancel() {
        opensAt = null
    }

    /** The screen goes: where [list] is, more than [threshold] from the newest row, or the place it never opened on. */
    fun leave(list: androidx.compose.foundation.lazy.LazyListState, threshold: Float) {
        val shown = (list.layoutInfo.visibleItemsInfo.firstOrNull { it.index == list.firstVisibleItemIndex }?.key as? String)?.takeIf { it != OLDER_KEY }
        val place = opensAt ?: shown?.takeIf { distanceFromNewest(list) > threshold }?.let { ScrollPlace(it, list.firstVisibleItemScrollOffset) }
        if (place == null) places.remove(agentId) else places[agentId] = place
    }
}

/** The list's item past its oldest row: the spinner or retry for older history. */
private const val OLDER_KEY = "older"

/** The list's item past a window's newest row ([NewerEnd]). */
private const val NEWER_KEY = "newer"

/** What the page under the bar shows. */
private enum class TranscriptPhase { Loading, Failed, Empty, Rows }

/**
 * Whether the agent's work is running, so the bar's title and status
 * shimmer: desktop's working line shimmers its phase while the loader
 * spins, and not on a question waiting on the person.
 */
internal fun activityShimmers(activity: Activity?): Boolean = activity != null && activity != Activity.AwaitingAnswer

/** What the agent is doing, as the bar's status line says it. */
@Composable
internal fun activityLabel(activity: Activity?): String? = activity?.let {
    stringResource(
        when (it) {
            Activity.AwaitingAnswer -> R.string.conversation_activity_awaiting_answer
            Activity.WaitingForModel -> R.string.conversation_activity_waiting_for_model
            Activity.Thinking -> R.string.conversation_activity_thinking
            Activity.PreparingTools -> R.string.conversation_activity_preparing_tools
            Activity.RunningTools -> R.string.conversation_activity_running_tools
            Activity.Working -> R.string.conversation_activity_working
            Activity.Delegating -> R.string.conversation_activity_delegating
        },
    )
}

/** The send/stop button the composer shows; kept beside the screen for its tests. */
internal fun primaryActionOf(hasContent: Boolean, state: ConversationState): PrimaryAction =
    resolvePrimaryAction(hasContent = hasContent, showAbort = state.working, canAbort = state.created, blocked = false, disabled = false)

/**
 * [rows] with every person's message standing as it does in a DM ([ConversationRow.Person],
 * [com.slopus.happy.ui.chat.PeerSpec]): the reader's own at the end, another member's
 * ([ConversationRow.User.author] not [self]) at the start with their name and face.
 * Consecutive messages of one author are a run; an answer or anything else between ends it.
 * [channelNames] are the channels the reader is in, by ID; [references] what else a forward can be from.
 */
internal fun peopleRows(rows: List<ConversationRow>, self: String?, people: List<com.slopus.happy.agent.TeamUser>, someone: String, channelNames: Map<String, String> = emptyMap(), references: com.slopus.happy.references.References? = null): List<ConversationRow> {
    if (rows.none { it is ConversationRow.User }) return rows
    val names = people.associate { it.id to it.name }
    /** Whose message a row is: null for none, "" for the reader's own. */
    fun author(row: ConversationRow?): String? = (row as? ConversationRow.User)?.let { user ->
        if (self == null || user.author == null || user.author == self) "" else user.author
    }
    // A message's reactions stand under it without parting its run.
    fun near(index: Int, step: Int): ConversationRow? {
        var at = index + step
        while (rows.getOrNull(at) is ConversationRow.ReactionBar) at += step
        return rows.getOrNull(at)
    }
    return rows.mapIndexed { index, row ->
        val user = row as? ConversationRow.User ?: return@mapIndexed row
        val who = author(user)!!
        // The newest row is the first.
        val starts = author(near(index, 1)) != who
        val ends = author(near(index, -1)) != who
        val person = if (who.isEmpty()) ConversationRow.Person(self.orEmpty(), "", own = true, startsGroup = starts, endsGroup = ends)
        else ConversationRow.Person(who, names[who]?.takeIf(String::isNotBlank) ?: someone, own = false, startsGroup = starts, endsGroup = ends)
        // What they forwarded names its author as the team does, and its channel where the reader is in it.
        val forwarded = user.forwardedFrom?.let { from -> com.slopus.happy.ui.messaging.forwardedLine(from, { id -> names[id]?.takeIf(String::isNotBlank) ?: someone }, references, channelNames::get) }
        // What they answer names its author as this chat does.
        val reply = user.replyFrom?.let { from -> user.reply?.named(from) { id -> names[id]?.takeIf(String::isNotBlank) ?: someone } } ?: user.reply
        if (user.person == person && user.forwarded == forwarded && user.reply == reply) user else user.copy(person = person, forwarded = forwarded, reply = reply)
    }
}
