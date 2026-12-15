package com.slopus.happy.ui.connection

import androidx.compose.runtime.Composable
import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.remember
import androidx.navigation.NavHostController
import com.slopus.happy.AppGraph
import com.slopus.happy.ui.connect.ConnectFlow
import kotlinx.serialization.Serializable

/**
 * Connect, the account menu's and Settings' Add: first launch's choices
 * ([com.slopus.happy.ui.start.StartChoices]) with ✕ at their top left, as
 * iOS's: scan Happy on a computer, or set up Happy Cloud on this phone.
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
    com.slopus.happy.ui.start.StartChoices(graph, nav, add, onClose = { nav.popBackStack() })
}
