package com.slopus.happy.ui.home

import androidx.compose.foundation.clickable
import androidx.compose.foundation.indication
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.dp
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.WireProfileResponse
import com.slopus.happy.agent.decode
import kotlinx.coroutines.CancellationException
import com.slopus.happy.ui.connect.LocalAddFlow
import com.slopus.happy.ui.connection.LocalConnect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.slopus.happy.ui.components.Avatar
import com.slopus.happy.ui.components.avatar.AvatarPlaceholder
import com.slopus.happy.ui.components.HappyDropdownMenu
import com.slopus.happy.ui.components.HappyMenuDivider
import com.slopus.happy.ui.components.HappyMenuItem
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.theme.HappyTheme

/** One entry of the account menu: a Happy account or an agent connection. */
@Immutable
data class AccountMenuEntry(
    val id: String,
    /** The account's or agent's own name; null until known. */
    val name: String?,
    /**
     * Under its name: a Happy account's server host when it isn't the default; an agent connection's server, or who it
     * is there where another connection here is to the same server.
     */
    val detail: String? = null,
    val imageUrl: String? = null,
    val thumbhash: String? = null,
    val agent: Boolean = false,
    val active: Boolean = false,
    /** Can't open as it is: revoked, its server needs confirming, or it can't be unlocked on this phone. */
    val attention: Boolean = false,
    /** What its placeholder is picked by: a Happy account its id, an agent connection its computer's address ([AgentConnections.placeholderSeed]). */
    val seed: String = id,
    /** An agent connection's icon, art or emoji (`config.node.avatar`), drawn on its tile; null for a picture or none. */
    val face: com.slopus.happy.agent.EntityIconLook? = null,
    val faceDark: String? = null,
) {
    /** Its placeholder's seed when it has no picture: it moves with Animated Avatars on ([AvatarPlaceholder.liveSeed]). */
    val liveSeed: String? get() = if (face != null) null else AvatarPlaceholder.liveSeed(seed, imageUrl, thumbhash)
}

/** [connection]'s icon, art or emoji, with its dark tone, as [AccountMenuEntry.face] has it. */
internal fun serverFace(connection: com.slopus.happy.connection.AgentConnection): Pair<com.slopus.happy.agent.EntityIconLook?, String?> {
    val face = connection.face ?: return null to null
    return com.slopus.happy.agent.EntityIconLook.of(face) to com.slopus.happy.agent.EntityIcon.of(com.slopus.happy.agent.EntityIcon.NODE_PATH, face)?.darkColor
}

/** What Home's avatar menu lists: Happy accounts first, then agent connections, each oldest first. */
@Immutable
data class AccountMenu(
    val entries: List<AccountMenuEntry> = emptyList(),
    /** Happy Cloud servers kept while they keep this phone waiting: listed apart, under the accounts, never opened ([LocalCloudWaitlist]). */
    val waitlisted: List<AccountMenuEntry> = emptyList(),
) {
    val active: AccountMenuEntry? get() = entries.firstOrNull { it.active }

    /** The check on [id], the account a page shows, also in the moment before a switch to it lands. */
    fun shownAs(id: String): AccountMenu =
        if (entries.all { it.active == (it.id == id) }) this else copy(entries = entries.map { it.copy(active = it.id == id) })
}

/** The account menu from the stored accounts and agent connections; [AppGraph.open] switches. */
@Composable
fun rememberAccountMenu(graph: AppGraph): AccountMenu {
    val registry by graph.accountStore.registry.collectAsStateWithLifecycle()
    val unreadable by graph.accountStore.unreadable.collectAsStateWithLifecycle()
    val open by graph.openAccount.collectAsStateWithLifecycle()
    val cantUnlock = stringResource(R.string.account_unlock_failed_short)
    val agents by graph.agentConnections.accounts.collectAsStateWithLifecycle()
    val seeds by produceState(emptyMap<String, String>(), agents) {
        value = agents.mapNotNull { agent -> graph.agentConnections.placeholderSeed(agent.id)?.let { agent.id to it } }.toMap()
    }
    // Connections to one server as different members read alike: each says who it is there, by `GET /v0/profile`'s email
    // (else name), once that answers.
    val shared = remember(agents) { agents.filter { it.server != null }.groupBy { it.server }.values.filter { it.size > 1 }.flatten().map { it.id }.toSet() }
    val members by produceState(emptyMap<String, String>(), shared) {
        value = shared.mapNotNull { id ->
            val profile = try {
                graph.agentSessions.session(id)?.client?.decode<WireProfileResponse>("GET", "/v0/profile")?.profile
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                null
            }
            listOfNotNull(profile?.email, profile?.name).map(String::trim).firstOrNull(String::isNotEmpty)?.let { id to it }
        }.toMap()
    }
    val defaultUrl = graph.serverConfig.defaultUrl
    val waitlist = stringResource(R.string.cloud_account_waitlist_row)
    return remember(registry, unreadable, open, cantUnlock, agents, seeds, members, defaultUrl, waitlist) {
        val (waiting, usable) = agents.sortedBy { it.addedAt }.partition { it.waitlisted }
        AccountMenu(
            registry.ordered.map { entry ->
                // Still here, but its item can't be read: picked, its page opens (AppGraph.requestUnlock). The open one read already.
                val locked = !unreadable.readable(entry) && open.id != entry.id
                AccountMenuEntry(
                    id = entry.id,
                    name = entry.display?.name ?: entry.display?.username,
                    detail = if (locked) cantUnlock else entry.serverUrl.takeIf { it != defaultUrl }?.let { url -> runCatching { java.net.URI(url).host }.getOrNull() ?: url },
                    imageUrl = entry.display?.avatarUrl,
                    thumbhash = entry.display?.avatarThumbhash,
                    active = registry.activeId == entry.id,
                    attention = !entry.serverConfirmed || locked,
                )
            } + usable.map { agent ->
                AccountMenuEntry(
                    id = agent.id,
                    seed = seeds[agent.id] ?: agent.id,
                    name = agent.name,
                    imageUrl = agent.avatarFile?.let { "file://$it" },
                    thumbhash = agent.thumbhash,
                    face = serverFace(agent).first,
                    faceDark = serverFace(agent).second,
                    agent = true,
                    active = registry.activeId == agent.id,
                    attention = agent.revoked || agent.signInRequired,
                    detail = members[agent.id] ?: agent.server?.let { com.slopus.happy.ui.connection.host(it) },
                )
            },
            waiting.map { agent ->
                AccountMenuEntry(
                    id = agent.id,
                    seed = seeds[agent.id] ?: agent.id,
                    name = com.slopus.happy.connection.HappyCloud.handle(agent.server) ?: agent.name,
                    imageUrl = agent.avatarFile?.let { "file://$it" },
                    thumbhash = agent.thumbhash,
                    face = serverFace(agent).first,
                    faceDark = serverFace(agent).second,
                    agent = true,
                    detail = waitlist,
                )
            },
        )
    }
}

object AccountMenuTags {
    const val BUTTON = "accountMenu.button"
    const val MENU = "accountMenu.menu"
    const val ADD = "accountMenu.add"
    fun entry(id: String) = "accountMenu.entry.$id"
}

object AccountMenuSpec {
    /** The touch target: 48 high, and 4 + 48 + 4 wide in a top app bar's navigation slot. */
    val button = 48.dp
    val buttonInset = 4.dp
    val avatar = 32.dp
    /** The pressed circle round the avatar. */
    val ripple = 44.dp
    val rowAvatar = 32.dp
    /** The menu's start, from the button's: 8 from the window's edge in a top app bar. */
    val menuOffset = DpOffset(4.dp, 4.dp)
    val attentionIcon = 20.dp
    val addIcon = 22.dp
}

/**
 * Home's top-left control (AGENTS.md, design decisions: Home's top bar): the
 * open account's 32 avatar, in a 48 target with 4 either side, so in a
 * Material top app bar's navigation slot (itself 4 in) the avatar's left
 * edge is on the bar's keyline (home's bar is 16 further in, so that is
 * the left edge of the rows' avatars and marks inside the cards), and the
 * title follows 12 after it. Tapped, a Material menu ([HappyDropdownMenu])
 * of every Happy account and agent connection on the phone (avatar, name,
 * the server or kind under it; the open one checked, one needing attention
 * flagged), then Connect ([LocalConnect]): the first screen, Happy Cloud
 * or Self Hosted.
 * Picking one switches.
 * Outside a top app bar, where the slot is not already 4 in, pass a 0 [inset].
 */
@Composable
fun AccountMenuButton(
    menu: AccountMenu,
    onSwitch: (String) -> Unit,
    onConnect: () -> Unit = rememberConnectAction(),
    inset: Dp = AccountMenuSpec.buttonInset,
) {
    var open by remember { mutableStateOf(false) }
    Box(Modifier.padding(horizontal = inset)) {
        AccountAvatarButton(menu, stringResource(R.string.account_menu_title), AccountMenuTags.BUTTON) { open = true }
        AccountMenuDropdown(menu, open, { open = false }, onSwitch, onConnect)
    }
}

/** The open account's 32 avatar in a 48 target, the account menu's button. Read as [label], then the name. */
@Composable
fun AccountAvatarButton(menu: AccountMenu, label: String, tag: String, onClick: () -> Unit) {
    val colors = HappyTheme.colors
    val active = menu.active
    val interaction = remember { MutableInteractionSource() }
    Box(
        modifier = Modifier
            .size(AccountMenuSpec.button)
            .clickable(interaction, indication = null, role = Role.Button, onClickLabel = label, onClick = onClick)
            .semantics { contentDescription = active?.name?.let { "$label, $it" } ?: label }
            .testTag(tag),
        contentAlignment = Alignment.Center,
    ) {
        Box(
            Modifier.size(AccountMenuSpec.ripple).clip(CircleShape).indication(interaction, ripple()),
            contentAlignment = Alignment.Center,
        ) {
            if (active != null) {
                // The button moves; the menu's rows stay still, as happy-ios's system menu does.
                Avatar(active.seed, AccountMenuSpec.avatar, imageUri = active.imageUrl, thumbhash = active.thumbhash, face = active.face, faceDark = active.faceDark, animated = active.liveSeed != null)
            } else {
                Icon(Ionicon.PersonCircleOutline, AccountMenuSpec.avatar, colors.header.tint)
            }
        }
    }
}

/** Connect ([LocalConnect]), or Add's scanner where nothing provides it. */
@Composable
fun rememberConnectAction(): () -> Unit {
    val connect = LocalConnect.current
    val add = LocalAddFlow.current
    return connect ?: remember(add) { { add?.scan() } }
}

/**
 * The account menu's drop-down ([AccountMenuButton]'s, and the drawer
 * header's): every account (the open one checked), then Add, and
 * nothing else: no Happy Cloud sign-in or sign-out (Steve).
 */
@Composable
internal fun AccountMenuDropdown(
    menu: AccountMenu,
    expanded: Boolean,
    onDismiss: () -> Unit,
    onSwitch: (String) -> Unit,
    onConnect: () -> Unit,
    offset: DpOffset = AccountMenuSpec.menuOffset,
) {
    val colors = HappyTheme.colors
    if (expanded) com.slopus.happy.analytics.OverlayShown(com.slopus.happy.analytics.Screen.AccountSwitcher)
    HappyDropdownMenu(
        expanded = expanded,
        onDismissRequest = {
            com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.Close)
            onDismiss()
        },
        offset = offset,
        modifier = Modifier.testTag(AccountMenuTags.MENU),
    ) {
        for (entry in menu.entries) {
            // The two kinds (iOS 64edb6a34): an agent connection is Happy Agent, a relay account Happy CLI. One
            // with no name of its own goes by its kind; the rows look alike, so TalkBack hears the kind after the name.
            val kind = stringResource(if (entry.agent) R.string.account_kind_agent else R.string.account_kind_cli)
            val name = entry.name ?: kind
            HappyMenuItem(
                label = name,
                labelMaxLines = 2,
                supporting = entry.detail,
                leading = { Avatar(entry.seed, AccountMenuSpec.rowAvatar, imageUri = entry.imageUrl, thumbhash = entry.thumbhash, face = entry.face, faceDark = entry.faceDark, animated = false) },
                trailing = if (entry.attention && !entry.active) {
                    { Icon(Ionicon.AlertCircleOutline, AccountMenuSpec.attentionIcon, colors.textDestructive) }
                } else {
                    null
                },
                selected = entry.active,
                onClick = {
                    com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.AccountSwitch)
                    onDismiss()
                    if (!entry.active) onSwitch(entry.id)
                },
                modifier = Modifier
                    .semantics { contentDescription = if (name == kind) name else "$name, $kind" }
                    .testTag(AccountMenuTags.entry(entry.id)),
            )
        }
        // Waiting servers under the accounts, never ticked: each opens its waitlist page over home, nothing switches.
        val openWaitlist = com.slopus.happy.ui.connection.LocalCloudWaitlist.current
        for (entry in menu.waitlisted) {
            val name = entry.name ?: stringResource(R.string.account_kind_agent)
            HappyMenuItem(
                label = name,
                labelMaxLines = 2,
                supporting = entry.detail,
                leading = { Avatar(entry.seed, AccountMenuSpec.rowAvatar, imageUri = entry.imageUrl, thumbhash = entry.thumbhash, face = entry.face, faceDark = entry.faceDark, animated = false) },
                selected = false,
                onClick = {
                    com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.Open, com.slopus.happy.analytics.Place.step(com.slopus.happy.analytics.OnboardingStep.Waitlist))
                    onDismiss()
                    openWaitlist?.invoke(entry.id)
                },
                modifier = Modifier.semantics { contentDescription = listOfNotNull(name, entry.detail).joinToString(", ") }.testTag(AccountMenuTags.entry(entry.id)),
            )
        }
        if (menu.entries.isNotEmpty() || menu.waitlisted.isNotEmpty()) HappyMenuDivider()
        // One way to add, as iOS's account switcher (Steve: "+ Add", nothing of Happy Cloud's here): Self Hosted or Happy Cloud, then Scan QR code.
        HappyMenuItem(
            label = stringResource(R.string.account_menu_add),
            leading = {
                Box(Modifier.size(AccountMenuSpec.rowAvatar), contentAlignment = Alignment.Center) {
                    Icon(Ionicon.Add, AccountMenuSpec.addIcon, colors.text)
                }
            },
            onClick = {
                com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.AccountAdd)
                onDismiss()
                onConnect()
            },
            modifier = Modifier.testTag(AccountMenuTags.ADD),
        )
    }
}
