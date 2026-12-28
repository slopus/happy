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
import com.slopus.happy.ui.connection.LocalCloudConnect
import androidx.activity.compose.ReportDrawn
import androidx.activity.compose.BackHandler
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.getValue
import androidx.compose.ui.platform.LocalUriHandler
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import com.slopus.happy.AppGraph
import com.slopus.happy.ui.RestoreRoute
import com.slopus.happy.ui.ServerRoute
import com.slopus.happy.ui.connect.ConnectFlow
import com.slopus.happy.ui.connect.DeepLinks
import com.slopus.happy.ui.connect.requiresWelcomeSignIn
import com.slopus.happy.ui.connection.AuthSkip
import com.slopus.happy.ui.connection.CloudFlowPage
import com.slopus.happy.ui.connection.WelcomeProviders
import com.slopus.happy.connection.CloudAccountState
import com.slopus.happy.analytics.AnalyticsAccount
import com.slopus.happy.ui.connect.ScanRequest
import com.slopus.happy.ui.connect.ScannerWay
import com.slopus.happy.ui.onboarding.DESKTOP_URL
import kotlinx.serialization.Serializable

/** The full welcome and its setup choices, one Back from [Start]. */
@Serializable data object ServerSetupRoute

/** Self Hosted's Pair my computer ([InstallDesktopScreen]). */
@Serializable data object InstallDesktopRoute

/** Both roots show the install's welcome, decided before the first frame ([com.slopus.happy.WelcomeAssignment]). */
@Composable
fun Start(graph: AppGraph, nav: NavHostController, add: ConnectFlow, onClose: (() -> Unit)? = null) {
    ReportDrawn()
    val assigned = graph.welcomeVariant
    val variant = assigned ?: WelcomeVariant.Classic
    val skip = when (variant) {
        WelcomeVariant.Classic, WelcomeVariant.QrFirst -> null
        WelcomeVariant.AuthFirst -> AuthSkip.Button
        WelcomeVariant.AuthMenu -> AuthSkip.Menu
        WelcomeVariant.AuthRequired -> AuthSkip.Required
    }
    val account = graph.cloudAccount
    var skippedVariant by rememberSaveable { mutableStateOf<WelcomeVariant?>(null) }
    val skipped = canSkipWelcome(variant, skippedVariant)
    val pending by DeepLinks.pending.collectAsStateWithLifecycle()
    if (account != null && pending == null) {
        val ready by account.ready.collectAsStateWithLifecycle()
        val profiles by account.profiles.collectAsStateWithLifecycle()
        val locked by account.locked.collectAsStateWithLifecycle()
        if (!ready || locked || profiles.isNotEmpty()) {
            CloudFlowPage(graph, account, nav, onBack = onClose)
            return
        }
    }
    if (skip != null && account != null) {
        val state by account.state.collectAsStateWithLifecycle()
        val signedIn = state == CloudAccountState.SignedIn && account.hasValidSession()
        androidx.lifecycle.compose.LifecycleResumeEffect(account) {
            account.signedIn() // Expire a stale session when returning to this page.
            onPauseOrDispose {}
        }
        if (!signedIn && !skipped) {
            // Only a link waiting for this sign-in actually shows the provider screen.
            if (pending == null || (skip == AuthSkip.Required && pending?.requiresWelcomeSignIn() == true)) {
                OnboardingStepShown(
                    OnboardingStep.SignIn, surface = { graph.signInSurface() },
                    account = { AnalyticsAccount.HappyCloud(null, null, null) }, welcomeVariant = variant,
                )
            }
            WelcomeProviders(graph, account, nav, skip, onClose) {
                Analytics.control(Control.Skip)
                skippedVariant = variant
            }
            return
        }
        BackHandler(enabled = skipped && !signedIn) { skippedVariant = null }
    }
    // The follow-up QR is a state of the same page, never a second experiment exposure.
    if (pending == null) OnboardingStepShown(OnboardingStep.Welcome, surface = { graph.signInSurface() }, welcomeVariant = assigned?.welcomeExposure())
    if (variant == WelcomeVariant.Classic) {
        ClassicWelcome(graph, nav, add, onClose = onClose)
        return
    }
    ConnectScreen(
        scanning = add.isLoading,
        onScan = {
            graph.welcomeScan(Control.WelcomeScanCode) {
                add.scan(ScanRequest(ways = listOf(ScannerWay.EnterLink, ScannerWay.Help))) { nav.navigate(it) }
            }
        },
        onSetUpServer = {
            Analytics.control(Control.Open)
            nav.navigate(ServerSetupRoute)
        },
        onClose = onClose,
    )
}

internal fun canSkipWelcome(variant: WelcomeVariant, skipped: WelcomeVariant?): Boolean =
    variant == skipped && (variant == WelcomeVariant.AuthFirst || variant == WelcomeVariant.AuthMenu)

/** The QR following sign-in is a normal Welcome arrival, without a second experiment exposure. */
internal fun WelcomeVariant.welcomeExposure(): WelcomeVariant? = takeIf { it.entryStep == OnboardingStep.Welcome }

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
    ClassicWelcome(graph, nav, add, onBack = { nav.popBackStack() })
}

@Composable
private fun ClassicWelcome(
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
 * the app's Add flow ([add]), as Start's was; the ⋮ menu is the first
 * screen's.
 */
@Composable
fun InstallDesktop(graph: AppGraph, nav: NavHostController, add: ConnectFlow) {
    com.slopus.happy.ui.components.PortraitOnPhone()
    val customServerLabel = rememberCustomServerLabel(graph)
    val uriHandler = LocalUriHandler.current
    val cloud = LocalCloudConnect.current
    OnboardingStepShown(OnboardingStep.InstallDesktop, surface = { graph.signInSurface() })
    val pair = { open: () -> Unit ->
        OnboardingSteps.pairOpened(graph.signInSurface())
        open()
    }

    InstallDesktopScreen(
        scanning = add.isLoading,
        customServerLabel = customServerLabel,
        onBack = { nav.popBackStack() },
        onScan = { Analytics.control(Control.InstallDesktopScan); pair(add::scan) },
        onOpenSite = { Analytics.control(Control.Open); uriHandler.openUri(DESKTOP_URL) },
        onEnterLink = { Analytics.control(Control.InstallDesktopEnterLink); pair { add.enterLink() } },
        onRestore = { Analytics.control(Control.WelcomeRestoreAccount); nav.navigate(RestoreRoute) },
        onServer = { Analytics.control(Control.WelcomeCustomServer); nav.navigate(ServerRoute) },
        onPhone = cloud?.let { open ->
            {
                Analytics.control(Control.InstallDesktopContinueOnPhone)
                Analytics.record(AnalyticsEvent.OnboardingWayChosen(OnboardingWay.HappyCloud, graph.startSurface()))
                open()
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
