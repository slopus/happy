package com.slopus.happy.ui.connection

import com.slopus.happy.ui.tablet.BackOrSidebarToggle
import com.slopus.happy.ui.page
import com.slopus.happy.ui.components.ProvideRowReveal
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.produceState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import com.slopus.happy.payments.RestoreResult
import com.slopus.happy.ui.call.RestoreAlert
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import com.slopus.happy.ui.browser.LocalLinkOpener
import com.slopus.happy.ui.call.activity
import com.slopus.happy.ui.settings.SettingsSpec
import com.slopus.happy.ui.settings.openExternalUrl
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentProfileState
import com.slopus.happy.agent.CompletionSound
import com.slopus.happy.agent.PersonSeed
import com.slopus.happy.attachments.ProfilePhoto
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.Avatar
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.Item
import com.slopus.happy.ui.components.ItemGroup
import com.slopus.happy.ui.components.ItemList
import com.slopus.happy.ui.components.ItemSpec
import com.slopus.happy.ui.components.Screen
import com.slopus.happy.ui.conversation.conversationRequest
import com.slopus.happy.ui.settings.SettingsCard
import com.slopus.happy.ui.settings.SettingsEntry
import com.slopus.happy.ui.settings.SettingsSection
import com.slopus.happy.ui.settings.SettingsTile
import com.slopus.happy.ui.settings.SettingsTiles
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.ThemePreference
import com.slopus.happy.ui.theme.CustomTheme
import com.slopus.happy.ui.theme.ThemeLevel
import androidx.compose.runtime.Immutable
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable

/** An agent connection's Appearance: the theme and the desktop's Hide projects; [reveal] as on settings. */
@Serializable data class AgentAppearanceRoute(val connectionId: String, val reveal: String? = null)

/** The person's own profile on an agent connection. */
@Serializable data class AgentProfileRoute(val connectionId: String)

internal fun NavGraphBuilder.agentSettingsPages(graph: AppGraph, nav: NavHostController) {
    page<AgentAppearanceRoute> { entry ->
        val route = entry.toRoute<AgentAppearanceRoute>()
        val id = route.connectionId
        val session = remember(id) { graph.agentSessions.session(id) }
        val theme = graph.theme.resolution.collectAsStateWithLifecycle().value.preference
        val library = rememberThemeLibraryRows(graph, id)
        val hidden = session?.projectsHidden?.collectAsStateWithLifecycle()?.value ?: false
        val subtasksKept = session?.hideSubtasksAvailable?.collectAsStateWithLifecycle()?.value ?: false
        val subtasksHidden = session?.subtasksHidden?.collectAsStateWithLifecycle()?.value ?: false
        val receiptsKept = session?.client?.conversationFeatures?.collectAsStateWithLifecycle()?.value?.readReceipts ?: false
        val receiptsSent = session?.receiptsSent?.collectAsStateWithLifecycle()?.value ?: true
        val sound = session?.completionSound?.collectAsStateWithLifecycle()?.value ?: CompletionSound.Always
        val grouped by graph.toolCallsGrouped.enabled.collectAsStateWithLifecycle()
        val subtasks by graph.subtasksHighlighted.enabled.collectAsStateWithLifecycle()
        val thinking by graph.thinkingShown.enabled.collectAsStateWithLifecycle()
        val bubbles by graph.alwaysBubbles.enabled.collectAsStateWithLifecycle()
        val messageSound by graph.messageSound.enabled.collectAsStateWithLifecycle()
        ProvideRowReveal(route.reveal) {
            AgentAppearanceScreen(
                theme = theme,
                onTheme = { graph.theme.pick(com.slopus.happy.ui.theme.ThemeChoice.of(it)) },
                projectsHidden = hidden,
                onProjectsHidden = { session?.setProjectsHidden(it) },
                onBack = { nav.popBackStack() },
                completionSound = sound,
                onCompletionSound = { session?.setCompletionSound(it) },
                projectsAvailable = session?.client?.cloud == false,
                toolCallsGrouped = grouped,
                onToolCallsGrouped = graph.toolCallsGrouped::set,
                subtasksHighlighted = subtasks,
                onSubtasksHighlighted = graph.subtasksHighlighted::set,
                thinkingShown = thinking,
                onThinkingShown = graph.thinkingShown::set,
                alwaysBubbles = bubbles,
                onAlwaysBubbles = graph.alwaysBubbles::set,
                messageSound = messageSound.takeIf { session?.messaging != null },
                onMessageSound = graph.messageSound::set,
                subtasksHidden = subtasksHidden.takeIf { subtasksKept },
                onSubtasksHidden = { session?.setSubtasksHidden(it) },
                receiptsSent = receiptsSent.takeIf { receiptsKept },
                onReceiptsSent = { session?.setReceiptsSent(it) },
                library = library,
            )
        }
    }
    page<AgentVoiceRoute> { entry ->
        com.slopus.happy.ui.shares.SettingsPageShare("voice") {
            val scope = rememberCoroutineScope()
            var restored by remember { mutableStateOf<RestoreResult?>(null) }
            ProvideRowReveal(entry.toRoute<AgentVoiceRoute>().reveal) {
                AgentVoiceScreen(
                    rememberAgentVoiceSummary(graph.offers, graph.subscription),
                    onSubscribe = { nav.navigate(SupportRoute) },
                    onRestore = { scope.launch { restored = graph.offers.restore() } },
                    onBack = { nav.popBackStack() },
                )
            }
            restored?.let { RestoreAlert(it) { restored = null } }
        }
    }
    if (com.slopus.happy.BuildConfig.PLAY_ENABLED) page<SupportRoute> {
        val offer by graph.offers.offers.collectAsStateWithLifecycle()
        val unconfirmed by graph.offers.unconfirmed.collectAsStateWithLifecycle()
        val subscribedPrice by graph.offers.subscribedPrice.collectAsStateWithLifecycle()
        val activity = LocalContext.current.activity()
        val scope = rememberCoroutineScope()
        val uriHandler = LocalUriHandler.current
        val linkOpener = LocalLinkOpener.current
        SupportScreen(
            offer = offer,
            onBack = { nav.popBackStack() },
            onSubscribe = { activity?.let { activity -> scope.launch { graph.offers.subscribe(activity) } } },
            onRestore = graph.offers::restore,
            // The phone's store, even with an agent's proxied browser open.
            onManage = {
                if (linkOpener != null) linkOpener.openExternal(SettingsSpec.SUBSCRIPTIONS_URL)
                else openExternalUrl(uriHandler, SettingsSpec.SUBSCRIPTIONS_URL)
            },
            unconfirmed = unconfirmed,
            subscribedPrice = subscribedPrice,
        )
    }
    page<AgentServerRoute> { entry -> ServerSettingsPage(graph, nav, entry.toRoute<AgentServerRoute>().connectionId) }
    page<AgentDataStorageRoute> { entry -> AgentDataStorage(graph, nav, entry.toRoute<AgentDataStorageRoute>().connectionId) }
    page<AgentUsageRoute> { entry -> AgentUsagePage(graph, nav, entry.toRoute<AgentUsageRoute>().connectionId) }
    page<AccountDevicesRoute> { entry -> AccountDevicesPage(graph, nav, entry.toRoute<AccountDevicesRoute>().connectionId) }
    page<AgentBillingRoute> { entry -> AgentBillingPage(graph, nav, entry, entry.toRoute<AgentBillingRoute>().connectionId) }
    page<BillingSubscriptionRoute> { entry ->
        val route = entry.toRoute<BillingSubscriptionRoute>()
        val billing = remember(entry) { nav.getBackStackEntry(AgentBillingRoute(route.connectionId)) }
        AgentBillingPage(graph, nav, billing, route.connectionId, route.subscriptionId)
    }
    providerAccountRoutes(graph, nav)
    page<AgentSharingRoute> { entry ->
        com.slopus.happy.ui.shares.SettingsPageShare("sharing") {
            val route = entry.toRoute<AgentSharingRoute>()
            AgentNotificationsPage(graph, nav, route.connectionId, route.reveal)
        }
    }
    page<AgentAgentsRoute> { entry ->
        val id = entry.toRoute<AgentAgentsRoute>().connectionId
        val session = remember(id) { graph.agentSessions.session(id) } ?: return@page
        val preferences by session.modelPreferences.collectAsStateWithLifecycle()
        // The computer's models, read each time the page opens, as a new chat reads them.
        val catalog by produceState<AgentModelsCatalog>(AgentModelsCatalog.Loading, session) {
            value = try {
                AgentModelsCatalog.Ready(com.slopus.happy.conversation.ConversationApi(bytesRequest = null, request = session.conversationRequest(), cloud = session.client.cloud).catalog())
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                AgentModelsCatalog.Failed
            }
        }
        AgentAgentsScreen(
            preferences = preferences,
            catalog = catalog,
            onStart = session::setNewSessionStart,
            onModel = session::setDefaultModel,
            onEffort = session::setDefaultEffort,
            onAccess = session::setDefaultAccess,
            onBack = { nav.popBackStack() },
        )
    }
    page<AgentProfileRoute> { entry ->
        com.slopus.happy.ui.shares.SettingsPageShare("account") {
            val id = entry.toRoute<AgentProfileRoute>().connectionId
            val session = remember(id) { graph.agentSessions.session(id) } ?: return@SettingsPageShare
            val features by session.client.conversationFeatures.collectAsStateWithLifecycle()
            AgentProfile(session.profile, rememberPersonSeed(graph, id), statuses = features.userStatus, onBack = { nav.popBackStack() })
        }
    }
}

/** A person's seed follows the catalog's team user, independently of the computer's own avatar. */
@Composable
internal fun rememberPersonSeed(graph: AppGraph, connectionId: String): String {
    val session = remember(graph, connectionId) { graph.agentSessions.session(connectionId) }
    val user by remember(session) {
        session?.catalog?.map { it.userId }?.distinctUntilChanged() ?: flowOf(null)
    }.collectAsStateWithLifecycle(initialValue = remember(session) { session?.catalog?.value?.userId })
    val computer by produceState<String?>(null, graph, connectionId) {
        value = graph.agentConnections.placeholderSeed(connectionId)
    }
    return PersonSeed.seed(user, "person:${computer ?: connectionId}")
}

/**
 * The theme rows' library part for connection [connectionId] while it is the
 * open one and its server keeps the person's themes; null otherwise, and
 * the theme rows are the phone's own.
 */
@Composable
internal fun rememberThemeLibraryRows(graph: AppGraph, connectionId: String): ThemeLibraryRows? {
    val open by graph.openAgentId.collectAsStateWithLifecycle()
    val settings by graph.theme.settings.collectAsStateWithLifecycle()
    val resolution by graph.theme.resolution.collectAsStateWithLifecycle()
    val deviceKnown by graph.theme.deviceKnown.collectAsStateWithLifecycle()
    val library = settings?.takeIf { open == connectionId } ?: return null
    return remember(library, resolution, deviceKnown) {
        ThemeLibraryRows(
            themes = library.themes,
            active = (resolution.choice as? com.slopus.happy.ui.theme.ThemeChoice.Custom)?.id,
            level = resolution.level,
            onPick = { graph.theme.pick(com.slopus.happy.ui.theme.ThemeChoice.Custom(it)) },
            onOnlyThisDevice = graph.theme::setOnlyThisDevice.takeIf { deviceKnown },
        )
    }
}

object AgentPagesTags {
    const val BAR = "agentPages.bar"
    fun theme(theme: ThemePreference) = "agentPages.theme.${theme.name}"
    fun customTheme(id: String) = "agentPages.theme.custom.$id"
    const val THEME_ONLY_DEVICE = "agentPages.themeOnlyDevice"
    const val THEME_ONLY_DEVICE_ROW = "agentPages.themeOnlyDeviceRow"
    const val HIDE_PROJECTS = "agentPages.hideProjects"
    const val HIDE_PROJECTS_ROW = "agentPages.hideProjectsRow"
    const val HIDE_SUBTASKS = "agentPages.hideSubtasks"
    const val HIDE_SUBTASKS_ROW = "agentPages.hideSubtasksRow"
    const val SEND_RECEIPTS = "agentPages.sendReceipts"
    const val SEND_RECEIPTS_ROW = "agentPages.sendReceiptsRow"
    const val GROUP_TOOL_CALLS = "agentPages.groupToolCalls"
    const val GROUP_TOOL_CALLS_ROW = "agentPages.groupToolCallsRow"
    const val SHOW_THINKING = "agentPages.showThinking"
    const val SHOW_THINKING_ROW = "agentPages.showThinkingRow"
    const val ALWAYS_BUBBLES = "agentPages.alwaysBubbles"
    const val ALWAYS_BUBBLES_ROW = "agentPages.alwaysBubblesRow"
    const val HIGHLIGHT_SUBTASKS = "agentPages.highlightSubtasks"
    const val HIGHLIGHT_SUBTASKS_ROW = "agentPages.highlightSubtasksRow"
    fun sound(sound: CompletionSound) = "agentPages.sound.${sound.name}"
    const val MESSAGE_SOUND = "agentPages.messageSound"
    const val MESSAGE_SOUND_ROW = "agentPages.messageSoundRow"
    const val PICTURE = "agentPages.picture"
    const val CHANGE_PHOTO = "agentPages.changePhoto"
    const val NAME = "agentPages.name"
    const val REMOVE_PHOTO = "agentPages.removePhoto"
    const val STATUS = "agentPages.status"
}

/** A page under an agent connection's Settings: its bar on the page's own grey, as Settings' is. */
@Composable
internal fun AgentPage(title: String, onBack: () -> Unit, listModifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Screen(
        header = {
            AgentTopBar(
                tag = AgentPagesTags.BAR,
                container = HappyTheme.colors.surface,
                navigationIcon = { BackOrSidebarToggle { BarIconButton(Ionicon.ArrowBack, stringResource(R.string.common_back), onBack) } },
                title = { Text(title, style = MaterialTheme.typography.titleLarge, maxLines = 1) },
            )
        },
    ) {
        ItemList(listModifier) { content() }
    }
}

/**
 * The theme rows' library part, where the connection's server keeps the
 * person's themes (Happy Theme v1): its saved [themes] after Adaptive, Light
 * and Dark, [active] checked; picking one is [onPick]. [level] is what
 * decides this device's theme, which the section's footer names when it
 * isn't the general choice, and [onOnlyThisDevice] the "Only on this device"
 * switch (null without one: the install ID isn't read yet).
 */
@Immutable
class ThemeLibraryRows(
    val themes: List<CustomTheme>,
    val active: String?,
    val level: ThemeLevel,
    val onPick: (String) -> Unit,
    val onOnlyThisDevice: ((Boolean) -> Unit)?,
)

/**
 * A connection's look on this phone (iOS's `appearanceRows`): the theme,
 * Adaptive, Light or Dark with a check on the chosen one, then the server's
 * saved themes and "Only on this device" ([ThemeLibraryRows]); and, self-hosted only, Hide projects,
 * the desktop's own setting, which home follows here and Happy Desktop
 * there. Deliberately no renderer or layout choice. Then desktop's Group
 * tool calls, kept on this phone and on unless turned off, which its chats
 * follow ([com.slopus.happy.conversation.ToolSections]). Then Show
 * thinking (iOS's `thinkingShown`), kept on this phone and off unless turned
 * on: on, chats draw the agent's thinking, always open. Then desktop's
 * Completion sound (Always, When focused, Never), the connection's own
 * setting too, which the chime follows here ([com.slopus.happy.agent.CompletionWatch]).
 */
@Composable
fun AgentAppearanceScreen(
    theme: ThemePreference,
    onTheme: (ThemePreference) -> Unit,
    projectsHidden: Boolean,
    onProjectsHidden: (Boolean) -> Unit,
    onBack: () -> Unit,
    completionSound: CompletionSound = CompletionSound.Always,
    onCompletionSound: (CompletionSound) -> Unit = {},
    projectsAvailable: Boolean = true,
    toolCallsGrouped: Boolean = true,
    onToolCallsGrouped: (Boolean) -> Unit = {},
    subtasksHighlighted: Boolean = false,
    onSubtasksHighlighted: (Boolean) -> Unit = {},
    thinkingShown: Boolean = false,
    onThinkingShown: (Boolean) -> Unit = {},
    alwaysBubbles: Boolean = true,
    onAlwaysBubbles: (Boolean) -> Unit = {},
    /** Message sound, where the connection has channels and DMs; null where it has none, and no row. */
    messageSound: Boolean? = null,
    onMessageSound: (Boolean) -> Unit = {},
    /** Hide subtasks, where the server keeps it (§11); null where it doesn't, and no row. */
    subtasksHidden: Boolean? = null,
    onSubtasksHidden: (Boolean) -> Unit = {},
    /** Send read receipts, where the server keeps receipts (§5.4); null where it doesn't, and no row. */
    receiptsSent: Boolean? = null,
    onReceiptsSent: (Boolean) -> Unit = {},
    library: ThemeLibraryRows? = null,
) {
    val sections = agentAppearanceSections(theme, onTheme, projectsHidden, onProjectsHidden, completionSound, onCompletionSound, projectsAvailable, toolCallsGrouped, onToolCallsGrouped, subtasksHighlighted, onSubtasksHighlighted, thinkingShown, onThinkingShown, alwaysBubbles, onAlwaysBubbles, messageSound, onMessageSound, subtasksHidden, onSubtasksHidden, receiptsSent, onReceiptsSent, library)
    AgentPage(stringResource(R.string.settings_appearance), onBack) {
        for (section in sections) SettingsCard(section)
    }
}

/** Appearance's rows, which its page draws and Settings' search finds: see [AgentAppearanceScreen]. */
@Composable
fun agentAppearanceSections(
    theme: ThemePreference,
    onTheme: (ThemePreference) -> Unit,
    projectsHidden: Boolean,
    onProjectsHidden: (Boolean) -> Unit,
    completionSound: CompletionSound = CompletionSound.Always,
    onCompletionSound: (CompletionSound) -> Unit = {},
    projectsAvailable: Boolean = true,
    toolCallsGrouped: Boolean = true,
    onToolCallsGrouped: (Boolean) -> Unit = {},
    subtasksHighlighted: Boolean = false,
    onSubtasksHighlighted: (Boolean) -> Unit = {},
    thinkingShown: Boolean = false,
    onThinkingShown: (Boolean) -> Unit = {},
    alwaysBubbles: Boolean = true,
    onAlwaysBubbles: (Boolean) -> Unit = {},
    messageSound: Boolean? = null,
    onMessageSound: (Boolean) -> Unit = {},
    subtasksHidden: Boolean? = null,
    onSubtasksHidden: (Boolean) -> Unit = {},
    receiptsSent: Boolean? = null,
    onReceiptsSent: (Boolean) -> Unit = {},
    library: ThemeLibraryRows? = null,
): List<SettingsSection> = listOfNotNull(
    SettingsSection(
        listOf(
            ThemePreference.Adaptive to R.string.settings_appearance_theme_options_adaptive,
            ThemePreference.Light to R.string.settings_appearance_theme_options_light,
            ThemePreference.Dark to R.string.settings_appearance_theme_options_dark,
        ).map { (option, name) ->
            SettingsEntry(
                id = AgentPagesTags.theme(option),
                control = com.slopus.happy.analytics.Control.SettingTheme,
                title = stringResource(name),
                checked = option == theme && library?.active == null,
                chevron = false,
                onClick = { onTheme(option) },
            )
        } + library?.themes.orEmpty().map { saved ->
            SettingsEntry(
                id = AgentPagesTags.customTheme(saved.id),
                control = com.slopus.happy.analytics.Control.SettingTheme,
                title = saved.name,
                icon = { ThemeSwatch(saved) },
                checked = saved.id == library?.active,
                chevron = false,
                onClick = { library?.onPick?.invoke(saved.id) },
            )
        },
    ),
    library?.onOnlyThisDevice?.let { onOnly ->
        SettingsSection(
            listOf(
                SettingsEntry(
                    id = AgentPagesTags.THEME_ONLY_DEVICE_ROW,
                    title = stringResource(R.string.settings_appearance_theme_only_this_device),
                    toggle = library.level == ThemeLevel.Device,
                    onToggle = onOnly,
                    toggleTag = AgentPagesTags.THEME_ONLY_DEVICE,
                    chevron = false,
                ),
            ),
            footer = when (library.level) {
                ThemeLevel.Device -> stringResource(R.string.settings_appearance_theme_set_for_this_device)
                ThemeLevel.Android -> stringResource(R.string.settings_appearance_theme_set_for_android)
                ThemeLevel.Mobile -> stringResource(R.string.settings_appearance_theme_set_for_mobile)
                ThemeLevel.Default, ThemeLevel.Fallback -> null
            },
        )
    },
    SettingsSection(
        listOf(
            SettingsEntry(
                id = AgentPagesTags.HIDE_PROJECTS_ROW,
                control = com.slopus.happy.analytics.Control.SettingHideProjects,
                title = stringResource(R.string.settings_hide_projects),
                icon = { SettingsTile(Ionicon.FolderOutline, SettingsTiles.orange) },
                toggle = projectsHidden,
                onToggle = onProjectsHidden,
                toggleTag = AgentPagesTags.HIDE_PROJECTS,
                chevron = false,
            ),
        ),
        footer = stringResource(R.string.settings_hide_projects_footer),
    ).takeIf { projectsAvailable },
    // Synced through the person's user settings, on every device (§11).
    subtasksHidden?.let { hidden ->
        SettingsSection(
            listOf(
                SettingsEntry(
                    id = AgentPagesTags.HIDE_SUBTASKS_ROW,
                    title = stringResource(R.string.settings_hide_subtasks),
                    icon = { SettingsTile(Ionicon.GitBranchOutline, SettingsTiles.orange) },
                    toggle = hidden,
                    onToggle = onSubtasksHidden,
                    toggleTag = AgentPagesTags.HIDE_SUBTASKS,
                    chevron = false,
                ),
            ),
            footer = stringResource(R.string.settings_hide_subtasks_footer),
        )
    },
    // The person's own, synced through their user settings (§5.4).
    receiptsSent?.let { sent ->
        SettingsSection(
            listOf(
                SettingsEntry(
                    id = AgentPagesTags.SEND_RECEIPTS_ROW,
                    title = stringResource(R.string.receipts_send),
                    icon = { SettingsTile(Ionicon.CheckmarkDoneOutline, SettingsTiles.green) },
                    toggle = sent,
                    onToggle = onReceiptsSent,
                    toggleTag = AgentPagesTags.SEND_RECEIPTS,
                    chevron = false,
                ),
            ),
            footer = stringResource(R.string.receipts_send_footer),
        )
    },
    SettingsSection(
        listOf(
            SettingsEntry(
                id = AgentPagesTags.GROUP_TOOL_CALLS_ROW,
                control = com.slopus.happy.analytics.Control.SettingGroupToolCalls,
                title = stringResource(R.string.agent_settings_group_tool_calls),
                icon = { SettingsTile(Ionicon.LayersOutline, SettingsTiles.purple) },
                toggle = toolCallsGrouped,
                onToggle = onToolCallsGrouped,
                toggleTag = AgentPagesTags.GROUP_TOOL_CALLS,
                chevron = false,
            ),
        ),
        footer = stringResource(R.string.agent_settings_group_tool_calls_footer),
    ),
    SettingsSection(
        listOf(
            SettingsEntry(
                id = AgentPagesTags.SHOW_THINKING_ROW,
                control = com.slopus.happy.analytics.Control.SettingShowThinking,
                title = stringResource(R.string.agent_settings_show_thinking),
                icon = { SettingsTile(Ionicon.BulbOutline, SettingsTiles.orange) },
                toggle = thinkingShown,
                onToggle = onThinkingShown,
                toggleTag = AgentPagesTags.SHOW_THINKING,
                chevron = false,
            ),
        ),
        footer = stringResource(R.string.agent_settings_show_thinking_footer),
    ),
    SettingsSection(
        listOf(
            SettingsEntry(
                id = AgentPagesTags.ALWAYS_BUBBLES_ROW,
                control = com.slopus.happy.analytics.Control.SettingAlwaysBubbles,
                title = stringResource(R.string.agent_settings_always_bubbles),
                icon = { SettingsTile(Ionicon.ChatbubblesOutline, SettingsTiles.blue) },
                toggle = alwaysBubbles,
                onToggle = onAlwaysBubbles,
                toggleTag = AgentPagesTags.ALWAYS_BUBBLES,
                chevron = false,
            ),
        ),
        footer = stringResource(R.string.agent_settings_always_bubbles_footer),
    ),
    SettingsSection(
        listOf(
            SettingsEntry(
                id = AgentPagesTags.HIGHLIGHT_SUBTASKS_ROW,
                control = com.slopus.happy.analytics.Control.SettingHighlightSubtasks,
                title = stringResource(R.string.agent_settings_highlight_subtasks),
                icon = { SettingsTile(Ionicon.GitBranchOutline, SettingsTiles.blue) },
                toggle = subtasksHighlighted,
                onToggle = onSubtasksHighlighted,
                toggleTag = AgentPagesTags.HIGHLIGHT_SUBTASKS,
                chevron = false,
            ),
        ),
        footer = stringResource(R.string.agent_settings_highlight_subtasks_footer),
    ),
    SettingsSection(
        listOf(
            CompletionSound.Always to R.string.agent_settings_completion_sound_always,
            CompletionSound.Focused to R.string.agent_settings_completion_sound_focused,
            CompletionSound.Never to R.string.agent_settings_completion_sound_never,
        ).map { (option, name) ->
            SettingsEntry(
                id = AgentPagesTags.sound(option),
                title = stringResource(name),
                checked = option == completionSound,
                chevron = false,
                onClick = { onCompletionSound(option) },
            )
        },
        footer = stringResource(R.string.agent_settings_completion_sound_footer),
        title = stringResource(R.string.agent_settings_completion_sound),
    ),
    messageSound?.let { on ->
        SettingsSection(
            listOf(
                SettingsEntry(
                    id = AgentPagesTags.MESSAGE_SOUND_ROW,
                    title = stringResource(R.string.agent_settings_message_sound),
                    icon = { SettingsTile(Ionicon.ChatbubbleEllipsesOutline, SettingsTiles.blue) },
                    toggle = on,
                    control = com.slopus.happy.analytics.Control.SettingMessageSound,
                    onToggle = onMessageSound,
                    toggleTag = AgentPagesTags.MESSAGE_SOUND,
                    chevron = false,
                ),
            ),
            footer = stringResource(R.string.agent_settings_message_sound_footer),
        )
    },
)

/** ProfileLayout.swift. */
object AgentProfileSpec {
    val pictureTop = 16.dp
    val picture = 100.dp
    val buttonGap = 8.dp
    val buttonHeight = 32.dp
    val buttonPadding = 12.dp
    /** To the first card: 20 in all, [ItemGroup]'s 16 spacer included. */
    val cardsGap = 4.dp
}

/**
 * The person's own profile on a paired agent (iOS's ProfileViewController):
 * their picture (else the one the connection's id picks) 100 round and
 * centred 16 under the bar, "Change Photo" in the link colour 8 under it
 * (the system photo picker; a tap on the picture does the same), then the
 * name as a field in a card, saved when it is done (an empty one shows the
 * name again), their status or "Set a status" in the next ([onStatus]), and "Remove Photo" in a card of its own while there is a
 * picture. A change shows at once; a failure says so.
 */
@Composable
fun AgentProfileScreen(
    seed: String,
    state: AgentProfileState,
    photo: ImageBitmap?,
    onRename: (String) -> Unit,
    onChangePhoto: () -> Unit,
    onRemovePhoto: () -> Unit,
    onBack: () -> Unit,
    /** Opens the status editor; null where the server keeps no statuses, and none shows. */
    onStatus: (() -> Unit)? = null,
) {
    val colors = HappyTheme.colors
    val focus = LocalFocusManager.current
    var text by rememberSaveable(state.name) { mutableStateOf(state.name) }
    var editing by remember { mutableStateOf(false) }
    fun commit() {
        val name = text.trim()
        if (name.isEmpty() || name == state.name) text = state.name else onRename(name)
    }
    AgentPage(stringResource(R.string.settings_account_profile), onBack) {
        Column(Modifier.fillMaxWidth().padding(top = AgentProfileSpec.pictureTop, bottom = AgentProfileSpec.cardsGap), horizontalAlignment = Alignment.CenterHorizontally) {
            Box(
                Modifier
                    .size(AgentProfileSpec.picture)
                    .clip(CircleShape)
                    .clickable(role = Role.Button, onClick = onChangePhoto)
                    .testTag(AgentPagesTags.PICTURE),
            ) {
                if (photo != null) {
                    Image(photo, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.size(AgentProfileSpec.picture))
                } else {
                    Avatar(seed, AgentProfileSpec.picture)
                }
            }
            Box(
                Modifier
                    .padding(top = AgentProfileSpec.buttonGap)
                    .heightIn(min = AgentProfileSpec.buttonHeight)
                    .clip(RoundedCornerShape(8.dp))
                    .clickable(role = Role.Button, onClick = onChangePhoto)
                    .testTag(AgentPagesTags.CHANGE_PHOTO)
                    .padding(horizontal = AgentProfileSpec.buttonPadding),
                contentAlignment = Alignment.Center,
            ) {
                Text(stringResource(R.string.settings_change_photo), style = ItemSpec.title, color = colors.textLink)
            }
        }
        ItemGroup {
            BasicTextField(
                value = text,
                onValueChange = { text = it },
                singleLine = true,
                textStyle = ItemSpec.title.copy(color = colors.text),
                cursorBrush = SolidColor(colors.textLink),
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words, autoCorrectEnabled = false, imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { focus.clearFocus() }),
                modifier = Modifier
                    .fillMaxWidth()
                    .defaultMinSize(minHeight = ItemSpec.minHeight)
                    .onFocusChanged { if (editing && !it.isFocused) commit(); editing = it.isFocused }
                    .testTag(AgentPagesTags.NAME)
                    .padding(horizontal = ItemSpec.paddingHorizontal, vertical = ItemSpec.paddingVertical),
                decorationBox = { field ->
                    Box {
                        if (text.isEmpty()) Text(stringResource(R.string.settings_account_name), style = ItemSpec.title, color = colors.textSecondary)
                        field()
                    }
                },
            )
        }
        if (onStatus != null) ItemGroup {
            val status = state.status
            Item(
                title = status?.line ?: stringResource(R.string.presence_status_set),
                subtitle = if (status == null) null else stringResource(R.string.profile_status),
                onClick = onStatus,
                modifier = Modifier.testTag(AgentPagesTags.STATUS),
            )
        }
        if (state.hasPhoto) {
            ItemGroup {
                Item(
                    title = stringResource(R.string.settings_remove_photo),
                    destructive = true,
                    showChevron = false,
                    onClick = onRemovePhoto,
                    modifier = Modifier.testTag(AgentPagesTags.REMOVE_PHOTO),
                )
            }
        }
    }
}

@Composable
private fun AgentProfile(source: com.slopus.happy.agent.AgentProfileSource, seed: String, statuses: Boolean, onBack: () -> Unit) {
    val state by source.state.collectAsStateWithLifecycle()
    val photo = rememberPhoto(source.photo.collectAsStateWithLifecycle().value)
    // Every time it shows, not only when the agent says so.
    LaunchedEffect(source) { source.refresh() }
    val scope = rememberCoroutineScope()
    var alert by remember { mutableStateOf<Alert?>(null) }
    val ok = stringResource(R.string.common_ok)
    val couldNotSave = stringResource(R.string.settings_could_not_save_profile)
    val couldNotChange = stringResource(R.string.settings_could_not_change_photo)
    val couldNotRemove = stringResource(R.string.settings_could_not_remove_photo)
    fun attempt(title: String, action: com.slopus.happy.analytics.ConfigAction, block: suspend () -> Unit) {
        scope.launch {
            try {
                com.slopus.happy.analytics.configuring(action, block = block)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                alert = Alert(title, e.message ?: "", listOf(AlertButton(ok)))
            }
        }
    }
    val choosePhoto = rememberProfilePhotoPicker(
        onPicked = { jpeg -> attempt(couldNotChange, com.slopus.happy.analytics.ConfigAction.ProfilePhotoChange) { source.setPhoto(jpeg) } },
        onFailed = { e -> alert = Alert(couldNotChange, e.message ?: "", listOf(AlertButton(ok))) },
    )
    val couldNotSet = stringResource(R.string.presence_status_failed)
    var editing by rememberSaveable { mutableStateOf(false) }
    if (editing) com.slopus.happy.ui.presence.StatusEditor(
        state.status,
        onSave = { status -> com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.Save); attempt(couldNotSet, com.slopus.happy.analytics.ConfigAction.ProfileSave) { source.setStatus(status) } },
        onDismiss = { editing = false },
    )
    AgentProfileScreen(
        onStatus = if (statuses) ({ editing = true }) else null,
        seed = seed,
        state = state,
        photo = photo,
        onRename = { name -> com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.Save); attempt(couldNotSave, com.slopus.happy.analytics.ConfigAction.ProfileSave) { source.rename(name) } },
        onChangePhoto = { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.ProfileEditPhoto); choosePhoto() },
        onRemovePhoto = { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.Remove); attempt(couldNotRemove, com.slopus.happy.analytics.ConfigAction.ProfilePhotoChange) { source.removePhoto() } },
        onBack = onBack,
    )
    alert?.let { HappyAlert(it, onDismiss = { alert = null }) }
}

/**
 * The system photo picker for an avatar, wherever one is set (a profile, a
 * bot, a task, Space, channel or artifact, a new server): the pick opens in
 * the crop held square ([PhotoEditor], `locked` 1) for the person to choose
 * its square; what they chose goes up as a picture is sent
 * ([ProfilePhoto.encode]: at most 512 across, JPEG) to [onPicked]. [onFailed]
 * when it can't be read as an image. Closing the picker or the crop sets
 * nothing. Returns what opens it.
 */
@Composable
internal fun rememberProfilePhotoPicker(onPicked: (ByteArray) -> Unit, onFailed: (Exception) -> Unit): () -> Unit {
    val pick = rememberPhotoPickerFor({ _, jpeg -> onPicked(jpeg) }, onFailed)
    return { pick("") }
}

/**
 * [rememberProfilePhotoPicker] for one of many (a bot by its ID): what it
 * was opened for is kept across the activity's recreation and taken as the
 * pick comes back, before it is cropped, so a picture goes only where it
 * was picked for, however long cropping and preparing it take.
 */
@Composable
internal fun rememberPhotoPickerFor(onPicked: (target: String, ByteArray) -> Unit, onFailed: (Exception) -> Unit): (target: String) -> Unit {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val picked by rememberUpdatedState(onPicked)
    val failed by rememberUpdatedState(onFailed)
    var target by rememberSaveable { mutableStateOf<String?>(null) }
    // The pick in the crop: what it is for, and the photo once it is read.
    var cropping by remember { mutableStateOf<Pair<String, android.graphics.Bitmap?>?>(null) }
    var saving by remember { mutableStateOf(false) }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        val forTarget = target
        target = null
        if (uri == null || forTarget == null) return@rememberLauncherForActivityResult
        cropping = forTarget to null
        scope.launch {
            val photo = try {
                withContext(Dispatchers.IO) { ProfilePhoto.read({ context.contentResolver.openInputStream(uri) ?: throw java.io.IOException("Unreadable") }) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                cropping = null
                failed(e)
                return@launch
            }
            if (cropping?.first == forTarget) cropping = forTarget to photo
        }
    }
    cropping?.let { (forTarget, photo) ->
        com.slopus.happy.ui.photoedit.PhotoEditor(
            photo = photo,
            edit = null,
            mode = com.slopus.happy.ui.photoedit.PhotoEditMode.Crop,
            saving = saving,
            locked = 1f,
            onCancel = { if (!saving) cropping = null },
            onDone = { edit ->
                if (photo != null && !saving) {
                    saving = true
                    scope.launch {
                        val jpeg = try {
                            withContext(Dispatchers.Default) { ProfilePhoto.encode(com.slopus.happy.ui.photoedit.PhotoPainting.render(photo, edit)) }
                        } catch (e: CancellationException) {
                            throw e
                        } catch (e: Exception) {
                            failed(e)
                            null
                        } finally {
                            saving = false
                            cropping = null
                        }
                        if (jpeg != null) picked(forTarget, jpeg)
                    }
                }
            },
        )
    }
    return { forTarget ->
        target = forTarget
        picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
    }
}

/**
 * A saved theme's tile: its floor, with a disc of its accent on its main
 * panel, so a list of themes reads at a glance. 28, as a settings tile.
 */
@Composable
private fun ThemeSwatch(theme: CustomTheme) {
    val colors = remember(theme) { com.slopus.happy.ui.theme.ThemeRoleMap.themed(theme, theme.dark) }
    androidx.compose.foundation.layout.Box(
        Modifier.size(28.dp).clip(RoundedCornerShape(7.dp)).background(colors.grouped.background)
            .border(0.5.dp, HappyTheme.colors.divider, RoundedCornerShape(7.dp)),
        contentAlignment = androidx.compose.ui.Alignment.Center,
    ) {
        androidx.compose.foundation.layout.Box(
            Modifier.size(16.dp).clip(CircleShape).background(colors.surface),
            contentAlignment = androidx.compose.ui.Alignment.Center,
        ) {
            androidx.compose.foundation.layout.Box(Modifier.size(8.dp).clip(CircleShape).background(colors.textLink))
        }
    }
}
