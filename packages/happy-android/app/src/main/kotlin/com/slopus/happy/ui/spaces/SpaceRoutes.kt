package com.slopus.happy.ui.spaces

import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentLinkStatus
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.browser.BrowserProxy
import com.slopus.happy.spaces.Space
import com.slopus.happy.spaces.SpacePage
import com.slopus.happy.spaces.SpacesClient
import com.slopus.happy.spaces.SpacesPage
import com.slopus.happy.ui.artifacts.PlaceScaffold
import com.slopus.happy.ui.artifacts.computerName
import com.slopus.happy.ui.browser.BrowserPage
import com.slopus.happy.ui.browser.BrowserView
import com.slopus.happy.ui.browser.rememberBrowserState
import com.slopus.happy.ui.cards.CardNote
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.components.StartedEffect
import com.slopus.happy.ui.page
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable

@Serializable data class SpaceRoute(val connectionId: String, val id: String, val preview: Boolean = false)

fun NavGraphBuilder.spaceRoutes(graph: AppGraph, nav: NavHostController) {
    page<SpaceRoute> { entry ->
        val route = entry.toRoute<SpaceRoute>()
        SpaceHost(graph, nav, route.connectionId) { session, client, refresh, changed ->
            SpaceEntry(nav, route, session, client, refresh, changed, computerName(graph, route.connectionId))
        }
    }
}

/** Resolve the original connection, including on restoration. A lost capability or sign-in tears down its WebView. */
@Composable
private fun SpaceHost(
    graph: AppGraph, nav: NavHostController, connectionId: String,
    content: @Composable (AgentSession, SpacesClient, Int, () -> Unit) -> Unit,
) {
    val accounts by graph.agentConnections.accounts.collectAsStateWithLifecycle()
    val session = remember(connectionId, accounts) { if (accounts.any { it.id == connectionId }) graph.agentSessions.session(connectionId) else null }
    val available = session?.spacesAvailable?.collectAsStateWithLifecycle()?.value == true
    val status = session?.status?.collectAsStateWithLifecycle()?.value
    if (session == null || !available || status == AgentLinkStatus.Revoked || status == AgentLinkStatus.SignInRequired || status == AgentLinkStatus.UpdateRequired) {
        PlaceScaffold(stringResource(R.string.spaces_title), { nav.popBackStack() }, "spaces.unavailable") {
            CardNote(stringResource(R.string.spaces_unavailable))
        }
        return
    }
    key(session, accounts.firstOrNull { it.id == connectionId }?.userId) {
        val client = remember { SpacesClient(session.client) }
        var revision by remember { mutableIntStateOf(0) }
        StartedEffect(session) {
            session.events.collect { if (SpacesClient.changes(it)) revision++ }
        }
        content(session, client, revision) { revision++ }
    }
}

/** Server-filtered lists. A new query owns its own pages, so a late answer never replaces a different search. */
@Composable
internal fun ArtifactSpaces(graph: AppGraph, nav: NavHostController, connectionId: String, query: String) {
    SpaceHost(graph, nav, connectionId) { session, client, revision, refresh ->
        SpacesEntry(nav, connectionId, session, client, revision, refresh, query)
    }
}

@Composable
private fun SpacesEntry(nav: NavHostController, connectionId: String, session: AgentSession, client: SpacesClient, revision: Int, refresh: () -> Unit, query: String) {
    val people by session.team.users.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf(false) }
    var list by remember(query) { mutableStateOf<SpaceList?>(null) }
    var failed by remember(query) { mutableStateOf(false) }
    StartedEffect(query, revision) {
        if (query.isNotBlank()) delay(250)
        try {
            val answer = kotlinx.coroutines.coroutineScope {
                val joined = async { client.list(true, query) }
                val discover = async { client.list(false, query) }
                SpaceList(joined.await(), discover.await())
            }
            list = answer
            failed = false
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            list = null
            failed = true
        }
    }
    fun run(action: suspend () -> Unit) {
        if (busy) return
        busy = true
        scope.launch {
            try { action() } catch (e: CancellationException) { throw e } catch (_: Exception) {
                error = true
                refresh()
            } finally { busy = false }
        }
    }
    SpacesScreen(
        list, query, people,
        onOpen = { nav.navigate(SpaceRoute(connectionId, it.id, it.previewOnly)) },
        onJoin = { space, join -> run { client.join(space.id, join); refresh() } },
        onMore = { joined ->
            val current = list
            if (current != null) run {
                val before = if (joined) current.joined else current.discover
                val more = client.list(joined, query, before.nextPageCursor)
                val page = SpacesPage((before.spaces + more.spaces).distinctBy(Space::id), more.nextPageCursor)
                if (list === current) list = if (joined) current.copy(joined = page) else current.copy(discover = page)
            }
        },
        onRetry = refresh, failed = failed, busy = busy,
    )
    if (error) SpaceError { error = false }
}

/** The published page and preview are separate reads, synthetic origins, profiles, and data routes. */
@Composable
private fun SpaceEntry(
    nav: NavHostController, route: SpaceRoute, session: AgentSession, client: SpacesClient, revision: Int, refresh: () -> Unit, computer: String,
) {
    val people by session.team.users.collectAsStateWithLifecycle()
    val status by session.status.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    var preview by rememberSaveable { mutableStateOf(route.preview) }
    var accessChange by remember { mutableIntStateOf(0) }
    var page by remember(preview) { mutableStateOf<SpacePage?>(null) }
    var failed by remember(preview) { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf(false) }
    var conflict by remember { mutableStateOf(false) }
    StartedEffect(preview, revision) {
        try {
            page = client.page(route.id, preview)
            failed = false
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            page = null
            failed = true
        }
    }
    fun write(action: suspend () -> Unit) {
        if (busy) return
        busy = true
        scope.launch {
            try { action() } catch (e: CancellationException) { throw e } catch (e: Exception) {
                conflict = e is AgentApiException && e.status in setOf(409, 412)
                error = true
            } finally {
                busy = false
                refresh()
            }
        }
    }
    val shown = page
    val opened = LocalOpenedSpaces.current
    if (shown != null && com.slopus.happy.ui.components.LocalPageActive.current && opened?.connectionId == route.connectionId) {
        LaunchedEffect(opened, shown) { opened.show(shown) }
    }
    PlaceScaffold(
        title = shown?.title ?: stringResource(R.string.spaces_space),
        subtitle = shown?.let { spaceVersion(it.preview, it.number) }, onBack = { nav.popBackStack() }, tag = "space.viewer",
        actions = {
            if (shown != null) key(shown.space.version, shown.preview) {
                var showingMemory by remember { mutableStateOf(false) }
                SpaceMenu(shown, people, busy,
                    memory = { showingMemory = true },
                    switch = { preview = !preview },
                    join = { write { client.join(route.id, it) } },
                    share = { write { client.share(shown.space, it) } },
                    draft = { publish -> write {
                        val updated = client.draft(shown.space, publish)
                        if (updated.publishedVersion == null) nav.popBackStack() else preview = false
                    } },
                    fork = { write {
                        val fork = client.fork(shown)
                        nav.navigate(SpaceRoute(route.connectionId, fork.id, preview = true))
                    } },
                )
                if (showingMemory) SpaceMemoryDialog(
                    shown, read = { client.memoryAccess(shown) }, dismiss = { showingMemory = false },
                    change = { allow -> write {
                        client.setMemoryWrite(shown, allow)
                        // Start the app again so its SDK and any open streams see the new access.
                        accessChange++
                    } },
                )
            }
        },
    ) {
        when {
            failed -> RetryNote(refresh)
            shown == null -> CardNote(stringResource(R.string.messaging_loading))
            else -> key(shown.space.id, shown.preview, shown.number, accessChange) {
                BrowserView(
                    state = rememberBrowserState(), computer = computer, agentStatus = status,
                    prepare = {
                        BrowserPage.artifact({ authority -> BrowserProxy.Scope.Space(session.client, authority, shown) }, shown.space.id, "index.html")
                    },
                )
            }
        }
    }
    if (error) SpaceError(conflict) { error = false }
}

@Composable
private fun SpaceError(conflict: Boolean = false, dismiss: () -> Unit) {
    val text = stringResource(if (conflict) R.string.spaces_conflict else R.string.cloud_failed)
    HappyAlert(Alert(text, buttons = listOf(AlertButton(stringResource(R.string.common_ok)))), onDismiss = dismiss)
}
