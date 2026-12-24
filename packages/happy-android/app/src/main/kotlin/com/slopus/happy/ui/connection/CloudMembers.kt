package com.slopus.happy.ui.connection

import com.slopus.happy.text.listResource
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.produceState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.InviteSource
import com.slopus.happy.agent.Permission
import com.slopus.happy.agent.ServerInvite
import com.slopus.happy.agent.ServerInvites
import com.slopus.happy.agent.Team
import com.slopus.happy.agent.TeamMember
import com.slopus.happy.agent.TeamMembers
import com.slopus.happy.agent.TeamSource
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.Item
import com.slopus.happy.ui.components.ItemGroup
import com.slopus.happy.ui.components.ItemList
import com.slopus.happy.ui.components.Screen
import com.slopus.happy.ui.components.StackHeader
import com.slopus.happy.text.pluralResource
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable

/** A Happy Cloud server's members, from its connection's Settings. */
@Serializable data class CloudMembersRoute(val connectionId: String)

/**
 * Who is on the Happy Cloud server [connectionId] is connected to, each with
 * their picture, name and standing ([memberStanding]), and Leave server.
 * Both ask the server itself (docs/teams.md §7, `/v0/members`), so no
 * account pass is needed; the list follows `member.*` and `team.*` events.
 * Someone who may manage members (`members.manage`) has Invites in the bar,
 * a sheet of its own ([CloudInvitesSheet]), its badge the pending ones.
 * Leaving, after a confirmation, also forgets the server on this phone; its
 * last owner is told they can't.
 */
@Composable
internal fun CloudMembers(graph: AppGraph, nav: NavHostController, connectionId: String) {
    val connection = graph.agentConnections.accounts.collectAsStateWithLifecycle().value.firstOrNull { it.id == connectionId }
    val origin = connection?.server ?: return
    val handle = HappyCloud.handle(origin) ?: return
    val session = remember(connectionId) { graph.agentSessions.session(connectionId) } ?: return
    val scope = rememberCoroutineScope()
    val source = remember(session, scope) { TeamSource({ TeamMembers.read(session.client) }, session.events, scope) }
    val read by source.team.collectAsStateWithLifecycle()
    val photos = rememberMemberPhotos(session, (read as? TeamSource.State.Loaded)?.team?.members)
    val team = read.withPhotos(photos)
    val permissions by session.permissions.collectAsStateWithLifecycle()
    val manages = permissions.allows(Permission.MEMBERS_MANAGE)
    val invites = if (manages) remember(session, scope) { InviteSource({ ServerInvites.list(session.client) }, session.events, scope) } else null
    val inviteState = invites?.invites?.collectAsStateWithLifecycle()?.value
    var invitesOpen by rememberSaveable { mutableStateOf(false) }
    var lastOwner by remember { mutableStateOf(false) }
    var leaveFailed by remember { mutableStateOf(false) }
    var confirming by remember { mutableStateOf(false) }
    var leaving by remember { mutableStateOf(false) }
    CompositionLocalProvider(LocalAgentPictures provides session.pictures) {
        CloudMembersScreen(
            handle = handle,
            team = team,
            footer = when {
                lastOwner -> stringResource(R.string.cloud_leave_last_owner)
                leaveFailed -> stringResource(R.string.cloud_failed)
                else -> null
            },
            leaving = leaving,
            onRetry = { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.Retry); source.retry() },
            onLeave = { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.MemberRemove); confirming = true },
            onBack = { nav.popBackStack() },
            onOpenMember = { userId -> com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.MemberOpen); nav.navigate(MemberProfileRoute(connectionId, userId)) },
            selfUserId = connection.userId,
            pendingInvites = (inviteState as? InviteSource.State.Loaded)?.invites?.count { it.status == ServerInvite.Status.Pending } ?: 0,
            onInvites = if (invites != null) ({ com.slopus.happy.analytics.Analytics.open(com.slopus.happy.analytics.Screen.TeamInvites); invitesOpen = true }) else null,
        )
    }
    if (invites != null && invitesOpen) {
        CloudInvitesSheet(
            client = session.client,
            invites = invites,
            team = (team as? TeamSource.State.Loaded)?.team,
            permissions = permissions,
            onDismiss = { invitesOpen = false },
            analyticsAccount = { graph.analyticsAccount(connectionId) },
        )
    }
    if (confirming) {
        com.slopus.happy.analytics.OverlayShown(com.slopus.happy.analytics.Screen.MemberRemoveConfirm)
        HappyAlert(
            Alert(
                title = stringResource(R.string.cloud_leave_confirm_title, handle),
                message = stringResource(R.string.cloud_leave_confirm_message),
                buttons = listOf(
                    AlertButton(stringResource(R.string.common_cancel)) { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.Cancel) },
                    AlertButton(stringResource(R.string.cloud_leave), destructive = true) {
                        com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.Confirm)
                        leaving = true
                        lastOwner = false
                        leaveFailed = false
                        scope.launch {
                            val attempt = com.slopus.happy.analytics.Analytics.config(com.slopus.happy.analytics.ConfigAction.MemberRemove)
                            try {
                                TeamMembers.leave(session.client)
                                attempt.ok()
                                removeAgentConnection(graph, connectionId)
                            } catch (e: CancellationException) {
                                attempt.cancelled()
                                throw e
                            } catch (e: AgentApiException) {
                                attempt.failed(if (TeamMembers.lastOwner(e)) com.slopus.happy.analytics.ConfigError.Refused else com.slopus.happy.analytics.configError(e))
                                if (TeamMembers.lastOwner(e)) lastOwner = true else leaveFailed = true
                            } catch (e: Exception) {
                                attempt.failed(com.slopus.happy.analytics.configError(e))
                                leaveFailed = true
                            } finally {
                                leaving = false
                            }
                        }
                    },
                ),
            ),
            onDismiss = { confirming = false },
        )
    }
}

/**
 * The pictures of [members]' users, by user ID: the team directory's at
 * once (`bootstrap` teammates), then `GET /v0/users?ids=`'s, read apart so
 * they never hold the list back, and again only when who is listed changes.
 */
@Composable
internal fun rememberMemberPhotos(session: AgentSession, members: List<TeamMember>?): Map<String, String> {
    val ids = remember(members) { members.orEmpty().mapNotNull { it.userId }.toSet() }
    val known by session.team.users.collectAsStateWithLifecycle()
    val read by produceState(emptyMap<String, String>(), session, ids) {
        if (ids.isNotEmpty()) value = TeamMembers.photos(session.client, ids)
    }
    return remember(known, read) { known.mapNotNull { (id, user) -> user.photo?.let { id to it } }.toMap() + read }
}

/** This state with [photos] on its team, once it has one. */
internal fun TeamSource.State.withPhotos(photos: Map<String, String>): TeamSource.State =
    if (this is TeamSource.State.Loaded && photos.isNotEmpty()) TeamSource.State.Loaded(team.copy(photos = photos)) else this

/**
 * Members' order, desktop's: by name, case aside; people who haven't
 * signed in yet (no user, so no name of their own) last.
 */
internal fun membersInOrder(members: List<TeamMember>): List<TeamMember> =
    members.sortedWith(compareBy<TeamMember> { it.userId == null }.thenBy(String.CASE_INSENSITIVE_ORDER) { it.name?.takeIf(String::isNotBlank) ?: it.accountId })

/**
 * [CloudMembers]' page, desktop's minimal list: the bar's Invites (a
 * person-add button, badged with [pendingInvites]) for someone who
 * manages members ([onInvites]); one card, headed by how many people,
 * each row their 32 picture (their photo over its ThumbHash, else the
 * placeholder their ID picks), their name ("(you)" after the reader's)
 * and standing under it; then Leave server with [footer] under it. A
 * member with a user opens their profile ([onOpenMember]); one who hasn't
 * signed in yet has none. While loading, "Reading the members…"; a failed
 * read is a retry.
 */
@Composable
internal fun CloudMembersScreen(
    handle: String,
    team: TeamSource.State,
    footer: String?,
    leaving: Boolean,
    onRetry: () -> Unit,
    onLeave: () -> Unit,
    onBack: () -> Unit,
    onOpenMember: (userId: String) -> Unit = {},
    selfUserId: String? = null,
    pendingInvites: Int = 0,
    onInvites: (() -> Unit)? = null,
) {
    Screen(
        header = {
            StackHeader(stringResource(R.string.cloud_members), onBack) {
                if (onInvites != null) InvitesButton(pendingInvites, onInvites)
            }
        },
    ) {
        ItemList {
            when (team) {
                TeamSource.State.Loading -> ItemGroup {
                    Item(title = stringResource(R.string.cloud_members_reading), loading = true, showChevron = false)
                }
                TeamSource.State.Failed -> ItemGroup {
                    Item(
                        title = stringResource(R.string.cloud_failed),
                        subtitle = stringResource(R.string.team_server_try_again),
                        onClick = onRetry,
                        showChevron = false,
                    )
                }
                is TeamSource.State.Loaded -> {
                    val members = remember(team.team.members) { membersInOrder(team.team.members) }
                    ItemGroup(title = pluralResource(R.plurals.cloud_people_count, members.size, members.size)) {
                        members.forEach { member ->
                            val userId = member.userId
                            val name = member.name?.takeIf { it.isNotBlank() } ?: member.accountId
                            Item(
                                title = if (userId != null && userId == selfUserId) stringResource(R.string.cloud_members_you, name) else name,
                                subtitle = memberStanding(member, team.team),
                                subtitleLines = 1,
                                icon = { PersonMark(userId ?: member.accountId, userId?.let { team.team.photos[it] }, MembersSpec.avatar) },
                                onClick = userId?.let { { onOpenMember(it) } },
                                showChevron = userId != null,
                                modifier = Modifier.testTag(CloudTags.member(member.accountId)),
                            )
                        }
                    }
                    // The shared bots and automata, each in its avatar: its picture, icon, art or emoji.
                    val agents = team.team.agents
                    if (agents.isNotEmpty()) ItemGroup(title = stringResource(R.string.cloud_members_agents)) {
                        agents.forEach { agent ->
                            Item(
                                title = agent.name.ifBlank { stringResource(if (agent.automaton) R.string.search_kind_automaton else R.string.share_kind_bot) },
                                subtitle = stringResource(if (agent.automaton) R.string.search_kind_automaton else R.string.share_kind_bot),
                                subtitleLines = 1,
                                icon = { TeamAgentMark(agent, MembersSpec.avatar) },
                                showChevron = false,
                                modifier = Modifier.testTag(CloudTags.agent(agent.id)),
                            )
                        }
                    }
                }
            }
            ItemGroup(footer = footer) {
                Item(
                    title = stringResource(R.string.cloud_leave),
                    destructive = true,
                    enabled = !leaving,
                    loading = leaving,
                    showChevron = false,
                    onClick = onLeave,
                    modifier = Modifier.testTag(CloudTags.LEAVE),
                )
            }
        }
    }
}

/** A shared bot's or automaton's avatar in the members list, as its row elsewhere draws it. */
@Composable
internal fun TeamAgentMark(agent: com.slopus.happy.agent.TeamAgent, size: androidx.compose.ui.unit.Dp) {
    val radius = size * 0.3f
    val icon = agent.icon
    when {
        icon != null -> EntityIconMark(icon, size, radius)
        else -> com.slopus.happy.ui.components.avatar.PlaceholderAvatar(agent.id, size, shape = androidx.compose.foundation.shape.RoundedCornerShape(radius))
    }
}

object MembersSpec {
    /** A person's picture in their row: the row's icon slot. */
    val avatar = 32.dp
}

/** The bar's Invites: a 48 person-add button, badged with how many are pending (none at 0). */
@Composable
private fun InvitesButton(pending: Int, onClick: () -> Unit) {
    val label = stringResource(R.string.cloud_invites) +
        if (pending > 0) ", " + pluralResource(R.plurals.cloud_invites_pending_count, pending, pending) else ""
    IconButton(onClick = onClick, modifier = Modifier.testTag(CloudTags.INVITES).semantics { contentDescription = label }) {
        BadgedBox(badge = { if (pending > 0) Badge(Modifier.testTag(CloudTags.INVITES_BADGE)) { Text(pending.toString()) } }) {
            Icon(Ionicon.PersonAddOutline, 24.dp, LocalContentColor.current)
        }
    }
}

/**
 * What [member] is on the server, as Members and their profile say it,
 * desktop's words: the names of the custom teams they are directly in
 * ("Design, Ops"), after "Owner · " for an owner; Owner or Member with
 * none (everyone is in `members`). A server before teams sends a role
 * alone, named as that server names it.
 */
@Composable
internal fun memberStanding(member: TeamMember, team: Team): String {
    val teams = member.teams ?: return member.role?.let { team.roleName(it) ?: builtInRoleName(it) } ?: stringResource(R.string.cloud_role_member)
    val names = listResource(teams.map { team.teamName(it) ?: it })
    val owner = stringResource(R.string.cloud_role_owner)
    return when {
        member.isOwner && names.isNotEmpty() -> "$owner · $names"
        member.isOwner -> owner
        names.isNotEmpty() -> names
        else -> stringResource(R.string.cloud_role_member)
    }
}

/** A built-in role's name in the app's language, for a server before teams that didn't list its roles; any other role reads as its id. */
@Composable
internal fun builtInRoleName(role: String): String = when (role) {
    "owner" -> stringResource(R.string.cloud_role_owner)
    "admin" -> stringResource(R.string.cloud_role_admin)
    "member" -> stringResource(R.string.cloud_role_member)
    "viewer" -> stringResource(R.string.cloud_role_viewer)
    else -> role
}
