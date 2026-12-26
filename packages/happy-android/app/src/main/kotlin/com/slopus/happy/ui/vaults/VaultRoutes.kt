package com.slopus.happy.ui.vaults

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.ui.messaging.openChannel
import com.slopus.happy.ui.page
import com.slopus.happy.ui.surfaces.SurfaceElsewhere
import kotlinx.serialization.Serializable

/**
 * A vault's page, its root; [name] titles it until the vaults are read. [link]: from an old `happy://surfaces/<id>`
 * link, whose ID may be a channel's or an artifact's ([vaultPlace]).
 */
@Serializable data class VaultRoute(val connectionId: String, val vaultId: String, val name: String = "", val link: Boolean = false)

/** A folder of a vault below its root (the root is [VaultRoute]'s page); [name] titles it until read. */
@Serializable data class VaultFolderRoute(val connectionId: String, val vaultId: String, val folderId: String, val name: String = "")

/** A file or an artifact entry shown: its latest version, or [version]. */
@Serializable data class VaultFileRoute(val connectionId: String, val vaultId: String, val itemId: String, val version: Int? = null, val name: String = "")

/** An entry's versions and activity. */
@Serializable data class VaultHistoryRoute(val connectionId: String, val vaultId: String, val itemId: String, val folder: Boolean = false, val name: String = "")

/** A vault's entry by its [path] from the root, as a shared link names it: found, then shown as its own page is. */
@Serializable data class VaultPathRoute(val connectionId: String, val vaultId: String, val path: String)

@Serializable data class VaultTrashRoute(val connectionId: String, val vaultId: String)

@Serializable data class VaultSettingsRoute(val connectionId: String, val vaultId: String)

/** The vault screens. Registered once, from the agent connection routes. */
fun NavGraphBuilder.vaultRoutes(graph: AppGraph, nav: NavHostController) {
    val back = { nav.popBackStack(); Unit }
    val open: (Any) -> Unit = { nav.navigate(it) }
    page<VaultRoute> { entry ->
        val route = entry.toRoute<VaultRoute>()
        VaultPage(
            graph, route, back, open,
            // The channel takes this page's place, so Back leaves both.
            channel = { id -> nav.popBackStack(); nav.openChannel(route.connectionId, id) },
            artifact = { com.slopus.happy.ui.artifacts.ArtifactEntry(graph, nav, it) },
        )
    }
    page<VaultFolderRoute> { entry ->
        val route = entry.toRoute<VaultFolderRoute>()
        WithVault(graph, route.connectionId, route.vaultId, back) { VaultFolderScreen(it, route.vaultId, route.folderId, route.name, back, open) }
    }
    page<VaultFileRoute> { entry ->
        val route = entry.toRoute<VaultFileRoute>()
        val computer = com.slopus.happy.ui.artifacts.computerName(graph, route.connectionId)
        WithVault(graph, route.connectionId, route.vaultId, back) { VaultFileScreen(it, route.vaultId, route.itemId, route.version, route.name, computer, back, open) }
    }
    page<VaultHistoryRoute> { entry ->
        val route = entry.toRoute<VaultHistoryRoute>()
        WithVault(graph, route.connectionId, route.vaultId, back) { VaultHistoryScreen(it, route.vaultId, route.itemId, route.folder, route.name, back, open) }
    }
    page<VaultPathRoute> { entry ->
        val route = entry.toRoute<VaultPathRoute>()
        val computer = com.slopus.happy.ui.artifacts.computerName(graph, route.connectionId)
        WithVault(graph, route.connectionId, route.vaultId, back) { session -> VaultPathScreen(session, route, computer, back, open) }
    }
    page<VaultTrashRoute> { entry ->
        val route = entry.toRoute<VaultTrashRoute>()
        WithVault(graph, route.connectionId, route.vaultId, back) { VaultTrashScreen(it, route.vaultId, back, open) }
    }
    page<VaultSettingsRoute> { entry ->
        val route = entry.toRoute<VaultSettingsRoute>()
        WithVault(graph, route.connectionId, route.vaultId, back) { VaultSettingsScreen(it, route.vaultId, back) }
    }
}

/** The open connection's session with the vault the person may read ([VaultHeld]), or the "open it on the computer" page once it is gone. */
@Composable
private fun WithVault(graph: AppGraph, connectionId: String, vaultId: String, onBack: () -> Unit, content: @Composable (AgentSession) -> Unit) {
    val session = remember(connectionId) { graph.agentSessions.session(connectionId) }
    if (session == null) SurfaceElsewhere("", onBack) else VaultHeld(session, vaultId, onBack) { content(session) }
}

/**
 * [route]'s entry, looked up by its path: a spinner while it is read, the file's page (or the
 * folder's) once found, "This item is gone" where no entry is, and Retry where it couldn't be read.
 */
@Composable
private fun VaultPathScreen(session: AgentSession, route: VaultPathRoute, computer: String, onBack: () -> Unit, open: (Any) -> Unit) {
    var attempt by androidx.compose.runtime.remember { androidx.compose.runtime.mutableIntStateOf(0) }
    val found by androidx.compose.runtime.produceState<Result<com.slopus.happy.vaults.VaultItem?>?>(null, route, attempt) {
        value = try {
            Result.success(session.vaults.routes.find(route.vaultId, route.path))
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            Result.failure(e)
        }
    }
    val name = route.path.substringAfterLast('/')
    val result = found
    val item = result?.getOrNull()
    val refused = (result?.exceptionOrNull() as? com.slopus.happy.agent.AgentApiException)?.status
    when {
        // Happy Cloud's vault itself is gone, or not the person's to see: the same words for both.
        session.client.cloud && (refused == 403 || refused == 404) -> VaultNotAvailable(onBack, session, route.vaultId)
        item != null && item.isFolder -> VaultFolderScreen(session, route.vaultId, item.id, item.name, onBack, open)
        item != null -> VaultFileScreen(session, route.vaultId, item.id, null, item.name, computer, onBack, open)
        else -> com.slopus.happy.ui.artifacts.PlaceScaffold(com.slopus.happy.vaults.VaultNames.shown(name), onBack, "vault.path") {
            when {
                result == null -> com.slopus.happy.ui.components.LoadingIndicator()
                result.isFailure -> com.slopus.happy.ui.surfaces.SeedlingEmpty(
                    androidx.compose.ui.res.stringResource(com.slopus.happy.R.string.share_preview_unavailable),
                    button = androidx.compose.ui.res.stringResource(com.slopus.happy.R.string.common_retry) to { attempt++ },
                )
                else -> com.slopus.happy.ui.surfaces.SeedlingEmpty(androidx.compose.ui.res.stringResource(com.slopus.happy.R.string.vaults_entry_gone))
            }
        }
    }
}
