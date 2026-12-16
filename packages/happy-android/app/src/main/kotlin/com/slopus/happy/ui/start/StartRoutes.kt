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

/** The first screen's Pair my computer ([InstallDesktopScreen]). */
@Serializable data object InstallDesktopRoute

/**
 * The first screen: its toggle between Happy Cloud and Self Hosted, Start
 * straight to the way chosen: Happy Cloud's sign-in ([LocalCloudConnect])
 * or [InstallDesktopRoute] (the download, Scan QR code and, without a
 * computer, Continue on this phone), whose ⋮ has the other ways in; and
 * under it Scan QR code, Add's scanner ([add]), either way. Connect's is
 * the same screen ([com.slopus.happy.ui.connection.Connect]).
 */
@Composable
fun Start(graph: AppGraph, nav: NavHostController, add: ConnectFlow, onClose: (() -> Unit)? = null) {
    // Nothing to read from disk: the first frame is the whole screen.
    ReportDrawn()

    val cloud = LocalCloudConnect.current
    // A Happy Cloud server keeping this phone waiting tags Happy Cloud "Waitlist", but Sign up is still the sign-in:
    // the account may be let in to another server, and the waitlist opens only from its own server.
    val agents by graph.agentConnections.accounts.collectAsStateWithLifecycle()
    val waiting = agents.firstOrNull { it.waitlisted }
    OnboardingStepShown(OnboardingStep.Welcome, surface = { graph.signInSurface() })
    // Scan QR code and Enter link manually: what is read decides the rest. Restore and Happy CLI server are no way of the catalog's.
    // Read as the person chooses: a phone whose only account can't be used is adding one, even with no ✕.
    val surface = { if (graph.signInSurface() == OnboardingSurface.FirstLaunch) StartSurface.FirstLaunch else StartSurface.AddAccount }
    val scanCode = { open: () -> Unit ->
        Analytics.record(AnalyticsEvent.OnboardingWayChosen(OnboardingWay.ScanCode, surface()))
        OnboardingSteps.pairOpened(graph.signInSurface())
        open()
    }
    StartScreen(
        connecting = add.isLoading,
        onStart = { way ->
            Analytics.control(if (way == StartWay.Cloud) Control.WelcomeHappyCloud else Control.WelcomeMyComputer)
            // Self Hosted's Start is Pair my computer.
            Analytics.record(
                AnalyticsEvent.OnboardingWayChosen(if (way == StartWay.Cloud) OnboardingWay.HappyCloud else OnboardingWay.MyComputer, surface()),
            )
            when {
                way == StartWay.Cloud && cloud != null -> cloud()
                else -> nav.navigate(InstallDesktopRoute)
            }
        },
        onScan = { Analytics.control(Control.WelcomeScanCode); scanCode(add::scan) },
        onClose = onClose,
        customServerLabel = rememberCustomServerLabel(graph),
        onEnterLink = { Analytics.control(Control.WelcomeEnterLink); scanCode { add.enteringLink = true } },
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
        onEnterLink = { Analytics.control(Control.InstallDesktopEnterLink); pair { add.enteringLink = true } },
        onRestore = { Analytics.control(Control.WelcomeRestoreAccount); nav.navigate(RestoreRoute) },
        onServer = { Analytics.control(Control.WelcomeCustomServer); nav.navigate(ServerRoute) },
        onPhone = cloud?.let { open ->
            {
                Analytics.control(Control.InstallDesktopContinueOnPhone)
                Analytics.record(AnalyticsEvent.OnboardingWayChosen(OnboardingWay.HappyCloud, if (graph.signInSurface() == OnboardingSurface.FirstLaunch) StartSurface.FirstLaunch else StartSurface.AddAccount))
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
