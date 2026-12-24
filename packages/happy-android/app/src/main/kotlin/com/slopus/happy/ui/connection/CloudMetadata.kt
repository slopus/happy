package com.slopus.happy.ui.connection

import androidx.annotation.StringRes
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.CloudSecretMetadata
import com.slopus.happy.agent.CloudSecretMoves
import com.slopus.happy.agent.cloudSecretMoves
import com.slopus.happy.agent.moveCloudSecret
import com.slopus.happy.agent.cloudSecretMetadata
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.components.Item
import com.slopus.happy.ui.components.ItemGroup
import com.slopus.happy.ui.components.ItemList
import com.slopus.happy.ui.components.Screen
import com.slopus.happy.ui.components.StackHeader
import com.slopus.happy.ui.page
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable

@Serializable data class CloudSecretsRoute(val connectionId: String)

internal enum class CloudMetadataPage(@StringRes val title: Int) {
    Secrets(R.string.cloud_settings_secrets),
}

internal sealed interface CloudMetadataState {
    data object Loading : CloudMetadataState
    data object Failed : CloudMetadataState
    /** [moves]: where the person may move a secret, once read; null offers none. */
    data class Secrets(val secrets: List<CloudSecretMetadata>, val moves: CloudSecretMoves? = null) : CloudMetadataState
}

/** The owner a secret would move to, `team` (the server's) or `me`, or null when the person may not move it. */
internal fun CloudSecretMoves.target(secret: CloudSecretMetadata): String? = when (secret.owner) {
    "me" -> "team".takeIf { toServer }
    "team", "server" -> "me".takeIf { toMine }
    else -> null
}.takeIf { secret.version != null }

internal fun NavGraphBuilder.cloudMetadataRoutes(graph: AppGraph, nav: NavHostController) {
    page<CloudSecretsRoute> { entry ->
        com.slopus.happy.ui.shares.SettingsPageShare("secrets") {
            CloudMetadata(graph, entry.toRoute<CloudSecretsRoute>().connectionId, CloudMetadataPage.Secrets) { nav.popBackStack() }
        }
    }
}

@Composable
private fun CloudMetadata(graph: AppGraph, connectionId: String, page: CloudMetadataPage, onBack: () -> Unit) {
    val session = remember(graph, connectionId) { graph.agentSessions.session(connectionId) }
    var state by remember(session, page) { mutableStateOf<CloudMetadataState>(CloudMetadataState.Loading) }
    var attempt by remember(session, page) { mutableIntStateOf(0) }
    LaunchedEffect(session, page, attempt) {
        if (session == null || !session.client.cloud) {
            state = CloudMetadataState.Failed
            return@LaunchedEffect
        }
        val client = session.client
        state = CloudMetadataState.Loading
        state = try {
            when (page) {
                CloudMetadataPage.Secrets -> CloudMetadataState.Secrets(
                    client.cloudSecretMetadata(),
                    // Without permissions read, the list still shows; it only offers no moves.
                    try { client.cloudSecretMoves() } catch (e: CancellationException) { throw e } catch (_: Exception) { null },
                )
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            CloudMetadataState.Failed
        }
    }
    val scope = rememberCoroutineScope()
    var alert by remember { mutableStateOf<Alert?>(null) }
    val ok = stringResource(android.R.string.ok)
    val cancel = stringResource(R.string.common_cancel)
    val toServer = stringResource(R.string.cloud_settings_move_server)
    val toMine = stringResource(R.string.cloud_settings_move_mine)
    val toServerAbout = stringResource(R.string.cloud_settings_move_server_about)
    val toMineAbout = stringResource(R.string.cloud_settings_move_mine_about)
    val failed = stringResource(R.string.cloud_settings_move_failed)
    val failedWords = stringResource(R.string.genui_secret_failed)
    fun move(secret: CloudSecretMetadata, owner: String) {
        val client = session?.client ?: return
        scope.launch {
            try {
                val moved = com.slopus.happy.analytics.configuring(com.slopus.happy.analytics.ConfigAction.SecretMove) { client.moveCloudSecret(secret, owner) }
                (state as? CloudMetadataState.Secrets)?.let { now ->
                    state = now.copy(secrets = now.secrets.map { if (it.id == moved.id) moved else it })
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // The server's own words: it says why (a permission, a stale version), never a value.
                val words = (e as? AgentApiException)?.message?.takeIf(String::isNotBlank) ?: failedWords
                alert = Alert(failed, words, listOf(AlertButton(ok)))
                if (e is AgentApiException && e.status == 409) attempt++
            }
        }
    }
    CloudMetadataScreen(page, state, onRetry = { attempt++ }, onBack = onBack, onMove = { secret, owner ->
        com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.SecretMove)
        val title = if (owner == "team") toServer else toMine
        alert = Alert(
            "$title: ${secret.name}",
            if (owner == "team") toServerAbout else toMineAbout,
            listOf(AlertButton(cancel) { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.Cancel) }, AlertButton(title) { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.Confirm); move(secret, owner) }),
        )
    })
    alert?.let { HappyAlert(it, onDismiss = { alert = null }) }
}

/** Settings lists, read-only but for moving a secret between the server and the person: the standard stack header and grouped cards (16dp phone margins).
 * Descriptions use the settings row's wrapping subtitle. */
@Composable
internal fun CloudMetadataScreen(
    page: CloudMetadataPage,
    state: CloudMetadataState,
    onRetry: () -> Unit,
    onBack: () -> Unit,
    /** Asks to move a secret to `team` or `me`; its row is tappable only where the person may. */
    onMove: (CloudSecretMetadata, String) -> Unit = { _, _ -> },
) {
    Screen(header = { StackHeader(stringResource(page.title), onBack) }) {
        ItemList {
            when (state) {
                CloudMetadataState.Loading -> ItemGroup { Item(stringResource(R.string.common_loading), loading = true, showChevron = false) }
                CloudMetadataState.Failed -> ItemGroup {
                    Item(stringResource(R.string.cloud_settings_load_failed), subtitle = stringResource(R.string.common_retry), onClick = onRetry, showChevron = false)
                }
                is CloudMetadataState.Secrets -> {
                    if (state.secrets.isEmpty()) ItemGroup { Item(stringResource(R.string.cloud_settings_no_secrets), showChevron = false) }
                    val owners = listOf("team" to R.string.cloud_settings_owner_team, "me" to R.string.cloud_settings_owner_mine, "agent" to R.string.cloud_settings_owner_agent)
                    // The server's own secrets: the cluster still answers `team`, and will say `server` (docs/teams.md §10).
                    val groups = state.secrets.groupBy { secret ->
                        secret.owner?.let { if (it == "server") "team" else it }?.takeIf { owner -> owners.any { it.first == owner } }
                    }
                    for ((owner, title) in owners + (null to null)) {
                        val secrets = groups[owner] ?: continue
                        ItemGroup(title = title?.let { stringResource(it) }) {
                            for (secret in secrets) key(secret.id) {
                                val target = state.moves?.target(secret)
                                Item(secret.name, Modifier.testTag("secret.${secret.id}"), subtitle = secret.description?.takeIf(String::isNotBlank),
                                    titleLines = 0, subtitleLines = 0, showChevron = false,
                                    detail = target?.let { stringResource(if (it == "team") R.string.cloud_settings_move_server else R.string.cloud_settings_move_mine) },
                                    onClick = target?.let { { onMove(secret, it) } })
                            }
                        }
                    }
                }
            }
        }
    }
}
