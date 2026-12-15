package com.slopus.happy.ui.start

import com.slopus.happy.analytics.Analytics
import com.slopus.happy.analytics.AnalyticsEvent
import com.slopus.happy.analytics.OnboardingStep
import com.slopus.happy.analytics.OnboardingStepShown
import com.slopus.happy.analytics.OnboardingSteps
import com.slopus.happy.analytics.OnboardingSurface
import com.slopus.happy.analytics.OnboardingWay
import com.slopus.happy.analytics.StartSurface
import com.slopus.happy.ui.connection.LocalCloudConnect
import androidx.activity.compose.ReportDrawn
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
import com.slopus.happy.ui.onboarding.DESKTOP_URL
import kotlinx.serialization.Serializable

/** The self-hosted guide ([InstallDesktopScreen]): from Happy Cloud's sign-in and an account that can't be unlocked, never first launch. */
@Serializable data object InstallDesktopRoute

/** First launch's second screen, and Add account's only one ([StartChoices]). */
@Serializable data object StartChoicesRoute

/**
 * First launch: the pitch ([PitchScreen]), whose Get Started opens the
 * choices ([StartChoicesRoute]). Its ⋮ keeps the other ways in.
 */
@Composable
fun Start(graph: AppGraph, nav: NavHostController, add: ConnectFlow) {
    // Nothing to read from disk: the first frame is the whole screen.
    ReportDrawn()
    OnboardingStepShown(OnboardingStep.Welcome, surface = { graph.signInSurface() })
    val scanCode = rememberScanCode(graph)
    PitchScreen(
        onGetStarted = { nav.navigate(StartChoicesRoute) { launchSingleTop = true } },
        customServerLabel = rememberCustomServerLabel(graph),
        onEnterLink = { scanCode { add.enteringLink = true } },
        onRestore = { nav.navigate(RestoreRoute) },
        onServer = { nav.navigate(ServerRoute) },
    )
}

/**
 * How would you like to start: Scan straight into Add's scanner ([add]),
 * which routes any code (a computer's sign-in, its Settings' code, a local
 * pairing, a Happy Cloud invite); or Happy Cloud's sign-in
 * ([LocalCloudConnect]), then Create and the whole mobile onboarding.
 * Back to the pitch on first launch; ✕ ([onClose]) from Add account.
 */
@Composable
fun StartChoices(graph: AppGraph, nav: NavHostController, add: ConnectFlow, onClose: (() -> Unit)? = null) {
    val cloud = LocalCloudConnect.current
    val scanCode = rememberScanCode(graph)
    val surface = { if (graph.signInSurface() == OnboardingSurface.FirstLaunch) StartSurface.FirstLaunch else StartSurface.AddAccount }
    StartChoicesScreen(
        onScan = { scanCode(add::scan) },
        onCloud = cloud?.let { open ->
            {
                Analytics.record(AnalyticsEvent.OnboardingWayChosen(OnboardingWay.HappyCloud, surface()))
                open()
            }
        },
        scanning = add.isLoading,
        onBack = { nav.popBackStack(); Unit }.takeIf { onClose == null },
        onClose = onClose,
        customServerLabel = rememberCustomServerLabel(graph),
        onEnterLink = { scanCode { add.enteringLink = true } },
        onRestore = { nav.navigate(RestoreRoute) },
        onServer = { nav.navigate(ServerRoute) },
    )
}

/** Scan QR code and Enter link manually: what is read decides the rest. Read as the person chooses. */
@Composable
private fun rememberScanCode(graph: AppGraph): (() -> Unit) -> Unit = remember(graph) {
    { open ->
        val surface = if (graph.signInSurface() == OnboardingSurface.FirstLaunch) StartSurface.FirstLaunch else StartSurface.AddAccount
        Analytics.record(AnalyticsEvent.OnboardingWayChosen(OnboardingWay.ScanCode, surface))
        OnboardingSteps.pairOpened(graph.signInSurface())
        open()
    }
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
    OnboardingStepShown(OnboardingStep.InstallDesktop, surface = { graph.signInSurface() })
    val pair = { open: () -> Unit ->
        OnboardingSteps.pairOpened(graph.signInSurface())
        open()
    }

    InstallDesktopScreen(
        scanning = add.isLoading,
        customServerLabel = customServerLabel,
        onBack = { nav.popBackStack() },
        onScan = { pair(add::scan) },
        onOpenSite = { uriHandler.openUri(DESKTOP_URL) },
        onEnterLink = { pair { add.enteringLink = true } },
        onRestore = { nav.navigate(RestoreRoute) },
        onServer = { nav.navigate(ServerRoute) },
    )
}

/** The custom server's host, or null on the default one: what the menus show under Happy CLI server. */
@Composable
internal fun rememberCustomServerLabel(graph: AppGraph): String? {
    val serverUrl by graph.serverConfig.url.collectAsStateWithLifecycle()
    return remember(serverUrl) { graph.serverConfig.customHostLabel }
}
