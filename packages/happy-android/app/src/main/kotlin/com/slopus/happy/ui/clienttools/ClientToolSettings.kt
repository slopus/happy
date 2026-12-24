package com.slopus.happy.ui.clienttools

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.clienttools.ClientToolRegistry
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.connection.AgentPage
import com.slopus.happy.ui.page
import com.slopus.happy.ui.settings.SettingsCard
import com.slopus.happy.ui.settings.SettingsEntry
import com.slopus.happy.ui.settings.SettingsSection
import com.slopus.happy.ui.settings.SettingsTile
import com.slopus.happy.ui.settings.SettingsTiles
import kotlinx.serialization.Serializable

/** What [connectionId]'s agents may always do in this app. */
@Serializable data class ClientToolSettingsRoute(val connectionId: String)

object ClientToolSettingsTags {
    const val ROW = "settings.clientTools"
    const val EMPTY = "clientTools.settings.empty"
    fun tool(name: String) = "clientTools.settings.$name"
    fun toggle(name: String) = "clientTools.settings.$name.switch"
}

internal fun NavGraphBuilder.clientToolSettingsRoutes(graph: AppGraph, nav: NavHostController) {
    page<ClientToolSettingsRoute> { entry ->
        val id = entry.toRoute<ClientToolSettingsRoute>().connectionId
        val allowances = graph.clientToolsProcess.allowances
        val allowed by allowances.allowed.collectAsStateWithLifecycle()
        ClientToolSettingsScreen(
            allowed = allowed[id].orEmpty(),
            onChange = { tool, on -> if (on) allowances.allow(id, tool) else allowances.revoke(id, tool) },
            onBack = { nav.popBackStack() },
        )
    }
}

/**
 * Settings' list of what the person chose Always allow for, each with a
 * switch that takes it back. One turned off stays while the page is open,
 * so it can be turned on again.
 */
@Composable
internal fun ClientToolSettingsScreen(allowed: Set<String>, onChange: (tool: String, on: Boolean) -> Unit, onBack: () -> Unit) {
    val opened = remember { allowed }
    val listed = (opened + allowed).sorted()
    AgentPage(stringResource(R.string.client_tools_title), onBack) {
        SettingsCard(
            SettingsSection(
                title = stringResource(R.string.client_tools_settings_allowed),
                rows = if (listed.isEmpty()) {
                    listOf(SettingsEntry(id = ClientToolSettingsTags.EMPTY, title = stringResource(R.string.client_tools_settings_empty), chevron = false))
                } else {
                    listed.map { tool ->
                        SettingsEntry(
                            id = ClientToolSettingsTags.tool(tool),
                            title = ClientToolRegistry.label(tool)?.let { stringResource(it) } ?: tool,
                            icon = { SettingsTile(Ionicon.PhonePortraitOutline, SettingsTiles.indigo) },
                            toggle = tool in allowed,
                            onToggle = { onChange(tool, it) },
                            toggleTag = ClientToolSettingsTags.toggle(tool),
                            chevron = false,
                        )
                    }
                },
                footer = stringResource(R.string.client_tools_settings_footer),
            ),
        )
    }
}

/** Whether Settings has the page: the server's agents have client tools, or did and something is still allowed. */
@Composable
internal fun clientToolsAvailable(graph: AppGraph, connectionId: String, session: com.slopus.happy.agent.AgentSession?): Boolean {
    val served = session?.clientTools?.served?.collectAsStateWithLifecycle()?.value == true
    val allowed by graph.clientToolsProcess.allowances.allowed.collectAsStateWithLifecycle()
    return served || connectionId in allowed
}
