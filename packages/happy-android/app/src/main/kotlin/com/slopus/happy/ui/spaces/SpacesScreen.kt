package com.slopus.happy.ui.spaces

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.spaces.Space
import com.slopus.happy.spaces.SpaceTarget
import com.slopus.happy.spaces.SpaceResult
import com.slopus.happy.spaces.SpacesPage
import com.slopus.happy.ui.cards.CardHeading
import com.slopus.happy.ui.cards.CardListSpec
import com.slopus.happy.ui.cards.CardNote
import com.slopus.happy.ui.cards.CardRow
import com.slopus.happy.ui.cards.CardTile
import com.slopus.happy.ui.components.HomeCardPlace
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.connection.AgentPicture
import com.slopus.happy.ui.connection.RowTile
import com.slopus.happy.ui.conversation.ConversationRowSpec
import com.slopus.happy.ui.theme.HappyTheme

/** The transcript's 12-radius result card. A 40 tile precedes the title and version by 12. The whole card opens it. */
@Composable
internal fun SpaceCard(result: SpaceResult, open: (SpaceResult) -> Unit, modifier: Modifier = Modifier) {
    val colors = HappyTheme.colors
    Row(
        modifier.fillMaxWidth().padding(horizontal = ConversationRowSpec.marginHorizontal, vertical = ConversationRowSpec.marginVertical)
            .testTag("space.card").clip(RoundedCornerShape(ConversationRowSpec.cardRadius)).background(colors.surfaceHigh)
            .clickable(role = Role.Button) { open(result) }.padding(ConversationRowSpec.cardPadding),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        CardTile(Ionicon.LayersOutline, RowTile.Blue)
        Column(Modifier.weight(1f).padding(horizontal = CardListSpec.tileGap)) {
            Text(result.title.ifBlank { stringResource(R.string.spaces_space) }, style = CardListSpec.title.copy(fontWeight = FontWeight.SemiBold),
                color = colors.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
            val detail = when (result.joined) {
                true -> stringResource(R.string.spaces_joined)
                false -> stringResource(R.string.spaces_left)
                null -> stringResource(R.string.spaces_space) + " · " + spaceVersion(result.preview, result.number ?: 1)
            }
            Text(detail, style = ConversationRowSpec.notice, color = colors.textSecondary)
        }
        Icon(Ionicon.ChevronForward, 18.dp, colors.textSecondary)
    }
}

/** A Space's 40 tile: its own icon over its ThumbHash, else the Spaces glyph (indigo for a preview). */
@Composable
internal fun SpaceTile(space: Space) {
    val icon = space.icon
    if (icon != null) com.slopus.happy.ui.connection.EntityIconMark(icon, CardListSpec.tile, CardListSpec.tileRadius)
    else CardTile(Ionicon.LayersOutline, if (space.previewOnly) RowTile.Indigo else RowTile.Blue)
}

@Composable
internal fun spaceVersion(preview: Boolean, number: Int): String =
    stringResource(if (preview) R.string.spaces_draft_version else R.string.spaces_live_version, number)

internal data class SpaceList(val joined: SpacesPage, val discover: SpacesPage)

/** Two inset cards in Artifacts. Each line has the standard 40 tile and a separate 48-high action target. */
@Composable
internal fun SpacesScreen(
    list: SpaceList?,
    query: String,
    people: Map<String, TeamUser>,
    onOpen: (Space) -> Unit,
    onJoin: (Space, Boolean) -> Unit,
    onMore: (joined: Boolean) -> Unit,
    onRetry: () -> Unit,
    busy: Boolean = false,
    loading: Boolean = false,
    failed: Boolean = false,
    onPreview: (Space) -> Unit = {},
    onShare: (Space, Set<String>?) -> Unit = { _, _ -> },
    onDraft: (Space, Boolean) -> Unit = { _, _ -> },
    onFork: (SpaceTarget) -> Unit = {},
    onMemory: (SpaceTarget) -> Unit = {},
    /** Share… for a Space the reader may share; null where the server has no shares. */
    onShareWith: ((Space) -> Unit)? = null,
    onShareLink: ((Space) -> Unit)? = null,
    /** Change icon… for a Space the reader manages; null where the server keeps no icons. */
    onChangeIcon: ((Space) -> Unit)? = null,
    onRemoveIcon: ((Space) -> Unit)? = null,
) {
    val focus = LocalFocusManager.current
    val bottom = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
    key(query) {
        LazyColumn(
            Modifier.fillMaxSize().imePadding(), horizontalAlignment = Alignment.CenterHorizontally,
            contentPadding = PaddingValues(top = CardListSpec.contentTop, bottom = CardListSpec.contentBottom + bottom),
        ) {
            if (failed) item { RetryNote(onRetry) }
            if (list == null) {
                if (!failed) item { CardNote(stringResource(R.string.messaging_loading)) }
                return@LazyColumn
            }
            if (query.isNotBlank() && list.joined.spaces.isEmpty() && list.discover.spaces.isEmpty()) {
                item { CardNote(stringResource(R.string.spaces_no_matches)) }
                return@LazyColumn
            }
            for (joined in listOf(true, false)) {
                val section = if (joined) list.joined else list.discover
                if (section.spaces.isEmpty() && query.isNotBlank()) continue
                item("header:$joined") {
                    CardHeading(stringResource(if (joined) R.string.spaces_joined else R.string.plugins_tab_discover),
                        afterCard = !joined && (query.isBlank() || list.joined.spaces.isNotEmpty()))
                }
                if (section.spaces.isEmpty()) item { CardNote(stringResource(if (joined) R.string.spaces_joined_empty else R.string.spaces_discover_empty)) }
                itemsIndexed(section.spaces, key = { _, space -> "$joined:${space.id}" }) { index, space ->
                    val version = if (space.previewOnly) space.draftVersion else space.publishedVersion
                    val detail = listOfNotNull(
                        people[space.ownerUserId]?.name?.takeIf(String::isNotBlank),
                        version?.let { spaceVersion(space.previewOnly, it) },
                    ).joinToString(" · ")
                    CardRow(
                        HomeCardPlace(index == 0, index == section.spaces.lastIndex), space.title,
                        tag = "space.row.${space.id}", subtitle = detail, onClick = { focus.clearFocus(); onOpen(space) },
                        leading = { SpaceTile(space) },
                        action = {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                if (space.joined != null && space.publishedVersion != null) {
                                    TextButton(onClick = { onJoin(space, !joined) }, enabled = !busy, modifier = Modifier.heightIn(min = 48.dp).testTag("space.join.${space.id}")) {
                                        Text(stringResource(if (joined) R.string.surface_leave else R.string.messaging_join),
                                            color = if (joined) HappyTheme.colors.textSecondary else HappyTheme.colors.textLink)
                                    }
                                }
                                key(space.version) {
                                    SpaceMenu(space, people, busy, preview = { onPreview(space) },
                                        share = { onShare(space, it) }, draft = { onDraft(space, it) },
                                        fork = onFork, memory = onMemory,
                                        shareWith = onShareWith?.takeIf { space.canShare && space.publishedVersion != null }?.let { { it(space) } },
                                        shareLink = onShareLink?.takeIf { space.publishedVersion != null }?.let { { it(space) } },
                                        changeIcon = onChangeIcon?.takeIf { space.managed }?.let { { it(space) } },
                                        removeIcon = onRemoveIcon?.takeIf { space.managed && space.icon != null }?.let { { it(space) } })
                                }
                            }
                        },
                    )
                }
                if (section.nextPageCursor != null) item {
                    TextButton(onClick = { onMore(joined) }, enabled = !busy && !loading) { Text(stringResource(R.string.common_load_more)) }
                }
            }
        }
    }
}

/** A centred note, then a standard 48 action. */
@Composable
internal fun RetryNote(onRetry: () -> Unit, message: String = stringResource(R.string.spaces_unavailable)) {
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
        CardNote(message)
        TextButton(onClick = onRetry) { Text(stringResource(R.string.common_retry)) }
    }
}
