package com.slopus.happy.ui.connection

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.PolicyDocument
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.ui.surfaces.SurfaceMissing
import com.slopus.happy.ui.vaults.VaultPage
import com.slopus.happy.ui.vaults.VaultRoute
import kotlinx.serialization.Serializable

/** A Cloud instructions link opens the server's Instructions in its settings, or where it has none yet, its Policy vault ([instructionsPlace]). */
@Serializable data class CloudInstructionsRoute(val connectionId: String)

/** Uses the existing vault layout and standard missing/loading page, with their normal back behavior. */
@Composable
internal fun CloudInstructions(graph: AppGraph, nav: NavHostController, connectionId: String) {
    val connection = graph.agentConnections.accounts.collectAsStateWithLifecycle().value.firstOrNull { it.id == connectionId }
    val cloud = graph.cloudAccount != null && HappyCloud.isServer(connection?.server)
    val session = remember(connectionId) { graph.agentSessions.session(connectionId) }
    val title = stringResource(R.string.tool_section_instructions)
    val back = { nav.popBackStack(); Unit }
    if (!cloud || session == null) {
        SurfaceMissing(title, loading = false, back)
        return
    }
    val vaults by session.vaultList.collectAsStateWithLifecycle()
    val permissions by session.permissions.collectAsStateWithLifecycle()
    when (val place = instructionsPlace(permissions, vaults)) {
        InstructionsPlace.Document -> PolicyDocumentPage(graph, nav, connectionId, PolicyDocument.Instructions)
        is InstructionsPlace.Vault -> VaultPage(graph, VaultRoute(connectionId, place.vault.id, place.vault.name), back, { nav.navigate(it) }, share = false)
        is InstructionsPlace.Missing -> SurfaceMissing(title, loading = place.loading, back)
    }
}