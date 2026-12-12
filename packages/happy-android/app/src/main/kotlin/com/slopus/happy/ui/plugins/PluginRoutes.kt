package com.slopus.happy.ui.plugins

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.agent.AgentPictures
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.Permission
import com.slopus.happy.plugins.ClusterPlugins
import com.slopus.happy.plugins.InstallationStatus
import com.slopus.happy.plugins.PluginConnection
import com.slopus.happy.plugins.PluginsSource
import com.slopus.happy.plugins.PluginsState
import com.slopus.happy.ui.browser.openCustomTab
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.components.Item
import com.slopus.happy.ui.connection.LocalAgentPictures
import com.slopus.happy.ui.page
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.genui.GenUiPluginSubmissions
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import android.content.Intent
import androidx.core.content.FileProvider
import java.io.File
import com.slopus.happy.conversation.MediaFiles
import com.slopus.happy.plugins.GroupState
import com.slopus.happy.plugins.Installability
import com.slopus.happy.plugins.Plugin
import com.slopus.happy.plugins.StoreAsset

/** A connection's plugins, home's Plugins row. */
@Serializable data class PluginsRoute(val connectionId: String)

/**
 * One plugin of a connection, by its catalog key ([com.slopus.happy.plugins.Plugin.key]).
 * [submit] is a Gen UI tap's submission ([GenUiPluginSubmissions]): while
 * this page is on the stack, an active installation it reads submits the element.
 */
@Serializable data class PluginRoute(val connectionId: String, val pluginKey: String, val submit: String? = null)

/** One installation of a plugin: its setup, sign-ins and removal. */
@Serializable data class PluginInstallationRoute(val connectionId: String, val installationId: String)

/** An installation's configuration step, Finish setup ([PluginConfigurationScreen]). */
@Serializable data class PluginConfigurationRoute(val connectionId: String, val installationId: String)

/** Setting an installation up: how it signs in, connecting, and which tool groups agents may use. */
@Serializable data class PluginSetupRoute(val connectionId: String, val pluginKey: String, val installationId: String)

/**
 * Opens plugin [pluginId] of [connectionId] over whatever screen is up: a
 * Gen UI `plugin` action (with its [submit] token, if any), a settings
 * link. On a Happy Cloud server the ID is the catalog key.
 */
fun NavHostController.openPlugin(connectionId: String, pluginId: String, submit: String? = null) {
    navigate(PluginRoute(connectionId, pluginId, submit))
}

fun NavGraphBuilder.pluginRoutes(graph: AppGraph, nav: NavHostController) = pluginRoutes(nav) { connectionId -> rememberPlugins(graph, connectionId) }

/** The plugin pages, each reading its connection's plugins through [plugins] (a debug fixture passes its own). */
fun NavGraphBuilder.pluginRoutes(nav: NavHostController, plugins: @Composable (connectionId: String) -> PagePlugins) {
    page<PluginsRoute> { entry ->
        val connectionId = entry.toRoute<PluginsRoute>().connectionId
        PluginsPage(plugins(connectionId), nav, connectionId)
    }
    page<PluginRoute> { entry ->
        val route = entry.toRoute<PluginRoute>()
        PluginPage(plugins(route.connectionId), nav, route.connectionId, route.pluginKey, route.submit)
    }
    page<PluginInstallationRoute> { entry ->
        val route = entry.toRoute<PluginInstallationRoute>()
        InstallationPage(plugins(route.connectionId), nav, route.connectionId, route.installationId)
    }
    page<PluginConfigurationRoute> { entry ->
        val route = entry.toRoute<PluginConfigurationRoute>()
        ConfigurationPage(plugins(route.connectionId), nav, route.installationId)
    }
    page<PluginSetupRoute> { entry ->
        val route = entry.toRoute<PluginSetupRoute>()
        SetupPage(plugins(route.connectionId), nav, route.connectionId, route.pluginKey, route.installationId)
    }
}

/**
 * A page's plugins and the pictures they wear; [source] null where the
 * connection is gone. [noteFeature] tells the connection a feature plugin
 * was installed or uninstalled here, so its feature shows or hides at once.
 */
class PagePlugins(val source: PluginsSource?, val pictures: AgentPictures?, val noteFeature: (id: String, available: Boolean) -> Unit = { _, _ -> })

/** One page's view of the connection's plugins, for as long as the page is on the stack. */
internal class PluginsHolder(session: AgentSession?) : ViewModel() {
    val source: PluginsSource? = session?.let {
        PluginsSource(ClusterPlugins(it.client) { it.permissions.value.allows(Permission.MCP_MANAGE) }, it.events, viewModelScope)
    }
}

@Composable
private fun rememberPlugins(graph: AppGraph, connectionId: String): PagePlugins {
    val session = remember(connectionId) { graph.agentSessions.session(connectionId) }
    val holder = viewModel { PluginsHolder(session) }
    return PagePlugins(holder.source, session?.pictures) { id, available -> session?.features?.note(id, available) }
}

/**
 * A Gen UI tap's [submit] token, for as long as the page it opened is on
 * the stack (an installation's page over it included): each read of the
 * plugins goes to [GenUiPluginSubmissions.seen], which submits the element
 * once one of the plugin's installations is active.
 */
internal class PluginSubmitWatch(state: StateFlow<PluginsState>, submit: String) : ViewModel() {
    init {
        viewModelScope.launch {
            state.collect { (it as? PluginsState.Loaded)?.let { loaded -> GenUiPluginSubmissions.seen(submit, loaded.snapshot) } }
        }
    }
}

/** Back from a sign-in in the browser, the server has finished it. */
@Composable
private fun RefreshOnResume(source: PluginsSource) {
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { source.refresh() }
}

/**
 * Installs [plugin] and, where it does nothing until it signs in, opens its
 * setup; a feature plugin tells the connection at once.
 */
private suspend fun install(plugins: PagePlugins, source: PluginsSource, acts: PluginActs, nav: NavHostController, connectionId: String, plugin: Plugin) {
    var id: String? = null
    val installed = acts.run(PluginActionTags.INSTALL) { id = source.write { install(plugin) } }
    if (installed && plugin.feature) plugins.noteFeature(plugin.id, true)
    if (installed && plugin.authRequired) id?.let { nav.navigate(PluginSetupRoute(connectionId, plugin.key, it)) }
}

@Composable
private fun PluginsPage(plugins: PagePlugins, nav: NavHostController, connectionId: String) {
    val source = plugins.source ?: return PluginsScreen(PluginsState.Unsupported, {}, {}, { nav.popBackStack() })
    RefreshOnResume(source)
    val state by source.state.collectAsStateWithLifecycle()
    val acts = remember { PluginActs() }
    val scope = rememberCoroutineScope()
    var installing by remember { mutableStateOf<String?>(null) }
    CompositionLocalProvider(LocalAgentPictures provides plugins.pictures) {
        PluginsScreen(
            state,
            onOpen = { nav.openPlugin(connectionId, it) },
            onRetry = source::refresh,
            onBack = { nav.popBackStack() },
            onAction = { plugin, action ->
                val snapshot = (state as? PluginsState.Loaded)?.snapshot
                val install = snapshot?.installOf(plugin)
                when {
                    snapshot == null || install == null -> nav.openPlugin(connectionId, plugin.key)
                    // Like Play's Install: straight from the row, for whoever may; anyone else reads why on its page.
                    action == StoreAction.Install && snapshot.mayInstall(plugin) && plugin.installability == Installability.Installable -> scope.launch {
                        installing = plugin.key
                        try {
                            install(plugins, source, acts, nav, connectionId, plugin)
                        } finally {
                            installing = null
                        }
                    }
                    action == StoreAction.Configure && snapshot.canManage && install.installationId != null ->
                        nav.navigate(PluginSetupRoute(connectionId, plugin.key, install.installationId))
                    else -> nav.openPlugin(connectionId, plugin.key)
                }
            },
            pending = installing,
        )
    }
    RefusalAlert(acts)
}

@Composable
private fun PluginPage(plugins: PagePlugins, nav: NavHostController, connectionId: String, pluginKey: String, submit: String?) {
    val source = plugins.source ?: return PluginScreen(PluginsState.Unsupported, pluginKey, { nav.popBackStack() }, {})
    RefreshOnResume(source)
    if (submit != null) viewModel { PluginSubmitWatch(source.state, submit) }
    val state by source.state.collectAsStateWithLifecycle()
    val acts = remember { PluginActs() }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val dark = HappyTheme.colors.dark
    val manage = (state as? PluginsState.Loaded)?.snapshot?.canManage == true
    var uninstalling by remember { mutableStateOf<Plugin?>(null) }
    CompositionLocalProvider(LocalAgentPictures provides plugins.pictures) {
        PluginScreen(
            state,
            pluginKey,
            onBack = { nav.popBackStack() },
            onRetry = source::refresh,
            acts = acts,
            onInstall = { plugin -> scope.launch { install(plugins, source, acts, nav, connectionId, plugin) } },
            onConfigure = { plugin, id -> nav.navigate(PluginSetupRoute(connectionId, plugin.key, id)) },
            // Open is the installation's setup for someone who may change it, else what it is and where it stands.
            onOpen = { plugin, id ->
                if (manage && !plugin.feature) nav.navigate(PluginSetupRoute(connectionId, plugin.key, id)) else nav.navigate(PluginInstallationRoute(connectionId, id))
            },
            onUninstall = { uninstalling = it },
            onLink = { openCustomTab(context, it, dark) },
            installationRow = { installation ->
                Item(
                    title = installationTitle(installation),
                    subtitle = statusWords(installation),
                    subtitleColor = statusColor(installation),
                    // A feature plugin's has nothing to set up, sign in to or name.
                    onClick = if (manage && !installation.feature) ({ nav.navigate(PluginInstallationRoute(connectionId, installation.id)) }) else null,
                    showChevron = manage && !installation.feature,
                    modifier = Modifier.testTag(PluginsTags.installation(installation.id)),
                )
            },
        )
    }
    uninstalling?.let { plugin ->
        HappyAlert(
            uninstallAlert(plugin) {
                val installation = (state as? PluginsState.Loaded)?.snapshot?.installationsOf(plugin.key)?.firstOrNull()?.id ?: plugin.id
                scope.launch {
                    if (acts.run(PluginActionTags.UNINSTALL) { source.write { remove(installation) } }) plugins.noteFeature(plugin.id, false)
                }
            },
            onDismiss = { uninstalling = null },
        )
    }
    RefusalAlert(acts)
}

@Composable
private fun SetupPage(plugins: PagePlugins, nav: NavHostController, connectionId: String, pluginKey: String, installationId: String) {
    val source = plugins.source ?: return
    RefreshOnResume(source)
    val state by source.state.collectAsStateWithLifecycle()
    val acts = remember { PluginActs() }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val dark = HappyTheme.colors.dark
    var signingIn by rememberSaveable { mutableStateOf(false) }
    val installation = (state as? PluginsState.Loaded)?.snapshot?.installations?.firstOrNull { it.id == installationId }
    // How its tool groups stand, read once the installation is known; null keeps step 3 hidden.
    val groups by produceState<Map<String, GroupState>?>(null, installation != null) {
        if (installation == null) return@produceState
        value = try {
            source.toolGroups(installationId)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            null
        }
    }
    LaunchedEffect(installation?.status) { if (installation?.status == InstallationStatus.Active) signingIn = false }
    CompositionLocalProvider(LocalAgentPictures provides plugins.pictures) {
        PluginSetupScreen(
            state = state,
            pluginKey = pluginKey,
            installationId = installationId,
            groups = groups,
            acts = acts,
            signingIn = signingIn,
            onConnect = { method ->
                scope.launch {
                    var url: String? = null
                    if (acts.run(PluginActionTags.method(method.id)) { url = source.write { connect(installationId, method.id) } }) {
                        url?.let { openCustomTab(context, it, dark) }
                        signingIn = true
                    }
                }
            },
            onSave = { method, values, picked ->
                scope.launch {
                    val saved = acts.run(PluginActionTags.SAVE) {
                        if (method != null) source.write { configure(installationId, method.id, values) }
                        if (picked != null) source.write { setToolGroups(installationId, picked) }
                    }
                    if (saved) nav.popBackStack()
                }
            },
            onLink = { openCustomTab(context, it, dark) },
            onPlay = { asset -> scope.launch { plugins.pictures?.let { playVideo(context, it, asset) } } },
            onClose = { nav.popBackStack() },
            onFinishSetup = { nav.navigate(PluginConfigurationRoute(connectionId, installationId)) },
        )
    }
}

/** A guide's video, read through the connection and handed to whatever plays video on the phone. */
private suspend fun playVideo(context: android.content.Context, pictures: AgentPictures, asset: StoreAsset) {
    try {
        val bytes = pictures.read(asset.image.path, asset.image.thumbhash)
        val file = withContext(Dispatchers.IO) {
            val directory = File(context.cacheDir, MediaFiles.DIRECTORY).apply { mkdirs() }
            File(directory, MediaFiles.safeName("plugin-guide-${asset.name}", asset.mime)).apply { writeBytes(bytes) }
        }
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.conversation.media", file)
        context.startActivity(
            Intent(Intent.ACTION_VIEW).setDataAndType(uri, asset.mime.ifBlank { "video/mp4" })
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK),
        )
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        // Nothing on the phone plays it, or it couldn't be read: the poster stays.
    }
}

@Composable
private fun InstallationPage(plugins: PagePlugins, nav: NavHostController, connectionId: String, installationId: String) {
    val source = plugins.source ?: return
    RefreshOnResume(source)
    val state by source.state.collectAsStateWithLifecycle()
    val acts = remember { PluginActs() }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val dark = HappyTheme.colors.dark
    var signingIn by rememberSaveable { mutableStateOf(false) }
    // The accounts it signed in to, read again as the installation changes.
    val installation = (state as? PluginsState.Loaded)?.snapshot?.installations?.firstOrNull { it.id == installationId }
    val connections by produceState(emptyList<PluginConnection>(), installation) {
        value = try {
            if (installation?.status == InstallationStatus.Active) source.connections(installationId) else emptyList()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            value
        }
    }
    LaunchedEffect(installation?.status) { if (installation?.status == InstallationStatus.Active) signingIn = false }
    CompositionLocalProvider(LocalAgentPictures provides plugins.pictures) {
        PluginInstallationScreen(
            state = state,
            installationId = installationId,
            connections = connections,
            acts = acts,
            signingIn = signingIn,
            onConnect = { _, method ->
                scope.launch {
                    var url: String? = null
                    if (acts.run(PluginActionTags.method(method.id)) { url = source.write { connect(installationId, method.id) } }) {
                        url?.let { openCustomTab(context, it, dark) }
                        signingIn = true
                    }
                }
            },
            onConfigure = { _, method, values ->
                scope.launch { acts.run(PluginActionTags.method(method.id)) { source.write { configure(installationId, method.id, values) } } }
            },
            onDisconnect = { _, connection ->
                scope.launch { acts.run(PluginActionTags.DISCONNECT) { source.write { disconnect(installationId, connection?.id) } } }
            },
            onRemove = { _ ->
                scope.launch { if (acts.run(PluginActionTags.REMOVE) { source.write { remove(installationId) } }) nav.popBackStack() }
            },
            onBack = { nav.popBackStack() },
            onFinishSetup = { nav.navigate(PluginConfigurationRoute(connectionId, installationId)) },
        )
    }
}

/** Finish setup; it closes once the installation leaves its configuration step (answered, cancelled or removed). */
@Composable
private fun ConfigurationPage(plugins: PagePlugins, nav: NavHostController, installationId: String) {
    val source = plugins.source ?: return
    RefreshOnResume(source)
    val state by source.state.collectAsStateWithLifecycle()
    val acts = remember { PluginActs() }
    val scope = rememberCoroutineScope()
    val loaded = state as? PluginsState.Loaded
    val waiting = loaded?.snapshot?.installations?.firstOrNull { it.id == installationId }?.status?.configuring
    LaunchedEffect(loaded != null, waiting) { if (loaded != null && waiting != true) nav.popBackStack() }
    PluginConfigurationScreen(
        state = state,
        installationId = installationId,
        acts = acts,
        onSubmit = { key -> scope.launch { submitConfiguration(source, acts, installationId, key) } },
        onCancel = { scope.launch { cancelConfiguration(source, acts, installationId) } },
        onBack = { nav.popBackStack() },
    )
}

/** One press on an installation's configuration screen; its outcome comes as `plugins.changed`. */
private suspend fun submitConfiguration(source: PluginsSource, acts: PluginActs, installationId: String, elementKey: String) {
    acts.run(PluginActionTags.CONFIGURATION) { source.submitConfiguration(installationId, elementKey) }
}

private suspend fun cancelConfiguration(source: PluginsSource, acts: PluginActs, installationId: String) {
    acts.run(PluginActionTags.CANCEL_CONFIGURATION) { source.write { cancelConfiguration(installationId) } }
}
