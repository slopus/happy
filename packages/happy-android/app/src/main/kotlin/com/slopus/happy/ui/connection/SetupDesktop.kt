package com.slopus.happy.ui.connection

import androidx.activity.compose.BackHandler
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.navigation.NavHostController
import com.slopus.happy.AppGraph
import com.slopus.happy.ui.connect.ConnectFlow
import com.slopus.happy.ui.start.DesktopGuide
import com.slopus.happy.ui.start.InstallDesktop
import kotlinx.serialization.Serializable

/** Setup desktop app for the Happy Cloud server of connection [connectionId], over its home. */
@Serializable data class SetupDesktopRoute(val connectionId: String)

/**
 * The last of a Happy Cloud server's onboarding walked on this phone
 * ([com.slopus.happy.onboarding.CloudOnboardingMarks.desktopOffers]),
 * after every step the server asks for: Happy Cloud's guide
 * ([DesktopGuide.Cloud]), "Setup desktop app", with Resume mobile
 * onboarding to click on the computer. Scan QR code is Add's scanner, whose
 * code signs the computer in once the four emoji match, which answers this
 * for good. Skip for now, and the system back, answer it too and show the
 * server, which is open under it already: never offered again on this
 * phone, and never a step that holds the person.
 */
@Composable
internal fun SetupDesktopEntry(graph: AppGraph, nav: NavHostController, add: ConnectFlow, route: SetupDesktopRoute) {
    val server = remember(route.connectionId) { graph.agentConnections.accounts.value.firstOrNull { it.id == route.connectionId }?.server }
    val skip = {
        server?.let(graph.cloudOnboardingMarks::desktopSettled)
        nav.popBackStack()
        Unit
    }
    BackHandler(onBack = skip)
    InstallDesktop(graph, nav, add, DesktopGuide.Cloud, onSkip = skip)
}
