package com.slopus.happy.ui.plugins

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.genui.Action
import com.slopus.happy.plugins.InstallationStatus
import com.slopus.happy.plugins.PluginConfiguration
import com.slopus.happy.ui.genui.GenUiHost
import com.slopus.happy.ui.genui.GenUiView
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle

object PluginConfigurationTags {
    const val PANEL = "pluginConfiguration.panel"
    const val ERROR = "pluginConfiguration.error"
    const val PROGRESS = "pluginConfiguration.progress"
    const val CANCEL = "pluginConfiguration.cancel"
}

/**
 * An installation's configuration step, the one after signing in that asks
 * the person something (GitHub Custom App's "Choose what to connect"): why
 * the last answer didn't work, in the danger colour, above the screen; the
 * screen drawn by the Gen UI renderer, where a button or press whose action
 * is `tool` submits its element's key ([onSubmit]) and is never run as a
 * tool, and any other action is disabled; while an answer runs
 * ([InstallationStatus.Submitting] or [busy]), every button fades and
 * stops, and a spinner says it is connecting; then Cancel, under it, which
 * ends the step without an answer. 12 between the parts; the screen keeps
 * its own card frame.
 */
@Composable
fun ConfigurationPanel(
    status: InstallationStatus,
    configuration: PluginConfiguration?,
    /** A submit or cancel this page sent is still on its way. */
    busy: Boolean,
    onSubmit: (elementKey: String) -> Unit,
    onCancel: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = HappyTheme.colors
    val submitting = status == InstallationStatus.Submitting
    val locked = submitting || busy
    // A new host when the lock changes, so every button redraws enabled or faded.
    val host = remember(locked, onSubmit) {
        GenUiHost(
            onAction = { key, action -> if (!locked && action is Action.Tool) onSubmit(key) },
            supports = { !locked && it is Action.Tool },
        )
    }
    Column(modifier.fillMaxWidth().testTag(PluginConfigurationTags.PANEL), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        configuration?.error?.takeIf { !submitting }?.let {
            Text(
                it,
                style = happyTextStyle(fontSize = 14, lineHeight = 20),
                color = colors.textDestructive,
                modifier = Modifier.testTag(PluginConfigurationTags.ERROR).semantics { liveRegion = LiveRegionMode.Polite },
            )
        }
        val screen = configuration?.screen
        if (screen != null) {
            GenUiView(screen, host = host, inset = 0.dp, framed = true)
        }
        if (submitting || screen == null) {
            Row(
                Modifier.heightIn(min = 24.dp).testTag(PluginConfigurationTags.PROGRESS).semantics { liveRegion = LiveRegionMode.Polite },
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                CircularProgressIndicator(Modifier.size(16.dp), color = colors.textSecondary, strokeWidth = 2.dp)
                Text(
                    stringResource(if (submitting) R.string.plugins_status_submitting else R.string.plugins_configuration_loading),
                    style = happyTextStyle(fontSize = 14, lineHeight = 20),
                    color = colors.textSecondary,
                )
            }
        }
        // The server refuses a cancel while an answer runs.
        TextButton(onClick = onCancel, enabled = !locked, modifier = Modifier.testTag(PluginConfigurationTags.CANCEL)) {
            Text(
                stringResource(R.string.plugins_configuration_cancel),
                style = happyTextStyle(fontSize = 15, lineHeight = 20),
                color = if (locked) colors.textSecondary else colors.textDestructive,
            )
        }
    }
}
