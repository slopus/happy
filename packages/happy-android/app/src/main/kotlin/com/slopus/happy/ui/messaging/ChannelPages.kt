package com.slopus.happy.ui.messaging

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.messaging.Channel
import com.slopus.happy.messaging.ChannelChange
import com.slopus.happy.messaging.ChannelNames
import com.slopus.happy.messaging.ChannelRole
import com.slopus.happy.messaging.ChannelView
import com.slopus.happy.messaging.ChannelVisibility
import com.slopus.happy.messaging.NotifyLevel
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.components.HappySwitch
import com.slopus.happy.ui.components.HappyTextField
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.Item
import com.slopus.happy.ui.components.ItemGroup
import com.slopus.happy.ui.components.Screen
import com.slopus.happy.ui.components.StackHeader
import com.slopus.happy.ui.components.Toast
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle

object ChannelPagesTags {
    const val EDIT = "channelPages.edit"
    const val NAME = "channelPages.name"
    const val TOPIC = "channelPages.topic"
    const val PRIVATE = "channelPages.private"
    const val RECEIPTS = "channelPages.receipts"
    const val OPEN_AGENT = "channelPages.openAgent"
    const val PEOPLE = "channelPages.people"
    const val DONE = "channelPages.done"
    const val SEARCH = "channelPages.search"
    fun person(userId: String) = "channelPages.person.$userId"
    fun channel(id: String) = "channelPages.channel.$id"
    fun join(id: String) = "channelPages.join.$id"
    fun member(userId: String) = "channelPages.member.$userId"
    const val ADD_PEOPLE = "channelPages.addPeople"
    const val LEAVE = "channelPages.leave"
    const val ARCHIVE = "channelPages.archive"
    const val FOLLOW = "channelPages.follow"
    fun defaultNotify(level: NotifyLevel) = "channelPages.default.${level.wire}"
    fun notify(level: NotifyLevel) = "channelPages.notify.${level.wire}"
}

private val fieldStyle = happyTextStyle(fontSize = 17, lineHeight = 22)
private val fieldPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp)

/** A filled field in a card's column, the forms' one look. */
@Composable
internal fun FormField(value: String, onValueChange: (String) -> Unit, placeholder: String, tag: String, enabled: Boolean = true, words: Boolean = false, singleLine: Boolean = true) {
    Box(Modifier.contentMaxWidth(LocalWindowLayout.current).fillMaxWidth().padding(horizontal = 16.dp)) {
        HappyTextField(
            value = value,
            onValueChange = onValueChange,
            placeholder = placeholder,
            textStyle = fieldStyle,
            contentPadding = fieldPadding,
            minHeight = 48.dp,
            cornerRadius = 12.dp,
            singleLine = singleLine,
            enabled = enabled,
            keyboardOptions = KeyboardOptions(capitalization = if (words) KeyboardCapitalization.Sentences else KeyboardCapitalization.None, autoCorrectEnabled = words),
            modifier = Modifier.testTag(tag),
        )
    }
}

/** A field's label, as a card's header reads. */
@Composable
private fun FieldLabel(text: String) {
    Text(
        text,
        style = happyTextStyle(fontSize = 13, lineHeight = 18),
        color = HappyTheme.colors.grouped.sectionTitle,
        modifier = Modifier.contentMaxWidth(LocalWindowLayout.current).fillMaxWidth().padding(start = 32.dp, end = 32.dp, top = 20.dp, bottom = 8.dp),
    )
}

@Composable
private fun FieldFooter(text: String) {
    Text(
        text,
        style = happyTextStyle(fontSize = 13, lineHeight = 18),
        color = HappyTheme.colors.textSecondary,
        modifier = Modifier.contentMaxWidth(LocalWindowLayout.current).fillMaxWidth().padding(start = 32.dp, end = 32.dp, top = 6.dp),
    )
}

/** The bar's text action (Create, Start, Save), greyed out until it can go. */
@Composable
internal fun BarAction(label: String, enabled: Boolean, busy: Boolean, onClick: () -> Unit) {
    TextButton(onClick = onClick, enabled = enabled && !busy, modifier = Modifier.testTag(ChannelPagesTags.DONE)) {
        Text(label, style = happyTextStyle(fontSize = 17, lineHeight = 22, weight = androidx.compose.ui.text.font.FontWeight.SemiBold))
    }
}

/**
 * Create channel: its name (lower case, digits, `-` and `_`, turned so as
 * it is typed, shown after a `#`), an optional topic, Private, and the
 * people to start it with. Create in the bar.
 */
@Composable
fun CreateChannelScreen(
    people: List<TeamUser>,
    busy: Boolean,
    notice: String?,
    onNoticeClosed: () -> Unit,
    onCreate: (name: String, topic: String, visibility: ChannelVisibility, userIds: List<String>) -> Unit,
    onBack: () -> Unit,
) {
    var name by rememberSaveable { mutableStateOf("") }
    var topic by rememberSaveable { mutableStateOf("") }
    var private by rememberSaveable { mutableStateOf(false) }
    var picked by rememberSaveable { mutableStateOf(listOf<String>()) }
    var picking by rememberSaveable { mutableStateOf(false) }
    if (picking) {
        PeoplePickerScreen(
            title = stringResource(R.string.messaging_add_people),
            people = people,
            initial = picked,
            action = stringResource(R.string.messaging_add),
            onDone = { picked = it; picking = false },
            onBack = { picking = false },
        )
        return
    }
    Screen(
        header = {
            StackHeader(stringResource(R.string.messaging_create_channel), onBack) {
                BarAction(stringResource(R.string.common_create), ChannelNames.valid(name), busy) { onCreate(name, topic.trim(), if (private) ChannelVisibility.Private else ChannelVisibility.Public, picked) }
            }
        },
        avoidKeyboard = true,
    ) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
            FieldLabel(stringResource(R.string.messaging_name))
            FormField("#$name", { typed -> name = ChannelNames.normalize(typed.removePrefix("#")) }, "#", ChannelPagesTags.NAME, enabled = !busy)
            FieldFooter(stringResource(R.string.messaging_name_rules))
            FieldLabel(stringResource(R.string.messaging_topic))
            FormField(topic, { topic = it.take(ChannelNames.TOPIC_MAX) }, stringResource(R.string.messaging_topic_placeholder), ChannelPagesTags.TOPIC, enabled = !busy, words = true, singleLine = false)
            Spacer(Modifier.height(12.dp))
            ItemGroup(footer = stringResource(R.string.messaging_private_footer)) {
                Item(
                    title = stringResource(R.string.messaging_private),
                    icon = { Icon(Ionicon.LockClosedOutline, 24.dp, HappyTheme.colors.text) },
                    rightElement = { HappySwitch(private, { private = it }, label = stringResource(R.string.messaging_private)) },
                    onClick = { private = !private },
                    showChevron = false,
                    modifier = Modifier.testTag(ChannelPagesTags.PRIVATE),
                )
            }
            ItemGroup(title = stringResource(R.string.messaging_people)) {
                Item(
                    title = stringResource(R.string.messaging_add_people),
                    detail = picked.size.takeIf { it > 0 }?.toString(),
                    icon = { Icon(Ionicon.PersonAddOutline, 24.dp, HappyTheme.colors.text) },
                    onClick = { picking = true },
                    modifier = Modifier.testTag(ChannelPagesTags.PEOPLE),
                )
                picked.forEach { id ->
                    val user = people.firstOrNull { it.id == id }
                    Item(title = user?.name?.ifBlank { null } ?: stringResource(R.string.messaging_someone), icon = { PersonFace(user, id, 32.dp) }, showChevron = false)
                }
            }
            Spacer(Modifier.height(32.dp))
        }
        Toast(notice, onNoticeClosed)
    }
}

/**
 * People to pick, by name: a search field, then everyone who matches with
 * a check on those picked. [max] stops picking past it (a DM's eight
 * others) and says why. [extra] goes under the search (a share's message).
 */
@Composable
fun PeoplePickerScreen(
    title: String,
    people: List<TeamUser>,
    initial: List<String> = emptyList(),
    excluded: Set<String> = emptySet(),
    max: Int? = null,
    action: String,
    busy: Boolean = false,
    notice: String? = null,
    onNoticeClosed: () -> Unit = {},
    onDone: (List<String>) -> Unit,
    onBack: () -> Unit,
    extra: (@Composable () -> Unit)? = null,
) {
    var query by rememberSaveable { mutableStateOf("") }
    var picked by rememberSaveable { mutableStateOf(initial) }
    BackHandler(onBack = onBack)
    val someone = stringResource(R.string.messaging_someone)
    val shown = remember(people, excluded, query) {
        people.filter { it.id !in excluded && (query.isBlank() || it.name.contains(query.trim(), ignoreCase = true)) }
            .sortedBy { it.name.ifBlank { someone }.lowercase() }
    }
    Screen(
        header = {
            StackHeader(title, onBack) { BarAction(action, picked.isNotEmpty(), busy) { onDone(picked) } }
        },
        avoidKeyboard = true,
    ) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
            Spacer(Modifier.height(8.dp))
            FormField(query, { query = it }, stringResource(R.string.messaging_search_people), ChannelPagesTags.SEARCH, words = true)
            if (max != null) FieldFooter(stringResource(R.string.messaging_dm_limit))
            extra?.invoke()
            ItemGroup {
                if (shown.isEmpty()) {
                    Item(title = stringResource(R.string.messaging_no_people), titleColor = HappyTheme.colors.textSecondary, showChevron = false)
                }
                shown.forEach { user ->
                    val checked = user.id in picked
                    val full = max != null && picked.size >= max && !checked
                    Item(
                        title = user.name.ifBlank { someone },
                        subtitle = user.role,
                        icon = { PersonFace(user, user.id, 32.dp) },
                        rightElement = if (checked) ({ Icon(Ionicon.CheckmarkCircle, 24.dp, HappyTheme.colors.textLink) }) else null,
                        enabled = !full && !busy,
                        onClick = { picked = if (checked) picked - user.id else picked + user.id },
                        showChevron = false,
                        modifier = Modifier.testTag(ChannelPagesTags.person(user.id)),
                    )
                }
            }
            Spacer(Modifier.height(32.dp))
        }
        Toast(notice, onNoticeClosed)
    }
}

/** What Browse channels shows: the public channels the reader isn't in, or that they couldn't be read. */
@Immutable
sealed interface BrowseState {
    data object Loading : BrowseState
    data object Failed : BrowseState
    data class Loaded(val channels: List<Channel>) : BrowseState
}

/** Browse channels: every public channel the reader isn't in, by name, each with its topic and Join. */
@Composable
fun BrowseChannelsScreen(
    state: BrowseState,
    joining: String?,
    notice: String?,
    onNoticeClosed: () -> Unit,
    onJoin: (Channel) -> Unit,
    onRetry: () -> Unit,
    onBack: () -> Unit,
) {
    Screen(header = { StackHeader(stringResource(R.string.messaging_browse_channels), onBack) }) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
            Spacer(Modifier.height(8.dp))
            ItemGroup {
                when (state) {
                    BrowseState.Loading -> Item(title = stringResource(R.string.messaging_loading), loading = true, showChevron = false)
                    BrowseState.Failed -> Item(title = stringResource(R.string.messaging_error_failed), subtitle = stringResource(R.string.messaging_tap_to_retry), onClick = onRetry, showChevron = false)
                    is BrowseState.Loaded -> {
                        if (state.channels.isEmpty()) Item(title = stringResource(R.string.messaging_browse_empty), titleColor = HappyTheme.colors.textSecondary, showChevron = false)
                        state.channels.sortedBy { it.name.orEmpty() }.forEach { channel ->
                            Item(
                                title = "#${channel.name}",
                                subtitle = channel.topic.ifBlank { pluralStringResource(R.plurals.messaging_member_count, channel.memberCount, channel.memberCount) },
                                icon = { MarkTile { Text("#", style = MessagingHomeSpec.markGlyph, color = it) } },
                                rightElement = {
                                    TextButton(onClick = { onJoin(channel) }, enabled = joining == null, modifier = Modifier.testTag(ChannelPagesTags.join(channel.id))) {
                                        Text(stringResource(R.string.messaging_join))
                                    }
                                },
                                loading = joining == channel.id,
                                onClick = { if (joining == null) onJoin(channel) },
                                showChevron = false,
                                modifier = Modifier.testTag(ChannelPagesTags.channel(channel.id)),
                            )
                        }
                    }
                }
            }
        }
        Toast(notice, onNoticeClosed)
    }
}

/** What a channel's settings page does. */
@Stable
class ChannelSettingsActions(
    val onBack: () -> Unit = {},
    val onSave: (ChannelChange) -> Unit = {},
    val onNotify: (NotifyLevel?) -> Unit = {},
    val onAddPeople: () -> Unit = {},
    val onRemove: (userId: String) -> Unit = {},
    val onLeave: () -> Unit = {},
    val onArchive: () -> Unit = {},
    val onNoticeClosed: () -> Unit = {},
    /** The channel's read receipts switched on or off. */
    val onReceipts: (Boolean) -> Unit = {},
    /** Opens the reader's own @happy agent's conversation here ([ChannelView.ownAgentId]), by its ID. */
    val onOpenAgent: ((agentId: String) -> Unit)? = null,
)

/**
 * A channel's or DM's details: for an admin of a channel its name, topic
 * and Private, saved from the bar; how it notifies the reader; its people,
 * with Add people (a channel only) and, for an admin, removing one; then
 * Leave, and Archive for an admin. A DM is its people and notifications.
 * Above them all, once the reader has summoned their own @happy here, "Open
 * my Happy conversation" with Happy's face opens its agent conversation.
 */
@Composable
fun ChannelSettingsScreen(
    view: ChannelView,
    me: String?,
    people: Map<String, TeamUser>,
    busy: Boolean,
    notice: String?,
    actions: ChannelSettingsActions,
    serverOwner: Boolean = false,
    /** Edit in the bar, its name and picture: greyed for whoever may not; null for a DM and on a server without channel icons. */
    onEdit: (() -> Unit)? = null,
    /** Its read receipts as they apply to the reader (§5.4); the switch shows where they may change it. */
    receipts: com.slopus.happy.conversation.ReceiptPolicy? = null,
) {
    val channel = view.channel ?: return Screen(header = { StackHeader(stringResource(R.string.messaging_details), actions.onBack) }) {}
    val joined = view.joined
    val admin = joined?.membership?.isAdmin == true && !channel.isDm
    val defaultNotify = channel.defaultNotify?.takeUnless { channel.isDm }
    val inherited = defaultNotify != null && joined?.membership?.notifyInherited == true
    var name by rememberSaveable(channel.id) { mutableStateOf(channel.name.orEmpty()) }
    var topic by rememberSaveable(channel.id) { mutableStateOf(channel.topic) }
    LaunchedEffect(channel.name, channel.topic) {
        if (!busy) {
            name = channel.name.orEmpty()
            topic = channel.topic
        }
    }
    val changed = admin && ((name != channel.name && ChannelNames.valid(name)) || topic.trim() != channel.topic)
    var confirm by remember { mutableStateOf<Alert?>(null) }
    val someone = stringResource(R.string.messaging_someone)
    val leaveTitle = stringResource(R.string.messaging_leave_title, channel.name.orEmpty())
    val leaveBody = stringResource(if (channel.isPrivate) R.string.messaging_leave_private_body else R.string.messaging_leave_public_body)
    val archiveTitle = stringResource(R.string.messaging_archive_title, channel.name.orEmpty())
    val archiveBody = stringResource(R.string.messaging_archive_body)
    val leaveWord = stringResource(R.string.messaging_leave)
    val archiveWord = stringResource(R.string.messaging_archive)
    val cancel = stringResource(R.string.common_cancel)
    Screen(
        header = {
            StackHeader(stringResource(if (channel.isDm) R.string.messaging_details else R.string.messaging_settings_title), actions.onBack) {
                if (onEdit != null && !channel.isDm) {
                    com.slopus.happy.ui.connection.BarIconButton(
                        Ionicon.CreateOutline, stringResource(R.string.entity_icon_edit), onEdit, Modifier.testTag(ChannelPagesTags.EDIT),
                        enabled = channel.canEdit ?: (serverOwner || admin),
                    )
                }
                // A channel or DM is shared by its Surface link (`surfaces/<id>`), as on every client.
                com.slopus.happy.ui.shares.ShareButton(
                    com.slopus.happy.ui.shares.Shareable(
                        com.slopus.happy.agent.HappyLink.Reference(com.slopus.happy.agent.HappyReferenceKind.Surface, channel.id),
                        channel.name?.takeIf { it.isNotBlank() }?.let { "#$it" } ?: stringResource(R.string.share_kind_dm),
                    ),
                )
                if (admin) {
                    BarAction(stringResource(R.string.common_save), changed, busy) {
                        actions.onSave(ChannelChange(name = name.takeIf { it != channel.name }, topic = topic.trim().takeIf { it != channel.topic }))
                    }
                }
            }
        },
        avoidKeyboard = true,
    ) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
            // Their own @happy here, once they have summoned it: the agent conversation it works in.
            val agentId = view.ownAgentId
            val openAgent = actions.onOpenAgent
            if (agentId != null && openAgent != null) {
                ItemGroup {
                    Item(
                        title = stringResource(R.string.messaging_open_my_agent, LocalChannelAgent.current.name),
                        icon = { ChannelAgentFace(32.dp) },
                        onClick = { openAgent(agentId) },
                        modifier = Modifier.testTag(ChannelPagesTags.OPEN_AGENT),
                    )
                }
            }
            if (!channel.isDm) {
                if (admin) {
                    FieldLabel(stringResource(R.string.messaging_name))
                    FormField("#$name", { typed -> name = ChannelNames.normalize(typed.removePrefix("#")) }, "#", ChannelPagesTags.NAME, enabled = !busy)
                    FieldLabel(stringResource(R.string.messaging_topic))
                    FormField(topic, { topic = it.take(ChannelNames.TOPIC_MAX) }, stringResource(R.string.messaging_topic_placeholder), ChannelPagesTags.TOPIC, enabled = !busy, words = true, singleLine = false)
                    Spacer(Modifier.height(12.dp))
                    ItemGroup(footer = stringResource(R.string.messaging_private_footer)) {
                        Item(
                            title = stringResource(R.string.messaging_private),
                            icon = { Icon(Ionicon.LockClosedOutline, 24.dp, HappyTheme.colors.text) },
                            rightElement = {
                                HappySwitch(channel.isPrivate, { private -> actions.onSave(ChannelChange(visibility = if (private) ChannelVisibility.Private else ChannelVisibility.Public)) }, enabled = !busy, label = stringResource(R.string.messaging_private))
                            },
                            showChevron = false,
                            modifier = Modifier.testTag(ChannelPagesTags.PRIVATE),
                        )
                    }
                } else {
                    ItemGroup {
                        Item(title = "#${channel.name}", subtitle = channel.topic.ifBlank { null }, subtitleLines = 4, icon = {
                            val own = channel.icon
                            if (own != null) com.slopus.happy.ui.connection.EntityIconMark(own, com.slopus.happy.ui.connection.AgentHomeSpec.mark)
                            else MarkTile { if (channel.isPrivate) Icon(Ionicon.LockClosedOutline, 18.dp, it) else Text("#", style = MessagingHomeSpec.markGlyph, color = it) }
                        }, showChevron = false)
                    }
                }
            }
            if (defaultNotify != null && (admin || serverOwner)) {
                ItemGroup(title = stringResource(R.string.messaging_channel_default)) {
                    NotifyLevel.entries.forEach { level ->
                        val current = level == defaultNotify
                        Item(
                            title = notifyWords(level),
                            rightElement = if (current) ({ Icon(Ionicon.Checkmark, 22.dp, HappyTheme.colors.textLink) }) else null,
                            onClick = { if (!current && !busy) actions.onSave(ChannelChange(defaultNotify = level)) },
                            showChevron = false,
                            modifier = Modifier.testTag(ChannelPagesTags.defaultNotify(level)),
                        )
                    }
                }
            }
            ItemGroup(title = stringResource(if (defaultNotify != null) R.string.messaging_my_notifications else R.string.messaging_notifications)) {
                if (defaultNotify != null) {
                    Item(
                        title = stringResource(R.string.messaging_follow_default),
                        subtitle = notifyWords(defaultNotify),
                        rightElement = if (inherited) ({ Icon(Ionicon.Checkmark, 22.dp, HappyTheme.colors.textLink) }) else null,
                        onClick = { if (!inherited && !busy) actions.onNotify(null) },
                        showChevron = false,
                        modifier = Modifier.testTag(ChannelPagesTags.FOLLOW),
                    )
                }
                NotifyLevel.entries.forEach { level ->
                    val current = !inherited && joined?.membership?.notify == level
                    Item(
                        title = notifyWords(level),
                        rightElement = if (current) ({ Icon(Ionicon.Checkmark, 22.dp, HappyTheme.colors.textLink) }) else null,
                        onClick = { if (!current && !busy) actions.onNotify(level) },
                        showChevron = false,
                        modifier = Modifier.testTag(ChannelPagesTags.notify(level)),
                    )
                }
            }
            receipts?.takeIf { it.canChange }?.let { policy ->
                val title = stringResource(R.string.receipts_conversation)
                ItemGroup(footer = stringResource(R.string.receipts_conversation_footer)) {
                    Item(
                        title = title,
                        icon = { Icon(Ionicon.CheckmarkDoneOutline, 24.dp, HappyTheme.colors.text) },
                        rightElement = { HappySwitch(policy.conversation, actions.onReceipts, enabled = !busy, label = title) },
                        onClick = { if (!busy) actions.onReceipts(!policy.conversation) },
                        showChevron = false,
                        modifier = Modifier.testTag(ChannelPagesTags.RECEIPTS),
                    )
                }
            }
            val members = view.members.sortedWith(compareBy({ it.role != ChannelRole.Admin }, { (people[it.userId]?.name ?: someone).lowercase() }))
            ItemGroup(title = pluralStringResource(R.plurals.messaging_member_count, maxOf(members.size, channel.memberCount), maxOf(members.size, channel.memberCount))) {
                if (!channel.isDm) {
                    Item(
                        title = stringResource(R.string.messaging_add_people),
                        icon = { Icon(Ionicon.PersonAddOutline, 24.dp, HappyTheme.colors.text) },
                        onClick = actions.onAddPeople,
                        modifier = Modifier.testTag(ChannelPagesTags.ADD_PEOPLE),
                    )
                }
                members.forEach { member ->
                    val user = people[member.userId]
                    val removable = admin && member.userId != me
                    val removeTitle = stringResource(R.string.messaging_remove_member)
                    val shownName = if (member.userId == me) stringResource(R.string.messaging_you) else user?.name?.ifBlank { null } ?: someone
                    Item(
                        title = shownName,
                        detail = if (member.role == ChannelRole.Admin && !channel.isDm) stringResource(R.string.messaging_admin) else null,
                        icon = { PersonFace(user, member.userId, 32.dp) },
                        onClick = if (removable) ({
                            confirm = Alert(removeTitle, shownName, listOf(AlertButton(cancel), AlertButton(removeTitle, destructive = true) { actions.onRemove(member.userId) }))
                        }) else null,
                        showChevron = false,
                        modifier = Modifier.testTag(ChannelPagesTags.member(member.userId)),
                    )
                }
            }
            com.slopus.happy.ui.feedback.detailsFeedback()?.let { feedback ->
                ItemGroup {
                    Item(
                        title = stringResource(R.string.feedback_title),
                        icon = { Icon(com.slopus.happy.ui.components.Octicon.Megaphone, 24.dp, HappyTheme.colors.text) },
                        onClick = feedback,
                        showChevron = false,
                        modifier = Modifier.testTag(com.slopus.happy.ui.feedback.FeedbackTags.ROW),
                    )
                }
            }
            if (!channel.isDm) {
                ItemGroup {
                    Item(
                        title = leaveWord,
                        destructive = true,
                        icon = { Icon(Ionicon.ExitOutline, 24.dp, HappyTheme.colors.textDestructive) },
                        onClick = { confirm = Alert(leaveTitle, leaveBody, listOf(AlertButton(cancel), AlertButton(leaveWord, destructive = true, onClick = actions.onLeave))) },
                        showChevron = false,
                        modifier = Modifier.testTag(ChannelPagesTags.LEAVE),
                    )
                    if (admin) {
                        Item(
                            title = archiveWord,
                            destructive = true,
                            icon = { Icon(Ionicon.ArchiveOutline, 24.dp, HappyTheme.colors.textDestructive) },
                            onClick = { confirm = Alert(archiveTitle, archiveBody, listOf(AlertButton(cancel), AlertButton(archiveWord, destructive = true, onClick = actions.onArchive))) },
                            showChevron = false,
                            modifier = Modifier.testTag(ChannelPagesTags.ARCHIVE),
                        )
                    }
                }
            }
            Spacer(Modifier.height(32.dp))
        }
        Toast(notice, actions.onNoticeClosed)
    }
    confirm?.let { alert -> HappyAlert(alert) { confirm = null } }
}
