package com.slopus.happy.ui.genui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.artifacts.ArtifactClient
import com.slopus.happy.artifacts.ArtifactMedia
import com.slopus.happy.artifacts.ArtifactSource
import com.slopus.happy.browser.BrowserFetcher
import com.slopus.happy.browser.browserNetwork
import com.slopus.happy.conversation.HeldConversations
import com.slopus.happy.genui.Action
import com.slopus.happy.ui.artifacts.ArtifactUi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/**
 * One Gen UI artifact version over [client], drawn as its artifact screen
 * draws it ([com.slopus.happy.ui.artifacts.ArtifactScreen]'s Gen UI
 * branch): its action results, secret form and host, for the tests of its
 * actions. [ui] is the version once read.
 */
internal class GenUiArtifactFixture(
    private val client: AgentClient,
    val source: ArtifactSource,
    val version: Int,
    /** Whether the computer reports `capabilities.plugins`, so a `plugin` button runs. */
    val plugins: StateFlow<Boolean> = MutableStateFlow(false),
    val onOpenPlugin: (plugin: Action.Plugin, submit: String?) -> Unit = { _, _ -> },
    /** The chats held, where a result is told and read; null holds none. */
    conversations: HeldConversations? = null,
) {
    val secrets = GenUiSecretApi(client)
    val actions = GenUiActionApi(client, conversations)
    val state = GenUiState.of(client, source, version)
    var ui by mutableStateOf<ArtifactUi.GenUi?>(null)
        private set
    private val files = ArtifactClient(client)
    val media = ArtifactMedia(files, source, version, null) { BrowserFetcher(client, { client.browserNetwork(source) }) }

    suspend fun read() {
        val manifest = files.version(source, version)
        ui = readGenUi(files, manifest, manifest.genUiRender, media) { it }
    }
}

@Composable
internal fun GenUiArtifactBlock(fixture: GenUiArtifactFixture) {
    LaunchedEffect(fixture) { fixture.read() }
    val ui = fixture.ui ?: return
    val plugins by fixture.plugins.collectAsState()
    val results = rememberGenUiResults(fixture.actions, fixture.source, fixture.version, ui.origin)
    val secrets = rememberGenUiSecretForm(fixture.secrets, fixture.source, fixture.version, fixture.state, results)
    val host = rememberGenUiArtifactHost(
        ui, fixture.media, onOpenWeb = {}, onView = { _, _ -> }, secrets = secrets,
        onPlugin = if (plugins) fixture.onOpenPlugin else null, results = results,
    )
    GenUiView(ui.document, host = host, state = fixture.state)
    secrets?.Sheet()
}
