package com.slopus.happy.ui.artifacts

import com.slopus.happy.references.HappyReferences
import com.slopus.happy.ui.references.ProvideBusyLinks
import com.slopus.happy.ui.references.ReferenceOpener
import com.slopus.happy.ui.page
import android.content.res.Resources
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.setValue
import com.slopus.happy.artifacts.CollaborativeType
import com.slopus.happy.chat.str
import kotlinx.coroutines.CancellationException
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavController
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.agent.HappyReferenceKind
import com.slopus.happy.ui.connection.shareLink
import com.slopus.happy.artifacts.ArtifactCatalogFeed
import com.slopus.happy.artifacts.ArtifactClient
import com.slopus.happy.artifacts.ArtifactRef
import com.slopus.happy.artifacts.ArtifactSource
import com.slopus.happy.browser.BrowserLink
import com.slopus.happy.browser.BrowserPolicy
import com.slopus.happy.connection.LinkState
import com.slopus.happy.connection.untilAnswered
import com.slopus.happy.connection.whileStarted
import com.slopus.happy.conversation.Problem
import com.slopus.happy.ui.chat.rememberShownLinkState
import com.slopus.happy.ui.connection.rememberNetworkPath
import com.slopus.happy.ui.conversation.linkState
import com.slopus.happy.feed.FeedSubject
import com.slopus.happy.browser.BrowserProxy
import com.slopus.happy.browser.browserAgentCompute
import com.slopus.happy.browser.BrowserNetwork
import com.slopus.happy.browser.browserNetwork
import com.slopus.happy.browser.computeAnswers
import com.slopus.happy.links.ComputerRoute
import com.slopus.happy.ui.browser.BrowserComputeWatch
import com.slopus.happy.ui.browser.BrowserPage
import com.slopus.happy.ui.browser.BrowserScreen
import com.slopus.happy.ui.browser.openOutside
import com.slopus.happy.ui.browser.rememberNetworkAvailable
import com.slopus.happy.ui.components.StartedEffect
import com.slopus.happy.ui.components.rememberLinkReturns
import com.slopus.happy.ui.genui.GenUiActionApi
import com.slopus.happy.ui.genui.GenUiSecretApi
import com.slopus.happy.ui.plugins.openPlugin
import com.slopus.happy.ui.connect.DeepLinks
import com.slopus.happy.ui.connection.LocalHappyLinks
import com.slopus.happy.ui.connection.openBilling
import kotlinx.coroutines.CoroutineScope
import kotlinx.serialization.Serializable

/** The agent's artifacts, home's Artifacts row. */
/** The connection's artifacts; [spaces] opens on its Spaces (the New Tab's Go to). */
@Serializable data class AgentArtifactsRoute(val connectionId: String, val spaces: Boolean = false)

/**
 * One artifact of an agent connection, as something named it
 * ([ArtifactRef]); or, with [path], one file of version [openedVersion]
 * that a link in another of its files opened.
 */
@Serializable data class ArtifactRoute(
    val connectionId: String,
    val artifactId: String,
    val version: Int = 1,
    val type: String = "",
    val title: String = "",
    val followsLatest: Boolean = true,
    val pinned: Boolean = false,
    val openedVersion: Int? = null,
    val path: String? = null,
) {
    val ref: ArtifactRef get() = ArtifactRef(artifactId, version, type, title, followsLatest, pinned)
}

/**
 * A web page in the in-app browser, through the computer of [connectionId];
 * [agentId]'s workspace when given. A route is saved with the back stack,
 * so it is only ever made by [browserRoute], which makes none for a Happy
 * Cloud invite. [computerId]: the computer whose own loopback a link names, which
 * it opens through ([com.slopus.happy.links.PlaceLink.Computer]), and the name it was shown with.
 */
@Serializable data class BrowserRoute(val connectionId: String, val url: String, val agentId: String? = null, val computerId: String? = null, val computerName: String? = null)

/**
 * The in-app browser's route for [url], and the one place it is made
 * (`CloudInviteInAppTest`). Null for a Happy Cloud invite
 * ([com.slopus.happy.connection.CloudInviteLink.of]): that goes to its
 * invite screen by the path a link from outside takes
 * ([DeepLinks.offerCloudInvite]), so its token is in no route, no saved
 * back stack and no page.
 */
fun browserRoute(connectionId: String, url: String, agentId: String? = null, computerId: String? = null, computerName: String? = null): BrowserRoute? =
    if (DeepLinks.offerCloudInvite(url)) null else BrowserRoute(connectionId, url, agentId, computerId, computerName)

/** Opens [url] in the in-app browser over whatever screen is up ([browserRoute]); a Happy Cloud invite opens its invite screen instead. */
fun NavController.openBrowser(connectionId: String, url: String, agentId: String? = null) {
    browserRoute(connectionId, url, agentId)?.let { navigate(it) }
}

/** Opens [link] through its computer, never on the phone; [agentId]: the conversation it is in. */
fun NavController.openComputerLink(connectionId: String, link: com.slopus.happy.links.PlaceLink.Computer, agentId: String? = null, computerName: String? = null) {
    browserRoute(connectionId, link.url, agentId, link.computerId, computerName)?.let { navigate(it) }
}

/** Opens [ref] over whatever screen is up. */
fun NavHostController.openArtifact(connectionId: String, ref: ArtifactRef) {
    navigate(ArtifactRoute(connectionId, ref.id, ref.version, ref.type, ref.title, ref.followsLatest, ref.pinned))
}

/** The artifact and browser screens. AgentConnectionRoutes registers them with the agent's other places. */
fun NavGraphBuilder.artifactRoutes(graph: AppGraph, nav: NavHostController) {
    page<AgentArtifactsRoute> { entry -> AgentArtifacts(graph, nav, entry.toRoute()) }
    page<ArtifactRoute> { entry -> ArtifactEntry(graph, nav, entry.toRoute()) }
    page<BrowserRoute> { entry -> BrowserEntry(graph, nav, entry.toRoute()) }
}

/** The connection's name as the browser shows it: "via Studio". */
@Composable
internal fun computerName(graph: AppGraph, connectionId: String): String {
    val agents by graph.agentConnections.accounts.collectAsStateWithLifecycle()
    return agents.firstOrNull { it.id == connectionId }?.name?.takeIf { it.isNotBlank() } ?: stringResource(R.string.browser_default_computer)
}

private class ArtifactsHolder(session: AgentSession?) : ViewModel() {
    val feed: ArtifactCatalogFeed? = session?.artifacts
    val thumbnails: ArtifactThumbnails? = session?.let { ArtifactThumbnails(ArtifactClient(it.client), viewModelScope) }
}

@Composable
private fun AgentArtifacts(graph: AppGraph, nav: NavHostController, route: AgentArtifactsRoute) {
    val session = remember(route.connectionId) { graph.agentSessions.session(route.connectionId) }
    val holder = viewModel { ArtifactsHolder(session) }
    val feed = holder.feed
    LaunchedEffect(feed) { feed?.refresh() }
    val state = feed?.state?.collectAsStateWithLifecycle()?.value ?: ArtifactCatalogFeed.State(loaded = true, error = Problem.Unknown)
    val status = session?.status?.collectAsStateWithLifecycle()?.value
    val syncing = session?.isSyncing?.collectAsStateWithLifecycle()?.value ?: false
    val link = rememberShownLinkState(if (session == null) LinkState.Online else status.linkState(syncing, rememberNetworkPath()))
    val writes = session?.permissions?.collectAsStateWithLifecycle()?.value?.canWrite == true
    val hasSpaces = session?.spacesAvailable?.collectAsStateWithLifecycle()?.value == true
    val everywhere = session?.entityAvatarsEverywhereAvailable?.collectAsStateWithLifecycle()?.value == true
    val edits = session?.let { com.slopus.happy.ui.connection.rememberEntityAvatarEdits(it) }
    com.slopus.happy.ui.feed.WithPictures(graph, route.connectionId) { ArtifactsScreen(
        state = state,
        onBack = { nav.popBackStack() },
        onOpen = { nav.openArtifact(route.connectionId, it.ref) },
        thumbnails = holder.thumbnails,
        spaces = if (hasSpaces) { query -> com.slopus.happy.ui.spaces.ArtifactSpaces(graph, nav, route.connectionId, query) } else null,
        opensSpaces = route.spaces,
        // The one switch of page the back stack doesn't see ([com.slopus.happy.ui.connection.SidebarVisitsEffect]).
        onPicked = { spaces ->
            if (session?.sidebarLayoutAvailable?.value == true) {
                session.sidebarLayout.visited(if (spaces) com.slopus.happy.sidebar.SidebarItem.SPACES else com.slopus.happy.sidebar.SidebarItem.ARTIFACTS)
            }
        },
        link = link,
        covers = session?.feedCovers,
        shareLink = { shareLink(graph, route.connectionId, HappyLink.Reference(HappyReferenceKind.Artifact, it.id)) },
        onNew = if (session == null || !writes) null else { type, title ->
            val artifact = ArtifactClient(session.client).create(type, title)
            session.artifacts.known(artifact)
            artifact["id"].str?.let { nav.navigate(ArtifactRoute(route.connectionId, it, type = type, title = title)) }
        },
        onEdit = if (session != null && edits != null) ({ artifact -> editArtifact(session, edits, ArtifactClient(session.client), artifact.id, artifact.title, artifact, icons = everywhere) }) else null,
        editable = { it.canEdit ?: writes },
    ) }
}

/** [ref] at [source] as a screen reads it from [session]: its media labelled and its Happy links named. */
internal fun artifactLoader(session: AgentSession, scope: CoroutineScope, resources: Resources, source: ArtifactSource, ref: ArtifactRef, opened: Pair<Int, String>? = null) = ArtifactLoader(
    files = ArtifactClient(session.client),
    agent = session.client,
    scope = scope,
    ref = ref,
    opened = opened,
    labels = { isVideo, name ->
        resources.getString(R.string.artifact_media_label, resources.getString(if (isVideo) R.string.artifact_video else R.string.artifact_picture), name)
    },
    // A task's files are its readers' alone, who may change: none of them is kept past the page (`no-store`).
    library = if (source is ArtifactSource.Catalog) session.media else null,
    // Its Happy links read as a message's, by their live names, unless the document named them; what they name is read once each.
    resolve = { text ->
        session.references.read(HappyReferences.linkTags(text, session::isHere))
        HappyReferences.markdown(text, session.references.references.value, here = session::isHere, labels = true)
    },
    source = source,
)

private class ArtifactHolder(session: AgentSession?, route: ArtifactRoute, resources: Resources) : ViewModel() {
    val loader: ArtifactLoader? = session?.let {
        artifactLoader(it, viewModelScope, resources, ArtifactSource.Catalog(route.artifactId), route.ref, route.path?.let { path -> (route.openedVersion ?: route.version) to path })
    }

    override fun onCleared() {
        loader?.close()
    }
}

/**
 * One artifact, by what it is: a todo list, document or calendar
 * ([CollaborativeType]) in its editor, anything else in the viewer. A
 * route that doesn't say its type (a link) takes the catalog's, or reads
 * the artifact first.
 */
@Composable
internal fun ArtifactEntry(graph: AppGraph, nav: NavHostController, route: ArtifactRoute) {
    val session = remember(route.connectionId) { graph.agentSessions.session(route.connectionId) }
    // Opened: its Feed entry is seen (iOS `ArtifactViewController`).
    LaunchedEffect(session, route.artifactId) { session?.feedLibrary?.seen(FeedSubject.artifact(route.artifactId)) }
    val catalog = session?.artifacts?.state?.collectAsStateWithLifecycle()?.value
    val listed = route.type.ifEmpty { catalog?.items?.firstOrNull { it.id == route.artifactId }?.type.orEmpty() }
    // A file a link opened is always the viewer's.
    val asked = session != null && route.path == null && listed.isEmpty()
    val status = session?.status?.collectAsStateWithLifecycle()?.value
    val link = BrowserLink.of(status, rememberNetworkAvailable())
    val returns = rememberLinkReturns(link)
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    var waiting by remember(route.artifactId) { mutableStateOf(false) }
    val type by produceState(if (asked) null else listed, listed, asked) {
        // Asked for as long as the connection takes: guessing would open a todo list in the viewer.
        value = if (!asked) listed else try {
            lifecycle.whileStarted {
                untilAnswered(returns, onWaiting = { waiting = true }) { ArtifactClient(session.client).artifact(ArtifactSource.Catalog(route.artifactId))["type"].str.orEmpty() }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            ""
        }
    }
    when {
        type == null -> ArtifactScreen(
            route.title,
            if (waiting) ArtifactUi.Waiting else ArtifactUi.Loading,
            null,
            computerName(graph, route.connectionId),
            ArtifactActions(onBack = { nav.popBackStack() }),
            agentStatus = status,
        )
        session != null && route.path == null && CollaborativeType.of(type) -> CollaborativeArtifactScreen(
            session,
            route.artifactId,
            type.orEmpty(),
            route.title,
            shareLink = shareLink(graph, route.connectionId, HappyLink.Reference(HappyReferenceKind.Artifact, route.artifactId)),
            onBack = { nav.popBackStack() },
            open = { nav.navigate(it) },
        )
        else -> ArtifactViewerEntry(graph, nav, route)
    }
}

@Composable
private fun ArtifactViewerEntry(graph: AppGraph, nav: NavHostController, route: ArtifactRoute) {
    val session = remember(route.connectionId) { graph.agentSessions.session(route.connectionId) }
    val resources = LocalResources.current
    val holder = viewModel { ArtifactHolder(session, route, resources) }
    val context = LocalContext.current
    val computer = computerName(graph, route.connectionId)
    val happyLinks = LocalHappyLinks.current
    val loader = holder.loader
    if (loader == null) {
        ArtifactScreen(route.title, ArtifactUi.Message(deleted = false), null, computer, ArtifactActions(onBack = { nav.popBackStack() }))
        return
    }
    val status = session?.status?.collectAsStateWithLifecycle()?.value
    val returns = rememberLinkReturns(BrowserLink.of(status, rememberNetworkAvailable()))
    // Read while the page shows, however often that takes.
    StartedEffect(loader) { loader.open(returns) }
    val ui by loader.state.collectAsStateWithLifecycle()
    val read by loader.title.collectAsStateWithLifecycle()
    // The artifact as it is called now, whichever way it was renamed: a version read keeps the name it was made with.
    // One file of it a link opened, and an older version, keep theirs.
    val named = session?.artifacts?.state?.collectAsStateWithLifecycle()?.value?.items?.firstOrNull { it.id == route.artifactId }?.title
    val title = named?.takeIf { route.path == null && !route.pinned && it.isNotBlank() } ?: read
    val plugins = session?.pluginsAvailable?.collectAsStateWithLifecycle()?.value == true
    val links = session?.links?.on?.collectAsStateWithLifecycle()?.value == true
    val scope = rememberCoroutineScope()
    // What a Happy link names opens in the app, as one in a message does, and shimmers while it works.
    val opener = remember(nav, session, happyLinks) { ReferenceOpener(nav, route.connectionId, session!!.references, happyLinks, session::isHere) }
    ProvideBusyLinks(opener, session!!.references) { ArtifactScreen(
        title = title,
        ui = ui,
        media = loader.media,
        computer = computer,
        actions = remember(loader, nav, plugins, links) {
            ArtifactActions(
                onBack = { nav.popBackStack() },
                link = loader::link,
                onOpenFile = { version, path -> nav.navigate(route.copy(openedVersion = version, path = path)) },
                // A Happy URL the page followed opens in the app; any other its own browser.
                onOpenWeb = { url -> if (happyLinks?.open(url, route.connectionId) != true) nav.openBrowser(route.connectionId, url) },
                // A Happy URL stays in the app: an internal one means this connection, an external one its own.
                onOpenExternal = { url -> if (happyLinks?.open(url, route.connectionId) != true) openOutside(context, url) },
                artifactLink = { id ->
                    shareLink(graph, route.connectionId, HappyLink.Reference(HappyReferenceKind.Artifact, id))
                },
                shareLink = if (route.path != null) null else ({
                    shareLink(graph, route.connectionId, HappyLink.Reference(HappyReferenceKind.Artifact, route.artifactId, version = route.version.takeIf { route.pinned }))
                }),
                fileReader = { file, progress ->
                    val version = loader.version ?: throw IllegalStateException("not read")
                    ArtifactClient(session.client).bytes(loader.source, version.number, file.path, chunk = ArtifactClient.PROGRESS_CHUNK, progress = progress)
                },
                artifactKey = loader.source.fileKey,
                references = session.references?.references,
                resolve = { text, references -> HappyReferences.markdown(text, references, here = session::isHere, labels = true) },
                openApp = { url -> opener.open(url) },
                // The artifact itself, not one file of it a link opened.
                onDelete = if (route.path == null) ({ ArtifactClient(session.client).delete(route.artifactId) }) else null,
                genUiSecrets = GenUiSecretApi(session.client),
                onOpenPlugin = if (plugins) ({ plugin, submit -> nav.openPlugin(route.connectionId, plugin.id, submit, plugin.installationId) }) else null,
                onOpenComputer = if (links) ({ link, agentId -> nav.openComputerLink(route.connectionId, link, agentId) }) else null,
                onOpenBilling = { nav.openBilling(graph, route.connectionId, scope) },
                genUiActions = GenUiActionApi(session.client, session.conversations),
                more = if (route.path != null) null else ({ start, end ->
                    val catalog by session.artifacts.state.collectAsStateWithLifecycle()
                    ArtifactMenu(session, route.artifactId, title, catalog.items.any { it.id == route.artifactId && it.image != null }, null, { nav.popBackStack() }, start, renames = false, deletes = false, end = end)
                }),
            )
        },
        history = rememberArtifactHistory(loader, session, nav, route, title),
        files = loader.shown.collectAsStateWithLifecycle().value?.files.orEmpty(),
        agentStatus = status,
    ) }
}

/** The artifact's versions for its screen; another version takes this screen's place, so Back still leaves the artifact. */
@Composable
private fun rememberArtifactHistory(loader: ArtifactLoader, session: AgentSession?, nav: NavHostController, route: ArtifactRoute, title: String): ArtifactHistory? {
    val shown by loader.shown.collectAsStateWithLifecycle()
    val latest by loader.latest.collectAsStateWithLifecycle()
    val version = shown ?: return null
    val client = session?.client ?: return null
    return remember(version, latest, title) {
        fun show(next: ArtifactRoute) = nav.navigate(next) { popUpTo<ArtifactRoute> { inclusive = true } }
        ArtifactHistory(
            shown = version,
            latest = latest,
            read = { cursor -> ArtifactClient(client).versions(loader.source, cursor) },
            onPick = { number -> show(route.copy(version = number, title = title, followsLatest = false, pinned = true)) },
            onLatest = { show(route.copy(version = latest ?: route.version, title = title, followsLatest = true, pinned = false)) },
        )
    }
}

@Composable
private fun BrowserEntry(graph: AppGraph, nav: NavHostController, route: BrowserRoute) {
    val session = remember(route.connectionId) { graph.agentSessions.session(route.connectionId) }
    val happyLinks = LocalHappyLinks.current
    BrowserScreen(
        url = route.url,
        computer = computerName(graph, route.connectionId),
        agentStatus = session?.status?.collectAsStateWithLifecycle()?.value,
        prepare = {
            val client = session?.client ?: throw IllegalStateException("no connection")
            val computerId = route.computerId ?: return@BrowserScreen BrowserPage(route.url, BrowserProxy.Scope.Web(client) { client.browserNetwork(agentId = route.agentId) })
            // Asked for on every open, so a refusal is said in the server's words.
            val way = ComputerRoute(client, computerId, route.agentId, session.events)
            var asked: BrowserNetwork? = way.network()
            BrowserPage(route.url, BrowserProxy.Scope.Web(client, computer = true, moved = way.moved) { asked?.also { asked = null } ?: way.network() })
        },
        // A chat's page follows its agent's compute.
        compute = remember(session, route) {
            val agentId = route.agentId?.takeIf { it.isNotEmpty() && route.computerId == null } ?: return@remember null
            session?.let { BrowserComputeWatch(browserAgentCompute(it.client, it.events, agentId)) { url -> it.client.computeAnswers(agentId, url) } }
        },
        onBack = { nav.popBackStack() },
        onOpenElsewhere = { url ->
            // A share link the page followed opens in the app.
            if (happyLinks?.open(url, route.connectionId) != true && BrowserPolicy.route(url) == BrowserPolicy.Route.Web) {
                browserRoute(route.connectionId, url, route.agentId, route.computerId, route.computerName)?.let { nav.navigate(it) }
            }
        },
        opensOn = route.computerId?.let { id -> route.computerName ?: session?.links?.computers?.collectAsStateWithLifecycle()?.value?.get(id) ?: stringResource(R.string.browser_default_computer) },
    )
}

