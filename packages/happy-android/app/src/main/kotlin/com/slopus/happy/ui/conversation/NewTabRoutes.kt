package com.slopus.happy.ui.conversation

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavGraph
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.content.ContentKind
import com.slopus.happy.messaging.ChannelNames
import com.slopus.happy.messaging.ChannelVisibility
import com.slopus.happy.messaging.MessagingSource
import com.slopus.happy.ui.artifacts.AgentArtifactsRoute
import com.slopus.happy.ui.automations.AutomationsRoute
import com.slopus.happy.ui.backStackEntries
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.connection.PersonMark
import com.slopus.happy.ui.connection.RowTile
import com.slopus.happy.ui.connection.TileMark
import com.slopus.happy.ui.content.look
import com.slopus.happy.ui.content.rememberContentCreation
import com.slopus.happy.ui.feed.AgentFeedRoute
import com.slopus.happy.ui.knowledge.HandbookRoute
import com.slopus.happy.ui.knowledge.MemoryRoute
import com.slopus.happy.ui.messaging.ChannelRoute
import com.slopus.happy.ui.messaging.CreateChannelRoute
import com.slopus.happy.ui.messaging.MessagingPage
import com.slopus.happy.ui.messaging.NewDirectMessageRoute
import com.slopus.happy.ui.messaging.PageWork
import com.slopus.happy.ui.messaging.dmTitle
import com.slopus.happy.ui.messaging.mayCreateChannels
import com.slopus.happy.ui.page
import com.slopus.happy.ui.plugins.PluginsRoute
import com.slopus.happy.ui.vaults.FilesRoute
import com.slopus.happy.ui.widgets.WidgetsRoute
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.serialization.Serializable

/** The New Tab's list ([NewTabScreen]) of the agent connection [connectionId]. */
@Serializable data class NewTabRoute(val connectionId: String)

/** The channel its Channel row picks. */
@Serializable data class NewTabChannelRoute(val connectionId: String)

/** The person or DM its DM row picks. */
@Serializable data class NewTabDmRoute(val connectionId: String)

internal fun NavGraphBuilder.newTabRoutes(graph: AppGraph, nav: NavHostController) {
    page<NewTabRoute> { entry ->
        val id = entry.toRoute<NewTabRoute>().connectionId
        val session = remember(id) { graph.agentSessions.session(id) } ?: return@page
        NewTabScreen(newTabPlaces(nav, entry, session, id), onBack = { nav.goBackFrom(entry) })
    }
    page<NewTabChannelRoute> { entry ->
        val id = entry.toRoute<NewTabChannelRoute>().connectionId
        MessagingPage(graph, id) { session, source -> ChannelPicker(nav, entry, session, source, id) }
    }
    page<NewTabDmRoute> { entry ->
        val id = entry.toRoute<NewTabDmRoute>().connectionId
        MessagingPage(graph, id) { session, source -> DmPicker(nav, entry, session, source, id) }
    }
}

/** Compose: the New Tab's list over where it was opened, one however fast it is tapped. */
fun NavHostController.openNewTab(connectionId: String) = navigate(NewTabRoute(connectionId)) { launchSingleTop = true }

/**
 * The New Tab's list this back stack is still picking from: on top, or under
 * only what it leads through (a picker, and the pages that make a channel or
 * a group DM); null anywhere else.
 */
internal fun NavHostController.newTabEntry(): NavBackStackEntry? =
    backStackEntries.value.asReversed().firstOrNull { entry ->
        val at = entry.destination
        at !is NavGraph && !at.hasRoute<NewTabChannelRoute>() && !at.hasRoute<NewTabDmRoute>() && !at.hasRoute<CreateChannelRoute>() &&
            !at.hasRoute<NewDirectMessageRoute>()
    }?.takeIf { it.destination.hasRoute<NewTabRoute>() }

/** The New Tab's list right under [entry]'s page; null when something else is. */
internal fun NavHostController.newTabUnder(entry: NavBackStackEntry): NavBackStackEntry? =
    backStackEntries.value.takeWhile { it.id != entry.id }.lastOrNull()?.takeIf { it.destination.hasRoute<NewTabRoute>() }

/** Opens [route], somewhere to stay, in the place of the New Tab's list and all it led through: Back goes to where compose was opened. */
internal fun NavHostController.openFromNewTab(route: Any) {
    val list = newTabEntry()
    navigate(route) { if (list != null) popUpTo(list.destination.id) { inclusive = true } }
}

/** Back from [entry]'s page, and only from it: a second tap as it leaves takes nothing more. */
private fun NavHostController.goBackFrom(entry: NavBackStackEntry) {
    if (currentBackStackEntry === entry) popBackStack()
}

/** The list's rows for [session]: Thread, Channel, DM and each kind of content the server makes, then the sections as home's drawer opens them, dimmed where the connection has no such place (Quests left out). */
@Composable
private fun newTabPlaces(nav: NavHostController, entry: NavBackStackEntry, session: AgentSession, connectionId: String): List<NewTabPlace> {
    val source = session.messaging
    val list by remember(source) { source?.list ?: MutableStateFlow(null) }.collectAsStateWithLifecycle()
    val messaging = source != null && list?.available != false
    val feed by session.feed.collectAsStateWithLifecycle()
    val spaces by session.spacesAvailable.collectAsStateWithLifecycle()
    val permissions by session.permissions.collectAsStateWithLifecycle()
    // A tap makes one and opens it, its title to type; one refused says so over the list.
    val create = rememberContentCreation(session) { agentId ->
        if (nav.currentBackStackEntry === entry) nav.openFromNewTab(ConversationRoute(connectionId, agentId, keyboard = true))
    }
    // The kinds the server makes and this app can show, in the server's order, but for those agents alone make.
    val offer by remember(session) { session.contents?.offer ?: MutableStateFlow(null) }.collectAsStateWithLifecycle()

    // One page per visit, however fast its row is tapped.
    fun next(route: Any): () -> Unit = { if (nav.currentBackStackEntry === entry) nav.navigate(route) }
    fun leave(route: Any): () -> Unit = { if (nav.currentBackStackEntry === entry) nav.openFromNewTab(route) }

    @Composable
    fun goTo(key: String, label: Int, description: Int, animation: NewTabAnimation, enabled: Boolean, route: Any) =
        NewTabPlace(NewTabTags.goTo(key), stringResource(label), stringResource(description), animation, enabled, leave(route))
    @Composable
    fun make(kind: ContentKind): NewTabPlace? {
        val look = kind.look
        return NewTabPlace(NewTabTags.make(kind), stringResource(look.word), stringResource(look.description ?: return null), (look.art ?: return null).animation, permissions.canWrite) {
            if (nav.currentBackStackEntry === entry) create(kind)
        }
    }
    return listOf(
        NewTabPlace(
            NewTabTags.THREAD, stringResource(R.string.new_tab_thread), stringResource(R.string.new_tab_thread_description), NewTabAnimation.Thread, true,
            next(ConversationRoute(connectionId, keyboard = true)),
        ),
        NewTabPlace(
            NewTabTags.CHANNEL, stringResource(R.string.new_tab_channel), stringResource(R.string.new_tab_channel_description), NewTabAnimation.Channel, messaging,
            next(NewTabChannelRoute(connectionId)),
        ),
        NewTabPlace(
            NewTabTags.DM, stringResource(R.string.new_tab_dm), stringResource(R.string.new_tab_dm_description), NewTabAnimation.Dm, messaging,
            next(NewTabDmRoute(connectionId)),
        ),
    ) + offer?.kinds.orEmpty().mapNotNull { make(it) } + listOfNotNull(
        goTo("spaces", R.string.spaces_title, R.string.new_tab_spaces_description, NewTabAnimation.Spaces, spaces, AgentArtifactsRoute(connectionId, spaces = true)),
        goTo("plugins", R.string.plugins_title, R.string.new_tab_plugins_description, NewTabAnimation.Plugins, AgentFeedRow.Plugins in feed.rows, PluginsRoute(connectionId)),
        goTo("automations", R.string.automations_title, R.string.new_tab_automations_description, NewTabAnimation.Automations, AgentFeedRow.Automations in feed.rows, AutomationsRoute(connectionId)),
        goTo("widgets", R.string.widgets_title, R.string.new_tab_widgets_description, NewTabAnimation.Widgets, AgentFeedRow.Widgets in feed.rows, WidgetsRoute(connectionId)),
        goTo("artifacts", R.string.artifacts_title, R.string.new_tab_artifacts_description, NewTabAnimation.Artifacts, AgentFeedRow.Artifacts in feed.rows, AgentArtifactsRoute(connectionId)),
        goTo("activity", R.string.feed_title, R.string.new_tab_activity_description, NewTabAnimation.Activity, feed.rows.any { it is AgentFeedRow.Feed }, AgentFeedRoute(connectionId)),
        // Quests has no row at all where the server doesn't show them.
        if (AgentFeedRow.Quests !in feed.rows) null
        else goTo("quests", R.string.quests_title, R.string.new_tab_quests_description, NewTabAnimation.Quests, true, com.slopus.happy.ui.quests.QuestsRoute(connectionId)),
        goTo("handbook", R.string.handbook_title, R.string.new_tab_handbook_description, NewTabAnimation.Handbook, AgentFeedRow.Handbook in feed.rows, HandbookRoute(connectionId)),
        goTo("memory", R.string.memory_title, R.string.new_tab_memory_description, NewTabAnimation.Memory, AgentFeedRow.Memory in feed.rows, MemoryRoute(connectionId)),
        goTo("files", R.string.vaults_files_title, R.string.new_tab_files_description, NewTabAnimation.Files, AgentFeedRow.Files in feed.rows, FilesRoute(connectionId)),
    )
}

/** A picker's one open or make at a time, and the row it is of. */
internal class NewTabPickHolder : ViewModel() {
    val work = PageWork(viewModelScope)
    private var asked by mutableStateOf<String?>(null)
    val working: String? get() = asked.takeIf { work.busy }
    /** One channel per name for this page: a make tried again after a lost answer makes no second one. */
    private val mutations = HashMap<String, String>()

    fun run(key: String, context: Context, block: suspend () -> Unit) {
        if (work.busy) return
        asked = key
        work.run(context, block)
    }

    fun mutationId(name: String): String = mutations.getOrPut(name) { AgentClient.newId() }
}

@Composable
private fun ChannelPicker(nav: NavHostController, entry: NavBackStackEntry, session: AgentSession, source: MessagingSource, connectionId: String) {
    val holder = viewModel { NewTabPickHolder() }
    val context = LocalContext.current
    val list by source.list.collectAsStateWithLifecycle()
    val feed by session.feed.collectAsStateWithLifecycle()
    val permissions by session.permissions.collectAsStateWithLifecycle()
    val rows = feed.rows.filterIsInstance<AgentFeedRow.Channel>().sortedByDescending { list[it.channelId]?.channel?.lastMessageAt ?: 0L }
    val names = rows.mapTo(HashSet()) { it.name }
    // Left meanwhile, a channel made still is, and home lists it; nothing opens over where the person went.
    fun open(channelId: String) { if (nav.currentBackStackEntry === entry) nav.openFromNewTab(ChannelRoute(connectionId, channelId)) }
    val canCreate = permissions.mayCreateChannels()
    val creates = stringResource(R.string.new_tab_create_channel)
    NewTabFinderScreen(
        title = stringResource(R.string.new_tab_channel),
        finder = NewTabFinder(
            placeholder = stringResource(R.string.new_tab_find_channel),
            newLabel = stringResource(R.string.new_tab_new_channel).takeIf { canCreate },
            onNew = { if (nav.currentBackStackEntry === entry) nav.navigate(CreateChannelRoute(connectionId)) },
            recent = rows.map { row -> NewTabItem("channel-${row.channelId}", row.name, { open(row.channelId) }) { NewTabChannelMark(row.private) } },
            create = { typed ->
                ChannelNames.normalize(typed.removePrefix("#")).takeIf { canCreate && ChannelNames.valid(it) && it !in names }?.let { name ->
                    val key = "create-$name"
                    NewTabItem(key, creates.format(name), {
                        holder.run(key, context) { open(source.create(name, "", ChannelVisibility.Public, emptyList(), holder.mutationId(name)).id) }
                    }) { AddMark() }
                }
            },
        ),
        working = holder.working,
        notice = holder.work.notice,
        onNoticeClosed = { holder.work.notice = null },
        onBack = { nav.goBackFrom(entry) },
    )
}

/** People only: the DMs the reader has, and the teammates they have none with. No bots or agents. */
@Composable
private fun DmPicker(nav: NavHostController, entry: NavBackStackEntry, session: AgentSession, source: MessagingSource, connectionId: String) {
    val holder = viewModel { NewTabPickHolder() }
    val context = LocalContext.current
    val list by source.list.collectAsStateWithLifecycle()
    val feed by session.feed.collectAsStateWithLifecycle()
    val people by session.people.collectAsStateWithLifecycle()
    val catalog by session.catalog.collectAsStateWithLifecycle()
    val someone = stringResource(R.string.messaging_someone)
    val rows = feed.rows.filterIsInstance<AgentFeedRow.DirectMessage>().sortedByDescending { list[it.channelId]?.channel?.lastMessageAt ?: 0L }
    val met = rows.filter { it.people.size == 1 }.mapTo(HashSet()) { it.people.single().id }
    fun open(channelId: String) { if (nav.currentBackStackEntry === entry) nav.openFromNewTab(ChannelRoute(connectionId, channelId)) }
    NewTabFinderScreen(
        title = stringResource(R.string.new_tab_dm),
        finder = NewTabFinder(
            placeholder = stringResource(R.string.new_tab_find_dm),
            newLabel = stringResource(R.string.new_tab_new_group_dm),
            onNew = { if (nav.currentBackStackEntry === entry) nav.navigate(NewDirectMessageRoute(connectionId)) },
            recent = rows.map { row ->
                NewTabItem("dm-${row.channelId}", dmTitle(row.people), { open(row.channelId) }) {
                    val other = row.people.singleOrNull()
                    if (other == null) TileMark(Ionicon.PeopleOutline, RowTile.Teal, NewTabSpec.rowMark) else PersonMark(other.id, other.photo, NewTabSpec.rowMark)
                }
            },
            people = people.values.filter { it.id != catalog.userId && it.id !in met }.sortedBy { it.name.lowercase() }.map { user ->
                val key = "person-${user.id}"
                NewTabItem(key, user.name.ifBlank { someone }, { holder.run(key, context) { open(source.openDm(listOf(user.id)).id) } }) { PersonMark(user.id, user.photo, NewTabSpec.rowMark) }
            },
        ),
        working = holder.working,
        notice = holder.work.notice,
        onNoticeClosed = { holder.work.notice = null },
        onBack = { nav.goBackFrom(entry) },
    )
}
