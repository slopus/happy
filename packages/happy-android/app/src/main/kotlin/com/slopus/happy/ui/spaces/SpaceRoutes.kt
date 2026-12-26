package com.slopus.happy.ui.spaces

import androidx.compose.runtime.*
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentLinkStatus
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.browser.BrowserProxy
import com.slopus.happy.spaces.SpaceReadState
import com.slopus.happy.spaces.visibleSpaceRead
import com.slopus.happy.spaces.retrySpaceRead
import com.slopus.happy.spaces.spacePages
import com.slopus.happy.spaces.transientSpaceRead
import com.slopus.happy.connection.ServerAccess
import com.slopus.happy.spaces.SpaceTarget
import com.slopus.happy.spaces.SpacesClient
import com.slopus.happy.ui.browser.SpaceInsets
import com.slopus.happy.ui.artifacts.computerName
import com.slopus.happy.ui.artifacts.openBrowser
import com.slopus.happy.ui.connection.LocalHappyLinks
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

/** All taps and links go through one guard. Preserve the surface below the full-screen route. */
internal fun NavHostController.openSpace(route: SpaceRoute) {
    val current = currentBackStackEntry
    if (current != null && current.destination.hasRoute<SpaceRoute>() && current.toRoute<SpaceRoute>() == route) return
    navigate(route)
}

fun NavGraphBuilder.spaceRoutes(graph: AppGraph, nav: NavHostController) {
    page<SpaceRoute> { entry ->
        val route = entry.toRoute<SpaceRoute>()
        val happyLinks = LocalHappyLinks.current
        SpaceWindow(back = { if (nav.currentBackStackEntry == entry) nav.popBackStack() }) { insets ->
            SpaceHost(graph, route.connectionId) { session, client, revision, refresh ->
                val context = androidx.compose.ui.platform.LocalContext.current
                val link = remember(route.id, route.connectionId) {
                    com.slopus.happy.ui.connection.shareLink(graph, route.connectionId, com.slopus.happy.agent.HappyLink.Space(route.id))
                }
                SpaceEntry(
                    route, session, client, revision, computerName(graph, route.connectionId), insets, entry.savedStateHandle,
                    onOpenElsewhere = { url ->
                        if (nav.currentBackStackEntry == entry && happyLinks?.open(url, route.connectionId) != true) {
                            nav.openBrowser(route.connectionId, url)
                        }
                    },
                    link = link?.let { { com.slopus.happy.ui.shares.shareLinkSheet(context, it) } },
                    refresh = refresh,
                )
            }
        }
    }
}

/** Resolve the original connection, including on restoration. A lost capability or sign-in tears down its WebView. */
@Composable
private fun SpaceHost(
    graph: AppGraph, connectionId: String,
    content: @Composable (AgentSession, SpacesClient, Int, () -> Unit) -> Unit,
) {
    val accounts by graph.agentConnections.accounts.collectAsStateWithLifecycle()
    val account = accounts.firstOrNull { it.id == connectionId && !it.sessionEnded && !it.signInRequired && it.access == ServerAccess.Active }
    val session = remember(account) { account?.let { graph.agentSessions.session(it.id) } }
    val available = session?.spacesAvailable?.collectAsStateWithLifecycle()?.value == true
    val status = session?.status?.collectAsStateWithLifecycle()?.value
    if (session == null || !available || status == AgentLinkStatus.Revoked || status == AgentLinkStatus.SignInRequired || status == AgentLinkStatus.UpdateRequired) {
        CardNote(stringResource(R.string.spaces_unavailable))
        return
    }
    key(session, account?.userId, account?.instanceId) {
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
    SpaceHost(graph, connectionId) { session, client, revision, refresh ->
        SpacesEntry(graph, nav, connectionId, session, client, revision, refresh, query)
    }
}

@Composable
private fun SpacesEntry(graph: AppGraph, nav: NavHostController, connectionId: String, session: AgentSession, client: SpacesClient, revision: Int, refresh: () -> Unit, query: String) {
    val people by session.team.users.collectAsStateWithLifecycle()
    val sharesAvailable by session.sharesAvailable.collectAsStateWithLifecycle()
    val shareSheet = com.slopus.happy.ui.shares.LocalShareSheet.current
    val context = androidx.compose.ui.platform.LocalContext.current
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf(false) }
    var conflict by remember { mutableStateOf(false) }
    var memory by remember { mutableStateOf<SpaceTarget?>(null) }
    var list by remember(query) { mutableStateOf<SpaceList?>(null) }
    var failed by remember(query) { mutableStateOf(false) }
    var joinedDepth by remember(query) { mutableIntStateOf(1) }
    var discoverDepth by remember(query) { mutableIntStateOf(1) }
    var loading by remember(query) { mutableStateOf(false) }
    StartedEffect(query, revision, joinedDepth, discoverDepth) {
        loading = true
        if (query.isNotBlank()) delay(250)
        try {
            val answer = kotlinx.coroutines.coroutineScope {
                val joined = async { spacePages(joinedDepth) { cursor -> retrySpaceRead { client.list(true, query, cursor) } } }
                val discover = async { spacePages(discoverDepth) { cursor -> retrySpaceRead { client.list(false, query, cursor) } } }
                SpaceList(joined.await(), discover.await())
            }
            list = answer
            failed = false
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (!e.transientSpaceRead()) {
                list = null
                memory = null
            }
            failed = true
        } finally { loading = false }
    }
    // A Space's own icon, where the server keeps them: the list is read again once the server has it, as `spaces.changed` reads it.
    val icons by session.entityAvatarsAvailable.collectAsStateWithLifecycle()
    val iconPicker by session.entityIconsAvailable.collectAsStateWithLifecycle()
    val renames by session.entityPicturesAvailable.collectAsStateWithLifecycle()
    var pickingSpace by remember { mutableStateOf<com.slopus.happy.spaces.Space?>(null) }
    var iconFailure by remember { mutableStateOf<com.slopus.happy.ui.connection.EntityIconFailure?>(null) }
    var picking by remember { mutableStateOf<com.slopus.happy.ui.connection.EntityIconTarget?>(null) }
    val iconNames = remember { HashMap<String, String>() }
    fun setIcon(space: String, change: com.slopus.happy.agent.EntityAvatarChange?) {
        scope.launch {
            try {
                client.setAvatar(space, change)
                refresh()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                iconFailure = com.slopus.happy.ui.connection.entityIconFailure(iconNames[space].orEmpty(), e)
            }
        }
    }
    val pickIcon = com.slopus.happy.ui.connection.rememberSquarePhotoPicker(
        onPicked = { id, jpeg -> setIcon(id, com.slopus.happy.agent.EntityAvatarChange.Image(jpeg)) },
        onFailed = { iconFailure = com.slopus.happy.ui.connection.EntityIconFailure("", null) },
    )
    fun run(action: suspend () -> Unit) {
        if (busy) return
        busy = true
        scope.launch {
            try { action() } catch (e: CancellationException) { throw e } catch (e: Exception) {
                conflict = e is AgentApiException && e.status in setOf(409, 412)
                error = true
                refresh()
            } finally { busy = false }
        }
    }
    CompositionLocalProvider(com.slopus.happy.ui.connection.LocalAgentPictures provides session.pictures) { SpacesScreen(
        list, query, people,
        onOpen = { nav.openSpace(SpaceRoute(connectionId, it.id, it.previewOnly)) },
        onJoin = { space, join -> run { client.join(space.id, join); refresh() } },
        onPreview = { nav.openSpace(SpaceRoute(connectionId, it.id, preview = true)) },
        onShare = { space, users -> run { client.share(space, users); refresh() } },
        onDraft = { space, publish -> run { client.draft(space, publish); refresh() } },
        onFork = { target -> run {
            val fork = client.fork(target)
            refresh()
            nav.openSpace(SpaceRoute(connectionId, fork.id, preview = true))
        } },
        onMemory = { memory = it },
        // Share: the app's Share menu on the Space's link (Copy link, Send to…, Share).
        onShareLink = shareSheet?.let { sheet -> { space -> sheet.open(com.slopus.happy.ui.shares.Shareable(com.slopus.happy.agent.HappyLink.Space(space.id), space.title)) } },
        onMore = { joined -> if (!loading && !busy) {
            loading = true
            if (joined) joinedDepth++ else discoverDepth++
        } },
        onRetry = refresh, failed = failed, busy = busy, loading = loading,
        onEditIcon = if (icons) { space ->
            iconNames[space.id] = space.title
            pickingSpace = space
            // Without an icon of its own, the Spaces glyph its row wears.
            picking = com.slopus.happy.ui.connection.EntityIconTarget(space.id, space.title, space.icon) { size, _ ->
                com.slopus.happy.ui.connection.ScaledMark(size, com.slopus.happy.ui.cards.CardListSpec.tile) { SpaceTile(space.copy(avatar = null)) }
            }
        } else null,
    ) }
    // Its name where the server renames Spaces (`capabilities.entityPictures`), else shown as it is.
    picking?.let { target ->
        com.slopus.happy.ui.connection.EntityIconPicker(
            session,
            target,
            onRename = pickingSpace?.takeIf { renames }?.let { space -> { title -> run { client.rename(space, title); refresh() } } },
            onIcon = if (iconPicker) ({ setIcon(target.id, com.slopus.happy.agent.EntityAvatarChange.Icon(it)) }) else null,
            onUpload = { pickIcon(target.id) },
            onRemove = { setIcon(target.id, null) },
            onDismiss = { picking = null },
        )
    }
    iconFailure?.let { com.slopus.happy.ui.connection.EntityIconFailureAlert(it) { iconFailure = null } }
    memory?.let { target ->
        SpaceMemoryDialog(target, read = { client.memoryAccess(target) }, dismiss = { memory = null },
            change = { allow -> run { client.setMemoryWrite(target, allow) } })
    }
    if (error) SpaceError(conflict) { error = false }
}

/** Every launch uses the same full-screen window. No viewer-owned menu, refresh or app-history Back. */
@Composable
private fun SpaceEntry(
    route: SpaceRoute, session: AgentSession, client: SpacesClient, revision: Int, computer: String, insets: SpaceInsets, entry: SavedStateHandle,
    onOpenElsewhere: (String) -> Unit,
    /** The Space's link to the Android sharesheet; null where it has none. */
    link: (() -> Unit)? = null,
    /** Reads the Space again: it was edited here. */
    refresh: () -> Unit = {},
) {
    val status by session.status.collectAsStateWithLifecycle()
    var state by remember(route) { mutableStateOf(SpaceReadState()) }
    val shortcuts = LocalOpenedSpaces.current
    var retrying by remember(route) { mutableStateOf(false) }
    StartedEffect(route, revision) {
        try {
            val result = visibleSpaceRead(onRetry = { retrying = true }) { client.page(route.id, route.preview) }
            retrying = false
            if (shortcuts?.connectionId == route.connectionId) shortcuts.opened(entry, result)
            state = SpaceReadState(page = result)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            retrying = false
            state = state.failed(route.preview, e)
            if (state.previewEnded) {
                // Confirm the current edition separately. This never loads it into the preview.
                shortcuts?.refresh(route.id, client::read)
            } else if (state.unavailable && !e.transientSpaceRead()) shortcuts?.lostAccess(route.id)
        }
    }
    val shown = state.page
    if (shown == null) {
        CardNote(stringResource(when {
            retrying -> R.string.spaces_retrying
            state.previewEnded -> R.string.spaces_preview_ended
            state.unavailable -> R.string.spaces_unavailable
            else -> R.string.messaging_loading
        }))
        return
    }
    key(shown.space.id, shown.preview, shown.number) {
        DisposableEffect(insets, shown) {
            insets.documentRefused = { code ->
                if (state.page === shown) {
                    state = state.failed(route.preview, AgentApiException(code, null, null))
                    if (!state.previewEnded) shortcuts?.lostAccess(route.id)
                }
            }
            onDispose { insets.documentRefused = {} }
        }
        BrowserView(
            state = rememberBrowserState(), computer = computer, agentStatus = status, spaceInsets = insets,
            onOpenElsewhere = onOpenElsewhere,
            prepare = {
                BrowserPage.artifact({ authority -> BrowserProxy.Scope.Space(session.client, authority, shown) }, shown.space.id, "index.html")
            },
        )
        // Its name and picture, from the app itself, in this window's own picker.
        val edits = com.slopus.happy.ui.connection.rememberEntityAvatarEdits(session)
        val pictures by session.entityAvatarsAvailable.collectAsStateWithLifecycle()
        val renames by session.entityPicturesAvailable.collectAsStateWithLifecycle()
        CompositionLocalProvider(com.slopus.happy.ui.connection.LocalAgentPictures provides session.pictures) {
            SpacePresence(session, shown.space, shown.preview, onShareLink = if (shown.preview) null else link,
                edit = if (pictures) ({ editSpace(edits, client, shown.space, renames) { refresh() } }) else null)
        }
    }
}

@Composable
private fun SpaceError(conflict: Boolean = false, dismiss: () -> Unit) {
    val text = stringResource(if (conflict) R.string.spaces_conflict else R.string.cloud_failed)
    HappyAlert(Alert(text, buttons = listOf(AlertButton(stringResource(R.string.common_ok)))), onDismiss = dismiss)
}
