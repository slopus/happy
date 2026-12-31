package com.slopus.happy.ui.artifacts

import android.content.res.Resources
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavHostController
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.string
import com.slopus.happy.artifacts.ArtifactClient
import com.slopus.happy.artifacts.ArtifactRef
import com.slopus.happy.artifacts.ArtifactSource
import com.slopus.happy.browser.BrowserLink
import com.slopus.happy.connection.NoReturns
import com.slopus.happy.references.HappyReferences
import com.slopus.happy.ui.conversation.makeConversation
import com.slopus.happy.ui.browser.openOutside
import com.slopus.happy.ui.browser.rememberNetworkAvailable
import com.slopus.happy.ui.components.StartedEffect
import com.slopus.happy.ui.components.rememberLinkReturns
import com.slopus.happy.ui.connection.LocalHappyLinks
import com.slopus.happy.ui.content.ContentPage
import com.slopus.happy.ui.content.ContentTags
import com.slopus.happy.ui.genui.GenUiActionApi
import com.slopus.happy.ui.genui.GenUiSecretApi
import com.slopus.happy.ui.plugins.PluginRoute
import com.slopus.happy.ui.references.ProvideBusyLinks
import com.slopus.happy.ui.references.ReferenceOpener
import com.slopus.happy.ui.viewers.ViewersSlot
import com.slopus.happy.viewers.ViewerTarget
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable

/** One file of version [version] of the artifact [agentId]'s task holds, which a link in another of its files opened. */
@Serializable data class TaskArtifactFileRoute(val connectionId: String, val agentId: String, val version: Int, val path: String)

/**
 * The artifact a task holds, as its page shows it: the latest version, which
 * a newer one replaces the moment it is read, with nothing to reload; or the
 * one picked in its History, which stays. `taskArtifact.updated` says there
 * is a newer one, and a connection made anew that there may be. Nothing is
 * read while the page doesn't show ([follow]).
 */
internal class TaskArtifact(
    private val agentId: String,
    events: SharedFlow<AgentEvent>,
    private val scope: CoroutineScope,
    /** It is of a type this app doesn't know: its page gives way to the plain task. */
    private val unknown: () -> Unit = {},
    /** The server has none for the person: whether its task is still theirs is to be asked. */
    private val gone: () -> Unit = {},
    private val make: (ArtifactRef) -> ArtifactLoader,
) {
    private var pinned: Int? = null
    private val shownState = MutableStateFlow(load(pinned))
    /** What the page shows. */
    val shown: StateFlow<ArtifactLoader> = shownState.asStateFlow()

    /** Counts what there is to read, up to what was [read]. */
    private val due = MutableStateFlow(1)
    private var read = 0

    init {
        scope.launch {
            events.collect { event ->
                if (event.type == AgentEvent.HELLO || (event.type == ArtifactSource.Task.UPDATED && event.data.string("taskArtifactId") == agentId)) {
                    due.update { it + 1 }
                }
            }
        }
    }

    /** Version [number], or null for the latest, in place of the one shown. */
    fun pick(number: Int?) {
        pinned = number
        show(load(number))
        due.update { it + 1 }
    }

    /** Reads what is due, as it comes, until the caller stops looking; [returns] is [ArtifactLoader.open]'s. */
    suspend fun follow(returns: StateFlow<Int> = NoReturns): Nothing = due.collect { tick ->
        if (tick == read) return@collect
        next(returns)
        read = tick
    }

    private suspend fun next(returns: StateFlow<Int>) {
        val now = shownState.value
        if (!now.settled) {
            now.open(returns)
            if (now === shownState.value) tell(now)
            return
        }
        if (pinned != null && now.version != null) return try {
            now.readLatest()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // The version shown stands; the next change, or connection, asks again.
        }
        val newer = load(pinned)
        var kept = false
        try {
            newer.open(returns)
            // Another was picked while this one was read.
            if (now !== shownState.value) return
            val better = newer.state.value !is ArtifactUi.Message && newer.version?.number != now.version?.number
            if (better || now.version == null) {
                kept = true
                show(newer)
            }
            tell(newer)
        } finally {
            if (!kept) newer.close()
        }
    }

    private fun tell(read: ArtifactLoader) = when (read.state.value) {
        is ArtifactUi.Message -> gone()
        ArtifactUi.Unknown -> unknown()
        else -> Unit
    }

    private fun show(loader: ArtifactLoader) {
        shownState.value.close()
        shownState.value = loader
    }

    private fun load(number: Int?): ArtifactLoader = make(ArtifactRef(agentId, number ?: 1, "", "", followsLatest = number == null, pinned = number != null))

    fun close() = shownState.value.close()
}

private class TaskArtifactHolder(private val session: AgentSession, private val agentId: String, resources: Resources) : ViewModel() {
    val artifact = TaskArtifact(
        agentId, session.events, viewModelScope,
        unknown = { session.contents?.plain(agentId) },
        gone = { viewModelScope.launch { session.contents?.check(agentId) } },
    ) { ref -> artifactLoader(session, viewModelScope, resources, ArtifactSource.Task(agentId), ref) }

    /**
     * Sends [text] as the person's next message, as a card in the chat does:
     * through the conversation itself, which the sidebar the caller opened
     * holds from its first frame. That may be the first anyone opened it, so
     * it goes once the conversation was read, from this phone or the server,
     * or couldn't be: before, it doesn't know the model its agent runs on, and
     * the server's default would be sent in its place. Held until then, so
     * the words go though the page is left meanwhile.
     */
    fun say(text: String) {
        viewModelScope.launch {
            session.conversations.loadedConversations.mapNotNull { it[agentId] }.first()
            val hold = session.conversations.hold(agentId) { session.makeConversation(agentId, null) }
            session.conversationScope.launch {
                try {
                    hold.conversation.state.first { it.loaded }
                    hold.conversation.send(text)
                } finally {
                    hold.release()
                }
            }
        }
    }

    override fun onCleared() = artifact.close()
}

private class TaskArtifactFileHolder(session: AgentSession?, route: TaskArtifactFileRoute, resources: Resources) : ViewModel() {
    val loader: ArtifactLoader? = session?.let {
        artifactLoader(
            it, viewModelScope, resources, ArtifactSource.Task(route.agentId),
            ArtifactRef(route.agentId, route.version, "", "", followsLatest = false, pinned = true), opened = route.version to route.path,
        )
    }

    override fun onCleared() {
        loader?.close()
    }
}

/**
 * What a task's artifact does with a tap. As the catalog's does
 * ([ArtifactViewerEntry]), but that nothing of it is shared, deleted or
 * given a picture: its link, name and picture are the task's.
 */
@Composable
private fun rememberTaskArtifactActions(session: AgentSession, connectionId: String, loader: ArtifactLoader, opener: ReferenceOpener, onBack: () -> Unit, open: (Any) -> Unit, onMessage: ((String) -> Unit)? = null): ArtifactActions {
    val context = LocalContext.current
    val happyLinks = LocalHappyLinks.current
    val plugins by session.pluginsAvailable.collectAsStateWithLifecycle()
    val links = session.links?.on?.collectAsStateWithLifecycle()?.value == true
    return remember(session, loader, opener, happyLinks, plugins, links, onMessage) {
        val inApp = { url: String -> happyLinks?.open(url, connectionId) == true }
        ArtifactActions(
            onBack = onBack,
            link = loader::link,
            onOpenFile = { version, path -> open(TaskArtifactFileRoute(connectionId, loader.source.id, version, path)) },
            onOpenWeb = { url -> if (!inApp(url)) browserRoute(connectionId, url, loader.source.id)?.let(open) },
            onOpenExternal = { url -> if (!inApp(url)) openOutside(context, url) },
            fileReader = { file, progress ->
                val version = loader.version ?: throw IllegalStateException("not read")
                ArtifactClient(session.client).bytes(loader.source, version.number, file.path, chunk = ArtifactClient.PROGRESS_CHUNK, progress = progress)
            },
            artifactKey = loader.source.fileKey,
            references = session.references.references,
            resolve = { text, references -> HappyReferences.markdown(text, references, here = session::isHere, labels = true) },
            openApp = opener::open,
            genUiSecrets = GenUiSecretApi(session.client),
            onOpenPlugin = if (plugins) ({ plugin, submit -> open(PluginRoute(connectionId, plugin.id, submit, plugin.installationId)) }) else null,
            onOpenComputer = if (links) ({ link, agentId -> browserRoute(connectionId, link.url, agentId, link.computerId)?.let(open) }) else null,
            onMessage = onMessage,
            onOpenBilling = { inApp(BILLING) },
            genUiActions = GenUiActionApi(session.client, session.conversations),
        )
    }
}

/**
 * The page of a task that holds an artifact, under the bar every task with
 * content has ([com.slopus.happy.ui.content.ContentScreen]) with its
 * conversation in the sidebar: the artifact's own viewer
 * ([ArtifactScreen]), live ([TaskArtifact]), its History and Files in the
 * bar's menu. One of a type this app doesn't know leaves the page to the
 * conversation ([com.slopus.happy.content.ContentTasks.plain]).
 */
@Composable
internal fun ArtifactContent(page: ContentPage) {
    val session = page.session
    val agentId = page.content.agentId
    val resources = LocalResources.current
    val holder = viewModel(key = "task-artifact:$agentId") { TaskArtifactHolder(session, agentId, resources) }
    val artifact = holder.artifact
    val status by session.status.collectAsStateWithLifecycle()
    val returns = rememberLinkReturns(BrowserLink.of(status, rememberNetworkAvailable()))
    StartedEffect(artifact) { artifact.follow(returns) }
    val loader by artifact.shown.collectAsStateWithLifecycle()
    val ui by loader.state.collectAsStateWithLifecycle()
    val version by loader.shown.collectAsStateWithLifecycle()
    val latest by loader.latest.collectAsStateWithLifecycle()
    val opener = page.places.opener
    val places = page.places
    val writes = page.content.writes
    val say: ((String) -> Unit)? = remember(holder, places, writes) {
        if (!writes) null else { words -> places.converse(); holder.say(words) }
    }
    val actions = rememberTaskArtifactActions(session, places.connectionId, loader, opener, places.onBack, places.open, say)
    val history = remember(version, latest) {
        version?.let { shown ->
            ArtifactHistory(
                shown = shown,
                latest = latest,
                read = { cursor -> ArtifactClient(session.client).versions(loader.source, cursor) },
                onPick = { number -> artifact.pick(number.takeIf { it != latest }) },
                onLatest = { artifact.pick(null) },
            )
        }
    }
    ProvideBusyLinks(opener, session.references) {
        ArtifactScreen(
            title = page.title,
            ui = ui,
            media = loader.media,
            computer = session.connection?.name?.takeIf { it.isNotBlank() } ?: stringResource(R.string.browser_default_computer),
            actions = actions,
            history = history,
            files = version?.files.orEmpty(),
            agentStatus = status,
            chrome = ArtifactChrome(
                tag = ContentTags.SCREEN,
                version = version?.number ?: 0,
                heading = { page.heading(page.label) },
                actions = { items ->
                    ViewersSlot(session, ViewerTarget.agent(agentId), room = page.room)
                    page.actions(items)
                },
            ),
        )
    }
}

/** A file of a task's artifact, which a link in another of its files opened: the viewer under its own name. */
@Composable
internal fun TaskArtifactFileEntry(graph: AppGraph, nav: NavHostController, route: TaskArtifactFileRoute) {
    val session = remember(route.connectionId) { graph.agentSessions.session(route.connectionId) } ?: return
    val resources = LocalResources.current
    val loader = viewModel { TaskArtifactFileHolder(session, route, resources) }.loader ?: return
    val status by session.status.collectAsStateWithLifecycle()
    val returns = rememberLinkReturns(BrowserLink.of(status, rememberNetworkAvailable()))
    StartedEffect(loader) { loader.open(returns) }
    val ui by loader.state.collectAsStateWithLifecycle()
    val title by loader.title.collectAsStateWithLifecycle()
    val happyLinks = LocalHappyLinks.current
    val opener = remember(nav, session, happyLinks) { ReferenceOpener(nav, route.connectionId, session.references, happyLinks, session::isHere) }
    ProvideBusyLinks(opener, session.references) {
        ArtifactScreen(
            title = title,
            ui = ui,
            media = loader.media,
            computer = computerName(graph, route.connectionId),
            actions = rememberTaskArtifactActions(session, route.connectionId, loader, opener, onBack = { nav.popBackStack() }, open = { nav.navigate(it) }),
            agentStatus = status,
        )
    }
}

/** Billing, by the link that opens it wherever it is ([com.slopus.happy.ui.connection.HappyLinks]). */
private const val BILLING = "happy://settings/payments"
