package com.slopus.happy.ui.clienttools

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.agent.HappyReferenceKind
import com.slopus.happy.agent.HappyUrls
import com.slopus.happy.agent.Permission
import com.slopus.happy.analytics.ScreenViews
import com.slopus.happy.clienttools.ClientToolRefusal
import com.slopus.happy.clienttools.ClientTools
import com.slopus.happy.clienttools.ClientToolsScreen
import com.slopus.happy.clienttools.ClientToolsView
import com.slopus.happy.conversation.Conversation
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.SettingsRoute
import com.slopus.happy.ui.artifacts.ArtifactRoute
import com.slopus.happy.ui.artifacts.BrowserRoute
import com.slopus.happy.ui.browser.LinkOpener
import com.slopus.happy.ui.browser.LocalLinkOpener
import com.slopus.happy.ui.components.LocalOverlays
import com.slopus.happy.ui.components.Overlays
import com.slopus.happy.ui.connection.AgentDrawerItems
import com.slopus.happy.ui.connection.HappyLinks
import com.slopus.happy.ui.connection.LocalHappyLinks
import com.slopus.happy.ui.connection.MemberProfileRoute
import com.slopus.happy.ui.connection.panelKey
import com.slopus.happy.ui.conversation.ConversationHolder
import com.slopus.happy.ui.conversation.ConversationRoute
import com.slopus.happy.ui.conversation.composeConversation
import com.slopus.happy.ui.conversation.openConversationInPlace
import com.slopus.happy.ui.conversation.shownConversation
import com.slopus.happy.ui.files.WorkspaceFileRoute
import com.slopus.happy.ui.messaging.ChannelRoute
import com.slopus.happy.ui.spaces.SpaceRoute
import com.slopus.happy.ui.surfaces.SurfaceRoute
import com.slopus.happy.ui.tablet.LocalMainPanel
import com.slopus.happy.ui.tablet.MainPanel
import com.slopus.happy.ui.tablet.MainPanelKey
import com.slopus.happy.ui.tablet.MainPanelOpener
import com.slopus.happy.ui.vaults.VaultFileRoute
import com.slopus.happy.ui.vaults.VaultFolderRoute
import com.slopus.happy.ui.vaults.VaultPathRoute
import com.slopus.happy.ui.vaults.VaultRoute
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.withTimeoutOrNull

/**
 * [connectionId]'s agents' hands on this stack ([ClientTools]): its screen is
 * theirs to act on while the activity is started and the connection is
 * [ready] (signed in, let in, set up, its onboarding not over home), and the
 * person is asked here. Anywhere else, behind another app or another screen
 * of this one, or locked, no tool is offered.
 */
@Composable
internal fun ClientToolsEffect(graph: AppGraph, nav: NavHostController, connectionId: String?, ready: Boolean, route: (AgentFeedRow) -> Any?) {
    val session = remember(graph, connectionId, ready) { connectionId?.takeIf { ready }?.let(graph.agentSessions::session) } ?: return
    val tools = session.clientTools ?: return
    val panel = LocalMainPanel.current
    val links = LocalHappyLinks.current
    val opener = LocalLinkOpener.current
    val overlays = LocalOverlays.current
    val places by rememberUpdatedState(route)
    val screen = remember(session, nav, panel, links, opener, overlays) { AppClientToolsScreen(session, nav, panel, links, opener, overlays) { places(it) } }
    val feed by session.feed.collectAsStateWithLifecycle()
    val tabs = remember(feed) { ClientToolTabs.of(feed) }
    val shownTabs by rememberUpdatedState(tabs)
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    fun tell() {
        if (lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) tools.show(screen, shownTabs, active = lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED))
        else tools.hide(screen)
    }
    // From the lifecycle itself: nothing is composed any more once the activity has stopped.
    DisposableEffect(tools, screen, lifecycle) {
        val observer = LifecycleEventObserver { _, _ -> tell() }
        lifecycle.addObserver(observer)
        onDispose {
            lifecycle.removeObserver(observer)
            tools.hide(screen)
        }
    }
    LaunchedEffect(tools, screen, tabs) { tell() }
    val prompts by tools.prompts.collectAsStateWithLifecycle()
    prompts.firstOrNull()?.let { prompt ->
        ClientToolPromptDialog(prompt, title = session::conversationTitle) { tools.decide(prompt, it) }
    }
}

/** The app's main places by the names agents use ([MainPanelKey]): home, those the connection has, and settings. */
internal object ClientToolTabs {
    fun of(feed: AgentFeed): List<String> =
        listOf(AgentDrawerItems.HOME) + AgentDrawerItems.of(feed).places.filter { it !is AgentFeedRow.OpenSpace }.mapNotNull { it.panelKey() }.distinct() + MainPanelKey.SETTINGS
}

/** The name this app shows for [agentId]'s conversation; null while it has none, or isn't known here. */
internal fun AgentSession.conversationTitle(agentId: String): String? {
    val catalog = catalog.value
    return (feed.value.title(agentId) ?: catalog.agents[agentId]?.string("title") ?: catalog.taskOf(agentId)?.string("name"))?.takeIf { it.isNotBlank() }
}

private fun kotlinx.serialization.json.JsonObject.string(key: String): String? = (this[key] as? kotlinx.serialization.json.JsonPrimitive)?.takeIf { it.isString }?.content

/** The back stack as the tools use it, going where the person's own taps go. */
internal class AppClientToolsScreen(
    private val session: AgentSession,
    private val nav: NavHostController,
    private val panel: MainPanel?,
    private val links: HappyLinks?,
    private val opener: LinkOpener?,
    private val overlays: Overlays?,
    private val route: (AgentFeedRow) -> Any?,
) : ClientToolsScreen {
    private val connectionId get() = session.connectionId

    override fun currentView(): ClientToolsView {
        val entry = nav.currentBackStackEntry ?: throw ClientToolRefusal("The app is not showing a page yet.")
        val (view, link) = describe(entry)
        return view.copy(url = link?.let { runCatching { HappyUrls.format(it) }.getOrNull() })
    }

    private fun describe(entry: NavBackStackEntry): Pair<ClientToolsView, HappyLink?> {
        val page = entry.destination
        fun reference(kind: HappyReferenceKind, id: String) = HappyLink.Reference(kind, id)
        // An agent may pass the link on: `happy://vaults/` only where every app opens it.
        val vaultLinks = session.client.cloud && session.client.conversationFeatures.value.vaultLinks
        fun vault(id: String) = reference(if (vaultLinks) HappyReferenceKind.Vault else HappyReferenceKind.Surface, id)
        fun vaultFile(id: String, path: String) = if (vaultLinks) HappyLink.VaultFile(id, path) else HappyLink.SurfaceFile(id, path)
        fun view(kind: String, title: String? = null) = ClientToolsView(kind, title?.takeIf { it.isNotBlank() })
        return when {
            page.hasRoute<HomeRoute>() -> view(AgentDrawerItems.HOME) to null
            page.hasRoute<SettingsRoute>() -> view(MainPanelKey.SETTINGS) to HappyLink.Settings("general")
            page.hasRoute<ConversationRoute>() -> {
                val conversation = entry.shownConversation()
                val agentId = entry.toRoute<ConversationRoute>().agentId ?: conversation?.agentId
                if (agentId == null || conversation?.isNewWork() == true) view("new_task") to null
                else view("conversation", session.conversationTitle(agentId)) to reference(HappyReferenceKind.Agent, agentId)
            }
            page.hasRoute<ChannelRoute>() -> {
                val id = entry.toRoute<ChannelRoute>().channelId
                val channel = session.messaging?.list?.value?.get(id)?.channel
                if (channel?.isDm == true) view("direct_message") to reference(HappyReferenceKind.Surface, id)
                else view("channel", channel?.name) to reference(HappyReferenceKind.Channel, id)
            }
            page.hasRoute<ArtifactRoute>() -> {
                val route = entry.toRoute<ArtifactRoute>()
                view("artifact", route.title) to HappyLink.Reference(HappyReferenceKind.Artifact, route.artifactId, version = route.version.takeIf { route.pinned })
            }
            page.hasRoute<SpaceRoute>() -> entry.toRoute<SpaceRoute>().let { view("space") to HappyLink.Space(it.id, it.preview) }
            page.hasRoute<VaultRoute>() -> entry.toRoute<VaultRoute>().let { view("vault", session.vaultList.value[it.vaultId]?.name ?: it.name) to vault(it.vaultId) }
            page.hasRoute<SurfaceRoute>() && session.client.cloud -> entry.toRoute<SurfaceRoute>().let { view("vault", session.vaultList.value[it.surfaceId]?.name ?: it.name) to vault(it.surfaceId) }
            page.hasRoute<SurfaceRoute>() -> entry.toRoute<SurfaceRoute>().let { view("surface", it.name) to reference(HappyReferenceKind.Surface, it.surfaceId) }
            page.hasRoute<VaultFolderRoute>() -> entry.toRoute<VaultFolderRoute>().let { view("vault", it.name) to vault(it.vaultId) }
            page.hasRoute<VaultPathRoute>() -> entry.toRoute<VaultPathRoute>().let { view("vault_file", it.path.substringAfterLast('/')) to vaultFile(it.vaultId, it.path) }
            page.hasRoute<VaultFileRoute>() -> view("vault_file", entry.toRoute<VaultFileRoute>().name) to null
            page.hasRoute<WorkspaceFileRoute>() -> {
                val route = entry.toRoute<WorkspaceFileRoute>()
                val target = route.agentId?.let(HappyLink.Target::Agent) ?: route.workspaceId?.let(HappyLink.Target::Workspace)
                view("file", route.path.substringAfterLast('/')) to target?.let { HappyLink.File(it, route.path, route.line?.let { line -> line..line }) }
            }
            page.hasRoute<MemberProfileRoute>() -> view("person") to reference(HappyReferenceKind.User, entry.toRoute<MemberProfileRoute>().userId)
            // Its address may hold a sign-in, so only that a web page is up.
            page.hasRoute<BrowserRoute>() -> view("web_page") to null
            else -> view(MainPanelKey.of(entry)?.takeIf { ':' !in it } ?: ScreenViews.settingsScreen(entry)?.wire ?: "other") to null
        }
    }

    override suspend fun openLink(url: String) {
        val link = HappyUrls.parse(url) ?: throw ClientToolRefusal("This is not a happy:// link the app can open.")
        val opens = links ?: throw ClientToolRefusal("The app can't open links here.")
        // Another server's would leave the one these agents are on.
        val here = session.instanceId()
        if (link.server != null || link.instanceId != null && link.instanceId != here) throw ClientToolRefusal("The link is to another server.")
        val target = link.link
        if (target is HappyLink.Reference && target.kind in NO_PAGE) throw ClientToolRefusal("The phone app has no page for a ${target.kind.name.lowercase()}.")
        if (!opens.opens(url, connectionId)) throw ClientToolRefusal("The phone app has no page for this link.")
        clear()
        if (target is HappyLink.Reference && (target.kind == HappyReferenceKind.Agent || target.kind == HappyReferenceKind.Quest)) openConversation(target.id)
        else opens.open(url, connectionId)
    }

    override suspend fun switchTab(tab: String) {
        val panel = panel ?: throw ClientToolRefusal("The app can't switch tabs here.")
        clear()
        val go = if (panel.split) panel.opener else panel.drawerOpener
        when (tab) {
            AgentDrawerItems.HOME -> panel.showHome()
            MainPanelKey.SETTINGS -> go.open(tab) { nav.navigate(SettingsRoute()) }
            else -> {
                val row = AgentDrawerItems.of(session.feed.value).places.firstOrNull { it.panelKey() == tab }
                val place = row?.let(route) ?: throw ClientToolRefusal("The app has no such tab now.")
                go.open(tab) { nav.navigate(place) }
            }
        }
    }

    override suspend fun createDraft(text: String, agentId: String?): Boolean {
        if (!session.permissions.value.allows(Permission.CONTENT_WRITE)) throw ClientToolRefusal("The person can't write to conversations on this server.")
        if (agentId != null && agentId !in session.catalog.value.agents) throw ClientToolRefusal("The app knows no conversation with this agent ID.")
        clear()
        if (agentId != null) {
            coroutineScope {
                // On disk until the chat's draft has it, as a link sent there from the share sheet is; its page opens meanwhile.
                val kept = async { session.sharedLinks.append(agentId, text) }
                openConversation(agentId)
                if (!kept.await()) throw ClientToolRefusal("The draft could not be saved.")
            }
            // Kept whatever the page does: a slow one shows it once it has loaded.
            return shown { it.agentId == agentId && it.state.value.draft.trimEnd().endsWith(text.trimEnd()) } != null
        }
        if (nav.currentBackStackEntry?.shownConversation()?.isNewWork() != true) go().open(null) { nav.composeConversation(connectionId) }
        val conversation = shown { it.isNewWork() && it.state.value.loaded } ?: throw ClientToolRefusal("The new task's page did not open.")
        conversation.appendToDraft(text) {}
        shown { it === conversation && it.state.value.draft.trimEnd().endsWith(text.trimEnd()) } ?: throw ClientToolRefusal("The draft could not be written.")
        return true
    }

    override suspend fun openWebPage(url: String) {
        (opener ?: throw ClientToolRefusal("The app can't open web pages here.")).open(url)
    }

    private fun openConversation(agentId: String) {
        val top = nav.currentBackStackEntry
        if (top?.destination?.hasRoute<ConversationRoute>() == true && top.shownConversation()?.agentId == agentId) return
        go().open(MainPanelKey.conversation(agentId)) { nav.openConversationInPlace(connectionId, agentId) }
    }

    /** On the split, what opens is the main panel's new root; on a phone, a push. */
    private fun go(): MainPanelOpener = panel?.opener ?: MainPanelOpener.Push

    /** New work not sent yet: a new chat, or the draft task the server keeps for one. */
    private fun Conversation.isNewWork(): Boolean = !state.value.created || session.catalog.value.isDraft(agentId)

    /** The conversation on top as soon as it is as [wanted]; null if it isn't in a few seconds. */
    @OptIn(ExperimentalCoroutinesApi::class)
    private suspend fun shown(wanted: (Conversation) -> Boolean): Conversation? {
        fun top() = nav.currentBackStackEntry?.shownConversation()
        top()?.takeIf(wanted)?.let { return it }
        return withTimeoutOrNull(SHOWN_MILLIS) {
            // Everything it can turn on: the page on top, its conversation being made, and what either says.
            combine(nav.currentBackStackEntryFlow, ConversationHolder.composed) { _, _ -> top() }.distinctUntilChanged()
                .flatMapLatest { page -> if (page == null) emptyFlow() else combine(page.state, session.catalog) { _, _ -> page } }
                .first { it === top() && wanted(it) }
        }
    }

    /** Menus, sheets and the drawer give way, as to a link from outside. */
    private suspend fun clear() {
        panel?.closeDrawer()
        overlays?.clear(fade = false)
    }

    private companion object {
        val NO_PAGE = setOf(HappyReferenceKind.Workspace, HappyReferenceKind.Project, HappyReferenceKind.Service)
        const val SHOWN_MILLIS = 6_000L
    }
}
