package com.slopus.happy.ui.start

import com.slopus.happy.ui.connection.joinCloudWaitlist
import com.slopus.happy.ui.connection.openCloudOffer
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
 * straight to the way chosen: Happy Cloud's welcome with its waitlist
 * already joined, the ways to sign in showing and Back coming here
 * ([joinCloudWaitlist]), or [InstallDesktopRoute], whose ⋮ has the other
 * ways in; and under it
 * Scan QR code, Add's scanner ([add]), either way. Connect's is the same
 * screen ([com.slopus.happy.ui.connection.Connect]). Its ⋮ is
 * [InstallDesktop]'s.
 */
@Composable
fun Start(graph: AppGraph, nav: NavHostController, add: ConnectFlow, onClose: (() -> Unit)? = null) {
    // Nothing to read from disk: the first frame is the whole screen.
    ReportDrawn()

    // Null in a build without Happy Cloud: Start then pairs a computer either way.
    val cloud = graph.cloudAccount
    StartScreen(
        connecting = add.isLoading,
        onStart = { way ->
            when {
                way != StartWay.Cloud || cloud == null -> nav.navigate(InstallDesktopRoute)
                // The variants under comparison that open on the offer (debug builds only).
                StartVariants.current.opensOnOffer -> nav.openCloudOffer(cloud)
                else -> nav.joinCloudWaitlist(cloud)
            }
        },
        onScan = add::scan,
        onClose = onClose,
        customServerLabel = rememberCustomServerLabel(graph),
        onEnterLink = { add.enteringLink = true },
        onRestore = { nav.navigate(RestoreRoute) },
        onServer = { nav.navigate(ServerRoute) },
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
