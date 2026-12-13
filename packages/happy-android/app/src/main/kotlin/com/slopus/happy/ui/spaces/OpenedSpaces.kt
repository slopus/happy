package com.slopus.happy.ui.spaces

import androidx.compose.material3.IconButton
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.SavedStateHandle
import androidx.navigation.NavHostController
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentFeedSection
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
internal class OpenedSpaces(val connectionId: String) {
    private var rows by mutableStateOf(emptyList<AgentFeedRow.OpenSpace>(), referentialEqualityPolicy())

    /** All entry points push a fresh route. Back and data refresh reuse its saved marker. */
    fun opened(entry: SavedStateHandle, page: SpacePage) {
        if (entry.get<Boolean>(RECORDED) == true) return
        entry[RECORDED] = true
        val next = AgentFeedRow.OpenSpace(page.space.id, page.title, page.preview)
        // Even when already first, give a reopen a fresh identity so older reads cannot overwrite it.
        rows = listOf(next) + rows.filterNot { it.id == next.id }
    }

    fun remove(id: String) {
        rows = rows.filterNot { it.id == id }
    }

    fun attach(feed: AgentFeed, id: String): AgentFeed {
        if (id != connectionId || !feed.spaces || rows.isEmpty()) return feed
        // Follow Places and the entire Bots block, before the first pinned group, task, or project.
        val index = feed.rows.indexOfFirst {
            it is AgentFeedRow.Section && it.section != AgentFeedSection.Places && it.section != AgentFeedSection.Bots
        }.let { if (it < 0) feed.rows.size else it }
        return feed.copy(rows = feed.rows.toMutableList().apply {
            add(index, AgentFeedRow.Section(AgentFeedSection.Spaces))
            addAll(index + 1, rows)
        })
    }

    /** A refresh may rename or remove an item, never resurrect a closed one or change a newer selection. */
    suspend fun refresh(read: suspend (String) -> Space) {
        for (row in rows) {
            if (rows.none { it === row }) continue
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

    private companion object { const val RECORDED = "space.sidebar.recorded" }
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
        OpenedSpaces(account.id)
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
internal fun RemoveSpaceShortcut(row: AgentFeedRow.OpenSpace) {
    val opened = LocalOpenedSpaces.current ?: return
    IconButton(onClick = { opened.remove(row.id) }, modifier = Modifier.testTag("space.remove.${row.id}")) {
        Icon(Ionicon.Close, 18.dp, HappyTheme.colors.textSecondary, contentDescription = stringResource(R.string.spaces_remove_shortcut, row.title))
    }
}
