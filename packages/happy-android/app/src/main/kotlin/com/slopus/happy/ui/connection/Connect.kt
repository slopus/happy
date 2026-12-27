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

/** The account menu and Settings open the first screen with a close button. */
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
    Start(graph, nav, add, onClose = { nav.popBackStack() })
}
