package com.slopus.happy.ui.chat

import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.collapse
import androidx.compose.ui.semantics.expand
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import com.slopus.happy.R
import com.slopus.happy.chat.ToolRun
import com.slopus.happy.chat.WorkHeaderPlacement
import com.slopus.happy.chat.tools.toolActivityLabel
import com.slopus.happy.text.pluralResource
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.theme.HappyTheme

object ToolRunHeaderTags {
    const val HEADER = "toolRun.header"
    const val COUNT = "toolRun.count"
    const val LATEST = "toolRun.latest"
    const val CHEVRON = "toolRun.chevron"
}

/**
 * The one-line toggle for a run of consecutive tool calls (fork-only, no
 * happy-app counterpart). It wears [AgentWorkGroupHeader]'s spec, so the
 * two folds read alike: centred in the chat's max width, 8 above and below;
 * the row 16 in, at least 28 high, 4 above and below, radius 4, 0.6 while
 * pressed; 13/20 secondary text on one line, then 6 on a 13 chevron.
 * Leading: "12 tool calls", 6, the latest call's activity label (ellipsized
 * first), chevron forward while folded and up while open. Trailing, under
 * an open run: "Hide" and the up chevron. The run's rows are list items
 * beside it; the header never grows.
 */
@Composable
fun ToolRunHeader(
    run: ToolRun,
    expanded: Boolean,
    onToggle: () -> Unit,
    modifier: Modifier = Modifier,
    placement: WorkHeaderPlacement = WorkHeaderPlacement.Leading,
) {
    val colors = HappyTheme.colors
    val trailing = placement == WorkHeaderPlacement.Trailing
    val text = rememberToolText()
    val count = pluralResource(R.plurals.chat_tool_run_count, run.count, run.count)
    val latest = remember(run.latest, text) { toolActivityLabel(run.latest.message.tool, text) }
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    Row(
        modifier = modifier
            .contentMaxWidth(LocalWindowLayout.current)
            .padding(vertical = AgentWorkGroupHeaderSpec.marginVertical, horizontal = AgentWorkGroupHeaderSpec.marginHorizontal)
            .testTag(ToolRunHeaderTags.HEADER)
            .fillMaxWidth()
            .defaultMinSize(minHeight = AgentWorkGroupHeaderSpec.minHeight)
            .alpha(if (pressed) AgentWorkGroupHeaderSpec.PRESSED_OPACITY else 1f)
            .clip(RoundedCornerShape(AgentWorkGroupHeaderSpec.radius))
            .clickable(interaction, indication = null, role = Role.Button, onClick = onToggle)
            .semantics { if (trailing || expanded) collapse { onToggle(); true } else expand { onToggle(); true } }
            .padding(vertical = AgentWorkGroupHeaderSpec.paddingVertical),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(AgentWorkGroupHeaderSpec.gap),
    ) {
        Text(
            if (trailing) stringResource(R.string.tool_group_hide) else count,
            style = AgentWorkGroupHeaderSpec.text,
            color = colors.textSecondary,
            maxLines = 1,
            modifier = Modifier.testTag(ToolRunHeaderTags.COUNT),
        )
        if (!trailing) {
            Text(
                latest,
                style = AgentWorkGroupHeaderSpec.text,
                color = colors.textSecondary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f, fill = false).testTag(ToolRunHeaderTags.LATEST),
            )
        }
        Icon(
            if (trailing || expanded) Ionicon.ChevronUp else Ionicon.ChevronForward,
            AgentWorkGroupHeaderSpec.chevron,
            colors.textSecondary,
            Modifier.testTag(ToolRunHeaderTags.CHEVRON),
        )
    }
}
