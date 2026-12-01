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
 * Connect, the account menu's and Settings' Add while Happy Cloud is
 * offered: the first screen itself ([Start]), its toggle between Happy
 * Cloud and My computer and Start straight to the way chosen, with ✕ at
 * its top left, as iOS's. One screen asks where agents run, however the
 * person comes to it.
 */
@Serializable data object ConnectRoute

/** The account menu's Connect and Settings' Add ([rememberConnect]); null where nothing provides it (tests). */
val LocalConnect: ProvidableCompositionLocal<(() -> Unit)?> = compositionLocalOf { null }

/**
 * What Connect does: the first screen ([ConnectRoute]) while Happy Cloud is
 * offered ([cloud]); else Add's scanner, as before Happy Cloud.
 */
@Composable
fun rememberConnect(nav: NavHostController, add: ConnectFlow, cloud: (() -> Unit)?): () -> Unit {
    val offered = cloud != null
    return remember(nav, add, offered) {
        if (offered) ({ nav.navigate(ConnectRoute) { launchSingleTop = true } }) else add::scan
    }
}

@Composable
fun Connect(graph: AppGraph, nav: NavHostController, add: ConnectFlow) {
    Start(graph, nav, add, onClose = { nav.popBackStack() })
}
