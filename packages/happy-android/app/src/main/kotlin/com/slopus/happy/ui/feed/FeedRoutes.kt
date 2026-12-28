package com.slopus.happy.ui.feed

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.agent.AgentCatalog
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.feed.FeedLibrary
import com.slopus.happy.feed.FeedRow
import com.slopus.happy.feed.FeedRows
import com.slopus.happy.feed.FeedTarget
import com.slopus.happy.ui.artifacts.openArtifact
import com.slopus.happy.ui.conversation.openConversation
import com.slopus.happy.ui.page
import com.slopus.happy.ui.surfaces.openSurface
import com.slopus.happy.ui.vaults.openVault
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable

/** The person's Feed on one agent connection, home's Feed row. */
@Serializable data class AgentFeedRoute(val connectionId: String)

/** The Feed's screen. AgentConnectionRoutes registers it with the agent's other places. */
fun NavGraphBuilder.feedRoutes(graph: AppGraph, nav: NavHostController) {
    page<AgentFeedRoute> { entry ->
        val route = entry.toRoute<AgentFeedRoute>()
        WithPictures(graph, route.connectionId) { AgentFeed(graph, nav, route) }
    }
}

/** The connection's pictures for the faces drawn under [content] (a bot's avatar, a member's photo): without them only their ThumbHashes show. */
@Composable
internal fun WithPictures(graph: AppGraph, connectionId: String, content: @Composable () -> Unit) {
    val session = remember(connectionId) { graph.agentSessions.session(connectionId) }
    androidx.compose.runtime.CompositionLocalProvider(com.slopus.happy.ui.connection.LocalAgentPictures provides session?.pictures, content = content)
}

/** Where an entry opened is told seen, past the screen's own leaving. */
private class FeedHolder : ViewModel()

@Composable
private fun AgentFeed(graph: AppGraph, nav: NavHostController, route: AgentFeedRoute) {
    val session = remember(route.connectionId) { graph.agentSessions.session(route.connectionId) }
    if (session == null) {
        FeedScreen(FeedLibrary.State(available = false, loaded = true), emptyList(), AgentCatalog(loaded = true), FeedActions(onBack = { nav.popBackStack() }))
        return
    }
    val library = session.feedLibrary
    val lookups = session.feedLookups
    val state by library.state.collectAsStateWithLifecycle()
    val catalog by session.catalog.collectAsStateWithLifecycle()
    val found by lookups.found.collectAsStateWithLifecycle()
    val photo = rememberProfilePhoto(session)
    val users by session.team.users.collectAsStateWithLifecycle()
    // Being here reads everything, and what was new stays marked until the person leaves; what entries name that the catalog doesn't hold, as they come.
    DisposableEffect(library) {
        library.enter()
        onDispose { library.leave() }
    }
    LaunchedEffect(state.items) { lookups.want(state.items) }
    LaunchedEffect(session, state.items, catalog.sidebarOnly) {
        if (catalog.sidebarOnly) {
            val tasks = state.items.filter { it.subject.type == "task" }.map { it.subject.id }.distinct()
            for (id in tasks) session.meetTask(id)
        }
    }
    val rows by produceState(emptyList<FeedRow>(), state, catalog, found, photo, users) {
        value = withContext(Dispatchers.Default) { FeedRows.make(state.items, state::isUnread, catalog, found, route.connectionId, photo, users) }
    }
    val scope = viewModel { FeedHolder() }.viewModelScope
    FeedScreen(
        state = state,
        rows = rows,
        catalog = catalog,
        actions = remember(library, nav) {
            FeedActions(
                onBack = { nav.popBackStack() },
                onOpen = { row ->
                    library.state.value.items.firstOrNull { it.id == row.id }?.let { scope.launch { library.open(it) } }
                    nav.openFeedTarget(graph, route.connectionId, row.target)
                },
                onRefresh = library::refresh,
                onLoadMore = library::loadMore,
                onFilter = library::show,
            )
        },
        covers = session.feedCovers,
    )
}

/** The person's profile photo's ThumbHash, read and then followed, for their face on the Feed. */
@Composable
private fun rememberProfilePhoto(session: AgentSession): String? {
    LaunchedEffect(session) { session.profile.refresh() }
    val profile by session.profile.state.collectAsStateWithLifecycle()
    return profile.thumbhash
}

/**
 * Where a Feed row goes (iOS `FeedOpening`): a task's or bot's chat, a
 * vault's page, an artifact's viewer. Chats count themselves read;
 * Vaults and artifacts tell the Feed they were opened.
 */
private fun NavHostController.openFeedTarget(graph: AppGraph, connectionId: String, target: FeedTarget?) {
    when (target) {
        is FeedTarget.Chat -> openConversation(connectionId, target.agentId)
        is FeedTarget.Vault -> openVault(graph, connectionId, target.id, target.name)
        is FeedTarget.Surface -> openSurface(graph, connectionId, target.id)
        is FeedTarget.Artifact -> openArtifact(connectionId, target.ref)
        null -> Unit
    }
}
