package com.slopus.happy.ui.stickers

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.slopus.happy.R
import com.slopus.happy.stickers.EmojiCategory
import com.slopus.happy.stickers.EmojiKeyboardState
import com.slopus.happy.stickers.PanelTab
import com.slopus.happy.stickers.Sticker
import com.slopus.happy.stickers.StickerLibrary
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.launch

object StickerPanelTags {
    const val PANEL = "stickerPanel"
    const val SMILEY = "stickerPanel.smiley"
    const val EMOJI = "stickerPanel.emoji"
    const val STICKERS = "stickerPanel.stickers"
    const val STRIP = "stickerPanel.strip"
    const val SEARCH = "stickerPanel.search"
    const val SEARCH_CLEAR = "stickerPanel.search.clear"
    const val BACKSPACE = "stickerPanel.backspace"
    const val TABS = "stickerPanel.tabs"
    const val ASSISTANT = "stickerPanel.assistant"
    const val EMPTY = "stickerPanel.empty"
    const val LOADING = "stickerPanel.loading"
    const val RETRY = "stickerPanel.retry"
    const val OFFERS = "stickerOffers"
    fun tab(tab: PanelTab) = "stickerPanel.tab.${tab.name}"
    fun stripItem(id: String) = "stickerPanel.strip.$id"
    fun emoji(emoji: String) = "stickerPanel.emoji.$emoji"
    fun sticker(section: String, id: String) = "stickerPanel.sticker.$section.$id"
}

object StickerPanelSpec {
    val stripHeight = 40.dp
    val stripItem = 40.dp
    val stripIcon = 22.dp
    /** A pack's first sticker in the strip. */
    const val STRIP_STICKER = 28f
    val stripRadius = 10.dp
    val searchHeight = 36.dp
    val searchTop = 8.dp
    val searchRadius = 18.dp
    val side = 8.dp
    val emojiCell = 44.dp
    val stickerCell = 72.dp
    /** A sticker in its cell, its longest side. */
    const val STICKER = 60f
    /** The tabs float over the grid's foot; the grid's last row rests clear of them. */
    val tabsHeight = 36.dp
    val tabsFoot = 8.dp
    val gridFoot = 56.dp
    val backspace = 36.dp
    val glyph = happyTextStyle(fontSize = 28, lineHeight = 36)
    val heading = happyTextStyle(fontSize = 13, lineHeight = 18, weight = FontWeight.SemiBold)
    val body = happyTextStyle(fontSize = 14, lineHeight = 20)
    val tab = happyTextStyle(fontSize = 13, lineHeight = 18, weight = FontWeight.SemiBold)
}

/** One section of a panel's grid, and its icon in the strip over it. */
@Immutable
internal class PanelSection<T>(val id: String, val label: String, val items: List<T>, val icon: @Composable (tint: Color) -> Unit)

/**
 * What the composer's panel holds: Emoji and Stickers, the tab used last
 * open, Stickers at first. Each has a strip of its sections' icons on top (40 high) that jumps
 * to one and follows the scroll, over a grid with a 13/18 semibold heading
 * per section. The tabs are one capsule, 36 high, floating 8 over the foot;
 * backspace stands beside it at the end over the emoji.
 *
 * - **Emoji**: 44 cells, the glyph 28; the ones used last first, then
 *   Unicode's groups. A tap writes at the composer's caret.
 * - **Stickers**: a search field (36 high, 8 under the top) that takes an
 *   emoji or words; Recently used, Used on this server, then each pack, in
 *   72 cells, a sticker 60 and still, without outline or shadow. A tap
 *   sends at once; held, one shows large and plays. A member with no
 *   stickers of their own reads at the end who makes them, on one line
 *   that opens that conversation. Nothing here adds, saves, edits or
 *   orders a sticker.
 *
 * Without [sends], as while a forward waits, which no sticker can go with,
 * it is the emoji alone with no tabs; the tab used last stays as it was.
 */
@Composable
internal fun StickerPanel(ui: StickersUi, panel: ComposerPanel?, onInsert: (String) -> Unit, onErase: () -> Unit, modifier: Modifier = Modifier, sends: Boolean = true) {
    val state by ui.emoji.state.collectAsStateWithLifecycle()
    LaunchedEffect(ui) {
        ui.emoji.load()
        if (ui.library == null || ui.failed) ui.onRefresh()
    }
    val hold = remember { StickerHold() }
    val tab = if (sends) state.tab else PanelTab.Emoji
    Box(modifier.fillMaxSize()) {
        when (tab) {
            PanelTab.Emoji -> EmojiPane(state) { emoji ->
                onInsert(emoji)
                ui.emoji.used(emoji)
            }
            PanelTab.Stickers -> StickersPane(ui, panel, hold)
            null -> Unit
        }
        Box(Modifier.align(Alignment.BottomCenter).contentMaxWidth(LocalWindowLayout.current).fillMaxWidth().padding(horizontal = 12.dp).padding(bottom = StickerPanelSpec.tabsFoot)) {
            if (sends && tab != null) PanelTabs(tab, ui.emoji::choose, Modifier.align(Alignment.BottomCenter))
            if (tab == PanelTab.Emoji) {
                val label = stringResource(R.string.stickers_backspace)
                FloatingRound(Modifier.align(Alignment.BottomEnd).testTag(StickerPanelTags.BACKSPACE).semantics { contentDescription = label }, onErase) {
                    Icon(Ionicon.BackspaceOutline, StickerPanelSpec.stripIcon, HappyTheme.colors.textSecondary)
                }
            }
        }
    }
    StickerPreview(hold, ui.art)
}

@Composable
private fun FloatingRound(modifier: Modifier, onClick: () -> Unit, content: @Composable () -> Unit) {
    val colors = HappyTheme.colors
    Box(
        modifier.size(StickerPanelSpec.backspace).shadow(2.dp, CircleShape).clip(CircleShape).background(colors.surfaceHigh).clickable(role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { content() }
}

@Composable
private fun PanelTabs(tab: PanelTab, onChoose: (PanelTab) -> Unit, modifier: Modifier) {
    val colors = HappyTheme.colors
    Row(
        modifier.shadow(2.dp, CircleShape).clip(CircleShape).background(colors.surfaceHigh).padding(3.dp).testTag(StickerPanelTags.TABS),
    ) {
        for (each in PanelTab.entries) {
            val chosen = each == tab
            Box(
                Modifier
                    .heightIn(min = StickerPanelSpec.tabsHeight - 6.dp)
                    .clip(CircleShape)
                    .then(if (chosen) Modifier.background(colors.surfaceSelected) else Modifier)
                    .clickable(role = Role.Tab) { onChoose(each) }
                    .semantics { selected = chosen }
                    .padding(horizontal = 16.dp)
                    .testTag(StickerPanelTags.tab(each)),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    stringResource(if (each == PanelTab.Emoji) R.string.stickers_tab_emoji else R.string.stickers_tab_stickers),
                    style = StickerPanelSpec.tab, color = if (chosen) colors.text else colors.textSecondary, maxLines = 1,
                )
            }
        }
    }
}

/** The phone's emoji by group under their strip, the ones used last first; a tap [onPick]s one. */
@Composable
internal fun EmojiPane(state: EmojiKeyboardState, onPick: (String) -> Unit) {
    val colors = HappyTheme.colors
    val categories = state.categories
    if (categories == null) return PanelSpinner()
    // As the panel opened: a pick doesn't move the emoji under the finger.
    val recent = remember { state.recent }
    val recentLabel = stringResource(R.string.stickers_recent)
    val labels = categories.map { emojiCategoryName(it) }
    val sections = remember(categories, recent, recentLabel, labels) {
        buildList {
            if (recent.isNotEmpty()) add(PanelSection(RECENT, recentLabel, recent) { tint -> Icon(Ionicon.TimeOutline, StickerPanelSpec.stripIcon, tint) })
            categories.forEachIndexed { index, category -> add(PanelSection(category.id, labels[index], category.emoji) { tint -> Icon(emojiCategoryIcon(category), StickerPanelSpec.stripIcon, tint) }) }
        }
    }
    val grid = rememberLazyGridState()
    Column(Modifier.fillMaxSize().testTag(StickerPanelTags.EMOJI)) {
        PanelStrip(sections, grid)
        PanelGrid(sections, grid, StickerPanelSpec.emojiCell, key = { it }) { _, emoji ->
            Box(
                Modifier
                    .fillMaxWidth()
                    .height(StickerPanelSpec.emojiCell)
                    .clip(RoundedCornerShape(StickerPanelSpec.stripRadius))
                    .clickable(role = Role.Button) { onPick(emoji) }
                    .testTag(StickerPanelTags.emoji(emoji)),
                contentAlignment = Alignment.Center,
            ) { Text(emoji, style = StickerPanelSpec.glyph, color = colors.text, maxLines = 1, softWrap = false) }
        }
    }
}

@Composable
private fun StickersPane(ui: StickersUi, panel: ComposerPanel?, hold: StickerHold) {
    // None to send any more: the panel is on its way down, and goes as it was.
    val last = remember(ui) { arrayOfNulls<StickerLibrary>(1) }
    val library = if (ui.available) ui.library.also { last[0] = it } else last[0]
    if (library == null) {
        if (ui.failed) PanelRetry(ui.onRefresh) else PanelSpinner()
        return
    }
    if (library.isEmpty) {
        Box(Modifier.fillMaxSize().padding(bottom = StickerPanelSpec.gridFoot).testTag(StickerPanelTags.EMPTY), contentAlignment = Alignment.Center) { AssistantLine(ui) }
        return
    }
    var query by rememberSaveable { mutableStateOf("") }
    val grid = rememberLazyGridState()
    val results = rememberLazyGridState()
    Column(Modifier.fillMaxSize().testTag(StickerPanelTags.STICKERS)) {
        PanelSearch(query, { query = it }, panel)
        if (query.isBlank()) {
            // The lists as the panel opened, so a sticker sent twice is under the same finger; a pack added shows at once.
            val opened = remember(library.packs) { library }
            val sections = stickerSections(opened, ui)
            PanelStrip(sections, grid)
            PanelGrid(sections, grid, StickerPanelSpec.stickerCell, key = { it.id }, footer = if (library.ownless) ({ AssistantLine(ui) }) else null) { section, sticker ->
                StickerCell(sticker, ui.art, StickerPanelSpec.STICKER, hold, Modifier.testTag(StickerPanelTags.sticker(section, sticker.id))) { ui.onSend(sticker) }
            }
        } else {
            val found = remember(library.packs, query) { library.search(query) }
            LaunchedEffect(query) { results.scrollToItem(0) }
            if (found.isEmpty()) {
                Box(Modifier.fillMaxSize().padding(bottom = StickerPanelSpec.gridFoot), contentAlignment = Alignment.Center) {
                    Text(stringResource(R.string.stickers_no_results), style = StickerPanelSpec.body, color = HappyTheme.colors.textSecondary, modifier = Modifier.testTag(StickerPanelTags.EMPTY))
                }
            } else {
                PanelGrid(listOf(PanelSection(FOUND, "", found) {}), results, StickerPanelSpec.stickerCell, key = { it.id }) { section, sticker ->
                    StickerCell(sticker, ui.art, StickerPanelSpec.STICKER, hold, Modifier.testTag(StickerPanelTags.sticker(section, sticker.id))) { ui.onSend(sticker) }
                }
            }
        }
    }
}

@Composable
private fun stickerSections(library: StickerLibrary, ui: StickersUi): List<PanelSection<Sticker>> {
    val recent = stringResource(R.string.stickers_recent)
    val server = stringResource(R.string.stickers_server_recent)
    return remember(library, ui, recent, server) {
        buildList {
            if (library.recent.isNotEmpty()) add(PanelSection(RECENT, recent, library.recent) { tint -> Icon(Ionicon.TimeOutline, StickerPanelSpec.stripIcon, tint) })
            if (library.serverRecent.isNotEmpty()) add(PanelSection(SERVER, server, library.serverRecent) { tint -> Icon(Ionicon.PeopleOutline, StickerPanelSpec.stripIcon, tint) })
            for (pack in library.packs) if (pack.stickers.isNotEmpty()) add(
                PanelSection("pack:${pack.id}", pack.title, pack.stickers) {
                    val picture = remember(pack) { StickerPicture.of(pack.stickers.first()) }
                    StickerView(picture, ui.art, picture.size(StickerPanelSpec.STRIP_STICKER), outlined = false)
                },
            )
        }
    }
}

/** The sections' icons: a tap goes to its section, and the one at the grid's top stands on a filled square, kept in sight. */
@Composable
private fun <T> PanelStrip(sections: List<PanelSection<T>>, grid: LazyGridState) {
    val colors = HappyTheme.colors
    val scope = rememberCoroutineScope()
    val starts = remember(sections) { starts(sections) }
    val current by remember(starts) { derivedStateOf { starts.indexOfLast { it <= grid.firstVisibleItemIndex }.coerceAtLeast(0) } }
    val strip = rememberLazyListState()
    LaunchedEffect(current, sections) {
        val shown = strip.layoutInfo.visibleItemsInfo
        if (shown.isNotEmpty() && (current <= shown.first().index || current >= shown.last().index)) strip.animateScrollToItem((current - 2).coerceAtLeast(0))
    }
    LazyRow(
        Modifier.contentMaxWidth(LocalWindowLayout.current).fillMaxWidth().height(StickerPanelSpec.stripHeight).testTag(StickerPanelTags.STRIP),
        state = strip,
        contentPadding = PaddingValues(horizontal = StickerPanelSpec.side),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        itemsIndexed(sections, key = { _, section -> section.id }) { index, section ->
            val chosen = index == current
            Box(
                Modifier
                    .size(StickerPanelSpec.stripItem)
                    .padding(2.dp)
                    .clip(RoundedCornerShape(StickerPanelSpec.stripRadius))
                    .then(if (chosen) Modifier.background(colors.surfaceSelected) else Modifier)
                    .clickable(role = Role.Tab) { scope.launch { grid.scrollToItem(starts[index]) } }
                    .semantics {
                        contentDescription = section.label
                        selected = chosen
                    }
                    .testTag(StickerPanelTags.stripItem(section.id)),
                contentAlignment = Alignment.Center,
            ) { section.icon(if (chosen) colors.text else colors.textSecondary) }
        }
    }
}

/** Where each section's heading stands among the grid's items. */
private fun starts(sections: List<PanelSection<*>>): List<Int> = sections.runningFold(0) { at, section -> at + section.items.size + 1 }.dropLast(1)

@Composable
private fun <T> PanelGrid(
    sections: List<PanelSection<T>>, grid: LazyGridState, cell: Dp, key: (T) -> String,
    footer: (@Composable () -> Unit)? = null, content: @Composable (section: String, T) -> Unit,
) {
    LazyVerticalGrid(
        GridCells.Adaptive(cell),
        Modifier.contentMaxWidth(LocalWindowLayout.current).fillMaxSize(),
        state = grid,
        contentPadding = PaddingValues(start = StickerPanelSpec.side, end = StickerPanelSpec.side, bottom = StickerPanelSpec.gridFoot),
    ) {
        for (section in sections) {
            item(key = "#${section.id}", span = { GridItemSpan(maxLineSpan) }, contentType = "heading") {
                if (section.label.isNotEmpty()) Text(
                    section.label,
                    style = StickerPanelSpec.heading, color = HappyTheme.colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.padding(start = 6.dp, end = 6.dp, top = 8.dp, bottom = 4.dp).semantics { heading() },
                )
            }
            items(section.items, key = { "${section.id}/${key(it)}" }, contentType = { "cell" }) { content(section.id, it) }
        }
        if (footer != null) item(key = "#footer", span = { GridItemSpan(maxLineSpan) }, contentType = "footer") { footer() }
    }
}

/** Search as Telegram's panel has it: a 36 capsule, the glass, the words, and a cross once there are any. */
@Composable
private fun PanelSearch(query: String, onChange: (String) -> Unit, panel: ComposerPanel?) {
    val colors = HappyTheme.colors
    val focus = LocalFocusManager.current
    // Gone from the page (the other tab, the panel closed), the keyboard isn't its any more.
    DisposableEffect(panel) { onDispose { panel?.searching = false } }
    Row(
        Modifier
            .contentMaxWidth(LocalWindowLayout.current)
            .fillMaxWidth()
            .padding(start = 12.dp, end = 12.dp, top = StickerPanelSpec.searchTop, bottom = 4.dp)
            .clip(RoundedCornerShape(StickerPanelSpec.searchRadius))
            .background(colors.input.background)
            .heightIn(min = StickerPanelSpec.searchHeight),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Ionicon.SearchOutline, 16.dp, colors.textSecondary, modifier = Modifier.padding(start = 12.dp, end = 8.dp))
        BasicTextField(
            value = query,
            onValueChange = onChange,
            singleLine = true,
            textStyle = StickerPanelSpec.body.copy(color = colors.text),
            cursorBrush = SolidColor(colors.text),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            modifier = Modifier
                .weight(1f)
                .onFocusChanged { panel?.searching = it.isFocused }
                .testTag(StickerPanelTags.SEARCH),
            decorationBox = { inner ->
                Box(contentAlignment = Alignment.CenterStart) {
                    if (query.isEmpty()) Text(stringResource(R.string.stickers_search), style = StickerPanelSpec.body, color = colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    inner()
                }
            },
        )
        if (query.isNotEmpty()) {
            val label = stringResource(R.string.stickers_clear_search)
            Box(
                Modifier.size(StickerPanelSpec.searchHeight).clickable(role = Role.Button) {
                    onChange("")
                    focus.clearFocus()
                }.semantics { contentDescription = label }.testTag(StickerPanelTags.SEARCH_CLEAR),
                contentAlignment = Alignment.Center,
            ) { Icon(Ionicon.CloseCircle, 18.dp, colors.textSecondary) }
        } else {
            Box(Modifier.size(12.dp))
        }
    }
}

/** Who makes stickers, on one line that opens their conversation. */
@Composable
private fun AssistantLine(ui: StickersUi) {
    Text(
        stringResource(R.string.stickers_assistant, ui.assistant),
        style = StickerPanelSpec.body, color = HappyTheme.colors.textLink, textAlign = TextAlign.Center, maxLines = 1, overflow = TextOverflow.Ellipsis,
        modifier = Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = ui.onOpenAssistant).padding(horizontal = 16.dp, vertical = 14.dp).testTag(StickerPanelTags.ASSISTANT),
    )
}

@Composable
private fun PanelSpinner() {
    Box(Modifier.fillMaxSize().padding(bottom = StickerPanelSpec.gridFoot), contentAlignment = Alignment.Center) {
        CircularProgressIndicator(Modifier.size(20.dp).testTag(StickerPanelTags.LOADING), color = HappyTheme.colors.textSecondary, strokeWidth = 2.dp)
    }
}

@Composable
private fun PanelRetry(onRetry: () -> Unit) {
    val colors = HappyTheme.colors
    Column(Modifier.fillMaxSize().padding(bottom = StickerPanelSpec.gridFoot), Arrangement.Center, Alignment.CenterHorizontally) {
        Text(stringResource(R.string.stickers_load_failed), style = StickerPanelSpec.body, color = colors.textSecondary)
        Text(
            stringResource(R.string.common_retry), style = StickerPanelSpec.tab, color = colors.textLink,
            modifier = Modifier.clickable(role = Role.Button, onClick = onRetry).padding(12.dp).testTag(StickerPanelTags.RETRY),
        )
    }
}

@Composable
private fun emojiCategoryName(category: EmojiCategory): String = stringResource(
    when (category.id) {
        "people" -> R.string.stickers_emoji_people
        "nature" -> R.string.stickers_emoji_nature
        "food" -> R.string.stickers_emoji_food
        "travel" -> R.string.stickers_emoji_travel
        "activities" -> R.string.stickers_emoji_activities
        "objects" -> R.string.stickers_emoji_objects
        "symbols" -> R.string.stickers_emoji_symbols
        else -> R.string.stickers_emoji_flags
    },
)

private fun emojiCategoryIcon(category: EmojiCategory): Ionicon = when (category.id) {
    "people" -> Ionicon.HappyOutline
    "nature" -> Ionicon.LeafOutline
    "food" -> Ionicon.FastFoodOutline
    "travel" -> Ionicon.CarOutline
    "activities" -> Ionicon.FootballOutline
    "objects" -> Ionicon.BulbOutline
    "symbols" -> Ionicon.HeartOutline
    else -> Ionicon.FlagOutline
}

private const val RECENT = "recent"
private const val SERVER = "server"
private const val FOUND = "found"
