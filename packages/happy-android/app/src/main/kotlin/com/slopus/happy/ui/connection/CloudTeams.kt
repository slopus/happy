package com.slopus.happy.ui.connection

import com.slopus.happy.text.listResource
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavHostController
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.Permission
import com.slopus.happy.agent.ServerTeam
import com.slopus.happy.agent.ServerTeams
import com.slopus.happy.agent.Team
import com.slopus.happy.agent.TeamMember
import com.slopus.happy.agent.TeamMembers
import com.slopus.happy.agent.TeamPage
import com.slopus.happy.agent.TeamPageMember
import com.slopus.happy.agent.TeamPageSource
import com.slopus.happy.agent.TeamRefusal
import com.slopus.happy.agent.TeamSource
import com.slopus.happy.text.pluralResource
import com.slopus.happy.ui.call.SheetStatusIcons
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.components.HappyDropdownMenu
import com.slopus.happy.ui.components.HappyMenuItem
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.Item
import com.slopus.happy.ui.components.ItemGroup
import com.slopus.happy.ui.components.ItemList
import com.slopus.happy.ui.components.Prompt
import com.slopus.happy.ui.components.PromptModal
import com.slopus.happy.ui.components.Screen
import com.slopus.happy.ui.components.StackHeader
import com.slopus.happy.ui.components.TrackOverlay
import com.slopus.happy.ui.layout.ContentTokens
import com.slopus.happy.ui.settings.SettingsTile
import com.slopus.happy.ui.settings.SettingsTiles
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable

/** A Happy Cloud server's teams, from its connection's Settings. */
@Serializable data class CloudTeamsRoute(val connectionId: String)

/** One of a Happy Cloud server's teams. */
@Serializable data class CloudTeamRoute(val connectionId: String, val teamId: String)

/** A refused team change in our words: desktop's `happyCloudTeamRefusal`, with the server's own for a request it couldn't take. */
@Composable
internal fun teamRefusalText(refusal: TeamRefusal): String = when (refusal) {
    TeamRefusal.Forbidden -> stringResource(R.string.problem_forbidden)
    TeamRefusal.NotHeld -> stringResource(R.string.cloud_team_refused_not_held)
    TeamRefusal.NotOwner -> stringResource(R.string.cloud_team_refused_not_owner)
    TeamRefusal.BuiltIn -> stringResource(R.string.cloud_team_refused_built_in)
    TeamRefusal.Taken -> stringResource(R.string.cloud_team_refused_taken)
    TeamRefusal.TooMany -> stringResource(R.string.cloud_team_refused_too_many)
    TeamRefusal.Stale -> stringResource(R.string.cloud_team_refused_stale)
    TeamRefusal.Gone -> stringResource(R.string.cloud_team_refused_gone)
    is TeamRefusal.Invalid -> refusal.said ?: stringResource(R.string.cloud_failed)
    TeamRefusal.Other -> stringResource(R.string.cloud_failed)
}

/**
 * A team's Edit: its picture (`PUT`/`DELETE /v0/teams/:id/image`; the server draws a team no built-in icon) and its
 * name, which Owners and Members keep. [setImage] and [rename] each say a refusal in a team's words.
 */
internal fun editTeam(edits: EntityAvatarEdits, team: ServerTeam, setImage: suspend (com.slopus.happy.agent.EntityAvatarChange?) -> Unit, rename: suspend (String) -> Unit) {
    val own = team.image?.let { com.slopus.happy.agent.EntityIcon("${it.url}?v=${it.digest}", null) }
    edits.edit(
        EntityIconTarget(team.id, team.name, own, nameMax = TEAM_NAME_MAX) { size, _ -> ScaledMark(size, TeamsSpec.mark) { TeamMark(team.copy(image = null), TeamsSpec.mark) } },
        change = setImage,
        rename = if (team.builtIn) null else rename,
        icons = false,
    )
}

/**
 * The server's teams (`/v0/teams`): Owners, Members, then the custom ones
 * by name, each opening its page. Someone whose teams may manage teams
 * (`teams.manage`) has New team, which asks for a name and opens the team
 * made; anyone else is told only they can change them.
 */
@Composable
internal fun CloudTeams(graph: AppGraph, nav: NavHostController, connectionId: String, entry: NavBackStackEntry) {
    val session = remember(connectionId) { graph.agentSessions.session(connectionId) } ?: return
    val scope = rememberCoroutineScope()
    val source = remember(session, scope) { TeamSource({ TeamMembers.read(session.client) }, session.events, scope) }
    val team by source.team.collectAsStateWithLifecycle()
    val permissions by session.permissions.collectAsStateWithLifecycle()
    var naming by remember { mutableStateOf(false) }
    var creating by remember { mutableStateOf(false) }
    var refused by remember { mutableStateOf<TeamRefusal?>(null) }
    CompositionLocalProvider(LocalAgentPictures provides session.pictures) {
        CloudTeamsScreen(
            team = team,
            manages = permissions.allows(Permission.TEAMS_MANAGE),
            creating = creating,
            onRetry = source::retry,
            onBack = { nav.popBackStack() },
            onOpen = { com.slopus.happy.analytics.Analytics.open(com.slopus.happy.analytics.Screen.Team); nav.navigate(CloudTeamRoute(connectionId, it)) },
            onNew = { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.TeamCreate); naming = true },
        )
    }
    if (naming) {
        com.slopus.happy.analytics.OverlayShown(com.slopus.happy.analytics.Screen.TeamCreate)
        PromptModal(
            Prompt(
                title = stringResource(R.string.cloud_teams_new),
                placeholder = stringResource(R.string.cloud_teams_name),
                confirmText = stringResource(R.string.cloud_teams_create),
                allowBlank = false,
            ) { name ->
                val trimmed = name?.trim().orEmpty()
                if (trimmed.isEmpty()) return@Prompt
                creating = true
                scope.launch {
                    try {
                        val made = com.slopus.happy.analytics.configuring(com.slopus.happy.analytics.ConfigAction.TeamCreate) { ServerTeams.create(session.client, trimmed.take(TEAM_NAME_MAX)) }
                        source.retry()
                        // Only from where it was asked: a page opened meanwhile stays.
                        if (nav.currentBackStackEntry?.id == entry.id) nav.navigate(CloudTeamRoute(connectionId, made.id))
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        refused = TeamRefusal.of(e)
                    } finally {
                        creating = false
                    }
                }
            },
            onDismiss = { naming = false },
        )
    }
    refused?.let { RefusalAlert(it) { refused = null } }
}

/** A team's name as the server takes it: at most 64 characters (desktop's `HAPPY_CLOUD_TEAM_NAME_MAX`). */
internal const val TEAM_NAME_MAX = 64

/**
 * [CloudTeams]' page: one card of the teams, each its 32 mark, its name
 * and under it "Built in · " for Owners and Members, then how many people
 * (Members: everyone on the server); then New team in a card of its own,
 * or, without `teams.manage`, a footer saying who may change them.
 */
@Composable
internal fun CloudTeamsScreen(
    team: TeamSource.State,
    manages: Boolean,
    creating: Boolean,
    onRetry: () -> Unit,
    onBack: () -> Unit,
    onOpen: (teamId: String) -> Unit,
    onNew: () -> Unit,
) {
    Screen(header = { StackHeader(stringResource(R.string.cloud_teams), onBack) }) {
        ItemList {
            when (team) {
                TeamSource.State.Loading -> ItemGroup {
                    Item(title = stringResource(R.string.cloud_teams_reading), loading = true, showChevron = false)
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
                    ItemGroup(footer = if (manages) null else stringResource(R.string.cloud_teams_read_only)) {
                        team.team.teams.forEach { each ->
                            Item(
                                title = each.name,
                                subtitle = teamMeta(each),
                                subtitleLines = 1,
                                icon = { TeamMark(each, TeamsSpec.mark) },
                                onClick = { onOpen(each.id) },
                                modifier = Modifier.testTag(CloudTags.team(each.id)),
                            )
                        }
                    }
                    if (manages) ItemGroup {
                        Item(
                            title = stringResource(R.string.cloud_teams_new),
                            icon = { SettingsTile(Ionicon.Add, SettingsTiles.blue) },
                            onClick = onNew,
                            loading = creating,
                            showChevron = false,
                            modifier = Modifier.testTag(CloudTags.NEW_TEAM),
                        )
                    }
                }
            }
        }
    }
}

/** "Built in · 3 people", "Built in · Everyone on the server", "2 people". */
@Composable
internal fun teamMeta(team: ServerTeam): String {
    val people = if (team.kind == ServerTeam.MEMBERS) stringResource(R.string.cloud_teams_everyone)
    else pluralResource(R.plurals.cloud_people_count, team.memberCount, team.memberCount)
    return if (team.builtIn) stringResource(R.string.cloud_teams_built_in) + " · " + people else people
}

object TeamsSpec {
    /** A team's mark in its row: the row's icon slot, a rounded square. */
    val mark = 32.dp
    val markRadius = 8.dp
    val glyph = 20.dp
}

/** A team's mark: its picture, else a tile of its colour with Owners' shield or a team's people on it. */
@Composable
internal fun TeamMark(team: ServerTeam, size: Dp) {
    val image = team.image
    if (image != null) {
        AgentPicture("${image.url}?v=${image.digest}", null, size, TeamsSpec.markRadius)
        return
    }
    Box(
        Modifier.size(size).clip(RoundedCornerShape(TeamsSpec.markRadius)).background(teamColor(team.color)),
        contentAlignment = Alignment.Center,
    ) {
        Icon(if (team.kind == ServerTeam.OWNERS) Ionicon.ShieldCheckmarkOutline else Ionicon.PeopleOutline, TeamsSpec.glyph, Color.White)
    }
}

/** A team's colour by its name (`gray` and anything unknown read as gray). */
internal fun teamColor(color: String): Color = when (color) {
    "red" -> Color(0xFFDC2626)
    "orange" -> Color(0xFFEA580C)
    "amber" -> Color(0xFFB45309)
    "green" -> Color(0xFF15803D)
    "teal" -> Color(0xFF0F766E)
    "blue" -> Color(0xFF2563EB)
    "indigo" -> Color(0xFF4F46E5)
    "purple" -> Color(0xFF9333EA)
    "pink" -> Color(0xFFDB2777)
    else -> Color(0xFF6B7280)
}

@Composable
private fun RefusalAlert(refusal: TeamRefusal, onDismiss: () -> Unit) {
    HappyAlert(
        Alert(
            title = teamRefusalText(refusal),
            buttons = listOf(AlertButton(stringResource(R.string.common_ok))),
        ),
        onDismiss = onDismiss,
    )
}

/**
 * A team's page (`GET /v0/teams/:id`): who is in it, each with how
 * ("Directly", or through a team inside it), opening their profile. On a
 * custom team someone with `teams.manage` has ⋮ Edit (its picture and name; Owners and Members
 * their picture alone, and anyone else finds it greyed) and Delete team
 * (confirmed; a rename and it `If-Match` the version shown when they were asked, and
 * a stale one reads the team again and says so), Add people (a sheet of everyone not in it
 * directly) and, on each direct member, Remove (confirmed). Owners and
 * Members say they follow the server's people. A team deleted elsewhere
 * says so.
 */
@Composable
internal fun CloudTeam(graph: AppGraph, nav: NavHostController, connectionId: String, teamId: String, entry: NavBackStackEntry) {
    val session = remember(connectionId) { graph.agentSessions.session(connectionId) } ?: return
    val scope = rememberCoroutineScope()
    val source = remember(session, scope) { TeamPageSource({ ServerTeams.page(session.client, teamId) }, session.events, scope) }
    val members = remember(session, scope) { TeamSource({ TeamMembers.read(session.client) }, session.events, scope) }
    val page by source.page.collectAsStateWithLifecycle()
    val read by members.team.collectAsStateWithLifecycle()
    val photos = rememberMemberPhotos(session, (read as? TeamSource.State.Loaded)?.team?.members)
    val team = read.withPhotos(photos)
    val permissions by session.permissions.collectAsStateWithLifecycle()
    val server = (team as? TeamSource.State.Loaded)?.team
    // The team as it was when Edit or Delete was asked: its version goes in If-Match, so a change meanwhile is refused, not overwritten.
    val edits = rememberEntityAvatarEdits(session)
    var deleting by remember { mutableStateOf<ServerTeam?>(null) }
    var adding by remember { mutableStateOf(false) }
    var removing by remember { mutableStateOf<TeamPageMember?>(null) }
    var busy by remember { mutableStateOf<String?>(null) }
    var refused by remember { mutableStateOf<TeamRefusal?>(null) }

    fun change(what: String, work: suspend () -> Unit) {
        if (busy != null) return
        busy = what
        scope.launch {
            try {
                work()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                refused = TeamRefusal.of(e)
                source.retry()
            } finally {
                busy = null
            }
        }
    }

    val loaded = (page as? TeamPageSource.State.Loaded)?.page
    CompositionLocalProvider(LocalAgentPictures provides session.pictures) {
        CloudTeamScreen(
            teamId = teamId,
            page = page,
            server = server,
            manages = permissions.allows(Permission.TEAMS_MANAGE),
            busy = busy,
            onRetry = source::retry,
            onBack = { nav.popBackStack() },
            onOpenMember = { nav.navigate(MemberProfileRoute(connectionId, it)) },
            onEdit = {
                com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.TeamRename)
                loaded?.team?.let { asked ->
                    editTeam(
                        edits, asked,
                        setImage = { picture -> change(RENAME) { ServerTeams.setImage(session.client, asked, picture); source.retry() } },
                        rename = { name ->
                            change(RENAME) {
                                com.slopus.happy.analytics.configuring(com.slopus.happy.analytics.ConfigAction.TeamRename) { ServerTeams.rename(session.client, asked, name.take(TEAM_NAME_MAX)) }
                                source.retry()
                            }
                        },
                    )
                }
            },
            onDelete = { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.TeamDelete); deleting = loaded?.team },
            onAdd = { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.Open, com.slopus.happy.analytics.Place.of(com.slopus.happy.analytics.Screen.TeamAddMember)); adding = true },
            onRemove = { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.TeamRemoveMember); removing = it },
        )
    }
    deleting?.let { asked ->
        com.slopus.happy.analytics.OverlayShown(com.slopus.happy.analytics.Screen.TeamDeleteConfirm)
        HappyAlert(
            Alert(
                title = stringResource(R.string.cloud_team_delete_title, asked.name),
                message = stringResource(R.string.cloud_team_delete_message),
                buttons = listOf(
                    AlertButton(stringResource(R.string.common_cancel)) { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.Cancel) },
                    AlertButton(stringResource(R.string.cloud_team_delete), destructive = true) {
                        com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.Confirm)
                        change(DELETE) {
                            com.slopus.happy.analytics.configuring(com.slopus.happy.analytics.ConfigAction.TeamDelete) { ServerTeams.delete(session.client, asked) }
                            // Back only from the team's own page: anything opened over it meanwhile stays.
                            if (nav.currentBackStackEntry?.id == entry.id) nav.popBackStack()
                        }
                    },
                ),
            ),
            onDismiss = { deleting = null },
        )
    }
    removing?.let { person ->
        val teamName = loaded?.team?.name.orEmpty()
        HappyAlert(
            Alert(
                title = stringResource(R.string.cloud_team_remove_title, personName(person.name, person.accountId), teamName),
                message = stringResource(R.string.cloud_team_remove_message),
                buttons = listOf(
                    AlertButton(stringResource(R.string.common_cancel)) { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.Cancel) },
                    AlertButton(stringResource(R.string.cloud_team_remove_confirm), destructive = true) {
                        com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.Confirm)
                        change(person.accountId) { source.show(com.slopus.happy.analytics.configuring(com.slopus.happy.analytics.ConfigAction.TeamMemberRemove) { ServerTeams.remove(session.client, teamId, person.accountId) }) }
                    },
                ),
            ),
            onDismiss = { removing = null },
        )
    }
    if (adding && loaded != null && server != null) {
        com.slopus.happy.analytics.OverlayShown(com.slopus.happy.analytics.Screen.TeamAddMember)
        AddPeopleSheet(
            candidates = membersInOrder(server.members.filter { !loaded.direct(it.accountId) }),
            photos = server.photos,
            onDismiss = { adding = false },
            onAdd = { accounts ->
                adding = false
                change(ADD) {
                    com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.TeamAddMember)
                    com.slopus.happy.analytics.configuring(com.slopus.happy.analytics.ConfigAction.TeamMemberAdd) { for (account in accounts) source.show(ServerTeams.add(session.client, teamId, account)) }
                }
            },
        )
    }
    refused?.let { RefusalAlert(it) { refused = null } }
}

private const val RENAME = "rename"
private const val DELETE = "delete"
private const val ADD = "add"

/** A person's name as a team shows it: theirs, else their account's ID. */
internal fun personName(name: String?, accountId: String): String = name?.takeIf(String::isNotBlank) ?: accountId

/**
 * [CloudTeam]'s page: the team's name in the bar (⋮ for its changes), its
 * description and, for Owners and Members, the note that they follow the
 * server's people; then People, headed by how many, each their 32 picture,
 * name and "Directly" / "Through …", a direct member of a custom team with
 * a 48 remove button at the end, its 24 glyph on the row's 16 keyline; then Add people.
 */
@Composable
internal fun CloudTeamScreen(
    teamId: String,
    page: TeamPageSource.State,
    server: Team?,
    manages: Boolean,
    busy: String?,
    onRetry: () -> Unit,
    onBack: () -> Unit,
    onOpenMember: (userId: String) -> Unit,
    /** Edit, its picture and name: greyed without `teams.manage`. */
    onEdit: () -> Unit,
    onDelete: () -> Unit,
    onAdd: () -> Unit,
    onRemove: (TeamPageMember) -> Unit,
) {
    val loaded = (page as? TeamPageSource.State.Loaded)?.page
    val team = loaded?.team ?: server?.teams?.firstOrNull { it.id == teamId }
    val editable = manages && team != null && !team.builtIn
    Screen(
        header = {
            StackHeader(team?.name.orEmpty(), onBack) {
                if (loaded != null) TeamMenu(busy == null, manages, onEdit, onDelete.takeIf { editable })
            }
        },
    ) {
        ItemList {
            when (page) {
                TeamPageSource.State.Loading -> ItemGroup {
                    Item(title = stringResource(R.string.cloud_members_reading), loading = true, showChevron = false)
                }
                TeamPageSource.State.Failed -> ItemGroup {
                    Item(
                        title = stringResource(R.string.cloud_failed),
                        subtitle = stringResource(R.string.team_server_try_again),
                        onClick = onRetry,
                        showChevron = false,
                    )
                }
                TeamPageSource.State.Gone -> ItemGroup {
                    Item(title = stringResource(R.string.cloud_team_gone), showChevron = false)
                }
                is TeamPageSource.State.Loaded -> TeamPageBody(page.page, server, editable, busy, onOpenMember, onAdd, onRemove)
            }
        }
    }
}

@Composable
private fun TeamPageBody(
    page: TeamPage,
    server: Team?,
    editable: Boolean,
    busy: String?,
    onOpenMember: (userId: String) -> Unit,
    onAdd: () -> Unit,
    onRemove: (TeamPageMember) -> Unit,
) {
    val team = page.team
    ItemGroup(footer = if (team.builtIn) stringResource(R.string.cloud_team_built_in_note) else team.description.takeIf(String::isNotBlank)) {
        Item(
            title = team.name,
            subtitle = teamMeta(team),
            icon = { TeamMark(team, TeamsSpec.mark) },
            showChevron = false,
            loading = busy == RENAME || busy == DELETE,
        )
    }
    val people = remember(page.members) {
        page.members.sortedWith(compareBy<TeamPageMember> { it.userId == null }.thenBy(String.CASE_INSENSITIVE_ORDER) { personName(it.name, it.accountId) })
    }
    ItemGroup(title = stringResource(R.string.cloud_team_people) + " · " + people.size) {
        if (people.isEmpty()) Item(title = stringResource(R.string.cloud_team_nobody), showChevron = false)
        people.forEach { person ->
            val userId = person.userId
            val direct = team.id in person.via
            val removable = editable && direct
            Item(
                title = personName(person.name, person.accountId),
                subtitle = if (direct || team.builtIn) stringResource(R.string.cloud_team_directly)
                else stringResource(R.string.cloud_team_through, listResource(person.via.map { server?.teamName(it) ?: it })),
                subtitleLines = 1,
                icon = { PersonMark(userId ?: person.accountId, userId?.let { server?.photos?.get(it) }, MembersSpec.avatar) },
                onClick = userId?.let { { onOpenMember(it) } },
                showChevron = userId != null && !removable,
                loading = busy == person.accountId,
                rightElement = if (removable && busy != person.accountId) ({
                    // The 48 target hangs 12 past the row's 16 inset, so the glyph's edge is on the keyline.
                    IconButton(onClick = { onRemove(person) }, enabled = busy == null, modifier = Modifier.offset(x = 12.dp).size(48.dp).testTag(CloudTags.teamRemove(person.accountId))) {
                        Icon(Ionicon.RemoveCircleOutline, 24.dp, HappyTheme.colors.textDestructive, contentDescription = stringResource(R.string.cloud_team_remove))
                    }
                }) else null,
                modifier = Modifier.testTag(CloudTags.teamPerson(person.accountId)),
            )
        }
    }
    if (editable) ItemGroup {
        Item(
            title = stringResource(R.string.cloud_team_add_people),
            icon = { SettingsTile(Ionicon.PersonAddOutline, SettingsTiles.blue) },
            onClick = onAdd,
            enabled = busy == null && server != null,
            loading = busy == ADD,
            showChevron = false,
            modifier = Modifier.testTag(CloudTags.ADD_PEOPLE),
        )
    }
}

@Composable
private fun TeamMenu(enabled: Boolean, manages: Boolean, onEdit: () -> Unit, onDelete: (() -> Unit)?) {
    var expanded by remember { mutableStateOf(false) }
    Box {
        IconButton(onClick = { expanded = true }, enabled = enabled, modifier = Modifier.testTag(CloudTags.TEAM_MORE)) {
            Icon(Ionicon.EllipsisVertical, 24.dp, HappyTheme.colors.text, contentDescription = stringResource(R.string.cloud_team_more))
        }
        HappyDropdownMenu(expanded, onDismissRequest = { expanded = false }) {
            HappyMenuItem(stringResource(R.string.entity_icon_edit), onClick = { expanded = false; onEdit() }, enabled = manages, modifier = Modifier.testTag(CloudTags.TEAM_EDIT))
            if (onDelete != null) HappyMenuItem(stringResource(R.string.cloud_team_delete), onClick = { expanded = false; onDelete() }, destructive = true)
        }
    }
}

/**
 * Add people: a Material bottom sheet of everyone on the server not
 * directly in the team, each a 56 row with its checkbox, picture and
 * name, and "Add N" once someone is picked.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AddPeopleSheet(candidates: List<TeamMember>, photos: Map<String, String>, onDismiss: () -> Unit, onAdd: (List<String>) -> Unit) {
    var picked by remember { mutableStateOf(emptyList<String>()) }
    TrackOverlay(true, onDismiss)
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        sheetMaxWidth = ContentTokens.sheetMaxWidth,
        containerColor = HappyTheme.colors.surface,
    ) {
        SheetStatusIcons()
        AddPeoplePanel(candidates, photos, picked, { id -> picked = if (id in picked) picked - id else picked + id }, { onAdd(picked) })
    }
}

/** [AddPeopleSheet]'s content: the title, the people, then Add N (48 high), 24 in. */
@Composable
internal fun AddPeoplePanel(candidates: List<TeamMember>, photos: Map<String, String>, picked: List<String>, onPick: (String) -> Unit, onAdd: () -> Unit) {
    val colors = HappyTheme.colors
    Column(
        Modifier.fillMaxWidth().navigationBarsPadding().imePadding().verticalScroll(rememberScrollState()).padding(bottom = InvitesSpec.inset),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Text(
            stringResource(R.string.cloud_team_add_people),
            style = InvitesSpec.title,
            color = colors.text,
            modifier = Modifier.padding(horizontal = InvitesSpec.inset).padding(bottom = 8.dp).semantics { heading() },
        )
        if (candidates.isEmpty()) {
            Text(stringResource(R.string.cloud_team_everyone_in), style = InvitesSpec.detail, color = colors.textSecondary, modifier = Modifier.padding(horizontal = InvitesSpec.inset))
        }
        candidates.forEach { member ->
            val checked = member.accountId in picked
            Row(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = InvitesSpec.row)
                    .toggleable(checked, role = Role.Checkbox, onValueChange = { onPick(member.accountId) })
                    .padding(horizontal = InvitesSpec.inset - 12.dp)
                    .testTag(CloudTags.teamPick(member.accountId)),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Checkbox(checked, onCheckedChange = null, modifier = Modifier.padding(12.dp))
                PersonMark(member.userId ?: member.accountId, member.userId?.let { photos[it] }, MembersSpec.avatar)
                Text(
                    personName(member.name, member.accountId),
                    style = InvitesSpec.name,
                    color = colors.text,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.padding(start = 12.dp).weight(1f),
                )
            }
        }
        if (candidates.isNotEmpty()) {
            Button(
                onClick = onAdd,
                enabled = picked.isNotEmpty(),
                modifier = Modifier.padding(horizontal = InvitesSpec.inset).padding(top = 8.dp).fillMaxWidth().heightIn(min = InvitesSpec.button).testTag(CloudTags.ADD_PEOPLE_CONFIRM),
            ) {
                Text(if (picked.isEmpty()) stringResource(R.string.cloud_team_add_people) else stringResource(R.string.cloud_team_add_count, picked.size))
            }
        }
    }
}
