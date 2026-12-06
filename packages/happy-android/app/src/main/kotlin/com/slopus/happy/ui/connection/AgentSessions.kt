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
import com.slopus.happy.agent.SessionIsland
import com.slopus.happy.agent.SessionLane
import com.slopus.happy.agent.SessionLine
import com.slopus.happy.agent.projectSessions
import com.slopus.happy.ui.artifacts.PlaceMessage
import com.slopus.happy.ui.artifacts.PlaceScaffold
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.LoadingIndicator
import com.slopus.happy.ui.components.HomeCardPlace
import com.slopus.happy.ui.components.HomeCardRow
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Octicon
import com.slopus.happy.ui.theme.HappyTheme
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.items
import androidx.compose.ui.unit.dp
import com.slopus.happy.ui.conversation.openConversation
import com.slopus.happy.ui.feed.WithPictures
import com.slopus.happy.ui.page
import kotlinx.serialization.Serializable

/** The phone drawer's Sessions on one agent connection: its projects' and worktrees' conversations, one card per project. */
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
    // Home's own feed, so the list is as live as home: no refresh of its own.
    val feed = session?.feed?.collectAsStateWithLifecycle()?.value ?: AgentFeed(loaded = true)
    AgentSessionsScreen(
        loaded = feed.loaded,
        islands = remember(feed) { feed.projectSessions() },
        onBack = { nav.popBackStack() },
        onOpen = { agentId -> nav.openConversation(route.connectionId, agentId) },
    )
}

/** The drawer's Sessions mark: chat bubbles on a blue tile, as its other places wear theirs. */
@Composable
internal fun SessionsMark() = TileMark(Ionicon.ChatbubblesOutline, RowTile.Blue)

/** A row of the Sessions list as it stands in its island. */
private data class SessionsItem(val line: SessionLine, val place: HomeCardPlace, val gap: Boolean)

/**
 * The phone drawer's Sessions (Kirill): the place's bar ([PlaceScaffold])
 * titled Sessions over one card per project ([projectSessions]), home's
 * cards (16 from the column's sides, 26 corners, 8 under the bar, 24
 * apart), every row home's 48 conversation row ([ConversationRow]): the
 * project's own conversations first, the first wearing the project's 30
 * mark; then each worktree's, the first wearing the branch glyph (a 20
 * Octicon in the secondary ink, centred in the 30 lane), the same for every
 * worktree; the others' lanes empty, so every title starts 42 into the
 * card. Titles shimmer while they run, home's waiting or unread dot at the
 * end; a tap opens the conversation.
 */
@Composable
fun AgentSessionsScreen(
    loaded: Boolean,
    islands: List<SessionIsland>,
    onBack: () -> Unit,
    onOpen: (String) -> Unit,
) {
    val items = remember(islands) {
        islands.flatMapIndexed { i, island ->
            island.lines.mapIndexed { j, line -> SessionsItem(line, HomeCardPlace(first = j == 0, last = j == island.lines.lastIndex), gap = j == 0 && i > 0) }
        }
    }
    PlaceScaffold(title = stringResource(R.string.tabs_sessions), onBack = onBack, tag = AgentSessionsTags.SCREEN) {
        when {
            !loaded -> LoadingIndicator()
            items.isEmpty() -> PlaceMessage(stringResource(R.string.home_no_sessions_title), Modifier.testTag(AgentSessionsTags.EMPTY))
            else -> {
                val bottom = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
                LazyColumn(
                    Modifier.fillMaxSize().testTag(AgentSessionsTags.LIST),
                    contentPadding = PaddingValues(top = AgentHomeSpec.contentTop, bottom = AgentHomeSpec.cardGap + bottom),
                ) {
                    items(items, key = { it.line.key }) { item ->
                        val line = item.line
                        HomeCardRow(
                            place = item.place,
                            height = AgentHomeSpec.rowHeight(),
                            dividerStart = AgentHomeSpec.markInset + AgentHomeSpec.mark + AgentHomeSpec.markGap,
                            modifier = if (item.gap) Modifier.padding(top = AgentHomeSpec.cardGap) else Modifier,
                            tag = AgentHomeTags.row(line.key),
                        ) {
                            ConversationRow(line.row, onOpen, lane = { SessionLaneMark(line.lane) })
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SessionLaneMark(lane: SessionLane?) {
    when (lane) {
        is SessionLane.Project -> FolderMarkView(lane.mark, AgentHomeSpec.mark)
        SessionLane.Worktree -> Icon(Octicon.GitBranch, AgentSessionsSpec.branch, HappyTheme.colors.textSecondary)
        null -> Unit
    }
}

object AgentSessionsSpec {
    /** The worktree's branch glyph, centred in the 30 mark lane. */
    val branch = 20.dp
}
