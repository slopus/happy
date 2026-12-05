package com.slopus.happy.ui.messaging

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.attachments.AttachmentPreview
import com.slopus.happy.messaging.ChannelMessage
import com.slopus.happy.messaging.MessagingDraftFile
import com.slopus.happy.messaging.ChannelView
import com.slopus.happy.ui.components.HeaderTags
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.LoadingIndicator
import com.slopus.happy.ui.components.Screen
import com.slopus.happy.ui.components.StatePage
import com.slopus.happy.ui.components.Toast
import com.slopus.happy.ui.components.TopBar
import com.slopus.happy.ui.components.rememberGlassSource
import com.slopus.happy.ui.conversation.keyboardPadding
import com.slopus.happy.ui.conversation.rememberKeyboardLift
import com.slopus.happy.ui.conversation.riding
import com.slopus.happy.ui.chat.LocalMessageLift
import com.slopus.happy.ui.chat.MessageLift
import com.slopus.happy.ui.chat.MessageLiftOverlay
import com.slopus.happy.ui.chat.MessageLiftSpec
import com.slopus.happy.ui.chat.liftBackdrop
import com.slopus.happy.ui.chat.liftClear
import com.slopus.happy.ui.chat.userMessageBubblePalette
import com.slopus.happy.ui.conversation.ConversationJump
import com.slopus.happy.ui.conversation.ProsePalette
import com.slopus.happy.ui.conversation.SendFlight
import com.slopus.happy.ui.conversation.SendFlightOverlay
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.tablet.BackOrSidebarToggle
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle

object ChannelTags {
    const val TRANSCRIPT = "channel.transcript"
    const val TITLE = "channel.title"
    const val SUBTITLE = "channel.subtitle"
    const val DETAILS = "channel.details"
    const val FIELD = com.slopus.happy.ui.conversation.ConversationComposerTags.INPUT
    const val SEND = com.slopus.happy.ui.conversation.ConversationComposerTags.PRIMARY
    const val DIVIDER = "channel.divider"
    const val EDITING = "channel.editing"
    const val EDIT_CANCEL = "channel.editCancel"
    const val MENTIONS = com.slopus.happy.ui.autocomplete.AutocompleteTags.LIST
    fun message(id: String) = "channel.message.$id"
    const val FACE = "channel.face"
    const val MENU_EDIT = "channel.menu.edit"
    const val MENU_DELETE = "channel.menu.delete"
    const val MENU_UNREAD = "channel.menu.unread"
    const val START = "channel.start"
}

/**
 * Channel header and editing banner. The messages and composer use the shared chat styles.
 */
object ChannelSpec {
    val quiet = happyTextStyle(fontSize = 13, lineHeight = 18)
    val subtitle = happyTextStyle(fontSize = 13, lineHeight = 16)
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
    draftText: String? = null,
    onDraftChange: (String) -> Unit = {},
    onAddAttachments: ((List<AttachmentPreview>) -> Unit)? = null,
    onPasteAttachments: ((List<android.net.Uri>) -> Unit)? = null,
    media: MessagingMediaAccess? = null,
    onRemoveAttachment: (String) -> Unit = {},
    onRetryAttachment: (String) -> Unit = {},
    onSendAttached: (String, List<String>) -> Boolean = { _, _ -> false },
    onAttachmentError: (Int) -> Unit = {},
    bubbleColor: String? = null,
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
    var editingId by rememberSaveable(view.channel?.id) { mutableStateOf<String?>(null) }
    val editing = view.messages.firstOrNull { it.id == editingId && !it.deleted }
    val keyboard = rememberKeyboardLift()
    val glass = rememberGlassSource(colors.surface)
    val lift = remember { MessageLift() }
    val blur = with(LocalDensity.current) { MessageLiftSpec.blur.toPx() }
    val flight = remember { SendFlight() }
    val bubble = userMessageBubblePalette(bubbleColor, colors.dark)

    Box(Modifier.fillMaxSize()) {
    CompositionLocalProvider(LocalMessageLift provides lift) {
    Screen(
        header = { ChannelHeader(title, subtitle, dmPeople.takeIf { channel?.isDm == true }, people, actions) },
        avoidKeyboard = false,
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
            else -> Column(Modifier.fillMaxSize().riding(keyboard).keyboardPadding(keyboard)) {
                Box(Modifier.weight(1f).fillMaxWidth().liftBackdrop(lift, blur)) {
                    ChannelTranscript(view, me, people, nameOf, listState, actions, Modifier.fillMaxSize(), media, onAttachmentError, glass, keyboard, flight, bubble) { editingId = it.id }
                    ConversationJump(listState, activity = null, dock = 0.dp)
                }
                val placeholder = when {
                    channel == null -> ""
                    channel.isDm -> stringResource(R.string.messaging_message_dm_placeholder, title)
                    else -> stringResource(R.string.messaging_message_placeholder, channel.name.orEmpty())
                }
                ChannelComposerDock(
                    modifier = Modifier.liftClear(lift),
                    placeholder = placeholder,
                    members = view.members.map { it.userId }.filter { it != me },
                    people = people,
                    glass = glass,
                    flight = flight,
                    editing = editing,
                    draftText = draftText,
                    onDraftChange = onDraftChange,
                    draftFiles = draftFiles,
                    onAddAttachments = onAddAttachments,
                    onPasteAttachments = onPasteAttachments,
                    onRemoveAttachment = onRemoveAttachment,
                    onRetryAttachment = onRetryAttachment,
                    onCancelEdit = { editingId = null },
                    onSend = { text, mentions ->
                        val edited = editing
                        if (edited != null) {
                            actions.onEdit(edited, text, mentions)
                            editingId = null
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
    SendFlightOverlay(flight, bubble, remember(colors) { ProsePalette.of(colors) })
    MessageLiftOverlay(lift)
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
