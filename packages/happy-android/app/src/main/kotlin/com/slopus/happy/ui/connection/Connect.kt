package com.slopus.happy.ui.connection

import androidx.compose.runtime.Composable
import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.remember
import androidx.navigation.NavHostController
import com.slopus.happy.AppGraph
import com.slopus.happy.ui.connect.ConnectFlow
import com.slopus.happy.ui.start.Start
import kotlinx.serialization.Serializable

/**
 * Connect, the account menu's and Settings' Add: the first screen itself
 * ([Start]), its toggle between Happy Cloud and Self Hosted, Start straight
 * to the way chosen and Scan QR code under it. No ✕: onboarding's header
 * ([com.slopus.happy.ui.gates.ProvideOnboardingHeader]) is over it from
 * this first step on, and system back closes it. One screen asks where
 * agents run, however the person comes to it.
 */
@Serializable data object ConnectRoute

/** The account menu's Connect and Settings' Add ([rememberConnect]); null where nothing provides it (tests). */
val LocalConnect: ProvidableCompositionLocal<(() -> Unit)?> = compositionLocalOf { null }

/** What Connect does: the first screen ([ConnectRoute]). */
@Composable
fun rememberConnect(nav: NavHostController): () -> Unit = remember(nav) {
    { nav.navigate(ConnectRoute) { launchSingleTop = true } }
}

@Composable
fun Connect(graph: AppGraph, nav: NavHostController, add: ConnectFlow) {
    com.slopus.happy.ui.gates.ProvideOnboardingHeader(graph) { Start(graph, nav, add) }
}
