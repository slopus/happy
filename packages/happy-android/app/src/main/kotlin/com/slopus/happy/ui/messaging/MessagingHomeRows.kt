package com.slopus.happy.ui.messaging

import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentFeedSection
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.messaging.NotifyLevel
import com.slopus.happy.ui.components.HappyDropdownMenu
import com.slopus.happy.ui.components.HappyMenuItem
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.StatusDot
import com.slopus.happy.ui.connection.AgentHomeSpec
import com.slopus.happy.ui.connection.AgentHomeTags
import com.slopus.happy.ui.connection.PersonMark
import com.slopus.happy.ui.connection.RowTile
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle

object MessagingTags {
    const val BADGE = "messaging.badge"
    const val MENU = "messaging.menu"
    const val MARK_READ = "messaging.menu.read"
    const val MARK_UNREAD = "messaging.menu.unread"
    const val LEAVE = "messaging.menu.leave"
    const val HIDE = "messaging.menu.hide"
    const val FOLLOW = "messaging.menu.follow"
    const val NOTIFICATIONS = "messaging.menu.notifications"
    const val ICON_EDIT = "messaging.menu.icon.edit"
    fun notify(level: NotifyLevel) = "messaging.menu.notify.${level.wire}"
}

/**
 * Home's Channels and Direct messages (desktop's sidebar sections): each
 * under its title, in home's cards, its rows home's own 48 at the default
 * font scale, so an unread count arriving moves nothing.
 */
object MessagingHomeSpec {
    /** The count's capsule: 20 high, at least round, 6 in. */
    val badgeHeight = 20.dp
    val badgePadding = 6.dp
    val badgeText = happyTextStyle(fontSize = 12, lineHeight = 16, weight = FontWeight.SemiBold)
    /** The mark's glyph: `#` as text, the lock as an icon, both the tile's 18. */
    val markGlyph = happyTextStyle(fontSize = 18, lineHeight = 22, weight = FontWeight.SemiBold)
    /** Red for a mention's capsule and for the marked-unread dot. */
    val mention = Color(0xFFE5484D)
    /** How much of its ink the title of a row with nothing unread has. */
    const val READ = 0.82f
    /** Over 99, a count reads "99+". */
    const val MAX_SHOWN = 99

    fun count(n: Int): String = if (n > MAX_SHOWN) "$MAX_SHOWN+" else n.toString()
}

/** What home's messaging rows do; null on a server without Happy Messaging. */
@Stable
class MessagingRowActions(
    val onOpen: (channelId: String) -> Unit,
    val onCreate: () -> Unit,
    val onBrowse: () -> Unit,
    val onNewDm: () -> Unit,
    val onMarkRead: (channelId: String) -> Unit,
    val onMarkUnread: (channelId: String) -> Unit,
    val onLeave: (channelId: String) -> Unit,
    val onNotify: (channelId: String, NotifyLevel?) -> Unit,
    /** `messaging.channels.create`: the person may make channels. */
    val canCreate: Boolean = true,
    /** Hide from sidebar, as desktop: until its next message. */
    val onHide: (channelId: String) -> Unit = {},
    /**
     * Edit name and icon… for a channel (not a DM), where the server keeps icons and the person is
     * a server owner ([owner]) or the channel's admin; null where it keeps none.
     */
    val onEditIcon: ((channelId: String, name: String) -> Unit)? = null,
    val owner: Boolean = false,
) {
    /** Whether [row]'s Edit is offered at all, and whether it is the person's: the server's `canEdit`, else a server owner's or the channel's admin's. */
    fun editable(row: AgentFeedRow.Channel): Boolean? = if (onEditIcon == null) null else row.canEdit ?: (owner || row.admin)

    /** [row]'s Edit as a tile's hold offers it, called [title]. */
    fun edit(row: AgentFeedRow.Channel, title: String): com.slopus.happy.ui.connection.HoldAction? = editable(row)?.let { editable ->
        com.slopus.happy.ui.connection.HoldAction(title, Ionicon.CreateOutline, enabled = editable) { onEditIcon?.invoke(row.channelId, row.name) }
    }

    /** These actions with [also] told of every channel or DM opened. */
    fun withOpen(also: (channelId: String) -> Unit) = MessagingRowActions(
        { channelId -> also(channelId); onOpen(channelId) },
        onCreate, onBrowse, onNewDm, onMarkRead, onMarkUnread, onLeave, onNotify, canCreate, onHide, onEditIcon, owner,
    )
}

/** A channel's row: `#` (a lock when private) in the mark's lane, its name, and its unread count or dot. */
@Composable
fun ChannelHomeRow(row: AgentFeedRow.Channel, actions: MessagingRowActions?) {
    MessagingRow(
        channelId = row.channelId,
        title = row.name,
        unread = row.unread,
        mentions = row.mentions,
        marked = row.marked,
        notify = row.notify,
        defaultNotify = row.defaultNotify,
        inherited = row.notifyInherited,
        dm = false,
        actions = actions,
        // Greyed, never hidden, for whoever may not change it: a channel's admins and the server's owners may.
        icon = actions?.editable(row)?.let { ChannelIconMenu(row.name, editable = it) },
        mark = { ChannelMark(row) },
    )
}

/** A channel's mark on home and in the chat picker: its own icon, else `#`, a lock when private. */
@Composable
internal fun ChannelMark(row: AgentFeedRow.Channel) {
    val icon = row.icon
    if (icon != null) com.slopus.happy.ui.connection.EntityIconMark(icon, AgentHomeSpec.mark)
    else MarkTile {
        if (row.private) Icon(Ionicon.LockClosedOutline, AgentHomeSpec.tileGlyph, it, contentDescription = stringResource(R.string.messaging_private_channel))
        else Text("#", style = MessagingHomeSpec.markGlyph, color = it, textAlign = TextAlign.Center)
    }
}

/** A direct message's: the other person's face, or the people glyph. */
@Composable
internal fun DirectMessageMark(row: AgentFeedRow.DirectMessage) {
    val first = row.people.firstOrNull()
    if (first == null || row.people.size > 2) MarkTile { Icon(Ionicon.PeopleOutline, AgentHomeSpec.tileGlyph, it) }
    else PersonMark(first.id, first.photo, AgentHomeSpec.mark)
}

/** What a channel's hold offers of its icon: its [name], for a refusal, and whether it has one to remove. */
private data class ChannelIconMenu(val name: String, val editable: Boolean = true)

/** A DM's row: the first other person's face, everyone's names. */
@Composable
fun DirectMessageHomeRow(row: AgentFeedRow.DirectMessage, actions: MessagingRowActions?) {
    MessagingRow(
        channelId = row.channelId,
        title = dmTitle(row.people),
        unread = row.unread,
        mentions = row.mentions,
        marked = row.marked,
        notify = row.notify,
        dm = true,
        actions = actions,
        mark = { DirectMessageMark(row) },
    )
}

/** The names a DM goes by: everyone in it but the reader, in their order. */
@Composable
fun dmTitle(people: List<TeamUser>): String {
    val someone = stringResource(R.string.messaging_someone)
    return people.joinToString(", ") { it.name.ifBlank { someone } }.ifEmpty { stringResource(R.string.messaging_you) }
}

/**
 * One channel or DM: its [mark], its [title] cut where it runs out of room,
 * bold while unread, then the count's capsule (red once the reader is
 * mentioned) or, marked unread with no count, a red dot. A tap opens
 * it; a hold offers mark read or unread, notifications and leaving.
 */
@Composable
private fun MessagingRow(
    channelId: String,
    title: String,
    unread: Int,
    mentions: Int,
    marked: Boolean,
    notify: NotifyLevel,
    defaultNotify: NotifyLevel? = null,
    inherited: Boolean = false,
    dm: Boolean,
    actions: MessagingRowActions?,
    icon: ChannelIconMenu? = null,
    mark: @Composable () -> Unit,
) {
    var menu by remember { mutableStateOf(false) }
    val haptics = LocalHapticFeedback.current
    // In the new sidebar the hold leads with where the row stands; carrying it closes the menu.
    val layout = com.slopus.happy.ui.connection.LocalHomeLayout.current
    if (layout != null) androidx.compose.runtime.LaunchedEffect(layout, layout.carried) { menu = false }
    val isUnread = unread > 0 || marked
    val state = when {
        mentions > 0 -> pluralStringResource(R.plurals.messaging_mention_count, mentions, mentions)
        unread > 0 -> pluralStringResource(R.plurals.messaging_unread_count, unread, unread)
        marked -> stringResource(R.string.messaging_marked_unread)
        else -> null
    }
    Box(Modifier.fillMaxSize()) {
        Row(
            modifier = Modifier
                .fillMaxSize()
                .combinedClickable(
                    role = Role.Button,
                    onLongClick = actions?.let {
                        {
                            haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                            menu = true
                        }
                    },
                ) { actions?.onOpen?.invoke(channelId) }
                .then(if (state != null) Modifier.semantics { stateDescription = state } else Modifier)
                .padding(start = AgentHomeSpec.markInset, end = AgentHomeSpec.paddingEnd),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.size(AgentHomeSpec.mark).testTag(AgentHomeTags.ROW_MARK), contentAlignment = Alignment.Center) { mark() }
            Text(
                title,
                style = if (isUnread) AgentHomeSpec.title.copy(fontWeight = FontWeight.SemiBold) else AgentHomeSpec.title,
                color = if (isUnread) HappyTheme.colors.text else HappyTheme.colors.text.copy(alpha = MessagingHomeSpec.READ),
                maxLines = 1,
                softWrap = false,
                overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
                modifier = Modifier
                    .padding(start = AgentHomeSpec.markGap)
                    .weight(1f)
                    .wrapContentHeight(unbounded = true)
                    .testTag(AgentHomeTags.ROW_TITLE),
            )
            when {
                unread > 0 -> UnreadBadge(unread, mentions > 0, Modifier.padding(start = AgentHomeSpec.statusGap))
                marked -> Box(Modifier.padding(start = AgentHomeSpec.statusGap).size(AgentHomeSpec.statusSlot).testTag(AgentHomeTags.ROW_STATUS), contentAlignment = Alignment.Center) {
                    StatusDot(MessagingHomeSpec.mention, size = AgentHomeSpec.dot, modifier = Modifier.testTag(AgentHomeTags.ROW_DOT))
                }
            }
        }
        if (actions != null) {
            val layoutActions = remember(menu, layout) { if (menu) layout?.holdActions(if (dm) "dm-$channelId" else "channel-$channelId").orEmpty() else emptyList() }
            ChannelMenu(menu, { menu = false }, channelId, isUnread, notify, defaultNotify, inherited, dm, actions, layoutActions, icon)
        }
    }
}

/** How many are unread, "99+" past 99: quiet, or red when the reader is among those named. */
@Composable
fun UnreadBadge(unread: Int, mentioned: Boolean, modifier: Modifier = Modifier, at: Boolean = false) {
    val colors = HappyTheme.colors
    val ground = if (mentioned) MessagingHomeSpec.mention else colors.text.copy(alpha = if (colors.dark) 0.22f else 0.12f)
    val ink = if (mentioned) Color.White else colors.text
    Box(
        modifier = modifier
            .testTag(MessagingTags.BADGE)
            // The row says how many, in words.
            .clearAndSetSemantics {}
            .heightIn(min = MessagingHomeSpec.badgeHeight)
            .widthIn(min = MessagingHomeSpec.badgeHeight)
            .clip(RoundedCornerShape(50))
            .background(ground)
            .padding(horizontal = MessagingHomeSpec.badgePadding),
        contentAlignment = Alignment.Center,
    ) {
        Text((if (at) "@" else "") + MessagingHomeSpec.count(unread), style = MessagingHomeSpec.badgeText, color = ink, maxLines = 1)
    }
}

/** A row's hold: mark read or unread, how it notifies (checked where it stands), hide from sidebar, and, for a channel, leave. */
@Composable
private fun ChannelMenu(
    expanded: Boolean,
    onDismiss: () -> Unit,
    channelId: String,
    unread: Boolean,
    notify: NotifyLevel,
    defaultNotify: NotifyLevel? = null,
    inherited: Boolean = false,
    dm: Boolean,
    actions: MessagingRowActions,
    /** The new sidebar's Pin, Unpin and Remove from sidebar, first. */
    layoutActions: List<com.slopus.happy.ui.connection.HoldAction> = emptyList(),
    /** Edit name and icon…; null where it isn't offered. */
    icon: ChannelIconMenu? = null,
) {
    var levels by remember { mutableStateOf(false) }
    val close = {
        levels = false
        onDismiss()
    }
    val colors = HappyTheme.colors
    HappyDropdownMenu(expanded = expanded, onDismissRequest = close, modifier = Modifier.testTag(MessagingTags.MENU)) {
        if (!levels) {
            for (action in layoutActions) {
                HappyMenuItem(action.title, { close(); action.run() }, leading = { Icon(action.icon, 20.dp, if (action.enabled) colors.text else colors.textSecondary) }, enabled = action.enabled)
            }
            if (unread) {
                HappyMenuItem(stringResource(R.string.messaging_mark_read), { close(); actions.onMarkRead(channelId) }, Modifier.testTag(MessagingTags.MARK_READ), leading = { Icon(Ionicon.CheckmarkDoneOutline, 20.dp, colors.text) })
            } else {
                HappyMenuItem(stringResource(R.string.messaging_mark_unread), { close(); actions.onMarkUnread(channelId) }, Modifier.testTag(MessagingTags.MARK_UNREAD), leading = { Icon(Ionicon.ChatbubbleEllipsesOutline, 20.dp, colors.text) })
            }
            HappyMenuItem(
                stringResource(R.string.messaging_notifications),
                { levels = true },
                Modifier.testTag(MessagingTags.NOTIFICATIONS),
                supporting = notifyWords(notify),
                leading = { Icon(Ionicon.NotificationsOutline, 20.dp, colors.text) },
            )
            if (icon != null) actions.onEditIcon?.let { edit ->
                HappyMenuItem(
                    stringResource(R.string.entity_icon_edit), { close(); edit(channelId, icon.name) }, Modifier.testTag(MessagingTags.ICON_EDIT),
                    leading = { Icon(Ionicon.CreateOutline, 20.dp, if (icon.editable) colors.text else colors.textSecondary) }, enabled = icon.editable,
                )
            }
            HappyMenuItem(stringResource(R.string.messaging_hide), { close(); actions.onHide(channelId) }, Modifier.testTag(MessagingTags.HIDE), leading = { Icon(Ionicon.EyeOffOutline, 20.dp, colors.text) })
            if (!dm) {
                HappyMenuItem(stringResource(R.string.messaging_leave), { close(); actions.onLeave(channelId) }, Modifier.testTag(MessagingTags.LEAVE), destructive = true, leading = { Icon(Ionicon.ExitOutline, 20.dp, colors.textDestructive) })
            }
        } else {
            if (defaultNotify != null) {
                HappyMenuItem(
                    stringResource(R.string.messaging_follow_default),
                    { close(); if (!inherited) actions.onNotify(channelId, null) },
                    Modifier.testTag(MessagingTags.FOLLOW),
                    supporting = notifyWords(defaultNotify),
                    selected = inherited,
                    trailing = if (inherited) ({ Icon(Ionicon.Checkmark, 20.dp, colors.text) }) else null,
                )
            }
            NotifyLevel.entries.forEach { level ->
                val current = level == notify && !inherited
                HappyMenuItem(
                    notifyWords(level),
                    { close(); if (!current) actions.onNotify(channelId, level) },
                    Modifier.testTag(MessagingTags.notify(level)),
                    selected = current,
                    trailing = if (current) ({ Icon(Ionicon.Checkmark, 20.dp, colors.text) }) else null,
                )
            }
        }
    }
}

@Composable
fun notifyWords(level: NotifyLevel): String = stringResource(
    when (level) {
        NotifyLevel.All -> R.string.messaging_notify_all
        NotifyLevel.Mentions -> R.string.messaging_notify_mentions
        NotifyLevel.None -> R.string.messaging_notify_none
    },
)

/** Home's mark tile: the glyph [content] draws in the tile's ink, on its fill. */
@Composable
internal fun MarkTile(tile: RowTile = RowTile.Blue, size: Dp = AgentHomeSpec.mark, content: @Composable (Color) -> Unit) {
    val dark = HappyTheme.colors.dark
    Box(
        Modifier.size(size).clip(RoundedCornerShape(AgentHomeSpec.tileRadius)).background(tile.fill(dark)),
        contentAlignment = Alignment.Center,
    ) { content(tile.ink(dark)) }
}

/** A person's face, or a placeholder for one not known yet. */
@Composable
internal fun PersonFace(user: TeamUser?, userId: String, size: Dp) = PersonMark(userId, user?.photo, size)
