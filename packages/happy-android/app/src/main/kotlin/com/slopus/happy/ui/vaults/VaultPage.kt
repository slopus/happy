package com.slopus.happy.ui.vaults

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.agent.HappyReferenceKind
import com.slopus.happy.agent.VaultLookup
import com.slopus.happy.artifacts.ArtifactClient
import com.slopus.happy.feed.FeedSubject
import com.slopus.happy.ui.artifacts.ArtifactRoute
import com.slopus.happy.ui.artifacts.PlaceScaffold
import com.slopus.happy.ui.components.LoadingIndicator
import com.slopus.happy.ui.shares.LocalPageShare
import com.slopus.happy.ui.shares.Shareable
import com.slopus.happy.ui.surfaces.SeedlingEmpty
import com.slopus.happy.ui.surfaces.SurfaceElsewhere
import com.slopus.happy.ui.surfaces.openSurface
import kotlinx.coroutines.CancellationException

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
        VaultPlace.None -> VaultNotAvailable(onBack)
        VaultPlace.Failed -> PlaceScaffold(route.name, onBack, VaultPageTags.RETRY) {
            SeedlingEmpty(stringResource(R.string.share_preview_unavailable), button = stringResource(R.string.common_retry) to { attempt++ })
        }
    }
}

/** A vault, or one's file, that is gone or not the person's to see: the same words for both. */
@Composable
internal fun VaultNotAvailable(onBack: () -> Unit) {
    PlaceScaffold(stringResource(R.string.surface_not_available_title), onBack, VaultPageTags.NOT_AVAILABLE) {
        SeedlingEmpty(stringResource(R.string.surface_not_available))
    }
}
