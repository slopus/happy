package com.slopus.happy.ui.vaults

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.agent.HappyReferenceKind
import com.slopus.happy.agent.VaultAccess
import com.slopus.happy.agent.VaultLookup
import com.slopus.happy.agent.renamesVault
import com.slopus.happy.artifacts.ArtifactClient
import com.slopus.happy.conversation.Problem
import com.slopus.happy.feed.FeedSubject
import com.slopus.happy.ui.artifacts.ArtifactRoute
import com.slopus.happy.ui.artifacts.PlaceScaffold
import com.slopus.happy.ui.components.LoadingIndicator
import com.slopus.happy.ui.shares.LocalPageShare
import com.slopus.happy.ui.shares.Shareable
import com.slopus.happy.ui.surfaces.SeedlingEmpty
import com.slopus.happy.ui.surfaces.SurfaceElsewhere
import com.slopus.happy.ui.surfaces.openSurface
import com.slopus.happy.vaults.VaultUploads
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

object VaultPageTags {
    const val LOADING = "vault.loading"
    const val NOT_AVAILABLE = "vault.notAvailable"
    const val RETRY = "vault.retry"
}

/** Opens a vault as any other tab: its page. On a local daemon, whose vaults are Surfaces, as a Surface is opened. */
fun NavHostController.openVault(graph: AppGraph, connectionId: String, vaultId: String, name: String = "") {
    val session = graph.agentSessions.session(connectionId)
    if (session != null && !session.client.cloud) openSurface(graph, connectionId, vaultId)
    else navigate(VaultRoute(connectionId, vaultId, name))
}

/** What [VaultRoute]'s ID turned out to be, where the vaults don't hold it. */
internal enum class VaultPlace { Reading, Channel, Artifact, None, Failed }

/**
 * Looks [route] up past the vaults the phone holds: one made or shared a
 * moment ago; else, from an old `happy://surfaces/<id>` link
 * ([VaultRoute.link]), a channel or DM the person is in, then the artifact
 * that ID is now (documents, todo lists and calendars kept theirs). One the
 * person may not see reads as one that isn't there.
 */
internal suspend fun vaultPlace(session: AgentSession, route: VaultRoute, artifacts: ArtifactClient = ArtifactClient(session.client)): VaultPlace {
    when (session.findVault(route.vaultId)) {
        // The list now holds it, and the page draws it.
        VaultLookup.Found -> return VaultPlace.Reading
        VaultLookup.Failed -> return VaultPlace.Failed
        VaultLookup.None -> if (!route.link) return VaultPlace.None
    }
    if (session.messaging?.list?.value?.channels?.any { it.channel.id == route.vaultId } == true) return VaultPlace.Channel
    return try {
        artifacts.artifact(route.vaultId)
        VaultPlace.Artifact
    } catch (e: CancellationException) {
        throw e
    } catch (e: AgentApiException) {
        if (e.status in 400..499 && e.status != 408 && e.status != 429) VaultPlace.None else VaultPlace.Failed
    } catch (_: Exception) {
        VaultPlace.Failed
    }
}

/**
 * A vault's page, its root folder. One the phone doesn't hold is looked up
 * ([vaultPlace]): an old link's channel or artifact opens as itself, and one
 * that is gone, or not the person's to see, says only that it isn't
 * available. [share] false where the page is a settings page's.
 */
@Composable
fun VaultPage(
    graph: AppGraph,
    route: VaultRoute,
    onBack: () -> Unit,
    open: (Any) -> Unit,
    channel: (String) -> Unit = {},
    artifact: @Composable (ArtifactRoute) -> Unit = {},
    share: Boolean = true,
) {
    val session = remember(route.connectionId) { graph.agentSessions.session(route.connectionId) }
    if (session == null) {
        SurfaceElsewhere(route.name, onBack)
        return
    }
    val vaults by session.vaultList.collectAsStateWithLifecycle()
    val vault = vaults[route.vaultId]
    if (vault != null) {
        // Opened: its Feed entry is seen.
        LaunchedEffect(session, vault.id) { session.feedLibrary.seen(FeedSubject.vault(vault.id)) }
        val name = vault.name.ifBlank { route.name }
        val shared = if (share) Shareable(HappyLink.Reference(HappyReferenceKind.Vault, vault.id), name) else null
        CompositionLocalProvider(LocalPageShare provides (shared ?: LocalPageShare.current)) {
            VaultFolderScreen(session, vault.id, null, name, onBack, open)
        }
        return
    }
    var attempt by remember { mutableIntStateOf(0) }
    val place by produceState(VaultPlace.Reading, session, route, vaults.loaded, attempt) {
        value = VaultPlace.Reading
        value = vaultPlace(session, route)
    }
    when (place) {
        VaultPlace.Reading -> PlaceScaffold(route.name, onBack, VaultPageTags.LOADING) { LoadingIndicator() }
        VaultPlace.Channel -> LaunchedEffect(route.vaultId) { channel(route.vaultId) }
        VaultPlace.Artifact -> artifact(ArtifactRoute(route.connectionId, route.vaultId, title = route.name))
        VaultPlace.None -> VaultNotAvailable(onBack, session, route.vaultId)
        VaultPlace.Failed -> PlaceScaffold(route.name, onBack, VaultPageTags.RETRY) {
            SeedlingEmpty(stringResource(R.string.share_preview_unavailable), button = stringResource(R.string.common_retry) to { attempt++ })
        }
    }
}

/**
 * [content], a page inside [vaultId], while the person may read that vault: lost while the page is
 * open, it is "Not available", and the page is back with it. One the list doesn't hold yet is looked
 * up first. A local daemon's pages are drawn as they are.
 */
@Composable
internal fun VaultHeld(session: AgentSession, vaultId: String, onBack: () -> Unit, content: @Composable () -> Unit) {
    if (!session.client.cloud) return content()
    val vaults by session.vaultList.collectAsStateWithLifecycle()
    val vault = vaults[vaultId]
    when {
        vault?.access == VaultAccess.None -> VaultLocked(vault.name, onBack)
        vault != null || !vaults.loaded -> content()
        else -> {
            var attempt by remember { mutableIntStateOf(0) }
            val found by produceState<VaultLookup?>(null, session, vaultId, attempt) {
                value = null
                value = session.findVault(vaultId)
            }
            when (found) {
                VaultLookup.None -> VaultNotAvailable(onBack, session, vaultId)
                VaultLookup.Failed -> PlaceScaffold("", onBack, VaultPageTags.RETRY) {
                    SeedlingEmpty(stringResource(R.string.share_preview_unavailable), button = stringResource(R.string.common_retry) to { attempt++ })
                }
                else -> PlaceScaffold("", onBack, VaultPageTags.LOADING) { LoadingIndicator() }
            }
        }
    }
}

/**
 * A vault, or one's file, that is gone or not the person's to see: the same words for both. What they
 * did there that the server never took is under it, failed, each theirs to drop.
 */
@Composable
internal fun VaultNotAvailable(onBack: () -> Unit, session: AgentSession, vaultId: String) {
    val tasks by session.vaults.uploads.tasks.collectAsStateWithLifecycle()
    val pending by session.intents.pending.collectAsStateWithLifecycle()
    val uploads = tasks.filter { it.vaultId == vaultId }
    val names = pending.filter { it.renamesVault && it.target == vaultId && it.held != null }
    val scope = rememberCoroutineScope()
    PlaceScaffold(stringResource(R.string.surface_not_available_title), onBack, VaultPageTags.NOT_AVAILABLE) {
        Column(Modifier.fillMaxSize().navigationBarsPadding()) {
            SeedlingEmpty(stringResource(R.string.surface_not_available), Modifier.weight(1f))
            if (uploads.isNotEmpty() || names.isNotEmpty()) Column(Modifier.heightIn(max = 280.dp).verticalScroll(rememberScrollState())) {
                for (intent in names) {
                    val name = (intent.value["title"] as? JsonPrimitive)?.contentOrNull.orEmpty()
                    val row = VaultUploads.Task(intent.id, vaultId, null, name, 0, status = VaultUploads.Status.Failed, problem = Problem.Forbidden, refused = true)
                    VaultUploadRow(row, onCancel = { scope.launch { session.intents.discard(intent.id) } }, onRetry = {})
                }
                for (task in uploads) VaultUploadRow(task, onCancel = { session.vaults.uploads.cancel(task.id) }, onRetry = { session.vaults.uploads.retry(task.id) })
            }
        }
    }
}
