package com.slopus.happy.ui.plugins

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.navigation.compose.rememberNavController
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentFeedSection
import com.slopus.happy.plugins.Installability
import com.slopus.happy.plugins.InstallationStatus
import com.slopus.happy.plugins.Plugin
import com.slopus.happy.plugins.PluginAuthMethod
import com.slopus.happy.plugins.PluginConnection
import com.slopus.happy.plugins.PluginField
import com.slopus.happy.plugins.PluginInstallation
import com.slopus.happy.plugins.PluginRefusal
import com.slopus.happy.plugins.PluginSharing
import com.slopus.happy.plugins.PluginTool
import com.slopus.happy.plugins.PluginsBackend
import com.slopus.happy.plugins.PluginsException
import com.slopus.happy.plugins.PluginsSnapshot
import com.slopus.happy.plugins.PluginsSource
import com.slopus.happy.ui.RetainedNavHost
import com.slopus.happy.ui.backdrop
import com.slopus.happy.ui.components.Screen
import com.slopus.happy.ui.components.StackHeader
import com.slopus.happy.ui.connection.AgentHomeItem
import com.slopus.happy.ui.connection.AgentHomeList
import com.slopus.happy.ui.page
import com.slopus.happy.ui.rememberNavMotion
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import com.slopus.happy.plugins.GroupState
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.put

/**
 * Debug builds only: the real plugin pages over an in-memory Happy Cloud
 * server ([FakePlugins]), reached from a home card with the Plugins row
 * under Artifacts: [StoreFixtures]'s store. Install, set up (GitHub's token
 * takes `ghp_` or `github_pat_` and refuses anything else), the tool groups'
 * switches, disconnect and remove all work against it. Start it with
 * `adb shell am start -n com.slopus.happy.dev/com.slopus.happy.ui.plugins.PluginsFixturesActivity`
 * (`--ez plugins.member true` for a member who may not manage plugins).
 */
class PluginsFixturesActivity : ComponentActivity() {
    @Serializable private data object FixtureHomeRoute

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val member = intent.getBooleanExtra("plugins.member", false)
        setContent {
            HappyTheme {
                val nav = rememberNavController()
                val scope = rememberCoroutineScope()
                val source = remember { PluginsSource(FakePlugins(canManage = !member), MutableSharedFlow<AgentEvent>(), scope) }
                val pictures = remember { com.slopus.happy.agent.AgentPictures("fixture") { path -> picture(path) } }
                RetainedNavHost(nav, FixtureHomeRoute, rememberNavMotion(), modifier = Modifier.backdrop(nav)) {
                    page<FixtureHomeRoute> {
                        Screen(header = { StackHeader("Acme", onBack = ::finish) }) {
                            AgentHomeList(
                                items = listOf(
                                    AgentHomeItem.Gap(AgentFeedSection.Places, first = true),
                                    AgentHomeItem.Row(AgentFeedRow.Artifacts, first = true, last = false),
                                    AgentHomeItem.Row(AgentFeedRow.Plugins, first = false, last = true),
                                ),
                                state = rememberLazyListState(),
                                onOpen = {},
                                contentPadding = PaddingValues(),
                                onOpenPlugins = { nav.navigate(PluginsRoute("fixture")) },
                            )
                        }
                    }
                    pluginRoutes(nav) { PagePlugins(source, pictures, MutableStateFlow(StoreFixtures.people)) }
                }
            }
        }
    }

    private suspend fun picture(path: String): ByteArray {
        delay(300)
        return withContext(Dispatchers.Default) { StoreFixtures.picture(path) }
    }
}

/** A Happy Cloud server's plugins in memory, answering after a short wait as a real one would. */
private class FakePlugins(private val canManage: Boolean) : PluginsBackend {
    private val catalog = StoreFixtures.plugins + StoreFixtures.prometheus
    private val setups = mutableMapOf<String, com.slopus.happy.plugins.CurrentSetup>()
    private val installations = StoreFixtures.installations.toMutableList()
    private val groups = mutableMapOf<String, Map<String, GroupState>>()
    private var next = 3

    override suspend fun read(): PluginsSnapshot {
        delay(350)
        // The server's `install`, from the installations as they stand now.
        val snapshot = PluginsSnapshot(catalog.map { it.copy(install = null) }, installations.toList(), canManage, if (canManage) StoreFixtures.memberInstallations else emptyList())
        return snapshot.copy(plugins = snapshot.plugins.map { it.copy(install = snapshot.installOf(it)) })
    }

    override suspend fun install(plugin: Plugin, own: Boolean?): String {
        delay(500)
        val id = "i${next++}"
        val ordinal = installations.count { it.pluginKey == plugin.key } + 1
        installations += PluginInstallation(id, plugin.key, plugin.name, ordinal, null, if (plugin.authRequired) InstallationStatus.NeedsSetup else InstallationStatus.Active, null, null, true, ownerUserId = StoreFixtures.ME.takeIf { own ?: (plugin.sharing == PluginSharing.Private) })
        return id
    }

    override suspend fun remove(installationId: String) {
        delay(400)
        installations.removeAll { it.id == installationId }
    }

    override suspend fun configure(installationId: String, methodId: String, values: Map<String, String>): String? {
        delay(700)
        val token = values.values.firstOrNull().orEmpty()
        if (methodId == "token" && !token.startsWith("ghp_") && !token.startsWith("github_pat_")) throw PluginsException(PluginRefusal.Fields(mapOf("token" to "GitHub didn't accept this token.")))
        values["secret_id"]?.let { picked ->
            if (picked == "s-lab") throw PluginsException(PluginRefusal.Said("The tunnel Lab is offline. Start happy-tunnel on its machine, then try again."))
            setups[installationId] = com.slopus.happy.plugins.CurrentSetup(mapOf("secret_id" to picked), values.filterKeys { it == "base_path" })
        }
        values["url"]?.let { url ->
            if (!url.startsWith("https://")) throw PluginsException(PluginRefusal.Fields(mapOf("url" to "Enter an https:// address without credentials, a query or a fragment.")))
            // The server tells nothing of the public method: its credential couldn't be shown, so all of it is entered again.
            setups -= installationId
        }
        update(installationId) { it.copy(status = InstallationStatus.Active, authMethod = methodId) }
        return null
    }

    override suspend fun connect(installationId: String, methodId: String): String {
        delay(300)
        return "https://github.com/apps/happy-engineering/installations/new"
    }

    override suspend fun disconnect(installationId: String, connectionId: String?) {
        delay(400)
        update(installationId) { it.copy(status = InstallationStatus.NeedsSetup, authMethod = null) }
    }

    override suspend fun connections(installationId: String): List<PluginConnection> =
        if (installations.firstOrNull { it.id == installationId }?.status == InstallationStatus.Active) listOf(PluginConnection("s1", "octocat", "Personal access token")) else emptyList()

    override suspend fun toolGroups(installationId: String): Map<String, GroupState>? {
        delay(200)
        val plugin = catalog.firstOrNull { plugin -> installations.any { it.id == installationId && it.pluginKey == plugin.key } } ?: return null
        val store = plugin.store?.toolGroups ?: return null
        return groups[installationId] ?: store.mapIndexed { index, group -> group.id to if (index < 3) GroupState.On else GroupState.Off }.toMap()
    }

    override suspend fun setToolGroups(installationId: String, groupIds: List<String>) {
        delay(300)
        val plugin = catalog.first { plugin -> installations.any { it.id == installationId && it.pluginKey == plugin.key } }
        groups[installationId] = plugin.store!!.toolGroups.associate { it.id to if (it.id in groupIds) GroupState.On else GroupState.Off }
    }

    override suspend fun endpoints(own: Boolean): List<com.slopus.happy.plugins.EndpointOption> {
        delay(600)
        return StoreFixtures.endpoints
    }

    override suspend fun currentSetup(installationId: String) = setups[installationId] ?: com.slopus.happy.plugins.CurrentSetup()

    override fun changes(event: AgentEvent) = false

    private fun update(id: String, change: (PluginInstallation) -> PluginInstallation) {
        val at = installations.indexOfFirst { it.id == id }
        if (at < 0) throw PluginsException(PluginRefusal.NotFound)
        installations[at] = change(installations[at])
    }
}
