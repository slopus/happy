package com.slopus.happy.ui.plugins

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.genui.Action
import com.slopus.happy.plugins.InstallationStatus
import com.slopus.happy.plugins.PluginsState
import com.slopus.happy.ui.components.Item
import com.slopus.happy.ui.components.ItemGroup
import com.slopus.happy.ui.components.ItemList
import com.slopus.happy.ui.components.Screen
import com.slopus.happy.ui.components.StackHeader
import com.slopus.happy.ui.genui.GenUiHost
import com.slopus.happy.ui.genui.GenUiView
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle

object PluginConfigurationTags {
    const val SCREEN = "pluginConfiguration.screen"
    const val ERROR = "pluginConfiguration.error"
    const val PROGRESS = "pluginConfiguration.progress"
    const val CANCEL = "pluginConfiguration.cancel"
    /** The row or button on an installation's page and its setup that opens this screen. */
    const val OPEN = "pluginConfiguration.open"
}

/**
 * Finish setup, the full screen an installation's configuration step opens
 * (iOS's "Finish Setup"): the step after signing in that asks the person
 * something, such as GitHub Custom App's "Choose what to connect". Under
 * the bar, why the last answer didn't work, in a soft danger banner; then
 * the plugin's Gen UI screen drawn bare on the page, on the 16 keylines
 * (a root card loses its frame), where a button or press whose action is
 * `tool` submits its element's key ([onSubmit]) and is never run as a
 * tool, and any other action is disabled; while an answer runs
 * ([InstallationStatus.Submitting] or [PluginActs.pending]) the screen
 * fades and stops answering presses and a spinner says it is connecting; Cancel setup at the
 * bottom ends the step without an answer. The route closes it once the
 * installation leaves the step.
 */
@Composable
fun PluginConfigurationScreen(
    state: PluginsState,
    installationId: String,
    acts: PluginActs,
    onSubmit: (elementKey: String) -> Unit,
    onCancel: () -> Unit,
    onBack: () -> Unit,
) {
    val colors = HappyTheme.colors
    val snapshot = (state as? PluginsState.Loaded)?.snapshot
    val installation = snapshot?.installations?.firstOrNull { it.id == installationId }
    val configuration = snapshot?.configurations?.get(installationId)
    val submitting = installation?.status == InstallationStatus.Submitting
    val locked = submitting || acts.pending != null
    // The lock is read when pressed, so the screen keeps its layout (a tappable row keeps its height) while it fades.
    val lockedNow by rememberUpdatedState(locked)
    val host = remember(onSubmit) {
        GenUiHost(
            onAction = { key, action -> if (!lockedNow && action is Action.Tool) onSubmit(key) },
            supports = { it is Action.Tool },
        )
    }
    Screen(header = { StackHeader(stringResource(R.string.plugins_step_finish), onBack) }, ground = colors.surface) {
        ItemList(modifier = Modifier.testTag(PluginConfigurationTags.SCREEN), ground = colors.surface) {
            if (installation == null) {
                ItemGroup {
                    if (state == PluginsState.Loading) Item(title = stringResource(R.string.plugins_loading), loading = true, showChevron = false)
                    else Item(title = stringResource(R.string.plugins_refused_gone), titleColor = colors.textSecondary, showChevron = false)
                }
                return@ItemList
            }
            Column(
                Modifier.fillMaxWidth().contentMaxWidth(LocalWindowLayout.current).padding(horizontal = StoreSpec.margin, vertical = 16.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                configuration?.error?.takeIf { !submitting }?.let {
                    Text(
                        it,
                        style = happyTextStyle(fontSize = 14, lineHeight = 20),
                        color = colors.textDestructive,
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .background(colors.textDestructive.copy(alpha = 0.1f))
                            .padding(horizontal = 14.dp, vertical = 12.dp)
                            .testTag(PluginConfigurationTags.ERROR)
                            .semantics { liveRegion = LiveRegionMode.Polite },
                    )
                }
                val screen = configuration?.screen
                if (screen != null) GenUiView(screen, Modifier.alpha(if (locked) 0.4f else 1f), host = host, inset = 0.dp, bare = true)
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
                TextButton(onClick = onCancel, enabled = !locked, contentPadding = PaddingValues(0.dp), modifier = Modifier.testTag(PluginConfigurationTags.CANCEL)) {
                    Text(
                        stringResource(R.string.plugins_configuration_cancel),
                        style = happyTextStyle(fontSize = 15, lineHeight = 20),
                        color = if (locked) colors.textSecondary else colors.textDestructive,
                    )
                }
                Spacer(Modifier.height(8.dp))
            }
        }
    }
    RefusalAlert(acts)
}
