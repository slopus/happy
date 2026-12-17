package com.slopus.happy.ui.connection

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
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
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.artifacts.CollaborativeType
import com.slopus.happy.pages.PageLine
import com.slopus.happy.ui.artifacts.artifactTile
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.theme.HappyTheme

/**
 * What home's pages do (happy-cluster's docs/sidebar-folders-mentions-presence.md §2): a page
 * opens its artifact and its chevron folds its pages away; where the person may arrange the pages
 * ([onNew], [onRemove]), a hold adds a page inside it or takes it out of the tree.
 */
@Immutable
class PageControls(
    val onOpen: (PageLine) -> Unit,
    val onToggle: (String) -> Unit,
    /** A new page under the one named, null at the top level. */
    val onNew: ((parentId: String?) -> Unit)? = null,
    val onRemove: ((String) -> Unit)? = null,
)

internal object PageRowSpec {
    /** Each level in from the one above: a step, not a whole mark's lane, so 8 levels still leave a title room. */
    val indent = 18.dp
    val chevron = 16.dp
}

object PageTags {
    fun toggle(artifactId: String) = "pages.toggle.$artifactId"
}

/** One page, [PageLine.depth] steps in: its artifact's kind on its tile, its title, and a chevron where it has pages. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun PageRow(line: PageLine, controls: PageControls?) {
    val colors = HappyTheme.colors
    val (glyph, tile) = artifactTile(line.type ?: CollaborativeType.DOCUMENT)
    var menu by remember { mutableStateOf(false) }
    val inside = stringResource(R.string.pages_new_inside)
    val remove = stringResource(R.string.pages_remove)
    val actions = remember(controls, line.artifactId, line.depth, inside, remove) {
        buildList {
            // Only where a page still fits under it (§2.1's 8 levels).
            if (line.depth + 1 < com.slopus.happy.pages.Pages.DEPTH) controls?.onNew?.let { run -> add(HoldAction(inside, Ionicon.Add) { run(line.artifactId) }) }
            controls?.onRemove?.let { run -> add(HoldAction(remove, Ionicon.RemoveCircleOutline, destructive = true) { run(line.artifactId) }) }
        }
    }
    Box {
        Row(
            modifier = Modifier
                .fillMaxSize()
                .combinedClickable(role = Role.Button, onClick = { controls?.onOpen?.invoke(line) }, onLongClick = { menu = true }.takeIf { actions.isNotEmpty() })
                .padding(start = AgentHomeSpec.markInset + PageRowSpec.indent * line.depth, end = AgentHomeSpec.paddingEnd - 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(modifier = Modifier.size(AgentHomeSpec.mark).testTag(AgentHomeTags.ROW_MARK)) { TileMark(glyph, tile) }
            Text(
                line.title.trim().ifEmpty { stringResource(R.string.document_untitled) },
                style = AgentHomeSpec.title,
                color = colors.text,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(start = AgentHomeSpec.markGap).weight(1f).testTag(AgentHomeTags.ROW_TITLE),
            )
            if (line.hasPages) {
                IconButton(onClick = { controls?.onToggle?.invoke(line.artifactId) }, modifier = Modifier.size(28.dp).testTag(PageTags.toggle(line.artifactId))) {
                    Icon(
                        Ionicon.ChevronDown, PageRowSpec.chevron, colors.textSecondary,
                        contentDescription = stringResource(R.string.pages_toggle),
                        modifier = Modifier.rotate(if (line.folded) -90f else 0f),
                    )
                }
            }
        }
        ActionMenu(menu, actions) { menu = false }
    }
}
