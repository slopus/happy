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
import kotlinx.serialization.Serializable

/** A Cloud instructions link opens the server's Instructions in its settings ([instructionsPlace]). */
@Serializable data class CloudInstructionsRoute(val connectionId: String)

/** The settings' document, or the standard missing/loading page, with their normal back behavior. */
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
    val permissions by session.permissions.collectAsStateWithLifecycle()
    when (val place = instructionsPlace(permissions)) {
        InstructionsPlace.Document -> PolicyDocumentPage(graph, nav, connectionId, PolicyDocument.Instructions)
        is InstructionsPlace.Missing -> SurfaceMissing(title, loading = place.loading, back)
    }
}