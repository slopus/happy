package com.slopus.happy.ui.monitor

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.monitor.SystemMonitorSource
import com.slopus.happy.ui.artifacts.PlaceScaffold
import com.slopus.happy.ui.artifacts.PlaceTags
import com.slopus.happy.ui.components.LoadingIndicator
import com.slopus.happy.ui.page
import com.slopus.happy.ui.surfaces.SeedlingEmpty
import com.slopus.happy.ui.surfaces.surfaceTitle
import kotlinx.serialization.Serializable

/** Settings › System monitor, for one agent connection. */
@Serializable data class SystemMonitorRoute(val connectionId: String)

object SystemMonitorTags {
    const val ROW = "agentSettings.systemMonitor"
    const val NONE = "monitor.none"
}

fun NavGraphBuilder.systemMonitorRoutes(graph: AppGraph, nav: NavHostController) {
    page<SystemMonitorRoute> { entry ->
        val route = entry.toRoute<SystemMonitorRoute>()
        val session = remember(route.connectionId) { graph.agentSessions.session(route.connectionId) }
        if (session == null) SystemMonitorNone { nav.popBackStack() }
        else SystemMonitorSettingsScreen(session) { nav.popBackStack() }
    }
}

/**
 * Settings › System monitor (desktop ce24ec454): the machine the agent
 * runs on, live, read only while the page is on screen ([MonitorModel]).
 * A system monitor is no Surface page any more: where health has no host
 * route the page reads through the first `system_monitor` Surface the
 * catalog lists, and with none says there is nothing to read yet
 * ([SystemMonitorSource.of]). It never makes one.
 */
@Composable
fun SystemMonitorSettingsScreen(session: AgentSession, onBack: () -> Unit) {
    val host by session.hostSystemMonitorAvailable.collectAsStateWithLifecycle()
    val catalog by session.surfaces.collectAsStateWithLifecycle()
    val title = stringResource(R.string.agent_search_kind_system_monitor)
    // Happy Cloud's catalog holds no Surface, so there the monitor is the host route's or none.
    val source = SystemMonitorSource.of(host, catalog)
    when {
        source != null -> {
            val model = viewModel(key = "monitor:${session.connectionId}:${source.resource}") { MonitorModel(session, source) }
            val state by model.feed.state.collectAsStateWithLifecycle()
            LifecycleResumeEffect(model) { model.resume(); onPauseOrDispose { model.pause() } }
            MonitorScreen(state, surfaceTitle(session, title), onBack)
        }
        !catalog.loaded -> PlaceScaffold(title, onBack, tag = "monitor.screen") { LoadingIndicator(Modifier.testTag(PlaceTags.LOADER)) }
        else -> SystemMonitorNone(onBack)
    }
}

@Composable
private fun SystemMonitorNone(onBack: () -> Unit) {
    PlaceScaffold(stringResource(R.string.agent_search_kind_system_monitor), onBack, tag = SystemMonitorTags.NONE) {
        SeedlingEmpty(stringResource(R.string.monitor_none))
    }
}
