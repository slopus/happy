package com.slopus.happy.ui.connection

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.agent.AgentFeedSection
import com.slopus.happy.ui.components.HappyDropdownMenu
import com.slopus.happy.ui.components.HappyMenuItem
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.messaging.MessagingRowActions
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle

object HomeSectionTags {
    fun title(key: String) = "home.section.$key"
    fun add(key: String) = "home.section.$key.add"
}

/**
 * What a section title's + does, desktop's section actions: Bots asks the
 * Chief of Staff for a new bot (Happy Cloud makes bots through it), Recent
 * starts new work, Channels makes or browses channels, Direct messages
 * starts one. A null leaves the title without a +.
 */
@Immutable
class HomeSectionAdds(
    val onNewBot: (() -> Unit)? = null,
    val onNewThread: (() -> Unit)? = null,
    val messaging: MessagingRowActions? = null,
    /** A new tab folder in the space shown, from Recent's + beside New task; null where the server keeps none. */
    val onNewFolder: (() -> Unit)? = null,
)

/** A section title's metrics: it stands on the page, from the rows' marks' keyline ([AgentHomeSpec.markInset] in from the card's edge). */
object HomeSectionSpec {
    val start = AgentHomeSpec.cardInset + AgentHomeSpec.markInset
    val end = AgentHomeSpec.cardInset + 4.dp
    val minHeight = 36.dp
    /** Under a title, before its card. */
    val bottom = 6.dp
    val title = happyTextStyle(fontSize = 15, lineHeight = 20, weight = FontWeight.SemiBold)
}

/**
 * A section's title over its card (Steve: every section keeps its title on
 * a phone; the caller holds it to the content column): 15 semibold,
 * secondary, at least 36 high, from the rows' mark lane; the + a 28 button
 * at its end.
 */
@Composable
internal fun HomeSectionTitle(section: AgentFeedSection, adds: HomeSectionAdds?, modifier: Modifier = Modifier) {
    val title = when (section) {
        AgentFeedSection.Spaces -> stringResource(R.string.spaces_title)
        AgentFeedSection.Bots -> stringResource(R.string.sidebar_bots)
        AgentFeedSection.Tasks -> stringResource(R.string.pins_recent)
        AgentFeedSection.Projects -> stringResource(R.string.sidebar_projects)
        AgentFeedSection.Quests -> stringResource(R.string.quests_title)
        AgentFeedSection.Channels -> stringResource(R.string.messaging_channels)
        AgentFeedSection.DirectMessages -> stringResource(R.string.messaging_direct_messages)
        AgentFeedSection.Places -> return
    }
    val colors = HappyTheme.colors
    Row(
        modifier
            .fillMaxWidth()
            .heightIn(min = HomeSectionSpec.minHeight)
            .testTag(HomeSectionTags.title(section.key))
            .padding(start = HomeSectionSpec.start, end = HomeSectionSpec.end, bottom = HomeSectionSpec.bottom),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            title,
            style = HomeSectionSpec.title,
            color = colors.textSecondary,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f).semantics { heading() },
        )
        SectionAdd(section, adds)
    }
}

@Composable
private fun SectionAdd(section: AgentFeedSection, adds: HomeSectionAdds?) {
    val messaging = adds?.messaging
    val (label, run) = when (section) {
        AgentFeedSection.Bots -> stringResource(R.string.sidebar_new_bot) to (adds?.onNewBot ?: return)
        AgentFeedSection.Tasks -> stringResource(R.string.agent_search_new_task) to (adds?.onNewThread ?: adds?.onNewFolder ?: return)
        AgentFeedSection.DirectMessages -> stringResource(R.string.messaging_new_dm) to (messaging?.onNewDm ?: return)
        // Where the person may only join, the + is Browse: its glyph and name say so.
        AgentFeedSection.Channels -> stringResource(if (messaging?.canCreate == false) R.string.messaging_browse_channels else R.string.messaging_add_channels) to (messaging?.let { { } } ?: return)
        else -> return
    }
    var menu by remember { mutableStateOf(false) }
    val colors = HappyTheme.colors
    Box {
        IconButton(
            onClick = {
                when {
                    // With folders, Recent's + offers New task and New folder.
                    section == AgentFeedSection.Tasks && adds?.onNewFolder != null && adds.onNewThread != null -> menu = true
                    section != AgentFeedSection.Channels -> run()
                    messaging!!.canCreate -> menu = true
                    else -> messaging.onBrowse()
                }
            },
            modifier = Modifier.size(28.dp).testTag(HomeSectionTags.add(section.key)),
        ) {
            val browseOnly = section == AgentFeedSection.Channels && !messaging!!.canCreate
            Icon(if (browseOnly) Ionicon.SearchOutline else Ionicon.Add, 20.dp, colors.textSecondary, contentDescription = label)
        }
        if (section == AgentFeedSection.Tasks && adds?.onNewFolder != null && adds.onNewThread != null) {
            HappyDropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                HappyMenuItem(stringResource(R.string.agent_search_new_task), { menu = false; adds.onNewThread() }, leading = { Icon(Ionicon.CreateOutline, 20.dp, colors.text) })
                HappyMenuItem(stringResource(R.string.sidebar_layout_new_folder), { menu = false; adds.onNewFolder() }, leading = { Icon(Ionicon.FolderOutline, 20.dp, colors.text) })
            }
        }
        if (section == AgentFeedSection.Channels && messaging != null) {
            HappyDropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                HappyMenuItem(stringResource(R.string.messaging_create_channel), { menu = false; messaging.onCreate() }, leading = { Icon(Ionicon.CreateOutline, 20.dp, colors.text) })
                HappyMenuItem(stringResource(R.string.messaging_browse_channels), { menu = false; messaging.onBrowse() }, leading = { Icon(Ionicon.SearchOutline, 20.dp, colors.text) })
            }
        }
    }
}

/** One thing a held row's menu does; shown greyed, and doing nothing, where the person may not ([enabled]). */
@Immutable
data class HoldAction(val title: String, val icon: Ionicon, val destructive: Boolean = false, val enabled: Boolean = true, val run: () -> Unit)

/** What [actions] gives while [open], and what it gave last while the menu they are in fades out: emptied at once, it would shrink on its way. */
@Composable
internal fun menuActions(open: Boolean, actions: () -> List<HoldAction>): List<HoldAction> {
    val last = remember { arrayOf(emptyList<HoldAction>()) }
    if (open) last[0] = actions()
    return last[0]
}

/** [actions] as a Material drop-down. */
@Composable
internal fun ActionMenu(expanded: Boolean, actions: List<HoldAction>, onDismiss: () -> Unit) {
    val colors = HappyTheme.colors
    DropdownMenu(expanded = expanded, onDismissRequest = onDismiss) {
        for (action in actions) {
            val tint = when {
                !action.enabled -> colors.textSecondary
                action.destructive -> colors.textDestructive
                else -> colors.text
            }
            DropdownMenuItem(
                text = { Text(action.title, color = tint) },
                leadingIcon = { Icon(action.icon, 20.dp, tint) },
                enabled = action.enabled,
                onClick = {
                    onDismiss()
                    action.run()
                },
            )
        }
    }
}
