package com.slopus.happy.analytics

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavController
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.RestoreManualRoute
import com.slopus.happy.ui.RestoreRoute
import com.slopus.happy.ui.ServerRoute
import com.slopus.happy.ui.SettingsRoute
import com.slopus.happy.ui.StartRoute
import com.slopus.happy.ui.artifacts.AgentArtifactsRoute
import com.slopus.happy.ui.artifacts.ArtifactRoute
import com.slopus.happy.ui.bots.BotSettingsRoute
import com.slopus.happy.ui.chat.SessionRoute
import com.slopus.happy.ui.connection.AgentAgentsRoute
import com.slopus.happy.ui.connection.AgentAppearanceRoute
import com.slopus.happy.ui.connection.AgentBillingRoute
import com.slopus.happy.ui.connection.BillingSubscriptionRoute
import com.slopus.happy.ui.connection.AgentDataStorageRoute
import com.slopus.happy.ui.connection.AgentProfileRoute
import com.slopus.happy.ui.connection.AgentSharingRoute
import com.slopus.happy.ui.connection.AgentUsageRoute
import com.slopus.happy.ui.connection.AgentVoiceRoute
import com.slopus.happy.ui.connection.CloudApiKeyRoute
import com.slopus.happy.ui.connection.CloudClaudeRoute
import com.slopus.happy.ui.connection.CloudComputeRoute
import com.slopus.happy.ui.connection.CloudComputerRoute
import com.slopus.happy.ui.connection.CloudCreateRoute
import com.slopus.happy.ui.connection.CloudCustomRoute
import com.slopus.happy.ui.connection.CloudEmailCodeRoute
import com.slopus.happy.ui.connection.CloudEmailRoute
import com.slopus.happy.ui.connection.CloudInstructionsRoute
import com.slopus.happy.ui.connection.CloudInviteRoute
import com.slopus.happy.ui.connection.CloudMembersRoute
import com.slopus.happy.ui.connection.CloudProvidersRoute
import com.slopus.happy.ui.connection.CloudPushSettingsRoute
import com.slopus.happy.ui.connection.CloudRoute
import com.slopus.happy.ui.connection.CloudSecretsRoute
import com.slopus.happy.ui.connection.CloudTeamRoute
import com.slopus.happy.ui.connection.CloudTeamsRoute
import com.slopus.happy.ui.connection.CloudWaitlistRoute
import com.slopus.happy.ui.connection.ConnectRoute
import com.slopus.happy.ui.connection.ConnectionDiagnosticsRoute
import com.slopus.happy.ui.connection.LegacyDataStorageRoute
import com.slopus.happy.ui.connection.MemberProfileRoute
import com.slopus.happy.ui.connection.PairingRoute
import com.slopus.happy.ui.connection.PolicyDocumentRoute
import com.slopus.happy.ui.connection.PrivacyRoute
import com.slopus.happy.ui.connection.ProviderAccountRoute
import com.slopus.happy.ui.connection.ProviderAccountsRoute
import com.slopus.happy.ui.connection.ComputerSignInRoute
import com.slopus.happy.ui.connection.ProviderSignInRoute
import com.slopus.happy.ui.connection.ProviderTokenRoute
import com.slopus.happy.ui.connection.ServerSignInRoute
import com.slopus.happy.ui.connection.SupportRoute
import com.slopus.happy.ui.conversation.ChiefOfStaffRoute
import com.slopus.happy.ui.conversation.ConversationRoute
import com.slopus.happy.ui.feed.AgentFeedRoute
import com.slopus.happy.ui.gates.ChatGateRoute
import com.slopus.happy.ui.gates.CloudOnboardingRoute
import com.slopus.happy.ui.machine.MachineRoute
import com.slopus.happy.ui.messaging.ChannelSettingsRoute
import com.slopus.happy.ui.migration.DesktopMigrationRoute
import com.slopus.happy.ui.monitor.SystemMonitorRoute
import com.slopus.happy.ui.onboarding.TroubleshootRoute
import com.slopus.happy.ui.plugins.PluginInstallationRoute
import com.slopus.happy.ui.plugins.PluginRoute
import com.slopus.happy.ui.plugins.PluginSetupRoute
import com.slopus.happy.ui.plugins.PluginsRoute
import com.slopus.happy.ui.policies.PluginPoliciesRoute
import com.slopus.happy.ui.policies.PoliciesRoute
import com.slopus.happy.ui.policies.PolicyRoute
import com.slopus.happy.ui.policies.ToolPoliciesRoute
import com.slopus.happy.ui.settings.AccountRoute
import com.slopus.happy.ui.settings.AgentsRoute
import com.slopus.happy.ui.settings.AppearanceRoute
import com.slopus.happy.ui.settings.BackupRoute
import com.slopus.happy.ui.settings.ChangelogRoute
import com.slopus.happy.ui.settings.LanguageRoute
import com.slopus.happy.ui.connection.CloudSetupRoute
import com.slopus.happy.ui.start.InstallDesktopNeutralRoute
import com.slopus.happy.ui.start.InstallDesktopRoute
import com.slopus.happy.ui.start.WelcomeSignInRoute
import com.slopus.happy.ui.start.ServerSetupRoute
import com.slopus.happy.ui.start.UnlockAccountRoute
import com.slopus.happy.ui.vaults.VaultFolderRoute
import com.slopus.happy.ui.vaults.VaultSettingsRoute

/**
 * `screen_viewed` for the stack's top page: told as a listed screen
 * becomes it, once per arrival. A page is its back stack entry, so a
 * recreated activity (whose entries keep their ids) or a return from the
 * background, which changes no page, tells nothing; the client drops the
 * same core screen again within five seconds ([Analytics.screenViewed]).
 * A page no screen names is [Analytics.elsewhere]; a step's page tells
 * its own arrival. Each
 * goes as the account its route names, else the one on screen. The same
 * listener tells [OnboardingSteps] which page is on top.
 */
@Composable
fun ScreenViewsEffect(graph: AppGraph, nav: NavController) {
    DisposableEffect(graph, nav) {
        val listener = NavController.OnDestinationChangedListener { controller, _, _ ->
            controller.currentBackStackEntry?.let { entry ->
                ScreenViews.arrived(graph, entry)
                OnboardingSteps.top(entry.id)
            }
        }
        nav.addOnDestinationChangedListener(listener)
        onDispose { nav.removeOnDestinationChangedListener(listener) }
    }
}

/**
 * A sheet or dialog [screen] while it is composed: `screen_viewed` as it
 * opens, as [account]'s (else the one on screen), and the place under it
 * arrived at again as it closes ([Analytics.overlay]). Not again after a
 * rotation, which neither opens nor closes it. [gate]: the setup step the
 * signup chat's card opened it for, which what is done on it carries.
 */
@Composable
fun OverlayShown(screen: Screen, account: (() -> AnalyticsAccount)? = null, gate: OnboardingGateId? = null) {
    var told by rememberSaveable { mutableStateOf(false) }
    val activity = androidx.activity.compose.LocalActivity.current
    DisposableEffect(Unit) {
        val overlay = if (told || Analytics.generation() == null) null else Analytics.overlay(screen, account?.invoke(), gate)
        told = true
        onDispose { if (activity?.isChangingConfigurations != true) overlay?.closed() }
    }
}

internal object ScreenViews {
    /** The last page told, by its entry's id: the same page is never an arrival again. */
    @Volatile private var last: String? = null

    /**
     * The setup step whose card in the signup chat opened the plugin pages
     * now over it: what is done on them is the step's. Null once the chat,
     * or home, is on top again.
     */
    @Volatile private var card: OnboardingGateId? = null

    /** Analytics went off: the last arrival is forgotten. */
    fun forget() {
        last = null
        card = null
    }

    /** The signup chat's card for [gate] is about to open a plugin page. */
    fun openingFromCard(gate: OnboardingGateId) {
        card = gate
    }

    fun arrived(graph: AppGraph, entry: NavBackStackEntry) {
        if (entry.destination.hasRoute<CloudRoute>() || entry.destination.hasRoute<HomeRoute>()) card = null
        // Arrivals are kept only while analytics is on.
        if (entry.id == last || Analytics.generation() == null) return
        last = entry.id
        // An onboarding step's page tells its own arrival ([OnboardingStepShown]), a walk its gates ([OnboardingWalks]).
        if (steps.any { entry.destination.hasRoute(it) }) return
        val (event, connectionId) = of(graph, entry) ?: return Analytics.elsewhere()
        Analytics.screenViewed(event, connectionId?.let(graph::analyticsAccount), gate(entry))
    }

    /** The setup step the signup chat's card opened [entry] for; null for a page opened from anywhere else. */
    private fun gate(entry: NavBackStackEntry): OnboardingGateId? {
        val destination = entry.destination
        return when {
            destination.hasRoute<ChatGateRoute>() -> ChatStep.of(entry.toRoute<ChatGateRoute>().gateId).gate
            destination.hasRoute<ComputerSignInRoute>() -> OnboardingGateId.Computer.takeIf { entry.toRoute<ComputerSignInRoute>().chat }
            destination.hasRoute<PluginsRoute>() || destination.hasRoute<PluginRoute>() ||
                destination.hasRoute<PluginInstallationRoute>() || destination.hasRoute<PluginSetupRoute>() -> card
            else -> null
        }
    }

    /** The pages that are onboarding steps or a server's walk, not screens. */
    private val steps = listOf(
        StartRoute::class, ServerSetupRoute::class, InstallDesktopRoute::class, InstallDesktopNeutralRoute::class, WelcomeSignInRoute::class,
        CloudRoute::class, CloudSetupRoute::class, CloudEmailRoute::class, CloudEmailCodeRoute::class,
        CloudCreateRoute::class, CloudWaitlistRoute::class, ServerSignInRoute::class, CloudInviteRoute::class,
        CloudOnboardingRoute::class, RestoreRoute::class, RestoreManualRoute::class, ServerRoute::class,
    )

    /** [entry]'s screen and the connection its route names, if it is one `screen_viewed` lists. */
    private fun of(graph: AppGraph, entry: NavBackStackEntry): Pair<AnalyticsEvent.ScreenViewed, String?>? {
        val destination = entry.destination
        val connectionId = entry.arguments?.getString("connectionId")
        fun screen(screen: Screen) = AnalyticsEvent.ScreenViewed(screen) to connectionId
        return when {
            destination.hasRoute<HomeRoute>() -> screen(Screen.Home)
            destination.hasRoute<ConversationRoute>() -> {
                val route = entry.toRoute<ConversationRoute>()
                // A new chat becomes a task.
                val kind = route.agentId?.let { agentId -> graph.agentSessions.running(route.connectionId)?.let { ChatAddress.of(it.catalog.value, agentId).kind } }
                AnalyticsEvent.ScreenViewed(Screen.Conversation, conversationKind = kind ?: ConversationKind.Task) to route.connectionId
            }
            destination.hasRoute<ChiefOfStaffRoute>() ->
                AnalyticsEvent.ScreenViewed(Screen.Conversation, conversationKind = ConversationKind.ChiefOfStaff) to connectionId
            // A Happy CLI session.
            destination.hasRoute<SessionRoute>() -> AnalyticsEvent.ScreenViewed(Screen.Conversation, conversationKind = ConversationKind.Session) to null
            destination.hasRoute<AgentFeedRoute>() -> screen(Screen.Activity)
            destination.hasRoute<AgentArtifactsRoute>() -> screen(Screen.Artifacts)
            destination.hasRoute<ArtifactRoute>() -> {
                val route = entry.toRoute<ArtifactRoute>()
                val type = route.type.ifEmpty {
                    graph.agentSessions.running(route.connectionId)?.artifacts?.state?.value?.items?.firstOrNull { it.id == route.artifactId }?.type.orEmpty()
                }
                AnalyticsEvent.ScreenViewed(Screen.Artifact, artifactType = ArtifactType.of(type)) to route.connectionId
            }
            destination.hasRoute<VaultFolderRoute>() -> screen(Screen.Vault)
            else -> settingsScreen(entry)?.let(::screen)
        }
    }

    /** An accounts, Settings or configuration page's screen; null for a page no screen names. */
    fun settingsScreen(entry: NavBackStackEntry): Screen? {
        val destination = entry.destination
        return when {
            destination.hasRoute<ConnectRoute>() -> Screen.AccountAdd
            destination.hasRoute<SettingsRoute>() -> Screen.Settings
            destination.hasRoute<AccountRoute>() -> Screen.SettingsAccount
            destination.hasRoute<BackupRoute>() -> Screen.SettingsBackup
            destination.hasRoute<AppearanceRoute>() || destination.hasRoute<AgentAppearanceRoute>() -> Screen.SettingsAppearance
            destination.hasRoute<LanguageRoute>() -> Screen.SettingsLanguage
            destination.hasRoute<AgentsRoute>() || destination.hasRoute<AgentAgentsRoute>() -> Screen.SettingsAgents
            destination.hasRoute<ChangelogRoute>() -> Screen.SettingsChangelog
            destination.hasRoute<AgentProfileRoute>() -> Screen.SettingsProfile
            destination.hasRoute<AgentBillingRoute>() || destination.hasRoute<BillingSubscriptionRoute>() -> Screen.SettingsBilling
            destination.hasRoute<AgentDataStorageRoute>() || destination.hasRoute<LegacyDataStorageRoute>() -> Screen.SettingsDataStorage
            destination.hasRoute<AgentSharingRoute>() -> Screen.SettingsSharing
            destination.hasRoute<AgentUsageRoute>() -> Screen.SettingsUsage
            destination.hasRoute<AgentVoiceRoute>() -> Screen.SettingsVoice
            destination.hasRoute<SupportRoute>() -> Screen.SettingsSupport
            destination.hasRoute<PrivacyRoute>() -> Screen.SettingsPrivacy
            destination.hasRoute<CloudPushSettingsRoute>() -> Screen.SettingsNotifications
            destination.hasRoute<CloudInstructionsRoute>() -> Screen.SettingsInstructions
            destination.hasRoute<CloudSecretsRoute>() -> Screen.SettingsSecrets
            destination.hasRoute<PoliciesRoute>() || destination.hasRoute<PolicyRoute>() ||
                destination.hasRoute<PluginPoliciesRoute>() || destination.hasRoute<ToolPoliciesRoute>() -> Screen.SettingsPolicies
            destination.hasRoute<SystemMonitorRoute>() -> Screen.SettingsSystemMonitor
            destination.hasRoute<PolicyDocumentRoute>() ->
                if (entry.toRoute<PolicyDocumentRoute>().document == com.slopus.happy.agent.PolicyDocument.Instructions.id) Screen.SettingsInstructions
                else Screen.SettingsSecurityPolicy
            destination.hasRoute<CloudMembersRoute>() -> Screen.TeamMembers
            destination.hasRoute<MemberProfileRoute>() -> Screen.MemberProfile
            destination.hasRoute<CloudTeamsRoute>() -> Screen.Teams
            destination.hasRoute<CloudTeamRoute>() -> Screen.Team
            destination.hasRoute<CloudComputeRoute>() -> Screen.Computers
            destination.hasRoute<CloudComputerRoute>() -> Screen.Computer
            destination.hasRoute<MachineRoute>() -> Screen.Machine
            destination.hasRoute<CloudProvidersRoute>() -> if (entry.toRoute<CloudProvidersRoute>().choose) Screen.ProviderAdd else Screen.ModelProviders
            destination.hasRoute<CloudClaudeRoute>() -> Screen.ProviderSubscription
            destination.hasRoute<CloudApiKeyRoute>() || destination.hasRoute<ProviderTokenRoute>() -> Screen.ProviderApiKey
            destination.hasRoute<CloudCustomRoute>() -> Screen.ProviderCustom
            destination.hasRoute<ProviderAccountsRoute>() -> Screen.ProviderAccounts
            destination.hasRoute<ProviderAccountRoute>() -> Screen.ProviderAccount
            destination.hasRoute<ProviderSignInRoute>() -> Screen.ProviderSignIn
            destination.hasRoute<PluginsRoute>() -> Screen.Plugins
            destination.hasRoute<PluginRoute>() -> Screen.Plugin
            destination.hasRoute<PluginInstallationRoute>() -> Screen.PluginInstallation
            destination.hasRoute<PluginSetupRoute>() -> Screen.PluginConfigure
            destination.hasRoute<BotSettingsRoute>() -> Screen.BotSettings
            destination.hasRoute<ChannelSettingsRoute>() -> Screen.ChannelSettings
            destination.hasRoute<VaultSettingsRoute>() -> Screen.VaultSettings
            destination.hasRoute<ConnectionDiagnosticsRoute>() -> Screen.ConnectionDiagnostics
            destination.hasRoute<TroubleshootRoute>() -> Screen.Troubleshoot
            destination.hasRoute<PairingRoute>() -> Screen.PairingConfirm
            // From the signup chat's computer card, the same check of what both show; from anywhere else, no listed screen.
            destination.hasRoute<ComputerSignInRoute>() -> Screen.PairingConfirm.takeIf { entry.toRoute<ComputerSignInRoute>().chat }
            // A gate's own page opened from the signup chat's card.
            destination.hasRoute<ChatGateRoute>() -> when (ChatStep.of(entry.toRoute<ChatGateRoute>().gateId)) {
                ChatStep.PaymentMethod -> Screen.PaymentMethodAdd
                ChatStep.Payment -> Screen.CreditPurchase
                ChatStep.Profile -> Screen.SettingsProfile
                else -> null
            }
            destination.hasRoute<UnlockAccountRoute>() -> Screen.UnlockAccount
            destination.hasRoute<DesktopMigrationRoute>() -> Screen.DesktopMigration
            else -> null
        }
    }
}
