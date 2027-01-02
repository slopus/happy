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
import androidx.compose.ui.platform.LocalContext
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
import com.slopus.happy.R
import com.slopus.happy.analytics.Analytics
import com.slopus.happy.analytics.ConfigAction
import com.slopus.happy.analytics.Control
import com.slopus.happy.analytics.OverlayShown
import com.slopus.happy.analytics.Screen
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentPictures
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.Permission
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.plugins.ClusterPlugins
import com.slopus.happy.plugins.CurrentSetup
import com.slopus.happy.plugins.EndpointsSource
import com.slopus.happy.plugins.EndpointsState
import com.slopus.happy.plugins.InstallationStatus
import com.slopus.happy.plugins.PluginAuthMethod
import com.slopus.happy.plugins.PluginConnection
import com.slopus.happy.plugins.PluginInstallation
import com.slopus.happy.plugins.PluginsSource
import com.slopus.happy.plugins.PluginsState
import com.slopus.happy.ui.browser.openCustomTab
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.connection.LocalAgentPictures
import com.slopus.happy.ui.page
import com.slopus.happy.ui.policies.PluginPoliciesRoute
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.genui.GenUiPluginSubmissions
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.os.Build
import android.widget.Toast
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
 * this page is on the stack, an active installation it reads submits the
 * element. [installationId] opens that installation's setup over it once.
 */
@Serializable data class PluginRoute(val connectionId: String, val pluginKey: String, val submit: String? = null, val installationId: String? = null)

/** One installation of a plugin: its setup, sign-ins and removal. */
@Serializable data class PluginInstallationRoute(val connectionId: String, val installationId: String)

/** Setting an installation up: how it signs in, connecting, and which tool groups agents may use. */
@Serializable data class PluginSetupRoute(val connectionId: String, val pluginKey: String, val installationId: String)

/**
 * Opens plugin [pluginId] of [connectionId] over whatever screen is up: a
 * Gen UI `plugin` action (with its [submit] token and the installation it
 * names, if any), a settings link. On a Happy Cloud server the ID is the catalog key.
 */
fun NavHostController.openPlugin(connectionId: String, pluginId: String, submit: String? = null, installationId: String? = null) {
    navigate(PluginRoute(connectionId, pluginId, submit, installationId))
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
        PluginPage(plugins(route.connectionId), nav, route.connectionId, route.pluginKey, route.submit, route.installationId)
    }
    page<PluginInstallationRoute> { entry ->
        val route = entry.toRoute<PluginInstallationRoute>()
        InstallationPage(plugins(route.connectionId), nav, route.connectionId, route.installationId)
    }
    page<PluginSetupRoute> { entry ->
        val route = entry.toRoute<PluginSetupRoute>()
        SetupPage(plugins(route.connectionId), nav, route.pluginKey, route.installationId)
    }
}

/**
 * A page's plugins and the pictures they wear; [source] null where the
 * connection is gone. [noteFeature] tells the connection a feature plugin
 * was installed or uninstalled here, so its feature shows or hides at once.
 */
class PagePlugins(
    val source: PluginsSource?,
    val pictures: AgentPictures?,
    /** The team's people, for the names and faces of those with an installation of their own. */
    val people: StateFlow<Map<String, TeamUser>> = MutableStateFlow(emptyMap()),
    /** Whether the server has policies on them: a Happy Cloud one. */
    val policies: Boolean = false,
    val noteFeature: (id: String, available: Boolean) -> Unit = { _, _ -> },
)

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
    return PagePlugins(
        holder.source, session?.pictures, session?.people ?: remember { MutableStateFlow(emptyMap()) },
        policies = session?.client?.cloud == true,
    ) { id, available -> session?.features?.note(id, available) }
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

private fun NavHostController.openPolicies(connectionId: String, installationId: String, title: String) {
    Analytics.open(Screen.SettingsPolicies)
    navigate(PluginPoliciesRoute(connectionId, installationId, title))
}

/** Back from a sign-in in the browser, the server has finished it. */
@Composable
private fun RefreshOnResume(source: PluginsSource) {
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { source.refresh() }
}

/**
 * Installs [plugin] and, where it does nothing until it signs in, opens its
 * setup; a feature plugin tells the connection at once. [own]: whose it is
 * ([com.slopus.happy.plugins.PluginsBackend.install]).
 */
private suspend fun install(plugins: PagePlugins, source: PluginsSource, acts: PluginActs, nav: NavHostController, connectionId: String, plugin: Plugin, own: Boolean?) {
    var id: String? = null
    val installed = acts.run(PluginActionTags.INSTALL, ConfigAction.PluginInstall) { id = source.write { install(plugin, own) } }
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
    var asking by remember { mutableStateOf<Plugin?>(null) }
    val add: (Plugin, Boolean?) -> Unit = { plugin, own ->
        scope.launch {
            installing = plugin.key
            try {
                install(plugins, source, acts, nav, connectionId, plugin, own)
            } finally {
                installing = null
            }
        }
    }
    CompositionLocalProvider(LocalAgentPictures provides plugins.pictures) {
        PluginsScreen(
            state,
            onOpen = { Analytics.open(Screen.Plugin); nav.openPlugin(connectionId, it) },
            onRetry = { Analytics.control(Control.Retry); source.refresh() },
            onBack = { nav.popBackStack() },
            onAction = { plugin, action ->
                when (action) {
                    StoreAction.Install -> Analytics.control(Control.PluginInstall)
                    StoreAction.Configure -> Analytics.control(Control.PluginConfigure)
                    else -> Analytics.open(Screen.Plugin)
                }
                val snapshot = (state as? PluginsState.Loaded)?.snapshot
                val install = snapshot?.installOf(plugin)
                when {
                    snapshot == null || install == null -> nav.openPlugin(connectionId, plugin.key)
                    // Like Play's Install: straight from the row, for whoever may; anyone else reads why on its page.
                    action == StoreAction.Install && snapshot.mayInstall(plugin) && plugin.installability == Installability.Installable ->
                        if (snapshot.asksWhose(plugin)) asking = plugin else add(plugin, snapshot.installsOwn(plugin))
                    // Of several, its page says which one waits.
                    action == StoreAction.Configure && install.installationId != null && snapshot.mayChange(install.installationId) && snapshot.installationsOf(plugin.key).size < 2 ->
                        nav.navigate(PluginSetupRoute(connectionId, plugin.key, install.installationId))
                    else -> nav.openPlugin(connectionId, plugin.key)
                }
            },
            pending = installing,
        )
    }
    asking?.let { plugin -> HappyAlert(whoseAlert(plugin) { add(plugin, it) }, onDismiss = { asking = null }) }
    RefusalAlert(acts)
}

@Composable
private fun PluginPage(plugins: PagePlugins, nav: NavHostController, connectionId: String, pluginKey: String, submit: String?, installationId: String?) {
    val source = plugins.source ?: return PluginScreen(PluginsState.Unsupported, pluginKey, { nav.popBackStack() }, {})
    RefreshOnResume(source)
    if (submit != null) viewModel { PluginSubmitWatch(source.state, submit) }
    val state by source.state.collectAsStateWithLifecycle()
    val acts = remember { PluginActs() }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val dark = HappyTheme.colors.dark
    val snapshot = (state as? PluginsState.Loaded)?.snapshot
    val people by plugins.people.collectAsStateWithLifecycle()
    var uninstalling by remember { mutableStateOf<Plugin?>(null) }
    var asking by remember { mutableStateOf<Plugin?>(null) }
    val add: (Plugin, Boolean?) -> Unit = { plugin, own -> scope.launch { install(plugins, source, acts, nav, connectionId, plugin, own) } }
    if (installationId != null) {
        // Opened for one installation: its setup, once, for someone who may change it.
        var opened by rememberSaveable { mutableStateOf(false) }
        LaunchedEffect(snapshot != null) {
            val named = snapshot?.installationsOf(pluginKey)?.firstOrNull { it.id == installationId }
            if (snapshot == null || opened) return@LaunchedEffect
            opened = true
            if (named != null && named.available && snapshot.mayChange(named)) nav.navigate(PluginSetupRoute(connectionId, pluginKey, installationId))
        }
    }
    CompositionLocalProvider(LocalAgentPictures provides plugins.pictures) {
        PluginScreen(
            state,
            pluginKey,
            onBack = { nav.popBackStack() },
            onRetry = { Analytics.control(Control.Retry); source.refresh() },
            acts = acts,
            onInstall = { plugin ->
                Analytics.control(Control.PluginInstall)
                if (snapshot?.asksWhose(plugin) == true) asking = plugin else add(plugin, snapshot?.installsOwn(plugin))
            },
            onConfigure = { plugin, id -> Analytics.control(Control.PluginConfigure); nav.navigate(PluginSetupRoute(connectionId, plugin.key, id)) },
            // Open is the installation's setup for someone who may change it, else what it is and where it stands.
            onOpen = { plugin, id ->
                Analytics.control(Control.Open)
                if (!plugin.feature && snapshot?.mayChange(id) == true) nav.navigate(PluginSetupRoute(connectionId, plugin.key, id)) else nav.navigate(PluginInstallationRoute(connectionId, id))
            },
            onUninstall = { Analytics.control(Control.PluginUninstall); uninstalling = it },
            onLink = { openCustomTab(context, it, dark) },
            people = people,
            onInstallation = { Analytics.open(Screen.PluginInstallation); nav.navigate(PluginInstallationRoute(connectionId, it.id)) },
            onPolicies = if (plugins.policies) ({ nav.openPolicies(connectionId, it.id, installationTitle(it)) }) else null,
            onCustomPolicies = if (plugins.policies) ({ nav.openPolicies(connectionId, it.installationId, it.name) }) else null,
        )
    }
    asking?.let { plugin -> HappyAlert(whoseAlert(plugin) { add(plugin, it) }, onDismiss = { asking = null }) }
    uninstalling?.let { plugin ->
        OverlayShown(Screen.PluginRemoveConfirm)
        HappyAlert(
            uninstallAlert(plugin) {
                Analytics.control(Control.Confirm)
                val installation = (state as? PluginsState.Loaded)?.snapshot?.installationsOf(plugin.key)?.firstOrNull()?.id ?: plugin.id
                scope.launch {
                    if (acts.run(PluginActionTags.UNINSTALL, ConfigAction.PluginUninstall) { source.write { remove(installation) } }) plugins.noteFeature(plugin.id, false)
                }
            },
            onDismiss = { uninstalling = null },
        )
    }
    RefusalAlert(acts)
}

/** What [installation]'s form starts from, kept current while the page is up: what it is set up with, and the endpoints [plugin] picks from if it does. */
@Composable
private fun rememberSetupFields(source: PluginsSource, plugin: Plugin?, installation: PluginInstallation?, acts: PluginActs): SetupFields {
    if (plugin == null || installation == null) return SetupFields.None
    val endpoints = if (plugin.picksEndpoint) rememberEndpoints(source, installation.own) else null
    val state = endpoints?.state?.collectAsStateWithLifecycle()?.value ?: EndpointsState.Unsupported
    val method = installation.authMethod?.takeIf { id -> plugin.authMethods.any { it.id == id && it is PluginAuthMethod.Fields } }
    val idle = acts.pending == null
    // With the method it is of, and read again after every write.
    val read by produceState<Pair<String, CurrentSetup>?>(null, source, installation, method, idle) {
        if (method == null || !idle) return@produceState
        value = method to currentSetup(source, installation.id)
    }
    val current = if (method == null) CurrentSetup() else read?.takeIf { it.first == method }?.second
    return remember(endpoints, state, current, method) { SetupFields(state, current, method) { endpoints?.refresh() } }
}

@Composable
private fun rememberEndpoints(source: PluginsSource, own: Boolean): EndpointsSource {
    val scope = rememberCoroutineScope()
    val endpoints = remember(source, own) { source.endpoints(own, scope) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { endpoints.refresh() }
    return endpoints
}

/** Reads until the server answers: a form sent without knowing what is current could clear it. A server that refuses has nothing to tell. */
private suspend fun currentSetup(source: PluginsSource, installationId: String): CurrentSetup {
    var wait = 1_000L
    while (true) {
        try {
            return source.currentSetup(installationId)
        } catch (e: CancellationException) {
            throw e
        } catch (e: AgentApiException) {
            if (e.status in 400..499 && e.status != 408 && e.status != 429) return CurrentSetup()
        } catch (_: Exception) {
            // Unreachable for now.
        }
        delay(wait)
        wait = (wait * 2).coerceAtMost(15_000)
    }
}

@Composable
private fun SetupPage(plugins: PagePlugins, nav: NavHostController, pluginKey: String, installationId: String) {
    val source = plugins.source ?: return
    RefreshOnResume(source)
    val state by source.state.collectAsStateWithLifecycle()
    val acts = remember { PluginActs() }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val dark = HappyTheme.colors.dark
    var signingIn by rememberSaveable { mutableStateOf(false) }
    var next by remember { mutableStateOf<PluginSignInNext?>(null) }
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
                Analytics.control(Control.PluginConfigure)
                scope.launch {
                    var url: String? = null
                    if (acts.run(PluginActionTags.method(method.id), ConfigAction.PluginConfigure) { url = source.write { connect(installationId, method.id) } }) {
                        url?.let { openCustomTab(context, it, dark) }
                        signingIn = true
                    }
                }
            },
            onSave = { method, values, picked ->
                Analytics.control(Control.Save)
                scope.launch {
                    var signIn: String? = null
                    val saved = acts.run(PluginActionTags.SAVE, ConfigAction.PluginConfigure) {
                        if (method != null) signIn = source.write { configure(installationId, method.id, values) }
                        if (picked != null) source.write { setToolGroups(installationId, picked) }
                    }
                    // Saved, and what it names signs people in: go on to that here.
                    signIn?.let { next = PluginSignInNext(it) }
                    if (saved && signIn == null) nav.popBackStack()
                }
            },
            onLink = { openCustomTab(context, it, dark) },
            onPlay = { asset -> scope.launch { plugins.pictures?.let { playVideo(context, it, asset) } } },
            onClose = { Analytics.control(Control.Close); nav.popBackStack() },
            next = next,
            onCopyLink = { method -> scope.launch { copySignInLink(context, source, acts, installationId, method) } },
            setup = rememberSetupFields(source, (state as? PluginsState.Loaded)?.snapshot?.plugin(pluginKey), installation, acts),
        )
    }
}

/** Starts a sign-in and copies its address, to finish in a browser of the person's choosing. */
private suspend fun copySignInLink(context: android.content.Context, source: PluginsSource, acts: PluginActs, installationId: String, method: PluginAuthMethod.OAuth) {
    acts.run(PluginActionTags.copyLink(method.id), ConfigAction.PluginConfigure) {
        val url = source.write { connect(installationId, method.id) }
        context.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText(context.getString(R.string.plugins_copy_sign_in_link), url))
        // Android 13 and later say what was copied themselves.
        if (Build.VERSION.SDK_INT < 33) Toast.makeText(context, R.string.share_sheet_link_copied, Toast.LENGTH_SHORT).show()
    }
}

/** A guide's video, read through the connection and handed to whatever plays video on the phone. */
private suspend fun playVideo(context: android.content.Context, pictures: AgentPictures, asset: StoreAsset) {
    try {
        val bytes = pictures.file(asset.image.path, asset.image.thumbhash)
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
    var next by remember { mutableStateOf<PluginSignInNext?>(null) }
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
                Analytics.control(Control.PluginConfigure)
                scope.launch {
                    var url: String? = null
                    if (acts.run(PluginActionTags.method(method.id), ConfigAction.PluginConfigure) { url = source.write { connect(installationId, method.id) } }) {
                        url?.let { openCustomTab(context, it, dark) }
                        signingIn = true
                    }
                }
            },
            onConfigure = { _, method, values ->
                Analytics.control(Control.PluginConfigure)
                scope.launch {
                    acts.run(PluginActionTags.method(method.id), ConfigAction.PluginConfigure) {
                        source.write { configure(installationId, method.id, values) }?.let { next = PluginSignInNext(it) }
                    }
                }
            },
            onDisconnect = { _, connection ->
                Analytics.control(Control.PluginDisable)
                scope.launch { acts.run(PluginActionTags.DISCONNECT, ConfigAction.PluginDisable) { source.write { disconnect(installationId, connection?.id) } } }
            },
            onRemove = { _ ->
                Analytics.control(Control.PluginUninstall)
                scope.launch { if (acts.run(PluginActionTags.REMOVE, ConfigAction.PluginUninstall) { source.write { remove(installationId) } }) nav.popBackStack() }
            },
            onBack = { nav.popBackStack() },
            next = next,
            onCopyLink = { _, method -> scope.launch { copySignInLink(context, source, acts, installationId, method) } },
            onPolicies = if (plugins.policies) ({ nav.openPolicies(connectionId, it.id, installationTitle(it)) }) else null,
            setup = rememberSetupFields(source, installation?.let { (state as? PluginsState.Loaded)?.snapshot?.plugin(it.pluginKey) }, installation, acts),
        )
    }
}
