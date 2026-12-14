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

/** The first screen's Pair my computer ([InstallDesktopScreen]). */
@Serializable data object InstallDesktopRoute

/**
 * First run introduces Happy: Get started opens [InstallDesktopRoute], with the download, Scan QR code and,
 * without a computer, Continue on this phone ([LocalCloudConnect]). Connect keeps its existing Add shortcuts.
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
    val accounts by graph.accountStore.registry.collectAsStateWithLifecycle()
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
            // Self Hosted's Start is Pair my computer.
            Analytics.record(
                AnalyticsEvent.OnboardingWayChosen(if (way == StartWay.Cloud) OnboardingWay.HappyCloud else OnboardingWay.MyComputer, surface()),
            )
            when {
                way == StartWay.Cloud && cloud != null -> cloud()
                else -> nav.navigate(InstallDesktopRoute)
            }
        },
        onScan = { scanCode(add::scan) },
        onClose = onClose,
        customServerLabel = rememberCustomServerLabel(graph),
        onEnterLink = { scanCode { add.enteringLink = true } },
        onRestore = { nav.navigate(RestoreRoute) },
        onServer = { nav.navigate(ServerRoute) },
        waitlist = waiting != null,
        // The introduction is the first run's: a phone whose only server keeps it waiting chooses, and sees why.
        intro = onClose == null && agents.isEmpty() && accounts.entries.isEmpty(),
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
        onScan = { pair(add::scan) },
        onOpenSite = { uriHandler.openUri(DESKTOP_URL) },
        onEnterLink = { pair { add.enteringLink = true } },
        onRestore = { nav.navigate(RestoreRoute) },
        onServer = { nav.navigate(ServerRoute) },
        onPhone = cloud?.let { open ->
            {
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
