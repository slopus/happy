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
import com.slopus.happy.ui.page
import com.slopus.happy.ui.surfaces.SurfaceElsewhere
import kotlinx.serialization.Serializable

/** A folder of a vault below its root (the root is the Surface's own page); [name] titles it until read. */
@Serializable data class VaultFolderRoute(val connectionId: String, val surfaceId: String, val folderId: String, val name: String = "")

/** A file or an artifact entry shown: its latest version, or [version]. */
@Serializable data class VaultFileRoute(val connectionId: String, val surfaceId: String, val itemId: String, val version: Int? = null, val name: String = "")

/** An entry's versions and activity. */
@Serializable data class VaultHistoryRoute(val connectionId: String, val surfaceId: String, val itemId: String, val folder: Boolean = false, val name: String = "")

/** A vault's entry by its [path] from the root, as a shared link names it: found, then shown as its own page is. */
@Serializable data class VaultPathRoute(val connectionId: String, val surfaceId: String, val path: String)

@Serializable data class VaultTrashRoute(val connectionId: String, val surfaceId: String)

@Serializable data class VaultSettingsRoute(val connectionId: String, val surfaceId: String)

/** The vault screens below a vault's root. Registered once, beside the Surface routes. */
fun NavGraphBuilder.vaultRoutes(graph: AppGraph, nav: NavHostController) {
    val back = { nav.popBackStack(); Unit }
    val open: (Any) -> Unit = { nav.navigate(it) }
    page<VaultFolderRoute> { entry ->
        val route = entry.toRoute<VaultFolderRoute>()
        WithSession(graph, route.connectionId, back) { VaultFolderScreen(it, route.surfaceId, route.folderId, route.name, back, open) }
    }
    page<VaultFileRoute> { entry ->
        val route = entry.toRoute<VaultFileRoute>()
        val computer = com.slopus.happy.ui.artifacts.computerName(graph, route.connectionId)
        WithSession(graph, route.connectionId, back) { VaultFileScreen(it, route.surfaceId, route.itemId, route.version, route.name, computer, back, open) }
    }
    page<VaultHistoryRoute> { entry ->
        val route = entry.toRoute<VaultHistoryRoute>()
        WithSession(graph, route.connectionId, back) { VaultHistoryScreen(it, route.surfaceId, route.itemId, route.folder, route.name, back, open) }
    }
    page<VaultPathRoute> { entry ->
        val route = entry.toRoute<VaultPathRoute>()
        val computer = com.slopus.happy.ui.artifacts.computerName(graph, route.connectionId)
        WithSession(graph, route.connectionId, back) { session -> VaultPathScreen(session, route, computer, back, open) }
    }
    page<VaultTrashRoute> { entry ->
        val route = entry.toRoute<VaultTrashRoute>()
        WithSession(graph, route.connectionId, back) { VaultTrashScreen(it, route.surfaceId, back, open) }
    }
    page<VaultSettingsRoute> { entry ->
        val route = entry.toRoute<VaultSettingsRoute>()
        WithSession(graph, route.connectionId, back) { VaultSettingsScreen(it, route.surfaceId, back) }
    }
}

/** The open connection's session, or the Surface's "open it on the computer" page once it is gone. */
@Composable
private fun WithSession(graph: AppGraph, connectionId: String, onBack: () -> Unit, content: @Composable (AgentSession) -> Unit) {
    val session = remember(connectionId) { graph.agentSessions.session(connectionId) }
    if (session == null) SurfaceElsewhere("", onBack) else content(session)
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
            Result.success(session.vaults.routes.find(route.surfaceId, route.path))
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            Result.failure(e)
        }
    }
    val name = route.path.substringAfterLast('/')
    val result = found
    val item = result?.getOrNull()
    when {
        item != null && item.isFolder -> VaultFolderScreen(session, route.surfaceId, item.id, item.name, onBack, open)
        item != null -> VaultFileScreen(session, route.surfaceId, item.id, null, item.name, computer, onBack, open)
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
