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
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.getValue
import androidx.compose.ui.platform.LocalUriHandler
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavHostController
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.ui.RestoreRoute
import com.slopus.happy.ui.ServerRoute
import com.slopus.happy.ui.connect.ConnectFlow
import com.slopus.happy.ui.connect.DeepLinks
import com.slopus.happy.ui.connection.CloudFlowPage
import com.slopus.happy.ui.connection.CloudSetupRoute
import com.slopus.happy.ui.connection.CloudStepShown
import com.slopus.happy.ui.connection.WelcomeSignIn
import com.slopus.happy.ui.connection.WelcomeSignInAttempt
import com.slopus.happy.analytics.AnalyticsAccount
import com.slopus.happy.ui.connect.ScanRequest
import com.slopus.happy.ui.connect.ScannerWay
import com.slopus.happy.ui.onboarding.DESKTOP_URL
import kotlinx.serialization.Serializable

/** The full welcome and its setup choices, one Back from [Start]. */
@Serializable data object ServerSetupRoute

/**
 * [InstallDesktopScreen] with Self Hosted chosen: Pair my computer on
 * classic's picker, and the waitlist's Set up Happy on my machine. A code
 * of another setup asks before it switches.
 */
@Serializable data object InstallDesktopRoute

/**
 * [InstallDesktopScreen] with no setup chosen: after the pitch, a sign-in
 * or Continue without an account. Its scanner is the welcome's ([scanAny]).
 * A route of its own, not an argument, so back stacks an earlier build
 * saved still restore.
 */
@Serializable data object InstallDesktopNeutralRoute

/** The sign-in after the pitch ([WelcomeVariant.PitchAccount]). */
@Serializable data object WelcomeSignInRoute

/** The sign-in after the pitch: still, the logo where the pitch had it. */
private val SignUpSlide = StartSlide(StartSlide.Art.Logo, R.string.start_sign_up_title, R.string.start_sign_up_body)

/** Both roots show the install's welcome, decided before the first frame ([com.slopus.happy.WelcomeAssignment]). */
@Composable
fun Start(graph: AppGraph, nav: NavHostController, add: ConnectFlow, onClose: (() -> Unit)? = null) {
    ReportDrawn()
    val assigned = graph.welcomeVariant
    val variant = assigned ?: WelcomeVariant.Classic
    val account = graph.cloudAccount
    val pending by DeepLinks.pending.collectAsStateWithLifecycle()
    if (account != null) {
        val attempt = viewModel { WelcomeSignInAttempt() }
        val ready by account.ready.collectAsStateWithLifecycle()
        val profiles by account.profiles.collectAsStateWithLifecycle()
        val locked by account.locked.collectAsStateWithLifecycle()
        // Signed in on this page: it stays, spinning, until the account's servers say where to go.
        val entering = attempt.pressed != null && profiles.isNotEmpty()
        if (pending == null && (!ready || locked || profiles.isNotEmpty() && !entering)) {
            CloudFlowPage(graph, account, nav, onBack = onClose)
            return
        }
        if (variant == WelcomeVariant.AccountOrScan) {
            OnboardingStepShown(
                OnboardingStep.SignIn.takeIf { pending == null && !entering }, surface = { graph.signInSurface() },
                account = { AnalyticsAccount.HappyCloud(null, null, null) }, welcomeVariant = variant,
            )
            WelcomeSignIn(
                graph, account, nav, attempt, entering, slides = StartSlides, onClose = onClose,
                onEmpty = { nav.navigate(InstallDesktopNeutralRoute) },
                // The attempt over, this page is Your servers.
                onServers = {},
                scanning = add.isLoading,
                onScan = { graph.welcomeScan(Control.WelcomeScanCode) { add.scanAny(nav) } },
            )
            return
        }
    }
    if (pending == null) OnboardingStepShown(OnboardingStep.Welcome, surface = { graph.signInSurface() }, welcomeVariant = assigned)
    if (variant == WelcomeVariant.Classic) {
        ClassicWelcome(graph, nav, add, onClose = onClose)
        return
    }
    PitchScreen(
        onContinue = {
            Analytics.control(Control.Continue)
            val signsIn = variant == WelcomeVariant.PitchAccount && account != null && !account.signedIn()
            nav.navigate(if (signsIn) WelcomeSignInRoute else InstallDesktopNeutralRoute) { launchSingleTop = true }
        },
        onSetUpServer = {
            Analytics.control(Control.Open)
            nav.navigate(ServerSetupRoute)
        },
        onClose = onClose,
    )
}

/** [WelcomeSignInRoute]'s page. The welcome under it is Your servers once there is an account. */
@Composable
fun WelcomeSignInPage(graph: AppGraph, nav: NavHostController) {
    val account = graph.cloudAccount ?: return
    val profiles by account.profiles.collectAsStateWithLifecycle()
    val entering = profiles.isNotEmpty()
    CloudStepShown(graph, account, OnboardingStep.SignIn.takeUnless { entering })
    WelcomeSignIn(
        graph, account, nav, viewModel { WelcomeSignInAttempt() }, entering,
        slides = listOf(SignUpSlide), room = StartSlides, onBack = { nav.popBackStack() },
        onEmpty = { nav.navigate(InstallDesktopNeutralRoute) { popUpTo<WelcomeSignInRoute> { inclusive = true } } },
        onServers = { nav.popBackStack() },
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
 * the app's Add flow ([add]); the ⋮ menu is the first screen's. [picked]:
 * the person chose Self Hosted ([InstallDesktopRoute]), so a terminal's
 * code is approved as classic's scanner approves it. Otherwise every code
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
