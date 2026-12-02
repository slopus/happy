package com.slopus.happy.ui.start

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
 * The first screen: its toggle between Happy Cloud and My computer while
 * Happy Cloud is offered (the build, PostHog's flag, the first screen's ten
 * taps or Settings' switch), and Start straight to the way
 * chosen: Happy Cloud's sign-in ([LocalCloudConnect]) or
 * [InstallDesktopRoute], whose ⋮ has the other ways in. Connect's is the
 * same screen ([com.slopus.happy.ui.connection.Connect]).
 */
@Composable
@Suppress("UNUSED_PARAMETER")
fun Start(graph: AppGraph, nav: NavHostController, add: ConnectFlow, onClose: (() -> Unit)? = null) {
    // Nothing to read from disk: the first frame is the whole screen.
    ReportDrawn()

    val cloud = LocalCloudConnect.current
    StartScreen(
        connecting = add.isLoading,
        cloudOffered = cloud != null,
        onStart = { way -> if (way == StartWay.Cloud && cloud != null) cloud() else nav.navigate(InstallDesktopRoute) },
        onClose = onClose,
        // Ten taps turn Happy Cloud on, where the build has it ([com.slopus.happy.config.HappyCloudSetting.turnOnFromStart]).
        onTurnOnCloud = graph.happyCloud::turnOnFromStart.takeIf { graph.cloudAccount != null },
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

    InstallDesktopScreen(
        scanning = add.isLoading,
        customServerLabel = customServerLabel,
        onBack = { nav.popBackStack() },
        onScan = add::scan,
        onOpenSite = { uriHandler.openUri(DESKTOP_URL) },
        onEnterLink = { add.enteringLink = true },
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
