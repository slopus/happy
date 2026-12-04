package com.slopus.happy.ui.messaging

import android.content.ClipData
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import com.slopus.happy.R
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.messaging.ChannelMessage
import com.slopus.happy.messaging.MessagingDraftFile
import com.slopus.happy.messaging.MessagingFile
import com.slopus.happy.messaging.MAX_MESSAGING_FILES
import com.slopus.happy.messaging.ChannelView
import com.slopus.happy.messaging.MAX_MENTIONS
import com.slopus.happy.messaging.OutgoingMessage
import com.slopus.happy.ui.components.HappyDropdownMenu
import com.slopus.happy.ui.components.HappyMenuItem
import com.slopus.happy.ui.components.HeaderTags
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.LoadingIndicator
import com.slopus.happy.ui.components.Screen
import com.slopus.happy.ui.components.StatePage
import com.slopus.happy.ui.components.Toast
import com.slopus.happy.ui.components.TopBar
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.tablet.BackOrSidebarToggle
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.launch

object ChannelTags {
    const val TRANSCRIPT = "channel.transcript"
    const val TITLE = "channel.title"
    const val SUBTITLE = "channel.subtitle"
    const val DETAILS = "channel.details"
    const val FIELD = "channel.field"
    const val SEND = "channel.send"
    const val DIVIDER = "channel.divider"
    const val EDITING = "channel.editing"
    const val EDIT_CANCEL = "channel.editCancel"
    const val MENTIONS = "channel.mentions"
    fun mention(userId: String) = "channel.mention.$userId"
    fun message(id: String) = "channel.message.$id"
    const val AUTHOR = "channel.author"
    const val FACE = "channel.face"
    const val MESSAGE_MENU = "channel.messageMenu"
    const val MENU_EDIT = "channel.menu.edit"
    const val MENU_DELETE = "channel.menu.delete"
    const val MENU_UNREAD = "channel.menu.unread"
    const val MENU_COPY = "channel.menu.copy"
    const val PENDING = "channel.pending"
    const val START = "channel.start"
}

/**
 * A channel's or DM's page, desktop's channel view in the app's type:
 * messages as a chat between people, the reader's own on a faint ground,
 * each run of one author's under their 36 face and name (a new run after
 * five quiet minutes), then the composer, held to the content column.
 */
object ChannelSpec {
    val side = 16.dp
    val face = 36.dp
    val faceGap = 10.dp
    /** Between two runs, and within a run. */
    val runGap = 12.dp
    val lineGap = 2.dp
    val ownRadius = 12.dp
    val ownPadding = 8.dp
    val author = happyTextStyle(fontSize = 15, lineHeight = 20, weight = FontWeight.SemiBold)
    val time = happyTextStyle(fontSize = 12, lineHeight = 20)
    val body = happyTextStyle(fontSize = 16, lineHeight = 22)
    val quiet = happyTextStyle(fontSize = 13, lineHeight = 18)
    val divider = happyTextStyle(fontSize = 12, lineHeight = 16, weight = FontWeight.SemiBold)
    val subtitle = happyTextStyle(fontSize = 13, lineHeight = 16)
    val composerMin = 44.dp
    val composerRadius = 22.dp
    val send = 36.dp
    /** A new run after this long between two messages of one author. */
    const val RUN_MILLIS = 5 * 60_000L
    /** Desktop's mention colours: someone else's in the link ink, the reader's own on a warm ground. */
    val mentionOwnGround = Color(0x40FFB020)
    val mentionOtherGround = Color(0x1F2BACCC)
    const val PICKER_MAX = 5
}

/** What the page does; each is the channel feed's, or the holder's around it. */
@Stable
class ChannelScreenActions(
    val onBack: () -> Unit = {},
    val onDetails: () -> Unit = {},
    val onSend: (text: String, mentions: List<String>) -> Unit = { _, _ -> },
    val onEdit: (ChannelMessage, text: String, mentions: List<String>) -> Unit = { _, _, _ -> },
    val onDelete: (ChannelMessage) -> Unit = {},
    val onMarkUnread: (ChannelMessage) -> Unit = {},
    val onRetry: (id: String) -> Unit = {},
    val onDiscard: (id: String) -> Unit = {},
    val onLoadOlder: () -> Unit = {},
    val onAtEnd: (Boolean) -> Unit = {},
    val onRetryOpen: () -> Unit = {},
    val onNoticeClosed: () -> Unit = {},
)

/** One line of the transcript as drawn, newest first (the list is laid out from its foot). */
@Immutable
internal sealed interface TranscriptItem {
    val key: String

    data class Message(val message: ChannelMessage, val runStart: Boolean, val own: Boolean) : TranscriptItem {
        override val key get() = "m-${message.id}"
    }

    data class Pending(val outgoing: OutgoingMessage, val runStart: Boolean) : TranscriptItem {
        override val key get() = "p-${outgoing.id}"
    }

    data object Divider : TranscriptItem {
        override val key get() = "divider"
    }

    data object Start : TranscriptItem {
        override val key get() = "start"
    }
}

/** [view]'s lines, oldest first: runs, the divider before the first unread, what is on its way last. */
internal fun transcriptItems(view: ChannelView, me: String?): List<TranscriptItem> {
    val out = ArrayList<TranscriptItem>(view.messages.size + view.pending.size + 2)
    if (view.loaded && !view.hasOlder) out += TranscriptItem.Start
    var previous: ChannelMessage? = null
    var divided = false
    for (message in view.messages) {
        val divider = !divided && view.dividerSeq != null && message.seq >= view.dividerSeq && message.authorUserId != me
        if (divider) {
            out += TranscriptItem.Divider
            divided = true
        }
        val runStart = divider || previous == null || previous.authorUserId != message.authorUserId ||
            message.createdAt - previous.createdAt > ChannelSpec.RUN_MILLIS
        out += TranscriptItem.Message(message, runStart, message.authorUserId == me)
        previous = message
    }
    for (outgoing in view.pending) {
        val runStart = previous == null || previous.authorUserId != me || outgoing.createdAt - previous.createdAt > ChannelSpec.RUN_MILLIS
        out += TranscriptItem.Pending(outgoing, runStart && out.lastOrNull() !is TranscriptItem.Pending)
        previous = null
    }
    return out
}

/**
 * The channel's page: its bar ("# name" over its topic or member count, a
 * DM's people over how many), the transcript, and the composer
 * ("Message #name"), with `@` offering the channel's members. [me] is the
 * reader; [people] the team's names and faces.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun ChannelScreen(
    view: ChannelView,
    me: String?,
    people: Map<String, TeamUser>,
    actions: ChannelScreenActions,
    notice: String? = null,
    listState: LazyListState = rememberLazyListState(),
    draftFiles: List<MessagingDraftFile> = emptyList(),
    pickers: MessagingPickers? = null,
    media: MessagingMediaAccess? = null,
    onRemoveAttachment: (String) -> Unit = {},
    onRetryAttachment: (String) -> Unit = {},
    onSendAttached: (String, List<String>) -> Boolean = { _, _ -> false },
    onAttachmentError: (Int) -> Unit = {},
) {
    val colors = HappyTheme.colors
    val channel = view.channel
    val someone = stringResource(R.string.messaging_someone)
    val nameOf: (String) -> String = { id -> people[id]?.name?.takeIf { it.isNotBlank() } ?: someone }
    val dmPeople = channel?.others(me).orEmpty()
    val title = when {
        channel == null -> ""
        channel.isDm -> dmPeople.joinToString(", ", transform = nameOf).ifEmpty { stringResource(R.string.messaging_you) }
        else -> "#${channel.name}"
    }
    val subtitle = when {
        channel == null -> null
        channel.isDm -> null
        channel.topic.isNotBlank() -> channel.topic
        channel.memberCount > 0 -> pluralStringResource(R.plurals.messaging_member_count, channel.memberCount, channel.memberCount)
        else -> null
    }
    val admin = view.joined?.membership?.isAdmin == true
    var editing by remember { mutableStateOf<ChannelMessage?>(null) }
    val items = remember(view, me) { transcriptItems(view, me).asReversed() }

    Screen(
        header = { ChannelHeader(title, subtitle, dmPeople.takeIf { channel?.isDm == true }, people, actions) },
        avoidKeyboard = true,
        ground = colors.surface,
    ) {
        when {
            view.missing -> StatePage(title = null, body = stringResource(R.string.messaging_missing), icon = Ionicon.AlertCircleOutline)
            view.failed && view.messages.isEmpty() -> StatePage(
                title = stringResource(R.string.messaging_load_failed),
                body = stringResource(R.string.messaging_tap_to_retry),
                icon = Ionicon.AlertCircleOutline,
                action = stringResource(R.string.common_retry) to actions.onRetryOpen,
            )
            !view.loaded && view.messages.isEmpty() -> LoadingIndicator()
            else -> Column(Modifier.fillMaxSize()) {
                Transcript(items, view, me, admin, people, nameOf, listState, actions, Modifier.weight(1f), media, onAttachmentError) { editing = it }
                val placeholder = when {
                    channel == null -> ""
                    channel.isDm -> stringResource(R.string.messaging_message_dm_placeholder, title)
                    else -> stringResource(R.string.messaging_message_placeholder, channel.name.orEmpty())
                }
                Composer(
                    placeholder = placeholder,
                    members = view.members.map { it.userId }.filter { it != me },
                    nameOf = nameOf,
                    people = people,
                    editing = editing,
                    draftFiles = if (editing == null) draftFiles else emptyList(),
                    pickers = pickers.takeIf { editing == null && draftFiles.size < MAX_MESSAGING_FILES },
                    onRemoveAttachment = onRemoveAttachment,
                    onRetryAttachment = onRetryAttachment,
                    onCancelEdit = { editing = null },
                    onSend = { text, mentions ->
                        val edited = editing
                        if (edited != null) {
                            actions.onEdit(edited, text, mentions)
                            editing = null
                            true
                        } else if (draftFiles.isNotEmpty()) {
                            onSendAttached(text, mentions)
                        } else {
                            actions.onSend(text, mentions)
                            true
                        }
                    },
                )
            }
        }
        Toast(notice, actions.onNoticeClosed)
    }
}

@Composable
private fun ChannelHeader(title: String, subtitle: String?, dmPeople: List<String>?, people: Map<String, TeamUser>, actions: ChannelScreenActions) {
    val colors = HappyTheme.colors
    Box(Modifier.fillMaxWidth().background(colors.surface)) {
        TopBar(
            modifier = Modifier.contentMaxWidth(LocalWindowLayout.current).testTag(HeaderTags.BAR),
            navigationIcon = {
                BackOrSidebarToggle {
                    IconButton(onClick = actions.onBack, modifier = Modifier.testTag(HeaderTags.LEFT)) {
                        Icon(Ionicon.ArrowBack, 24.dp, LocalContentColor.current, contentDescription = stringResource(R.string.common_back))
                    }
                }
            },
            title = {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (dmPeople != null && dmPeople.isNotEmpty()) {
                        Faces(dmPeople, people)
                        Spacer(Modifier.width(10.dp))
                    }
                    Column {
                        Text(
                            title,
                            style = if (subtitle != null) happyTextStyle(fontSize = 18, lineHeight = 22, weight = FontWeight.SemiBold) else androidx.compose.material3.MaterialTheme.typography.titleLarge,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.testTag(ChannelTags.TITLE).semantics { heading() },
                        )
                        if (subtitle != null) {
                            Text(subtitle, style = ChannelSpec.subtitle, color = colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.testTag(ChannelTags.SUBTITLE))
                        }
                    }
                }
            },
            actions = {
                IconButton(onClick = actions.onDetails, modifier = Modifier.testTag(ChannelTags.DETAILS)) {
                    Icon(Ionicon.InformationCircleOutline, 24.dp, colors.text, contentDescription = stringResource(R.string.messaging_details))
                }
            },
        )
    }
}

/** Up to three faces, overlapping, a DM's people. */
@Composable
private fun Faces(ids: List<String>, people: Map<String, TeamUser>) {
    Box {
        ids.take(3).forEachIndexed { index, id ->
            Box(Modifier.padding(start = (index * 14).dp).size(28.dp).clip(CircleShape).background(HappyTheme.colors.surface).padding(1.5.dp)) {
                PersonFace(people[id], id, 25.dp)
            }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun Transcript(
    items: List<TranscriptItem>,
    view: ChannelView,
    me: String?,
    admin: Boolean,
    people: Map<String, TeamUser>,
    nameOf: (String) -> String,
    listState: LazyListState,
    actions: ChannelScreenActions,
    modifier: Modifier,
    media: MessagingMediaAccess?,
    onAttachmentError: (Int) -> Unit,
    onEdit: (ChannelMessage) -> Unit,
) {
    val channel = view.channel
    // Opened on the first unread when there is one, else on the newest.
    var placed by rememberSaveable(view.channel?.id) { mutableStateOf(false) }
    LaunchedEffect(items.isNotEmpty(), view.dividerSeq) {
        if (placed || items.isEmpty()) return@LaunchedEffect
        val divider = items.indexOf(TranscriptItem.Divider)
        if (divider > 0) {
            val viewport = listState.layoutInfo.viewportSize.height
            listState.scrollToItem(divider, -(viewport * 2 / 3))
        }
        placed = true
    }
    val atEnd by remember { derivedStateOf { placed && listState.firstVisibleItemIndex == 0 && listState.firstVisibleItemScrollOffset < 24 } }
    LifecycleResumeEffect(atEnd) {
        actions.onAtEnd(atEnd)
        onPauseOrDispose { actions.onAtEnd(false) }
    }
    // Older messages as the reader nears the top.
    LaunchedEffect(listState, view.hasOlder) {
        snapshotFlow { listState.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0 }.collect { last ->
            if (view.hasOlder && last >= items.size - 8) actions.onLoadOlder()
        }
    }
    LazyColumn(
        state = listState,
        reverseLayout = true,
        modifier = modifier.fillMaxSize().testTag(ChannelTags.TRANSCRIPT),
        contentPadding = PaddingValues(top = 12.dp, bottom = 8.dp),
    ) {
        items(items, key = { it.key }, contentType = { it::class }) { item ->
            Box(Modifier.contentMaxWidth(LocalWindowLayout.current).fillMaxWidth().padding(horizontal = ChannelSpec.side)) {
                when (item) {
                    is TranscriptItem.Message -> MessageRow(item, me, admin, people, nameOf, actions, media, onAttachmentError, onEdit)
                    is TranscriptItem.Pending -> PendingRow(item, me, people, nameOf, actions, media, onAttachmentError)
                    TranscriptItem.Divider -> NewMessagesDivider()
                    TranscriptItem.Start -> StartOfChannel(channel?.takeIf { !it.isDm }?.name)
                }
            }
        }
        if (view.loadingOlder) item(key = "older") { Box(Modifier.fillMaxWidth().height(48.dp)) { LoadingIndicator() } }
    }
}

@Composable
private fun StartOfChannel(name: String?) {
    Text(
        if (name != null) stringResource(R.string.messaging_start_channel, name) else stringResource(R.string.messaging_start_dm),
        style = ChannelSpec.quiet,
        color = HappyTheme.colors.textSecondary,
        modifier = Modifier.fillMaxWidth().padding(vertical = 16.dp).testTag(ChannelTags.START),
    )
}

@Composable
private fun NewMessagesDivider() {
    val red = MessagingHomeSpec.mention
    Row(Modifier.fillMaxWidth().padding(vertical = 10.dp).testTag(ChannelTags.DIVIDER), verticalAlignment = Alignment.CenterVertically) {
        HorizontalDivider(Modifier.weight(1f), color = red.copy(alpha = 0.6f))
        Text(stringResource(R.string.messaging_new_messages), style = ChannelSpec.divider, color = red, modifier = Modifier.padding(horizontal = 8.dp))
        HorizontalDivider(Modifier.weight(1f), color = red.copy(alpha = 0.6f))
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun MessageRow(
    item: TranscriptItem.Message,
    me: String?,
    admin: Boolean,
    people: Map<String, TeamUser>,
    nameOf: (String) -> String,
    actions: ChannelScreenActions,
    media: MessagingMediaAccess?,
    onAttachmentError: (Int) -> Unit,
    onEdit: (ChannelMessage) -> Unit,
) {
    val message = item.message
    val colors = HappyTheme.colors
    var menu by remember { mutableStateOf(false) }
    val haptics = LocalHapticFeedback.current
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    var confirmDelete by remember { mutableStateOf(false) }
    Box(Modifier.fillMaxWidth().testTag(ChannelTags.message(message.id))) {
        Run(
            authorId = message.authorUserId,
            author = if (item.own) stringResource(R.string.messaging_you) else nameOf(message.authorUserId),
            time = message.createdAt,
            runStart = item.runStart,
            own = item.own,
            people = people,
            modifier = Modifier.combinedClickable(
                onLongClick = {
                    haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                    menu = true
                },
                onClick = {},
            ),
        ) {
            if (message.deleted) {
                Text(stringResource(R.string.messaging_deleted), style = ChannelSpec.body.copy(fontStyle = FontStyle.Italic), color = colors.textSecondary)
            } else {
                if (message.text.isNotEmpty()) Text(mentionText(message.text, message.mentions, me, nameOf, edited = message.editedAt != null, editedWord = stringResource(R.string.messaging_edited)), style = ChannelSpec.body, color = colors.text)
                MessagingAttachments(message.id, message.attachments, media, onAttachmentError)
            }
        }
        HappyDropdownMenu(expanded = menu, onDismissRequest = { menu = false }, modifier = Modifier.testTag(ChannelTags.MESSAGE_MENU)) {
            if (!message.deleted && message.text.isNotEmpty()) {
                HappyMenuItem(stringResource(R.string.common_copy), { menu = false; scope.launch { clipboard.setClipEntry(ClipEntry(ClipData.newPlainText(null, message.text))) } }, Modifier.testTag(ChannelTags.MENU_COPY), leading = { Icon(Ionicon.CopyOutline, 20.dp, colors.text) })
            }
            if (!item.own) {
                HappyMenuItem(stringResource(R.string.messaging_mark_unread_here), { menu = false; actions.onMarkUnread(message) }, Modifier.testTag(ChannelTags.MENU_UNREAD), leading = { Icon(Ionicon.ChatbubbleEllipsesOutline, 20.dp, colors.text) })
            }
            if (item.own && !message.deleted) {
                HappyMenuItem(stringResource(R.string.messaging_edit), { menu = false; onEdit(message) }, Modifier.testTag(ChannelTags.MENU_EDIT), leading = { Icon(Ionicon.CreateOutline, 20.dp, colors.text) })
            }
            if ((item.own || admin) && !message.deleted) {
                HappyMenuItem(stringResource(R.string.messaging_delete), { menu = false; confirmDelete = true }, Modifier.testTag(ChannelTags.MENU_DELETE), destructive = true, leading = { Icon(Ionicon.TrashOutline, 20.dp, colors.textDestructive) })
            }
        }
    }
    if (confirmDelete) {
        com.slopus.happy.ui.components.HappyAlert(
            com.slopus.happy.ui.components.Alert(
                title = stringResource(R.string.messaging_delete_title),
                message = stringResource(R.string.messaging_delete_body),
                buttons = listOf(
                    com.slopus.happy.ui.components.AlertButton(stringResource(R.string.common_cancel)),
                    com.slopus.happy.ui.components.AlertButton(stringResource(R.string.common_delete), destructive = true) { actions.onDelete(message) },
                ),
            ),
        ) { confirmDelete = false }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun PendingRow(item: TranscriptItem.Pending, me: String?, people: Map<String, TeamUser>, nameOf: (String) -> String, actions: ChannelScreenActions, media: MessagingMediaAccess?, onAttachmentError: (Int) -> Unit) {
    val outgoing = item.outgoing
    val colors = HappyTheme.colors
    var menu by remember { mutableStateOf(false) }
    Box(Modifier.fillMaxWidth().testTag(ChannelTags.PENDING)) {
        Run(
            authorId = me.orEmpty(),
            author = stringResource(R.string.messaging_you),
            time = outgoing.createdAt,
            runStart = item.runStart,
            own = true,
            people = people,
            modifier = Modifier.combinedClickable(onClick = { if (outgoing.failed != null) menu = true }),
        ) {
            if (outgoing.text.isNotEmpty()) Text(mentionText(outgoing.text, outgoing.mentions, me, nameOf, edited = false, editedWord = ""), style = ChannelSpec.body, color = colors.text.copy(alpha = if (outgoing.failed == null) 0.55f else 1f))
            MessagingAttachments(outgoing.id, outgoing.attachments, media, onAttachmentError)
            Text(
                stringResource(if (outgoing.failed == null) R.string.messaging_sending else R.string.messaging_not_sent),
                style = ChannelSpec.quiet,
                color = if (outgoing.failed == null) colors.textSecondary else colors.textDestructive,
            )
        }
        HappyDropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
            HappyMenuItem(stringResource(R.string.common_retry), { menu = false; actions.onRetry(outgoing.id) })
            HappyMenuItem(stringResource(R.string.common_delete), { menu = false; actions.onDiscard(outgoing.id) }, destructive = true)
        }
    }
}

/** One message in its run: a run's first under the author's face, name and time; the reader's own on a faint ground. */
@Composable
private fun Run(
    authorId: String,
    author: String,
    time: Long,
    runStart: Boolean,
    own: Boolean,
    people: Map<String, TeamUser>,
    modifier: Modifier,
    body: @Composable () -> Unit,
) {
    val colors = HappyTheme.colors
    Row(Modifier.fillMaxWidth().padding(top = if (runStart) ChannelSpec.runGap else ChannelSpec.lineGap)) {
        Box(Modifier.width(ChannelSpec.face)) {
            if (runStart) Box(Modifier.testTag(ChannelTags.FACE)) { PersonFace(people[authorId], authorId, ChannelSpec.face) }
        }
        Spacer(Modifier.width(ChannelSpec.faceGap))
        Column(
            Modifier
                .weight(1f)
                .clip(RoundedCornerShape(ChannelSpec.ownRadius))
                .then(if (own) Modifier.background(colors.surfaceHigh) else Modifier)
                .then(modifier)
                .padding(horizontal = if (own) ChannelSpec.ownPadding else 0.dp, vertical = if (own) 4.dp else 0.dp),
        ) {
            if (runStart) {
                Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(author, style = ChannelSpec.author, color = if (own) colors.textLink else colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false).testTag(ChannelTags.AUTHOR))
                    Text(
                        android.text.format.DateUtils.formatSameDayTime(time, System.currentTimeMillis(), java.text.DateFormat.SHORT, java.text.DateFormat.SHORT).toString().takeIf { time > 0 } ?: "",
                        style = ChannelSpec.time,
                        color = colors.textSecondary,
                        maxLines = 1,
                    )
                }
            }
            body()
        }
    }
}

/**
 * [text] with each mention its author picked drawn as one: "@Name" of a
 * person in [mentions] (never one read out of the words), the reader's own
 * stronger, then "(edited)" when it was.
 */
internal fun mentionText(text: String, mentions: List<String>, me: String?, nameOf: (String) -> String, edited: Boolean, editedWord: String): AnnotatedString = buildAnnotatedString {
    val spans = mentions.flatMap { id ->
        val token = "@${nameOf(id)}"
        Regex(Regex.escape(token)).findAll(text).map { Triple(it.range.first, it.range.last + 1, id == me) }.toList()
    }.sortedBy { it.first }
    var at = 0
    for ((start, end, own) in spans) {
        if (start < at) continue
        append(text.substring(at, start))
        withStyle(
            if (own) SpanStyle(fontWeight = FontWeight.Bold, background = ChannelSpec.mentionOwnGround)
            else SpanStyle(fontWeight = FontWeight.SemiBold, color = Color(0xFF2BACCC), background = ChannelSpec.mentionOtherGround),
        ) { append(text.substring(start, end)) }
        at = end
    }
    append(text.substring(at))
    if (edited) withStyle(SpanStyle(color = Color(0xFF8E8E93), fontSize = ChannelSpec.quiet.fontSize)) { append(" $editedWord") }
}

/** The `@` word at the caret, without its `@`; null when the caret isn't in one. */
internal fun mentionQuery(value: TextFieldValue): String? {
    val caret = value.selection.start.takeIf { value.selection.collapsed } ?: return null
    val before = value.text.substring(0, caret)
    val at = before.lastIndexOf('@')
    if (at < 0 || (at > 0 && !before[at - 1].isWhitespace())) return null
    val query = before.substring(at + 1)
    return query.takeIf { it.length <= 40 && '\n' !in it && query.count { c -> c == ' ' } <= 2 }
}

/**
 * The composer: one field growing to five lines, then send. While a
 * message is being edited a line above says so, with ✕ to stop. An `@`
 * word offers up to five of [members] by name above the field; a pick
 * writes "@Name " and is what [onSend]'s mentions carry, for as long as
 * those words stay in the text.
 */
@Composable
private fun Composer(
    placeholder: String,
    members: List<String>,
    nameOf: (String) -> String,
    people: Map<String, TeamUser>,
    editing: ChannelMessage?,
    draftFiles: List<MessagingDraftFile>,
    pickers: MessagingPickers?,
    onRemoveAttachment: (String) -> Unit,
    onRetryAttachment: (String) -> Unit,
    onCancelEdit: () -> Unit,
    onSend: (String, List<String>) -> Boolean,
) {
    val colors = HappyTheme.colors
    var value by remember { mutableStateOf(TextFieldValue("")) }
    val picked = remember { mutableStateMapOf<String, String>() }
    LaunchedEffect(editing) {
        val message = editing
        if (message != null) {
            value = TextFieldValue(message.text, TextRange(message.text.length))
            picked.clear()
            message.mentions.forEach { picked[it] = nameOf(it) }
        } else {
            value = TextFieldValue("")
        }
    }
    BackHandler(enabled = editing != null, onBack = onCancelEdit)
    val query = mentionQuery(value)
    val offered = remember(query, members, people) {
        if (query == null) emptyList()
        else members.filter { nameOf(it).contains(query, ignoreCase = true) }.sortedBy { nameOf(it).lowercase() }.take(ChannelSpec.PICKER_MAX)
    }
    val ready = draftFiles.all { it.uploaded != null } && (value.text.isNotBlank() || draftFiles.isNotEmpty() || editing?.attachments?.isNotEmpty() == true)
    val send = {
        val text = value.text.trim()
        if (ready) {
            val mentions = picked.filter { (_, name) -> "@$name" in text }.keys.toList().take(MAX_MENTIONS)
            if (onSend(text, mentions)) {
                value = TextFieldValue("")
                picked.clear()
            }
        }
    }
    Column(Modifier.fillMaxWidth().background(colors.surface)) {
        MessagingUploadList(draftFiles, onRetryAttachment, onRemoveAttachment)
        if (offered.isNotEmpty()) {
            Column(
                Modifier
                    .contentMaxWidth(LocalWindowLayout.current)
                    .fillMaxWidth()
                    .padding(horizontal = ChannelSpec.side)
                    .clip(RoundedCornerShape(16.dp))
                    .background(colors.surfaceHigh)
                    .testTag(ChannelTags.MENTIONS),
            ) {
                offered.forEach { id ->
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .heightIn(min = 48.dp)
                            .combinedClickable(onClick = {
                                val caret = value.selection.start
                                val start = value.text.lastIndexOf('@', caret - 1)
                                val name = nameOf(id)
                                val inserted = "@$name "
                                val text = value.text.substring(0, start) + inserted + value.text.substring(caret)
                                value = TextFieldValue(text, TextRange(start + inserted.length))
                                picked[id] = name
                            })
                            .padding(horizontal = 12.dp)
                            .testTag(ChannelTags.mention(id)),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        PersonFace(people[id], id, 28.dp)
                        Text(nameOf(id), style = ChannelSpec.body, color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = 10.dp))
                    }
                }
            }
        }
        if (editing != null) {
            Row(
                Modifier.contentMaxWidth(LocalWindowLayout.current).fillMaxWidth().padding(start = ChannelSpec.side + 4.dp, end = 4.dp, top = 6.dp).testTag(ChannelTags.EDITING),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Ionicon.CreateOutline, 16.dp, colors.textSecondary)
                Text(stringResource(R.string.messaging_editing), style = ChannelSpec.quiet, color = colors.textSecondary, modifier = Modifier.padding(start = 6.dp).weight(1f))
                IconButton(onClick = onCancelEdit, modifier = Modifier.testTag(ChannelTags.EDIT_CANCEL)) {
                    Icon(Ionicon.Close, 18.dp, colors.textSecondary, contentDescription = stringResource(R.string.common_cancel))
                }
            }
        }
        Row(
            Modifier.contentMaxWidth(LocalWindowLayout.current).fillMaxWidth().padding(horizontal = ChannelSpec.side, vertical = 8.dp),
            verticalAlignment = Alignment.Bottom,
        ) {
            if (pickers != null) MessagingAttachButton(pickers, Modifier.padding(end = 4.dp))
            val style = ChannelSpec.body.copy(color = colors.input.text)
            BasicTextField(
                value = value,
                onValueChange = { value = it },
                textStyle = style,
                maxLines = 5,
                cursorBrush = SolidColor(colors.text),
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                modifier = Modifier.weight(1f).testTag(ChannelTags.FIELD),
                decorationBox = { inner ->
                    Box(
                        Modifier
                            .fillMaxWidth()
                            .heightIn(min = ChannelSpec.composerMin)
                            .clip(RoundedCornerShape(ChannelSpec.composerRadius))
                            .background(colors.input.background)
                            .padding(horizontal = 16.dp, vertical = 11.dp),
                        contentAlignment = Alignment.CenterStart,
                    ) {
                        if (value.text.isEmpty()) Text(placeholder, style = style.copy(color = colors.input.placeholder), maxLines = 1, overflow = TextOverflow.Ellipsis)
                        inner()
                    }
                },
            )
            Box(
                Modifier
                    .padding(start = 8.dp, bottom = (ChannelSpec.composerMin - ChannelSpec.send) / 2)
                    .size(ChannelSpec.send)
                    .clip(CircleShape)
                    .background(if (ready) colors.button.primaryBackground else colors.button.primaryDisabled)
                    .combinedClickable(enabled = ready, onClick = send)
                    .testTag(ChannelTags.SEND),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    if (editing != null) Ionicon.Checkmark else Ionicon.ArrowUp, 20.dp, colors.button.primaryTint,
                    contentDescription = stringResource(if (editing != null) R.string.common_save else R.string.messaging_send),
                )
            }
        }
    }
}
