package com.slopus.happy.ui.spaces

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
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
import com.slopus.happy.spaces.SpaceResult
import com.slopus.happy.spaces.SpacesPage
import com.slopus.happy.ui.artifacts.PlaceScaffold
import com.slopus.happy.ui.cards.CardHeading
import com.slopus.happy.ui.cards.CardListSpec
import com.slopus.happy.ui.cards.CardNote
import com.slopus.happy.ui.cards.CardRow
import com.slopus.happy.ui.cards.CardTile
import com.slopus.happy.ui.components.HomeCardPlace
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.connection.AgentSearchField
import com.slopus.happy.ui.connection.AgentTopBar
import com.slopus.happy.ui.connection.BarIconButton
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

@Composable
internal fun spaceVersion(preview: Boolean, number: Int): String =
    stringResource(if (preview) R.string.spaces_draft_version else R.string.spaces_live_version, number)

internal data class SpaceList(val joined: SpacesPage, val discover: SpacesPage)

/** Artifacts' bar and search over two inset cards. Each line has the standard 40 tile and a separate 48-high action target. */
@Composable
internal fun SpacesScreen(
    list: SpaceList?,
    query: String,
    onQuery: (String) -> Unit,
    people: Map<String, TeamUser>,
    onBack: () -> Unit,
    onOpen: (Space) -> Unit,
    onJoin: (Space, Boolean) -> Unit,
    onMore: (joined: Boolean) -> Unit,
    onRetry: () -> Unit,
    busy: Boolean = false,
    failed: Boolean = false,
) {
    var searching by rememberSaveable { mutableStateOf(query.isNotEmpty()) }
    val focus = LocalFocusManager.current
    val close = { focus.clearFocus(); searching = false; onQuery("") }
    BackHandler(enabled = searching, onBack = close)
    val search = stringResource(R.string.spaces_search)
    PlaceScaffold(
        title = stringResource(R.string.spaces_title), onBack = onBack, tag = "spaces.list",
        actions = { BarIconButton(Ionicon.SearchOutline, search, { searching = true }, Modifier.testTag("spaces.search")) },
        bar = if (!searching) null else {
            {
                AgentTopBar(
                    tag = "spaces.search.bar", container = HappyTheme.colors.surface,
                    navigationIcon = { BarIconButton(Ionicon.ArrowBack, stringResource(R.string.common_back), close) },
                    title = { AgentSearchField(query, { onQuery(it.take(256)) }, placeholder = search) },
                    actions = { if (query.isNotEmpty()) BarIconButton(Ionicon.Close, stringResource(R.string.agent_search_clear), { onQuery("") }) },
                )
            }
        },
    ) {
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
                            leading = { CardTile(Ionicon.LayersOutline, if (space.previewOnly) RowTile.Indigo else RowTile.Blue) },
                            action = {
                                if (space.joined != null && space.publishedVersion != null) {
                                    TextButton(onClick = { onJoin(space, !joined) }, enabled = !busy, modifier = Modifier.heightIn(min = 48.dp).testTag("space.join.${space.id}")) {
                                        Text(stringResource(if (joined) R.string.surface_leave else R.string.messaging_join),
                                            color = if (joined) HappyTheme.colors.textSecondary else HappyTheme.colors.textLink)
                                    }
                                } else Icon(Ionicon.ChevronForward, 18.dp, HappyTheme.colors.textSecondary)
                            },
                        )
                    }
                    if (section.nextPageCursor != null) item {
                        TextButton(onClick = { onMore(joined) }, enabled = !busy) { Text(stringResource(R.string.common_load_more)) }
                    }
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
