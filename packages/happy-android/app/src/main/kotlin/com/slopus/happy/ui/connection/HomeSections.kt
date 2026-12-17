package com.slopus.happy.ui.connection

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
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

object HomeSectionTags {
    fun title(key: String) = "home.section.$key"
    fun add(key: String) = "home.section.$key.add"
}

/**
 * What a section title's + does, desktop's section actions: Bots asks the
 * Chief of Staff for a new bot (Happy Cloud makes bots through it), Recent
 * starts new work, Channels makes or browses channels, Direct messages
 * starts one, Folders makes a folder. A null leaves the title without a +.
 */
@Immutable
class HomeSectionAdds(
    val onNewBot: (() -> Unit)? = null,
    val onNewThread: (() -> Unit)? = null,
    val messaging: MessagingRowActions? = null,
    /** Folders' +: a new folder (docs/sidebar-folders-mentions-presence.md §1). */
    val onNewFolder: (() -> Unit)? = null,
    /** Pages' +: a new page at the top level (§2). */
    val onNewPage: (() -> Unit)? = null,
)

/**
 * A section's title over its card (Steve: every section keeps its title on
 * a phone), on the pin groups' title metrics so a folder's title and a
 * section's read as one kind (the caller holds it to the content column): 15 semibold, secondary, at least 36 high,
 * from the rows' mark lane; the + a 28 button at its end, where a group's
 * ⋯ is.
 */
@Composable
internal fun HomeSectionTitle(section: AgentFeedSection, adds: HomeSectionAdds?, modifier: Modifier = Modifier) {
    val title = when (section) {
        AgentFeedSection.Spaces -> stringResource(R.string.spaces_title)
        AgentFeedSection.Bots -> stringResource(R.string.sidebar_bots)
        AgentFeedSection.Tasks -> stringResource(R.string.pins_recent)
        AgentFeedSection.Projects -> stringResource(R.string.sidebar_projects)
        AgentFeedSection.Channels -> stringResource(R.string.messaging_channels)
        AgentFeedSection.DirectMessages -> stringResource(R.string.messaging_direct_messages)
        AgentFeedSection.Folders -> stringResource(R.string.folders_title)
        AgentFeedSection.Pages -> stringResource(R.string.pages_title)
        AgentFeedSection.Places, AgentFeedSection.Pinned -> return
    }
    val colors = HappyTheme.colors
    Row(
        modifier
            .fillMaxWidth()
            .heightIn(min = PinGroupSpec.minHeight)
            .testTag(HomeSectionTags.title(section.key))
            .padding(start = PinGroupSpec.start, end = PinGroupSpec.end, bottom = PinGroupSpec.bottom),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            title,
            style = PinGroupSpec.title,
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
        AgentFeedSection.Tasks -> stringResource(R.string.agent_search_new_task) to (adds?.onNewThread ?: return)
        AgentFeedSection.DirectMessages -> stringResource(R.string.messaging_new_dm) to (messaging?.onNewDm ?: return)
        AgentFeedSection.Folders -> stringResource(R.string.folders_new) to (adds?.onNewFolder ?: return)
        AgentFeedSection.Pages -> stringResource(R.string.pages_new) to (adds?.onNewPage ?: return)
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
        if (section == AgentFeedSection.Channels && messaging != null) {
            HappyDropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                HappyMenuItem(stringResource(R.string.messaging_create_channel), { menu = false; messaging.onCreate() }, leading = { Icon(Ionicon.CreateOutline, 20.dp, colors.text) })
                HappyMenuItem(stringResource(R.string.messaging_browse_channels), { menu = false; messaging.onBrowse() }, leading = { Icon(Ionicon.SearchOutline, 20.dp, colors.text) })
            }
        }
    }
}
