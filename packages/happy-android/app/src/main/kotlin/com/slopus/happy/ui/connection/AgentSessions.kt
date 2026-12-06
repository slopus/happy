package com.slopus.happy.ui.connection

import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.projects
import com.slopus.happy.agent.rootWorkspaceNames
import com.slopus.happy.ui.artifacts.PlaceMessage
import com.slopus.happy.ui.artifacts.PlaceScaffold
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.LoadingIndicator
import com.slopus.happy.ui.components.rememberReduceMotion
import com.slopus.happy.ui.conversation.openConversation
import com.slopus.happy.ui.feed.WithPictures
import com.slopus.happy.ui.page
import kotlinx.serialization.Serializable

/** The phone drawer's Sessions on one agent connection: its projects, their worktrees and their conversations, as a tree. */
@Serializable data class AgentSessionsRoute(val connectionId: String)

object AgentSessionsTags {
    const val SCREEN = "agentSessions"
    const val LIST = "agentSessions.list"
    const val EMPTY = "agentSessions.empty"
}

/** The Sessions screen. AgentConnectionRoutes registers it with the agent's other places. */
fun NavGraphBuilder.sessionsRoutes(graph: AppGraph, nav: NavHostController) {
    page<AgentSessionsRoute> { entry ->
        val route = entry.toRoute<AgentSessionsRoute>()
        WithPictures(graph, route.connectionId) { AgentSessions(graph, nav, route) }
    }
}

@Composable
private fun AgentSessions(graph: AppGraph, nav: NavHostController, route: AgentSessionsRoute) {
    val session = remember(route.connectionId) { graph.agentSessions.session(route.connectionId) }
    // Home's own feed, so the tree is as live as home: no refresh of its own.
    val feed = session?.feed?.collectAsStateWithLifecycle()?.value ?: AgentFeed(loaded = true)
    val catalog = session?.catalog?.collectAsStateWithLifecycle()?.value
    val names = remember(catalog?.projects, catalog?.workspaces) { catalog?.rootWorkspaceNames().orEmpty() }
    AgentSessionsScreen(
        feed = remember(feed, names) { feed.projects(names) },
        onBack = { nav.popBackStack() },
        onOpen = { agentId -> nav.openConversation(route.connectionId, agentId) },
    )
}

/** The drawer's Sessions mark: chat bubbles on a blue tile, as its other places wear theirs. */
@Composable
internal fun SessionsMark() = TileMark(Ionicon.ChatbubblesOutline, RowTile.Blue)

/**
 * The phone drawer's Sessions (Kirill): the place's bar ([PlaceScaffold])
 * titled Sessions over the projects' tree ([projects]) in home's rows
 * ([agentHomeRows]): one card 8 under the bar, 16 from the column's sides.
 * A project, then its root workspace ("main", first, while it has
 * conversations) and each worktree a level in, are headers
 * ([AgentHomeSpec.header]): the row's layout and lanes, smaller (34 high
 * at the default font scale, 13/18 secondary text, a 20 mark centred in
 * the 30 lane), a heading that nothing presses. Conversations are home's
 * 48 rows a level further in, subtasks under them; they shimmer while
 * they run, wear home's waiting or unread dot, and a tap opens one.
 */
@Composable
fun AgentSessionsScreen(
    feed: AgentFeed,
    onBack: () -> Unit,
    onOpen: (String) -> Unit,
) {
    val reduceMotion = rememberReduceMotion()
    val items = remember(feed) { agentHomeItems(feed) }
    PlaceScaffold(title = stringResource(R.string.tabs_sessions), onBack = onBack, tag = AgentSessionsTags.SCREEN) {
        when {
            !feed.loaded -> LoadingIndicator()
            items.isEmpty() -> PlaceMessage(stringResource(R.string.home_no_sessions_title), Modifier.testTag(AgentSessionsTags.EMPTY))
            else -> {
                val bottom = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
                LazyColumn(
                    Modifier.fillMaxSize().testTag(AgentSessionsTags.LIST),
                    contentPadding = PaddingValues(bottom = AgentHomeSpec.cardGap + bottom),
                ) {
                    agentHomeRows(items, reduceMotion, onOpen = onOpen, onOpenArtifacts = {}, onOpenSurface = {}, headers = true)
                }
            }
        }
    }
}
