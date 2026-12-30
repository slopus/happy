package com.slopus.happy.ui.connection

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.ServerReceipts
import com.slopus.happy.agent.ServerSettings
import com.slopus.happy.agent.ServerSettingsEditor
import com.slopus.happy.ui.components.Item
import com.slopus.happy.ui.components.ItemGroup
import com.slopus.happy.ui.components.LoadingIndicator
import com.slopus.happy.ui.settings.SettingsCard
import com.slopus.happy.ui.settings.SettingsEntry
import com.slopus.happy.ui.settings.SettingsSection
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import java.text.NumberFormat
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonPrimitive

/** An owner's settings for the whole server (desktop's Settings › Administration). */
@Serializable data class AgentServerRoute(val connectionId: String)

object ServerSettingsTags {
    const val ROW = "agentSettings.server"
    const val LOADING = "serverSettings.loading"
    const val FAILED = "serverSettings.failed"
    const val HAPPY_MCP = "serverSettings.happyMcp"
    const val HAPPY_MCP_ROW = "serverSettings.happyMcpRow"
    const val RECEIPTS = "serverSettings.receipts"
    const val RECEIPTS_ROW = "serverSettings.receiptsRow"
    fun days(days: Int) = "serverSettings.days.$days"
    fun members(members: Int) = "serverSettings.members.$members"
}

class ServerSettingsActions(
    val onBack: () -> Unit = {},
    val onRetry: () -> Unit = {},
    val onHappyMcp: (Boolean) -> Unit = {},
    val onEnabled: (Boolean) -> Unit = {},
    val onReadTimesDays: (Int) -> Unit = {},
    val onSmallGroup: (Int) -> Unit = {},
)

/**
 * Settings › Server, for the server's owner only. Supported servers have a General card
 * with Happy MCP above Read receipts. The switch (off, every message shows one tick),
 * Keep read times (Don't keep, 7 days, 30 days, 90 days, 1 year), and Read times in
 * conversations up to (10 to 1,000 members), each a choice with a check, idle while receipts
 * are off. A value set some other way is listed after the choices.
 */
@Composable
fun ServerSettingsScreen(state: ServerSettingsEditor.State, actions: ServerSettingsActions) {
    AgentPage(stringResource(R.string.server_settings_title), actions.onBack) {
        val settings = state.settings
        when {
            settings != null -> {
                settings.happyMcpEnabled?.let { enabled ->
                    SettingsCard(
                        SettingsSection(
                            listOf(
                                SettingsEntry(
                                    id = ServerSettingsTags.HAPPY_MCP_ROW,
                                    title = stringResource(R.string.server_happy_mcp),
                                    toggle = enabled,
                                    onToggle = actions.onHappyMcp,
                                    toggleTag = ServerSettingsTags.HAPPY_MCP,
                                    chevron = false,
                                    loading = state.savingHappyMcp,
                                ),
                            ),
                            title = stringResource(R.string.cloud_settings_general),
                            footer = stringResource(R.string.cloud_settings_happy_mcp_footer),
                        ),
                    )
                }
                for (section in serverReceiptsSections(settings.receipts, state.savingReceipts, actions)) SettingsCard(section)
            }
            state.failed -> ItemGroup(footer = stringResource(R.string.server_settings_failed), modifier = Modifier.testTag(ServerSettingsTags.FAILED)) {
                Item(title = stringResource(R.string.common_retry), titleColor = HappyTheme.colors.textLink, showChevron = false, onClick = actions.onRetry)
            }
            else -> Box(Modifier.fillMaxWidth().padding(32.dp).testTag(ServerSettingsTags.LOADING), contentAlignment = Alignment.Center) { LoadingIndicator() }
        }
        if (state.saveFailed) {
            Text(
                stringResource(R.string.server_settings_save_failed),
                style = happyTextStyle(fontSize = 13, lineHeight = 18),
                color = HappyTheme.colors.textDestructive,
                modifier = Modifier.padding(horizontal = 32.dp, vertical = 8.dp),
            )
        }
    }
}

@Composable
private fun serverReceiptsSections(receipts: ServerReceipts, saving: Boolean, actions: ServerSettingsActions): List<SettingsSection> {
    val on = receipts.enabled
    val days = (ServerReceipts.DAYS + receipts.readTimesDays).distinct()
    val members = (ServerReceipts.MEMBERS + receipts.smallGroupMaxMembers).distinct()
    return listOf(
        SettingsSection(
            listOf(
                SettingsEntry(
                    id = ServerSettingsTags.RECEIPTS_ROW,
                    title = stringResource(R.string.receipts_conversation),
                    toggle = on,
                    onToggle = actions.onEnabled,
                    toggleTag = ServerSettingsTags.RECEIPTS,
                    chevron = false,
                    loading = saving,
                ),
            ),
            title = stringResource(R.string.receipts_conversation),
            footer = stringResource(R.string.server_receipts_footer),
        ),
        SettingsSection(
            days.map { value ->
                SettingsEntry(
                    id = ServerSettingsTags.days(value),
                    title = daysLabel(value),
                    checked = value == receipts.readTimesDays,
                    chevron = false,
                    enabled = on,
                    onClick = { if (on && value != receipts.readTimesDays) actions.onReadTimesDays(value) },
                )
            },
            title = stringResource(R.string.server_read_times),
            footer = stringResource(R.string.server_read_times_footer),
        ),
        SettingsSection(
            members.map { value ->
                SettingsEntry(
                    id = ServerSettingsTags.members(value),
                    title = membersLabel(value),
                    checked = value == receipts.smallGroupMaxMembers,
                    chevron = false,
                    enabled = on,
                    onClick = { if (on && value != receipts.smallGroupMaxMembers) actions.onSmallGroup(value) },
                )
            },
            title = stringResource(R.string.server_small_group),
            footer = stringResource(R.string.server_small_group_footer),
        ),
    )
}

@Composable
private fun daysLabel(days: Int): String {
    val label = when (days) {
        0 -> stringResource(R.string.server_read_times_none)
        365 -> stringResource(R.string.server_read_times_year)
        else -> pluralStringResource(R.plurals.server_days, days, days)
    }
    return if (days == ServerReceipts.DAYS_DEFAULT) stringResource(R.string.server_default, label) else label
}

@Composable
private fun membersLabel(members: Int): String {
    val label = pluralStringResource(R.plurals.server_members, members, NumberFormat.getIntegerInstance(LocalConfiguration.current.locales[0]).format(members))
    return if (members == ServerReceipts.MEMBERS_DEFAULT) stringResource(R.string.server_default, label) else label
}

/** The Server page over [connectionId]'s [ServerSettingsEditor], followed while it shows. */
@Composable
internal fun ServerSettingsPage(graph: AppGraph, nav: NavHostController, connectionId: String) {
    val session = remember(connectionId) { graph.agentSessions.session(connectionId) } ?: return
    val permissions by session.permissions.collectAsStateWithLifecycle()
    if (!permissions.owner) {
        LaunchedEffect(session) { nav.popBackStack() }
        return
    }
    val editor = session.serverSettings
    DisposableEffect(editor) {
        val following = editor.follow()
        onDispose { following.close() }
    }
    val state by editor.current.collectAsStateWithLifecycle()
    val actions = remember(editor) {
        ServerSettingsActions(
            onBack = { nav.popBackStack() },
            onRetry = { editor.refresh() },
            onHappyMcp = { editor.change(ServerSettings.HAPPY_MCP, JsonPrimitive(it)) },
            onEnabled = { editor.change(ServerReceipts.ENABLED, JsonPrimitive(it)) },
            onReadTimesDays = { editor.change(ServerReceipts.READ_TIMES_DAYS, JsonPrimitive(it)) },
            onSmallGroup = { editor.change(ServerReceipts.SMALL_GROUP, JsonPrimitive(it)) },
        )
    }
    ServerSettingsScreen(state, actions)
}
