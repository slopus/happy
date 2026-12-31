package com.slopus.happy.ui.clienttools

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.clienttools.ClientToolDecision
import com.slopus.happy.clienttools.ClientToolDetail
import com.slopus.happy.clienttools.ClientToolPrompt
import com.slopus.happy.ui.components.DialogWindowMotion
import com.slopus.happy.ui.connection.AgentDrawerItems
import com.slopus.happy.ui.connection.teamPageTitle
import com.slopus.happy.ui.tablet.MainPanelKey
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.delay

object ClientToolPromptTags {
    const val PROMPT = "clientTools.prompt"
    const val CONVERSATION = "clientTools.prompt.conversation"
    const val ALLOW_ONCE = "clientTools.prompt.allowOnce"
    const val ALWAYS_ALLOW = "clientTools.prompt.alwaysAllow"
    const val DONT_ALLOW = "clientTools.prompt.dontAllow"
    fun detail(index: Int) = "clientTools.prompt.detail.$index"
}

object ClientToolPromptSpec {
    /** The buttons take no tap this long after a prompt comes up: one meant for what was there answers nothing. */
    const val ARM_MILLIS = 500L
    val label = happyTextStyle(fontSize = 13, lineHeight = 18)
    val value = happyTextStyle(fontSize = 15, lineHeight = 20)
}

/**
 * Asks the person whether an agent may do one thing in this app. The
 * question, labels and buttons are the app's own words; the conversation's
 * title and what the agent wrote stand apart in boxes, whole and as they
 * are. Closing it any way but a button is Don't allow.
 *
 * Not among the stack's overlays ([com.slopus.happy.ui.components.TrackOverlay]):
 * a link from outside puts those away, which would answer for the person.
 */
@Composable
internal fun ClientToolPromptDialog(prompt: ClientToolPrompt, title: (String) -> String?, onDecide: (ClientToolDecision) -> Unit) = key(prompt) {
    val colors = HappyTheme.colors
    var armed by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        delay(ClientToolPromptSpec.ARM_MILLIS)
        armed = true
    }
    val untitled = stringResource(R.string.client_tools_untitled)
    AlertDialog(
        onDismissRequest = { if (armed) onDecide(ClientToolDecision.DontAllow) },
        modifier = Modifier.testTag(ClientToolPromptTags.PROMPT),
        title = {
            DialogWindowMotion()
            Text(stringResource(prompt.tool.ask))
        },
        text = {
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Data(stringResource(R.string.client_tools_from), title(prompt.call.agentId) ?: untitled, ClientToolPromptTags.CONVERSATION)
                prompt.details.forEachIndexed { index, detail ->
                    val shown = when (detail.kind) {
                        ClientToolDetail.Kind.Text -> detail.value
                        ClientToolDetail.Kind.Conversation -> title(detail.value) ?: untitled
                        ClientToolDetail.Kind.Tab -> tabName(detail.value)
                    }
                    Data(stringResource(detail.label), shown, ClientToolPromptTags.detail(index))
                }
                prompt.tool.note?.let { Text(stringResource(it), style = ClientToolPromptSpec.label, color = colors.textSecondary) }
                if (!prompt.call.attended) Text(stringResource(R.string.client_tools_unattended), style = ClientToolPromptSpec.label, color = colors.textSecondary)
            }
        },
        confirmButton = {
            Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.End) {
                Choice(R.string.client_tools_allow_once, ClientToolPromptTags.ALLOW_ONCE, armed) { onDecide(ClientToolDecision.AllowOnce) }
                if (prompt.canAlwaysAllow) Choice(R.string.client_tools_always_allow, ClientToolPromptTags.ALWAYS_ALLOW, armed) { onDecide(ClientToolDecision.AlwaysAllow) }
                Choice(R.string.client_tools_dont_allow, ClientToolPromptTags.DONT_ALLOW, armed) { onDecide(ClientToolDecision.DontAllow) }
            }
        },
    )
}

@Composable
private fun Choice(label: Int, tag: String, enabled: Boolean, onClick: () -> Unit) {
    TextButton(onClick = { if (enabled) onClick() }, modifier = Modifier.testTag(tag)) { Text(stringResource(label)) }
}

/** Words that aren't the app's, in a box of their own under the app's [label]. */
@Composable
private fun Data(label: String, value: String, tag: String) {
    val colors = HappyTheme.colors
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(label, style = ClientToolPromptSpec.label, color = colors.textSecondary)
        Text(
            value,
            style = ClientToolPromptSpec.value,
            color = colors.text,
            modifier = Modifier.fillMaxWidth().background(colors.surfaceSelected, RoundedCornerShape(10.dp)).padding(horizontal = 12.dp, vertical = 10.dp).testTag(tag),
        )
    }
}

/** A tab as the drawer names it. */
@Composable
private fun tabName(tab: String): String = when (tab) {
    AgentDrawerItems.HOME -> stringResource(R.string.common_home)
    MainPanelKey.SETTINGS -> stringResource(R.string.settings_title)
    MainPanelKey.INBOX -> stringResource(R.string.tabs_inbox)
    MainPanelKey.FEED -> stringResource(R.string.feed_title)
    MainPanelKey.ARTIFACTS -> stringResource(R.string.artifacts_title)
    MainPanelKey.AUTOMATIONS -> stringResource(R.string.automations_title)
    MainPanelKey.WIDGETS -> stringResource(R.string.widgets_title)
    MainPanelKey.PLUGINS -> stringResource(R.string.plugins_title)
    MainPanelKey.PIPELINES -> stringResource(R.string.pipelines_title)
    MainPanelKey.QUESTS -> teamPageTitle(AgentFeedRow.Quests)
    MainPanelKey.HANDBOOK -> teamPageTitle(AgentFeedRow.Handbook)
    MainPanelKey.MEMORY -> teamPageTitle(AgentFeedRow.Memory)
    MainPanelKey.FILES -> teamPageTitle(AgentFeedRow.Files)
    else -> tab
}
