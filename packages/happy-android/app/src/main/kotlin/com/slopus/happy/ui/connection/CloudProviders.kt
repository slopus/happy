package com.slopus.happy.ui.connection

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Row
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.foundation.background
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.analytics.Analytics
import com.slopus.happy.analytics.ConfigAction
import com.slopus.happy.analytics.Control
import com.slopus.happy.analytics.ProviderKind
import com.slopus.happy.analytics.Screen
import com.slopus.happy.analytics.configuring
import com.slopus.happy.analytics.providerKind
import com.slopus.happy.R
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.CloudAccountUsage
import com.slopus.happy.agent.CloudCapabilities
import com.slopus.happy.agent.CloudConnection
import com.slopus.happy.agent.CloudCredential
import com.slopus.happy.agent.CloudDestination
import com.slopus.happy.agent.CloudProviderException
import com.slopus.happy.agent.CloudProviders
import com.slopus.happy.agent.CloudProvidersSource
import com.slopus.happy.agent.AndroidLoopbackCallbacks
import com.slopus.happy.agent.CloudSignInHandle
import com.slopus.happy.agent.CloudSignInRun
import com.slopus.happy.agent.CustomProvider
import com.slopus.happy.agent.EndpointModel
import com.slopus.happy.agent.EndpointModelList
import com.slopus.happy.agent.Permission
import com.slopus.happy.agent.ServerPermissions
import com.slopus.happy.text.pluralResource
import com.slopus.happy.ui.components.ProviderIcon
import com.slopus.happy.model.ProviderIconKind
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.components.HappyTextField
import com.slopus.happy.ui.components.Item
import com.slopus.happy.ui.components.ItemGroup
import com.slopus.happy.ui.components.ItemList
import com.slopus.happy.ui.components.RoundButton
import com.slopus.happy.ui.components.Screen
import com.slopus.happy.ui.components.Segment
import com.slopus.happy.ui.components.SegmentedTabs
import com.slopus.happy.ui.components.StackHeader
import com.slopus.happy.ui.home.formatLocaleDateTime
import com.slopus.happy.ui.settings.SettingsPageSpec
import com.slopus.happy.ui.settings.SettingsTile
import com.slopus.happy.ui.settings.SettingsTiles
import com.slopus.happy.ui.page
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable

/** Happy Cloud's AI providers for connection [connectionId]; [choose] opens the add chooser over them, its pick kept in [to] when it says. */
/** [chatGpt] opens Add's sheet on ChatGPT, whose sign-in is there. */
@Serializable data class CloudProvidersRoute(val connectionId: String, val choose: Boolean = false, val to: String? = null, val chatGpt: Boolean = false)

/** Claude's setup token, kept in [to] when it says. */
@Serializable data class CloudClaudeRoute(val connectionId: String, val to: String? = null)

/** An API key of one of [API_KEY_VENDORS]; [vendor] picks the vendor first. */
@Serializable data class CloudApiKeyRoute(val connectionId: String, val vendor: String? = null, val to: String? = null)

/** The team's own endpoint, with its models and key. */
@Serializable data class CloudCustomRoute(val connectionId: String)

/** What a providers link opens over the list (w8548's shared targets). */
sealed interface CloudProviderFlow {
    data object Choose : CloudProviderFlow
    data object ChatGpt : CloudProviderFlow
    data object Claude : CloudProviderFlow
    data class ApiKey(val vendor: String? = null) : CloudProviderFlow
    data object Custom : CloudProviderFlow
}

object CloudProvidersTags {
    const val ROW = "cloudProviders.row"
    const val ADD = "cloudProviders.add"
    const val LIST = "cloudProviders.list"
    const val CODE = "cloudProviders.code"
    const val COPY = "cloudProviders.copy"
    const val OPEN = "cloudProviders.open"
    const val FIELD = "cloudProviders.field"
    const val SUBMIT = "cloudProviders.submit"
    const val GET_KEY = "cloudProviders.getKey"
    const val SAVE_TO = "cloudProviders.saveTo"
    const val DONE = "cloudProviders.done"
    const val FAILED = "cloudProviders.failed"
    const val CUSTOM = "cloudProviders.custom"
    const val FAMILY_BACK = "cloudProviders.family.back"
    const val TEAM = "cloudProviders.group.team"
    const val PERSONAL = "cloudProviders.group.personal"
    fun section(connectionId: String, vendor: String) = "cloudProviders.section.$connectionId.$vendor"
    fun account(id: String) = "cloudProviders.account.$id"
    /** A key's Remove, and why it couldn't be: with its connection, since every team container's first key has the same ID. */
    fun removeKey(connectionId: String, id: String) = "cloudProviders.removeKey.$connectionId.$id"
    fun removeKeyFailed(connectionId: String, id: String) = "cloudProviders.removeKey.$connectionId.$id.failed"
    fun connection(id: String) = "cloudProviders.connection.$id"
    internal fun family(kind: ProviderFamily.Kind) = if (kind == ProviderFamily.Kind.Custom) CUSTOM else "cloudProviders.family.${kind.name}"
    fun way(flow: CloudProviderFlow) = "cloudProviders.way." + if (flow is CloudProviderFlow.ApiKey) "key.${flow.vendor}" else flow.toString()
    fun customField(field: com.slopus.happy.agent.CustomProvider.Problem) = "cloudProviders.custom.${field.name}"
    fun customError(field: com.slopus.happy.agent.CustomProvider.Problem) = "cloudProviders.custom.${field.name}.error"
    const val LOAD_MODELS = "cloudProviders.custom.loadModels"
    const val MODELS_REFUSED = "cloudProviders.custom.modelsRefused"
    fun model(id: String) = "cloudProviders.custom.model:$id"
    /** A plugin provider in Add's sheet, one on Settings › Inference, and a model on its checklist. */
    fun plugin(id: String) = "cloudProviders.plugin.$id"
    fun pluginProvider(id: String) = "cloudProviders.pluginProvider.$id"
    fun pluginModel(id: String) = "cloudProviders.plugin.model:$id"
    const val PLUGIN_SAVE = "cloudProviders.plugin.save"
    const val PLUGIN_REMOVE = "cloudProviders.plugin.remove"
}

fun NavGraphBuilder.cloudProviderRoutes(graph: AppGraph, nav: NavHostController) {
    page<CloudProvidersRoute> { entry ->
        com.slopus.happy.ui.shares.SettingsPageShare("providers") {
            val route = entry.toRoute<CloudProvidersRoute>()
            CloudProvidersPage(graph, nav, route.connectionId, route.choose || route.chatGpt, route.to, route.chatGpt)
        }
    }
    page<CloudClaudeRoute> { entry ->
        val route = entry.toRoute<CloudClaudeRoute>()
        CloudClaudePage(graph, nav, route.connectionId, CloudDestination.of(route.to))
    }
    page<CloudApiKeyRoute> { entry ->
        val route = entry.toRoute<CloudApiKeyRoute>()
        CloudApiKeyPage(graph, nav, route.connectionId, route.vendor, CloudDestination.of(route.to))
    }
    page<CloudCustomRoute> { entry ->
        CloudCustomPage(graph, nav, entry.toRoute<CloudCustomRoute>().connectionId)
    }
}

/** Opens the providers of [connectionId], with [add]'s flow over them, into [destination] where it says. */
fun NavHostController.openCloudProviders(connectionId: String, add: CloudProviderFlow? = null, destination: CloudDestination? = null) {
    val to = destination?.id
    val sheet = add == CloudProviderFlow.Choose || add == CloudProviderFlow.ChatGpt
    navigate(CloudProvidersRoute(connectionId, choose = add == CloudProviderFlow.Choose, to = to.takeIf { sheet }, chatGpt = add == CloudProviderFlow.ChatGpt))
    when (add) {
        CloudProviderFlow.ChatGpt -> Unit
        CloudProviderFlow.Claude -> navigate(CloudClaudeRoute(connectionId, to))
        is CloudProviderFlow.ApiKey -> navigate(CloudApiKeyRoute(connectionId, add.vendor, to))
        CloudProviderFlow.Custom -> navigate(CloudCustomRoute(connectionId))
        CloudProviderFlow.Choose, null -> Unit
    }
}

/**
 * Where the person may keep what they add: My account with providers.own, Team with providers.manage; My account first.
 * Permissions not read yet, or unreadable, allow both: the server refuses what it doesn't allow (Kirill, 2026-12-15).
 */
internal fun destinations(session: AgentSession): List<CloudDestination> = destinations(session.permissions.value)

private fun destinations(permissions: ServerPermissions): List<CloudDestination> =
    if (permissions == ServerPermissions.Unknown) {
        listOf(CloudDestination.Private, CloudDestination.Team)
    } else {
        listOfNotNull(
            CloudDestination.Private.takeIf { permissions.allows(Permission.PROVIDERS_OWN) },
            CloudDestination.Team.takeIf { permissions.allows(Permission.PROVIDERS_MANAGE) },
        )
    }

/** [destinations] as the permissions are read, and again as they change. */
@Composable
internal fun rememberDestinations(session: AgentSession): List<CloudDestination> {
    val permissions by session.permissions.collectAsStateWithLifecycle()
    return remember(permissions) { destinations(permissions) }
}

/** What a sign-in and a credential are kept in: the link's choice where it is allowed, else the first allowed. */
internal fun destinationFor(allowed: List<CloudDestination>, asked: CloudDestination?): CloudDestination =
    asked?.takeIf { it in allowed } ?: allowed.firstOrNull() ?: CloudDestination.Private

@Composable
private fun CloudProvidersPage(graph: AppGraph, nav: NavHostController, connectionId: String, choose: Boolean, to: String?, chatGpt: Boolean = false) {
    val session = remember(connectionId) { graph.agentSessions.session(connectionId) } ?: return
    val scope = rememberCoroutineScope()
    val source = remember(session, scope) {
        CloudProvidersSource({ CloudProviders.read(session.client) }, session.events, scope)
    }
    val state by source.connections.collectAsStateWithLifecycle()
    val capabilities by source.capabilities.collectAsStateWithLifecycle()
    val allowed = rememberDestinations(session)
    // The plugins' providers its managers may offer: those not added yet in Add's sheet, the rest on the list.
    val plugins = (state as? CloudProvidersSource.State.Loaded)?.pluginProviders.orEmpty().filter { it.canManage }
    val canAdd = allowed.isNotEmpty() || plugins.any { !it.added }
    var choosing by rememberSaveable { mutableStateOf(choose) }
    var managing by rememberSaveable { mutableStateOf<String?>(null) }
    suspend fun offer(id: String, modelIds: List<String>) {
        Analytics.control(Control.Save)
        configuring(ConfigAction.ProviderModelsChange, ProviderKind.Other) { CloudProviders.setPluginModels(session.client, id, modelIds) }
        source.retry()
    }
    // What each connection's accounts have left: read as the list is, then every minute while it shows (desktop's usage store).
    var usage by remember { mutableStateOf<Map<String, CloudAccountUsage>>(emptyMap()) }
    var now by remember { mutableStateOf(System.currentTimeMillis()) }
    val connections = (state as? CloudProvidersSource.State.Loaded)?.connections
    LaunchedEffect(connections) {
        connections ?: return@LaunchedEffect
        while (true) {
            usage = usage + CloudAccountUsage.readAll(session.client, connections)
            now = System.currentTimeMillis()
            delay(USAGE_REFRESH_MILLIS)
        }
    }
    CloudProvidersScreen(
        state, canAdd = canAdd,
        onAdd = { Analytics.control(Control.ProviderAdd); choosing = true },
        onRetry = { Analytics.control(Control.Retry); source.retry() },
        onBack = { nav.popBackStack() }, usage = usage, allowed = allowed, now = now,
        onPluginProvider = { Analytics.control(Control.ProviderModels, providerKind = ProviderKind.Other); managing = it.id },
        onRemoveKey = { connection, key ->
            Analytics.control(Control.ProviderDisconnect, providerKind = providerKind(key.vendor))
            configuring(ConfigAction.ProviderDisconnect, providerKind(key.vendor)) {
                source.remove(connection.id, key.id) { CloudProviders.removeCredential(session.client, connection.id, key.id) }
            }
        },
    )
    plugins.firstOrNull { it.id == managing && it.added }?.let { provider ->
        PluginModelsSheet(provider, onSave = { offer(provider.id, it) }, onDismiss = { managing = null })
    }
    if (choosing) {
        // A page opened to choose arrived as the chooser already.
        if (!choose) com.slopus.happy.analytics.OverlayShown(Screen.ProviderAdd)
        val context = LocalContext.current
        CloudAddChooser(
            // One who may add only a plugin's provider is offered nothing else.
            capabilities = (capabilities ?: CloudCapabilities.Permissive).takeIf { allowed.isNotEmpty() },
            custom = CloudDestination.Team in allowed,
            opened = ProviderFamily.Kind.ChatGpt.takeIf { chatGpt },
            plugins = plugins.filter { !it.added },
            savePlugin = { id, modelIds -> offer(id, modelIds) },
            chatGpt = {
                ChatGptSignIn(allowed, CloudDestination.of(to), onDone = { choosing = false }) { destination, runScope ->
                    CloudSignInRun(session.client, runScope, destination, callbacks = AndroidLoopbackCallbacks(context))
                }
            },
            onPick = { flow ->
                choosing = false
                when (flow) {
                    CloudProviderFlow.Claude -> Analytics.control(Control.ProviderConnect, providerKind = providerKind(CloudProviders.CLAUDE_CODE))
                    is CloudProviderFlow.ApiKey -> Analytics.control(Control.ProviderConnect, providerKind = providerKind(flow.vendor))
                    CloudProviderFlow.Custom -> Analytics.control(Control.ProviderConnect, providerKind = ProviderKind.Other)
                    CloudProviderFlow.ChatGpt, CloudProviderFlow.Choose -> Unit
                }
                when (flow) {
                    CloudProviderFlow.ChatGpt -> Unit
                    CloudProviderFlow.Claude -> nav.navigate(CloudClaudeRoute(connectionId, to))
                    is CloudProviderFlow.ApiKey -> nav.navigate(CloudApiKeyRoute(connectionId, flow.vendor, to))
                    CloudProviderFlow.Custom -> nav.navigate(CloudCustomRoute(connectionId))
                    CloudProviderFlow.Choose -> Unit
                }
            },
            onDismiss = { choosing = false },
        )
    }
}

private const val USAGE_REFRESH_MILLIS = 60_000L

/**
 * Settings › Inference on Happy Cloud, as desktop's cloud accounts read
 * (HappyAgentCloudAccounts): two groups, Team (every agent on the team uses
 * these) and Personal (only the reader's), each with one table per vendor:
 * the vendor's mark and name with what its pool's tightest window has left,
 * then every account, "Steve · Max · Sign-in", and what is left of each of
 * its windows and when it resets, or that it is signed out or paused.
 * Nothing here moves, orders or edits an account; a Gemini key alone can be
 * removed ([removable]), asked first. Add below, where the person may add
 * any. Happy (free) is no group of its own.
 */
@Composable
internal fun CloudProvidersScreen(
    state: CloudProvidersSource.State,
    canAdd: Boolean,
    onAdd: () -> Unit,
    onRetry: () -> Unit,
    onBack: () -> Unit,
    /** Each connection's accounts as their vendors last reported them, by connection ID. */
    usage: Map<String, CloudAccountUsage> = emptyMap(),
    /** Where the person may keep accounts: a group they may add to shows while it is empty. */
    allowed: List<CloudDestination> = CloudDestination.entries,
    now: Long = System.currentTimeMillis(),
    /** An added plugin provider tapped: its models to manage. */
    onPluginProvider: (com.slopus.happy.agent.PluginProvider) -> Unit = {},
    /** Removes a key for good, done when it returns; what it throws is said under the key, which stays. Without it no key has Remove. */
    onRemoveKey: (suspend (CloudConnection, CloudCredential) -> Unit)? = null,
) {
    val removal = onRemoveKey?.let { rememberKeyRemoval(allowed, it) }
    Screen(header = { StackHeader(stringResource(R.string.cloud_providers_title), onBack) }) {
        ItemList(modifier = Modifier.testTag(CloudProvidersTags.LIST)) {
            when (state) {
                CloudProvidersSource.State.Loading -> ItemGroup { Item(title = stringResource(R.string.cloud_providers_title), loading = true, showChevron = false) }
                CloudProvidersSource.State.Failed -> ItemGroup {
                    Item(
                        title = stringResource(R.string.cloud_providers_unavailable),
                        subtitle = stringResource(R.string.cloud_providers_try_again),
                        onClick = onRetry,
                        showChevron = false,
                    )
                }
                is CloudProvidersSource.State.Loaded -> {
                    val (personal, team) = state.connections.filter { !it.included }.partition { it.private }
                    if (team.isNotEmpty() || CloudDestination.Team in allowed) {
                        AccountGroup(
                            CloudProvidersTags.TEAM, stringResource(R.string.cloud_accounts_team), stringResource(R.string.cloud_accounts_team_meta),
                            stringResource(R.string.cloud_accounts_team_empty), team, usage, now, removal,
                        )
                    }
                    if (personal.isNotEmpty() || CloudDestination.Private in allowed) {
                        AccountGroup(
                            CloudProvidersTags.PERSONAL, stringResource(R.string.cloud_accounts_personal), stringResource(R.string.cloud_accounts_personal_meta),
                            stringResource(R.string.cloud_accounts_personal_empty), personal, usage, now, removal,
                        )
                    }
                    PluginProviderGroup(state.pluginProviders.filter { it.canManage && it.added }, onPluginProvider)
                }
            }
            if (canAdd) {
                ItemGroup {
                    Item(
                        title = stringResource(R.string.cloud_providers_add),
                        titleColor = HappyTheme.colors.textLink,
                        showChevron = false,
                        onClick = onAdd,
                        modifier = Modifier.testTag(CloudProvidersTags.ADD),
                    )
                }
            }
        }
    }
}

/**
 * Whether [credential] of [connection] has Remove: a Gemini key, by the
 * credential's own vendor, where the person may change that connection
 * ([allowed]). Never by the connection: its ID is `private` for a key of the
 * person's own, a team's own endpoint may be called `gemini`, and while
 * Gemini is off its `vendors` are empty though the key can still go.
 */
internal fun removable(connection: CloudConnection, credential: CloudCredential, allowed: List<CloudDestination>): Boolean =
    credential.vendor == CloudProviders.GEMINI && credential.kind == "api_key" && !connection.included &&
        (if (connection.private) CloudDestination.Private else CloudDestination.Team) in allowed

/** The keys being removed and those that couldn't be, by connection and credential. */
private class KeyRemoval(private val allowed: List<CloudDestination>, private val phases: Map<Pair<String, String>, Phase>, val ask: (CloudConnection, CloudCredential) -> Unit) {
    sealed interface Phase {
        data object Busy : Phase
        /** The server's sentence, or null for ours. */
        data class Failed(val message: String?) : Phase
    }

    fun offered(connection: CloudConnection, key: CloudCredential) = removable(connection, key, allowed)
    fun phase(connection: CloudConnection, key: CloudCredential): Phase? = phases[connection.id to key.id]
}

/** Remove as the list offers it: asked first, then [remove], one run a key. */
@Composable
private fun rememberKeyRemoval(allowed: List<CloudDestination>, remove: suspend (CloudConnection, CloudCredential) -> Unit): KeyRemoval {
    val scope = rememberCoroutineScope()
    var phases by remember { mutableStateOf(emptyMap<Pair<String, String>, KeyRemoval.Phase>()) }
    var asking by remember { mutableStateOf<Pair<CloudConnection, CloudCredential>?>(null) }
    asking?.let { (connection, key) ->
        val id = connection.id to key.id
        HappyAlert(
            Alert(
                stringResource(R.string.plugins_remove_title, CloudAccountUsage.accountName(key.label.orEmpty(), key.vendor) ?: stringResource(R.string.cloud_accounts_unlabeled)),
                stringResource(if (connection.private) R.string.cloud_key_remove_own else R.string.cloud_key_remove_team),
                listOf(
                    AlertButton(stringResource(R.string.common_cancel)),
                    AlertButton(stringResource(R.string.plugins_remove), destructive = true) {
                        if (phases[id] != KeyRemoval.Phase.Busy) {
                            phases = phases + (id to KeyRemoval.Phase.Busy)
                            scope.launch {
                                val failed = try {
                                    remove(connection, key)
                                    null
                                } catch (e: CancellationException) {
                                    throw e
                                } catch (e: CloudProviderException) {
                                    KeyRemoval.Phase.Failed(e.message)
                                } catch (_: Exception) {
                                    KeyRemoval.Phase.Failed(null)
                                }
                                phases = if (failed == null) phases - id else phases + (id to failed)
                            }
                        }
                    },
                ),
            ),
            onDismiss = { asking = null },
        )
    }
    return KeyRemoval(allowed, phases) { connection, key -> asking = connection to key }
}

/** One vendor's accounts in a group: [connection] holds them, [name] says whose they are. */
private data class AccountSection(val connection: CloudConnection, val vendor: String, val name: String, val credentials: List<CloudCredential>)

/** A group's header says whose it is and what it holds; under it a table per vendor, or why there is none. */
@Composable
private fun AccountGroup(tag: String, title: String, whose: String, empty: String, connections: List<CloudConnection>, usage: Map<String, CloudAccountUsage>, now: Long, removal: KeyRemoval?) {
    val subscriptions = connections.flatMap { it.credentials }.filterNot { it.isKey }
    val count = connections.sumOf { it.credentialCount }
    val signedOut = subscriptions.count { it.needsAttention }
    val paused = subscriptions.count { !it.needsAttention && it.disabled }
    val meta = listOfNotNull(
        whose,
        count.takeIf { it > 0 }?.let { pluralStringResource(R.plurals.cloud_accounts_count, it, it) },
        signedOut.takeIf { it > 0 }?.let { pluralResource(R.plurals.cloud_accounts_signed_out_count, it, it) },
        paused.takeIf { it > 0 }?.let { pluralResource(R.plurals.cloud_accounts_paused_count, it, it) },
    ).joinToString(" · ")
    // A named connection made before groups went away keeps its name before its vendor's.
    val sections = connections.flatMap { connection ->
        val named = connection.id != CloudConnection.PRIVATE && connection.id !in connection.vendors && connection.name.isNotBlank() && connection.credentials.map { it.vendor }.distinct().size > 1
        connection.credentials.groupBy { it.vendor }.map { (vendor, own) ->
            AccountSection(connection, vendor, if (named) "${connection.name} · ${vendorName(vendor)}" else vendorName(vendor), own)
        }
    }
    val hidden = connections.filter { !it.credentialsListed && it.credentialCount > 0 }
    ItemGroup(modifier = Modifier.testTag(tag), title = title, footer = meta) {
        if (sections.isEmpty() && hidden.isEmpty()) {
            Item(title = empty, titleColor = HappyTheme.colors.textSecondary, showChevron = false, titleLines = 3)
        }
        sections.forEachIndexed { index, section ->
            if (index > 0) AccountDivider()
            VendorSection(section, usage[section.connection.id], now, removal)
        }
        for (connection in hidden) {
            if (sections.isNotEmpty() || connection != hidden.first()) AccountDivider()
            Item(
                title = connectionName(connection),
                subtitle = stringResource(R.string.cloud_accounts_hidden),
                subtitleLines = 3,
                icon = { ProviderIcon(vendorIcon(connection.vendors.firstOrNull().orEmpty()), size = CloudAccountsSpec.mark) },
                showChevron = false,
            )
        }
    }
}

@Composable
private fun AccountDivider() {
    androidx.compose.foundation.layout.Box(
        Modifier.padding(start = CloudAccountsSpec.padding).fillMaxWidth().height(com.slopus.happy.ui.components.hairline()).background(HappyTheme.colors.divider),
    )
}

/** Desktop's account table on a phone: rows 16 in, a window's line under its account's name. */
internal object CloudAccountsSpec {
    val padding = 16.dp
    val mark = 20.dp
    val ring = 14.dp
    val rowGap = 12.dp
    val windowLabel = 64.dp
    val vendor = happyTextStyle(fontSize = 16, lineHeight = 24, letterSpacing = 0.15f, weight = FontWeight.SemiBold)
    val name = happyTextStyle(fontSize = 15, lineHeight = 20, weight = FontWeight.Medium)
    val line = happyTextStyle(fontSize = 13, lineHeight = 18)
}

/** The vendor's mark and name and its pool's dial, then each account. */
@Composable
private fun VendorSection(section: AccountSection, usage: CloudAccountUsage?, now: Long, removal: KeyRemoval?) {
    val colors = HappyTheme.colors
    val reads = usage?.accounts.orEmpty().associateBy { it.id }
    // Every window's name one column as wide as the widest, so the resets line up as desktop's table does.
    val measurer = androidx.compose.ui.text.rememberTextMeasurer()
    val labels = CloudAccountUsage.WINDOWS.map { stringResource(windowLabel(it)) }
    val labelWidth = with(androidx.compose.ui.platform.LocalDensity.current) {
        maxOf(CloudAccountsSpec.windowLabel, labels.maxOf { measurer.measure(it, CloudAccountsSpec.line).size.width }.toDp())
    }
    // The pool is the connection's: it stands for this vendor only where the connection holds no other.
    val pool = usage?.pool?.takeIf { section.connection.credentials.all { it.vendor == section.vendor } && it.windows.isNotEmpty() }
    Column(
        Modifier.fillMaxWidth().padding(CloudAccountsSpec.padding).testTag(CloudProvidersTags.section(section.connection.id, section.vendor)),
        verticalArrangement = Arrangement.spacedBy(CloudAccountsSpec.rowGap),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            ProviderIcon(vendorIcon(section.vendor), size = CloudAccountsSpec.mark)
            Text(section.name, style = CloudAccountsSpec.vendor, color = colors.text, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            pool?.let { Gauge(it.left, stringResource(R.string.usage_left, it.left)) }
        }
        if (pool != null && pool.accounts >= 2) {
            Text(pluralStringResource(R.plurals.cloud_accounts_average, pool.accounts, pool.accounts), style = CloudAccountsSpec.line, color = colors.textSecondary)
        }
        for (credential in section.credentials) {
            AccountRow(credential, reads[credential.id], now, labelWidth) { name, auth ->
                if (removal?.offered(section.connection, credential) == true) {
                    RemovableKeyRow(section.connection, credential, name, auth, removal)
                } else {
                    KeyRow(credential, name, auth)
                }
            }
        }
    }
}

/** "Steve", "Max · Sign-in", then each window: "Weekly  resets Fri 9:00 AM  53% left ◔"; or that it is signed out or paused. */
@Composable
private fun AccountRow(credential: CloudCredential, read: CloudAccountUsage.Account?, now: Long, labelWidth: androidx.compose.ui.unit.Dp, keyRow: @Composable (name: String, auth: String) -> Unit) {
    val colors = HappyTheme.colors
    val name = CloudAccountUsage.accountName(credential.label ?: read?.label.orEmpty(), credential.vendor) ?: stringResource(R.string.cloud_accounts_unlabeled)
    val auth = stringResource(
        when (credential.kind) {
            "api_key" -> R.string.cloud_accounts_api_key
            "aws_keys" -> R.string.cloud_accounts_aws_keys
            "oauth_token" -> R.string.cloud_providers_setup_token
            else -> R.string.cloud_accounts_sign_in
        },
    )
    if (credential.isKey) {
        keyRow(name, auth)
        return
    }
    val sub = listOfNotNull(read?.plan?.let(CloudAccountUsage::planName), auth).joinToString(" · ")
    val signedOut = credential.needsAttention
    val paused = !signedOut && credential.disabled
    Column(
        Modifier.fillMaxWidth().testTag(CloudProvidersTags.account(credential.id)).alpha(if (paused) 0.6f else 1f),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Column(Modifier.weight(1f)) {
                Text(name, style = CloudAccountsSpec.name, color = colors.text, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
                Text(sub, style = CloudAccountsSpec.line, color = colors.textSecondary, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
            }
            when {
                signedOut -> Text(stringResource(R.string.conversation_usage_signed_out), style = CloudAccountsSpec.line, color = colors.textDestructive)
                paused -> Text(stringResource(R.string.cloud_accounts_paused), style = CloudAccountsSpec.line, color = colors.textSecondary)
            }
        }
        if (!signedOut && !paused) {
            val windows = CloudAccountUsage.WINDOWS.mapNotNull { id -> read?.window(id) }
            for (window in windows) WindowLine(window, now, labelWidth)
        }
    }
}

/** A key with Remove at its end, and under it why the last try failed. */
@Composable
private fun RemovableKeyRow(connection: CloudConnection, key: CloudCredential, name: String, auth: String, removal: KeyRemoval) {
    val colors = HappyTheme.colors
    val phase = removal.phase(connection, key)
    val busy = phase == KeyRemoval.Phase.Busy
    // Said with the key's name: a list of several would say only "Remove" for each.
    val said = stringResource(R.string.genui_secret_remove_variable, name)
    Column(Modifier.fillMaxWidth()) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            // One stop for TalkBack, its state before Remove.
            androidx.compose.foundation.layout.Box(Modifier.weight(1f).semantics(mergeDescendants = true) {}) { KeyRow(key, name, auth) }
            Text(
                stringResource(R.string.plugins_remove),
                style = happyTextStyle(fontSize = 15, lineHeight = 20),
                color = colors.textDestructive,
                modifier = Modifier
                    .clip(androidx.compose.foundation.shape.RoundedCornerShape(6.dp))
                    .clickable(enabled = !busy, role = Role.Button) { removal.ask(connection, key) }
                    .alpha(if (busy) 0.4f else 1f)
                    .padding(horizontal = 8.dp, vertical = 14.dp)
                    .semantics { contentDescription = said }
                    .testTag(CloudProvidersTags.removeKey(connection.id, key.id)),
            )
        }
        if (phase is KeyRemoval.Phase.Failed) {
            Text(
                phase.message ?: stringResource(R.string.cloud_failed),
                style = CloudAccountsSpec.line,
                color = colors.textDestructive,
                modifier = Modifier.testTag(CloudProvidersTags.removeKeyFailed(connection.id, key.id)),
            )
        }
    }
}

/** The same 2 dp line gap as a subscription, with full-width, wrapping status and latest error. */
@Composable
private fun KeyRow(key: CloudCredential, name: String, auth: String) {
    val colors = HappyTheme.colors
    val status = when {
        key.disabled -> R.string.cloud_key_disabled
        key.needsAttention -> R.string.cloud_key_invalid
        key.state == "cooling" -> when (key.reason) {
            "rate_limited" -> R.string.cloud_key_rate_limited
            "usage_limit" -> R.string.cloud_key_usage_limit
            else -> R.string.cloud_key_cooling
        }
        key.state == "ready" -> R.string.cloud_key_ready
        else -> null
    }
    Column(
        Modifier.fillMaxWidth().testTag(CloudProvidersTags.account(key.id)),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text(name, style = CloudAccountsSpec.name, color = colors.text, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
        Text(
            if (status == null) auth else "$auth · ${stringResource(status)}",
            style = CloudAccountsSpec.line,
            color = if (status == R.string.cloud_key_invalid) colors.textDestructive else colors.textSecondary,
        )
        if (!key.disabled && key.state == "cooling" && key.coolingUntil != null) {
            Text(stringResource(R.string.cloud_key_until, formatLocaleDateTime(key.coolingUntil)), style = CloudAccountsSpec.line, color = colors.textSecondary)
        }
        if (!key.disabled && key.state == "ready" && key.lastErrorAt != null) {
            val error = when (key.lastErrorKind) {
                CloudCredential.ErrorKind.Network -> R.string.cloud_key_error_network
                CloudCredential.ErrorKind.Transient -> R.string.cloud_key_error_transient
                CloudCredential.ErrorKind.InvalidResponse -> R.string.cloud_key_error_invalid_response
                null -> R.string.cloud_key_error
            }
            Text("${stringResource(error)} · ${formatLocaleDateTime(key.lastErrorAt)}", style = CloudAccountsSpec.line, color = colors.textSecondary)
        }
    }
}

/** One window of an account: its name, when it starts over, and what is left. */
@Composable
private fun WindowLine(window: CloudAccountUsage.Window, now: Long, labelWidth: androidx.compose.ui.unit.Dp) {
    val colors = HappyTheme.colors
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            stringResource(windowLabel(window.id)),
            style = CloudAccountsSpec.line,
            color = colors.text,
            modifier = Modifier.width(labelWidth),
        )
        Text(
            window.resetsAt?.let { stringResource(R.string.agent_input_usage_popup_resets, com.slopus.happy.ui.conversation.dayTime(it, now)) }
                ?: stringResource(R.string.cloud_accounts_resetting),
            style = CloudAccountsSpec.line,
            color = colors.textSecondary,
            maxLines = 1,
            overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        Gauge(window.left, stringResource(R.string.usage_left, window.left))
    }
}

private fun windowLabel(id: String) = when (id) {
    CloudAccountUsage.WEEKLY -> R.string.cloud_accounts_window_weekly
    CloudAccountUsage.SESSION -> R.string.cloud_accounts_window_session
    CloudAccountUsage.FABLE_WEEKLY -> R.string.cloud_accounts_window_fable
    else -> R.string.cloud_accounts_window_monthly
}

/** What is left in words and a ring that drains, toned as the picker's. */
@Composable
private fun Gauge(left: Int, text: String) {
    val tone = com.slopus.happy.conversation.AccountUsage.tone(left, false)
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(
            text,
            style = CloudAccountsSpec.line,
            color = if (tone == com.slopus.happy.conversation.AccountUsage.Tone.Critical) HappyTheme.colors.textDestructive else HappyTheme.colors.textSecondary,
        )
        com.slopus.happy.ui.conversation.UsageRing(left, tone, diameter = CloudAccountsSpec.ring, tagged = false)
    }
}

/** A credential vendor's mark. */
internal fun vendorIcon(vendor: String): ProviderIconKind = when (vendor) {
    CloudProviders.CODEX, CloudProviders.OPENAI -> ProviderIconKind.Codex
    CloudProviders.CLAUDE_CODE, CloudProviders.ANTHROPIC -> ProviderIconKind.Claude
    CloudProviders.GROK -> ProviderIconKind.Grok
    else -> ProviderIconKind.Generic
}

/** A connection's name as the apps agree to say it: Happy (free), My account, else its own. */
@Composable
internal fun connectionName(connection: CloudConnection): String = when {
    connection.included -> connection.name.ifBlank { stringResource(R.string.cloud_providers_free) }
    connection.id == CloudConnection.PRIVATE -> stringResource(R.string.cloud_providers_mine)
    else -> connection.name.ifBlank { connection.id }
}

/** A credential vendor as people know it. */
internal fun vendorName(vendor: String): String = when (vendor) {
    CloudProviders.OPENAI -> "OpenAI"
    CloudProviders.ANTHROPIC -> "Anthropic"
    CloudProviders.CODEX -> "ChatGPT"
    CloudProviders.CLAUDE_CODE -> "Claude"
    CloudProviders.GROK -> "Grok"
    CloudProviders.GEMINI -> "Google Gemini"
    "bedrock" -> "Bedrock"
    // A team's own endpoint (Add your own endpoint), by the protocol it speaks.
    "openai_compatible" -> "OpenAI-compatible"
    else -> vendor
}

/**
 * The chooser's rows, as iOS lists them (ProviderFamily): one per vendor
 * family, in this order, each with the ways the server offers to add it
 * ([capabilities], null until known: nothing yet). A family with no way
 * isn't shown; Custom only for those who may define the team's own
 * endpoint ([custom]).
 */
internal data class ProviderFamily(val kind: Kind, val ways: List<CloudProviderFlow>) {
    enum class Kind { ChatGpt, Claude, Grok, Gemini, Custom }

    companion object {
        fun offered(capabilities: CloudCapabilities?, custom: Boolean): List<ProviderFamily> {
            capabilities ?: return emptyList()
            val keys = capabilities.apiKeys
            return listOf(
                ProviderFamily(Kind.ChatGpt, listOfNotNull(CloudProviderFlow.ChatGpt.takeIf { capabilities.codexSignIn }, CloudProviderFlow.ApiKey(CloudProviders.OPENAI).takeIf { keys })),
                ProviderFamily(Kind.Claude, listOfNotNull(CloudProviderFlow.Claude.takeIf { capabilities.claudeSetupToken }, CloudProviderFlow.ApiKey(CloudProviders.ANTHROPIC).takeIf { keys })),
                ProviderFamily(Kind.Grok, listOfNotNull(CloudProviderFlow.ApiKey(CloudProviders.GROK).takeIf { keys })),
                ProviderFamily(Kind.Gemini, listOfNotNull(CloudProviderFlow.ApiKey(CloudProviders.GEMINI).takeIf { keys && capabilities.geminiApiKey })),
                ProviderFamily(Kind.Custom, listOfNotNull(CloudProviderFlow.Custom.takeIf { custom })),
            ).filter { it.ways.isNotEmpty() }
        }
    }
}

/**
 * Add's choices, as a sheet from the bottom: the [ProviderFamily] rows,
 * each with a line for its ways. One with two ways asks which next, in
 * the same sheet.
 */
@OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)
@Composable
internal fun CloudAddChooser(
    capabilities: CloudCapabilities?,
    onPick: (CloudProviderFlow) -> Unit,
    onDismiss: () -> Unit,
    custom: Boolean = false,
    /** The family open as the sheet comes up. */
    opened: ProviderFamily.Kind? = null,
    /** ChatGPT's sign-in, drawn in its family's page ([ChatGptSignIn]); without it, its row picks it as any way. */
    chatGpt: (@Composable () -> Unit)? = null,
    /** The plugin providers a manager may add, after the families; each opens its models in the sheet. */
    plugins: List<com.slopus.happy.agent.PluginProvider> = emptyList(),
    savePlugin: suspend (id: String, modelIds: List<String>) -> Unit = { _, _ -> },
) {
    val colors = HappyTheme.colors
    val sheet = androidx.compose.material3.rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val scope = rememberCoroutineScope()
    fun pick(flow: CloudProviderFlow) {
        scope.launch {
            sheet.hide()
            onPick(flow)
        }
    }
    val families = ProviderFamily.offered(capabilities, custom)
    var open by rememberSaveable { mutableStateOf(opened) }
    val family = families.firstOrNull { it.kind == open }
    var openPlugin by rememberSaveable { mutableStateOf<String?>(null) }
    val plugin = plugins.firstOrNull { it.id == openPlugin }
    androidx.compose.material3.ModalBottomSheet(onDismissRequest = { Analytics.control(Control.SwipeDismiss); onDismiss() }, sheetState = sheet, containerColor = colors.surface) {
        if (plugin != null) {
            PluginModelsPage(
                plugin,
                onSave = { savePlugin(plugin.id, it) },
                onDone = { scope.launch { sheet.hide() }.invokeOnCompletion { onDismiss() } },
                onBack = { openPlugin = null },
            )
        } else {
            CloudAddChooserPage(families, family, onOpen = { open = it }, onPick = ::pick, chatGpt = chatGpt, plugins = plugins, onPlugin = { Analytics.control(Control.ProviderModels, providerKind = ProviderKind.Other); openPlugin = it.id })
        }
    }
}

/** The chooser sheet's page: the families, or the ways of the one [family] opened. */
@Composable
internal fun CloudAddChooserPage(
    families: List<ProviderFamily>,
    family: ProviderFamily?,
    onOpen: (ProviderFamily.Kind?) -> Unit,
    onPick: (CloudProviderFlow) -> Unit,
    chatGpt: (@Composable () -> Unit)? = null,
    plugins: List<com.slopus.happy.agent.PluginProvider> = emptyList(),
    onPlugin: (com.slopus.happy.agent.PluginProvider) -> Unit = {},
) {
    Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(bottom = 8.dp)) {
        if (family == null) {
            ChooserTitle(stringResource(R.string.cloud_families_title), onBack = null)
            for (each in families) {
                // ChatGPT's sign-in is its family's page itself, even as its one way.
                val two = each.ways.size > 1 || (chatGpt != null && CloudProviderFlow.ChatGpt in each.ways)
                Item(
                    title = familyName(each.kind),
                    subtitle = familyWays(each),
                    icon = { FamilyMark(each.kind) },
                    showChevron = two,
                    onClick = { if (two) onOpen(each.kind) else onPick(each.ways.single()) },
                    modifier = Modifier.testTag(CloudProvidersTags.family(each.kind)),
                )
            }
            PluginProviderRows(plugins, onPlugin)
        } else {
            androidx.activity.compose.BackHandler { onOpen(null) }
            ChooserTitle(familyName(family.kind), onBack = { onOpen(null) })
            for (way in family.ways) {
                if (way == CloudProviderFlow.ChatGpt && chatGpt != null) {
                    chatGpt()
                    continue
                }
                val (title, detail) = wayWords(way)
                Item(
                    title = title,
                    subtitle = detail,
                    showChevron = false,
                    onClick = { onPick(way) },
                    modifier = Modifier.testTag(CloudProvidersTags.way(way)),
                )
            }
        }
    }
}

@Composable
private fun ChooserTitle(title: String, onBack: (() -> Unit)?) {
    val colors = HappyTheme.colors
    androidx.compose.foundation.layout.Row(
        Modifier.fillMaxWidth().padding(start = if (onBack == null) 24.dp else 8.dp, end = 24.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (onBack != null) {
            androidx.compose.material3.IconButton(onClick = onBack, modifier = Modifier.testTag(CloudProvidersTags.FAMILY_BACK)) {
                com.slopus.happy.ui.components.Icon(com.slopus.happy.ui.components.Ionicon.ChevronBack, 22.dp, colors.textLink)
            }
        }
        Text(title, style = happyTextStyle(fontSize = 17, lineHeight = 22, weight = FontWeight.SemiBold), color = colors.text)
    }
}

/**
 * ChatGPT's, Claude's and Grok's own marks on a tile, desktop's vectors at
 * one size; Gemini and Custom a glyph (iOS's ProviderChooser.mark).
 */
@Composable
private fun FamilyMark(kind: ProviderFamily.Kind) {
    when (kind) {
        ProviderFamily.Kind.ChatGpt -> MarkTile(R.drawable.ai_mark_openai, SettingsTiles.green)
        ProviderFamily.Kind.Claude -> MarkTile(R.drawable.ai_mark_claude, SettingsTiles.orange)
        ProviderFamily.Kind.Grok -> MarkTile(R.drawable.ai_mark_grok, SettingsTiles.gray)
        ProviderFamily.Kind.Gemini -> SettingsTile(com.slopus.happy.ui.components.Ionicon.SparklesOutline, SettingsTiles.indigo)
        ProviderFamily.Kind.Custom -> SettingsTile(com.slopus.happy.ui.components.Ionicon.CodeSlashOutline, SettingsTiles.blue)
    }
}

@Composable
private fun MarkTile(mark: Int, color: androidx.compose.ui.graphics.Color) {
    androidx.compose.foundation.layout.Box(
        Modifier.size(SettingsPageSpec.tile).clip(androidx.compose.foundation.shape.RoundedCornerShape(SettingsPageSpec.tileRadius)).background(color),
        contentAlignment = Alignment.Center,
    ) {
        androidx.compose.foundation.Image(
            painter = androidx.compose.ui.res.painterResource(mark),
            contentDescription = null,
            contentScale = androidx.compose.ui.layout.ContentScale.Fit,
            colorFilter = androidx.compose.ui.graphics.ColorFilter.tint(androidx.compose.ui.graphics.Color.White),
            modifier = Modifier.size(SettingsPageSpec.glyph * 0.9f),
        )
    }
}

@Composable
private fun familyName(kind: ProviderFamily.Kind): String = stringResource(
    when (kind) {
        ProviderFamily.Kind.ChatGpt -> R.string.cloud_families_chatgpt
        ProviderFamily.Kind.Claude -> R.string.cloud_families_claude
        ProviderFamily.Kind.Grok -> R.string.cloud_families_grok
        ProviderFamily.Kind.Gemini -> R.string.cloud_families_gemini
        ProviderFamily.Kind.Custom -> R.string.cloud_families_custom
    },
)

/** The family's line: its ways, "Sign in or API key"; Grok's one key is xAI's, Gemini's its own, Custom any OpenAI-speaking endpoint. */
@Composable
private fun familyWays(family: ProviderFamily): String {
    if (family.kind == ProviderFamily.Kind.Custom) return stringResource(R.string.cloud_families_custom_ways)
    val ways = family.ways.map { way ->
        when (way) {
            CloudProviderFlow.ChatGpt -> stringResource(R.string.cloud_families_sign_in)
            CloudProviderFlow.Claude -> stringResource(R.string.cloud_families_setup_token)
            else -> stringResource(
                when (family.kind) {
                    ProviderFamily.Kind.Grok -> R.string.cloud_families_xai_key
                    ProviderFamily.Kind.Gemini -> R.string.cloud_families_gemini_key
                    else -> R.string.cloud_families_api_key
                },
            )
        }
    }
    return if (ways.size == 2) stringResource(R.string.cloud_families_either, ways[0], ways[1]) else ways.joinToString()
}

/** A way's title and what it uses or bills. */
@Composable
private fun wayWords(way: CloudProviderFlow): Pair<String, String?> = when (way) {
    CloudProviderFlow.ChatGpt -> stringResource(R.string.cloud_providers_add_chatgpt) to stringResource(R.string.cloud_families_chatgpt_plan)
    CloudProviderFlow.Claude -> stringResource(R.string.cloud_families_use_setup_token) to stringResource(R.string.cloud_families_claude_plan)
    is CloudProviderFlow.ApiKey -> when (way.vendor) {
        CloudProviders.ANTHROPIC -> stringResource(R.string.cloud_families_anthropic_key) to stringResource(R.string.cloud_families_anthropic_billed)
        CloudProviders.GROK -> stringResource(R.string.cloud_families_xai_key) to stringResource(R.string.cloud_families_xai_billed)
        CloudProviders.GEMINI -> stringResource(R.string.cloud_families_gemini_key) to stringResource(R.string.cloud_families_gemini_billed)
        CloudProviders.OPENAI -> stringResource(R.string.cloud_families_openai_key) to stringResource(R.string.cloud_families_openai_billed)
        // Never another vendor's words.
        else -> stringResource(R.string.cloud_families_api_key) to way.vendor?.let(::vendorName)
    }
    else -> stringResource(R.string.cloud_custom_add) to null
}

/** "Save to": My account or Team, only where the person may pick. */
@Composable
private fun SaveTo(allowed: List<CloudDestination>, picked: CloudDestination, enabled: Boolean, onPick: (CloudDestination) -> Unit) {
    if (allowed.size < 2) return
    ItemGroup(title = stringResource(R.string.cloud_providers_save_to)) {
        Column(Modifier.fillMaxWidth().padding(12.dp)) {
            SegmentedTabs(
                segments = allowed.map { Segment(stringResource(if (it == CloudDestination.Private) R.string.cloud_providers_mine else R.string.cloud_providers_team), "${CloudProvidersTags.SAVE_TO}.${it.id}") },
                selected = allowed.indexOf(picked),
                onPick = { if (enabled) onPick(allowed[it]) },
            )
        }
    }
}

/** Leaves the flow a moment after [done] shows, back on the list, as iOS does. */
@Composable
private fun LeaveWhenDone(done: Boolean, nav: NavHostController) {
    LaunchedEffect(done) {
        if (!done) return@LaunchedEffect
        delay(1_200)
        nav.popBackStack()
    }
}

// ---- ChatGPT (its page in the browser) ------------------------------------------------------

/**
 * ChatGPT's sign-in where it is chosen, in Add's sheet: a run made by
 * [signIn] into the picked destination, let go (cancelled on the server if
 * unfinished) as the sheet goes, and [onDone] a moment after it connects.
 */
@Composable
internal fun ChatGptSignIn(
    allowed: List<CloudDestination>,
    asked: CloudDestination?,
    onDone: () -> Unit,
    signIn: (CloudDestination, kotlinx.coroutines.CoroutineScope) -> CloudSignInHandle,
) {
    var destination by rememberSaveable { mutableStateOf(destinationFor(allowed, asked)) }
    val scope = rememberCoroutineScope()
    val run = remember(destination) { signIn(destination, scope) }
    DisposableEffect(run) { onDispose { run.close() } }
    val state by run.current.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val dark = HappyTheme.colors.dark
    FollowBrowserSignIn(state, run) { openSignInPage(context, it, dark) }
    LaunchedEffect(state) {
        if (state != CloudSignInRun.State.Done) return@LaunchedEffect
        delay(1_200)
        onDone()
    }
    ChatGptSignInSection(state, allowed, destination, onDestination = { destination = it }, onSignIn = trackedSignIn(state, Control.ProviderSignIn, run::start))
    ChatGptFailureAlert(state, onDismiss = run::dismissFailure)
}

/**
 * ChatGPT's sign-in as analytics follows it: [control] and `config_started`
 * as [start] is tapped, then `config_ended` as [state] says how it went, or
 * cancelled when it is left unfinished.
 */
@Composable
internal fun trackedSignIn(state: CloudSignInRun.State, control: Control, start: () -> Unit): () -> Unit {
    var attempt by remember { mutableStateOf<com.slopus.happy.analytics.ConfigAttempt?>(null) }
    DisposableEffect(Unit) { onDispose { attempt?.cancelled() } }
    LaunchedEffect(state) {
        when (val now = state) {
            CloudSignInRun.State.Done -> attempt?.ok()
            is CloudSignInRun.State.Failed -> attempt?.failed(chatGptError(now.code))
            CloudSignInRun.State.Idle -> attempt?.cancelled()
            else -> return@LaunchedEffect
        }
        attempt = null
    }
    return {
        Analytics.control(control, providerKind = ProviderKind.OpenAi)
        attempt?.cancelled()
        attempt = Analytics.config(ConfigAction.ProviderSignIn, ProviderKind.OpenAi)
        start()
    }
}

/** A failed ChatGPT sign-in's server code as `config_ended` names it. */
private fun chatGptError(code: String?): com.slopus.happy.analytics.ConfigError = when (code) {
    "expired" -> com.slopus.happy.analytics.ConfigError.Timeout
    "conflict" -> com.slopus.happy.analytics.ConfigError.Conflict
    "unavailable_on_phone" -> com.slopus.happy.analytics.ConfigError.Unsupported
    else -> com.slopus.happy.analytics.ConfigError.Refused
}

/**
 * ChatGPT's family in Add's sheet: what the plan is, where it is kept
 * where the person may pick, and Sign in with ChatGPT, the app's own large
 * round button: its tap opens ChatGPT's page in a Custom Tab, which calls
 * the app back, and it spins until the server says how it went. Nothing
 * else is said here: a cancel puts the button back, and a failure is
 * [ChatGptFailureAlert]'s dialog.
 */
@Composable
internal fun ChatGptSignInSection(
    state: CloudSignInRun.State,
    allowed: List<CloudDestination>,
    destination: CloudDestination,
    onDestination: (CloudDestination) -> Unit,
    onSignIn: () -> Unit,
) {
    val colors = HappyTheme.colors
    val running = state is CloudSignInRun.State.Starting || state is CloudSignInRun.State.Waiting
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(stringResource(R.string.cloud_families_chatgpt_plan), style = happyTextStyle(fontSize = 15, lineHeight = 20), color = colors.textSecondary)
        if (allowed.size > 1) {
            SegmentedTabs(
                segments = allowed.map { Segment(stringResource(if (it == CloudDestination.Private) R.string.cloud_providers_mine else R.string.cloud_providers_team), "${CloudProvidersTags.SAVE_TO}.${it.id}") },
                selected = allowed.indexOf(destination).coerceAtLeast(0),
                onPick = { if (state is CloudSignInRun.State.Idle || state is CloudSignInRun.State.Failed) onDestination(allowed[it]) },
            )
        }
        RoundButton(
            title = stringResource(R.string.cloud_providers_add_chatgpt),
            onClick = onSignIn,
            // Spinning, it takes no tap.
            loading = running,
            enabled = state != CloudSignInRun.State.Done,
            size = com.slopus.happy.ui.components.RoundButtonSize.Large,
            modifier = Modifier.fillMaxWidth().testTag(CloudProvidersTags.OPEN),
        )
        if (state == CloudSignInRun.State.Done) {
            Text(
                stringResource(R.string.cloud_providers_chatgpt_done),
                style = happyTextStyle(fontSize = 14, lineHeight = 20),
                color = colors.textSecondary,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth().testTag(CloudProvidersTags.DONE),
            )
        }
    }
}

/**
 * ChatGPT's page opened in a Custom Tab once its sign-in waits for it, and
 * the app back in front with no callback told to [run]
 * ([CloudSignInHandle.browserClosed]), which then cancels it.
 */
@Composable
internal fun FollowBrowserSignIn(state: CloudSignInRun.State, run: CloudSignInHandle, open: (String) -> Unit) {
    val url = (state as? CloudSignInRun.State.Waiting)?.takeIf { it.browser }?.url
    var opened by rememberSaveable { mutableStateOf<String?>(null) }
    LaunchedEffect(url) {
        if (url != null && url != opened) {
            opened = url
            open(url)
        }
    }
    val lifecycle = androidx.lifecycle.compose.LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle, run) {
        val observer = androidx.lifecycle.LifecycleEventObserver { _, event ->
            if (event == androidx.lifecycle.Lifecycle.Event.ON_RESUME) run.browserClosed()
        }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }
}

/**
 * Why ChatGPT's sign-in stopped, as the app's usual alert: a short title,
 * a few words and OK, which puts the button back as it was ([onDismiss]).
 */
@Composable
internal fun ChatGptFailureAlert(state: CloudSignInRun.State, onDismiss: () -> Unit) {
    val failed = state as? CloudSignInRun.State.Failed ?: return
    val message = when (failed.code) {
        CloudSignInRun.UNAVAILABLE -> stringResource(R.string.cloud_providers_chatgpt_unavailable)
        "expired" -> stringResource(R.string.cloud_providers_chatgpt_expired)
        else -> failed.message?.takeIf { it.isNotBlank() } ?: stringResource(R.string.cloud_failed)
    }
    com.slopus.happy.ui.components.HappyAlert(
        com.slopus.happy.ui.components.Alert(
            stringResource(R.string.cloud_providers_chatgpt_failed_title),
            message,
            listOf(com.slopus.happy.ui.components.AlertButton(stringResource(R.string.common_ok))),
        ),
        onDismiss = onDismiss,
    )
}

@Composable
private fun FlowColumn(content: @Composable () -> Unit) {
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 20.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) { content() }
}

/** The end of a flow: [title] (done, or why not), the server's [message], and Try again where it failed. */
@Composable
private fun Outcome(title: String, message: String?, onRetry: (() -> Unit)?) {
    ItemGroup(footer = message, modifier = Modifier.testTag(if (onRetry == null) CloudProvidersTags.DONE else CloudProvidersTags.FAILED)) {
        Item(title = title, showChevron = false, titleColor = if (onRetry == null) HappyTheme.colors.text else HappyTheme.colors.textDestructive)
        onRetry?.let { retry ->
            Item(title = stringResource(R.string.cloud_providers_try_again), titleColor = HappyTheme.colors.textLink, showChevron = false, onClick = retry)
        }
    }
}

// ---- Claude (a setup token) --------------------------------------------------------------------

@Composable
private fun CloudClaudePage(graph: AppGraph, nav: NavHostController, connectionId: String, asked: CloudDestination?) {
    val session = remember(connectionId) { graph.agentSessions.session(connectionId) } ?: return
    CloudClaudeFlow(session.client, remember(session) { destinations(session) }, asked, nav)
}

/** The setup token page over [client]: always sent as Claude's. */
@Composable
internal fun CloudClaudeFlow(client: com.slopus.happy.agent.AgentClient, allowed: List<CloudDestination>, asked: CloudDestination?, nav: NavHostController) {
    var destination by rememberSaveable { mutableStateOf(destinationFor(allowed, asked)) }
    CloudSecretFlow(
        title = stringResource(R.string.cloud_providers_add_setup_token),
        field = stringResource(R.string.cloud_providers_setup_token),
        hint = stringResource(R.string.cloud_providers_setup_token_hint),
        done = stringResource(R.string.cloud_providers_claude_done),
        allowed = allowed,
        destination = destination,
        onDestination = { destination = it },
        vendors = emptyList(),
        initialVendor = CloudProviders.CLAUDE_CODE,
        add = { _, secret, to ->
            configuring(ConfigAction.ProviderConnect, providerKind(CloudProviders.CLAUDE_CODE)) {
                CloudProviders.addCredential(client, CloudProviders.container(to, CloudProviders.CLAUDE_CODE), CloudProviders.CLAUDE_CODE, "oauth_token", secret.filterNot(Char::isWhitespace))
            }
        },
        nav = nav,
    )
}

@Composable
private fun SecretField(value: String, onChange: (String) -> Unit, placeholder: String, enabled: Boolean, hidden: Boolean) {
    HappyTextField(
        value = value,
        onValueChange = onChange,
        placeholder = placeholder,
        textStyle = happyTextStyle(fontSize = 15, lineHeight = 20),
        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 10.dp),
        minHeight = 44.dp,
        cornerRadius = 8.dp,
        singleLine = true,
        enabled = enabled,
        visualTransformation = if (hidden) PasswordVisualTransformation() else androidx.compose.ui.text.input.VisualTransformation.None,
        keyboardOptions = KeyboardOptions(keyboardType = if (hidden) KeyboardType.Password else KeyboardType.Ascii, imeAction = ImeAction.Done, autoCorrectEnabled = false),
        modifier = Modifier.testTag(CloudProvidersTags.FIELD),
    )
}

// ---- API keys and setup tokens --------------------------------------------------------------

/** The vendors whose API key the app can take, in the key page's tabs' order; what a server takes is [apiKeyVendors]. */
internal val API_KEY_VENDORS = listOf(CloudProviders.OPENAI, CloudProviders.ANTHROPIC, CloudProviders.GROK, CloudProviders.GEMINI)

/** The key page's tabs: every vendor's but Gemini, and Gemini where the server says it is on; off until [capabilities] are known. */
internal fun apiKeyVendors(capabilities: CloudCapabilities?): List<String> =
    API_KEY_VENDORS.filter { it != CloudProviders.GEMINI || capabilities?.geminiApiKey == true }

/** Where [vendor] makes its keys, by the site's name and address; null where the page has no link. */
private fun keySite(vendor: String?): Pair<String, String>? = when (vendor) {
    CloudProviders.GEMINI -> "Google AI Studio" to "https://aistudio.google.com/apikey"
    else -> null
}

@Composable
private fun CloudApiKeyPage(graph: AppGraph, nav: NavHostController, connectionId: String, vendor: String?, asked: CloudDestination?) {
    val session = remember(connectionId) { graph.agentSessions.session(connectionId) } ?: return
    val scope = rememberCoroutineScope()
    // Read again here: Gemini may be turned off while the page is open.
    val source = remember(session, scope) { CloudProvidersSource({ CloudProviders.read(session.client) }, session.events, scope) }
    val capabilities by source.capabilities.collectAsStateWithLifecycle()
    CloudApiKeyFlow(session.client, remember(session) { destinations(session) }, asked, vendor, nav, capabilities)
}

/**
 * The key page over [client]: the key is sent as the vendor whose tab is
 * picked, [vendor]'s first, or the first tab where none was asked for. While
 * the page has no tab for it (one the app doesn't know, or Gemini until
 * [capabilities] say it is on) nothing is picked and nothing can be sent
 * until the person picks, so a key never goes as another vendor's.
 */
@Composable
internal fun CloudApiKeyFlow(client: com.slopus.happy.agent.AgentClient, allowed: List<CloudDestination>, asked: CloudDestination?, vendor: String?, nav: NavHostController, capabilities: CloudCapabilities?) {
    var destination by rememberSaveable { mutableStateOf(destinationFor(allowed, asked)) }
    CloudSecretFlow(
        title = stringResource(R.string.cloud_providers_add_key),
        field = stringResource(R.string.cloud_providers_key),
        hint = null,
        done = stringResource(R.string.cloud_providers_key_done),
        allowed = allowed,
        destination = destination,
        onDestination = { destination = it },
        vendors = apiKeyVendors(capabilities),
        initialVendor = vendor ?: API_KEY_VENDORS.first(),
        add = { picked, secret, to ->
            configuring(ConfigAction.ProviderConnect, providerKind(picked)) {
                CloudProviders.addCredential(client, CloudProviders.container(to, picked), picked, "api_key", secret)
            }
        },
        nav = nav,
    )
}

/**
 * One secret checked and kept by the server: an API key of one of [vendors],
 * [initialVendor]'s tab picked first (none while it has no tab), or with no
 * [vendors] to pick from [initialVendor]'s own, a Claude setup token.
 */
@Composable
private fun CloudSecretFlow(
    title: String,
    field: String,
    hint: String?,
    done: String,
    allowed: List<CloudDestination>,
    destination: CloudDestination,
    onDestination: (CloudDestination) -> Unit,
    vendors: List<String>,
    add: suspend (vendor: String, secret: String, to: CloudDestination) -> Unit,
    nav: NavHostController,
    initialVendor: String,
) {
    val scope = rememberCoroutineScope()
    var wanted by rememberSaveable { mutableStateOf(initialVendor) }
    val vendor = wanted.takeIf { vendors.isEmpty() || it in vendors }
    var phase by remember { mutableStateOf<SecretPhase>(SecretPhase.Editing) }
    LeaveWhenDone(phase == SecretPhase.Done, nav)
    CloudSecretScreen(
        title = title,
        field = field,
        hint = hint,
        done = done,
        allowed = allowed,
        destination = destination,
        onDestination = onDestination,
        vendors = vendors,
        vendor = vendor,
        onVendor = { wanted = it },
        phase = phase,
        onSubmit = submit@{ secret ->
            val picked = vendor ?: return@submit
            Analytics.control(Control.Save)
            phase = SecretPhase.Checking
            scope.launch {
                phase = try {
                    add(picked, secret.trim(), destination)
                    SecretPhase.Done
                } catch (e: CancellationException) {
                    throw e
                } catch (e: CloudProviderException) {
                    SecretPhase.Failed(e.message)
                } catch (_: Exception) {
                    SecretPhase.Failed(null)
                }
            }
        },
        onRetry = { Analytics.control(Control.Retry); phase = SecretPhase.Editing },
        onBack = { nav.popBackStack() },
    )
}

internal sealed interface SecretPhase {
    data object Editing : SecretPhase
    data object Checking : SecretPhase
    data object Done : SecretPhase
    data class Failed(val message: String?) : SecretPhase
}

@Composable
internal fun CloudSecretScreen(
    title: String,
    field: String,
    hint: String?,
    done: String,
    allowed: List<CloudDestination>,
    destination: CloudDestination,
    onDestination: (CloudDestination) -> Unit,
    vendors: List<String>,
    /** Whose secret it is; null until one of [vendors] is picked, and nothing can be sent. */
    vendor: String?,
    onVendor: (String) -> Unit,
    phase: SecretPhase,
    onSubmit: (String) -> Unit,
    onRetry: () -> Unit,
    onBack: () -> Unit,
) {
    // Held only while the page is up; never saved with its state.
    var secret by remember { mutableStateOf("") }
    val busy = phase == SecretPhase.Checking || phase == SecretPhase.Done
    Screen(header = { StackHeader(title, onBack) }, avoidKeyboard = true) {
        ItemList {
            SaveTo(allowed, destination, enabled = !busy, onPick = onDestination)
            when (phase) {
                SecretPhase.Done -> Outcome(done, null, null)
                is SecretPhase.Failed -> Outcome(stringResource(R.string.cloud_providers_key_failed), phase.message ?: stringResource(R.string.cloud_failed), onRetry)
                else -> ItemGroup(footer = hint) {
                    FlowColumn {
                        if (vendors.size > 1) {
                            SegmentedTabs(
                                segments = vendors.map { Segment(vendorName(it), "cloudProviders.vendor.$it") },
                                selected = vendors.indexOf(vendor),
                                onPick = { if (!busy) onVendor(vendors[it]) },
                                wrap = true,
                            )
                        }
                        SecretField(secret, { secret = it }, field, enabled = !busy, hidden = true)
                        RoundButton(
                            title = stringResource(R.string.cloud_providers_add),
                            onClick = { onSubmit(secret) },
                            enabled = secret.isNotBlank() && vendor != null,
                            loading = phase == SecretPhase.Checking,
                            loadingTitle = stringResource(R.string.cloud_providers_checking),
                            modifier = Modifier.testTag(CloudProvidersTags.SUBMIT),
                        )
                        // Under the button, so it stays where it is as the tabs change.
                        keySite(vendor)?.let { (site, url) ->
                            val context = LocalContext.current
                            val dark = HappyTheme.colors.dark
                            Text(
                                stringResource(R.string.cloud_ai_get_key, site) + " ↗",
                                style = happyTextStyle(fontSize = 14, lineHeight = 19, weight = FontWeight.SemiBold),
                                color = HappyTheme.colors.textLink,
                                textAlign = TextAlign.Center,
                                modifier = Modifier
                                    .clip(androidx.compose.foundation.shape.RoundedCornerShape(6.dp))
                                    .clickable(role = Role.Button) { openSignInPage(context, url, dark) }
                                    .padding(4.dp)
                                    .testTag(CloudProvidersTags.GET_KEY),
                            )
                        }
                    }
                }
            }
        }
    }
}

// ---- The team's own endpoint ----------------------------------------------------------------

@Composable
private fun CloudCustomPage(graph: AppGraph, nav: NavHostController, connectionId: String) {
    val session = remember(connectionId) { graph.agentSessions.session(connectionId) } ?: return
    val scope = rememberCoroutineScope()
    val taken = stringResource(R.string.cloud_custom_exists)
    var phase by remember { mutableStateOf<SecretPhase>(SecretPhase.Editing) }
    LeaveWhenDone(phase == SecretPhase.Done, nav)
    CloudCustomScreen(
        phase = phase,
        onSubmit = { draft ->
            Analytics.control(Control.Save)
            phase = SecretPhase.Checking
            scope.launch {
                phase = try {
                    configuring(ConfigAction.ProviderConnect, ProviderKind.Other) { CloudProviders.defineCustom(session.client, draft) }
                    SecretPhase.Done
                } catch (e: CancellationException) {
                    throw e
                } catch (e: CloudProviderException) {
                    SecretPhase.Failed(if (e.kind == CustomProvider.EXISTS) taken else e.message)
                } catch (_: Exception) {
                    SecretPhase.Failed(null)
                }
            }
        },
        onRetry = { Analytics.control(Control.Retry); phase = SecretPhase.Editing },
        onBack = { nav.popBackStack() },
        readModels = { baseUrl, apiKey -> CloudProviders.endpointModels(session.client, baseUrl, apiKey) },
    )
}

/** The endpoint's own list as the form shows it. */
internal sealed interface ModelsPhase {
    data object Idle : ModelsPhase
    data object Loading : ModelsPhase
    data class Listed(val models: List<EndpointModel>) : ModelsPhase
    /** Why there is no list: the server's sentence, or null for ours. */
    data class Refused(val message: String?) : ModelsPhase
}

/**
 * The team's own endpoint in one form: its name, the ID that names it in
 * Happy only (suggested from the name until edited), an https base URL,
 * its key, and the names of its models, sent exactly as typed. Once the
 * address and key are in, the endpoint's own list is read ([readModels], as
 * either field is left, or with Load models; never each keystroke) to pick
 * one or more from; a list that can't be read says why and typing stays.
 * What the server would refuse is said under its field before anything is
 * sent; the server's own refusal ends the form with Try again, which brings
 * it back as it was but for the key.
 */
@Composable
internal fun CloudCustomScreen(
    phase: SecretPhase,
    onSubmit: (CustomProvider) -> Unit,
    onRetry: () -> Unit,
    onBack: () -> Unit,
    readModels: (suspend (baseUrl: String, apiKey: String) -> EndpointModelList)? = null,
) {
    var name by rememberSaveable { mutableStateOf("") }
    var id by rememberSaveable { mutableStateOf("") }
    var idEdited by rememberSaveable { mutableStateOf(false) }
    var baseUrl by rememberSaveable { mutableStateOf("") }
    var models by rememberSaveable { mutableStateOf("") }
    var picked by rememberSaveable { mutableStateOf(listOf<String>()) }
    // Held only while the page is up; never saved with its state.
    var apiKey by remember { mutableStateOf("") }
    var shown by remember { mutableStateOf<CustomProvider.Problem?>(null) }
    var listing by remember { mutableStateOf<ModelsPhase>(ModelsPhase.Idle) }
    var readWith by remember { mutableStateOf<Pair<String, String>?>(null) }
    val scope = rememberCoroutineScope()
    val listed = (listing as? ModelsPhase.Listed)?.models.orEmpty()
    val draft = CustomProvider(
        name, if (idEdited) id else CustomProvider.idFor(name), baseUrl, models, apiKey,
        picked = picked.map { pick -> listed.firstOrNull { it.id == pick } ?: EndpointModel(pick) },
    )
    val busy = phase == SecretPhase.Checking || phase == SecretPhase.Done
    val readable = readModels != null && CustomProvider.isAddress(baseUrl) && apiKey.isNotBlank()
    fun submit() {
        shown = draft.problem()
        if (shown == null && !busy) onSubmit(draft)
    }
    fun read(again: Boolean) {
        val reader = readModels ?: return
        val asked = baseUrl.trim() to apiKey.trim()
        if (!readable || busy || listing == ModelsPhase.Loading || (!again && asked == readWith)) return
        readWith = asked
        listing = ModelsPhase.Loading
        scope.launch {
            listing = try {
                when (val list = reader(asked.first, asked.second)) {
                    is EndpointModelList.Models -> {
                        // A pick the endpoint no longer lists goes.
                        picked = picked.filter { pick -> list.models.any { it.id == pick } }
                        if (list.models.isEmpty()) ModelsPhase.Refused(null) else ModelsPhase.Listed(list.models)
                    }
                    is EndpointModelList.Refused -> ModelsPhase.Refused(list.message)
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: CloudProviderException) {
                ModelsPhase.Refused(e.message)
            } catch (_: Exception) {
                ModelsPhase.Refused(null)
            }
        }
    }
    Screen(header = { StackHeader(stringResource(R.string.cloud_custom_add), onBack) }, avoidKeyboard = true) {
        ItemList {
            when (phase) {
                SecretPhase.Done -> Outcome(stringResource(R.string.cloud_custom_done), null, null)
                is SecretPhase.Failed -> Outcome(stringResource(R.string.cloud_custom_failed), phase.message ?: stringResource(R.string.cloud_failed), onRetry)
                else -> {
                    ItemGroup {
                        Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                            CustomField(
                                CustomProvider.Problem.Name, stringResource(R.string.cloud_custom_name), name, { name = it }, "River AI",
                                error = R.string.cloud_custom_name_error, shown = shown, enabled = !busy,
                                keyboard = KeyboardOptions(capitalization = androidx.compose.ui.text.input.KeyboardCapitalization.Words, imeAction = ImeAction.Next),
                            )
                            CustomField(
                                CustomProvider.Problem.Id, stringResource(R.string.cloud_custom_id), draft.id, { id = it.lowercase(); idEdited = true }, "river-ai",
                                error = R.string.cloud_custom_id_error, shown = shown, enabled = !busy, help = stringResource(R.string.cloud_custom_id_help),
                                keyboard = KeyboardOptions(keyboardType = KeyboardType.Ascii, imeAction = ImeAction.Next, autoCorrectEnabled = false),
                            )
                            CustomField(
                                CustomProvider.Problem.BaseUrl, stringResource(R.string.cloud_custom_base_url), baseUrl, { baseUrl = it }, "https://api.example.com/v1",
                                error = R.string.cloud_custom_base_url_error, shown = shown, enabled = !busy,
                                keyboard = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Next, autoCorrectEnabled = false),
                                onLeave = { read(again = false) },
                            )
                            CustomField(
                                CustomProvider.Problem.ApiKey, stringResource(R.string.cloud_providers_key), apiKey, { apiKey = it }, stringResource(R.string.cloud_providers_key),
                                error = R.string.cloud_custom_key_error, shown = shown, enabled = !busy, hidden = true,
                                keyboard = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Next, autoCorrectEnabled = false),
                                onLeave = { read(again = false) },
                            )
                            CustomField(
                                CustomProvider.Problem.Models, stringResource(R.string.cloud_custom_models), models, { models = it }, "moonshotai/Kimi-K3.1-Pro",
                                error = R.string.cloud_custom_models_error, shown = shown, enabled = !busy, help = stringResource(R.string.cloud_custom_models_help),
                                keyboard = KeyboardOptions(keyboardType = KeyboardType.Ascii, imeAction = ImeAction.Done, autoCorrectEnabled = false),
                                onDone = ::submit,
                            )
                        }
                    }
                    if (readModels != null) {
                        EndpointModels(
                            listing = listing, picked = picked, enabled = readable && !busy,
                            onLoad = { read(again = true) },
                            onToggle = { pick -> picked = if (pick in picked) picked - pick else picked + pick },
                        )
                    }
                    ItemGroup(footer = stringResource(R.string.cloud_custom_footer)) {
                        Column(Modifier.fillMaxWidth().padding(16.dp)) {
                            RoundButton(
                                title = stringResource(R.string.cloud_providers_add),
                                onClick = ::submit,
                                enabled = name.isNotBlank() && baseUrl.isNotBlank() && (models.isNotBlank() || picked.isNotEmpty()) && apiKey.isNotBlank(),
                                loading = phase == SecretPhase.Checking,
                                loadingTitle = stringResource(R.string.cloud_providers_checking),
                                modifier = Modifier.fillMaxWidth().testTag(CloudProvidersTags.SUBMIT),
                            )
                        }
                    }
                }
            }
        }
    }
}

/**
 * "Models on the endpoint": Load models (its spinner while reading), then
 * each model the endpoint lists by the exact name it is sent as, checked
 * once picked, with its window when the endpoint says; or why there is none.
 */
@Composable
private fun EndpointModels(listing: ModelsPhase, picked: List<String>, enabled: Boolean, onLoad: () -> Unit, onToggle: (String) -> Unit) {
    val colors = HappyTheme.colors
    val small = happyTextStyle(fontSize = 13, lineHeight = 18)
    ItemGroup(title = stringResource(R.string.cloud_custom_endpoint_models), footer = stringResource(R.string.cloud_custom_pick_help)) {
        Column(Modifier.fillMaxWidth()) {
            val loading = listing == ModelsPhase.Loading
            Row(
                Modifier
                    .fillMaxWidth()
                    .clickable(enabled = enabled && !loading, role = Role.Button, onClick = onLoad)
                    .padding(horizontal = 16.dp, vertical = 12.dp)
                    .testTag(CloudProvidersTags.LOAD_MODELS),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Text(
                    stringResource(if (loading) R.string.cloud_custom_loading_models else R.string.cloud_custom_load_models),
                    style = happyTextStyle(fontSize = 16, lineHeight = 22),
                    color = if (enabled && !loading) colors.textLink else colors.textSecondary,
                    modifier = Modifier.weight(1f),
                )
                if (loading) androidx.compose.material3.CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp, color = colors.textSecondary)
            }
            when (listing) {
                is ModelsPhase.Refused -> Text(
                    listing.message ?: stringResource(R.string.cloud_custom_no_models), style = small, color = colors.textDestructive,
                    modifier = Modifier.padding(start = 16.dp, end = 16.dp, bottom = 12.dp).testTag(CloudProvidersTags.MODELS_REFUSED),
                )
                is ModelsPhase.Listed -> for (model in listing.models) {
                    val checked = model.id in picked
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .clickable(role = Role.Checkbox) { onToggle(model.id) }
                            .semantics { selected = checked }
                            .padding(horizontal = 16.dp, vertical = 11.dp)
                            .testTag(CloudProvidersTags.model(model.id)),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(Modifier.weight(1f)) {
                            Text(model.id, style = happyTextStyle(fontSize = 16, lineHeight = 22), color = colors.text, maxLines = 2, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
                            model.contextWindow?.let {
                                Text(stringResource(R.string.cloud_custom_context, java.text.NumberFormat.getIntegerInstance().format(it)), style = small, color = colors.textSecondary)
                            }
                        }
                        if (checked) com.slopus.happy.ui.components.Icon(com.slopus.happy.ui.components.Ionicon.Checkmark, 20.dp, colors.textLink)
                    }
                }
                else -> Unit
            }
        }
    }
}

/** One labelled field of [CloudCustomScreen], with [error] under it while it is the [shown] problem. */
@Composable
private fun CustomField(
    field: CustomProvider.Problem,
    label: String,
    value: String,
    onChange: (String) -> Unit,
    placeholder: String,
    error: Int,
    shown: CustomProvider.Problem?,
    enabled: Boolean,
    keyboard: KeyboardOptions,
    help: String? = null,
    hidden: Boolean = false,
    onDone: (() -> Unit)? = null,
    /** Told as focus leaves it: the endpoint's models are read then, not on each keystroke. */
    onLeave: (() -> Unit)? = null,
) {
    val colors = HappyTheme.colors
    var focused by remember { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(label, style = happyTextStyle(fontSize = 13, lineHeight = 18), color = colors.textSecondary)
        HappyTextField(
            value = value,
            onValueChange = onChange,
            placeholder = placeholder,
            textStyle = happyTextStyle(fontSize = 15, lineHeight = 20),
            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 10.dp),
            minHeight = 44.dp,
            cornerRadius = 8.dp,
            singleLine = true,
            enabled = enabled,
            visualTransformation = if (hidden) PasswordVisualTransformation() else androidx.compose.ui.text.input.VisualTransformation.None,
            keyboardOptions = keyboard,
            keyboardActions = androidx.compose.foundation.text.KeyboardActions(onDone = { onDone?.invoke() }),
            modifier = Modifier
                .onFocusChanged { state ->
                    if (focused && !state.hasFocus) onLeave?.invoke()
                    focused = state.hasFocus
                }
                .testTag(CloudProvidersTags.customField(field)),
        )
        if (shown == field) {
            Text(stringResource(error), style = happyTextStyle(fontSize = 13, lineHeight = 18), color = colors.textDestructive, modifier = Modifier.testTag(CloudProvidersTags.customError(field)))
        }
        if (help != null) Text(help, style = happyTextStyle(fontSize = 13, lineHeight = 18), color = colors.textSecondary)
    }
}
