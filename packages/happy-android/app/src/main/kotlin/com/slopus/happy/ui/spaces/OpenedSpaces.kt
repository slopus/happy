package com.slopus.happy.ui.spaces

import androidx.compose.material3.IconButton
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentLinkStatus
import com.slopus.happy.connection.AgentConnection
import com.slopus.happy.connection.ServerAccess
import com.slopus.happy.spaces.Space
import com.slopus.happy.spaces.SpacePage
import com.slopus.happy.spaces.SpacesClient
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.StartedEffect
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.conflate

/** A window's open items. Only a successfully opened version adds a row, independent of membership. */
@Stable
internal class OpenedSpaces(val connectionId: String, private val dismiss: (String) -> Unit) {
    private var rows by mutableStateOf(emptyList<AgentFeedRow.OpenSpace>())

    fun show(page: SpacePage) {
        val next = AgentFeedRow.OpenSpace(page.space.id, page.title, page.preview)
        rows = if (rows.none { it.id == next.id }) rows + next else rows.map { if (it.id == next.id) next else it }
    }

    fun close(id: String) {
        rows = rows.filterNot { it.id == id }
        dismiss(id)
    }

    fun attach(feed: AgentFeed, id: String): AgentFeed {
        if (id != connectionId || !feed.spaces || rows.isEmpty()) return feed
        val index = feed.rows.indexOf(AgentFeedRow.Artifacts)
        if (index < 0) return feed
        return feed.copy(rows = feed.rows.toMutableList().apply { addAll(index + 1, rows) })
    }

    /** A refresh may rename or remove an item, never resurrect a closed one or change a newer selection. */
    suspend fun refresh(read: suspend (String) -> Space) {
        for (row in rows) {
            val space = try {
                read(row.id)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (e !is AgentApiException || e.status !in setOf(403, 404, 410)) continue
                null
            }
            if (rows.none { it === row }) continue
            rows = rows.mapNotNull {
                when {
                    it !== row -> it
                    space == null || (space.publishedVersion == null && space.draftVersion == null) -> null
                    else -> row.copy(title = space.title, preview = space.previewOnly || row.preview && space.draftVersion != null)
                }
            }
        }
    }
}

internal val LocalOpenedSpaces = compositionLocalOf<OpenedSpaces?> { null }

@Composable
internal fun rememberOpenedSpaces(graph: AppGraph, nav: NavHostController, account: AgentConnection?): OpenedSpaces? {
    if (account == null || account.sessionEnded || account.access != ServerAccess.Active) return null
    val session = remember(account.id, account.userId) { graph.agentSessions.session(account.id) } ?: return null
    val status by session.status.collectAsStateWithLifecycle()
    val available by session.spacesAvailable.collectAsStateWithLifecycle()
    if (!available || status in setOf(AgentLinkStatus.Revoked, AgentLinkStatus.SignInRequired, AgentLinkStatus.UpdateRequired)) return null
    val opened = remember(nav, session, account.id, account.userId, account.instanceId) {
        OpenedSpaces(account.id) { id ->
            val entry = nav.currentBackStackEntry
            if (entry != null && entry.destination.hasRoute<SpaceRoute>()) {
                val route = entry.toRoute<SpaceRoute>()
                if (route.connectionId == account.id && route.id == id) nav.popBackStack()
            }
        }
    }
    StartedEffect(opened) {
        val client = SpacesClient(session.client)
        opened.refresh(client::read)
        session.events.filter(SpacesClient::changes).conflate().collect { opened.refresh(client::read) }
    }
    return opened
}

@Composable
internal fun withOpenedSpaces(feed: AgentFeed, id: String): AgentFeed = LocalOpenedSpaces.current?.attach(feed, id) ?: feed

@Composable
internal fun CloseSpaceButton(row: AgentFeedRow.OpenSpace) {
    val opened = LocalOpenedSpaces.current ?: return
    IconButton(onClick = { opened.close(row.id) }, modifier = Modifier.testTag("space.close.${row.id}")) {
        Icon(Ionicon.Close, 18.dp, HappyTheme.colors.textSecondary, contentDescription = stringResource(R.string.browser_close) + " " + row.title)
    }
}
