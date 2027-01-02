package com.slopus.happy.ui.connection

import com.slopus.happy.ui.spaces.openSpace
import com.slopus.happy.ui.messaging.openChannel
import com.slopus.happy.ui.conversation.openMessage
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.res.stringResource
import androidx.navigation.NavHostController
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.CloudWebLinks
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.agent.HappyReferenceKind
import com.slopus.happy.agent.HappyShareLinks
import com.slopus.happy.agent.HappyUrls
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.connection.AgentConnection
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.artifacts.ArtifactRoute
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.connect.DeepLink
import com.slopus.happy.ui.connect.DeepLinks
import com.slopus.happy.ui.conversation.openConversation
import com.slopus.happy.ui.files.openWorkspaceFile
import com.slopus.happy.ui.surfaces.openSurface
import com.slopus.happy.ui.vaults.VaultRoute
import com.slopus.happy.ui.vaults.openVault

/**
 * Opens Happy URLs (edge SSO contract §7) in one account's back stack.
 * An external link, `happy://<instanceId>/…`, or the link.happy.page share
 * link that carries one ([HappyShareLinks]), opens only on the
 * connection whose installation that is, switching to it first, and never
 * on another: one no connection matches says so. A Happy Cloud server's
 * web app link ([CloudWebLinks]) opens the same way on this person's
 * connection to the server it names, and never on another server; with none
 * it says the server isn't one of theirs on this phone and offers Happy
 * Cloud, where they sign in or join. An internal link means the connection
 * it was shown in.
 */
@Stable
class HappyLinks internal constructor(
    private val graph: AppGraph,
    private val nav: NavHostController,
    /** The agent connection whose stack this is, if one is open. */
    private val openConnection: String?,
    /** Where a page that asks the server first (Billing) asks. */
    private val scope: kotlinx.coroutines.CoroutineScope = kotlinx.coroutines.MainScope(),
    private val openNotifications: () -> Unit = {},
    /** Opens a web page outside the app: a settings link's page in Happy Cloud's web app. */
    private val openWeb: (String) -> Unit = {},
) {
    /** "Not connected" is up. */
    var unknownServer by mutableStateOf(false)
        internal set

    /** The Happy Cloud server a link named that has no connection on the phone, as "@name", while that is said. */
    var unknownCloudServer by mutableStateOf<String?>(null)
        internal set

    /** A link [DeepLinks] handed over: an external one, or one waiting for its connection to open. */
    fun take(link: DeepLink) {
        when (link) {
            is DeepLink.Instance -> open(link.instanceId, link.link, link.pushUserId)
            is DeepLink.OnConnection -> go(link.connectionId, link.link)
            is DeepLink.OnCloudServer -> openOnCloud(link.server, link.link)
            else -> Unit
        }
    }

    /**
     * [url] tapped in [connectionId]'s screens. True when it was a Happy
     * URL, a link.happy.page share link carrying one or a Happy Cloud web
     * app link to one, opened or not (a malformed Happy URL opens nothing);
     * false for any other address, which is the caller's.
     */
    fun open(url: String, connectionId: String): Boolean {
        // A share link opens as the instance link it carries, on that installation alone.
        HappyShareLinks.parse(url)?.let { return open(it.url, connectionId) }
        // A web app link opens on the Happy Cloud server it names alone.
        CloudWebLinks.parse(url)?.let { web ->
            openOnCloud(web.server!!, web.link)
            return true
        }
        if (!HappyUrls.owns(url)) return false
        val parsed = HappyUrls.parse(url) ?: return true
        if (parsed.instanceId == null && parsed.link == HappyLink.Settings("notifications")) {
            openNotifications()
            return true
        }
        val instanceId = parsed.instanceId
        if (instanceId == null) go(connectionId, parsed.link) else open(instanceId, parsed.link)
        return true
    }

    /**
     * Whether [url], shown in [connectionId]'s screens, opens anything: false
     * for one that isn't a Happy URL or is malformed, and for a settings page
     * the phone has nowhere for on the connection it names, a computer or a repository among them.
     */
    fun opens(url: String, connectionId: String): Boolean {
        val parsed = HappyUrls.parse(HappyShareLinks.parse(url)?.url ?: url) ?: CloudWebLinks.parse(url) ?: return false
        if (parsed.link is HappyLink.Space && !parsed.locked) {
            return graph.agentSessions.session(connectionId)?.spacesAvailable?.value == true
        }
        if (parsed.link is HappyLink.Folder && !parsed.locked) {
            return graph.agentSessions.session(connectionId)?.sidebarFoldersAvailable?.value == true
        }
        val page = (parsed.link as? HappyLink.Settings)?.page ?: parsed.link.settingsPage ?: return true
        val accounts = graph.agentConnections.accounts.value
        val id = when {
            parsed.instanceId != null -> connectionFor(accounts, parsed.instanceId, openConnection) ?: return true
            parsed.server != null -> cloudConnectionFor(accounts, parsed.server, openConnection) ?: return true
            else -> connectionId
        }
        return SettingsLinks.place(graph, id, page) != null
    }

    private fun open(instanceId: String, link: HappyLink, pushUserId: String? = null) {
        val id = if (pushUserId == null) connectionFor(graph.agentConnections.accounts.value, instanceId, openConnection)
        else com.slopus.happy.push.cloudPushConnection(graph.agentConnections.accounts.value, instanceId, pushUserId, openConnection)?.id
        if (id == null) unknownServer = true else openOn(id, link)
    }

    /** [link] on this person's connection to the Happy Cloud server named [server]; none says so, and opens nothing elsewhere. */
    private fun openOnCloud(server: String, link: HappyLink) {
        val id = cloudConnectionFor(graph.agentConnections.accounts.value, server, openConnection)
        if (id == null) unknownCloudServer = "@$server" else openOn(id, link)
    }

    private fun openOn(id: String, link: HappyLink) {
        when (id) {
            openConnection -> go(id, link)
            else -> {
                // Its own back stack takes it once the connection is open.
                DeepLinks.offer(DeepLink.OnConnection(id, link))
                graph.open(id)
            }
        }
    }

    private fun go(connectionId: String, link: HappyLink) {
        if (link is HappyLink.Space && graph.agentSessions.session(connectionId)?.spacesAvailable?.value != true) return
        if (link is HappyLink.Settings) return nav.openSettingsLink(graph, connectionId, link, scope, openWeb)
        // A folder joins the space shown on home, open there.
        if (link is HappyLink.Folder) {
            val session = graph.agentSessions.session(connectionId) ?: return
            if (!session.sidebarFoldersAvailable.value) return
            session.sidebarLayout.openFolder(link.id)
        }
        // A channel or DM is shared by its Surface link: one the person is in opens as the channel, a local daemon's other Surface as ever.
        if (link is HappyLink.Reference && link.kind == HappyReferenceKind.Surface) {
            val session = graph.agentSessions.session(connectionId)
            if (session?.messaging?.list?.value?.channels?.any { it.channel.id == link.id } == true) return nav.openChannel(connectionId, link.id)
            // An old link to a vault, or to what has its ID now: the vault's page looks it up.
            if (session?.client?.cloud == true) return nav.navigate(VaultRoute(connectionId, link.id, link = true))
            if (session != null) return nav.openSurface(graph, connectionId, link.id)
        }
        if (link is HappyLink.Reference && link.kind == HappyReferenceKind.Vault) return nav.openVault(graph, connectionId, link.id)
        // A quest from before they were tasks has no conversation to open.
        if (link is HappyLink.Reference && link.kind == HappyReferenceKind.Quest &&
            graph.agentSessions.session(connectionId)?.quests?.quests?.value?.any { it.id == link.id && it.taskId == null } == true) return
        link.settingsPage?.let { page ->
            // Only a Happy Cloud server has them; anywhere else the link opens nothing.
            if (SettingsLinks.place(graph, connectionId, page) == null) return
            // The phone has no page of its own for repositories: the web app's, as `happy://settings/repositories` opens.
            if (page == REPOSITORIES) return nav.openSettingsLink(graph, connectionId, HappyLink.Settings(page), scope, openWeb)
        }
        nav.openHappyLink(connectionId, link)
    }

    /** The settings page that holds what this link names: a computer's or a repository's; null for any other link. */
    private val HappyLink.settingsPage: String?
        get() = when ((this as? HappyLink.Reference)?.kind) {
            HappyReferenceKind.Computer -> "compute"
            HappyReferenceKind.Repository -> REPOSITORIES
            else -> null
        }

    companion object {
        private const val REPOSITORIES = "repositories"

        /** The connection an external link for [instanceId] opens on: the open one if it is that installation, else the first that is; null if none. */
        fun connectionFor(connections: List<AgentConnection>, instanceId: String, open: String?): String? {
            val matches = connections.filter { it.instanceId == instanceId }
            return (matches.firstOrNull { it.id == open } ?: matches.firstOrNull())?.id
        }

        /**
         * The connection a web app link for the Happy Cloud server named
         * [server] opens on: this person's to that server, the open one
         * first, else the oldest ([HappyCloud.connection]); null if none.
         */
        fun cloudConnectionFor(connections: List<AgentConnection>, server: String, open: String?, base: String? = HappyCloud.base): String? {
            val origin = base?.let { HappyCloud.serverOf(it, server) }?.value ?: return null
            return HappyCloud.connection(connections, origin, open)?.id
        }
    }
}

/** This stack's [HappyLinks]; null outside an account's stack. */
val LocalHappyLinks = staticCompositionLocalOf<HappyLinks?> { null }

/** [HappyLinks] for [nav], the stack of [openConnection], and its "not connected" alert while it is up. */
@Composable
fun rememberHappyLinks(graph: AppGraph, nav: NavHostController, openConnection: String?): HappyLinks {
    val context = androidx.compose.ui.platform.LocalContext.current
    val dark by androidx.compose.runtime.rememberUpdatedState(com.slopus.happy.ui.theme.HappyTheme.colors.dark)
    val scope = androidx.compose.runtime.rememberCoroutineScope()
    val links = remember(graph, nav, openConnection, context) {
        HappyLinks(graph, nav, openConnection, scope, openNotifications = {
            com.slopus.happy.push.openUrgentNotificationSettings(context)
        }) { url -> com.slopus.happy.ui.browser.openCustomTab(context, url, dark) }
    }
    links.unknownCloudServer?.let { server ->
        HappyAlert(
            Alert(
                title = stringResource(R.string.happy_link_unknown_title),
                message = stringResource(R.string.happy_link_unknown_cloud_server, server),
                buttons = listOfNotNull(
                    graph.cloudAccount?.let { AlertButton(stringResource(R.string.cloud_title)) { DeepLinks.offer(DeepLink.CloudServers) } },
                    AlertButton(stringResource(R.string.common_ok)),
                ),
            ),
        ) { links.unknownCloudServer = null }
    }
    if (links.unknownServer) {
        HappyAlert(
            Alert(
                title = stringResource(R.string.happy_link_unknown_title),
                message = stringResource(R.string.happy_link_unknown_server),
                buttons = listOf(AlertButton(stringResource(R.string.common_ok))),
            ),
        ) { links.unknownServer = false }
    }
    return links
}

/**
 * [link] on [connectionId]: an artifact, a conversation (a quest is its task's), a vault, a channel,
 * a workspace's file at its line, a vault's file by its path, a person's
 * profile. What the phone has no screen for (a workspace, project or
 * service) opens the connection's home.
 */
fun NavHostController.openHappyLink(connectionId: String, link: HappyLink) {
    when (link) {
        is HappyLink.Reference -> when (link.kind) {
            HappyReferenceKind.Artifact -> navigate(
                ArtifactRoute(connectionId, link.id, version = link.version ?: 1, followsLatest = link.version == null, pinned = link.version != null),
            )
            HappyReferenceKind.Agent, HappyReferenceKind.Quest -> openConversation(connectionId, link.id)
            HappyReferenceKind.Surface -> navigate(com.slopus.happy.ui.surfaces.SurfaceRoute(connectionId, link.id))
            HappyReferenceKind.Vault -> navigate(VaultRoute(connectionId, link.id))
            HappyReferenceKind.Channel -> openChannel(connectionId, link.id)
            HappyReferenceKind.User -> navigate(MemberProfileRoute(connectionId, link.id))
            // Its page in Settings › Compute, which says so when the reader doesn't see one.
            HappyReferenceKind.Computer -> navigate(CloudComputerRoute(connectionId, link.id))
            // The web app's settings: HappyLinks opens them (openSettingsLink).
            HappyReferenceKind.Repository -> Unit
            else -> popBackStack(HomeRoute, inclusive = false)
        }
        // Settings need the app's graph: HappyLinks opens them (openSettingsLink).
        is HappyLink.Settings -> Unit
        is HappyLink.Space -> openSpace(com.slopus.happy.ui.spaces.SpaceRoute(connectionId, link.id, link.preview))
        // HappyLinks puts it in the sidebar; home shows it.
        is HappyLink.Folder -> popBackStack(HomeRoute, inclusive = false)
        is HappyLink.Channel -> openChannel(connectionId, link.channelId)
        is HappyLink.Message -> openMessage(connectionId, link)
        is HappyLink.SurfaceFile -> navigate(com.slopus.happy.ui.vaults.VaultPathRoute(connectionId, link.surfaceId, link.path))
        is HappyLink.VaultFile -> navigate(com.slopus.happy.ui.vaults.VaultPathRoute(connectionId, link.vaultId, link.path))
        // The file itself, in the viewer at its first line (unit files' entry).
        is HappyLink.File -> when (val target = link.target) {
            is HappyLink.Target.Agent -> openWorkspaceFile(connectionId, link.path, agentId = target.agentId, line = link.lines?.first)
            is HappyLink.Target.Workspace -> openWorkspaceFile(connectionId, link.path, workspaceId = target.workspaceId, line = link.lines?.first)
        }
    }
}

/**
 * What leaves the app for [link] on [connection], copied or shared: a Happy
 * Cloud server's web app link (`https://<server>.<WEB>/…`, [CloudWebLinks]),
 * else the link.happy.page share link carrying its installation's link
 * ([HappyShareLinks], [role] saying what an agent is). Null where it has
 * neither: no connection, a settings page, or an installation that reports
 * no instance id.
 */
fun shareLink(connection: AgentConnection?, link: HappyLink, role: com.slopus.happy.agent.HappyShareRole? = null): String? {
    if (connection == null) return null
    HappyCloud.serverName(connection.server)?.let { server -> return if (link is HappyLink.Settings) null else CloudWebLinks.format(link, server) }
    return HappyShareLinks.format(link, connection.instanceId?.takeIf(HappyUrls::isInstanceId), role)
}

/** [shareLink] for [link] on [connectionId] as it is kept now. */
fun shareLink(graph: AppGraph, connectionId: String, link: HappyLink, role: com.slopus.happy.agent.HappyShareRole? = null): String? =
    shareLink(graph.agentConnections.accounts.value.firstOrNull { it.id == connectionId }, link, role)
