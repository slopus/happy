package com.slopus.happy.ui.conversation

import com.slopus.happy.analytics.Analytics
import com.slopus.happy.analytics.AnalyticsEvent
import com.slopus.happy.analytics.FailureAction
import com.slopus.happy.analytics.FailureKind
import com.slopus.happy.model.settings.ModeOptions
import com.slopus.happy.ui.genui.GenUiInline
import com.slopus.happy.ui.artifacts.artifactCardDetail
import com.slopus.happy.ui.artifacts.ArtifactSlot
import com.slopus.happy.ui.artifacts.ArtifactThumbnails
import com.slopus.happy.ui.artifacts.artifactTile
import com.slopus.happy.ui.cards.CardListSpec
import com.slopus.happy.feed.FeedCovers
import com.slopus.happy.conversation.InlinePicture
import com.slopus.happy.conversation.pictureSize
import androidx.compose.foundation.background
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.layout.layout
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.movableContentOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.agent.Permission
import com.slopus.happy.agent.ServerPermissions
import com.slopus.happy.pipelines.PipelineRunNotice
import com.slopus.happy.chat.ChatMessage
import com.slopus.happy.chat.ChatRow
import com.slopus.happy.chat.MessageDelivery
import com.slopus.happy.chat.UserDisplay
import com.slopus.happy.artifacts.formatDuration
import com.slopus.happy.conversation.Block
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import com.slopus.happy.artifacts.ArtifactCover
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.foundation.layout.aspectRatio
import com.slopus.happy.conversation.UploadPhase
import com.slopus.happy.conversation.UploadBoard
import com.slopus.happy.conversation.KeptMedia
import com.slopus.happy.media.MediaSizeText
import com.slopus.happy.media.NotKept
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.ConversationViewing
import com.slopus.happy.conversation.Delivery
import com.slopus.happy.conversation.FailureReason
import com.slopus.happy.conversation.LiveText
import com.slopus.happy.ui.chat.rememberTextReveal
import com.slopus.happy.ui.components.RecomposeProbe
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.withFrameNanos
import com.slopus.happy.conversation.MediaFlow
import com.slopus.happy.conversation.MediaRef
import com.slopus.happy.conversation.NoticeKind
import com.slopus.happy.conversation.ServiceSaid
import com.slopus.happy.conversation.ConfigurationChange
import com.slopus.happy.conversation.HappyAgentPermission
import com.slopus.happy.conversation.ToolUse
import com.slopus.happy.ui.chat.BubblePalette
import com.slopus.happy.ui.chat.LocalLinkGround
import com.slopus.happy.ui.chat.MessageCallbacks
import com.slopus.happy.ui.chat.MessageStatus
import com.slopus.happy.ui.chat.PeerBubble
import com.slopus.happy.ui.chat.PeerMediaBubble
import com.slopus.happy.ui.chat.PeerSpec
import com.slopus.happy.ui.chat.peerWidth
import com.slopus.happy.ui.chat.PeerTime
import com.slopus.happy.ui.chat.PersonColors
import com.slopus.happy.ui.chat.deliveryScale
import com.slopus.happy.ui.chat.peerTime
import com.slopus.happy.ui.chat.rememberMessageTime
import com.slopus.happy.ui.chat.UserMessage
import com.slopus.happy.ui.chat.peerBubblePalette
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.RoundButton
import com.slopus.happy.ui.components.RoundButtonSize
import com.slopus.happy.ui.components.onSeen
import com.slopus.happy.ui.components.rememberThumbHash
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.stickers.AgentSticker
import com.slopus.happy.ui.stickers.LocalStickerArt
import com.slopus.happy.ui.stickers.StickerBubble
import com.slopus.happy.ui.stickers.StickerPlay
import com.slopus.happy.ui.stickers.sticker
import com.slopus.happy.ui.stickers.OriginalSticker
import com.slopus.happy.ui.stickers.viewPackAction
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

object ConversationRowTags {
    const val MEDIA_FILE_ACTIONS = "conversationRow.mediaFileActions"
    /** Every row's outermost box, as tall as it is drawn. */
    const val ROW = "conversation.row"
    const val REASONING = "conversation.reasoning"
    const val PICTURE = "conversation.picture"
    const val MEDIA = "conversation.media"
    const val MEDIA_FILE = "conversation.media.file"
    const val ARTIFACT = "conversation.artifact"
    /** The card of an artifact a person's message names, closing its bubble. */
    const val ARTIFACT_LINK = "conversation.artifactLink"
    const val ARTIFACT_SLOT = "conversation.artifact.slot"
    const val COLLABORATOR = "conversation.collaborator"
    const val FAILURE = "conversation.failure"
    const val FAILURE_RETRY = "conversation.failure.retry"
    const val FAILURE_ADD_CREDIT = "conversation.failure.addCredit"
    const val FAILURE_DETAILS = "conversation.failure.details"
    const val FAILURE_COPY = "conversation.failure.copy"
    const val NOTICE = "conversation.notice"
    /** A service message between people ([ServiceRow]). */
    const val SERVICE = "conversation.service"
    const val CHANGE = "conversation.change"
    const val UNDISPLAYABLE = "conversation.undisplayable"
    const val UNDISPLAYABLE_REPORT = "conversation.undisplayable.report"
    /** A long message's Show full / Show less ([UserFold]). */
    const val USER_FOLD = "conversation.user.fold"
}

/** The rows' own measures; text and user bubbles are the legacy chat's (MessageSpec), a turn's own rows [TurnRowSpec]. */
object ConversationRowSpec {
    val marginHorizontal = 16.dp
    val marginVertical = 6.dp
    val cardRadius = 12.dp
    val cardPadding = 12.dp
    /** An artifact card's own picture, centred in its 16:9 top where it has no cover. */
    val artifactPicture = 64.dp
    /** An artifact card's kind glyph, centred in its 16:9 top. */
    val artifactGlyph = 32.dp
    /** Under a bubble's own 4: its photos 8 under it, as iOS. */
    val photosGap = 4.dp
    val label = happyTextStyle(fontSize = 13, lineHeight = 18, weight = FontWeight.SemiBold)
    val body = happyTextStyle(fontSize = 14, lineHeight = 20)
    val notice = happyTextStyle(fontSize = 13, lineHeight = 18)
    /** A service message: the notice's words in italics, 8 over it as over a run, 16 in. */
    val service = notice.copy(fontStyle = FontStyle.Italic)
    val serviceTop = 8.dp
    val changeIcon = 14.dp
    val changeGap = 6.dp
    val changeVertical = 3.dp
    val icon = 16.dp
}

/** What a failure card offers where the team's Happy credits ran out ([FailureReason.CreditsSpent]). */
class SpentCredits(
    val access: Access,
    /** When the server last added credit from this phone, by its own clock: a turn that failed before then only needs Retry. */
    val addedAt: Long = 0,
    /** The team's monthly spending cap has nothing left ([rememberCapReached]): the server fails a turn alike for it, and credit wouldn't help. */
    val capped: Boolean = false,
    /** Opens Add credit ([com.slopus.happy.ui.gates.TopUpRoute]). */
    val onAdd: () -> Unit,
) {
    /** Whether the reader may pay for the team; [Unknown] until the server has said, and nobody is told they can't. */
    enum class Access {
        Allowed, Denied, Unknown;

        companion object {
            fun of(permissions: ServerPermissions): Access = when {
                permissions.allows(Permission.PAYMENTS_MANAGE) -> Allowed
                permissions == ServerPermissions.Unknown -> Unknown
                else -> Denied
            }
        }
    }
}

/** What the rows ask of the screen. */
class ConversationRowActions(
    val legacy: MessageCallbacks,
    val onRetryFailure: (String) -> Unit,
    /** What a card whose Happy credits ran out offers; null where nothing does but Retry. */
    val credits: SpentCredits? = null,
    /** A failure card is on the screen, the conversation in front (`chat_failure_shown`). */
    val onFailureShown: (ConversationRow.Failure) -> Unit = {},
    /** A presented item's bytes. */
    val loadMedia: suspend (MediaRef) -> ByteArray,
    /** Opens an artifact; null where this build has no viewer, and its card says where it opens. */
    val onOpenArtifact: ((ConversationRow.Artifact) -> Unit)? = null,
    val onOpenSpace: ((com.slopus.happy.spaces.SpaceResult) -> Unit)? = null,
    /** Opens the viewer on a picture or recording, by its key ([ConversationViewing]), paging through the conversation's. */
    val onOpenPicture: (key: String) -> Unit = {},
    /** A presented recording's first frame, size and length; null where none can be read. */
    val loadVideo: suspend (MediaRef) -> VideoPoster? = { null },
    /** Opens a presented file in whatever on the phone reads it. */
    val onOpenMedia: ((MediaRef) -> Unit)? = null,
    /** What that is doing: reading, or why it could not open. */
    val mediaOpening: (MediaRef) -> MediaOpening? = { null },
    /** The waiting question's ticks and answer; null where nothing answers. */
    val asks: AskActions? = null,
    /** Opens a finished turn on its work, or folds it again, by its run. */
    val onToggleTurn: (String) -> Unit = {},
    /** Opens a person's long message whole, or cuts it back, by its row's key. */
    val onToggleMessage: (String) -> Unit = {},
    /** Each outgoing picture's way to the computer, for its ring; null where nothing sends. */
    val uploads: UploadBoard? = null,
    /** Takes picture `index` out of a message still on its way. */
    val onRemovePicture: (messageId: String, index: Int) -> Unit = { _, _ -> },
    /** Opens a tool call on its own screen, by its id; null where nothing opens it. */
    val onOpenTool: ((String) -> Unit)? = null,
    /** Presented media kept on this phone: each tile's download ring and size badge; null where nothing is kept. */
    val kept: KeptMedia? = null,
    /** A recording's tap: it plays once its first range is here, the tile spinning till then. */
    val videos: VideoOpening? = null,
    /** What a `gen_ui` tool result's block acts through; null where nothing does. */
    val genUi: GenUiInline? = null,
    /** Where an artifact card's cover or still is read; null where none is, and each card keeps its kind's tile. */
    val artifactCovers: FeedCovers? = null,
    /** An older computer's pictures, read whole for a card that has no still; null where none is. */
    val artifactThumbnails: ArtifactThumbnails? = null,
    /** Opens the run a pipeline's result tells of; null where nothing opens it, and its card is only read. */
    val onOpenPipelineRun: ((PipelineRunNotice) -> Unit)? = null,
    /** Reports a message that couldn't be shown as a bug; null where nothing reports, and its row has no button. */
    val onReportUndisplayable: ((ConversationRow.Undisplayable) -> Unit)? = null,
    val personFace: (@Composable (ConversationRow.Person) -> Unit)? = null,
    val personMenu: @Composable (ConversationRow.User) -> List<com.slopus.happy.ui.chat.CopyMenuAction> = { emptyList() },
    /** What an agent's message offers from a hold on what has no words to hold, a picture, a file or a card it showed: Forward and Share, by its ID. */
    val cardMenu: @Composable (messageId: String) -> List<com.slopus.happy.ui.chat.CopyMenuAction> = { emptyList() },
    /** What a person's message offers from a hold on one of its pictures too: Reply and Forward. */
    val tileMenu: @Composable (ConversationRow.User) -> List<com.slopus.happy.ui.chat.CopyMenuAction> = { emptyList() },
    /** Opens a person by user ID (an author's name or face, a joining or leaving's name); null where nothing opens one. */
    val onOpenPerson: ((String) -> Unit)? = null,
    /** What a held service message offers under Copy (an admin's Delete). */
    val serviceMenu: @Composable (ConversationRow.Service) -> List<com.slopus.happy.ui.chat.CopyMenuAction> = { emptyList() },
    val fileDetail: @Composable (MediaRef) -> String? = { null },
    /** The page has a wallpaper under its messages (a channel, a DM): bubbles between people stand on it with depth and no outline. */
    val wallpaper: Boolean = false,
    /** What a held picture or recording offers as a file; null where a hold offers nothing. */
    val exports: MediaExports? = null,
    /** What a held message offers besides Copy and Select ([com.slopus.happy.ui.chat.LiftExtras]), by its ID and whether it is the reader's own. */
    val messageExtras: @Composable (messageId: String, own: Boolean) -> com.slopus.happy.ui.chat.LiftExtras? = { _, _ -> null },
    /** What a message's reaction chips do; null where they are only shown. */
    val reactions: ReactionActions? = null,
    /** Brings the message a reply quotes on screen, by its ID; null where nothing does. */
    val onOpenReply: ((String) -> Unit)? = null,
    /** What a swipe of a message does, by its ID ([ReplySwipe]): what its menu's Reply does, or null where it has none. */
    val swipeReply: ((messageId: String) -> (() -> Unit)?)? = null,
    /** Opens a forwarded message's original in its own channel; null where nothing does. */
    val onOpenForwarded: ((ConversationRow.Forwarded) -> Unit)? = null,
    /** A messaging file by its digest, whole: the pictures of a Gen UI card an agent posted in a channel. */
    val loadDigest: (suspend (String) -> ByteArray)? = null,
)

/** A held tile's menu ([MediaExportMenu]): what does the actions, and how the file behind a viewer key is staged. */
class MediaExports(
    val exporter: MediaExporter,
    val stage: suspend (key: String) -> java.io.File?,
    /** A file card's whole file, which the viewer doesn't page through. */
    val stageFile: suspend (MediaRef) -> java.io.File? = { null },
)

/** Whether a tile's [TileExportMenu] is open. */
@androidx.compose.runtime.Stable
internal class TileMenu {
    var open by mutableStateOf(false)
}

/** What a held tile's message offers, over what its picture does as a file: a picture alone has no bubble to hold ([ConversationRowActions.tileMenu]). */
internal val LocalTileActions = androidx.compose.runtime.compositionLocalOf<List<com.slopus.happy.ui.chat.CopyMenuAction>> { emptyList() }

/** A held tile's menu, anchored in the tile's box; nothing where [exports] is null. */
@Composable
private fun TileExportMenu(menu: TileMenu, exports: MediaExports?, key: String, offered: List<com.slopus.happy.conversation.MediaExportAction>) {
    if (exports == null) return
    MediaExportMenu(menu.open, { menu.open = false }, offered, exports.exporter, key, LocalTileActions.current) { exports.stage(key) }
}

/** Plays the recording [ref] whose tile is [key]: in the viewer, once it can ([VideoOpening]). */
internal fun ConversationRowActions.play(key: String, ref: MediaRef) {
    val videos = videos ?: return onOpenPicture(key)
    videos.open(key, ref) { onOpenPicture(key) }
}

/** What opens [tool]'s screen: only a call with an id, where the screen opens calls at all. */
internal fun ConversationRowActions.opener(tool: ToolUse?): (() -> Unit)? {
    val id = tool?.id ?: return null
    val open = onOpenTool ?: return null
    return { open(id) }
}

/**
 * What a call showed under its line, [TurnRowSpec.resultGap] apart (iOS
 * `ToolResultLayout`); alone where no call presented it.
 */
@Composable
private fun ToolResult(tool: ToolUse?, actions: ConversationRowActions, modifier: Modifier, body: @Composable (Modifier) -> Unit) {
    if (tool == null) return body(modifier)
    Column(modifier) {
        ToolLine(tool, bottom = TurnRowSpec.resultGap - ConversationRowSpec.marginVertical, onOpen = actions.opener(tool))
        body(Modifier)
    }
}

/**
 * One conversation row. User bubbles and agent text are the legacy chat's
 * own components (MessageView); a tool call is its one line in plain words
 * and a turn's end and fold control are desktop's ([TurnRowSpec]); the rest
 * are drawn here. Spec: every row here
 * is 16 in from the sides and 6 above and below. Reasoning (only with
 * Show thinking on): a 13/18 semibold "Thinking" line in textSecondary over
 * the 14/20 text in textSecondary, always open, quoted 12 in. Pictures are laid out as iOS lays them
 * ([MediaFlow], [MediaFlowLayout]), each whole in a tile of its own shape
 * ([MediaTile]: radius 8, a divider hairline), 8 apart, planned from their
 * sizes before the bytes come. A person's photos go 8 under their bubble
 * against the right edge, in at most the bubble's width (36 clear at the
 * left, never past 560): one alone up to 360 high, several justified up
 * to 280 high; past four, the fourth reads "+N" (iOS shows four). An
 * agent's, and what a tool presented, from the left edge at the column's
 * measure: one alone up to 640 high, never past its own size; several
 * justified up to 480 high, or in the 1 or 2 columns the tool asked for;
 * recordings under them, each at its own box (at most 380 × 320, never
 * enlarged), a first frame under a play circle and its length. A tap opens
 * the viewer, which pages through every picture and recording of the
 * conversation. Media is read on demand; files are a surfaceHigh card
 * (radius 12, padding 12) naming the file and saying where it opens.
 * An artifact is its card alone ([ArtifactCard]), never anything under
 * it whatever `display` it asks for, and no call line over it: the call
 * is a step of the turn's work (Steve). Another agent's
 * message: "From another agent" (13/18 semibold, textSecondary) over its
 * Markdown. A failure: a surfaceHigh card with the reason in
 * textDestructive and Retry (13/18 semibold, link colour) while it can
 * help, "Retried" once acted on. A notice: 13/18 textSecondary, centred.
 * A service message between people ([ServiceRow]): the same in italics.
 * A message that couldn't be shown ([UndisplayableRow]): one 13/18 italic
 * line in textSecondary, then Report bug (13/18 semibold, link colour).
 */
@Composable
fun ConversationRowView(row: ConversationRow, bubble: BubblePalette, actions: ConversationRowActions, modifier: Modifier = Modifier, run: AgentRun? = null) {
    if (RecomposeProbe.counts != null) RecomposeProbe.mark(ConversationScreenTags.probeRow(row.key))
    val content = Modifier.contentMaxWidth(LocalWindowLayout.current)
    val stickers = LocalStickerArt.current
    // A message the server holds offers its own actions when held: never one still on its way.
    val extras = when (row) {
        is ConversationRow.User -> if (row.delivery is Delivery.Sending || row.delivery is Delivery.Failed) null else actions.messageExtras(row.messageId, row.person?.own ?: true)
        is ConversationRow.Text, is ConversationRow.Collaborator -> actions.messageExtras(row.key.substringBefore(':'), false)
        is ConversationRow.Media -> if (stickers != null && row.items.any { it.item.sticker != null }) actions.messageExtras(row.key.substringBefore(':'), false) else null
        else -> null
    }
    androidx.compose.runtime.CompositionLocalProvider(com.slopus.happy.ui.chat.LocalLiftExtras provides extras) { RowBody(row, bubble, actions, content, modifier, run) }
}

@Composable
private fun RowBody(row: ConversationRow, bubble: BubblePalette, actions: ConversationRowActions, content: Modifier, modifier: Modifier, run: AgentRun?) {
    Box(modifier.fillMaxWidth().testTag(ConversationRowTags.ROW)) {
        when {
            run == null -> RowContent(row, bubble, actions, content)
            row is ConversationRow.Text -> TextRow(row, actions, content, run)
            run.sticker && row is ConversationRow.Media -> StickerRun(row, bubble, actions, content, run)
            run.activity -> ActivityCardLane(run, content) { RowContent(row, bubble, actions, Modifier) }
            run.work -> WorkBubble(run, content, hugs = !(row is ConversationRow.Section && row.live)) { RowContent(row, bubble, actions, Modifier) }
            else -> CardBubble(run, content) { RowContent(row, bubble, actions, Modifier) }
        }
    }
}

/** An agent's stickers with Always use bubbles: bare, and whatever else their call showed in its work's bubble under them. */
@Composable
private fun StickerRun(row: ConversationRow.Media, bubble: BubblePalette, actions: ConversationRowActions, content: Modifier, run: AgentRun) {
    val stickers = LocalStickerArt.current ?: return
    val (sent, rest) = remember(row) { row.items.partition { it.item.sticker != null } }
    Column {
        StickerLane(if (rest.isEmpty()) run else run.copy(closes = false), content) {
            sent.forEach { ref -> key(ref.key) { AgentSticker(stickers, row.key, ref, actions.loadMedia, bare = true) } }
        }
        if (rest.isNotEmpty()) WorkBubble(run.copy(work = true, starts = true, ends = true, sticker = false), content) {
            RowContent(row.copy(items = rest), bubble, actions, Modifier)
        }
    }
}

/** What a row draws, in its bubble or on the page. */
@Composable
private fun RowContent(row: ConversationRow, bubble: BubblePalette, actions: ConversationRowActions, content: Modifier) {
    when (row) {
        is ConversationRow.User -> UserRow(row, bubble, actions, content)
        ConversationRow.UnreadDivider -> SeparatorRow(
            stringResource(R.string.messaging_new_messages), SeparatorSpec.unread(HappyTheme.colors.dark), SeparatorTags.UNREAD, SeparatorTags.UNREAD_PILL, content,
        )
        is ConversationRow.Day -> SeparatorRow(
            dayLabel(row.epochDay), HappyTheme.colors.textSecondary, SeparatorTags.DAY, SeparatorTags.DAY_PILL, content,
            under = if (row.tight) 0.dp else SeparatorSpec.under,
            // Stuck under the bar, the sticky pill is drawn in its place.
            pill = LocalStuckDay.current?.let { stuck -> Modifier.graphicsLayer { alpha = if (stuck.value == row.epochDay) 0f else 1f } } ?: Modifier,
        )
        is ConversationRow.Beginning -> Text(
            row.channelName?.let { stringResource(R.string.messaging_start_channel, it) } ?: stringResource(R.string.messaging_start_dm),
            style = ConversationRowSpec.notice, color = HappyTheme.colors.textSecondary, textAlign = TextAlign.Center,
            modifier = content.fillMaxWidth().padding(16.dp).testTag("channel.start"),
        )
        is ConversationRow.Text -> TextRow(row, actions, content)
        is ConversationRow.Tool -> {
            val preview = row.tool.preview
            val opener = if (preview != null) LocalPreviews.current else null
            val space = row.tool.space
            if (space != null && actions.onOpenSpace != null) {
                CardHold(actions.cardMenu(row.key.substringBefore(':'))) { com.slopus.happy.ui.spaces.SpaceCard(space, actions.onOpenSpace, content) }
            } else if (preview != null && opener != null) {
                ToolResult(row.tool, actions, content) { PreviewAction(row.key, preview, opener, it) }
            } else ToolLine(row.tool, content, onOpen = actions.opener(row.tool))
        }
        is ConversationRow.Section -> ToolSectionRow(row, actions, content)
        is ConversationRow.Reasoning -> ReasoningProse(row, content)
        is ConversationRow.Picture -> Box(content.fillMaxWidth().padding(horizontal = ConversationRowSpec.marginHorizontal, vertical = ConversationRowSpec.marginVertical)) {
            CompositionLocalProvider(LocalTileActions provides actions.cardMenu(row.key.substringBefore(':'))) {
                InlinePictures(row.key, listOf(row.image), actions, MediaFlow.tool, alignEnd = false)
            }
        }
        is ConversationRow.Media -> {
            val stickers = LocalStickerArt.current
            val sent = if (stickers == null) emptyList() else row.items.filter { it.item.sticker != null }
            if (stickers == null || sent.isEmpty()) {
                ToolResult(row.tool, actions, content) { MediaRow(row, actions, it) }
            } else {
                // Its stickers are the agent's words, not a tool's result: each alone, no call line over them.
                Column(content) {
                    sent.forEach { ref -> key(ref.key) { AgentSticker(stickers, row.key, ref, actions.loadMedia) } }
                    val rest = row.items - sent.toSet()
                    if (rest.isNotEmpty()) ToolResult(row.tool, actions, Modifier) { MediaRow(row.copy(items = rest), actions, it) }
                }
            }
        }
        // Reply content, not a tool's result: no call line above it, and nothing opens it elsewhere.
        is ConversationRow.GenUi -> CardHold(actions.cardMenu(row.key.substringBefore(':')), over = false) { com.slopus.happy.ui.widgets.PresentedOrSnapshot(row.widget, content.padding(vertical = ConversationRowSpec.marginVertical)) { modifier ->
            com.slopus.happy.ui.genui.GenUiMessageBlock(
                row.key, row.document, actions.genUi, modifier,
                callId = row.tool.id, pictures = row.pictures, recorded = row.recorded, ownerOnly = row.ownerOnly, loadMedia = actions.loadMedia, form = row.form,
            )
        } }
        // Only ever its card, whatever display it asks for, and alone: its call is a step of the turn's work.
        is ConversationRow.Artifact -> CardHold(actions.cardMenu(row.key.substringBefore(':'))) { ArtifactCard(row, actions, content) }
        is ConversationRow.Collaborator -> CollaboratorProse(row, actions.legacy, content)
        is ConversationRow.Signature -> com.slopus.happy.ui.automata.AutomatonSignature(content, if (actions.wallpaper) PeerSpec.sideDirect else ConversationRowSpec.marginHorizontal)
        is ConversationRow.SelfNote -> SelfNoteRow(row, actions, content)
        is ConversationRow.Failure -> FailureRow(row, actions, content)
        is ConversationRow.Undisplayable -> UndisplayableRow(row, actions, content)
        is ConversationRow.Ask -> AskRow(row, actions.asks, content)
        is ConversationRow.FormRecord -> com.slopus.happy.ui.forms.FormRecordRow(row.form, row.ref, content)
        is ConversationRow.TurnEnd -> TurnEndRow(row, content)
        is ConversationRow.Trace -> TraceRow(row, actions.onToggleTurn, content)
        is ConversationRow.Notice -> Text(
            stringResource(
                when (row.kind) {
                    NoticeKind.Compacting -> R.string.conversation_compacting
                    NoticeKind.Compacted -> R.string.conversation_compacted
                    NoticeKind.CompactionFailed -> R.string.conversation_compaction_failed
                },
            ),
            style = ConversationRowSpec.notice,
            color = HappyTheme.colors.textSecondary,
            textAlign = TextAlign.Center,
            modifier = content
                .fillMaxWidth()
                .padding(horizontal = ConversationRowSpec.marginHorizontal, vertical = ConversationRowSpec.marginVertical)
                .testTag(ConversationRowTags.NOTICE),
        )
        is ConversationRow.Change -> ChangeRow(row.change, content)
        is ConversationRow.Service -> ServiceRow(row, actions, content)
        is ConversationRow.Call -> com.slopus.happy.ui.messaging.ChannelCallCard(row, content)
        is ConversationRow.ReactionBar -> ReactionBarRow(row, actions.reactions, actions.onOpenPerson, content)
    }
}

/**
 * A service message between people (someone joined, someone left): no
 * bubble, name or face, never part of a run. One centred line, 13/18
 * italic in textSecondary, 16 in at the sides and 8 under whatever is
 * above it, as a run is. What the phone knows how to say ([ServiceSaid])
 * it says with the person's name now, else the message's own words. The
 * name, semibold, is a link that opens the person
 * ([ConversationRowActions.onOpenPerson]); the rest of the line is plain. A
 * hold offers Copy and whatever [ConversationRowActions.serviceMenu] adds;
 * never Edit or Reply.
 */
@Composable
private fun ServiceRow(row: ConversationRow.Service, actions: ConversationRowActions, modifier: Modifier) {
    val said = row.said
    // The sentence around a marker, so the name is found wherever the language puts it.
    val sentence = when (said) {
        is ServiceSaid.Joined -> stringResource(R.string.messaging_service_joined, SERVICE_NAME_MARK)
        is ServiceSaid.Left -> stringResource(R.string.messaging_service_left, SERVICE_NAME_MARK)
        null -> null
    }
    val open = actions.onOpenPerson
    val text = remember(row.text, said, sentence, open) {
        if (said == null || sentence == null) return@remember androidx.compose.ui.text.AnnotatedString(row.text)
        val at = sentence.indexOf(SERVICE_NAME_MARK)
        androidx.compose.ui.text.buildAnnotatedString {
            append(sentence.substring(0, at))
            val name = androidx.compose.ui.text.SpanStyle(fontWeight = FontWeight.SemiBold)
            if (open == null) withStyle(name) { append(said.name) }
            else withLink(androidx.compose.ui.text.LinkAnnotation.Clickable(ServiceSpans.person(said.userId), androidx.compose.ui.text.TextLinkStyles(name)) { open(said.userId) }) { append(said.name) }
            append(sentence.substring(at + SERVICE_NAME_MARK.length))
        }
    }
    Box(modifier.fillMaxWidth().testTag("channel.message.${row.messageId}")) {
        com.slopus.happy.ui.chat.LongPressCopyable(
            text.text,
            Modifier
                .fillMaxWidth()
                .padding(start = ConversationRowSpec.marginHorizontal, end = ConversationRowSpec.marginHorizontal, top = ConversationRowSpec.serviceTop)
                .testTag(ConversationRowTags.SERVICE),
            horizontalAlignment = Alignment.CenterHorizontally,
            actions = actions.serviceMenu(row),
        ) {
            Text(text, style = ConversationRowSpec.service, color = HappyTheme.colors.textSecondary, textAlign = TextAlign.Center)
        }
    }
}

private const val SERVICE_NAME_MARK = "\uE000"

/** A service line's person link, by its annotation's tag. */
object ServiceSpans {
    fun person(userId: String) = "service.person.$userId"
}

/**
 * One thing a run's configuration changed (desktop's configuration notice):
 * a 14 gear, 6, then "Model GPT-6.2 Sol → Opus 5.5" in the notice's 13/18,
 * muted, from the column's start; 16 in and 3 above and below, so a
 * record's lines stand together as one block.
 */
@Composable
private fun ChangeRow(change: ConfigurationChange, modifier: Modifier) {
    val colors = HappyTheme.colors
    Row(
        modifier
            .fillMaxWidth()
            .testTag(ConversationRowTags.CHANGE)
            .padding(horizontal = ConversationRowSpec.marginHorizontal, vertical = ConversationRowSpec.changeVertical),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Ionicon.SettingsOutline, ConversationRowSpec.changeIcon, colors.textSecondary)
        Spacer(Modifier.width(ConversationRowSpec.changeGap))
        Text(changeText(change), style = ConversationRowSpec.notice, color = colors.textSecondary)
    }
}

@Composable
private fun changeText(change: ConfigurationChange): String {
    val before = change.before
    val after = change.after
    return when (change.field) {
        ConfigurationChange.Field.Model -> stringResource(R.string.conversation_change_model, before.orEmpty(), after.orEmpty())
        ConfigurationChange.Field.Account -> if (before != null && after != null) stringResource(R.string.conversation_change_account, before, after) else stringResource(R.string.conversation_change_account_changed)
        ConfigurationChange.Field.Provider -> stringResource(R.string.conversation_change_provider, before.orEmpty(), after.orEmpty())
        ConfigurationChange.Field.Effort -> stringResource(R.string.conversation_change_effort, effortName(before), effortName(after))
        ConfigurationChange.Field.Permissions -> stringResource(R.string.conversation_change_permissions, permissionName(before), permissionName(after))
        ConfigurationChange.Field.Speed -> stringResource(R.string.conversation_change_speed, speedName(before), speedName(after))
    }
}

@Composable
private fun permissionName(mode: String?): String =
    stringResource(if (mode == HappyAgentPermission.FULL_ACCESS) R.string.conversation_permission_full_access else R.string.conversation_permission_auto)

/** An effort level in the person's language; a level the app doesn't know, as written. */
@Composable
private fun effortName(key: String?): String {
    val id = ModeOptions.EFFORT_NAMES[key] ?: return key.orEmpty()
    return stringResource(id)
}

/** A tier's label, else none is Default and `fast` is Fast, else the tier as written. */
@Composable
private fun speedName(tier: String?): String = when (tier) {
    null -> stringResource(R.string.conversation_speed_default)
    "fast" -> stringResource(R.string.conversation_speed_fast)
    else -> tier
}

/**
 * An answer's text. While it streams its words come from [ConversationRow.Text.live],
 * taken at most once a frame and read here alone, so a delta recomposes this row and
 * nothing else; [rememberTextReveal] draws them in.
 */
@Composable
private fun TextRow(row: ConversationRow.Text, actions: ConversationRowActions, modifier: Modifier, run: AgentRun? = null) {
    val live = row.live?.let { framed(it) }
    if (RecomposeProbe.counts != null) RecomposeProbe.mark(ConversationScreenTags.probeText(row.key))
    val reveal = rememberTextReveal(row.key, streaming = row.live != null) { row.live?.isFresh() == true }
    val text = live?.text ?: row.text
    val blocks = live?.blocks ?: row.blocks
    val link = row.link
    if (link == null) {
        if (run != null) WordsBubble(ProseSource(row.key, ProseKind.Answer.bubbled(LocalAgentFace.current != null), text, blocks), run, actions.legacy, modifier, reveal)
        else AnswerProse(ProseSource(row.key, ProseKind.Answer, text, blocks), actions.legacy, modifier, reveal)
        return
    }
    // The Happy link the answer shares closes it as its preview card.
    Column(modifier, verticalArrangement = Arrangement.spacedBy(MessageEmbedSpec.cardGap)) {
        if (run != null) WordsBubble(ProseSource(row.key, ProseKind.Answer.bubbled(LocalAgentFace.current != null), text, blocks), run, actions.legacy, Modifier, reveal)
        else AnswerProse(ProseSource(row.key, ProseKind.Answer, text, blocks), actions.legacy, Modifier, reveal)
        com.slopus.happy.ui.shares.HappyLinkCard(link, actions.artifactThumbnails, actions.artifactCovers, server = row.preview)
    }
}

/**
 * [live]'s words as this frame shows them: a new reading is taken in the
 * frame's own callback, before it composes, so however many deltas came
 * since the last frame the row composes once.
 */
@Composable
internal fun framed(live: LiveText): LiveText.Content {
    val shown = remember(live) { mutableStateOf(live.content.value) }
    com.slopus.happy.ui.components.StartedEffect(live) {
        live.content.collect { withFrameNanos { shown.value = live.content.value } }
    }
    return shown.value
}

private val OwnAlone = ConversationRow.Person("", "", own = true, startsGroup = true)

@Composable
private fun UserRow(row: ConversationRow.User, own: BubblePalette, actions: ConversationRowActions, modifier: Modifier) {
    val failed = row.delivery is Delivery.Failed
    // A person's message is a bubble between people everywhere ([PeerSpec]); one nobody placed in a run is the reader's own, alone.
    val person: ConversationRow.Person? = row.person ?: OwnAlone
    // Between people the reader's own bubbles are filled and everyone else's neutral.
    val bubble = when {
        person == null || person.own -> own
        actions.wallpaper -> peerBubblePalette(HappyTheme.colors, agent = person.agent != null)
        // On the agent chat's plain page, white in the light, another member's bubble is the gray one: a DM's shape and depth on it.
        else -> com.slopus.happy.ui.chat.plainPeerBubblePalette(HappyTheme.colors)
    }
    val delivery = deliveryOf(row)
    val message = remember(row) {
        ChatMessage.UserText(id = row.key, localId = row.messageId, createdAt = row.createdAt, text = row.text,
            author = person?.let { com.slopus.happy.chat.SessionAuthor(it.id, it.name, it.own) })
    }
    // The photos go under the words, against the right edge as the bubble is; each still
    // going to the computer under its ring (iOS 5ac4296c2). Movable: a message of pictures
    // alone comes back captioned ("Attached images."), and its rings fill on in the bubble.
    val photos = remember {
        movableContentOf { row: ConversationRow.User, actions: ConversationRowActions, bare: Boolean ->
            val sending = row.delivery == Delivery.Sending
            CompositionLocalProvider(LocalTileActions provides if (row.person != null) actions.tileMenu(row) else emptyList()) { Column(verticalArrangement = Arrangement.spacedBy(MediaFlow.GAP.dp)) {
                if (row.pictures.isNotEmpty()) InlinePictures(
                    row.key, row.pictures, actions, MediaFlow.message, alignEnd = !bare && row.person?.own != false, measure = MediaFlow::messageMeasure, limit = true,
                    upload = { index -> if (sending) actions.uploads?.phase(UploadBoard.pictureKey(row.messageId, index)) ?: UploadPhase.Preparing else null },
                    onCancel = { index -> actions.onRemovePicture(row.messageId, index) },
                )
                // Between people the documents are rows in the bubble; only the pictures and recordings are here.
                val files = row.files.filter { it.item.isVisual }
                if (files.isNotEmpty()) AttachedFiles(files, actions, alignEnd = !bare && row.person?.own != false)
            } }
        }
    }
    val media = row.pictures.isNotEmpty() || row.files.isNotEmpty()
    // Between people ([PeerSpec]): files are rows in the bubble, and pictures alone are the bubble.
    val docs = if (person == null) emptyList() else row.files.filter { !it.item.isVisual }
    // What was forwarded over the sender's own words or files.
    val original = row.original?.takeUnless { person?.deleted == true }
    val originalProse = if (original != null && original.text.isNotEmpty()) rememberProse(ProseSource("${row.key}:original", row.proseKind, original.text, original.blocks)) else null
    val originalCut = remember(originalProse) { originalProse?.cut(UserFold.FOLD_LINES) }
    val visual = if (person == null) emptyList() else row.files.filter { it.item.isVisual }
    // A sticker is a message of its own, with no bubble, whether or not the server offers them now.
    val stickers = LocalStickerArt.current
    val sticker = if (stickers == null || person?.deleted == true || row.text.isNotEmpty()) null else row.files.sticker()
    val stickerPlay = if (sticker != null) remember(row.key) { StickerPlay() } else null
    // One forwarded over the sender's own words stands in their bubble.
    val originalSticker = if (stickers == null) null else original?.files?.sticker()
    val viewPack = viewPackAction((sticker ?: originalSticker)?.item?.sticker)
    // A refused one keeps a bubble to say so and be sent again.
    val mediaOnly = sticker != null || person != null && !person.deleted && !failed && row.text.isEmpty() && docs.isEmpty() && row.reply == null && row.forwarded == null && row.embeds == null &&
        (visual.isNotEmpty() || row.pictures.isNotEmpty())
    val named = person != null && person.faced && person.startsGroup
    val colors = HappyTheme.colors
    val agent = person?.agent
    val embeds = row.embeds?.takeUnless { person?.deleted == true }
    // A bubble between people is a share of the column wide: this row tells the typesetter the column ([ProseKind.reportsColumn]).
    val typesetter = Typesetter.of(LocalContext.current)
    val geometry = rememberProseGeometry(typesetter)
    val density = LocalDensity.current
    val rtl = androidx.compose.ui.platform.LocalLayoutDirection.current == androidx.compose.ui.unit.LayoutDirection.Rtl
    // Every member's Happy wears one colour: it is told apart by whom it is for.
    val nameColor = if (person != null) PersonColors.of(if (agent != null) com.slopus.happy.messaging.HappyAgent.COLOR_KEY else person.id, colors, agent = agent != null) else colors.text
    val peer = person?.let {
        PeerBubble(
            name = it.name.takeIf { named },
            nameColor = nameColor,
            faced = it.faced,
            face = if (it.faced && it.endsGroup) actions.personFace?.let { face -> { face(it) } } else null,
            startsRun = it.startsGroup,
            endsRun = it.endsGroup,
            own = it.own,
            named = it.named,
            maxWidth = PeerSpec.bubbleWidth(geometry.column, geometry.density),
            edited = it.edited,
            deleted = it.deleted,
            withAi = it.withAi,
            mediaOnly = mediaOnly,
            sticker = sticker != null,
            onOpen = if (it.own || agent != null) null else actions.onOpenPerson?.let { open -> { open(it.id) } },
            note = agent?.let { a -> stringResource(R.string.messaging_agent_for, a.ownerName) },
        )
    }
    // Past its first lines it is cut, and a tap on the bubble opens it or cuts it back ([UserFold]).
    val prose = if (row.text.isNotEmpty()) rememberProse(ProseSource(row.key, row.proseKind, row.text, row.blocks)) else null
    val cut = remember(prose) { prose?.cut(UserFold.FOLD_LINES) }
    val toggle = stringResource(if (row.opened) R.string.machine_launcher_show_less else R.string.conversation_show_full)
    if (row.text.isNotEmpty() || failed || person?.deleted == true || person != null && (media || embeds != null || row.reply != null || row.forwarded != null)) {
        val rowTag = Modifier.testTag("channel.message.${row.messageId}").layout { measurable, constraints ->
            if (constraints.hasBoundedWidth) typesetter.reportColumn(constraints.maxWidth, density, rtl)
            val placeable = measurable.measure(constraints)
            layout(placeable.width, placeable.height) { placeable.place(0, 0) }
        }
        Column(modifier.fillMaxWidth().then(rowTag)) {
            UserMessage(
                ChatRow.User(message, UserDisplay.Text(row.text, row.blocks), delivery = delivery, time = row.createdAt),
                bubble,
                actions.legacy,
                Modifier.fillMaxWidth(),
                statusLine = false,
                onRetry = if (failed) ({ actions.legacy.onRetry(row.messageId) }) else null,
                onDiscard = if (failed) ({ actions.legacy.onDiscard(row.messageId) }) else null,
                attachments = when {
                    !media && embeds?.cards.isNullOrEmpty() -> null
                    stickers != null && sticker != null && stickerPlay != null -> { {
                        val time = peerTime(rememberMessageTime(row.createdAt), peer)
                        val mine = person?.own != false
                        StickerBubble(
                            stickers, sticker, place = row.key, play = stickerPlay, load = actions.loadMedia, own = mine,
                            name = peer?.name, nameColor = nameColor, onOpenName = peer?.onOpen, nameNote = peer?.note,
                            ground = if (actions.wallpaper) peerBubblePalette(colors, agent = agent != null).background else com.slopus.happy.ui.chat.userMessageBubblePalette("gray", colors).background,
                            forwarded = row.forwarded?.let { from -> { ForwardedLine(from, actions.onOpenForwarded) } },
                            reply = row.reply?.let { quote ->
                                { ReplyQuoteLine(quote, quote.colorKey?.let { PersonColors.of(it, colors, agent = agent != null) } ?: nameColor, actions.onOpenReply, actions.loadMedia) }
                            },
                        ) {
                            if (mine) MessageStatus(time, delivery, Color.White, deliveryScale(), accent = com.slopus.happy.ui.chat.DeliverySpec.readOnMedia) else PeerTime(time, Color.White)
                        }
                    } }
                    mediaOnly -> { {
                        val time = peerTime(rememberMessageTime(row.createdAt), peer)
                        PeerMediaBubble(
                            name = peer?.name,
                            nameColor = nameColor,
                            onOpenName = peer?.onOpen,
                            nameNote = peer?.note,
                            bubble = bubble,
                            shape = peer?.shape ?: androidx.compose.foundation.shape.RoundedCornerShape(PeerSpec.radius),
                            modifier = Modifier.peerWidth(peer?.maxWidth ?: Int.MAX_VALUE),
                            status = {
                                if (person?.own != false) MessageStatus(time, delivery, Color.White, deliveryScale(), accent = com.slopus.happy.ui.chat.DeliverySpec.readOnMedia) else PeerTime(time, Color.White)
                            },
                        ) { CompositionLocalProvider(LocalMediaBare provides true) { photos(row, actions, true) } }
                    } }
                    visual.isEmpty() && row.pictures.isEmpty() && embeds?.cards.isNullOrEmpty() -> null
                    else -> { {
                        if (visual.isNotEmpty() || row.pictures.isNotEmpty()) {
                            Box(Modifier.padding(top = PeerSpec.attachmentsGap).peerWidth(peer?.maxWidth ?: Int.MAX_VALUE)) { photos(row, actions, false) }
                        }
                        // An agent's Gen UI cards, display-only, under its words and pictures.
                        embeds?.cards?.forEach { card ->
                            EmbeddedGenUiCard(card, peerBubblePalette(colors, agent = true).background, actions.loadDigest, Modifier.padding(top = MessageEmbedSpec.cardGap), actions.loadMedia)
                        }
                    } }
                },
                cards = if ((docs.isEmpty() && row.reply == null && row.forwarded == null) || person?.deleted == true) null else {
                    {
                        Column {
                            row.forwarded?.let { from ->
                                if (original == null) ForwardedLine(from, actions.onOpenForwarded)
                                else ForwardedOriginal(from, actions.onOpenForwarded, endsInWords = original.files.isEmpty() && original.embeds == null && original.blocks.lastOrNull() is com.slopus.happy.chat.markdown.MarkdownBlock.Text) {
                                    // The bubble's time rides on the sender's words, never on these, and nothing flies to them.
                                    if (originalProse != null) CompositionLocalProvider(com.slopus.happy.ui.chat.LocalTrailingSlot provides null, LocalSendFlight provides null, LocalLinkGround provides bubble.background) {
                                        UserProse(row, originalProse, originalCut, actions.legacy)
                                    }
                                    if (original.files.isNotEmpty()) Box(Modifier.padding(top = if (originalProse == null) PeerSpec.attachmentsGap else 0.dp)) {
                                        if (stickers != null && originalSticker != null) OriginalSticker(stickers, originalSticker, actions.loadMedia)
                                        else AttachedFiles(original.files, actions, alignEnd = false, bareFiles = true)
                                    }
                                    // What it showed: as it is, never to act on.
                                    original.embeds?.cards?.forEach { card ->
                                        EmbeddedGenUiCard(card, peerBubblePalette(colors, agent = true).background, actions.loadDigest, Modifier.padding(top = MessageEmbedSpec.cardGap), actions.loadMedia)
                                    }
                                    closingCards(null, original.embeds, actions)?.let { cards -> Box(Modifier.padding(top = MessageEmbedSpec.cardGap)) { cards() } }
                                }
                            }
                            // The quoted author's own colour; the words' ink on the reader's own filled bubble.
                            row.reply?.let { quote ->
                                val accent = if (person?.own != false) bubble.ink else quote.colorKey?.let { PersonColors.of(it, colors, agent = agent != null) } ?: nameColor
                                ReplyQuoteLine(quote, accent, actions.onOpenReply, actions.loadMedia)
                            }
                            docs.forEach { ref -> PresentedFile(ref, actions, bare = true) }
                        }
                    }
                },
                onTap = when {
                    stickerPlay != null -> if (failed) ({ actions.legacy.onRetry(row.messageId) }) else stickerPlay::play
                    cut != null || originalCut != null -> ({ actions.onToggleMessage(row.key) })
                    else -> null
                },
                tapLabel = toggle,
                body = if (prose != null) { _ -> CompositionLocalProvider(LocalLinkGround provides bubble.background) { UserProse(row, prose, cut, actions.legacy) } } else null,
                menuExtras = listOfNotNull(viewPack) + if (person != null) actions.personMenu(row) else emptyList(),
                peer = peer,
                closing = closingCards(row.artifact, embeds, actions, row.link, row.preview),
            )
        }
    } else if (media) {
        Box(
            modifier
                .fillMaxWidth()
                .padding(horizontal = ConversationRowSpec.marginHorizontal, vertical = ConversationRowSpec.marginVertical),
        ) { photos(row, actions, false) }
    }
}

/**
 * What closes a bubble under its words: the artifact its words name, then
 * each artifact and Space an agent posted, [MessageEmbedSpec.cardGap] apart;
 * null for none.
 */
private fun closingCards(named: ConversationRow.Artifact?, embeds: ConversationRow.Embeds?, actions: ConversationRowActions, link: String? = null, preview: com.slopus.happy.shares.HappyPreview? = null): (@Composable () -> Unit)? {
    val artifacts = listOfNotNull(named) + embeds?.artifacts.orEmpty()
    val spaces = embeds?.spaces.orEmpty()
    // The link's own card, unless the artifact it names already has one.
    val shared = link?.takeUnless { url ->
        val target = com.slopus.happy.references.HappyReferences.target(url)?.link as? com.slopus.happy.agent.HappyLink.Reference
        target?.kind == com.slopus.happy.agent.HappyReferenceKind.Artifact && artifacts.any { it.artifactId == target.id }
    }
    if (artifacts.isEmpty() && spaces.isEmpty() && shared == null) return null
    return {
        Column(verticalArrangement = Arrangement.spacedBy(MessageEmbedSpec.cardGap)) {
            shared?.let { com.slopus.happy.ui.shares.HappyLinkCard(it, actions.artifactThumbnails, actions.artifactCovers, server = preview) }
            artifacts.forEach { ArtifactLinkCard(it, actions) }
            spaces.forEach { SpaceLinkCard(it, actions.onOpenSpace) }
        }
    }
}

/**
 * A message's own pictures, read from the bytes it carries: their shapes
 * from their headers, before they decode. A person's message shows its
 * first four ([MediaFlow.MESSAGE_MAX], [limit]); the fourth says how many
 * more there are, and the viewer pages through them all.
 */
@Composable
private fun InlinePictures(
    key: String,
    pictures: List<Block.Image>,
    actions: ConversationRowActions,
    limits: MediaFlow.Limits,
    alignEnd: Boolean,
    measure: (Float) -> Float = { it },
    limit: Boolean = false,
    /** Where each picture is on its way to the computer; null once it is there (or never went from here). */
    upload: (index: Int) -> UploadPhase? = { null },
    onCancel: (index: Int) -> Unit = {},
) {
    val shown = if (limit) MediaFlow.messageShown(pictures.size) else pictures.size
    val more = if (limit) MediaFlow.messageMore(pictures.size) else 0
    // Read on the lane as the row was built; here only looked up.
    val decoded = remember(key, pictures, shown) { pictures.take(shown).map(InlinePicture::of) }
    val label = stringResource(R.string.conversation_picture)
    MediaFlowLayout(
        items = decoded.map { MediaFlow.Item(false, it.size) },
        limits = limits,
        alignEnd = alignEnd,
        measure = measure,
        modifier = Modifier.testTag(ConversationRowTags.PICTURE),
    ) { index ->
        val bytes = decoded[index].bytes
        val cacheKey = ConversationViewing.pictureKey(key, index)
        Box {
            val menu = remember { TileMenu() }
            val exports = actions.exports.takeIf { bytes != null }
            MediaTile(
                bytes = bytes,
                cacheKey = cacheKey,
                contentDescription = label,
                failed = bytes == null,
                onClick = bytes?.let { { actions.onOpenPicture(cacheKey) } },
                more = if (index == decoded.lastIndex) more else 0,
                modifier = Modifier.fillMaxSize(),
                onLongClick = exports?.let { { menu.open = true } },
            )
            TileExportMenu(menu, exports, cacheKey, com.slopus.happy.conversation.MediaExportAction.offered(pictures[index].mimeType))
            // Seen going, it stays to fill and shrink away once the picture is there.
            val phase = upload(index)
            var going by remember { mutableStateOf(false) }
            if (phase != null) going = true
            if (going) UploadRing(phase ?: UploadPhase.Done, onCancel = { onCancel(index) }, modifier = Modifier.matchParentSize())
        }
    }
}

@Composable
private fun MediaRow(row: ConversationRow.Media, actions: ConversationRowActions, modifier: Modifier) =
    CompositionLocalProvider(LocalTileActions provides actions.cardMenu(row.key.substringBefore(':'))) { MediaTiles(row, actions, modifier) }

@Composable
private fun MediaTiles(row: ConversationRow.Media, actions: ConversationRowActions, modifier: Modifier) {
    val visual = row.items.filter { it.item.isVisual }
    val other = row.items.filter { !it.item.isVisual }
    Column(
        modifier.fillMaxWidth().padding(vertical = ConversationRowSpec.marginVertical).testTag(ConversationRowTags.MEDIA),
        verticalArrangement = Arrangement.spacedBy(MediaFlow.GAP.dp),
    ) {
        if (visual.isNotEmpty()) {
            // A kept picture read again once its download completes.
            val loads = visual.map { ref ->
                key(ref.key) {
                    if (ref.item.kind == "video") null else rememberMediaBytes(ref, actions.loadMedia, here = actions.kept?.phase(ref)?.isComplete == true)
                }
            }
            val posters = visual.map { ref -> key(ref.key) { if (ref.item.kind == "video") rememberVideoPoster(ref, actions.loadVideo) else null } }
            // As stated, else the hash's shape; one that stated no size takes its own once read.
            val items = visual.mapIndexed { index, ref ->
                val stated = ref.item.flowImage()
                val video = ref.item.kind == "video"
                val read = if (video) posters[index]?.let { MediaFlow.Image(it.width, it.height) } else loads[index]?.getOrNull()?.size
                MediaFlow.Item(video, if (MediaFlow.pointSize(stated) == null && read?.width != null) read else stated)
            }
            MediaFlowLayout(
                items = items,
                columns = row.columns,
                limits = MediaFlow.tool,
                modifier = Modifier.padding(horizontal = ConversationRowSpec.marginHorizontal),
            ) { index -> PresentedTile(visual[index], loads[index], posters[index], actions) }
        }
        other.forEach { ref -> PresentedFile(ref, actions) }
    }
}

/**
 * The files a person's message carries as attachments, under its words
 * against the right edge: pictures and recordings flow as a message's
 * photos do, its first four shown, each read as a tool's media is (its
 * thumbhash first, the bytes kept once read); other files are cards.
 */
@Composable
private fun AttachedFiles(files: List<MediaRef>, actions: ConversationRowActions, alignEnd: Boolean = true, bareFiles: Boolean = false) {
    val visual = files.filter { it.item.isVisual }
    val other = files.filter { !it.item.isVisual }
    Column(verticalArrangement = Arrangement.spacedBy(MediaFlow.GAP.dp)) {
        if (visual.isNotEmpty()) {
            val shown = visual.take(MediaFlow.messageShown(visual.size))
            val more = MediaFlow.messageMore(visual.size)
            val loads = shown.map { ref ->
                key(ref.key) {
                    if (ref.item.kind == "video") null else rememberMediaBytes(ref, actions.loadMedia, here = actions.kept?.phase(ref)?.isComplete == true)
                }
            }
            val posters = shown.map { ref -> key(ref.key) { if (ref.item.kind == "video") rememberVideoPoster(ref, actions.loadVideo) else null } }
            MediaFlowLayout(
                items = shown.map { MediaFlow.Item(it.item.kind == "video", it.item.flowImage()) },
                limits = MediaFlow.message,
                alignEnd = alignEnd,
                measure = MediaFlow::messageMeasure,
                modifier = Modifier.testTag(ConversationRowTags.PICTURE),
            ) { index -> PresentedTile(shown[index], loads[index], posters[index], actions, more = if (index == shown.lastIndex) more else 0) }
        }
        other.forEach { ref -> PresentedFile(ref, actions, bare = bareFiles) }
    }
}

/** A file a tool presented or a message carries, as a card: its chip follows its download where it is kept. */
@Composable
private fun PresentedFile(ref: MediaRef, actions: ConversationRowActions, bare: Boolean = false) {
    val opening = actions.mediaOpening(ref)
    val open = actions.onOpenMedia
    // Kept, its chip follows the download and the detail says how far it is (Telegram's file bubble).
    val kept = actions.kept
    if (kept != null) LaunchedEffect(ref.key) { kept.shown(ref) }
    val phase = kept?.phase(ref)
    val suppliedDetail = actions.fileDetail(ref)
    val exports = actions.exports
    val menu = remember { TileMenu() }
    val colors = HappyTheme.colors
    InfoCard(
        icon = Ionicon.DocumentTextOutline,
        title = ref.item.name,
        detail = when {
            opening is MediaOpening.Failed -> opening.reason
            phase != null && !phase.isComplete -> MediaSizeText.text(phase)
            opening is MediaOpening.Reading -> stringResource(R.string.conversation_media_reading)
            open == null -> suppliedDetail ?: stringResource(R.string.conversation_file_unavailable)
            // Here, its size, as Telegram's file bubble says.
            else -> phase?.let(MediaSizeText::text) ?: suppliedDetail
        },
        onClick = open?.let { { it(ref) } },
        modifier = Modifier.testTag(ConversationRowTags.MEDIA_FILE),
        vertical = 0.dp,
        chip = kept?.let { { FileStatusChip(ref.key, phase, Ionicon.DocumentTextOutline, onTap = { it.toggle(ref) }) } },
        bare = bare,
        onLongClick = exports?.let { { menu.open = true } },
        trailing = exports?.let { found ->
            {
                // The card's own actions button, as a file's bar has it; a hold opens the same menu.
                Box {
                    androidx.compose.material3.IconButton(onClick = { menu.open = true }, modifier = Modifier.size(36.dp).testTag(ConversationRowTags.MEDIA_FILE_ACTIONS)) {
                        Icon(Ionicon.Share, ConversationRowSpec.icon, colors.textSecondary, contentDescription = stringResource(R.string.media_export_actions))
                    }
                    MediaExportMenu(menu.open, { menu.open = false }, com.slopus.happy.conversation.MediaExportAction.offered(ref.item.mimeType, name = ref.item.name), found.exporter, ref.key, LocalTileActions.current) {
                        found.stageFile(ref)
                    }
                }
            }
        },
    )
}

/**
 * One picture or recording a tool presented, at the box its flow gives it:
 * its bytes as [load] has them, a recording's first frame and length from
 * [poster]. [crop] fills a box that is not the picture's own shape; [label]
 * names it where its own name doesn't.
 */
@Composable
internal fun PresentedTile(
    ref: MediaRef,
    load: Result<MediaBytes>?,
    poster: VideoPoster?,
    actions: ConversationRowActions,
    crop: Boolean = false,
    label: String? = null,
    /** Pictures past this one that its row doesn't show ("+N"). */
    more: Int = 0,
) {
    val key = ConversationViewing.presentedKey(ref)
    val thumbhash = rememberThumbHash(ref.item.thumbhash)
    val kept = actions.kept
    if (ref.item.kind == "video") {
        val frame = poster?.frame
        val still = remember(frame) { frame?.asImageBitmap() }
        // Its length as stated with the message, at once; else as read from the recording.
        val duration = (ref.item.seconds ?: poster?.seconds)?.let(::formatDuration)
        Box {
            val menu = remember { TileMenu() }
            MediaTile(
                bytes = null,
                cacheKey = key,
                contentDescription = label ?: ref.item.name.ifEmpty { stringResource(R.string.artifact_video) },
                failed = false,
                onClick = { if (kept != null) actions.play(key, ref) else actions.onOpenPicture(key) },
                placeholder = thumbhash,
                still = still,
                video = true,
                // Kept, the ring is the play button and the badge says the length.
                duration = if (kept == null) duration else null,
                playButton = kept == null,
                crop = crop,
                more = more,
                modifier = Modifier.fillMaxSize(),
                onLongClick = actions.exports?.let { { menu.open = true } },
            )
            TileExportMenu(menu, actions.exports, key, com.slopus.happy.conversation.MediaExportAction.offered(ref.item.mimeType, video = true))
            if (kept != null) DownloadStatus(ref, kept, video = true, duration = duration, starting = actions.videos?.isStarting(key) == true, onPlay = { actions.play(key, ref) })
        }
    } else {
        val bytes = load?.getOrNull()?.bytes
        // Waiting for a tap, the ring says so; the tile isn't a failure.
        val waiting = load?.exceptionOrNull() is NotKept || (kept != null && kept.phase(ref)?.let { !it.isComplete } == true)
        Box {
            val menu = remember { TileMenu() }
            MediaTile(
                bytes = bytes,
                cacheKey = key,
                contentDescription = label ?: ref.item.name.ifEmpty { stringResource(R.string.conversation_picture) },
                failed = load?.isFailure == true && !waiting,
                onClick = bytes?.let { { actions.onOpenPicture(key) } },
                placeholder = thumbhash,
                crop = crop,
                more = more,
                modifier = Modifier.fillMaxSize(),
                onLongClick = actions.exports?.let { { menu.open = true } },
            )
            TileExportMenu(menu, actions.exports, key, com.slopus.happy.conversation.MediaExportAction.offered(ref.item.mimeType))
            if (kept != null) DownloadStatus(ref, kept, video = false)
        }
    }
}

/** A presented recording's first frame and length, read once per item while it is shown; null until they come or when they can't. */
@Composable
internal fun rememberVideoPoster(ref: MediaRef, load: suspend (MediaRef) -> VideoPoster?): VideoPoster? {
    val poster by produceState<VideoPoster?>(null, ref.key) {
        value = try {
            load(ref)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            null
        }
    }
    return poster
}

/** A presented picture's bytes and the size its header gives. */
internal class MediaBytes(val bytes: ByteArray, val size: MediaFlow.Image)

/** A presented picture's bytes, read once per item while it is shown; null until they come. */
@Composable
internal fun rememberMediaBytes(ref: MediaRef, load: suspend (MediaRef) -> ByteArray, here: Boolean = false): Result<MediaBytes>? {
    val bytes by produceState<Result<MediaBytes>?>(null, ref.key, here) {
        // What was read stays while it is read again.
        if (here && value?.isSuccess == true) return@produceState
        value = try {
            val bytes = load(ref)
            Result.success(MediaBytes(bytes, withContext(Dispatchers.Default) { pictureSize(bytes) }))
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Result.failure(e)
        }
    }
    return bytes
}

/**
 * An artifact a call made or changed, as the artifact lists and the Feed
 * show one: a surfaceHigh card (radius 12) with a 16:9 picture across its
 * top ([ArtifactSlot]: the cover, a square one whole in the middle, its
 * own picture or its entry's still once read, else its kind's glyph on its
 * tile colour), there from the first frame so the row never moves; under
 * it, 12 in, the title (16/20 semibold, up to 2 lines, "Untitled
 * artifact" without one) over the kind with the version a change made
 * (13/18 secondary). No chevron; a tap anywhere opens it.
 */
@Composable
private fun ArtifactCard(row: ConversationRow.Artifact, actions: ConversationRowActions, modifier: Modifier) {
    val colors = HappyTheme.colors
    val open = actions.onOpenArtifact
    val type = row.type.orEmpty()
    Column(
        modifier
            .fillMaxWidth()
            .padding(horizontal = ConversationRowSpec.marginHorizontal, vertical = ConversationRowSpec.marginVertical)
            .clip(RoundedCornerShape(ConversationRowSpec.cardRadius))
            .background(colors.surfaceHigh)
            .then(if (open != null) Modifier.clickable(role = Role.Button) { open(row) } else Modifier)
            .testTag(ConversationRowTags.ARTIFACT),
    ) {
        Box(Modifier.fillMaxWidth().aspectRatio(ArtifactCover.Aspect.Wide.ratio).testTag(ConversationRowTags.ARTIFACT_SLOT)) {
            val preview = row.preview
            if (preview != null) {
                ArtifactSlot(preview, actions.artifactThumbnails, actions.artifactCovers, RectangleShape, picture = ConversationRowSpec.artifactPicture, glyph = ConversationRowSpec.artifactGlyph)
            } else {
                val (glyph, tint) = artifactTile(type)
                Box(Modifier.fillMaxSize().background(tint.fill(colors.dark)), contentAlignment = Alignment.Center) {
                    Icon(glyph, ConversationRowSpec.artifactGlyph, tint.ink(colors.dark))
                }
            }
        }
        Column(Modifier.fillMaxWidth().padding(ConversationRowSpec.cardPadding)) {
            Text(
                row.title.ifEmpty { stringResource(R.string.artifact_untitled) },
                style = CardListSpec.title.copy(fontWeight = FontWeight.SemiBold), color = colors.text, maxLines = 2, overflow = TextOverflow.Ellipsis,
            )
            Text(
                if (open == null) stringResource(R.string.conversation_artifact_unavailable) else artifactCardDetail(type, row.version ?: 1),
                style = ConversationRowSpec.notice, color = colors.textSecondary,
            )
        }
    }
}

/**
 * The artifact a person's message names, closing its bubble (desktop's
 * LinkPreviewCard `artifact` layout, [PeerSpec]'s link card): its cover or
 * its kind's glyph in a 40 square, its live title on one line and up to two
 * lines of its summary. A tap opens it.
 */
@Composable
private fun ArtifactLinkCard(row: ConversationRow.Artifact, actions: ConversationRowActions) {
    val colors = HappyTheme.colors
    val open = actions.onOpenArtifact
    val title = row.title.ifEmpty { stringResource(R.string.artifact_untitled) }
    Row(
        Modifier
            .widthIn(max = PeerSpec.linkCardWidth)
            .fillMaxWidth()
            .clip(RoundedCornerShape(PeerSpec.linkCardRadius))
            .background(colors.text.copy(alpha = PeerSpec.LINK_CARD_GROUND))
            .then(if (open != null) Modifier.clickable(role = Role.Button, onClickLabel = title) { open(row) } else Modifier)
            .padding(PeerSpec.linkCardPadding)
            .testTag(ConversationRowTags.ARTIFACT_LINK),
        horizontalArrangement = Arrangement.spacedBy(PeerSpec.linkCardThumbGap),
    ) {
        val square = RoundedCornerShape(PeerSpec.linkCardRadius - PeerSpec.linkCardPadding)
        Box(Modifier.size(PeerSpec.linkCardThumb).clip(square)) {
            val preview = row.preview
            if (preview != null) {
                ArtifactSlot(preview, actions.artifactThumbnails, actions.artifactCovers, square, picture = PeerSpec.linkCardThumb, glyph = 18.dp)
            } else {
                val (glyph, tint) = artifactTile(row.type.orEmpty())
                Box(Modifier.fillMaxSize().background(tint.fill(colors.dark)), contentAlignment = Alignment.Center) { Icon(glyph, 18.dp, tint.ink(colors.dark)) }
            }
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, style = PeerSpec.linkCardTitle, color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            val summary = row.preview?.summary?.trim().orEmpty()
            Text(
                summary.ifEmpty { artifactCardDetail(row.type.orEmpty(), row.version ?: 1) },
                style = PeerSpec.linkCardSummary, color = colors.textSecondary, maxLines = 2, overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@Composable
private fun InfoCard(
    icon: Ionicon,
    title: String,
    detail: String?,
    onClick: (() -> Unit)?,
    modifier: Modifier = Modifier,
    vertical: androidx.compose.ui.unit.Dp = ConversationRowSpec.marginVertical,
    /** In the icon's place: a file's chip that follows its download. */
    chip: (@Composable () -> Unit)? = null,
    /** A row inside a person's bubble ([PeerSpec]): no card of its own, [PeerSpec.cardWidth] at most, 8 above and below. */
    bare: Boolean = false,
    /** A hold: the file's actions ([MediaExportMenu]). */
    onLongClick: (() -> Unit)? = null,
    /** At the end in the chevron's place: the file's actions button. */
    trailing: (@Composable () -> Unit)? = null,
) {
    val colors = HappyTheme.colors
    val press = when {
        onLongClick != null -> Modifier.combinedClickable(role = Role.Button, onLongClick = onLongClick, onClick = onClick ?: {})
        onClick != null -> Modifier.clickable(role = Role.Button, onClick = onClick)
        else -> Modifier
    }
    Row(
        modifier = if (bare) {
            modifier
                .widthIn(max = PeerSpec.cardWidth)
                .fillMaxWidth()
                .then(press)
                .padding(vertical = PeerSpec.cardVertical)
        } else {
            modifier
                .fillMaxWidth()
                .padding(horizontal = ConversationRowSpec.marginHorizontal, vertical = vertical)
                .clip(RoundedCornerShape(ConversationRowSpec.cardRadius))
                .background(colors.surfaceHigh)
                .then(press)
                .padding(ConversationRowSpec.cardPadding)
        },
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (chip != null) chip() else Icon(icon, 22.dp, colors.textSecondary)
        Column(Modifier.weight(1f)) {
            Text(title, style = ConversationRowSpec.label, color = colors.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (detail != null) Text(detail, style = ConversationRowSpec.notice, color = colors.textSecondary)
        }
        if (trailing != null) trailing() else if (onClick != null) Icon(Ionicon.ChevronForward, ConversationRowSpec.icon, colors.textSecondary)
    }
}

/**
 * A message that couldn't be shown, in its place: "Hey, this message failed
 * to display." on one 13/18 italic line in textSecondary, and Report bug
 * 8 after it (13/18 semibold, link colour, 4 above and below), 16 in and 6
 * above and below as every row.
 */
@Composable
private fun UndisplayableRow(row: ConversationRow.Undisplayable, actions: ConversationRowActions, modifier: Modifier) {
    val colors = HappyTheme.colors
    Row(
        modifier
            .fillMaxWidth()
            .testTag(ConversationRowTags.UNDISPLAYABLE)
            .padding(horizontal = ConversationRowSpec.marginHorizontal, vertical = ConversationRowSpec.marginVertical),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            stringResource(R.string.conversation_message_undisplayable),
            style = ConversationRowSpec.notice.copy(fontStyle = FontStyle.Italic),
            color = colors.textSecondary,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f, fill = false),
        )
        val report = actions.onReportUndisplayable
        if (report != null) {
            Text(
                stringResource(R.string.conversation_report_bug),
                style = ConversationRowSpec.label,
                color = colors.textLink,
                maxLines = 1,
                modifier = Modifier
                    .testTag(ConversationRowTags.UNDISPLAYABLE_REPORT)
                    .clickable(role = Role.Button) { report(row) }
                    .padding(vertical = 4.dp),
            )
        }
    }
}

/**
 * A failure card's Details (desktop's): what a team's own endpoint was sent
 * and how it answered, each value as it was, and Copy, which turns to
 * Copied for 2 s.
 */
@Composable
private fun FailureDetails(request: com.slopus.happy.conversation.FailureRequest) {
    val colors = HappyTheme.colors
    val lines = listOfNotNull(
        request.url?.let { stringResource(R.string.conversation_failure_endpoint_url) to it },
        request.model?.let { stringResource(R.string.conversation_failure_model_sent) to it },
        request.status?.let { stringResource(R.string.conversation_failure_http_status) to it.toString() },
        request.code?.let { stringResource(R.string.conversation_failure_error_code) to it },
    )
    if (lines.isEmpty()) return
    var copied by remember(request) { mutableStateOf(false) }
    if (copied) LaunchedEffect(Unit) {
        kotlinx.coroutines.delay(2_000)
        copied = false
    }
    val clipboard = androidx.compose.ui.platform.LocalClipboard.current
    val scope = androidx.compose.runtime.rememberCoroutineScope()
    val text = lines.joinToString("\n") { (label, value) -> "$label: $value" }
    Column(Modifier.fillMaxWidth().testTag(ConversationRowTags.FAILURE_DETAILS), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(stringResource(R.string.conversation_failure_details), style = ConversationRowSpec.label, color = colors.textSecondary)
        androidx.compose.foundation.text.selection.SelectionContainer {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                for ((label, value) in lines) {
                    Text(label, style = ConversationRowSpec.label, color = colors.textSecondary)
                    Text(value, style = ConversationRowSpec.body.copy(fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace), color = colors.text)
                }
            }
        }
        Text(
            stringResource(if (copied) R.string.conversation_failure_copied else R.string.conversation_failure_copy_details),
            style = ConversationRowSpec.label,
            color = if (copied) colors.textSecondary else colors.textLink,
            modifier = Modifier
                .testTag(ConversationRowTags.FAILURE_COPY)
                .clickable(role = Role.Button) {
                    scope.launch { clipboard.setClipEntry(androidx.compose.ui.platform.ClipEntry(android.content.ClipData.newPlainText(text, text))) }
                    copied = true
                }
                .padding(vertical = 4.dp),
        )
    }
}

/**
 * A failed turn: what went wrong, and Retry while it can help. Where the
 * team's Happy credits ran out, Add credit is its button (a 32 pill in a 48
 * target) with Retry beside it for a reader who may pay; anyone else is told
 * whom to ask. Once credit was added since, the card says so and Retry is
 * its button. A monthly cap reached comes before all of that: it says so,
 * with Retry only.
 */
@Composable
private fun FailureRow(row: ConversationRow.Failure, actions: ConversationRowActions, modifier: Modifier) {
    val colors = HappyTheme.colors
    val credits = actions.credits?.takeIf { row.reason == FailureReason.CreditsSpent && !row.resolved }
    val capped = credits?.capped == true
    val added = credits != null && !capped && row.createdAt < credits.addedAt
    val retry = {
        Analytics.record(AnalyticsEvent.ChatFailureActionClicked(FailureKind.of(row.kind), FailureAction.Retry))
        actions.onRetryFailure(row.messageId)
    }
    // Shown: at least half of the card in the window, its page resumed, no dialog over it. A card the list only laid out ahead isn't.
    Column(
        modifier
            .onSeen(row.messageId) { actions.onFailureShown(row) }
            .fillMaxWidth()
            .padding(horizontal = ConversationRowSpec.marginHorizontal, vertical = ConversationRowSpec.marginVertical)
            .clip(RoundedCornerShape(ConversationRowSpec.cardRadius))
            .background(colors.surfaceHigh)
            .padding(ConversationRowSpec.cardPadding)
            .testTag(ConversationRowTags.FAILURE),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Icon(if (added) Ionicon.CheckmarkCircleOutline else Ionicon.AlertCircleOutline, 18.dp, if (added) colors.text else colors.textDestructive)
            val words = when {
                capped -> stringResource(R.string.credits_capped)
                added -> stringResource(R.string.credits_added)
                credits?.access == SpentCredits.Access.Denied -> stringResource(R.string.credits_spent_member)
                else -> failureText(row.reason)
            }
            Text(words, style = ConversationRowSpec.body, color = if (added) colors.text else colors.textDestructive, modifier = Modifier.weight(1f))
        }
        row.request?.let { FailureDetails(it) }
        when {
            row.resolved -> Text(stringResource(R.string.conversation_failure_resolved), style = ConversationRowSpec.label, color = colors.textSecondary)
            added -> CardButton(stringResource(R.string.common_retry), ConversationRowTags.FAILURE_RETRY, retry)
            credits?.access == SpentCredits.Access.Allowed && !capped -> FlowRow(horizontalArrangement = Arrangement.spacedBy(16.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                CardButton(stringResource(R.string.cloud_chat_step_credit_primary), ConversationRowTags.FAILURE_ADD_CREDIT, credits.onAdd)
                RetryLink(retry, Modifier.minimumInteractiveComponentSize())
            }
            row.retryable -> RetryLink(retry)
        }
    }
}

/** A failure card's main action: a small filled pill as wide as its words. */
@Composable
private fun CardButton(title: String, tag: String, onClick: () -> Unit) {
    RoundButton(title, onClick, Modifier.minimumInteractiveComponentSize().width(IntrinsicSize.Max).testTag(tag), size = RoundButtonSize.Small)
}

@Composable
private fun RetryLink(onClick: () -> Unit, modifier: Modifier = Modifier) {
    Text(
        stringResource(R.string.common_retry),
        style = ConversationRowSpec.label,
        color = HappyTheme.colors.textLink,
        modifier = modifier
            .testTag(ConversationRowTags.FAILURE_RETRY)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(vertical = 4.dp),
    )
}

/**
 * The mark on the reader's own [row] (iOS 3c24acf5c): the clock on its way, one check taken by the
 * agent's API, two once a run took it, a red mark if refused. Where the server keeps read receipts
 * (§5) its state says it instead: one check sent, two the agent's, two in the accent once a person
 * read it.
 */
internal fun deliveryOf(row: ConversationRow.User): MessageDelivery = when (row.delivery) {
    Delivery.Sending -> MessageDelivery.Sending
    is Delivery.Failed -> MessageDelivery.Failed
    else -> when (row.receipt) {
        null -> if (row.delivery == Delivery.Pending) MessageDelivery.Received else MessageDelivery.Accepted
        com.slopus.happy.conversation.ReceiptState.Sent -> MessageDelivery.Received
        com.slopus.happy.conversation.ReceiptState.Agent -> MessageDelivery.Accepted
        com.slopus.happy.conversation.ReceiptState.People -> MessageDelivery.Read
    }
}
