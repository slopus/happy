package com.slopus.happy.ui

import com.slopus.happy.ui.connection.panelKey
import com.slopus.happy.ui.spaces.openSpace
import androidx.annotation.StringRes
import com.slopus.happy.analytics.AnalyticsReasons
import com.slopus.happy.connection.OnboardingPlace
import com.slopus.happy.connection.PairingStart
import com.slopus.happy.analytics.SignInError
import com.slopus.happy.analytics.SignInMethod
import com.slopus.happy.ui.todos.todoRoutes

import com.slopus.happy.ui.connection.openAgentSettingsRow
import com.slopus.happy.ui.connection.openNamedCloudServer
import com.slopus.happy.ui.connection.continueCloudWaitlist
import com.slopus.happy.ui.connection.ServerSignInRoute
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.ServerAccess
import com.slopus.happy.ui.home.LocalHomeAnnouncements
import com.slopus.happy.ui.home.waitlistAnnouncement
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.ui.graphics.Color
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import androidx.navigation.compose.rememberNavController
import androidx.navigation.compose.currentBackStackEntryAsState
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.OpenAccount
import com.slopus.happy.ui.components.LocalOverlays
import com.slopus.happy.ui.components.Overlays
import com.slopus.happy.ui.components.ProvideRowReveal
import com.slopus.happy.ui.home.LegacyHome
import com.slopus.happy.ui.settings.AccountSettings
import androidx.compose.runtime.saveable.listSaver
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavGraph
import androidx.navigation.toRoute
import com.slopus.happy.push.PushRegistrationEffect
import com.slopus.happy.ui.call.OfferHost
import com.slopus.happy.ui.artifacts.AgentArtifactsRoute
import com.slopus.happy.ui.feed.AgentFeedRoute
import com.slopus.happy.ui.artifacts.openBrowser
import com.slopus.happy.ui.artifacts.computerName
import com.slopus.happy.ui.artifacts.openArtifact
import com.slopus.happy.ui.browser.LinkOpener
import com.slopus.happy.ui.browser.ProvideLinks
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import com.slopus.happy.ui.chat.SessionRoute
import com.slopus.happy.ui.chat.chatRoutes
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.connect.DeepLinkEffect
import com.slopus.happy.ui.connection.AgentHome
import com.slopus.happy.ui.surfaces.openSurface
import com.slopus.happy.ui.connect.LocalAddFlow
import com.slopus.happy.ui.connect.LocalAgentPairing
import com.slopus.happy.ui.connection.LocalServerSignIn
import com.slopus.happy.ui.connection.LocalHappyLinks
import com.slopus.happy.ui.connection.rememberHappyLinks
import com.slopus.happy.ui.connection.signInToServer
import com.slopus.happy.ui.connection.signInToServerAgain
import com.slopus.happy.ui.connection.SessionEndedEffect
import com.slopus.happy.connection.ServerInvite
import com.slopus.happy.ui.connect.rememberAddFlow
import com.slopus.happy.ui.tablet.TabletShell
import com.slopus.happy.ui.tablet.MainPanel
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.ui.tablet.MainPanelKey
import com.slopus.happy.ui.messaging.openChannel
import com.slopus.happy.ui.tablet.MainPanelOpener
import com.slopus.happy.ui.tablet.MainPanelPlaceholder
import com.slopus.happy.ui.home.LocalHomeInSidebar
import com.slopus.happy.ui.call.CallFrame
import com.slopus.happy.ui.call.CallScreenEffect
import com.slopus.happy.ui.connect.connectRoutes
import com.slopus.happy.ui.files.filesRoutes
import com.slopus.happy.ui.home.homeRoutes
import com.slopus.happy.ui.onboarding.RestoreManualScreen
import com.slopus.happy.ui.onboarding.TroubleshootRoute
import com.slopus.happy.ui.machine.MachineRoute
import com.slopus.happy.ui.onboarding.onboardingRoutes
import com.slopus.happy.ui.connection.connectAgent
import com.slopus.happy.ui.connection.agentConnectionRoutes
import com.slopus.happy.ui.connection.agentHomeRoutes
import com.slopus.happy.ui.connection.StoreLinkHost
import com.slopus.happy.ui.connection.StoreLinkQuestion
import com.slopus.happy.ui.connection.retired
import com.slopus.happy.ui.conversation.composeConversation
import com.slopus.happy.ui.conversation.openNewTab
import com.slopus.happy.ui.conversation.openChiefOfStaff
import com.slopus.happy.ui.conversation.openMessage
import com.slopus.happy.ui.conversation.conversationRoutes
import com.slopus.happy.ui.share.shareRoutes
import com.slopus.happy.ui.share.takesShares
import com.slopus.happy.ui.conversation.openConversation
import com.slopus.happy.ui.session.SessionInfoRoute
import com.slopus.happy.ui.start.Computer
import com.slopus.happy.ui.start.ComputerRoute
import com.slopus.happy.ui.start.InstallDesktopNeutralRoute
import com.slopus.happy.ui.start.InstallDesktopRoute
import com.slopus.happy.ui.start.Landing
import com.slopus.happy.ui.start.LocalLeavesLanding
import com.slopus.happy.ui.start.ServerSetupRoute
import com.slopus.happy.ui.start.ServersRoute
import com.slopus.happy.ui.start.Start
import com.slopus.happy.ui.start.WelcomeSignInRoute
import com.slopus.happy.ui.start.becameServers
import com.slopus.happy.ui.start.cuttingToFirst
import com.slopus.happy.ui.start.pages
import com.slopus.happy.ui.start.UnlockAccount
import com.slopus.happy.ui.start.UnlockAccountRoute
import com.slopus.happy.ui.start.UnlockFailed
import com.slopus.happy.ui.server.ServerScreen
import com.slopus.happy.ui.settings.LocalizedContent
import com.slopus.happy.ui.components.avatar.LocalAnimatedAvatars
import com.slopus.happy.ui.home.ProvideAvatarSettings
import com.slopus.happy.ui.settings.settingsRoutes
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable

@Serializable data object StartRoute
@Serializable data object ServerRoute
@Serializable data object RestoreRoute
@Serializable data object RestoreManualRoute
@Serializable data object HomeRoute
/** Settings, of whichever account is open; [reveal]: the row home's search found there ([ProvideRowReveal]). */
@Serializable data class SettingsRoute(val reveal: String? = null)

/**
 * The whole UI. Signed out and signed in are separate back stacks: when the
 * account changes the stack is replaced, as happy-app's `router.dismissTo('/')`
 * after login and its reload after logout do. A switch made in Settings
 * ([AccountSwitcher]) keeps the stack, Settings over home, and both show the
 * new account: home and Settings follow [AppGraph.openAccount].
 */
@Composable
fun HappyApp(
    graph: AppGraph,
    onNavigationReady: (NavHostController) -> Unit = {},
    onDarkThemeChange: (Boolean) -> Unit = {},
    onWindowBackground: (Color) -> Unit = {},
) {
    val theme by graph.theme.resolution.collectAsStateWithLifecycle()
    val locale by graph.language.locale.collectAsStateWithLifecycle()
    val settings by graph.settings.settings.collectAsStateWithLifecycle()
    val animatedAvatars by graph.liveAvatars.enabled.collectAsStateWithLifecycle()
    val subtasksHighlighted by graph.subtasksHighlighted.enabled.collectAsStateWithLifecycle()

    // Avatar.tsx reads the avatar settings everywhere: the chat header and Settings as well as Home.
    LocalizedContent(locale) { HappyTheme(preference = theme.preference, custom = theme.theme) { ProvideAvatarSettings(settings) { CompositionLocalProvider(LocalAnimatedAvatars provides animatedAvatars, com.slopus.happy.ui.connection.LocalSubtasksHighlighted provides subtasksHighlighted) {
        val dark = HappyTheme.colors.dark
        val window = HappyTheme.colors.grouped.background
        // In the frame that composes it, before that frame is drawn: the window's colour is the theme's from the first frame.
        SideEffect {
            onDarkThemeChange(dark)
            onWindowBackground(window)
        }

        com.slopus.happy.ui.widgets.HoldsWidgetPages()

        val open by graph.openAccount.collectAsStateWithLifecycle()
        val agent = (open as? OpenAccount.Agent)?.id
        val signedIn = open is OpenAccount.Happy
        val dissolve = remember { Dissolve() }
        val scope = rememberCoroutineScope()
        val switcher = remember(graph) { AccountSwitcher(graph, scope, dissolve) }
        // Every menu, sheet and dialog up, so a link from outside can put them away first.
        val overlays = remember { Overlays() }
        val shown = remember { arrayOfNulls<NavHostController>(1) }
        val stack = rememberStackGeneration(graph, open, { shown[0] }) { switcher.keepsSettings && open != OpenAccount.None && shown[0]?.isSettingsOverHome() == true }
        // The app's offer sheets: voice's, Support us.
        OfferHost(graph.offers)
        // The voice call's bar, when one shows, pushes everything down (ui/call/CallFrame).
        CallFrame(graph.calls) {
        DissolveBox(dissolve) { CompositionLocalProvider(LocalAccountSwitcher provides switcher, LocalOverlays provides overlays) {
        // Which server gets the subscription's credits (StoreLinkQuestion below, Support Happy).
        StoreLinkHost(graph.storeLink)
        // Each account has its own back stack, replaced when another opens (but not from Settings).
        key(stack) {
            val nav = rememberNavController()
            shown[0] = nav
            SideEffect { onNavigationReady(nav) }
            com.slopus.happy.analytics.ScreenViewsEffect(graph, nav)
            val openSession = { id: String -> nav.navigate(SessionRoute(id)) }
            val troubleshoot = { nav.navigate(TroubleshootRoute) }
            val connectAgent = remember(nav) { { code: String, start: PairingStart -> nav.connectAgent(graph, code, start) } }
            val signInToServer = remember(nav) { { invite: ServerInvite -> nav.signInToServer(graph, invite) } }
            // Happy URLs (edge SSO §7): external ones only on their own installation's connection.
            val happyLinks = rememberHappyLinks(graph, nav, agent)
            // The one share sheet every Share in this stack opens (ui/shares/ShareSheet).
            val shareSheet = com.slopus.happy.ui.shares.rememberShareSheet(graph, agent, nav)
            // Every scanner, signed in or out, sends happy://direct? codes here.
            val connections by graph.agentConnections.accounts.collectAsStateWithLifecycle()
            val openSpaces = com.slopus.happy.ui.spaces.rememberOpenedSpaces(graph, nav, connections.firstOrNull { it.id == agent })
            // Connect (the account menu's, Settings' Add) and a link to the Happy account's servers: where the phone stands, read first.
            val moves = rememberCoroutineScope()
            val landing = remember(graph, nav) { Landing(graph, nav, moves, overlays) }
            val leavesLanding = remember(landing) { landing::leave }
            // This stack's account: one taken away with its account never sees the next.
            val stackOpen by rememberUpdatedState(open)
            CompositionLocalProvider(LocalLeavesLanding provides leavesLanding, LocalAgentPairing provides connectAgent, LocalServerSignIn provides signInToServer, LocalHappyLinks provides happyLinks, com.slopus.happy.ui.shares.LocalShareSheet provides shareSheet,
                com.slopus.happy.ui.spaces.LocalOpenedSpaces provides openSpaces) {
              // Add (the first screen's Connect, the account menu's Add): scan, then route the code.
              val serverUrl by graph.serverConfig.url.collectAsStateWithLifecycle()
              val add = rememberAddFlow(
                  graph,
                  onRestore = { nav.navigate(RestoreRoute) },
                  onServer = { nav.navigate(ServerRoute) },
                  serverLabel = remember(serverUrl) { graph.serverConfig.customHostLabel },
              )
              add.scanSwitch = com.slopus.happy.ui.connect.rememberScanSwitch(graph, nav)
              // The account menu's waitlist row: that server's waitlist page over home, with its ✕.
              val openWaitlist: (String) -> Unit = remember(nav) { { id -> nav.navigate(com.slopus.happy.ui.connection.CloudWaitlistRoute(id, closes = true)) { launchSingleTop = true } } }
              CompositionLocalProvider(LocalAddFlow provides add, com.slopus.happy.ui.connection.LocalConnect provides landing::add, com.slopus.happy.ui.connection.LocalCloudWaitlist provides openWaitlist) {
                // Links: through the open agent connection in its browser, or as ever on a Happy account.
                ProvideLinks(rememberLinks(graph, nav, agent)) {
                val announcements = connections.filter { it.waitlistNotice && it.access == ServerAccess.Active && !it.sessionEnded }.mapNotNull { account ->
                    val handle = HappyCloud.handle(account.server) ?: return@mapNotNull null
                    waitlistAnnouncement(account.id, handle, open = { nav.continueCloudWaitlist(graph, account) }, dismiss = {
                        scope.launch { graph.agentConnections.dismissWaitlistNotice(account.id) }
                    })
                }
                val opened = connections.firstOrNull { it.id == agent }
                val needsProfile = opened?.needsKeptCloudProfile == true
                LaunchedEffect(nav, agent, needsProfile) {
                    val account = opened ?: return@LaunchedEffect
                    if (needsProfile) {
                        nav.currentBackStackEntryFlow.first { it.destination.hasRoute<HomeRoute>() }
                        val server = account.server ?: return@LaunchedEffect
                        graph.startServerSignIn(server, replacing = account.id, resumeWaitlist = true)
                        nav.navigate(ServerSignInRoute) { launchSingleTop = true }
                    } else if (!needsProfile && account.waitlistNotice) {
                        graph.agentConnections.dismissWaitlistNotice(account.id)
                    }
                }
                // The account's home, sending what it opens through [go]: the stack's own pushes on its page, the
                // main panel's new root from the tablet's sidebar. A switch made in Settings changes the covered home too.
                val home: @Composable (MainPanelOpener) -> Unit = { go ->
                    // Retained Home (including the tablet sidebar) can still be composed under another screen.
                    val entry by nav.currentBackStackEntryAsState()
                    val homeAnnouncements = announcements.takeIf { entry?.destination?.hasRoute<HomeRoute>() == true }.orEmpty()
                    val uriHandler = LocalUriHandler.current
                    CompositionLocalProvider(LocalHomeAnnouncements provides homeAnnouncements) { key(open.key) {
                        when (val account = open) {
                            is OpenAccount.Agent -> AgentHome(
                                graph,
                                account.id,
                                onOpenConversation = { agentId ->
                                    // With a mention of the person waiting, it opens on the oldest, lit (§3).
                                    val mention = graph.agentSessions.session(account.id)?.mentionIn(agentId)
                                    go.open(MainPanelKey.conversation(agentId)) {
                                        if (mention != null) nav.openMessage(account.id, mention) else nav.openConversation(account.id, agentId)
                                    }
                                },
                                onCompose = { go.open(null) { nav.openNewTab(account.id) } },
                                onComposeWithPicture = { go.open(null) { nav.composeConversation(account.id, attach = true) } },
                                onSettings = { go.open(MainPanelKey.SETTINGS) { nav.navigate(SettingsRoute()) } },
                                onSettingsRow = { row -> go.open(null) { nav.openAgentSettingsRow(account.id, row) } },
                                onOpenArtifacts = { go.open(MainPanelKey.ARTIFACTS) { nav.navigate(AgentArtifactsRoute(account.id)) } },
                                onOpenSpaces = { go.open(MainPanelKey.ARTIFACTS) { nav.navigate(AgentArtifactsRoute(account.id, spaces = true)) } },
                                onOpenSpace = { id, preview -> nav.openSpace(com.slopus.happy.ui.spaces.SpaceRoute(account.id, id, preview)) },
                                onOpenSurface = { go.open(MainPanelKey.surface(it.id)) { nav.openSurface(graph, account.id, it.id) } },
                                onOpenPlugins = { go.open(MainPanelKey.PLUGINS) { nav.navigate(com.slopus.happy.ui.plugins.PluginsRoute(account.id)) } },
                                onOpenPipelines = { go.open(MainPanelKey.PIPELINES) { nav.navigate(com.slopus.happy.ui.pipelines.PipelinesRoute(account.id)) } },
                                onOpenArtifact = { go.open(null) { nav.openArtifact(account.id, it) } },
                                onOpenFeed = { go.open(MainPanelKey.FEED) { nav.navigate(AgentFeedRoute(account.id)) } },
                                onOpenInbox = { go.open(MainPanelKey.INBOX) { nav.navigate(com.slopus.happy.ui.inbox.InboxRoute(account.id)) } },
                                onOpenMessage = { link ->
                                    val key = when (val at = link.conversation) {
                                        is com.slopus.happy.agent.HappyLink.MessagePlace.Agent -> MainPanelKey.conversation(at.agentId)
                                        is com.slopus.happy.agent.HappyLink.MessagePlace.Channel -> MainPanelKey.channel(at.channelId)
                                    }
                                    // The conversation already the tablet's root isn't opened again: it is handed the message in place.
                                    var navigated = false
                                    go.open(key) {
                                        navigated = true
                                        nav.openMessage(account.id, link)
                                    }
                                    if (!navigated) nav.openMessage(account.id, link)
                                },
                                onOpenVaultItem = { vaultId, itemId, folder, name ->
                                    // On a local daemon the vault, a Surface, takes its place in the list, as desktop's `onVaultItemOpen` does.
                                    graph.agentSessions.session(account.id)?.let { session -> if (!session.client.cloud && session.surfaces.value.loaded) session.joinSurface(vaultId) }
                                    go.open(null) {
                                        nav.navigate(
                                            if (folder) com.slopus.happy.ui.vaults.VaultFolderRoute(account.id, vaultId, itemId, name)
                                            else com.slopus.happy.ui.vaults.VaultFileRoute(account.id, vaultId, itemId, name = graph.agentSessions.session(account.id)?.vaults?.routes?.shown(name) ?: name),
                                        )
                                    }
                                },
                                onSignIn = { server -> go.open(null) { nav.signInToServerAgain(graph, server, replacing = account.id) } },
                                onOpenPerson = { userId -> go.open(null) { nav.navigate(com.slopus.happy.ui.connection.MemberProfileRoute(account.id, userId)) } },
                                onAskChief = { prefix -> go.open(null) { nav.openChiefOfStaff(account.id, prefix) } },
                                onOpenAutomations = { go.open(MainPanelKey.AUTOMATIONS) { nav.navigate(com.slopus.happy.ui.automations.AutomationsRoute(account.id)) } },
                                onOpenWidgets = { focus -> go.open(MainPanelKey.WIDGETS) { nav.navigate(com.slopus.happy.ui.widgets.WidgetsRoute(account.id, focus)) } },
                                onOpenTeamPage = { row ->
                                    // A web page opens as any link to one does.
                                    ((row as? AgentFeedRow.Link)?.link as? com.slopus.happy.links.PlaceLink.Web)?.let { uriHandler.openUri(it.url) }
                                    agentPlaceRoute(account.id, row)?.let { route -> go.open(row.panelKey()) { nav.navigate(route) } }
                                },
                                widgetHost = { session -> com.slopus.happy.ui.conversation.rememberWidgetHost(graph, session, nav, account.id, go = go) },
                                messaging = com.slopus.happy.ui.messaging.MessagingHomeNavigation(
                                    onOpen = { channelId ->
                                        val mention = graph.agentSessions.session(account.id)?.takeIf { it.client.conversationFeatures.value.messageWindow }
                                            ?.messaging?.list?.value?.get(channelId)?.read?.takeIf { it.mentions > 0 }?.firstMentionId
                                        go.open(MainPanelKey.channel(channelId)) { nav.openChannel(account.id, channelId, mention) }
                                    },
                                    onCreate = { go.open(null) { nav.navigate(com.slopus.happy.ui.messaging.CreateChannelRoute(account.id)) } },
                                    onBrowse = { go.open(null) { nav.navigate(com.slopus.happy.ui.messaging.BrowseChannelsRoute(account.id)) } },
                                    onNewDm = { go.open(null) { nav.navigate(com.slopus.happy.ui.messaging.NewDirectMessageRoute(account.id)) } },
                                ),
                            )
                            is OpenAccount.Happy -> LegacyHome(graph, nav, onOpenSession = openSession, onTroubleshoot = troubleshoot, go = go)
                            OpenAccount.None -> Unit
                        }
                    } }
                }
                // The tablet shell (home in a sidebar beside the stack) or, on a phone, just the stack.
                // An agent connection's drawer on a phone: Home, its places and Settings, each the stack's new root.
                // A Happy account's has no places: Home and Settings.
                val drawer: (@Composable (MainPanel, () -> Unit) -> Unit)? = if (agent != null) {
                    { panel, close ->
                        com.slopus.happy.ui.connection.AgentDrawerHost(graph, agent, nav, panel, close, route = { row -> agentPlaceRoute(agent, row) }, onSettings = { nav.navigate(SettingsRoute()) })
                    }
                } else if (open is OpenAccount.Happy) {
                    { panel, close -> com.slopus.happy.ui.connection.HappyDrawerHost(graph, nav, panel, close, onSettings = { nav.navigate(SettingsRoute()) }) }
                } else {
                    null
                }
                // A server whose home waits for a computer's setup (AgentSession.awaitComputerSetup) has no onboarding here
                // meanwhile: no steps over home, no cover, and nothing completed from this phone. It comes with home.
                val onboarding = com.slopus.happy.ui.gates.rememberCloudOnboarding(graph, agent.takeUnless { needsProfile || opened?.awaitsSetup == true })
                val widths = remember(graph) { com.slopus.happy.ui.layout.PanelWidths(graph.localSettings.values, graph.localSettings::change) }
                CompositionLocalProvider(com.slopus.happy.ui.layout.LocalPanelWidths provides widths) {
                TabletShell(graph, nav, hasHome = open != OpenAccount.None, sidebar = home, drawer = drawer) {
                    // Inside the shell: on the split, what the call opens is the main panel's new root.
                    CallScreenEffect(graph.calls, nav, open)
                    // Agents act on this stack once its home may show ([com.slopus.happy.ui.share.ShareEffect] waits for the same).
                    val steps = onboarding?.onboarding?.flow?.collectAsStateWithLifecycle()?.value
                    com.slopus.happy.ui.clienttools.ClientToolsEffect(
                        graph, nav, agent, ready = opened?.takesShares == true && (steps == null || !steps.covered && !steps.stepping),
                        route = { row -> agent?.let { agentPlaceRoute(it, row) } },
                    )
                    // A subscription just linked, and several servers for its credits: asked once, when nothing else is on screen.
                    val asksServer by graph.storeLink.asks.collectAsStateWithLifecycle()
                    val offer by graph.offers.sheet.collectAsStateWithLifecycle()
                    val call by graph.calls.state.collectAsStateWithLifecycle()
                    StoreLinkQuestion(
                        asksServer, nav,
                        quiet = offer == null && call == com.slopus.happy.call.CallState.Idle &&
                            (agent == null || opened?.takesShares == true && (steps == null || !steps.covered && !steps.stepping)),
                        onAsk = graph.storeLink::ask,
                    )
                    // An account picked that can't be unlocked: its page, not a switch.
                    LaunchedEffect(graph, nav) { graph.unlockRequests.collect { nav.navigate(UnlockAccountRoute(it)) } }
                    com.slopus.happy.ui.gates.CloudOnboardingEffect(graph, nav, onboarding)
                    // Happy Cloud asks for notifications in that onboarding; a paired agent or a server of one's own, here.
                    com.slopus.happy.push.PushPermissionPromptEffect(graph, nav, agent)
                    SessionEndedEffect(graph, nav, agent)
                    com.slopus.happy.ui.pipelines.PipelinesOffEffect(graph, nav, agent)
                    // Every page that can be a sidebar item is visited as it opens, whichever way it was opened.
                    com.slopus.happy.ui.connection.SidebarVisitsEffect(nav, agent?.let { graph.agentSessions.session(it) })
                    // What shows a document or todo list the person can no longer read closes, and what wasn't saved is said.
                    com.slopus.happy.ui.content.ContentEffects(nav, agent?.let { graph.agentSessions.session(it) })
                    // Settled as the stack begins, from what was read before it ([AppGraph.landed]), and saved with it: an answer after it moves nothing.
                    val settled = rememberSaveable { if (open == OpenAccount.None) (graph.landed.value?.place ?: OnboardingPlace.First).name else "" }
                    val place = OnboardingPlace.entries.firstOrNull { it.name == settled }
                    val start: Any = when (place) {
                        null -> HomeRoute
                        OnboardingPlace.First -> StartRoute
                        OnboardingPlace.Servers -> ServersRoute
                        OnboardingPlace.Computer -> ComputerRoute(signedIn = true)
                    }
                    val slide = rememberNavMotion()
                    val motion = com.slopus.happy.ui.gates.coveredMotion(remember(slide) { slide.cuttingToFirst() }, onboarding)
                    RetainedNavHost(nav, start, motion, modifier = Modifier.backdrop(nav)) {
                        page<StartRoute> {
                            // An account here that can't be read isn't signed out: never the first screen for it.
                            val locked by graph.locked.collectAsStateWithLifecycle()
                            val unlocking by graph.unlocking.collectAsStateWithLifecycle()
                            // Held through a Retry that opens it, until its home replaces this: no first screen between.
                            var last by remember { mutableStateOf(locked) }
                            LaunchedEffect(locked) { if (locked != null) last = locked }
                            val unlock = locked ?: last.takeIf { unlocking }
                            if (unlock != null) UnlockFailed(graph, nav, add, unlock, unlocking) else Start(graph, nav, add)
                        }
                        page<UnlockAccountRoute> { entry -> UnlockAccount(graph, nav, entry.toRoute<UnlockAccountRoute>().id) }
                        page<com.slopus.happy.ui.connection.ConnectRoute> { Start(graph, nav, add, onClose = { nav.popBackStack() }) }
                        page<ComputerRoute> { entry -> if (entry.becameServers()) com.slopus.happy.ui.connection.Servers(graph, nav, entry) else Computer(graph, nav, add, entry) }
                        retired<ServerSetupRoute>(nav)
                        retired<InstallDesktopRoute>(nav)
                        retired<InstallDesktopNeutralRoute>(nav)
                        retired<WelcomeSignInRoute>(nav)
                        retired<com.slopus.happy.ui.connection.CloudCreateRoute>(nav)
                        // Home itself, or with home in the tablet's sidebar the empty main panel.
                        page<HomeRoute> { if (LocalHomeInSidebar.current) MainPanelPlaceholder() else home(MainPanelOpener.Push) }
                        // The open account's Settings, of either kind; a switch made here changes it in place.
                        page<SettingsRoute> { entry ->
                            // An agent connection's Settings is `happy://settings/general`; a Happy CLI account's has no link.
                            // One composition either way, so a switch between kinds keeps the page where it was.
                            com.slopus.happy.ui.shares.SettingsPageShare("general".takeIf { open is OpenAccount.Agent }) { ProvideRowReveal(entry.toRoute<SettingsRoute>().reveal) { AccountSettings(graph, nav, open) } }
                        }
                        page<ServerRoute> { Server(graph, nav) }
                        page<RestoreManualRoute> { RestoreManual(graph, nav) }
                        homeRoutes(graph, nav, onOpenSession = openSession)
                        settingsRoutes(graph, nav)
                        onboardingRoutes(graph, nav, onOpenMachine = { id -> nav.navigate(MachineRoute(id)) })
                        connectRoutes(graph, nav)
                        chatRoutes(graph, nav, onInfo = { id -> nav.navigate(SessionInfoRoute(id)) })
                        filesRoutes(graph, nav)
                        todoRoutes(graph, nav)
                        agentConnectionRoutes(graph, nav)
                        agentHomeRoutes(graph, nav)
                        conversationRoutes(graph, nav)
                        shareRoutes(graph, nav)
                    }
                }
                }
                com.slopus.happy.ui.home.ReviewOnReturn(graph, nav, open)
                // Over the shell, drawer and all: home never shows before its onboarding.
                com.slopus.happy.ui.gates.CloudOnboardingCoverView(graph, onboarding, dissolve.dissolving)
                com.slopus.happy.ui.share.ShareEffect(graph, nav, open, opened, onboarding)
                com.slopus.happy.ui.share.ShareTargetsEffect(graph, opened)
                }
                DeepLinkEffect(
                    nav, signedIn = signedIn, onOpenSession = { id -> nav.navigate(SessionRoute(id)) }, openConnection = agent, onHappyLink = happyLinks::take,
                    cloudInvites = graph.cloudAccount != null,
                    onLink = leavesLanding,
                    ready = { combine(graph.openAccount, graph.closes, snapshotFlow { stackOpen }) { now, closes, here -> !closes && now == here }.first { it } },
                    onCloudServers = landing::servers,
                    onCloudServer = { name -> nav.openNamedCloudServer(graph, name, servers = landing::servers) },
                    // A terminal link while no Happy account is open: the one it goes to opens, as from home's account menu.
                    openHappyAccount = { graph.accountStore.registry.value.forTerminal(graph.accountStore.unreadable.value::readable)?.id?.also(switcher::fromHome) != null },
                )
              }
            }
            PushRegistrationEffect(graph)
            com.slopus.happy.push.NotificationConsentPromptEffect(graph)
        }
        } }
        }
    } } } }
}

/** Where one of an agent connection's home places opens, as home's own rows open it; a local daemon's Surface opens through `openSurface`. */
private fun agentPlaceRoute(connectionId: String, row: AgentFeedRow): Any? = when (row) {
    is AgentFeedRow.Feed -> AgentFeedRoute(connectionId)
    is AgentFeedRow.Inbox -> com.slopus.happy.ui.inbox.InboxRoute(connectionId)
    AgentFeedRow.Artifacts -> AgentArtifactsRoute(connectionId)
    is AgentFeedRow.OpenSpace -> com.slopus.happy.ui.spaces.SpaceRoute(connectionId, row.id, row.preview)
    is AgentFeedRow.Vault -> com.slopus.happy.ui.vaults.VaultRoute(connectionId, row.id, row.name)
    AgentFeedRow.Plugins -> com.slopus.happy.ui.plugins.PluginsRoute(connectionId)
    AgentFeedRow.Pipelines -> com.slopus.happy.ui.pipelines.PipelinesRoute(connectionId)
    AgentFeedRow.Automations -> com.slopus.happy.ui.automations.AutomationsRoute(connectionId)
    AgentFeedRow.Widgets -> com.slopus.happy.ui.widgets.WidgetsRoute(connectionId)
    AgentFeedRow.Quests -> com.slopus.happy.ui.quests.QuestsRoute(connectionId)
    AgentFeedRow.Handbook -> com.slopus.happy.ui.knowledge.HandbookRoute(connectionId)
    AgentFeedRow.Memory -> com.slopus.happy.ui.knowledge.MemoryRoute(connectionId)
    AgentFeedRow.Files -> com.slopus.happy.ui.vaults.FilesRoute(connectionId)
    is AgentFeedRow.Link -> (row.link as? com.slopus.happy.links.PlaceLink.Computer)?.let {
        com.slopus.happy.ui.artifacts.browserRoute(connectionId, it.url, computerId = it.computerId, computerName = row.computerName)
    }
    is AgentFeedRow.Artifact -> row.summary.ref.let { com.slopus.happy.ui.artifacts.ArtifactRoute(connectionId, it.id, it.version, it.type, it.title, it.followsLatest, it.pinned) }
    AgentFeedRow.SpacesCatalog -> AgentArtifactsRoute(connectionId, spaces = true)
    else -> null
}

/** Settings on top of home and nothing else in the stack: a switch made there keeps both. */
internal fun NavHostController.isSettingsOverHome(): Boolean {
    val screens = backStackEntries.value.filter { it.destination !is NavGraph }
    return screens.size == 2 && screens[0].destination.hasRoute<HomeRoute>() && screens[1].destination.hasRoute<SettingsRoute>()
}

/** Which back stack HappyApp shows and the account it is of; saved, so the stack is restored with it. */
private class StackGeneration(var account: String, var generation: Int)

/** This process: a stack saved by another one has lost what its pages held in memory. */
private val process = java.util.UUID.randomUUID().toString()

/** [process], as tests say it is. */
@androidx.annotation.VisibleForTesting internal var stackProcess: () -> String = { process }

/**
 * The key of HappyApp's back stack: a new one whenever [open] changes,
 * unless [keep] says the switch keeps the stack (one made in Settings).
 * Saved with the stack, so a recreation or process death restores it. After
 * the latter one with nothing open begins again where the phone stands now
 * ([AppGraph.landed]) if somebody has signed in or out of it since, and one
 * whose setup was in memory does, so no page of it is walked again.
 */
@Composable
private fun rememberStackGeneration(graph: AppGraph, open: OpenAccount, nav: () -> NavHostController?, keep: () -> Boolean): Int {
    val saved = rememberSaveable(
        saver = listSaver(
            save = {
                val pages = nav()?.pages.orEmpty().map { it.destination }
                listOf(it.account, it.generation, stackProcess(), pages.firstOrNull()?.hasRoute<StartRoute>() == true, pages.any { page -> page.hasRoute<com.slopus.happy.ui.connection.CloudSetupRoute>() })
            },
            restore = {
                val generation = it[1] as Int
                val (first, setup) = if (it.size < 5 || it[2] == stackProcess()) null to false else (it[3] as Boolean) to (it[4] as Boolean)
                val moved = first != null && open == OpenAccount.None && first != (graph.landed.value?.place == OnboardingPlace.First)
                StackGeneration(it[0] as String, if (moved || setup) generation + 1 else generation)
            },
        ),
    ) { StackGeneration(open.key, 0) }
    return remember(open) {
        if (saved.account != open.key) {
            if (!keep()) saved.generation++
            saved.account = open.key
        }
        saved.generation
    }
}

/**
 * The app's links for the open account: with agent connection [agent] open,
 * the in-app browser through it (its local host workspace; a chat narrows
 * that to its agent's); on a Happy account, the phone's browser as before.
 */
@Composable
private fun rememberLinks(graph: AppGraph, nav: NavHostController, agent: String?): LinkOpener {
    val context = LocalContext.current
    // A Happy URL in the connection's screens opens in the app (LocalHappyLinks, provided just above).
    val happy = LocalHappyLinks.current
    if (agent == null) {
        val system = LocalUriHandler.current
        val dark = HappyTheme.colors.dark
        // A share link opens on its own agent connection, or says it isn't one of this phone's.
        return remember(system, dark, happy) {
            LinkOpener.legacy(context, system, dark) { url -> (com.slopus.happy.agent.HappyShareLinks.parse(url) != null || com.slopus.happy.agent.CloudWebLinks.parse(url) != null) && happy?.open(url, "") == true }
        }
    }
    val computer = computerName(graph, agent)
    val dark = HappyTheme.colors.dark
    return remember(nav, agent, computer, dark, happy) {
        LinkOpener.agent(
            context, computer, dark,
            app = { url -> happy?.open(url, agent) == true },
            opens = { url -> !com.slopus.happy.agent.HappyUrls.owns(url) || happy?.opens(url, agent) == true },
        ) { url -> nav.openBrowser(agent, url) }
    }
}

@Composable
private fun Server(graph: AppGraph, nav: NavHostController) {
    val serverUrl by graph.serverConfig.url.collectAsStateWithLifecycle()
    com.slopus.happy.analytics.OnboardingStepShown(com.slopus.happy.analytics.OnboardingStep.CustomServer, surface = { graph.signInSurface() })
    ServerScreen(
        customUrl = serverUrl.takeIf { graph.serverConfig.isCustom },
        probe = graph.authApi::probeServer,
        onSave = graph.serverConfig::set,
        onReset = { graph.serverConfig.set(null) },
        onBack = { nav.popBackStack() },
    )
}

/**
 * What a failed secret-key restore says, by the step that failed
 * ([AnalyticsReasons.relaySignIn]). Only a key that isn't one, or one the
 * server refused, says to check the key: happy-app said so for every
 * failure, which sent people retyping a right key while offline or while
 * the server failed. Neither blames the server: they are said about the
 * connection.
 */
@StringRes
internal fun restoreFailureMessage(error: SignInError): Int = when (error) {
    SignInError.InvalidToken, SignInError.Rejected -> R.string.connect_invalid_secret_key
    // Out of reach or a 5xx is said about the connection, never as the server's fault.
    SignInError.Unreachable, SignInError.ServerError -> R.string.network_unknown
    SignInError.RateLimited -> R.string.computer_sign_in_error_rate_limited
    SignInError.InvalidResponse -> R.string.cloud_failed
    SignInError.StorageFailed -> R.string.errors_token_storage_failed
    else -> R.string.errors_unknown_error
}

@Composable
private fun RestoreManual(graph: AppGraph, nav: NavHostController) {
    val scope = rememberCoroutineScope()
    var secretKey by rememberSaveable { mutableStateOf("") }
    var restoring by remember { mutableStateOf(false) }
    var alert by remember { mutableStateOf<Alert?>(null) }
    val error = stringResource(R.string.common_error)
    val ok = stringResource(R.string.common_ok)
    val enterKey = stringResource(R.string.connect_enter_secret_key)
    // What the network is doing, where it says ([com.slopus.happy.ui.connection.networkProblem]).
    val network = com.slopus.happy.ui.connection.networkProblem(R.string.network_unknown)
    val messages = SignInError.entries.associateWith { restoreFailureMessage(it).let { text -> if (text == R.string.network_unknown) network else stringResource(text) } }
    com.slopus.happy.analytics.OnboardingStepShown(com.slopus.happy.analytics.OnboardingStep.RestoreAccount, surface = { graph.signInSurface() })

    RestoreManualScreen(
        secretKey = secretKey,
        onSecretKeyChange = { secretKey = it },
        restoring = restoring,
        onRestore = {
            com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.Continue)
            if (secretKey.isBlank()) {
                alert = Alert(error, enterKey, listOf(AlertButton(ok)))
            } else {
                scope.launch {
                    restoring = true
                    try {
                        AnalyticsReasons.signingIn(SignInMethod.RelayRestore, graph.signInSurface(), graph.auth) { graph.auth.restore(secretKey) }
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        alert = Alert(error, messages.getValue(AnalyticsReasons.relaySignIn(e)), listOf(AlertButton(ok)))
                    } finally {
                        restoring = false
                    }
                }
            }
        },
        onBack = { nav.popBackStack() },
    )
    alert?.let { HappyAlert(it, onDismiss = { alert = null }) }
}
