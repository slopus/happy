package com.slopus.happy.ui.connection

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.unit.Density
import com.slopus.happy.ui.components.ShimmerSpec
import com.slopus.happy.ui.components.ShimmerText
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import com.slopus.happy.R
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.sidebar.SidebarFolder
import com.slopus.happy.sidebar.SidebarLayoutStore
import com.slopus.happy.sidebar.SidebarWidgetKind
import androidx.compose.ui.semantics.collapse
import androidx.compose.ui.semantics.expand
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.components.Prompt
import com.slopus.happy.ui.components.PromptModal
import com.slopus.happy.ui.components.HappyDropdownMenu
import com.slopus.happy.ui.components.HappyMenuItem
import com.slopus.happy.ui.components.HomeCardSpec
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.StatusDot
import com.slopus.happy.ui.home.BlockedDotColor
import com.slopus.happy.ui.home.UnreadDotColor
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.messaging.MarkTile
import com.slopus.happy.ui.messaging.MessagingHomeSpec
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlin.math.roundToInt

object HomeLayoutTags {
    const val STRIP = "homeLayout.strip"
    const val SPACE_NAME = "homeLayout.spaceName"
    const val SPACE_MENU = "homeLayout.spaceMenu"
    const val NEW = "homeLayout.new"
    const val NOTICE = "homeLayout.notice"
    const val UNDO = "homeLayout.undo"
    const val GHOST = "homeLayout.ghost"
    fun dot(spaceId: String) = "homeLayout.dot.$spaceId"
    fun tile(key: String) = "homeLayout.tile.$key"
    fun half(key: String) = "homeLayout.half.$key"
    fun folder(id: String) = "homeLayout.folder.$id"
    fun empty(widgetId: String) = "homeLayout.empty.$widgetId"
}

/**
 * The new sidebar's metrics on home. The strip (desktop's SidebarSpaceBar)
 * stands on the page over the cards, from the titles' keyline: the shown
 * space's name, a dot per space, and the + that makes things. Icons are
 * tiles four to a row, each the mark on its own card's ground, 6 apart and 6
 * from the cards before and after them. Large bot avatars (desktop's avatars
 * widget) are the same grid drawn large, three to a row: each tile the bot's
 * 44 avatar (radius 10) over its name, 12 medium on one line, 10 above, 6 at
 * the sides, 6 between and 8 under, radius 12.
 */
object HomeLayoutSpec {
    val stripHeight = 44.dp
    val name = happyTextStyle(fontSize = 17, lineHeight = 22, weight = FontWeight.SemiBold)
    val dot = 7.dp
    val dotTarget = 20.dp
    val tileGap = 6.dp
    val tileHeight = 56.dp
    val tileRadius = 16.dp
    const val TILE_COLUMNS = 4
    const val AVATAR_COLUMNS = 3
    val avatar = 44.dp
    val avatarRadius = 10.dp
    val avatarTileRadius = 12.dp
    val avatarTileTop = 10.dp
    val avatarTileSide = 6.dp
    val avatarTileBottom = 8.dp
    val avatarNameGap = 6.dp
    val avatarName = happyTextStyle(fontSize = 12, lineHeight = 16, weight = FontWeight.Medium)

    /** A large tile's height: its avatar and one line of its name, which grows with the font. */
    fun avatarTileHeight(density: Density): Int = with(density) {
        (avatarTileTop + avatar + avatarNameGap + avatarTileBottom).roundToPx() + avatarName.lineHeight.roundToPx()
    }
    /** A split's row: two equal halves of an ordinary row, a hairline [splitDividerInset] short of its top and foot between them. */
    val splitDividerInset = 12.dp
    /** The trailing half's mark, from the hairline; the leading one's stands in the rows' own lane. */
    val splitInset = 12.dp
    val splitMarkGap = 8.dp
    val splitTitle = happyTextStyle(fontSize = 15, lineHeight = 20)
    val widgetTileMark = 24.dp
    /** A folder's mark beside its name where Add to folder lists it. */
    val folderChoiceMark = 28.dp
    val widgetTileName = happyTextStyle(fontSize = 11, lineHeight = 13)
    val emptyHeight = 56.dp
    val empty = happyTextStyle(fontSize = 15, lineHeight = 20)
    val notice = happyTextStyle(fontSize = 15, lineHeight = 20)
    val noticeAction = happyTextStyle(fontSize = 15, lineHeight = 20, weight = FontWeight.SemiBold)
    val noticeHeight = 48.dp
}

/** What a tap on one of home's rows opens, by its kind; the same as the row's own tap. */
class HomeRowOpeners(
    val onOpen: (String) -> Unit,
    val onOpenArtifacts: () -> Unit,
    val onOpenSurface: (AgentFeedRow.Surface) -> Unit,
    val onOpenFeed: () -> Unit,
    val onOpenPlugins: () -> Unit,
    val onOpenPipelines: () -> Unit,
    val onOpenSpace: (String, Boolean) -> Unit,
    val messaging: com.slopus.happy.ui.messaging.MessagingRowActions?,
    val onOpenInbox: () -> Unit,
    val onOpenAutomations: () -> Unit = {},
    /** The Widgets page, on the widget given (a `widget:` entry's own) or at its top. */
    val onOpenWidgets: (String?) -> Unit = {},
    /** Handbook, Memory, Files, a vault or a server's project. */
    val onOpenTeamPage: (AgentFeedRow) -> Unit = {},
) {
    /** [shared] opens a Space or automaton shared with the person ([LocalSharedRowActions]). */
    fun open(row: AgentFeedRow, shared: SharedRowActions? = null) {
        when (row) {
            AgentFeedRow.Handbook, AgentFeedRow.Memory, AgentFeedRow.Files, is AgentFeedRow.ServerProject, is AgentFeedRow.Artifact, is AgentFeedRow.Vault, AgentFeedRow.SpacesCatalog -> onOpenTeamPage(row)
            is AgentFeedRow.Conversation -> onOpen(row.agentId)
            is AgentFeedRow.AgentEntry -> onOpen(row.agentId)
            AgentFeedRow.Artifacts -> onOpenArtifacts()
            is AgentFeedRow.OpenSpace -> onOpenSpace(row.id, row.preview)
            AgentFeedRow.Plugins -> onOpenPlugins()
            AgentFeedRow.Pipelines -> onOpenPipelines()
            AgentFeedRow.Automations -> onOpenAutomations()
            AgentFeedRow.Widgets -> onOpenWidgets(null)
            is AgentFeedRow.Widget -> onOpenWidgets(row.widget.id)
            is AgentFeedRow.Feed -> onOpenFeed()
            is AgentFeedRow.Inbox -> onOpenInbox()
            is AgentFeedRow.Surface -> onOpenSurface(row)
            is AgentFeedRow.Channel -> messaging?.onOpen?.invoke(row.channelId)
            is AgentFeedRow.DirectMessage -> messaging?.onOpen?.invoke(row.channelId)
            is AgentFeedRow.Shared -> shared?.onOpen?.invoke(row)
            else -> Unit
        }
    }
}

/**
 * The strip over the shown space's cards: its name, which opens the space's
 * menu (rename, add a pinned list or icons, delete; never the last), a dot
 * per space, which shows it, and a + for a new space and what home's titles
 * made before (a bot, a channel, a direct message). Swiping the cards
 * sideways steps between spaces too.
 */
@Composable
internal fun SpaceStrip(layout: HomeLayout, adds: HomeSectionAdds?, modifier: Modifier = Modifier) {
    val colors = HappyTheme.colors
    val state = layout.state
    val rtl = layoutRtl()
    var spaceMenu by remember { mutableStateOf(false) }
    var newMenu by remember { mutableStateOf(false) }
    val defaultName = stringResource(R.string.sidebar_layout_space_default, state.spaces.size + 1)
    Row(
        modifier
            .contentMaxWidth(LocalWindowLayout.current)
            .heightIn(min = HomeLayoutSpec.stripHeight)
            .padding(start = HomeSectionSpec.start - 8.dp, end = HomeSectionSpec.end)
            .testTag(HomeLayoutTags.STRIP),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.weight(1f, fill = false)) {
            Row(
                Modifier
                    .clip(RoundedCornerShape(12.dp))
                    .clickable(role = Role.Button) { spaceMenu = true }
                    .padding(horizontal = 8.dp, vertical = 8.dp)
                    .semantics { heading() }
                    .testTag(HomeLayoutTags.SPACE_NAME),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(state.space.name, style = HomeLayoutSpec.name, color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                Icon(Ionicon.ChevronDown, 16.dp, colors.textSecondary, modifier = Modifier.padding(start = 4.dp))
            }
            SpaceMenu(layout, spaceMenu, { spaceMenu = false })
        }
        Spacer(Modifier.weight(1f))
        if (state.spaces.size > 1) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                for (space in state.spaces) {
                    val shown = space.id == state.space.id
                    Box(
                        Modifier
                            .size(HomeLayoutSpec.dotTarget)
                            .clip(CircleShape)
                            .clickable(role = Role.Tab) { layout.show(space.id, rtl) }
                            .semantics {
                                contentDescription = space.name
                                selected = shown
                            }
                            .testTag(HomeLayoutTags.dot(space.id)),
                        contentAlignment = Alignment.Center,
                    ) {
                        Box(Modifier.size(HomeLayoutSpec.dot).clip(CircleShape).background(if (shown) colors.text else colors.textSecondary.copy(alpha = 0.4f)))
                    }
                }
            }
        }
        Box {
            IconButton(onClick = { newMenu = true }, modifier = Modifier.size(36.dp).testTag(HomeLayoutTags.NEW)) {
                Icon(Ionicon.Add, 22.dp, colors.textSecondary, contentDescription = stringResource(R.string.sidebar_layout_new))
            }
            HappyDropdownMenu(expanded = newMenu, onDismissRequest = { newMenu = false }) {
                HappyMenuItem(stringResource(R.string.sidebar_layout_new_space), { newMenu = false; layout.store.createSpace(defaultName) }, leading = { Icon(Ionicon.LayersOutline, 20.dp, colors.text) })
                adds?.onNewBot?.let { newBot ->
                    HappyMenuItem(stringResource(R.string.sidebar_new_bot), { newMenu = false; newBot() }, leading = { Icon(Ionicon.Add, 20.dp, colors.text) })
                }
                adds?.messaging?.let { messaging ->
                    if (messaging.canCreate) {
                        HappyMenuItem(stringResource(R.string.messaging_create_channel), { newMenu = false; messaging.onCreate() }, leading = { Icon(Ionicon.CreateOutline, 20.dp, colors.text) })
                    }
                    HappyMenuItem(stringResource(R.string.messaging_browse_channels), { newMenu = false; messaging.onBrowse() }, leading = { Icon(Ionicon.SearchOutline, 20.dp, colors.text) })
                    HappyMenuItem(stringResource(R.string.messaging_new_dm), { newMenu = false; messaging.onNewDm() }, leading = { Icon(Ionicon.Add, 20.dp, colors.text) })
                }
            }
        }
    }
}

/** The shown space's own menu (desktop's sidebarLayoutSpaceMenuItems). */
@Composable
private fun SpaceMenu(layout: HomeLayout, expanded: Boolean, onDismiss: () -> Unit) {
    val colors = HappyTheme.colors
    val state = layout.state
    HappyDropdownMenu(expanded = expanded, onDismissRequest = onDismiss, modifier = Modifier.testTag(HomeLayoutTags.SPACE_MENU)) {
        HappyMenuItem(stringResource(R.string.sidebar_layout_add_list), { onDismiss(); layout.store.addWidget(SidebarWidgetKind.List) }, leading = { Icon(Ionicon.ListOutline, 20.dp, colors.text) })
        HappyMenuItem(stringResource(R.string.sidebar_layout_add_icons), { onDismiss(); layout.store.addWidget(SidebarWidgetKind.Icons) }, leading = { Icon(Ionicon.AppsOutline, 20.dp, colors.text) })
        HappyMenuItem(stringResource(R.string.sidebar_layout_add_avatars), { onDismiss(); layout.store.addWidget(SidebarWidgetKind.Avatars) }, leading = { Icon(Ionicon.PersonCircleOutline, 20.dp, colors.text) })
        if (layout.folders) HappyMenuItem(stringResource(R.string.sidebar_layout_new_folder), { onDismiss(); layout.naming = emptyList() }, leading = { Icon(Ionicon.FolderOutline, 20.dp, colors.text) })
        HappyMenuItem(
            stringResource(R.string.sidebar_layout_delete_space),
            { onDismiss(); layout.store.removeSpace(state.space.id) },
            enabled = state.spaces.size > 1,
            destructive = true,
            leading = { Icon(Ionicon.TrashOutline, 20.dp, if (state.spaces.size > 1) colors.textDestructive else colors.textSecondary) },
        )
    }
}

/** An empty widget's card: one quiet line saying how to fill it, and a ✕ that takes the widget away. */
@Composable
internal fun LayoutEmptyCard(item: AgentHomeItem.LayoutEmpty, layout: HomeLayout, modifier: Modifier = Modifier) {
    val colors = HappyTheme.colors
    val (glyph, hint, removeLabel) = when (item.kind) {
        SidebarWidgetKind.Icons -> Triple(Ionicon.AppsOutline, R.string.sidebar_layout_empty_icons, R.string.sidebar_layout_remove_icons)
        SidebarWidgetKind.Avatars -> Triple(Ionicon.PersonCircleOutline, R.string.sidebar_layout_empty_avatars, R.string.sidebar_layout_remove_avatars)
        SidebarWidgetKind.List -> Triple(Ionicon.PinOutline, R.string.sidebar_layout_empty_list, R.string.sidebar_layout_remove_list)
    }
    Box(
        modifier
            .contentMaxWidth(LocalWindowLayout.current)
            .height(HomeLayoutSpec.emptyHeight)
            .padding(horizontal = HomeCardSpec.inset)
            .testTag(HomeLayoutTags.empty(item.widgetId)),
    ) {
        Row(
            Modifier
                .fillMaxSize()
                .clip(RoundedCornerShape(HomeCardSpec.radius))
                .background(colors.surfaceHigh.copy(alpha = 0.6f))
                .padding(start = AgentHomeSpec.markInset, end = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(glyph, 20.dp, colors.textSecondary)
            Text(
                stringResource(hint),
                style = HomeLayoutSpec.empty,
                color = colors.textSecondary,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(start = AgentHomeSpec.markGap).weight(1f),
            )
            IconButton(onClick = { layout.store.removeWidget(item.widgetId) }, modifier = Modifier.size(40.dp)) {
                Icon(
                    Ionicon.Close, 18.dp, colors.textSecondary,
                    contentDescription = stringResource(removeLabel),
                )
            }
        }
    }
}

/**
 * An icons widget's tiles: its entries' marks, [HomeLayoutSpec.TILE_COLUMNS]
 * to a row, in its order; an avatars widget's ([AgentHomeItem.Tiles.large]),
 * each bot's avatar over its name, [HomeLayoutSpec.AVATAR_COLUMNS] to a row,
 * a row short of full centered.
 * Each tile is a small card of its own, [HomeLayoutSpec.tileGap] apart. A tap
 * opens the entry as its row would; a hold offers its menu, and held and
 * moved it is carried ([HomeLayout]). Every tile and the grid tell the layout
 * where they are, so a finger can find them.
 */
@Composable
internal fun LayoutTilesCard(item: AgentHomeItem.Tiles, layout: HomeLayout, openers: HomeRowOpeners, selected: String?, modifier: Modifier = Modifier) {
    val density = LocalDensity.current
    val large = item.large
    DisposableEffect(layout, item.widgetId) { onDispose { layout.grids.remove(item.widgetId) } }
    Box(
        modifier
            .contentMaxWidth(LocalWindowLayout.current)
            .padding(horizontal = HomeCardSpec.inset)
            .testTag(AgentHomeTags.row(item.key)),
    ) {
        Layout(
            content = {
                for (row in item.rows) key(row.key) {
                    LayoutTile(row, layout, openers, selected != null && row.asTile().panelKey() == selected, large)
                }
            },
            modifier = Modifier
                .fillMaxWidth()
                .onGloballyPositioned { layout.grids[item.widgetId] = it.boundsInWindow() },
        ) { measurables, constraints ->
            val columns = if (large) HomeLayoutSpec.AVATAR_COLUMNS else HomeLayoutSpec.TILE_COLUMNS
            val gap = with(density) { HomeLayoutSpec.tileGap.roundToPx() }
            val width = ((constraints.maxWidth - gap * (columns - 1)) / columns).coerceAtLeast(0)
            val height = if (large) HomeLayoutSpec.avatarTileHeight(density) else with(density) { HomeLayoutSpec.tileHeight.roundToPx() }
            val placeables = measurables.map { it.measure(Constraints.fixed(width, height)) }
            val rows = (placeables.size + columns - 1) / columns
            layout(constraints.maxWidth, (rows * height + (rows - 1).coerceAtLeast(0) * gap).coerceAtLeast(0)) {
                placeables.forEachIndexed { index, placeable ->
                    // Large tiles center a row short of full, as desktop does.
                    val inRow = if (large) minOf(columns, placeables.size - index / columns * columns) else columns
                    val offset = (columns - inRow) * (width + gap) / 2
                    placeable.place(offset + (index % columns) * (width + gap), (index / columns) * (height + gap))
                }
            }
        }
    }
}

/**
 * A widget pinned in a list widget: its live card, full width, a card of its
 * own. Its buttons work as on its page; a tap anywhere else opens it on the
 * Widgets page, and a hold offers its menu. Held and moved it is carried as
 * its compact row ([HomeLayout.pickup]), however tall the card.
 */
@Composable
internal fun LayoutWidgetCard(item: AgentHomeItem.Card, layout: HomeLayout?, modifier: Modifier = Modifier, onOpen: () -> Unit) {
    val haptics = LocalHapticFeedback.current
    var menu by remember { mutableStateOf(false) }
    if (layout != null) LaunchedEffect(layout, layout.carried) { menu = false }
    val widget = item.row.widget
    Box(
        modifier
            .contentMaxWidth(LocalWindowLayout.current)
            .padding(horizontal = HomeCardSpec.inset)
            .graphicsLayer { alpha = if (layout?.hides(item.key) == true) 0f else 1f }
            .testTag(AgentHomeTags.row(item.key)),
    ) {
        // The card's own buttons take their taps first; what they leave opens it or holds it.
        Box(
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(HomeCardSpec.radius))
                .combinedClickable(
                    role = Role.Button,
                    onLongClick = layout?.takeIf { it.keyOf(item.key) != null }?.let {
                        {
                            haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                            layout.cardHeld = layout.keyOf(item.key)
                            menu = true
                        }
                    },
                    onClick = onOpen,
                )
                .semantics { contentDescription = widget.name }
                .testTag(com.slopus.happy.ui.widgets.WidgetTags.entry(widget.id)),
        ) { com.slopus.happy.ui.widgets.WidgetCard(widget, Modifier.fillMaxWidth(), place = com.slopus.happy.widgets.Widget.Place.Sidebar) }
        if (layout != null) ActionMenu(menu, remember(menu) { if (menu) layout.holdActions(item.key) else emptyList() }) { menu = false }
    }
}

/** A widget's tile among icons: its mark over its name, small. */
@Composable
private fun BoxScope.WidgetTileFace(row: AgentFeedRow.Widget) {
    androidx.compose.foundation.layout.Column(Modifier.align(Alignment.Center).padding(horizontal = 4.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        TileMark(Ionicon.GridOutline, com.slopus.happy.ui.connection.RowTile.Purple, HomeLayoutSpec.widgetTileMark)
        Text(
            row.widget.name,
            style = HomeLayoutSpec.widgetTileName,
            color = HappyTheme.colors.textSecondary,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            textAlign = TextAlign.Center,
            modifier = Modifier.padding(top = 2.dp),
        )
    }
}

/** One tile: the entry's mark (large, a bot's avatar over its name), a dot at its corner while it waits or is unread. */
@Composable
private fun LayoutTile(row: AgentFeedRow, layout: HomeLayout, openers: HomeRowOpeners, selected: Boolean, large: Boolean) {
    val colors = HappyTheme.colors
    val haptics = LocalHapticFeedback.current
    var menu by remember { mutableStateOf(false) }
    val currentRow by rememberUpdatedState(row)
    LaunchedEffect(layout, layout.carried) { menu = false }
    DisposableEffect(layout, row.key) {
        onDispose { layout.blocks.keyOfRow[row.key]?.let(layout.tiles::remove) }
    }
    val label = tileLabel(row.asTile())
    val shared = LocalSharedRowActions.current
    val hold = {
        haptics.performHapticFeedback(HapticFeedbackType.LongPress)
        menu = true
    }
    val shape = RoundedCornerShape(if (large) HomeLayoutSpec.avatarTileRadius else HomeLayoutSpec.tileRadius)
    Box(
        Modifier
            .onGloballyPositioned { coordinates -> layout.blocks.keyOfRow[currentRow.key]?.let { layout.tiles[it] = coordinates.boundsInWindow() } }
            .graphicsLayer { alpha = if (layout.hides(row.key)) 0f else 1f }
            .clip(shape)
            .background(if (selected) colors.surfaceSelected else colors.surfaceHigh)
            .combinedClickable(role = Role.Button, onLongClick = hold) { openers.open(row.asTile(), shared) }
            .semantics { contentDescription = label }
            .testTag(HomeLayoutTags.tile(row.key)),
        contentAlignment = Alignment.Center,
    ) {
        if (large) AvatarTileFace(row, label) else TileFace(row.asTile())
        val own = remember(menu, row) { if (menu) layout.tileActions(row) else emptyList() }
        ActionMenu(menu, layout.menuOf(row.key, menu) + own) { menu = false }
    }
}

/** A large tile's face, also carried: the bot's avatar over its name, shimmering while it works, and its status. */
@Composable
private fun BoxScope.AvatarTileFace(row: AgentFeedRow, name: String) {
    val colors = HappyTheme.colors
    Column(
        Modifier
            .fillMaxWidth()
            .padding(
                start = HomeLayoutSpec.avatarTileSide,
                end = HomeLayoutSpec.avatarTileSide,
                top = HomeLayoutSpec.avatarTileTop,
                bottom = HomeLayoutSpec.avatarTileBottom,
            ),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(Modifier.size(HomeLayoutSpec.avatar)) {
            if (row is AgentFeedRow.Conversation) ConversationMark(row, HomeLayoutSpec.avatar, HomeLayoutSpec.avatarRadius, iconBackground = false)
            else PlaceMark(row)
        }
        ShimmerText(
            text = name,
            style = HomeLayoutSpec.avatarName,
            baseColor = colors.text,
            highlightColor = ShimmerSpec.sheen(colors.text, colors.surfaceHigh),
            shimmering = (row as? AgentFeedRow.Conversation)?.running == true,
            modifier = Modifier.padding(top = HomeLayoutSpec.avatarNameGap),
        )
    }
    TileStatus(row)
}

/** What a tile shows of this row: a split stands only in lists, so one the server still sent among tiles is its leading tab alone. */
private fun AgentFeedRow.asTile(): AgentFeedRow = (this as? AgentFeedRow.Split)?.leading ?: this

/** A tile's face, also carried: the row's mark and its status. */
@Composable
private fun BoxScope.TileFace(row: AgentFeedRow) {
    if (row is AgentFeedRow.Widget) return WidgetTileFace(row)
    EntryMark(row)
    TileStatus(row)
}

/** The mark [row] wears on home, wherever only its mark is drawn. */
@Composable
private fun EntryMark(row: AgentFeedRow) {
    Box(Modifier.size(AgentHomeSpec.mark)) {
        when (row) {
            is AgentFeedRow.Conversation -> ConversationMark(row, AgentHomeSpec.mark)
            is AgentFeedRow.Channel -> {
                val icon = row.icon
                if (icon != null) EntityIconMark(icon, AgentHomeSpec.mark)
                else MarkTile { ink ->
                    if (row.private) Icon(Ionicon.LockClosedOutline, AgentHomeSpec.tileGlyph, ink)
                    else Text("#", style = MessagingHomeSpec.markGlyph, color = ink, textAlign = TextAlign.Center)
                }
            }
            is AgentFeedRow.DirectMessage -> {
                val first = row.people.firstOrNull()
                if (first == null || row.people.size > 2) MarkTile { Icon(Ionicon.PeopleOutline, AgentHomeSpec.tileGlyph, it) }
                else PersonMark(first.id, first.photo, AgentHomeSpec.mark)
            }
            is AgentFeedRow.Shared -> SharedMark(row.item, icon = LocalSharedRowActions.current?.icon?.invoke(row))
            is AgentFeedRow.TabFolder -> FolderMark(row)
            else -> PlaceMark(row)
        }
    }
}

/** A tab folder's mark at [size]: its own picture, else its first item's where that has one of its own, else the folder glyph, open or closed. */
@Composable
internal fun FolderMark(row: AgentFeedRow.TabFolder, size: Dp = AgentHomeSpec.mark) {
    val icon = row.icon
    val mark = row.mark
    when {
        icon != null -> EntityIconMark(icon, size)
        mark != null && mark !is AgentFeedRow.TabFolder -> if (size == AgentHomeSpec.mark) EntryMark(mark) else ScaledMark(size, AgentHomeSpec.mark) { EntryMark(mark) }
        else -> TileMark(if (row.expanded) Ionicon.FolderOpenOutline else Ionicon.FolderOutline, RowTile.Gray, size)
    }
}

/**
 * Edit on [folder], anyone's who has it, as a rename is: the picker every task, Space and
 * channel has, its name put as Rename folder puts it and its picture by `PUT|DELETE /v0/sidebar/folders/{id}/avatar`.
 * [row] is what it wears without a picture of its own.
 */
fun editFolder(edits: EntityAvatarEdits, store: SidebarLayoutStore, folder: SidebarFolder, row: AgentFeedRow.TabFolder?) {
    val bare = row?.copy(icon = null) ?: AgentFeedRow.TabFolder(folder.id, folder.name)
    edits.edit(
        EntityIconTarget(folder.id, folder.name, folder.icon, nameMax = SidebarLayoutStore.NAME_MAX) { size, _ -> FolderMark(bare, size) },
        change = { store.setFolderAvatar(folder.id, it) },
        rename = { store.renameFolder(folder.id, it) },
    )
}

/**
 * A tab folder in one of home's cards: its mark and name, how many items it
 * holds while it is closed, and a chevron that turns down while it is open,
 * its items under it a level in. A tap opens or closes it; a hold offers its
 * menu ([HomeLayout.holdActions]). Lit while a carried entry would go in.
 */
@Composable
internal fun TabFolderRow(row: AgentFeedRow.TabFolder, onToggle: () -> Unit, onHold: (() -> Unit)?, dropTarget: Boolean) {
    val colors = HappyTheme.colors
    val rtl = layoutRtl()
    Row(
        Modifier
            .fillMaxSize()
            .then(if (dropTarget) Modifier.background(colors.surfaceSelected) else Modifier)
            .combinedClickable(role = Role.Button, onLongClick = onHold, onClick = onToggle)
            .semantics {
                if (row.expanded) collapse { onToggle(); true } else expand { onToggle(); true }
            }
            .testTag(HomeLayoutTags.folder(row.id))
            .padding(start = AgentHomeSpec.markInset, end = AgentHomeSpec.paddingEnd),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(AgentHomeSpec.mark).testTag(AgentHomeTags.ROW_MARK)) { FolderMark(row) }
        // Shared with the person and not yet opened: semibold over who shared it, and New, as a shared Space's row.
        Column(Modifier.padding(start = AgentHomeSpec.markGap).weight(1f)) {
            Text(
                row.name,
                style = if (row.new) AgentHomeSpec.title.copy(fontWeight = FontWeight.SemiBold) else AgentHomeSpec.title,
                color = colors.text,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.testTag(AgentHomeTags.ROW_TITLE),
            )
            if (row.new) {
                Text(
                    row.sharedBy?.let { stringResource(R.string.shares_shared_by, it) } ?: stringResource(R.string.shares_done),
                    style = AgentHomeSpec.detail,
                    color = colors.textSecondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.testTag(AgentHomeTags.ROW_SHARED_BY),
                )
            }
        }
        if (row.new) NewPill(Modifier.padding(start = AgentHomeSpec.markGap).testTag(AgentHomeTags.ROW_NEW))
        if (!row.expanded && row.count > 0) {
            Text(row.count.toString(), style = AgentHomeSpec.title, color = colors.textSecondary, maxLines = 1, modifier = Modifier.padding(start = AgentHomeSpec.markGap))
        }
        Icon(
            Ionicon.ChevronForward, 16.dp, colors.textSecondary,
            modifier = Modifier
                .padding(start = 8.dp)
                .graphicsLayer {
                    rotationZ = if (row.expanded) 90f else 0f
                    scaleX = if (rtl && !row.expanded) -1f else 1f
                },
        )
    }
}

/**
 * The asks a folder needs on home: which folder an entry goes into (each
 * folder standing in the space, its mark by its name, in the order drawn, then New folder), a new
 * folder's name, and a folder's new name.
 */
@Composable
internal fun FolderDialogs(layout: HomeLayout) {
    val defaultName = stringResource(R.string.sidebar_layout_folder_default)
    layout.picking?.let { key ->
        val byKey = layout.state.shownFolders.associateBy { it.key }
        val folders = layout.base.flatMap { it.keys }.mapNotNull { byKey[it] }.filter { key !in it.items }
        HappyAlert(
            Alert(
                title = stringResource(R.string.sidebar_layout_add_to_folder),
                buttons = folders.map { folder ->
                    val row = layout.blocks.blocks[folder.key]?.firstOrNull() as? AgentFeedRow.TabFolder
                    AlertButton(folder.name, leading = { FolderMark(row?.copy(expanded = false) ?: AgentFeedRow.TabFolder(folder.id, folder.name, icon = folder.icon), HomeLayoutSpec.folderChoiceMark) }) { if (layout.store.moveIntoFolder(folder.id, key)) layout.store.setExpanded(folder.id, true) }
                } + AlertButton(stringResource(R.string.sidebar_layout_new_folder), leading = { TileMark(Ionicon.Add, RowTile.Gray, HomeLayoutSpec.folderChoiceMark) }) { layout.naming = listOf(key) } +
                    AlertButton(stringResource(R.string.common_cancel)),
            ),
        ) { layout.picking = null }
    }
    layout.naming?.let { items ->
        PromptModal(
            Prompt(
                title = stringResource(R.string.sidebar_layout_new_folder),
                placeholder = stringResource(R.string.sidebar_layout_folder_name),
                defaultValue = defaultName,
                allowBlank = false,
                onResult = { name -> if (name != null) layout.store.createFolder(name.ifBlank { defaultName }, items) },
            ),
        ) { layout.naming = null }
    }
    layout.renaming?.let { folder ->
        PromptModal(
            Prompt(
                title = stringResource(R.string.sidebar_layout_rename_folder),
                placeholder = stringResource(R.string.sidebar_layout_folder_name),
                defaultValue = folder.name,
                allowBlank = false,
                onResult = { name -> if (name != null) layout.store.renameFolder(folder.id, name) },
            ),
        ) { layout.renaming = null }
    }
}

/**
 * Split tabs in one of home's cards: one ordinary row in two equal halves, a
 * hairline between them, each its entry's mark and name (shimmering while it
 * works, bold while unread) and its dot. The phone shows no two pages side by
 * side: a tap opens the half under it, as that entry's own row would. A hold
 * on either is the split's ([onHold]).
 */
@Composable
internal fun SplitRow(row: AgentFeedRow.Split, selected: String?, openers: HomeRowOpeners, onHold: (() -> Unit)?) {
    val colors = HappyTheme.colors
    val shared = LocalSharedRowActions.current
    Row(Modifier.fillMaxSize()) {
        row.halves.forEachIndexed { index, half ->
            if (index > 0) SplitDivider()
            val shown = selected != null && half.panelKey() == selected
            val (_, unread) = entryStatus(half)
            Row(
                Modifier
                    .weight(1f)
                    .fillMaxHeight()
                    .then(if (shown) Modifier.background(colors.surfaceSelected).semantics { this.selected = true } else Modifier)
                    .combinedClickable(role = Role.Button, onLongClick = onHold) { openers.open(half, shared) }
                    .testTag(HomeLayoutTags.half(half.key))
                    .padding(start = if (index == 0) AgentHomeSpec.markInset else HomeLayoutSpec.splitInset, end = HomeLayoutSpec.splitInset),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                EntryMark(half)
                val placeholder = (half as? AgentFeedRow.Conversation)?.untitledDraft == true
                ShimmerText(
                    text = tileLabel(half),
                    style = HomeLayoutSpec.splitTitle.let { if (unread) it.copy(fontWeight = FontWeight.SemiBold) else it }.placeholder(placeholder),
                    baseColor = placeholderColor(placeholder, colors.text),
                    highlightColor = ShimmerSpec.sheen(colors.text, colors.surfaceHigh),
                    shimmering = (half as? AgentFeedRow.Conversation)?.running == true,
                    fade = true,
                    modifier = Modifier.padding(start = HomeLayoutSpec.splitMarkGap).weight(1f).wrapContentHeight(unbounded = true),
                )
                EntryDot(half, Modifier.padding(start = AgentHomeSpec.statusGap))
            }
        }
    }
}

/** The hairline between a split's halves. */
@Composable
private fun SplitDivider() = Box(
    Modifier.fillMaxHeight().padding(vertical = HomeLayoutSpec.splitDividerInset).width(com.slopus.happy.ui.components.hairline()).background(HappyTheme.colors.divider),
)

/** Whether [row] waits on the person, and whether it is unread. */
private fun entryStatus(row: AgentFeedRow): Pair<Boolean, Boolean> = when (row) {
    is AgentFeedRow.Conversation -> (row.blocked || row.forms != null) to (row.unread || row.mentions > 0)
    is AgentFeedRow.Channel -> false to (row.unread > 0 || row.marked)
    is AgentFeedRow.DirectMessage -> false to (row.unread > 0 || row.marked)
    is AgentFeedRow.Inbox -> false to (row.unread > 0)
    is AgentFeedRow.Feed -> false to (row.unread > 0)
    is AgentFeedRow.Shared -> false to row.new
    else -> false to false
}

/** [row]'s dot, waiting or unread, said for TalkBack; nothing otherwise. */
@Composable
private fun EntryDot(row: AgentFeedRow, modifier: Modifier) {
    val (blocked, unread) = entryStatus(row)
    if (!blocked && !unread) return
    val label = stringResource(if (blocked) R.string.status_input_required else R.string.status_unread)
    StatusDot(color = if (blocked) BlockedDotColor else UnreadDotColor, size = AgentHomeSpec.dot, modifier = modifier.semantics { contentDescription = label })
}

/** A tile's dot at its top end, [inset] in: waiting (blocked) or unread. */
@Composable
private fun BoxScope.TileStatus(row: AgentFeedRow) {
    val (blocked, unread) = entryStatus(row)
    if (blocked || unread) {
        StatusDot(
            color = if (blocked) BlockedDotColor else UnreadDotColor,
            size = AgentHomeSpec.dot,
            modifier = Modifier.align(Alignment.TopEnd).padding(top = 8.dp, end = 8.dp),
        )
    }
}

/** What a tile is called, said for TalkBack since it shows only a mark. */
@Composable
private fun tileLabel(row: AgentFeedRow): String = when (row) {
    is AgentFeedRow.Conversation -> row.shownTitle()
    is AgentFeedRow.Channel -> "#${row.name}"
    is AgentFeedRow.DirectMessage -> com.slopus.happy.ui.messaging.dmTitle(row.people)
    is AgentFeedRow.OpenSpace -> row.title
    is AgentFeedRow.ServerProject -> row.name
    is AgentFeedRow.Artifact -> row.summary.title.ifBlank { stringResource(R.string.agent_artifacts_untitled) }
    AgentFeedRow.SpacesCatalog -> stringResource(R.string.spaces_title)
    is AgentFeedRow.AgentEntry -> row.title.ifBlank { stringResource(R.string.session_new_chat) }
    is AgentFeedRow.Surface -> row.name
    is AgentFeedRow.Vault -> row.name
    AgentFeedRow.Artifacts -> stringResource(R.string.artifacts_title)
    AgentFeedRow.Pipelines -> stringResource(R.string.pipelines_title)
    AgentFeedRow.Automations -> stringResource(R.string.automations_title)
    AgentFeedRow.Widgets -> stringResource(R.string.widgets_title)
    AgentFeedRow.Handbook, AgentFeedRow.Memory, AgentFeedRow.Files -> teamPageTitle(row)
    is AgentFeedRow.Widget -> row.widget.name
    is AgentFeedRow.Shared -> row.title.ifBlank { stringResource(sharedKindWord(row.item)) }
    AgentFeedRow.Plugins -> stringResource(R.string.plugins_title)
    is AgentFeedRow.Feed -> stringResource(R.string.feed_title)
    is AgentFeedRow.Inbox -> stringResource(R.string.tabs_inbox)
    is AgentFeedRow.TabFolder -> row.name
    else -> ""
}

/**
 * The carried entry, over home's list, which this box fills: a row lifted
 * on its card's shadow, or a tile, following the finger, then set down into
 * the place it shows in.
 */
@Composable
internal fun BoxScope.CarriedEntry(layout: HomeLayout, render: @Composable (AgentHomeItem.Row) -> Unit) {
    val carry = layout.carry ?: return
    val density = LocalDensity.current
    val colors = HappyTheme.colors
    Box(
        Modifier
            .zIndex(2f)
            .offset {
                val at = (layout.ghostAt() ?: Offset.Zero) - layout.boxOrigin
                IntOffset(at.x.roundToInt(), at.y.roundToInt())
            }
            .graphicsLayer {
                scaleX = if (layout.reduced) 1f else 1.03f
                scaleY = scaleX
            }
            .testTag(HomeLayoutTags.GHOST),
    ) {
        val size = layout.ghostSize()
        if (layout.ghostTile()) {
            val large = layout.ghostLarge()
            val shape = RoundedCornerShape(if (large) HomeLayoutSpec.avatarTileRadius else HomeLayoutSpec.tileRadius)
            Box(
                Modifier
                    .size(with(density) { size.width.toDp() }, with(density) { size.height.toDp() })
                    .shadow(8.dp, shape)
                    .clip(shape)
                    .background(colors.surfaceHigh),
                contentAlignment = Alignment.Center,
            ) { if (large) AvatarTileFace(carry.row, tileLabel(carry.row.asTile())) else TileFace(carry.row.asTile()) }
        } else {
            Box(Modifier.width(with(density) { size.width.toDp() })) {
                Box(
                    Modifier
                        .contentMaxWidth(LocalWindowLayout.current)
                        .padding(horizontal = HomeCardSpec.inset)
                        .fillMaxWidth()
                        .height(AgentHomeSpec.rowHeight())
                        .shadow(8.dp, RoundedCornerShape(HomeCardSpec.radius)),
                )
                render(AgentHomeItem.Row(carry.row, first = true, last = true))
            }
        }
    }
}

/**
 * What the layout says for a few seconds at home's foot: an entry taken out,
 * with Undo, or a change the server refused.
 */
@Composable
internal fun BoxScope.LayoutNotice(layout: HomeLayout, modifier: Modifier = Modifier) {
    val removed = layout.removed
    val failed = layout.state.failed
    LaunchedEffect(failed) {
        if (failed) {
            kotlinx.coroutines.delay(4_000)
            layout.store.dismissFailure()
        }
    }
    if (removed == null && !failed) return
    val colors = HappyTheme.colors
    Row(
        modifier
            .align(Alignment.BottomStart)
            .heightIn(min = HomeLayoutSpec.noticeHeight)
            .shadow(6.dp, RoundedCornerShape(HomeLayoutSpec.noticeHeight / 2))
            .clip(RoundedCornerShape(HomeLayoutSpec.noticeHeight / 2))
            .background(colors.text)
            .padding(start = 20.dp, end = 8.dp)
            .testTag(HomeLayoutTags.NOTICE),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Text(
            stringResource(if (failed) R.string.sidebar_layout_failed else R.string.sidebar_layout_removed),
            style = HomeLayoutSpec.notice,
            color = colors.surface,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f, fill = false).padding(end = 8.dp),
        )
        if (!failed && removed != null) {
            Text(
                stringResource(R.string.sidebar_layout_undo),
                style = HomeLayoutSpec.noticeAction,
                color = colors.surface,
                modifier = Modifier
                    .clip(RoundedCornerShape(12.dp))
                    .clickable(role = Role.Button) { layout.undoRemove() }
                    .padding(horizontal = 12.dp, vertical = 10.dp)
                    .testTag(HomeLayoutTags.UNDO),
            )
        } else {
            Spacer(Modifier.width(12.dp))
        }
    }
}
