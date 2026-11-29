package com.slopus.happy.ui.start

import com.slopus.happy.ui.connection.ConnectChoiceRoute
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

/** Connect's Local Happy, or the first screen's Start with no Happy Cloud ([InstallDesktopScreen]). */
@Serializable data object InstallDesktopRoute

/**
 * The first screen: Start opens Connect's choice ([ConnectChoiceRoute]: Happy
 * Cloud filled, Local Happy outlined) while Happy Cloud is offered (Settings'
 * switch), else [InstallDesktopRoute] at once. The other ways in are that
 * screen's ⋮.
 */
@Composable
@Suppress("UNUSED_PARAMETER")
fun Start(graph: AppGraph, nav: NavHostController, add: ConnectFlow) {
    // Nothing to read from disk: the first frame is the whole screen.
    ReportDrawn()

    val cloud = LocalCloudConnect.current != null
    StartScreen(
        connecting = add.isLoading,
        onStart = { if (cloud) nav.navigate(ConnectChoiceRoute) else nav.navigate(InstallDesktopRoute) },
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
