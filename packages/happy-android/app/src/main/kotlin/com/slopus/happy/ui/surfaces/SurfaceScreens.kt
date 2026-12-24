package com.slopus.happy.ui.surfaces

import com.slopus.happy.ui.conversation.refusalText
import androidx.compose.ui.platform.LocalResources
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.SurfaceType
import com.slopus.happy.feed.FeedSubject
import com.slopus.happy.ui.artifacts.ArtifactRoute
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.viewers.ViewersSlot
import com.slopus.happy.viewers.ViewerTarget

/**
 * The screen each kind of Surface opens on the phone (iOS's
 * `SurfaceScreens`): search and links open through [openSurface] and land here, so a kind's screen is chosen in one
 * place. Each kind's screen takes the session, the Surface's id and back;
 * a kind the phone doesn't open says to open it on the computer. [open]
 * pushes a route of the kind's own onto the app's stack. An id the loaded
 * catalog has no Surface by is a document, todo list or calendar that
 * became an artifact under the same id: it opens as [artifact]. A kind the
 * phone doesn't show ([SurfaceType.shown]: chats, vaults, a system monitor)
 * says only that it isn't available and isn't joined, unless [fromSettings]
 * opens it: Settings' own Surface, Cloud's Policy vault under Instructions.
 */
@Composable
fun SurfaceScreens(
    graph: AppGraph,
    route: SurfaceRoute,
    onBack: () -> Unit,
    open: (Any) -> Unit = {},
    artifact: @Composable (ArtifactRoute) -> Unit = {},
    fromSettings: Boolean = false,
) {
    val session = remember(route.connectionId) { graph.agentSessions.session(route.connectionId) }
    if (session == null) {
        SurfaceElsewhere(route.name, onBack)
        return
    }
    val catalog by session.surfaces.collectAsStateWithLifecycle()
    val surface = catalog[route.surfaceId]
    val shown = fromSettings || surface == null || SurfaceType.shown(surface.type)
    // Opened: its Feed entry is seen (iOS 2916385ad `SurfaceScreens.make`).
    LaunchedEffect(session, route.surfaceId) { session.feedLibrary.seen(FeedSubject.surface(route.surfaceId)) }
    LaunchedEffect(session, route.surfaceId, catalog.loaded, surface == null) {
        if (catalog.loaded && surface != null && shown) session.joinSurface(route.surfaceId)
    }
    if (!shown) {
        SurfaceNotAvailable(onBack)
        return
    }
    val name = surface?.name ?: route.name
    when (surface?.type) {
        null -> if (catalog.loaded) artifact(ArtifactRoute(route.connectionId, route.surfaceId, title = route.name)) else SurfaceMissing(name, loading = true, onBack)
        SurfaceType.VAULT -> com.slopus.happy.ui.vaults.VaultFolderScreen(session, route.surfaceId, null, name, onBack, open)
        SurfaceType.ARTIFACT, SurfaceType.BOT, SurfaceType.TASK -> {
            val agentCatalog by session.catalog.collectAsStateWithLifecycle()
            SurfaceReference(name, surface.type, surfaceTarget(session.connectionId, surface, agentCatalog), surface.target?.name, onBack, open) {
                ViewersSlot(session, ViewerTarget.surface(route.surfaceId))
                SurfaceMenu(session, route.surfaceId, onBack, open = open)
            }
        }
        else -> SurfaceElsewhere(name, onBack) {
            ViewersSlot(session, ViewerTarget.surface(route.surfaceId))
            SurfaceMenu(session, route.surfaceId, onBack, open = open)
        }
    }
    JoinRefusal(session, route.surfaceId, name)
}

/** A join the computer refused, said over the Surface, which stays open (desktop's "Could not join “…”. reason"). */
@Composable
private fun JoinRefusal(session: AgentSession, surfaceId: String, name: String) {
    val refusals by session.joinRefusals.collectAsStateWithLifecycle()
    val reason = refusals[surfaceId] ?: return
    HappyAlert(
        Alert(
            title = stringResource(R.string.surface_join_failed, name),
            message = reason.ifEmpty { stringResource(R.string.surface_leave_no_answer) }.let { LocalResources.current.refusalText(it) },
            buttons = listOf(AlertButton(stringResource(R.string.common_ok))),
        ),
        onDismiss = { session.dismissJoinRefusal(surfaceId) },
    )
}
