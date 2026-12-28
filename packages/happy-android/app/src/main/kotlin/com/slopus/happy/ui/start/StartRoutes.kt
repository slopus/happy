package com.slopus.happy.ui.start

import com.slopus.happy.analytics.Analytics
import com.slopus.happy.analytics.Control
import com.slopus.happy.analytics.AnalyticsEvent
import com.slopus.happy.analytics.OnboardingStep
import com.slopus.happy.analytics.OnboardingStepShown
import com.slopus.happy.analytics.OnboardingSteps
import com.slopus.happy.analytics.OnboardingSurface
import com.slopus.happy.analytics.OnboardingWay
import com.slopus.happy.analytics.StartSurface
import com.slopus.happy.analytics.WelcomeVariant
import com.slopus.happy.connection.CloudAccountState
import com.slopus.happy.ui.connection.LocalCloudConnect
import com.slopus.happy.ui.connection.WelcomeLogin
import androidx.activity.compose.ReportDrawn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalUriHandler
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.ui.RestoreRoute
import com.slopus.happy.ui.ServerRoute
import com.slopus.happy.ui.connect.ConnectFlow
import com.slopus.happy.ui.connect.DeepLinks
import com.slopus.happy.ui.connection.CloudFlowPage
import com.slopus.happy.ui.connection.CloudSetupRoute
import com.slopus.happy.ui.connect.ScanRequest
import com.slopus.happy.ui.connect.ScannerWay
import com.slopus.happy.ui.onboarding.DESKTOP_URL
import kotlinx.serialization.Serializable

/** The full welcome and its setup choices, one Back from [Start]. */
@Serializable data object ServerSetupRoute

/**
 * [InstallDesktopScreen] with Self Hosted chosen: Pair my computer on
 * the toggle welcome, and the waitlist's Set up Happy on my machine. A code
 * of another setup asks before it switches.
 */
@Serializable data object InstallDesktopRoute

/**
 * [InstallDesktopScreen] with no setup chosen: after a first screen, a sign-in
 * or Continue without an account. Its scanner is the welcome's ([scanAny]).
 * A route of its own, not an argument, so back stacks an earlier build
 * saved still restore.
 */
@Serializable data object InstallDesktopNeutralRoute

/** The sign-in after the intro ([WelcomeVariant.AccountFirstThenComputer], [com.slopus.happy.ui.connection.WelcomeSignIn]). */
@Serializable data object WelcomeSignInRoute

/** Both roots show the install's welcome, decided before the first frame ([com.slopus.happy.WelcomeAssignment]). */
@Composable
fun Start(graph: AppGraph, nav: NavHostController, add: ConnectFlow, onClose: (() -> Unit)? = null) {
    ReportDrawn()
    val assigned = graph.welcomeVariant
    val variant = assigned ?: WelcomeVariant.Toggle
    val account = graph.cloudAccount
    val pending by DeepLinks.pending.collectAsStateWithLifecycle()
    // This screen stays under what it opened, whatever account signed in there: Back is never a surprise.
    var continued by rememberSaveable { mutableStateOf(false) }
    // login-first: a way to sign in was pressed here, and what it leads to hasn't covered this screen yet.
    var signingIn by rememberSaveable { mutableStateOf(false) }
    if (account != null) {
        val ready by account.ready.collectAsStateWithLifecycle()
        val profiles by account.profiles.collectAsStateWithLifecycle()
        val locked by account.locked.collectAsStateWithLifecycle()
        if (pending == null && (!ready || locked || profiles.isNotEmpty() && !continued)) {
            CloudFlowPage(graph, account, nav, onBack = onClose)
            return
        }
    }
    if (pending == null) OnboardingStepShown(OnboardingStep.Welcome, surface = { graph.signInSurface() }, welcomeVariant = assigned)
    if (variant == WelcomeVariant.Toggle) {
        ToggleWelcome(graph, nav, add, onClose = onClose)
        return
    }
    val scan = { signingIn = false; graph.welcomeScan(Control.WelcomeScanCode) { add.scanAny(nav) } }
    val setUpServer = {
        signingIn = false
        Analytics.control(Control.Open)
        nav.navigate(ServerSetupRoute)
    }
    if (variant == WelcomeVariant.LoginFirst && account != null) {
        val state by account.state.collectAsStateWithLifecycle()
        val profiles by account.profiles.collectAsStateWithLifecycle()
        val signedIn = state == CloudAccountState.SignedIn && account.hasValidSession() || profiles.any { it.signedIn }
        if (signingIn || !signedIn) {
            WelcomeLogin(
                graph, account, nav, scanning = add.isLoading,
                onAsked = { continued = true; signingIn = true },
                onLeft = { signingIn = false },
                onScan = scan, onSetUpServer = setUpServer, onClose = onClose,
            )
            return
        }
    }
    IntroScreen(
        scanning = add.isLoading,
        onContinue = {
            Analytics.control(Control.Continue)
            continued = true
            val signsIn = variant == WelcomeVariant.AccountFirstThenComputer && account != null && !account.signedIn()
            nav.navigate(if (signsIn) WelcomeSignInRoute else InstallDesktopNeutralRoute) { launchSingleTop = true }
        },
        onScan = scan,
        onSetUpServer = setUpServer,
        onClose = onClose,
    )
}

/**
 * The scanner before any setup is chosen: every code goes to its own route,
 * and a Happy CLI terminal waits for its approval as a new account.
 */
private fun ConnectFlow.scanAny(nav: NavHostController) =
    scan(ScanRequest(ways = listOf(ScannerWay.EnterLink, ScannerWay.Help))) { nav.navigate(it) }

// Read at the tap: a phone whose only account can't be used is adding one, even with no ✕.
private fun AppGraph.startSurface() =
    if (signInSurface() == OnboardingSurface.FirstLaunch) StartSurface.FirstLaunch else StartSurface.AddAccount

internal fun AppGraph.welcomeScan(control: Control, open: () -> Unit) {
    Analytics.control(control)
    Analytics.record(AnalyticsEvent.OnboardingWayChosen(OnboardingWay.ScanCode, startSurface()))
    OnboardingSteps.pairOpened(signInSurface())
    open()
}

/** Set up a server opens the original welcome, including its full scanner and recovery menu. */
@Composable
fun ServerSetup(graph: AppGraph, nav: NavHostController, add: ConnectFlow) {
    OnboardingStepShown(OnboardingStep.Welcome, surface = { graph.signInSurface() })
    ToggleWelcome(graph, nav, add, onBack = { nav.popBackStack() })
}

@Composable
private fun ToggleWelcome(
    graph: AppGraph,
    nav: NavHostController,
    add: ConnectFlow,
    onClose: (() -> Unit)? = null,
    onBack: (() -> Unit)? = null,
) {
    val cloud = LocalCloudConnect.current
    // A Happy Cloud server keeping this phone waiting tags Happy Cloud "Waitlist", but Sign up is still the sign-in:
    // the account may be let in to another server, and the waitlist opens only from its own server.
    val agents by graph.agentConnections.accounts.collectAsStateWithLifecycle()
    val waiting = agents.firstOrNull { it.waitlisted }
    StartScreen(
        connecting = add.isLoading,
        onStart = { way ->
            Analytics.control(if (way == StartWay.Cloud) Control.WelcomeHappyCloud else Control.WelcomeMyComputer)
            // Self Hosted's Start is Pair my computer.
            Analytics.record(
                AnalyticsEvent.OnboardingWayChosen(if (way == StartWay.Cloud) OnboardingWay.HappyCloud else OnboardingWay.MyComputer, graph.startSurface()),
            )
            when {
                way == StartWay.Cloud && cloud != null -> cloud()
                else -> nav.navigate(InstallDesktopRoute)
            }
        },
        onScan = { graph.welcomeScan(Control.WelcomeScanCode, add::scan) },
        onBack = onBack,
        onClose = onClose,
        customServerLabel = rememberCustomServerLabel(graph),
        onEnterLink = { graph.welcomeScan(Control.WelcomeEnterLink) { add.enterLink() } },
        onRestore = { Analytics.control(Control.WelcomeRestoreAccount); nav.navigate(RestoreRoute) },
        onServer = { Analytics.control(Control.WelcomeCustomServer); nav.navigate(ServerRoute) },
        waitlist = waiting != null,
    )
}

/**
 * Getting Happy for the computer, then scanning its code: Scan QR code is
 * the app's Add flow ([add]); the ⋮ menu is the first screen's. [picked]:
 * the person chose Self Hosted ([InstallDesktopRoute]), so a terminal's
 * code is approved as that welcome's scanner approves it. Otherwise every code
 * is taken as the welcome takes it ([scanAny]).
 */
@Composable
fun InstallDesktop(graph: AppGraph, nav: NavHostController, add: ConnectFlow, picked: Boolean) {
    com.slopus.happy.ui.components.PortraitOnPhone()
    val customServerLabel = rememberCustomServerLabel(graph)
    val uriHandler = LocalUriHandler.current
    OnboardingStepShown(OnboardingStep.InstallDesktop, surface = { graph.signInSurface() })
    val pair = { open: () -> Unit ->
        OnboardingSteps.pairOpened(graph.signInSurface())
        open()
    }

    InstallDesktopScreen(
        scanning = add.isLoading,
        customServerLabel = customServerLabel,
        onBack = { nav.popBackStack() },
        onScan = { Analytics.control(Control.InstallDesktopScan); pair { if (picked) add.scan() else add.scanAny(nav) } },
        onOpenSite = { Analytics.control(Control.Open); uriHandler.openUri(DESKTOP_URL) },
        onEnterLink = { Analytics.control(Control.InstallDesktopEnterLink); pair { if (picked) add.enterLink() else add.enterLink { nav.navigate(it) } } },
        onRestore = { Analytics.control(Control.WelcomeRestoreAccount); nav.navigate(RestoreRoute) },
        onServer = { Analytics.control(Control.WelcomeCustomServer); nav.navigate(ServerRoute) },
        onPhone = graph.cloudAccount?.let {
            {
                Analytics.control(Control.InstallDesktopContinueOnPhone)
                Analytics.record(AnalyticsEvent.OnboardingWayChosen(OnboardingWay.HappyCloud, graph.startSurface()))
                nav.navigate(CloudSetupRoute) { launchSingleTop = true }
            }
        },
    )
}

/** The custom server's host, or null on the default one: what the menus show under Happy CLI server. */
@Composable
internal fun rememberCustomServerLabel(graph: AppGraph): String? {
    val serverUrl by graph.serverConfig.url.collectAsStateWithLifecycle()
    return remember(serverUrl) { graph.serverConfig.customHostLabel }
}
