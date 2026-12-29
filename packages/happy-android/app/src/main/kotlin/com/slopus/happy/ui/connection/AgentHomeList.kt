package com.slopus.happy.ui.connection

import kotlinx.coroutines.launch
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.DisposableEffect
import com.slopus.happy.ui.call.voiceTouch
import com.slopus.happy.ui.call.rememberVoiceTouchSource
import com.slopus.happy.ui.call.VoiceTouch
import com.slopus.happy.call.CallControl
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.indication
import com.slopus.happy.ui.tablet.MainPanelKey
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.slopus.happy.agent.homePage
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.geometry.Rect
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.wrapContentSize
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import com.slopus.happy.ui.spaces.guardRemovedSpace
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.slopus.happy.R
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.EntityIcon
import com.slopus.happy.agent.EntityIconLook
import com.slopus.happy.agent.AgentFeedSection
import com.slopus.happy.ui.messaging.ChannelHomeRow
import com.slopus.happy.ui.messaging.DirectMessageHomeRow
import com.slopus.happy.ui.messaging.MessagingRowActions
import com.slopus.happy.agent.AgentPictures
import com.slopus.happy.agent.ConversationKind
import com.slopus.happy.agent.FolderMark
import com.slopus.happy.agent.WorkspaceLineChanges
import com.slopus.happy.model.compactCount
import com.slopus.happy.ui.components.HomeCardPlace
import com.slopus.happy.ui.components.HomeCardRow
import com.slopus.happy.ui.components.HomeCardSpec
import com.slopus.happy.ui.components.HomeCardTags
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.Unlit
import com.slopus.happy.ui.components.Octicon
import com.slopus.happy.ui.components.RemoteImage
import com.slopus.happy.ui.components.ShimmerSpec
import com.slopus.happy.ui.components.ShimmerText
import com.slopus.happy.ui.components.StatusDot
import com.slopus.happy.ui.components.avatar.PlaceholderAvatar
import com.slopus.happy.ui.components.picturePlace
import com.slopus.happy.ui.components.rememberPicturePlace
import com.slopus.happy.ui.components.rememberReduceMotion
import com.slopus.happy.ui.components.rememberThumbHash
import com.slopus.happy.ui.home.BlockedDotColor
import com.slopus.happy.ui.home.LocalHomeRowObserver
import com.slopus.happy.ui.home.SwipeToArchive
import com.slopus.happy.ui.home.swipeAction
import com.slopus.happy.ui.home.UnreadDotColor
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.content.look
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withContext
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.unit.IntOffset

object AgentHomeTags {
    const val LIST = "agentHome.list"
    const val BAR = "agentHome.bar"
    const val TITLE = "agentHome.title"
    const val SPINNER = "agentHome.spinner"
    const val STATUS = "agentHome.status"
    const val EMPTY = "agentHome.empty"
    const val UNAVAILABLE = "agentHome.unavailable"
    /** A team server whose session ended: its Sign in alone ([AgentSignedOutHome]). */
    const val SIGNED_OUT = "agentHome.signedOut"
    const val BANNER = "agentHome.banner"
    const val BANNER_ACTION = "agentHome.bannerAction"
    const val SEARCH = "agentHome.search"
    const val SETTINGS = "agentHome.settings"
    const val SYNC_ALL = "agentHome.syncAll"
    const val COMPOSE = "agentHome.compose"
    const val VOICE = "agentHome.voice"
    fun row(key: String) = "agentHome.row.$key"
    const val ROW_TITLE = "agentHome.rowTitle"
    const val ROW_MARK = "agentHome.rowMark"
    /** A draft task's "Draft" after its title. */
    const val ROW_DRAFT = "agentHome.rowDraft"
    const val ROW_DETAIL = "agentHome.rowDetail"
    const val ROW_TIME = "agentHome.rowTime"
    /** A shared thing's "New" while the person hasn't opened it. */
    const val ROW_NEW = "agentHome.rowNew"
    /** A shared thing's "Shared by …" under its title, while it is new. */
    const val ROW_SHARED_BY = "agentHome.rowSharedBy"
    /** The Feed row's unread count. */
    const val ROW_COUNT = "agentHome.rowCount"
    const val ROW_DIVIDER = HomeCardTags.DIVIDER
    const val ROW_DOT = "agentHome.rowDot"
    const val ROW_MENTIONS = "agentHome.rowMentions"
    /** The square at a row's end its status mark is centred in ([AgentHomeSpec.statusSlot]). */
    const val ROW_STATUS = "agentHome.rowStatus"
    const val ROW_CHANGES = "agentHome.rowChanges"
}

/**
 * An agent connection's home list as iOS draws its home
 * (GroupedSidebarLayout.swift, GroupedSidebarTokens.swift): each section
 * (bots, tasks, projects) one quiet rounded card on the page's own surface,
 * with no title, 24 apart; inside, single-line rows edge to edge with a
 * hairline between each and the next from where its title starts. A nested
 * row stays in its parent's card, a mark and its gap further in a level.
 * Every row has a fixed height at the font scale ([rowHeight]): nothing an
 * idle update changes (status, unread) can move a row. Text is sp and
 * overflows its line rather than growing it, as Home's timestamp slot does.
 */
object AgentHomeSpec {
    /** The cards' inset from the window's sides, their corners, and the room between two. */
    val cardInset = HomeCardSpec.inset
    val cardRadius = HomeCardSpec.radius
    val cardGap = HomeCardSpec.gap
    /** Above the first card. */
    val contentTop = HomeCardSpec.contentTop
    /** A top-level mark's left edge, from its card's. */
    val markInset = 16.dp
    val paddingEnd = 16.dp
    val paddingVertical = 13.dp
    val mark = 30.dp
    val markGap = 12.dp
    /** A nested row's mark stands under its parent's title: a mark and its gap. */
    val indent = mark + markGap
    /** A glyph's tile: the mark's square, rounded, the glyph smaller inside; a picture's rounding too. */
    val tileRadius = 8.dp
    val tileGlyph = 18.dp
    val dot = HomeCardSpec.dot
    /** Between the title and the line counts after it. */
    val cornerGap = 12.dp
    /**
     * The square every status mark stands in, centred, ending at the row's
     * end: as iOS's (`Metrics.statusSlot`), so its signal, question, clock
     * and dots share one column. The title and the counts stop [statusGap]
     * before it; its own room puts a [dot]'s ink 10 off.
     */
    val statusSlot = 14.dp
    val statusGap = 8.dp
    /** The bar's title, the agent's name: smaller than Material's large title. */
    val barTitle = happyTextStyle(fontSize = 18, lineHeight = 24, weight = FontWeight.SemiBold)
    /** The compose button's margin from the window's corner, and the room under the last card to scroll it clear. */
    val fabMargin = 16.dp
    val fabClearance = 96.dp
    /** Between the voice button and compose, immediately left of it. */
    val fabGap = 12.dp
    const val TITLE_LINE = 22
    val title = happyTextStyle(fontSize = 17, lineHeight = TITLE_LINE)
    /** A time at a row's end, where a place lists one (home's rows show none). */
    val timestamp = happyTextStyle(fontSize = 13, lineHeight = TITLE_LINE).copy(fontFeatureSettings = "tnum")

    const val DETAIL_LINE = 18
    /** A search result's second line: what it was found by. */
    val detail = happyTextStyle(fontSize = 13, lineHeight = DETAIL_LINE)

    /**
     * A row with [detail] under its title: 13 + 22 + 18 + 13. Each line by its own text size, as Text lays it
     * out: Android 14's larger sizes scale the less the bigger they are, and 40 sp as one would cut both lines.
     */
    @Composable
    fun detailRowHeight(): Dp = detailRowHeight(LocalDensity.current)

    private fun detailRowHeight(density: Density): Dp = with(density) {
        fun line(style: androidx.compose.ui.text.TextStyle) = style.fontSize.toDp() * (style.lineHeight.value / style.fontSize.value)
        paddingVertical * 2 + line(title) + line(detail)
    }

    /** 13 + a 22 line + 13: 48 at the default font scale, iOS's row. */
    @Composable
    fun rowHeight(): Dp = rowHeight(LocalDensity.current)

    fun rowHeight(density: Density): Dp = with(density) { paddingVertical * 2 + TITLE_LINE.sp.toDp() }

    /** How tall [row] stands on home: a line more where it says who shared it, that a form waits, or where a link opens. */
    fun heightOf(row: AgentFeedRow, density: Density): Dp = when {
        (row as? AgentFeedRow.Shared)?.new == true || (row as? AgentFeedRow.TabFolder)?.new == true || (row as? AgentFeedRow.Conversation)?.forms != null || row is AgentFeedRow.Link -> detailRowHeight(density)
        else -> rowHeight(density)
    }

    /**
     * Whether a conversation wears a mark, as iOS's home has it
     * (SidebarRows.swift): a bot or a task does, a subtask or a project's
     * conversation doesn't, its title starting where a mark would.
     */
    fun hasMark(kind: ConversationKind): Boolean = kind == ConversationKind.Bot || kind == ConversationKind.Task

}

/**
 * The tint of a glyph's tile, one per kind of row (RowView.swift's
 * `tint`): its ink and its fill, the same colour very light; iOS's system
 * colours, light and dark.
 */
enum class RowTile(private val light: Pair<Long, Long>, private val dark: Pair<Long, Long>) {
    Blue(0xFF007AFF to 0x1C007AFF, 0xFF0A84FF to 0x330A84FF),
    Green(0xFF28A745 to 0x2434C759, 0xFF30D158 to 0x3330D158),
    Orange(0xFFF08C00 to 0x24FF9500, 0xFFFF9F0A to 0x33FF9F0A),
    Indigo(0xFF5856D6 to 0x1F5856D6, 0xFF7D7AFF to 0x3D5E5CE6),
    Purple(0xFFA347D6 to 0x1FAF52DE, 0xFFBF5AF2 to 0x33BF5AF2),
    Red(0xFFFF3B30 to 0x1CFF3B30, 0xFFFF453A to 0x33FF453A),
    Teal(0xFF1C9FB8 to 0x2430B0C7, 0xFF40C8E0 to 0x3340C8E0),
    /** iOS's systemGray: the drawer's Home. */
    Gray(0xFF8E8E93 to 0x1F8E8E93, 0xFF98989D to 0x3398989D);

    fun ink(dark: Boolean) = Color(if (dark) this.dark.first else light.first)
    fun fill(dark: Boolean) = Color(if (dark) this.dark.second else light.second)

    companion object {
        /** A vault's glyph and tile. */
        val Vault: Pair<Ionicon, RowTile> = Ionicon.ArchiveOutline to Indigo

        /** A local daemon's Surface's glyph and tile by its type (`Rows.surfaceGlyph`). */
        fun surface(type: String): Pair<Ionicon, RowTile> = when (type) {
            "system_monitor" -> Ionicon.PulseOutline to Teal
            "vault" -> Vault
            "chat" -> Ionicon.PeopleOutline to Teal
            else -> Ionicon.DocumentTextOutline to Blue
        }
    }
}

/** A place's mark, on home's row and in the drawer: its glyph on its kind's tile. */
@Composable
internal fun PlaceMark(row: AgentFeedRow) {
    when (row) {
        is AgentFeedRow.Feed -> TileMark(Octicon.Pulse, RowTile.Red)
        is AgentFeedRow.Inbox -> TileMark(Ionicon.FileTrayOutline, RowTile.Blue)
        AgentFeedRow.Artifacts -> TileMark(Ionicon.DocumentTextOutline, RowTile.Purple)
        is AgentFeedRow.OpenSpace -> row.icon?.let { EntityIconMark(it, AgentHomeSpec.mark) } ?: TileMark(Ionicon.LayersOutline, RowTile.Blue)
        AgentFeedRow.Plugins -> TileMark(Ionicon.ExtensionPuzzleOutline, RowTile.Orange)
        AgentFeedRow.Pipelines -> TileMark(Ionicon.GitNetworkOutline, RowTile.Teal)
        AgentFeedRow.Automations -> TileMark(Ionicon.FlashOutline, RowTile.Orange)
        AgentFeedRow.Widgets, is AgentFeedRow.Widget -> TileMark(Ionicon.GridOutline, RowTile.Purple)
        AgentFeedRow.Handbook -> TileMark(Ionicon.BookOutline, RowTile.Green)
        AgentFeedRow.Memory -> TileMark(Ionicon.ShareSocialOutline, RowTile.Indigo)
        AgentFeedRow.Files -> TileMark(Ionicon.FolderOpenOutline, RowTile.Blue)
        is AgentFeedRow.Surface -> RowTile.surface(row.type).let { (glyph, tile) -> TileMark(if (row.locked) Ionicon.LockClosedOutline else glyph, tile) }
        is AgentFeedRow.Vault -> VaultMark(row.picture, row.thumbhash, row.locked)
        is AgentFeedRow.ServerProject -> ServerProjectMark(row.id, row.icon, AgentHomeSpec.mark)
        is AgentFeedRow.Artifact -> row.summary.avatar?.let { EntityIconMark(it, AgentHomeSpec.mark) }
            ?: com.slopus.happy.ui.artifacts.artifactTile(row.summary).let { (glyph, tile) -> TileMark(glyph, tile) }
        is AgentFeedRow.Link -> TileMark(Ionicon.LinkOutline, if (row.link == com.slopus.happy.links.PlaceLink.Unknown) RowTile.Gray else RowTile.Blue)
        AgentFeedRow.SpacesCatalog -> TileMark(Ionicon.LayersOutline, RowTile.Blue)
        is AgentFeedRow.AgentEntry -> row.conversation?.takeIf { AgentHomeSpec.hasMark(it.kind) }?.let { ConversationMark(it, AgentHomeSpec.mark) }
            ?: TileMark(Ionicon.ChatbubbleEllipsesOutline, RowTile.Teal)
        else -> Unit
    }
}

/** A vault's mark: a lock where it is shut, else its own [picture], else the folder. */
@Composable
internal fun VaultMark(picture: String?, thumbhash: String?, locked: Boolean, size: Dp = AgentHomeSpec.mark) {
    if (picture != null && !locked) return AgentPicture(picture, thumbhash, size)
    RowTile.Vault.let { (glyph, tile) -> TileMark(if (locked) Ionicon.LockClosedOutline else glyph, tile, size) }
}

/** A row the new sidebar's hold offers its place for (pin, move, remove), beside conversations and messaging's own. */
private val AgentFeedRow.layoutHeld: Boolean
    get() = homePage || this is AgentFeedRow.ServerProject || this is AgentFeedRow.Artifact || this == AgentFeedRow.SpacesCatalog ||
        this is AgentFeedRow.AgentEntry || this is AgentFeedRow.Vault || this is AgentFeedRow.Link

/**
 * A Happy Cloud server's project's avatar at [size], as a task's, Space's or
 * channel's is drawn: its photo, icon, art or emoji ([EntityIconMark]), else
 * the placeholder its ID picks.
 */
@Composable
fun ServerProjectMark(id: String, icon: com.slopus.happy.agent.EntityIcon?, size: Dp, radius: Dp = AgentHomeSpec.tileRadius * (size / AgentHomeSpec.mark)) {
    if (icon != null) EntityIconMark(icon, size, radius)
    else PlaceholderAvatar(id, size, shape = RoundedCornerShape(radius))
}

/** [glyph] on its softly tinted tile, the mark's square at [size]. */
@Composable
internal fun TileMark(glyph: Ionicon, tile: RowTile, size: Dp = AgentHomeSpec.mark, radius: Dp = AgentHomeSpec.tileRadius) =
    TileBox(tile, size, radius) { glyphSize, ink -> Icon(glyph, glyphSize, ink) }

/** An Octicon on its tile: Activity's pulse, as desktop's `feed` icon draws it. */
@Composable
internal fun TileMark(glyph: Octicon, tile: RowTile, size: Dp = AgentHomeSpec.mark) =
    TileBox(tile, size) { glyphSize, ink -> Icon(glyph, glyphSize, ink) }

@Composable
private fun TileBox(tile: RowTile, size: Dp, radius: Dp = AgentHomeSpec.tileRadius, glyph: @Composable (Dp, Color) -> Unit) {
    val dark = HappyTheme.colors.dark
    Box(
        Modifier.size(size).clip(RoundedCornerShape(radius)).background(tile.fill(dark)),
        contentAlignment = Alignment.Center,
    ) {
        glyph(AgentHomeSpec.tileGlyph * (size / AgentHomeSpec.mark), tile.ink(dark))
    }
}

/** Reads bots' and repos' pictures for the rows; null where nothing serves them (tests, fixtures). */
val LocalAgentPictures = staticCompositionLocalOf<AgentPictures?> { null }

/**
 * What a Happy Cloud server's project's held row offers: [move] it up (-1) or down (1) in its
 * Projects section, the person's order on this phone, and, to its owner alone ([editable]), Edit
 * name and icon… ([edit]). Null where nothing is offered (tests, fixtures).
 */
class ServerProjectActions(val move: (String, Int) -> Unit, val editable: (String) -> Boolean, val edit: (String) -> Unit)

val LocalServerProjectActions = staticCompositionLocalOf<ServerProjectActions?> { null }

/** Opens Handbook, Memory, Files or a server's project by its row, wherever home draws one; null opens nothing (tests, fixtures). */
val LocalTeamPageOpener = staticCompositionLocalOf<((AgentFeedRow) -> Unit)?> { null }

/** The sidebar item of one of the team's pages ([AgentFeedRow.teamPage]); null for any other row. */
fun AgentFeedRow.teamItem(): String? = when (this) {
    AgentFeedRow.Handbook -> com.slopus.happy.sidebar.SidebarItem.HANDBOOK
    AgentFeedRow.Memory -> com.slopus.happy.sidebar.SidebarItem.MEMORY
    AgentFeedRow.Files -> com.slopus.happy.sidebar.SidebarItem.FILES
    else -> null
}

/** One of the team's pages' names, as its row, the drawer and search say it; empty for any other row. */
@Composable
internal fun teamPageTitle(row: AgentFeedRow): String = when (row) {
    AgentFeedRow.Handbook -> stringResource(R.string.handbook_title)
    AgentFeedRow.Memory -> stringResource(R.string.memory_title)
    AgentFeedRow.Files -> stringResource(R.string.vaults_files_title)
    else -> ""
}

/** Appearance's Highlight unread subtasks: whether a subtask's row wears the unread dot ([ConversationRow]); off unless turned on. */
val LocalSubtasksHighlighted = compositionLocalOf { false }

/**
 * A conversation's mark at [size], as happy-ios's grouped home has it
 * (SidebarRows.swift, RowView.swift): a bot its picture over its ThumbHash;
 * the Chief of Staff without one its own picture ([ChiefOfStaffMark]); any
 * other bot without one, and every task, the placeholder its own ID picks,
 * a rounded square like a picture, moving with Animated Avatars on.
 * [radius] rounds a picture's and a placeholder's corners. A task with
 * content ([AgentFeedRow.Conversation.content]) wears its kind's own mark
 * where it has no picture of its own, its author's face being none, and over
 * the one it has a small one at its corner ([ContentBadge]).
 */
@Composable
internal fun ConversationMark(row: AgentFeedRow.Conversation, size: Dp, radius: Dp = AgentHomeSpec.tileRadius, iconBackground: Boolean = true) {
    val picture = row.picture
    val icon = row.icon
    val content = row.content
    when {
        content != null && icon == null -> Box(Modifier.testTag(com.slopus.happy.ui.content.ContentTags.mark(content))) { com.slopus.happy.ui.content.ContentMark(content, size, radius) }
        content != null && icon != null -> Box(Modifier.size(size)) {
            EntityIconMark(icon, size, radius, iconBackground)
            ContentBadge(content, size, Modifier.align(Alignment.BottomEnd))
        }
        icon != null -> EntityIconMark(icon, size, radius, iconBackground)
        picture != null -> AgentPicture(picture, row.thumbhash, size, radius)
        row.happy -> ChiefOfStaffMark(size, radius)
        else -> PlaceholderAvatar(row.seed ?: row.agentId, size, shape = RoundedCornerShape(radius))
    }
}

/** At the corner of a [mark]-wide picture, that its task is a document, a todo list or whatever else: the kind's glyph on a disc of the page's ground. */
@Composable
private fun ContentBadge(kind: com.slopus.happy.content.ContentKind, mark: Dp, modifier: Modifier) {
    val size = mark * CONTENT_BADGE
    Box(
        modifier.offset(size / 5, size / 5).size(size).clip(androidx.compose.foundation.shape.CircleShape).background(HappyTheme.colors.surface)
            .testTag(com.slopus.happy.ui.content.ContentTags.mark(kind)),
        contentAlignment = Alignment.Center,
    ) { Icon(kind.look.glyph, size * 0.72f, HappyTheme.colors.text) }
}

private const val CONTENT_BADGE = 0.5f

/**
 * A task's, Space's, channel's or bot's own icon at [size]. An icon ([EntityIcon.look], catalog or custom)
 * is a mark of its own kind, drawn as the # mark is (Steve): the rounded tile, filled with the
 * icon's colour at 14% (22% dark), under the server's PNG drawn full-tile, its margin a sixth a
 * side baked in. The tile is its placeholder; no ThumbHash. Art is the server's, drawn as it is on a
 * neutral tile, and an emoji the phone's own font on that tile ([EmojiGlyph]). A picture fills its tile over its
 * ThumbHash, with no tile, as any picture the agent serves. A large pinned shortcut provides its
 * own card, so it omits the icon's tile with [iconBackground] off.
 */
@Composable
internal fun EntityIconMark(icon: EntityIcon, size: Dp, radius: Dp = AgentHomeSpec.tileRadius * (size / AgentHomeSpec.mark), iconBackground: Boolean = true) {
    // Asked at the pixels it is drawn at (`?size=`); its ThumbHash still keys what is kept, so a new colour is read again.
    val dark = HappyTheme.colors.dark
    val look = icon.look
    val tile = if (iconBackground && look != null) entityTile(look, icon.darkColor, dark) else Color.Transparent
    if (look is EntityIconLook.Emoji) {
        return Box(Modifier.size(size).clip(RoundedCornerShape(radius)).background(tile), contentAlignment = Alignment.Center) {
            EmojiGlyph(look.emoji, size)
        }
    }
    val path = EntityIcon.sized(icon.path, with(LocalDensity.current) { size.roundToPx() })
    if (look == null) return AgentPicture(path, icon.thumbhash, size, radius)
    AgentPicture(
        EntityIcon.themed(path, dark && look is EntityIconLook.Tinted), icon.thumbhash, Modifier.size(size), RoundedCornerShape(radius),
        background = tile, blurs = false, keepsBackground = iconBackground,
    )
}

/**
 * [emoji] in the system's emoji font, its glyph two thirds of a [tile] wide (a sixth of margin
 * a side, as the server's icons have), centred; no line height or padding of the font's.
 */
@Composable
internal fun EmojiGlyph(emoji: String, tile: Dp) {
    val density = LocalDensity.current
    // An emoji's glyph is about 1.17 em wide in Noto Color Emoji; sized so that box is two thirds of the tile, whatever the font scale.
    val size = with(density) { (tile * (2f / 3f) / 1.17f).toSp() }
    Text(
        emoji,
        style = androidx.compose.ui.text.TextStyle(
            fontSize = size, lineHeight = size, textAlign = androidx.compose.ui.text.style.TextAlign.Center,
            platformStyle = androidx.compose.ui.text.PlatformTextStyle(includeFontPadding = false),
            lineHeightStyle = androidx.compose.ui.text.style.LineHeightStyle(
                androidx.compose.ui.text.style.LineHeightStyle.Alignment.Center, androidx.compose.ui.text.style.LineHeightStyle.Trim.Both,
            ),
        ),
        maxLines = 1,
        softWrap = false,
        modifier = Modifier.wrapContentSize(unbounded = true),
    )
}

/** The tile under [look]: a tinted icon's colour, its [darkColor] in dark mode, faint; art's and an emoji's the neutral one. */
internal fun entityTile(look: EntityIconLook, darkColor: String?, dark: Boolean): Color = when (look) {
    is EntityIconLook.Tinted -> entityIconTint(darkColor?.takeIf { dark } ?: look.color).copy(alpha = if (dark) 0.22f else 0.14f)
    else -> RowTile.Gray.fill(dark)
}

/** A built-in icon's colour as the server wrote it, `#rrggbb`. */
internal fun entityIconTint(hex: String): Color =
    hex.removePrefix("#").takeIf { hex.length == 7 }?.toLongOrNull(16)?.let { Color(0xFF000000 or it) } ?: Color.Gray

/** The Chief of Staff's face beside its bubbles ([com.slopus.happy.ui.conversation.LocalAgentFace]), round: its [icon] or picture, else its own. */
internal fun chiefFace(icon: EntityIcon?): @Composable (Dp) -> Unit = { size ->
    if (icon != null) EntityIconMark(icon, size, size / 2) else ChiefOfStaffMark(size, size / 2)
}

/** The Chief of Staff's own picture (happy-agent's `chief-of-staff.webp`), for one whose computer serves none. */
@Composable
internal fun ChiefOfStaffMark(size: Dp, radius: Dp) {
    Image(
        painterResource(R.drawable.chief_of_staff),
        contentDescription = null,
        contentScale = ContentScale.Crop,
        modifier = Modifier.size(size).clip(RoundedCornerShape(radius)),
    )
}

/**
 * A project's mark: its picture over its ThumbHash, desktop's home glyph
 * for the home project, or the placeholder its ID picks.
 */
@Composable
internal fun FolderMarkView(mark: FolderMark, size: Dp) {
    when (mark) {
        is FolderMark.Picture -> AgentPicture(mark.path, mark.thumbhash, size)
        FolderMark.Home -> TileMark(Ionicon.HomeOutline, RowTile.Blue, size)
        is FolderMark.Placeholder -> PlaceholderAvatar(mark.seed, size, shape = RoundedCornerShape(AgentHomeSpec.tileRadius))
    }
}

/** A picture the agent serves, read once ([AgentPictures]), a rounded square over its ThumbHash. */
@Composable
internal fun AgentPicture(path: String, thumbhash: String?, size: Dp, radius: Dp = AgentHomeSpec.tileRadius, fades: Boolean = true) =
    AgentPicture(path, thumbhash, Modifier.size(size), RoundedCornerShape(radius), fades)

/** [AgentPicture] in a box of the caller's size and [shape]: a plugin's squircle, a store preview. */
@Composable
internal fun AgentPicture(
    path: String,
    thumbhash: String?,
    modifier: Modifier,
    shape: Shape,
    fades: Boolean = true,
    /** Under the picture until it lands; a picture with transparency (a home card's icon) takes none. */
    background: Color = HappyTheme.colors.surfaceHighest,
    /** False: [thumbhash] only keys what is kept, and no blur is drawn while it loads (an icon's tinted tile is its placeholder). */
    blurs: Boolean = true,
    /** True: [background] stays under the picture once it lands (an icon's tile). */
    keepsBackground: Boolean = false,
) {
    val pictures = LocalAgentPictures.current
    val wanted = remember(pictures, path, thumbhash) { pictures?.key(path, thumbhash) }
    val place = rememberPicturePlace()
    // The bytes with the key they were read under: while another path is read, the last one's
    // bytes stay under their own key, never cached under the new one's.
    val read by produceState(pictures?.kept(path, thumbhash)?.let { pictures.key(path, thumbhash) to it }, pictures, path, thumbhash) {
        val key = pictures?.key(path, thumbhash)
        value = key?.let { k ->
            (pictures.kept(path, thumbhash) ?: try {
                withContext(place) { pictures.read(path, thumbhash) }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // The ThumbHash stays in its place.
                null
            })?.let { k to it }
        }
    }
    RemoteImage(
        model = read?.second,
        contentDescription = null,
        modifier = modifier
            // Only while it is read: where it is drawn says how soon.
            .then(if (wanted != null && read?.first != wanted) Modifier.picturePlace(place) else Modifier)
            .clip(shape).then(if (keepsBackground) Modifier.background(background) else Modifier),
        background = if (keepsBackground) Color.Transparent else background,
        cacheKey = read?.first,
        placeholder = if (blurs) rememberThumbHash(thumbhash) else null,
        fades = fades,
    )
}

/** A row as home draws it: the feed's row with its place in its card. */
@Immutable
sealed interface AgentHomeItem {
    val key: String

    /** The room before a section's card, under its title: [first] the list's top, else the gap after the card before; none where not [spaced], a [LayoutGap] of its own before it. */
    data class Gap(val section: AgentFeedSection, val first: Boolean, val spaced: Boolean = true) : AgentHomeItem {
        override val key get() = "section-${section.key}"
    }

    data class Row(
        /** An [AgentFeedRow.Conversation] or an [AgentFeedRow.Folder]. */
        val row: AgentFeedRow,
        /** It opens its card, and closes it; above the last, a hairline under each. */
        val first: Boolean,
        val last: Boolean,
        /** It is one of an open tab folder's items, drawn a level in under it. */
        val nested: Boolean = false,
    ) : AgentHomeItem {
        override val key get() = row.key

        /** As its line draws it ([AgentFeedRow.Conversation.drawn]), a split's halves each as its own would. */
        fun drawn(): Row {
            fun drawn(row: AgentFeedRow) = (row as? AgentFeedRow.Conversation)?.drawn() ?: row
            val shown = if (row is AgentFeedRow.Split) row.copy(leading = drawn(row.leading), trailing = drawn(row.trailing)) else drawn(row)
            return if (shown === row) this else copy(row = shown)
        }
    }

    /**
     * The room before one of the new sidebar's cards ([homeLayoutItems]), named by its section: [first] the list's
     * top, [tight] beside a grid of tiles, the tiles' own gap. [handle]: at its foot, the small bar that carries the widget whole.
     * [within]: inside its section, between a widget's card and what stands beside it, and named by what is under it.
     */
    data class LayoutGap(val sectionId: String, val first: Boolean, val tight: Boolean = false, val handle: Boolean = false, val within: Boolean = false) : AgentHomeItem {
        override val key get() = "layout-$sectionId"
    }

    /** A widget with nothing pinned in it: a quiet card saying how to fill it, a place a carried entry can land. */
    data class LayoutEmpty(val widgetId: String, val kind: com.slopus.happy.sidebar.SidebarWidgetKind, val sectionId: String = widgetId) : AgentHomeItem {
        override val key get() = "layout-empty-$sectionId"
    }

    /** A widget pinned in a list widget (`widget:<id>`): its live card, full width, a card of its own. */
    data class Card(val row: AgentFeedRow.Widget) : AgentHomeItem {
        override val key get() = row.key
    }

    /**
     * An icons widget: its entries' marks as a grid of tiles, as Arc pins its
     * favourites; an avatars widget ([kind]) the same grid drawn large, each
     * entry's mark over its name.
     */
    data class Tiles(
        val sectionId: String,
        val rows: List<AgentFeedRow>,
        val kind: com.slopus.happy.sidebar.SidebarWidgetKind = com.slopus.happy.sidebar.SidebarWidgetKind.Icons,
    ) : AgentHomeItem {
        val large: Boolean get() = kind == com.slopus.happy.sidebar.SidebarWidgetKind.Avatars

        override val key get() = "layout-tiles-$sectionId"
    }
}

/** The feed's rows, each knowing where it stands in its section's card. */
fun agentHomeItems(feed: AgentFeed): List<AgentHomeItem> {
    val out = ArrayList<AgentHomeItem>(feed.rows.size)
    for (row in feed.rows) {
        out += when (row) {
            is AgentFeedRow.Section -> AgentHomeItem.Gap(row.section, first = out.isEmpty())
            else -> AgentHomeItem.Row(row, first = out.lastOrNull() !is AgentHomeItem.Row, last = false)
        }
    }
    for (index in out.indices) {
        val item = out[index] as? AgentHomeItem.Row ?: continue
        if (out.getOrNull(index + 1) !is AgentHomeItem.Row) out[index] = item.copy(last = true)
    }
    return out
}

/** The rows of [items] into a lazy list, each animating in and out unless motion is reduced. */
fun LazyListScope.agentHomeRows(
    items: List<AgentHomeItem>,
    reduceMotion: Boolean,
    onOpen: (String) -> Unit,
    onOpenArtifacts: () -> Unit,
    onOpenSurface: (AgentFeedRow.Surface) -> Unit,
    /** A conversation row's hold, with where the row is in the window: its preview ([ChatPreviewOverlay]); null offers nothing. */
    onHold: ((AgentFeedRow.Conversation, Rect) -> Unit)? = null,
    /** The tablet sidebar's selection, what its main panel shows ([MainPanelKey]). */
    selected: String? = null,
    onOpenFeed: () -> Unit = {},
    onOpenPlugins: () -> Unit = {},
    onOpenPipelines: () -> Unit = {},
    onOpenSpace: (String, Boolean) -> Unit = { _, _ -> },
    /** What the Channels and Direct messages rows do; null where there are none. */
    messaging: MessagingRowActions? = null,
    /** What the sections' titles' + do; null offers none. */
    adds: HomeSectionAdds? = null,
    onOpenInbox: () -> Unit = {},
    /** The new sidebar's layout home is drawn from ([HomeLayout]); null for home's own order. */
    layout: HomeLayout? = null,
    onOpenAutomations: () -> Unit = {},
    onOpenWidgets: (String?) -> Unit = {},
    onOpenTeamPage: (AgentFeedRow) -> Unit = {},
    /** A conversation row's swipe archives what its [AgentFeedRow.Conversation.archive] names; null offers no swipe. */
    onArchive: ((AgentFeedRow.Conversation) -> Unit)? = null,
    /** A worktree workspace row's swipe asks to archive what its [AgentFeedRow.Folder.archive] names; null offers no swipe. */
    onArchiveWorkspace: ((AgentFeedRow.Folder) -> Unit)? = null,
) {
    val openers = HomeRowOpeners(onOpen, onOpenArtifacts, onOpenSurface, onOpenFeed, onOpenPlugins, onOpenPipelines, onOpenSpace, messaging, onOpenInbox, onOpenAutomations, onOpenWidgets, onOpenTeamPage)
    items(items, key = { it.key }, contentType = { (it as? AgentHomeItem.Row)?.row?.let { row -> row::class } ?: it::class }) { item ->
        // What is carried is in the finger's hand: its room is where it is at once, and gone at once.
        val away by remember(layout, item.key) { derivedStateOf { layout?.hides(item.key) == true } }
        val motion = (if (reduceMotion) Modifier else Modifier.animateItem(
            fadeInSpec = tween<Float>(180).takeUnless { away },
            placementSpec = tween<IntOffset>(HomeCardSpec.MOVE_MS).takeUnless { away },
            fadeOutSpec = tween<Float>(140).takeUnless { away },
        )).homeLayoutSwipe(layout)
        Unlit(away) {
            when (item) {
                is AgentHomeItem.Gap -> if (item.section.titled) {
                    Column(motion.contentMaxWidth(LocalWindowLayout.current).testTag(AgentHomeTags.row(item.key))) {
                        if (item.spaced) Spacer(Modifier.height(gapHeight(item.first, tight = false)))
                        HomeSectionTitle(item.section, adds)
                    }
                } else {
                    Spacer(
                        motion
                            .contentMaxWidth(LocalWindowLayout.current)
                            .height(gapHeight(item.first, tight = false))
                            .testTag(AgentHomeTags.row(item.key)),
                    )
                }
                // Drawn from what its line shows: a change to nothing on it composes nothing.
                is AgentHomeItem.Row -> AgentHomeCardRow(
                    item.drawn(),
                    motion,
                    selected != null && selected == item.row.panelKey(), AgentHomeTags.row(item.key),
                    onOpen, onOpenArtifacts, onOpenSurface, onHold, onOpenFeed, onOpenPlugins, onOpenPipelines, onOpenSpace, messaging, onOpenInbox = onOpenInbox,
                    onOpenAutomations = onOpenAutomations,
                    onOpenWidgets = onOpenWidgets,
                    selectedKey = selected,
                    onArchive = onArchive,
                    onArchiveWorkspace = onArchiveWorkspace,
                    glides = !reduceMotion,
                    // The carried entry's own row keeps its room, empty, where it will land: the card's ground is drawn behind every row ([HomeLayout.grounds]), so it never covers one that glides past.
                    shows = if (away) ({ layout?.shown(item.key) ?: 1f }) else OPAQUE,
                )
                is AgentHomeItem.Card -> LayoutWidgetCard(item, layout, motion) { onOpenWidgets(item.row.widget.id) }
                is AgentHomeItem.LayoutGap -> LayoutGapRoom(item, layout, motion)
                is AgentHomeItem.LayoutEmpty -> if (layout != null) LayoutEmptyCard(item, layout, motion.graphicsLayer { alpha = layout.shown(item.key) })
                is AgentHomeItem.Tiles -> if (layout != null) LayoutTilesCard(item, layout, openers, selected, motion)
            }
        }
    }
}

private val OPAQUE: () -> Float = { 1f }

/** The room before a card: the list's top, else the gap between cards, or the tiles' own gap beside a grid of them. */
internal fun gapHeight(first: Boolean, tight: Boolean) = when {
    first -> AgentHomeSpec.contentTop
    tight -> HomeLayoutSpec.tileGap
    else -> AgentHomeSpec.cardGap
}

/**
 * One row in its part of its card ([HomeCardRow]), 48 high at the default
 * font scale, the hairline from its title: home's, and search's, which
 * draws home's rows as home does ([AgentSearchResults]).
 */
@Composable
internal fun AgentHomeCardRow(
    item: AgentHomeItem.Row,
    modifier: Modifier,
    selected: Boolean,
    tag: String,
    onOpen: (String) -> Unit,
    onOpenArtifacts: () -> Unit,
    onOpenSurface: (AgentFeedRow.Surface) -> Unit,
    onHold: ((AgentFeedRow.Conversation, Rect) -> Unit)? = null,
    onOpenFeed: () -> Unit = {},
    onOpenPlugins: () -> Unit = {},
    onOpenPipelines: () -> Unit = {},
    onOpenSpace: (String, Boolean) -> Unit = { _, _ -> },
    messaging: MessagingRowActions? = null,
    onOpenInbox: () -> Unit = {},
    onOpenAutomations: () -> Unit = {},
    onOpenWidgets: (String?) -> Unit = {},
    /** What the tablet's main panel shows ([MainPanelKey]), for the half of a split that opened it. */
    selectedKey: String? = null,
    onArchive: ((AgentFeedRow.Conversation) -> Unit)? = null,
    onArchiveWorkspace: ((AgentFeedRow.Folder) -> Unit)? = null,
    glides: Boolean = false,
    bare: Boolean = false,
    shows: () -> Float = OPAQUE,
) {
    HomeCardRow(
        place = HomeCardPlace(item.first, item.last),
        height = AgentHomeSpec.heightOf(item.row, LocalDensity.current),
        dividerStart = titleStart(item.row) + if (item.nested) AgentHomeSpec.indent else 0.dp,
        modifier = modifier,
        tag = tag,
        selected = selected,
        glides = glides,
        bare = bare,
        shows = shows,
    ) {
        // In the new sidebar a place's hold offers where it stands ([HomeLayout.holdActions]).
        val layout = LocalHomeLayout.current
        var held by remember { mutableStateOf(false) }
        val haptics = LocalHapticFeedback.current
        val hold = layout?.takeIf { item.row.layoutHeld && it.keyOf(item.row.key) != null }?.let {
            { haptics.performHapticFeedback(HapticFeedbackType.LongPress); held = true }
        }
        if (layout != null) {
            WhenCarried(layout) { held = false }
            ActionMenu(held, layout.menuOf(item.row.key, held)) { held = false }
        }
        // An open folder's item stands a level in under it.
        Box(if (item.nested) Modifier.fillMaxSize().padding(start = AgentHomeSpec.indent) else Modifier.fillMaxSize()) { LayoutEntrySwipe(layout, item.row.key) { when (val row = item.row) {
            is AgentFeedRow.Conversation -> if (layout != null) ConversationRow(row, onOpen, onHold)
            // Swiped left from the card's edge, as iOS's home does: Leave task for a task that is left, else Archive.
            else SwipeToArchive(
                enabled = onArchive != null && row.archive != null,
                onArchive = { onArchive?.invoke(row) },
                modifier = Modifier.fillMaxSize(),
                leave = row.archive?.leaves == true,
                card = true,
            ) {
                val act = onArchive?.takeIf { row.archive != null }
                val label = stringResource(if (row.archive?.leaves == true) R.string.task_leave else R.string.session_archive_action)
                ConversationRow(row, onOpen, onHold, if (act == null) Modifier else Modifier.swipeAction(label) { act(row) })
            }
            // Swiped left, a worktree's workspace uncovers Archive workspace, which asks before it archives (AgentHome).
            is AgentFeedRow.Folder -> if (layout != null || row.archive == null) FolderRow(row) else SwipeToArchive(
                enabled = onArchiveWorkspace != null,
                onArchive = { onArchiveWorkspace?.invoke(row) },
                modifier = Modifier.fillMaxSize(),
                workspace = true,
                card = true,
            ) {
                val label = stringResource(R.string.agent_home_archive_workspace)
                FolderRow(row, onArchiveWorkspace?.let { act -> Modifier.swipeAction(label) { act(row) } } ?: Modifier)
            }
            // In the layout a Space's entry leaves as any other does, from its hold or a swipe.
            is AgentFeedRow.OpenSpace -> if (layout != null) PlaceRow(row.title, { PlaceMark(row) }, { onOpenSpace(row.id, row.preview) }, onLongClick = hold)
            else com.slopus.happy.ui.spaces.SpaceShortcut(row, { onOpenSpace(row.id, row.preview) }) { modifier, tap ->
                PlaceRow(row.title, { PlaceMark(row) }, tap, modifier = modifier)
            }
            AgentFeedRow.Artifacts -> PlaceRow(stringResource(R.string.artifacts_title), { PlaceMark(row) }, onOpenArtifacts, onLongClick = hold)
            AgentFeedRow.Plugins -> PlaceRow(stringResource(R.string.plugins_title), { PlaceMark(row) }, onOpenPlugins, onLongClick = hold)
            AgentFeedRow.Pipelines -> PlaceRow(stringResource(R.string.pipelines_title), { PlaceMark(row) }, onOpenPipelines, onLongClick = hold)
            AgentFeedRow.Automations -> PlaceRow(stringResource(R.string.automations_title), { PlaceMark(row) }, onOpenAutomations, onLongClick = hold)
            AgentFeedRow.Widgets -> PlaceRow(stringResource(R.string.widgets_title), { PlaceMark(row) }, { onOpenWidgets(null) }, onLongClick = hold)
            AgentFeedRow.Handbook, AgentFeedRow.Memory, AgentFeedRow.Files -> {
                val open = LocalTeamPageOpener.current
                PlaceRow(teamPageTitle(row), { PlaceMark(row) }, { open?.invoke(row) }, onLongClick = hold)
            }
            is AgentFeedRow.Widget -> PlaceRow(row.widget.name, { PlaceMark(row) }, { onOpenWidgets(row.widget.id) }, onLongClick = hold)
            is AgentFeedRow.Feed -> FeedPlaceRow(row.unread, onOpenFeed, hold)
            is AgentFeedRow.Inbox -> InboxPlaceRow(row.unread, onOpenInbox, hold)
            is AgentFeedRow.Surface -> SurfaceRow(row, hold) { onOpenSurface(row) }
            is AgentFeedRow.Vault -> {
                val open = LocalTeamPageOpener.current
                PlaceRow(row.name.ifBlank { stringResource(R.string.vaults_files_untitled) }, { PlaceMark(row) }, { open?.invoke(row) }, onLongClick = hold)
            }
            is AgentFeedRow.Artifact -> {
                val open = LocalTeamPageOpener.current
                PlaceRow(row.summary.title.ifBlank { stringResource(R.string.agent_artifacts_untitled) }, { PlaceMark(row) }, { open?.invoke(row) }, onLongClick = hold)
            }
            is AgentFeedRow.Link -> {
                val open = LocalTeamPageOpener.current
                val opens = row.link != com.slopus.happy.links.PlaceLink.Unknown
                PlaceRow(row.title, { PlaceMark(row) }, { if (opens) open?.invoke(row) }, onLongClick = hold, detail = com.slopus.happy.ui.links.linkPlace(row.link, row.computerName), muted = !opens)
            }
            AgentFeedRow.SpacesCatalog -> {
                val open = LocalTeamPageOpener.current
                PlaceRow(stringResource(R.string.spaces_title), { PlaceMark(row) }, { open?.invoke(row) }, onLongClick = hold)
            }
            is AgentFeedRow.AgentEntry -> PlaceRow(row.title.ifBlank { stringResource(R.string.session_new_chat) }, { PlaceMark(row) }, { onOpen(row.agentId) }, onLongClick = hold)
            is AgentFeedRow.ServerProject -> {
                val open = LocalTeamPageOpener.current
                val name = row.name.ifBlank { stringResource(R.string.server_project_untitled) }
                // The sidebar's tab holds as its other tabs do; a row of the Projects section moves up or down in the person's order.
                val projects = LocalServerProjectActions.current?.takeIf { !row.tab }
                if (projects == null) PlaceRow(name, { PlaceMark(row) }, { open?.invoke(row) }, onLongClick = hold)
                else {
                    var moving by remember { mutableStateOf(false) }
                    PlaceRow(name, { PlaceMark(row) }, { open?.invoke(row) }, onLongClick = { haptics.performHapticFeedback(HapticFeedbackType.LongPress); moving = true })
                    val up = stringResource(R.string.todo_move_up)
                    val down = stringResource(R.string.todo_move_down)
                    val editWords = stringResource(R.string.entity_icon_edit)
                    ActionMenu(
                        moving,
                        menuActions(moving) {
                            listOfNotNull(
                                HoldAction(up, Ionicon.ArrowUp, enabled = !item.first) { projects.move(row.id, -1) },
                                HoldAction(down, Ionicon.ArrowDown, enabled = !item.last) { projects.move(row.id, 1) },
                                HoldAction(editWords, Ionicon.CreateOutline) { projects.edit(row.id) }.takeIf { projects.editable(row.id) },
                            ) + (if (layout != null && !row.tab) layout.holdActions(row.key) else emptyList())
                        },
                    ) { moving = false }
                }
            }
            is AgentFeedRow.Channel -> ChannelHomeRow(row, messaging)
            is AgentFeedRow.DirectMessage -> DirectMessageHomeRow(row, messaging)
            is AgentFeedRow.Shared -> SharedHomeRow(row, LocalSharedRowActions.current)
            is AgentFeedRow.Split -> {
                val team = LocalTeamPageOpener.current
                SplitRow(
                    row, selectedKey,
                    HomeRowOpeners(onOpen, onOpenArtifacts, onOpenSurface, onOpenFeed, onOpenPlugins, onOpenPipelines, onOpenSpace, messaging, onOpenInbox, onOpenAutomations, onOpenWidgets) { team?.invoke(it) },
                    onHold = layout?.let { { haptics.performHapticFeedback(HapticFeedbackType.LongPress); held = true } },
                )
            }
            is AgentFeedRow.TabFolder -> TabFolderRow(
                row,
                onToggle = { layout?.toggle(row.id) },
                onHold = layout?.let { { haptics.performHapticFeedback(HapticFeedbackType.LongPress); held = true } },
            )
            is AgentFeedRow.Section -> Unit
        } } }
    }
}

/**
 * In the new sidebar ([layout]) every entry swipes out of it, whatever it is,
 * as iOS's does (SidebarList.swipes): the same Remove from sidebar as its
 * hold's, with its undo, so nothing is left or archived. A row nested under an
 * entry ([HomeLayout.keyOf] null) has no swipe. Without a layout, [content] alone.
 */
@Composable
private fun LayoutEntrySwipe(layout: HomeLayout?, rowKey: String, content: @Composable () -> Unit) {
    if (layout == null) return content()
    val entry = layout.keyOf(rowKey)
    SwipeToArchive(
        enabled = entry != null,
        onArchive = { entry?.let(layout::remove) },
        modifier = Modifier.fillMaxSize(),
        remove = true,
        card = true,
    ) { content() }
}

/** What a shared row does: opens it, and its hold's Share and Share link where it has them. */
@Immutable
class SharedRowActions(
    val onOpen: (AgentFeedRow.Shared) -> Unit,
    /** Share on: null where the server has no shares. */
    val onShare: ((AgentFeedRow.Shared) -> Unit)? = null,
    /** Its link to the Android sharesheet; null where it has none. */
    val link: (AgentFeedRow.Shared) -> String? = { null },
    val onShareLink: (String) -> Unit = {},
    /** Its own icon, where the phone knows one. */
    val icon: (AgentFeedRow.Shared) -> EntityIcon? = { null },
    /** Its hold went up: what Edit needs is read. */
    val onHeld: (AgentFeedRow.Shared) -> Unit = {},
    /** Its Edit, where home isn't the new sidebar, whose own menu has it ([HomeLayout.entryActions]). */
    val edit: (AgentFeedRow.Shared) -> List<HoldAction> = { emptyList() },
)

/** The shared rows' actions, given by home; none where it gives none (tests, fixtures). */
val LocalSharedRowActions = staticCompositionLocalOf<SharedRowActions?> { null }

/** What a shared thing is called where it has no title of its own. */
internal fun sharedKindWord(item: com.slopus.happy.shares.ShareItem): Int = when (item) {
    is com.slopus.happy.shares.ShareItem.Space -> R.string.spaces_space
    is com.slopus.happy.shares.ShareItem.Automaton -> R.string.search_kind_automaton
    is com.slopus.happy.shares.ShareItem.Folder -> R.string.share_kind_folder
}

/** A shared thing's mark: its own [icon], else a Space's layers on blue, an automaton's sparkles on purple, a folder's outline. */
@Composable
internal fun SharedMark(item: com.slopus.happy.shares.ShareItem, size: Dp = AgentHomeSpec.mark, icon: EntityIcon? = null) = if (icon != null) EntityIconMark(icon, size) else when (item) {
    is com.slopus.happy.shares.ShareItem.Space -> TileMark(Ionicon.LayersOutline, RowTile.Blue, size)
    is com.slopus.happy.shares.ShareItem.Automaton -> TileMark(Ionicon.SparklesOutline, RowTile.Purple, size)
    is com.slopus.happy.shares.ShareItem.Folder -> TileMark(Ionicon.FolderOutline, RowTile.Gray, size)
}

/**
 * A Space or an automaton shared with the person, in Recent: its mark and title. While it is new
 * (unopened) the title is semibold over "Shared by <name>", with a "New" pill at its end; opened,
 * it is a plain one-line row. A hold offers Share where the person may share it on, and its link.
 */
@Composable
private fun SharedHomeRow(row: AgentFeedRow.Shared, actions: SharedRowActions?) {
    val colors = HappyTheme.colors
    var menu by remember { mutableStateOf(false) }
    val link = actions?.link?.invoke(row)
    val share = actions?.onShare?.takeIf { row.canShare }
    // In the new sidebar its hold also offers where it stands ([HomeLayout.holdActions]).
    val layout = LocalHomeLayout.current
    WhenCarried(layout) { menu = false }
    if (layout == null) LaunchedEffect(menu, row.key) { if (menu) actions?.onHeld?.invoke(row) }
    val layoutActions = if (layout != null) layout.menuOf(row.key, menu) else actions?.edit?.invoke(row).orEmpty()
    val holdable = share != null || link != null || layout?.keyOf(row.key) != null || layoutActions.isNotEmpty()
    val title = row.title.ifBlank { stringResource(sharedKindWord(row.item)) }
    Box {
        Row(
            modifier = Modifier
                .fillMaxSize()
                .combinedClickable(role = Role.Button, onLongClick = if (holdable) ({ menu = true }) else null) { actions?.onOpen?.invoke(row) }
                .padding(start = AgentHomeSpec.markInset, end = AgentHomeSpec.paddingEnd),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(modifier = Modifier.size(AgentHomeSpec.mark).testTag(AgentHomeTags.ROW_MARK)) { SharedMark(row.item, icon = actions?.icon?.invoke(row)) }
            Column(Modifier.padding(start = AgentHomeSpec.markGap).weight(1f)) {
                Text(
                    title,
                    style = if (row.new) AgentHomeSpec.title.copy(fontWeight = FontWeight.SemiBold) else AgentHomeSpec.title,
                    color = colors.text,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.testTag(AgentHomeTags.ROW_TITLE),
                )
                if (row.new) {
                    Text(
                        row.byName?.let { stringResource(R.string.shares_shared_by, it) } ?: stringResource(R.string.shares_done),
                        style = AgentHomeSpec.detail,
                        color = colors.textSecondary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.testTag(AgentHomeTags.ROW_SHARED_BY),
                    )
                }
            }
            if (row.new) NewPill(Modifier.padding(start = AgentHomeSpec.markGap).testTag(AgentHomeTags.ROW_NEW))
        }
        com.slopus.happy.ui.components.HappyDropdownMenu(menu, { menu = false }) {
            layoutActions.forEach { action -> com.slopus.happy.ui.components.HappyMenuItem(action.title, { menu = false; action.run() }, enabled = action.enabled) }
            if (share != null) com.slopus.happy.ui.components.HappyMenuItem(stringResource(R.string.shares_share), { menu = false; share(row) })
            if (link != null) com.slopus.happy.ui.components.HappyMenuItem(stringResource(R.string.shares_share_link), { menu = false; actions.onShareLink(link) })
        }
    }
}

/** "New" in a small filled capsule: the unread blue, white words, 12/16 semibold, 8 at the sides. */
@Composable
internal fun NewPill(modifier: Modifier = Modifier) {
    val fill = if (HappyTheme.colors.dark) Color(0xFF0A84FF) else Color(0xFF007AFF)
    Text(
        stringResource(R.string.shares_new),
        style = happyTextStyle(fontSize = 12, lineHeight = 16, weight = FontWeight.SemiBold),
        color = Color.White,
        maxLines = 1,
        modifier = modifier.clip(RoundedCornerShape(50)).background(fill).padding(horizontal = 8.dp, vertical = 2.dp),
    )
}

/**
 * A quick action or a setting search found, in its card: its glyph plain
 * in the mark's lane (no tile: iOS's `RowView.tint` is a home row's), and
 * its title as a home row's.
 */
@Composable
internal fun AgentSearchEntryRow(
    title: String,
    glyph: Ionicon,
    place: HomeCardPlace,
    tag: String,
    detail: String? = null,
    /** What stands in the mark's lane in place of [glyph]: a found home row's own mark. */
    mark: (@Composable () -> Unit)? = null,
    /** [title] is a draft's placeholder ([draftTitle]): italic, secondary. */
    placeholder: Boolean = false,
    /** When, at the end of the title's line. */
    time: String? = null,
    /** As tall as with a [detail] while there is none, so one coming in moves nothing. */
    twoLines: Boolean = false,
    /** What it was tapped for is on its way: a spinner at its end, in [time]'s place. */
    working: Boolean = false,
    onClick: (() -> Unit)?,
) {
    val colors = HappyTheme.colors
    HomeCardRow(
        place = place,
        height = if (detail == null && !twoLines) AgentHomeSpec.rowHeight() else AgentHomeSpec.detailRowHeight(),
        dividerStart = AgentHomeSpec.markInset + AgentHomeSpec.mark + AgentHomeSpec.markGap,
        tag = tag,
    ) {
        Row(
            modifier = Modifier
                .fillMaxSize()
                .then(if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier)
                .padding(start = AgentHomeSpec.markInset, end = AgentHomeSpec.paddingEnd),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(modifier = Modifier.size(AgentHomeSpec.mark), contentAlignment = Alignment.Center) { if (mark != null) mark() else Icon(glyph, 22.dp, colors.text) }
            if (detail == null) {
                Text(
                    title,
                    style = AgentHomeSpec.title.placeholder(placeholder),
                    color = placeholderColor(placeholder, colors.text),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier
                        .padding(start = AgentHomeSpec.markGap)
                        .weight(1f)
                        .wrapContentHeight(unbounded = true)
                        .agentTitleBaseline(),
                )
                if (time != null && !working) RowTime(time)
            } else {
                // What the daemon found it by, a line under its name.
                Column(Modifier.padding(start = AgentHomeSpec.markGap).weight(1f)) {
                    Row {
                        Text(
                            title, style = AgentHomeSpec.title.placeholder(placeholder), color = placeholderColor(placeholder, colors.text), maxLines = 1, overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f).alignByBaseline(),
                        )
                        if (time != null && !working) RowTime(time, Modifier.alignByBaseline())
                    }
                    Text(detail, style = AgentHomeSpec.detail, color = colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.testTag(AgentHomeTags.ROW_DETAIL))
                }
            }
            if (working) com.slopus.happy.ui.components.PageProgressIndicator(Modifier.padding(start = AgentHomeSpec.cornerGap).size(18.dp), colors.textSecondary, 2.dp)
        }
    }
}

@Composable
private fun RowTime(time: String, modifier: Modifier = Modifier) = Text(
    time, style = AgentHomeSpec.timestamp, color = HappyTheme.colors.textSecondary, maxLines = 1,
    modifier = modifier.padding(start = AgentHomeSpec.cornerGap).testTag(AgentHomeTags.ROW_TIME),
)

/** What a row opens, as the tablet's main panel names its root. */
internal fun AgentFeedRow.panelKey(): String? = when (val row = this) {
    is AgentFeedRow.Conversation -> MainPanelKey.conversation(row.agentId)
    is AgentFeedRow.Surface -> MainPanelKey.surface(row.id)
    is AgentFeedRow.Vault -> MainPanelKey.vault(row.id)
    is AgentFeedRow.ServerProject -> MainPanelKey.serverProject(row.id)
    is AgentFeedRow.AgentEntry -> MainPanelKey.conversation(row.agentId)
    AgentFeedRow.Artifacts, AgentFeedRow.SpacesCatalog -> MainPanelKey.ARTIFACTS
    is AgentFeedRow.OpenSpace -> MainPanelKey.space(row.id)
    AgentFeedRow.Plugins -> MainPanelKey.PLUGINS
    AgentFeedRow.Pipelines -> MainPanelKey.PIPELINES
    AgentFeedRow.Automations -> MainPanelKey.AUTOMATIONS
    AgentFeedRow.Widgets -> MainPanelKey.WIDGETS
    AgentFeedRow.Handbook -> MainPanelKey.HANDBOOK
    AgentFeedRow.Memory -> MainPanelKey.MEMORY
    AgentFeedRow.Files -> MainPanelKey.FILES
    is AgentFeedRow.Feed -> MainPanelKey.FEED
    is AgentFeedRow.Inbox -> MainPanelKey.INBOX
    is AgentFeedRow.Channel -> MainPanelKey.channel(row.channelId)
    is AgentFeedRow.DirectMessage -> MainPanelKey.channel(row.channelId)
    is AgentFeedRow.Shared -> when (row.item) {
        is com.slopus.happy.shares.ShareItem.Space -> MainPanelKey.space(row.item.id)
        is com.slopus.happy.shares.ShareItem.Automaton -> row.agentId?.let(MainPanelKey::conversation)
        is com.slopus.happy.shares.ShareItem.Folder -> null
    }
    else -> null
}

/** Where a card row's title starts, from its card's edge: its level's lane, then its mark's when it wears one. */
private fun titleStart(row: AgentFeedRow): Dp {
    val (depth, marked) = when (row) {
        is AgentFeedRow.Conversation -> row.depth to AgentHomeSpec.hasMark(row.kind)
        is AgentFeedRow.Folder -> row.depth to (row.mark != null)
        AgentFeedRow.Artifacts, is AgentFeedRow.OpenSpace, AgentFeedRow.Plugins, AgentFeedRow.Pipelines, AgentFeedRow.Automations, AgentFeedRow.Widgets, AgentFeedRow.Handbook, AgentFeedRow.Memory, AgentFeedRow.Files, is AgentFeedRow.Widget, is AgentFeedRow.Feed, is AgentFeedRow.Inbox, is AgentFeedRow.Surface, is AgentFeedRow.Vault,
        is AgentFeedRow.ServerProject, is AgentFeedRow.Artifact, AgentFeedRow.SpacesCatalog, is AgentFeedRow.AgentEntry, is AgentFeedRow.Link, is AgentFeedRow.Channel, is AgentFeedRow.DirectMessage, is AgentFeedRow.Shared, is AgentFeedRow.Split, is AgentFeedRow.TabFolder -> 0 to true
        is AgentFeedRow.Section -> return 0.dp
    }
    return AgentHomeSpec.markInset + AgentHomeSpec.indent * depth + if (marked) AgentHomeSpec.mark + AgentHomeSpec.markGap else 0.dp
}

/**
 * One conversation, on one line: a bot's or task's 30 mark, the title 17/22
 * (desktop's sheen while it runs, [AgentFeedRow.Conversation.running];
 * cut with its last 14 fading where it runs out of room, [com.slopus.happy.ui.components.TitleFade]),
 * and a 10 dot in its status slot while it waits or is unread. No time. The whole
 * row opens it.
 */
@Composable
private fun ConversationRow(row: AgentFeedRow.Conversation, onOpen: (String) -> Unit, onHold: ((AgentFeedRow.Conversation, Rect) -> Unit)? = null, modifier: Modifier = Modifier) {
    LocalHomeRowObserver.current?.let { observe -> SideEffect { observe(row.agentId) } }
    val colors = HappyTheme.colors
    val haptics = LocalHapticFeedback.current
    // Where the row is, for the preview to grow out of; read only when held.
    val placed = remember { arrayOfNulls<LayoutCoordinates>(1) }
    val marked = AgentHomeSpec.hasMark(row.kind)
    val title = row.shownTitle()
    val placeholder = row.untitledDraft
    val working = stringResource(R.string.agent_home_working)
    // The call's press of this row ([VoiceTouch]): its light in the card's shape, which clips it, and the ripple.
    val voice = rememberVoiceTouchSource()
    Row(
        modifier = modifier
            .fillMaxSize()
            .onPlaced { placed[0] = it }
            .voiceTouch(CallControl.Row(row.agentId), RectangleShape, voice)
            .indication(voice, LocalIndication.current)
            .combinedClickable(
                role = Role.Button,
                onLongClick = onHold?.let { hold ->
                    {
                        placed[0]?.takeIf { it.isAttached }?.let { at ->
                            haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                            hold(row, at.boundsInWindow())
                        }
                    }
                },
            ) { onOpen(row.agentId) }
            .then(if (row.working) Modifier.semantics { stateDescription = working } else Modifier)
            .padding(start = AgentHomeSpec.markInset + AgentHomeSpec.indent * row.depth, end = AgentHomeSpec.paddingEnd),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (marked) {
            Box(modifier = Modifier.size(AgentHomeSpec.mark).testTag(AgentHomeTags.ROW_MARK)) { ConversationMark(row, AgentHomeSpec.mark) }
        }
        Box(
            modifier = Modifier
                .padding(start = if (marked) AgentHomeSpec.markGap else 0.dp)
                .weight(1f)
                .testTag(AgentHomeTags.ROW_TITLE),
        ) {
            val forms = row.forms
            if (forms == null) {
                ShimmerText(
                    text = title,
                    style = AgentHomeSpec.title.placeholder(placeholder),
                    baseColor = placeholderColor(placeholder, colors.text),
                    highlightColor = ShimmerSpec.sheen(colors.text, colors.surfaceHigh),
                    shimmering = row.running,
                    fade = true,
                    modifier = Modifier.wrapContentHeight(unbounded = true).agentTitleBaseline(),
                )
            } else {
                // A form waits: the title over the server's top label ("Security · Approval needed").
                Column {
                    Text(title, style = AgentHomeSpec.title.placeholder(placeholder), color = placeholderColor(placeholder, colors.text), maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
                    com.slopus.happy.ui.forms.FormListLabel(forms)
                }
            }
        }
        // A draft task says so, quietly, until its first message publishes it.
        if (row.draft) {
            Text(
                stringResource(R.string.pins_draft),
                style = AgentHomeSpec.title,
                color = colors.textSecondary,
                maxLines = 1,
                modifier = Modifier.padding(start = AgentHomeSpec.markGap).testTag(AgentHomeTags.ROW_DRAFT),
            )
        }
        WorkspaceCounts(row.lineChanges)
        // Mentions of the person (docs/sidebar-folders-mentions-presence.md §3.3): `@N` in red, as a channel's,
        // in the unread dot's place; a question waiting still outranks them.
        if (row.forms != null) {
            com.slopus.happy.ui.forms.FormListBadge(row.forms, Modifier.padding(start = AgentHomeSpec.statusGap))
        } else if (row.mentions > 0 && !row.blocked) {
            val said = pluralStringResource(R.plurals.messaging_mention_count, row.mentions, row.mentions)
            com.slopus.happy.ui.messaging.UnreadBadge(
                row.mentions, mentioned = true, at = true,
                modifier = Modifier.padding(start = AgentHomeSpec.statusGap).semantics { contentDescription = said }.testTag(AgentHomeTags.ROW_MENTIONS),
            )
        } else {
            // A subtask's unread stands out only where the person asked for it: a task's and a bot's always.
            Corner(row.blocked, row.unread && (row.kind != ConversationKind.Subtask || LocalSubtasksHighlighted.current))
        }
    }
}

/** A local daemon's Surface's row, as search draws one it found. */
@Composable
private fun SurfaceRow(row: AgentFeedRow.Surface, onLongClick: (() -> Unit)? = null, onOpen: () -> Unit) {
    val (glyph, tile) = RowTile.surface(row.type).let { if (row.locked) Ionicon.LockClosedOutline to it.second else it }
    PlaceRow(row.name, { TileMark(glyph, tile) }, onOpen, onLongClick)
}

/**
 * Desktop's Activity row (iOS `SidebarRows`): the pulse on its red tile,
 * its name bold while something is unread, with how many beside it.
 */
@Composable
private fun FeedPlaceRow(unread: Int, onClick: () -> Unit, onLongClick: (() -> Unit)? = null) {
    val count = unread.takeIf { it > 0 }
    val label = count?.let { pluralStringResource(R.plurals.feed_unread, it, it) }
    PlaceRow(stringResource(R.string.feed_title), { PlaceMark(AgentFeedRow.Feed(unread)) }, onClick, onLongClick, count = count, countLabel = label)
}

/** The person's inbox (§12, iOS `SidebarRows`): the tray on its blue tile, bold while something is unread, with how many beside it. */
@Composable
private fun InboxPlaceRow(unread: Int, onClick: () -> Unit, onLongClick: (() -> Unit)? = null) {
    val count = unread.takeIf { it > 0 }
    val label = count?.let { pluralStringResource(R.plurals.feed_unread, it, it) }
    PlaceRow(stringResource(R.string.tabs_inbox), { PlaceMark(AgentFeedRow.Inbox(unread)) }, onClick, onLongClick, count = count, countLabel = label)
}

/** Artifacts, the Feed, or a vault: its [mark] (a glyph on its tile), and its name, its end fading where it runs out of room ([com.slopus.happy.ui.components.TitleFade]); bold with a [count] after it while something in it is unread, with a [detail] line under it, grey while [muted]. */
@Composable
private fun PlaceRow(name: String, mark: @Composable () -> Unit, onClick: () -> Unit, onLongClick: (() -> Unit)? = null, count: Int? = null, countLabel: String? = null, modifier: Modifier = Modifier, detail: String? = null, muted: Boolean = false) {
    Row(
        modifier = modifier
            .fillMaxSize()
            .combinedClickable(role = Role.Button, onClick = onClick, onLongClick = onLongClick)
            .padding(start = AgentHomeSpec.markInset, end = AgentHomeSpec.paddingEnd),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(modifier = Modifier.size(AgentHomeSpec.mark).testTag(AgentHomeTags.ROW_MARK)) { mark() }
        if (detail != null) Column(Modifier.padding(start = AgentHomeSpec.markGap).weight(1f)) {
            Text(name, style = AgentHomeSpec.title, color = if (muted) HappyTheme.colors.textSecondary else HappyTheme.colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.testTag(AgentHomeTags.ROW_TITLE))
            Text(detail, style = AgentHomeSpec.detail, color = HappyTheme.colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.testTag(AgentHomeTags.ROW_DETAIL))
        } else ShimmerText(
            name,
            style = if (count != null) AgentHomeSpec.title.copy(fontWeight = FontWeight.SemiBold) else AgentHomeSpec.title,
            baseColor = HappyTheme.colors.text,
            highlightColor = HappyTheme.colors.text,
            shimmering = false,
            fade = true,
            modifier = Modifier
                .padding(start = AgentHomeSpec.markGap)
                .weight(1f)
                .wrapContentHeight(unbounded = true)
                .agentTitleBaseline()
                .testTag(AgentHomeTags.ROW_TITLE),
        )
        if (count != null) {
            Text(
                count.toString(),
                style = AgentHomeSpec.title,
                color = HappyTheme.colors.textSecondary,
                maxLines = 1,
                modifier = Modifier
                    .padding(start = AgentHomeSpec.markGap)
                    .semantics { countLabel?.let { contentDescription = it } }
                    .testTag(AgentHomeTags.ROW_COUNT),
            )
        }
    }
}

/**
 * A project or a worktree: its name, shimmering while work runs inside it
 * and fading at its end where it runs out of room ([com.slopus.happy.ui.components.TitleFade]), and a
 * project's mark before it ([FolderMarkView]). It opens nothing.
 */
@Composable
private fun FolderRow(row: AgentFeedRow.Folder, modifier: Modifier = Modifier) {
    val colors = HappyTheme.colors
    val mark = row.mark
    Row(
        modifier = modifier
            .fillMaxSize()
            .semantics { heading() }
            .padding(start = AgentHomeSpec.markInset + AgentHomeSpec.indent * row.depth, end = AgentHomeSpec.paddingEnd),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (mark != null) {
            Box(modifier = Modifier.size(AgentHomeSpec.mark).testTag(AgentHomeTags.ROW_MARK)) { FolderMarkView(mark, AgentHomeSpec.mark) }
        }
        Box(
            modifier = Modifier
                .padding(start = if (mark != null) AgentHomeSpec.markGap else 0.dp)
                .weight(1f)
                .testTag(AgentHomeTags.ROW_TITLE),
        ) {
            ShimmerText(
                text = row.name,
                style = AgentHomeSpec.title,
                baseColor = colors.text,
                highlightColor = ShimmerSpec.sheen(colors.text, colors.surfaceHigh),
                shimmering = row.running,
                fade = true,
                modifier = Modifier.wrapContentHeight(unbounded = true).agentTitleBaseline(),
            )
        }
        WorkspaceCounts(row.lineChanges)
    }
}

/** Quiet monospace digits matched to the title's x-height and shared baseline. */
@Composable
private fun WorkspaceCounts(changes: WorkspaceLineChanges?) {
    if (changes == null || !changes.visible) return
    val exact = listOfNotNull(
        if (!changes.countsExact) "≈" else null,
        if (changes.insertions > 0) "+${changes.insertions}" else null,
        if (changes.deletions > 0) "−${changes.deletions}" else null,
    ).joinToString(" ")
    AgentCountInk(
        parts = listOfNotNull(
            if (changes.insertions > 0) "+${compactCount(changes.insertions)}" else null,
            if (changes.deletions > 0) "−${compactCount(changes.deletions)}" else null,
        ),
        color = HappyTheme.colors.textSecondary,
        modifier = Modifier.padding(start = AgentHomeSpec.cornerGap).testTag(AgentHomeTags.ROW_CHANGES)
            .clearAndSetSemantics { contentDescription = exact },
    )
}

/**
 * A dot at the row's end while it needs something: orange waiting, blue
 * unread; nothing otherwise (home shows no times). It is centred in the
 * row's [AgentHomeSpec.statusSlot], so the dots stand in one column. The
 * title gives way to it, on the same line, so the row's height never changes.
 */
@Composable
private fun Corner(blocked: Boolean, unread: Boolean) {
    if (!blocked && !unread) return
    val label = stringResource(if (blocked) R.string.status_input_required else R.string.status_unread)
    Box(
        modifier = Modifier
            .padding(start = AgentHomeSpec.statusGap)
            .size(AgentHomeSpec.statusSlot)
            .testTag(AgentHomeTags.ROW_STATUS),
        contentAlignment = Alignment.Center,
    ) {
        StatusDot(
            color = if (blocked) BlockedDotColor else UnreadDotColor,
            size = AgentHomeSpec.dot,
            modifier = Modifier
                .semantics { contentDescription = label }
                .testTag(AgentHomeTags.ROW_DOT),
        )
    }
}

/** The list itself; [header] rows (a banner) go above the conversations. */
@Composable
fun AgentHomeList(
    items: List<AgentHomeItem>,
    state: LazyListState,
    onOpen: (String) -> Unit,
    contentPadding: PaddingValues,
    modifier: Modifier = Modifier,
    onOpenArtifacts: () -> Unit = {},
    onOpenSurface: (AgentFeedRow.Surface) -> Unit = {},
    onHold: ((AgentFeedRow.Conversation, Rect) -> Unit)? = null,
    header: (LazyListScope.() -> Unit)? = null,
    bottom: @Composable () -> Unit = {},
    selected: String? = null,
    onOpenFeed: () -> Unit = {},
    onOpenPlugins: () -> Unit = {},
    onOpenPipelines: () -> Unit = {},
    onOpenSpace: (String, Boolean) -> Unit = { _, _ -> },
    messaging: MessagingRowActions? = null,
    adds: HomeSectionAdds? = null,
    onOpenInbox: () -> Unit = {},
    /** The new sidebar's layout, which home is drawn from and arranged with; null for home's own order. */
    layout: HomeLayout? = null,
    onOpenAutomations: () -> Unit = {},
    onOpenWidgets: (String?) -> Unit = {},
    onArchive: ((AgentFeedRow.Conversation) -> Unit)? = null,
    /** A worktree workspace row's swipe asks to archive it; null offers no swipe. */
    onArchiveWorkspace: ((AgentFeedRow.Folder) -> Unit)? = null,
) {
    val opened = com.slopus.happy.ui.spaces.LocalOpenedSpaces.current
    val teamPages: (AgentFeedRow) -> Unit = LocalTeamPageOpener.current ?: {}
    androidx.compose.runtime.LaunchedEffect(state.isScrollInProgress) {
        if (state.isScrollInProgress) opened?.revealed = null
    }
    val reduceMotion = rememberReduceMotion()
    // The call brings a conversation's row on screen here before it presses it ([VoiceTouch.rows]).
    val currentItems by rememberUpdatedState(items)
    // Scrolled on the list's own frame clock, whoever asks.
    val scrolling = rememberCoroutineScope()
    DisposableEffect(state) {
        val reveal: suspend (String, Boolean) -> Unit = { agentId, glides ->
            scrolling.launch { revealRow(state, currentItems, agentId, glides) }.join()
        }
        VoiceTouch.rows = reveal
        onDispose { if (VoiceTouch.rows === reveal) VoiceTouch.rows = null }
    }
    // A folder a link opened is shown where it stands, open, in this list: nothing is navigated to.
    val revealing = layout?.state?.revealing
    androidx.compose.runtime.LaunchedEffect(layout, revealing, items) {
        val folderId = revealing ?: return@LaunchedEffect
        val key = AgentFeedRow.TabFolder(folderId, "").key
        if (revealItem(state, items, glides = !reduceMotion) { it.key == key }) layout?.store?.revealed()
    }
    val list = @Composable { listModifier: Modifier ->
        LazyColumn(
            state = state,
            modifier = listModifier.fillMaxSize().guardRemovedSpace(opened).background(HappyTheme.colors.surface).homeLayoutGround(layout).testTag(AgentHomeTags.LIST),
            contentPadding = contentPadding,
        ) {
            header?.invoke(this)
            agentHomeRows(items, reduceMotion, onOpen, onOpenArtifacts, onOpenSurface, onHold, selected, onOpenFeed, onOpenPlugins, onOpenPipelines, onOpenSpace, messaging = messaging, adds = adds, onOpenInbox = onOpenInbox, layout = layout, onOpenAutomations = onOpenAutomations, onOpenWidgets = onOpenWidgets, onOpenTeamPage = teamPages, onArchive = onArchive, onArchiveWorkspace = onArchiveWorkspace)
            item(key = "bottom", contentType = "bottom") { bottom() }
        }
    }
    if (layout == null) return list(modifier)
    // The layout's box: where a finger picks an entry up and swipes between spaces, and the carried entry is drawn.
    val top = with(LocalDensity.current) { contentPadding.calculateTopPadding().toPx() }
    layout.topInset = top
    layout.density = LocalDensity.current
    layout.window = LocalWindowLayout.current
    layout.rtl = layoutRtl()
    Box(
        modifier
            .fillMaxSize()
            .onSizeChanged { layout.boxSize = it }
            .homeLayoutGestures(layout, layoutRtl()),
    ) {
        CompositionLocalProvider(LocalHomeLayout provides layout) { list(Modifier) }
        LandingMarks(layout)
        CarriedEntry(layout, selected) { row, rowSelected ->
            AgentHomeCardRow(
                row.drawn(), Modifier, rowSelected, AgentHomeTags.row("carried"), onOpen, onOpenArtifacts, onOpenSurface, null, onOpenFeed, onOpenPlugins, onOpenPipelines, onOpenSpace, messaging,
                onOpenInbox = onOpenInbox, onOpenAutomations = onOpenAutomations, onOpenWidgets = onOpenWidgets, bare = true,
            )
        }
    }
}

/**
 * Scrolls [agentId]'s row of [items] to the middle of [state]'s list unless it is wholly on screen already, clear
 * of the glass bar and the compose button: gliding as a finger's fling would ([LazyListState.animateScrollToItem]),
 * at once when [glides] is false. Returns once the list stands still.
 */
private suspend fun revealRow(state: LazyListState, items: List<AgentHomeItem>, agentId: String, glides: Boolean) {
    revealItem(state, items, glides) { item ->
        val row = (item as? AgentHomeItem.Row)?.row
        (if (row is AgentFeedRow.Split) row.halves else listOf(row)).any { (it as? AgentFeedRow.Conversation)?.agentId == agentId }
    }
}

/** [revealRow] for the first of [items] that is [wanted], a title too: false where none is. */
internal suspend fun revealItem(state: LazyListState, items: List<AgentHomeItem>, glides: Boolean, wanted: (AgentHomeItem) -> Boolean): Boolean {
    val at = items.indexOfFirst(wanted)
    if (at < 0) return false
    val info = state.layoutInfo
    // The list's own rows come after its header (the search field, a banner) and before its bottom spacer.
    val index = info.totalItemsCount - 1 - items.size + at
    if (index < 0) return false
    // Item offsets start under the bar's padding; the compose button stands over the foot.
    val clearBottom = info.viewportEndOffset - bottomClearancePx(info.viewportSize.height)
    val shown = info.visibleItemsInfo.firstOrNull { it.index == index }
    if (shown != null && shown.offset >= 0 && shown.offset + shown.size <= clearBottom) return true
    val size = shown?.size ?: info.visibleItemsInfo.firstOrNull { it.index > 0 }?.size ?: 0
    val middle = clearBottom / 2 - size / 2
    // A negative offset leaves the row that far down from the top.
    if (glides) state.animateScrollToItem(index, -middle) else state.scrollToItem(index, -middle)
    return true
}

/** Room the compose button takes at the foot of the list's viewport: a rough eighth, at least. */
private fun bottomClearancePx(viewport: Int): Int = viewport / 8
