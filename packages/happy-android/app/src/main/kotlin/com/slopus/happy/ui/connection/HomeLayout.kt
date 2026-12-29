package com.slopus.happy.ui.connection

import android.view.HapticFeedbackConstants
import android.view.View
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.LinearOutSlowInEasing
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.tween
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.awaitHorizontalTouchSlopOrCancellation
import androidx.compose.foundation.gestures.horizontalDrag
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.slopus.happy.R
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.sidebar.SidebarFolder
import com.slopus.happy.sidebar.SidebarItem
import com.slopus.happy.sidebar.SidebarLayout
import com.slopus.happy.sidebar.SidebarLayoutStore
import com.slopus.happy.sidebar.SidebarOp
import com.slopus.happy.sidebar.SidebarSplit
import com.slopus.happy.sidebar.SidebarWidget
import com.slopus.happy.sidebar.SidebarWidgetKind
import com.slopus.happy.ui.components.HomeCardSpec
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.rememberReduceMotion
import com.slopus.happy.ui.layout.WindowLayout
import com.slopus.happy.ui.layout.contentColumn
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.roundToInt

/** The words a layout row's hold offers, read once in composition. */
@Stable
class HomeLayoutWords(
    val pin: String,
    val pinIcon: String,
    val unpin: String,
    val remove: String,
    val pinAvatar: String,
    val deleteWidget: String = "",
    val separate: String = "",
    val addToFolder: String = "",
    val removeFromFolder: String = "",
    val rename: String = "",
    val copyLink: String = "",
    val ungroup: String = "",
    val share: String = "",
    val edit: String = "",
)

/**
 * An agent connection's home drawn from the new sidebar's layout
 * (docs/sidebar-layout.md, desktop's sidebarLayoutSections): the space shown,
 * its widgets' cards and its recents, and everything the person does to them
 * on home. A hold on an entry offers Pin, Pin as icon, Unpin and Remove from
 * sidebar; held and moved, it is carried ([lift], [move], [drop]), and a
 * widget's handle carries it whole.
 *
 * The list is measured once, as something lifts ([HomeLanding.Rest]), and the
 * finger is read against that alone: its rows move only where they part for
 * one of their own, so nothing it aims at slips away. A line and the forms at
 * its end say where it lands ([LandingMarks]), its picture goes from one form
 * to the next without a cut ([HomeCarryMotion], [CarriedEntry]), and let go it
 * glides to the very frame the list gives it, which it then hands over to.
 * The cards it was let go among stay until the store's have it there too
 * ([homeLayoutAgrees]), so nothing moves once it lands, however late the
 * server answers. A sideways swipe over home shows the next or previous space
 * ([swipe]).
 */
@Stable
class HomeLayout internal constructor(
    val store: SidebarLayoutStore,
    private val list: LazyListState,
    private val scope: CoroutineScope,
    private val view: View,
) {
    /** The store's state and home's entries, as last composed; home draws again whenever either changes. */
    var state by mutableStateOf(store.state.value)
        internal set
    var blocks by mutableStateOf(HomeLayoutBlocks(emptyMap(), emptyList()))
        internal set
    internal var words: HomeLayoutWords = HomeLayoutWords("", "", "", "", "")
    internal var reduced = false
    /** The cards as the store draws them, each open folder's items under it. */
    val base: List<HomeLayoutSection> get() = homeLayoutSections(state.space, blocks, state.shownFolders, state.expanded, state.madeAs)

    /** The cards shown while something is carried, and after it is let go until the store draws the same. */
    private var order by mutableStateOf<List<HomeLayoutSection>?>(null)
    val sections: List<HomeLayoutSection> get() = order ?: base

    /** The list home draws. */
    val items: List<AgentHomeItem> by derivedStateOf { homeLayoutItems(sections, blocks) }

    /** How far home's cards are pushed sideways by a swipe between spaces. */
    var swipe by mutableFloatStateOf(0f)
        private set
    private var swipeJob: Job? = null

    /**
     * An entry taken out of the sidebar, and where it goes back for a few seconds: into [widget], which it may have
     * been the last in ([afterWidget] is the one before it), the recents for none, or [folderId]; after [after] there.
     */
    class Removed(val key: String, val widget: SidebarWidget?, val afterWidget: String?, val after: String?, val split: SidebarSplit? = null, val folderId: String? = null)

    var removed by mutableStateOf<Removed?>(null)
        private set
    private var removedJob: Job? = null

    /** The entry [rowKey] is the first row of, in one of the space's cards; null for a nested row or one the layout doesn't hold. */
    fun keyOf(rowKey: String): String? {
        val key = blocks.keyOfRow[rowKey] ?: return null
        if (blocks.blocks[key]?.firstOrNull()?.key != rowKey) return null
        return key.takeIf { sections.any { key in it.keys } }
    }

    /** What a hold on [rowKey]'s entry offers about where it stands: pinning or unpinning, folders, and taking it out. */
    fun holdActions(rowKey: String): List<HoldAction> {
        val key = keyOf(rowKey) ?: return emptyList()
        val space = state.space
        val widget = space.widgetOf(key)
        state.shownFolders.firstOrNull { it.key == key }?.let { folder ->
            // A folder is pinned in a list alone, never as an icon or an avatar.
            return buildList {
                // Edit, its name and picture, where a folder wears a picture (`capabilities.sidebarFolderAvatars`), once the server has the folder; else its name alone.
                val edit = folderEdit
                if (edit != null) add(HoldAction(words.edit, Ionicon.CreateOutline, enabled = !folder.id.startsWith(SidebarOp.LOCAL)) { edit(folder, blocks.blocks[key]?.firstOrNull() as? AgentFeedRow.TabFolder) })
                else add(HoldAction(words.rename, Ionicon.CreateOutline) { renaming = folder })
                // Share… picks people to share it with (`capabilities.sidebarFolderShares`).
                folderShare?.let { share -> add(HoldAction(words.share, Ionicon.Share) { share(folder) }) }
                folderLink?.let { copy -> add(HoldAction(words.copyLink, Ionicon.LinkOutline) { copy(folder.id) }) }
                if (widget != null) add(HoldAction(words.unpin, Ionicon.PinOutline) { store.unpin(key) })
                else add(HoldAction(words.pin, Ionicon.PinOutline) { store.pin(key, SidebarWidgetKind.List) })
                add(HoldAction(words.ungroup, Ionicon.FolderOpenOutline) { store.ungroup(folder.id) })
                add(HoldAction(words.remove, Ionicon.RemoveCircleOutline) { this@HomeLayout.remove(key) })
            }
        }
        val inFolder = state.shownFolders.firstOrNull { key in it.items }
        // It goes large where the space's avatars have room (desktop's "Pin as large avatar").
        val avatar = widget?.kind != SidebarWidgetKind.Avatars && !HomeListContent.isRow(key) && space.pinsAsAvatar(key)
        val split = (blocks.blocks[key]?.firstOrNull() as? AgentFeedRow.Split)?.takeIf { separates }
        return buildList<HoldAction> {
            if (split != null) add(HoldAction(words.separate, Ionicon.BrowsersOutline) { store.separate(split.id) })
            if (widget != null) add(HoldAction(words.unpin, Ionicon.PinOutline) { store.unpin(key) })
            else {
                add(HoldAction(words.pin, Ionicon.PinOutline) { store.pin(key, SidebarWidgetKind.List) })
                if (!SidebarItem.isSplit(key)) add(HoldAction(words.pinIcon, Ionicon.AppsOutline) { store.pin(key, SidebarWidgetKind.Icons) })
            }
            if (avatar) add(HoldAction(words.pinAvatar, Ionicon.PersonCircleOutline) { store.pin(key, SidebarWidgetKind.Avatars) })
            // Add to folder… lists the space's folders and New folder; a split goes into none.
            if (folders && !SidebarItem.isGroup(key)) add(HoldAction(words.addToFolder, Ionicon.FolderOutline) { picking = key })
            if (inFolder != null) add(HoldAction(words.removeFromFolder, Ionicon.ExitOutline) { store.removeFromFolder(inFolder.id, key) })
            add(HoldAction(words.remove, Ionicon.RemoveCircleOutline) { this@HomeLayout.remove(key) })
            // Its creator or a server owner deletes a widget from here too, asked first ([deleteWidget]).
            if (widgetDeletable(key)) add(HoldAction(words.deleteWidget, Ionicon.TrashOutline, destructive = true) { deleteWidget(key) })
            addAll(entryActions(key))
        }
    }

    /** What else an entry's hold offers, by its item key (a project's, Space's, automaton's, artifact's or vault's Edit); set by home. */
    internal var entryActions: (String) -> List<HoldAction> = { emptyList() }
    /** An entry is held, by its item key: what its [entryActions] need is read. */
    internal var onHeld: (String) -> Unit = {}
    /** What a tile's hold offers after [holdActions]: what a conversation's or channel's own row adds to its menu itself (Edit). */
    internal var tileActions: (AgentFeedRow) -> List<HoldAction> = { emptyList() }

    /** [holdActions] of the row [rowKey] while its menu is up ([held]), as they change: Edit is greyed until it is known to be the person's. */
    @Composable
    fun menuOf(rowKey: String, held: Boolean): List<HoldAction> {
        LaunchedEffect(rowKey, held) { if (held) keyOf(rowKey)?.let(onHeld) }
        return menuActions(held) { holdActions(rowKey) }
    }

    /** The server separates a split's two tabs (`capabilities.sidebarSplits`). */
    internal var separates = false

    /** The server keeps tab folders (`capabilities.sidebarFolders`): items go into them from here. */
    internal var folders = false

    /** Copies a folder's link, by its ID; set by home, null where it has none. */
    internal var folderLink: ((String) -> Unit)? = null

    /** Shares a folder with people; set by home where the server shares folders, else null. */
    internal var folderShare: ((SidebarFolder) -> Unit)? = null

    /** Opens Edit, name and picture, on a folder, given its row; set by home where a folder wears a picture, else null and it is only renamed. */
    internal var folderEdit: ((SidebarFolder, AgentFeedRow.TabFolder?) -> Unit)? = null

    /** A folder was opened: one shared with the person is no longer new; set by home. */
    internal var folderSeen: (String) -> Unit = {}

    /** The folder being renamed, the entry being put in a folder ([FolderDialogs]), and the items a new folder is being named for. */
    var renaming by mutableStateOf<SidebarFolder?>(null)
    var picking by mutableStateOf<String?>(null)
    var naming by mutableStateOf<List<String>?>(null)

    /** Opens or closes a folder: a tap on its row. */
    fun toggle(folderId: String) {
        val open = folderId !in state.expanded
        store.setExpanded(folderId, open)
        if (open) folderSeen(folderId)
    }

    /** Whether the person may delete the widget [key] names; set by home ([com.slopus.happy.widgets.WidgetsState.deletable]). */
    internal var widgetDeletable: (String) -> Boolean = { false }
    /** Asks, then deletes the widget [key] names; set by home. */
    internal var deleteWidget: (String) -> Unit = {}

    /** Takes [key] out of the space shown, offering for a few seconds to put it back where it stood. */
    fun remove(key: String) {
        val space = state.space
        val section = base.firstOrNull { key in it.keys }
        val widget = space.widgetOf(key)
        val after = section?.keys?.let { keys -> keys.take(keys.indexOf(key)).lastOrNull { it !in section.nested && it in (widget?.items ?: space.recents) } }
        // One in a folder comes back into it, after the item that was above it there.
        val folder = state.shownFolders.firstOrNull { key in it.items }
        val folderAfter = folder?.items?.let { items -> items.getOrNull(items.indexOf(key) - 1) }
        store.remove(key)
        removed = Removed(
            key, widget, space.widgets.getOrNull(space.widgets.indexOf(widget) - 1)?.id, if (folder != null) folderAfter else after,
            space.splits.firstOrNull { it.key == key }, folder?.id,
        )
        removedJob?.cancel()
        removedJob = scope.launch {
            delay(REMOVED_MS)
            removed = null
        }
    }

    /** Puts back what [remove] took out, where it stood. */
    fun undoRemove() {
        val taken = removed ?: return
        removed = null
        removedJob?.cancel()
        if (taken.folderId != null && (store.moveIntoFolder(taken.folderId, taken.key, taken.after, placed = true) || store.moveIntoFolder(taken.folderId, taken.key))) return
        // A split went with both its tabs: they come back, and joined again.
        store.restore(taken.key, taken.widget, taken.afterWidget, taken.after, taken.split)
    }

    /** The entry a conversation's row belongs to: a bot's or task's own, or the one its subtask is nested under. */
    fun keyOfConversation(agentId: String): String? = blocks.keyOfRow["agent-$agentId"]

    /** The row Activity is drawn as: the inbox's or the Feed's. */
    fun activity(): AgentFeedRow? = blocks.blocks[com.slopus.happy.sidebar.SidebarItem.ACTIVITY]?.firstOrNull()

    /**
     * [key] was opened (desktop's itemOpened): one the server doesn't keep in
     * the recents on its own, or one taken out of the space shown, joins the
     * top of its recents unless it stands there already.
     */
    fun opened(key: String) {
        if (key !in blocks.listed || key in state.space.hidden) store.opened(key)
    }

    // Carrying.

    internal var density: Density = Density(1f)
    internal var window: WindowLayout = WindowLayout.Unmeasured
    internal var rtl = false
    /** Where the list's rows start under the bar, and its box. */
    internal var topInset = 0f
    internal var boxSize = IntSize.Zero

    enum class Kind { Row, Tile, Card, Widget }

    /**
     * What a finger carries, as it was lifted: an entry ([key]) or a whole
     * widget ([widget]). [cards] are the cards it was lifted from, [hidden] the
     * list's rows and tiles that went with it.
     */
    class Carry internal constructor(
        val kind: Kind,
        val key: String?,
        val widget: String?,
        val row: AgentFeedRow?,
        /** What the list draws of it: its row or card, or the widget's cards. */
        val drawn: List<AgentHomeItem>,
        /** Its tile was a large avatar's. */
        val large: Boolean,
        internal val cards: List<HomeLayoutSection>,
        internal val hidden: Set<String>,
        internal val grip: HomeCarryPose.Lifted,
    ) {
        internal val motion = HomeCarryMotion(HomeCarryPose.whole(grip, grip.box.center))
        /** The finger, in dp of the list's box, across from the column's start. */
        internal var finger = grip.box.topLeft + grip.grab
        internal var aim: HomeLanding.Aim? = null
        internal var widgets: HomeLanding.Widgets? = null
        internal var after: String? = null
        internal var landing: Landed? = null
        /** Whether the finger has slowed down where it is, by the seconds since it lifted. */
        internal val rests = HomeLanding.Rests()
        internal var rested = false
        internal var clock = 0f
        /** Where the list stood as it was made. */
        internal var origin = 0f
        /** How wide a short row is that shows its whole title, once that is laid out. */
        internal var chip = HomeCarryPose.CHIP_WIDEST
        internal val held: HomeCarryPose.Lifted get() = grip.copy(chip = chip)
    }

    /** Where it was let go. */
    internal class Landed(val change: HomeLayoutChange?) {
        /** Seconds since, and since the list drew the cards it was let go among. */
        var since = 0f
        var shown: Float? = null
        /** Nothing in the list stands for it: it went into a closed folder. */
        var fades = false
        /** What its picture doesn't show is coming in under it. */
        var leaves = false
    }

    var carry by mutableStateOf<Carry?>(null)
        private set
    /** What a finger holds still, its picture drawn unseen: lifting it then costs no frame of the finger's way. */
    internal var ready by mutableStateOf<Carry?>(null)
        private set
    private var readying: Job? = null
    /** The picture as it stands now, in dp of the list's box; null with nothing carried. */
    internal var pose by mutableStateOf<HomeCarryPose?>(null)
        private set
    /** Where the finger has it: what the marks say. */
    internal var aimed by mutableStateOf<HomeLanding.Aimed?>(null)
        private set
    /** The place it lands in, as the list draws it there; null until it is let go. */
    internal var landed by mutableStateOf<LandedFace?>(null)
        private set
    /** Bumped when carrying starts: a hold's menu or preview gives way to it. */
    var carried by mutableIntStateOf(0)
        private set
    /** How far the picture is lifted off the list (0 to 1), how much of it shows, and how much of the rows it left. */
    internal val lifted = Animatable(0f)
    internal val shows = Animatable(1f)
    internal val veil = Animatable(0f)
    /** How far the cards it left and landed in are on their way to their new heights. */
    private val closing = Animatable(1f)
    private var closings by mutableStateOf(emptyList<Closing>())
    /** Where the list's content starts in its box, px. */
    internal var origin by mutableFloatStateOf(0f)
        private set
    /** The heights of what is only known once seen, by key. */
    private val seen = HashMap<String, Int>()
    private var content = HomeListContent(emptyList(), 0, density, seen)
    /** What was let go, kept drawn until the store has it too. */
    private var kept: HomeLayoutChange? = null
    private var keeping: Job? = null

    /** The widget card whose own hold fired: a card lifts only then, so a hold on one of its buttons never does. */
    internal var cardHeld: String? = null

    /** The row or tile [rowKey] went with what is carried: its room is empty. */
    fun hides(rowKey: String): Boolean = carry?.hidden?.contains(rowKey) == true

    /** How much of what [rowKey]'s row or tile draws shows. */
    internal fun shown(rowKey: String): Float = if (hides(rowKey)) veil.value else 1f

    /** The column the cards stand in: its left edge and width, px of the box. */
    internal val column: Pair<Int, Int> get() = window.contentColumn(boxSize.width, density)

    /** [point] of the box, in dp, across from the column's start. */
    private fun spot(point: Offset): Offset {
        val (left, width) = column
        return Offset(if (rtl) left + width - point.x else point.x - left, point.y) / density.density
    }

    private fun contentOf(items: List<AgentHomeItem>) = HomeListContent(items, column.second, density, seen)

    /** Reads where the list has [content] now; false while it still draws other rows. */
    private fun sync(): Boolean {
        if (content.items !== items) content = contentOf(items)
        val info = list.layoutInfo
        // The list's own rows come after its header and before its bottom spacer.
        val header = info.totalItemsCount - 1 - content.items.size
        var at: Float? = null
        for (item in info.visibleItemsInfo) {
            val index = item.index - header
            val drawn = content.items.getOrNull(index) ?: continue
            if (drawn.key != item.key || content.heights[index] != item.size) return false
            if (at == null) at = (item.offset - info.viewportStartOffset - content.tops[index]).toFloat()
        }
        origin = at ?: return false
        return true
    }

    /** Learns the heights of what is on screen that is as tall as it is; whether any wasn't known. */
    private fun learn(): Boolean {
        var learned = false
        val drawn = items.associateBy { it.key }
        for (item in list.layoutInfo.visibleItemsInfo) {
            if (drawn[item.key]?.let(content::learns) == true && seen.put(item.key as String, item.size) != item.size) learned = true
        }
        if (learned) content = contentOf(items)
        return learned
    }

    /** Draws [next], what is on screen holding still but for what it moves. [lands]: what is set down in it. */
    private fun put(next: List<HomeLayoutSection>, lands: Set<String> = emptySet()) {
        val was = content
        order = next
        val now = contentOf(items)
        content = now
        val header = list.layoutInfo.totalItemsCount - 1 - was.items.size
        val first = list.firstVisibleItemIndex
        // Unless told, the list would follow its first row wherever that went.
        if (first < header) return list.requestScrollToItem(first, list.firstVisibleItemScrollOffset)
        val top = topInset - origin
        val anchor = was.items.indices.firstOrNull { was.tops[it + 1] > top && was.items[it].key !in lands && now.items.any { item -> item.key == was.items[it].key } }
        var to = top
        if (anchor != null && lands.isNotEmpty()) {
            // What comes or goes above the screen moves nothing on it, but for a place that was on screen.
            val moved = now.tops[now.items.indexOfFirst { it.key == was.items[anchor].key }] - was.tops[anchor]
            val at = now.items.indexOfFirst { it.key in lands }.takeIf { it >= 0 }?.let { now.tops[it] }
            if (at == null || at < top - 1 || at >= top + moved) to = top + moved
        }
        to = to.coerceIn(0f, maxOf(0f, now.tops.last() - 1f))
        val index = now.tops.indexOfLast { it <= to }.coerceIn(0, maxOf(0, now.items.lastIndex))
        val offset = (to - now.tops[index]).roundToInt()
        // Left alone, the list holds its first row where it is, and every other glides. Told of another place, it cuts to it.
        val held = was.items.getOrNull(first - header)?.key?.let { key -> now.items.indexOfFirst { it.key == key } }?.takeIf { it >= 0 } ?: (first - header).coerceAtMost(now.items.lastIndex)
        val stays = list.firstVisibleItemScrollOffset
        val scrolls = to - (now.tops[held] + stays)
        when {
            abs(scrolls) < 1 -> origin = topInset - to
            lands.isEmpty() || reduced || (header + index == first && offset == stays) -> {
                list.requestScrollToItem(header + index, offset)
                origin = topInset - to
            }
            else -> {
                origin = topInset - (to - scrolls)
                scope.launch {
                    list.scroll {
                        var done = 0f
                        animate(0f, scrolls, animationSpec = tween(HomeCardSpec.MOVE_MS)) { at, _ ->
                            scrollBy(at - done)
                            done = at
                        }
                    }
                }
            }
        }
    }

    /** An entry is held at [point] of the box: what lifting it takes is made ready, once the hold itself has shown. */
    internal fun hold(point: Offset) {
        release()
        readying = scope.launch {
            delay(READY_MS)
            if (carry == null) ready = make(point)
        }
    }

    /** Nothing is held still any more. */
    internal fun release() {
        readying?.cancel()
        ready = null
    }

    /** The widget whose handle is under [point] of the box. */
    internal fun widgetAt(point: Offset): String? {
        if (carry != null) return null
        learn()
        if (!sync()) return null
        val at = spot(point - Offset(0f, origin))
        return content.widgets(sections).firstOrNull { it.gap.handle && HomeLanding.handleReach(it.box).contains(at) }?.id
    }

    /** Lifts the whole [widget], held at [point] by its handle; false where it isn't drawn. */
    internal fun lift(widget: String, point: Offset): Boolean {
        if (carry != null || !stands()) return false
        val drawn = content.widgets(sections)
        val lifted = drawn.firstOrNull { it.id == widget } ?: return false
        val finger = spot(point)
        val height = minOf(lifted.box.height, CARD_TOP)
        val top = lifted.box.top + origin / density.density
        val box = Rect(lifted.box.left, top, lifted.box.right, top + height)
        val radius = if (lifted.items.first() is AgentHomeItem.Tiles) HomeLayoutSpec.tileRadius.value else minOf(AgentHomeSpec.cardRadius.value, height / 2)
        val carry = Carry(
            Kind.Widget, null, widget, null, lifted.items, large = false, cards = sections,
            // A grid's tiles each go by their own row's key.
            hidden = lifted.items.flatMapTo(hashSetOf(lifted.gap.key)) { item -> listOf(item.key) + (item as? AgentHomeItem.Tiles)?.rows.orEmpty().map { it.key } },
            grip = HomeCarryPose.Lifted(box, finger - box.topLeft, radius, Offset.Zero, 0f),
        )
        // It is aimed with what is in the hand, however tall the widget is.
        val boxes = drawn.map { it.id to if (it.id == widget) it.box.copy(bottom = it.box.top + height) else it.box }
        carry.widgets = HomeLanding.Widgets(widget, boxes, content.below, content.width)
        carry.after = drawn.getOrNull(drawn.indexOf(lifted) - 1)?.id
        start(carry)
        return true
    }

    /** Lifts the entry under [point] of the box: a tile, or an entry's first row in one of the space's cards; false where there is none. */
    internal fun lift(point: Offset): Boolean {
        val carry = ready?.takeIf { it.cards == sections && sync() && it.origin == origin } ?: make(point) ?: return false
        start(carry)
        return true
    }

    /** What lifting the entry under [point] carries; null where there is none. */
    private fun make(point: Offset): Carry? {
        if (carry != null || !stands()) return null
        val at = spot(point - Offset(0f, origin))
        val index = content.items.indices.firstOrNull { at.y * density.density >= content.tops[it] && at.y * density.density < content.tops[it + 1] } ?: return null
        val item = content.items[index]
        val box = content.box(index)
        val top = Offset(0f, origin / density.density)
        if (item is AgentHomeItem.Tiles) {
            val frames = content.tiles(index)
            val tile = frames.indexOfFirst { it.contains(at) }.takeIf { it >= 0 } ?: return null
            val row = item.rows[tile]
            val key = blocks.keyOfRow[row.key] ?: return null
            val mark = if (item.large) Offset(frames[tile].width / 2, (HomeLayoutSpec.avatarTileTop + HomeLayoutSpec.avatar / 2).value) else Offset(frames[tile].width / 2, frames[tile].height / 2)
            val radius = if (item.large) HomeLayoutSpec.avatarTileRadius else HomeLayoutSpec.tileRadius
            return make(Kind.Tile, key, row, item, setOf(row.key), frames[tile].translate(top), at - frames[tile].topLeft, radius.value, mark, item.large)
        }
        val key = keyOf(item.key) ?: return null
        val row = blocks.blocks[key]?.firstOrNull() ?: return null
        val hidden = blocks.blocks[key].orEmpty().mapTo(HashSet()) { it.key }
        if (item is AgentHomeItem.Card) {
            if (cardHeld != key) return null
            // The top of a card, however tall, moves as easily as a row.
            val height = minOf(box.height, CARD_TOP)
            val from = (at.y - height / 2).coerceIn(box.top, box.bottom - height)
            val held = Rect(box.left, from, box.right, from + height)
            return make(Kind.Card, key, row, item, hidden, held.translate(top), at - held.topLeft, minOf(AgentHomeSpec.cardRadius.value, height / 2), homeMarkOf(minOf(height, rowHeight), false))
        }
        if (item !is AgentHomeItem.Row) return null
        // What nests under it goes with it, an open folder's items too.
        val section = sections.firstOrNull { key in it.keys } ?: return null
        section.keys.filter { section.nested[it] == key }.forEach { nested -> blocks.blocks[nested]?.firstOrNull()?.let { hidden += it.key } }
        return make(Kind.Row, key, row, item, hidden, box.translate(top), at - box.topLeft, minOf(AgentHomeSpec.cardRadius.value, box.height / 2), homeMarkOf(box.height, item.nested))
    }

    private fun make(kind: Kind, key: String, row: AgentFeedRow, item: AgentHomeItem, hidden: Set<String>, box: Rect, grab: Offset, radius: Float, mark: Offset, large: Boolean = false): Carry {
        val carry = Carry(
            kind, key, null, row, listOf(item), large, sections, hidden,
            HomeCarryPose.Lifted(box, grab, radius, mark, HomeCarryPose.CHIP_WIDEST, cut = row is AgentFeedRow.Split, row = rowHeight, tall = HomeLayoutSpec.avatarTileHeight(density) / density.density),
        )
        carry.aim = HomeLanding.Aim(rest(carry))
        carry.origin = origin
        return carry
    }

    private val rowHeight: Float get() = AgentHomeSpec.rowHeight(density).value

    /** The list stands as [content] has it. */
    private fun stands(): Boolean {
        content = contentOf(items)
        learn()
        return sync()
    }

    private fun rest(carry: Carry): HomeLanding.Rest {
        val key = carry.key!!
        val lifted = contentOf(homeLayoutItems(carry.cards, blocks))
        return HomeLanding.Rest(
            key, lifted.shown(carry.cards, blocks, key), lifted.width, title = lifted.below,
            canAdd = state.space.widgets.size < SidebarLayout.LIMIT_WIDGETS, row = HomeListContent.isRow(key),
        )
    }

    private fun start(carry: Carry) {
        forget()
        order = carry.cards
        landed = null
        aimed = null
        pose = carry.motion.shown
        this.carry = carry
        release()
        closings = emptyList()
        carried++
        view.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP)
        scope.launch { shows.snapTo(1f) }
        scope.launch { veil.snapTo(0f) }
        scope.launch { if (reduced) lifted.snapTo(0f) else lifted.animateTo(1f, tween(LIFT_MS, easing = LinearOutSlowInEasing)) }
    }

    /** The finger has it at [point] of the box now. */
    internal fun move(point: Offset) {
        val carry = carry ?: return
        if (carry.landing != null) return
        carry.finger = spot(point)
        carry.rests.move(carry.finger, carry.clock)
        carry.rested = carry.rests.rests(carry.clock)
        follow()
    }

    /** Its picture's top, kept to what the list shows, wherever the finger is. */
    private fun topOf(carry: Carry): Float {
        val top = topInset / density.density
        return (carry.finger.y - carry.grip.grab.y).coerceIn(top, maxOf(top, boxSize.height / density.density - carry.grip.box.height))
    }

    /** Reads the finger: where it lands, what says so, and its picture. */
    private fun follow() {
        val carry = carry ?: return
        if (carry.landing != null) return
        // It aims from where its picture is.
        val finger = Offset(carry.finger.x, topOf(carry) + carry.grip.grab.y)
        val start = origin / density.density
        val middle = HomeCarryPose.middle(carry.grip, finger.y)
        val width = content.width
        carry.widgets?.let { widgets ->
            val (after, line) = widgets.at(middle - start)
            if (after != carry.after) view.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
            carry.after = after
            aimed = HomeLanding.Aimed(HomeLanding.Landing.Home, HomeLanding.Shape.Whole, line)
            carry.motion.go(HomeCarryPose.held(carry.grip, HomeLanding.Shape.Whole, finger, width = width), glides = false)
            pose = carry.motion.shown
            return
        }
        val aim = carry.aim ?: return
        val was = aimed
        val now = aim.at(finger.x, middle - start, rests = carry.rested)
        aimed = now
        if (was != null && was.landing != now.landing) view.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
        // Only what parts for it moves; near the pins every row stands still.
        val next = aim.standing?.let { carry.cards.moved(carry.key!!, it.place, it.index) } ?: carry.cards
        if (next != order) put(next)
        val offered = now.offered?.let { offered -> offered.copy(frame = offered.frame.translate(0f, start), forms = offered.forms.map { it.copy(frame = it.frame.translate(0f, start)) }) }
        val changed = was == null || was.shape != now.shape || was.offered?.over != now.offered?.over || (was.offered == null) != (now.offered == null) ||
            (now.offered?.over != null && was.offered?.frame != now.offered.frame)
        carry.motion.go(HomeCarryPose.held(carry.held, now.shape, finger, offered, width), glides = !reduced && changed)
        pose = carry.motion.shown
    }

    /** The finger let go: the cards have it where it lands at once, the store is told, and its picture glides there. [cancelled]: it goes back. */
    internal fun drop(cancelled: Boolean) {
        val carry = carry ?: return
        if (carry.landing != null) return
        val asked = when {
            cancelled -> null
            carry.widget != null -> homeLayoutLanded(carry.cards, carry.widget, carry.after)
            else -> aimed?.let { homeLayoutLanded(state.space, carry.cards, carry.key!!, it.landing, store.newWidgetId()) }
        }
        val change = asked?.second?.takeIf(::ask)
        val cards = if (change != null) asked.first else carry.cards
        carry.landing = Landed(change)
        aimed = null
        val was = content
        val stood = origin
        if (cards != order) put(cards, carry.hidden + carry.row?.let { setOf(it.key) }.orEmpty())
        if (carry.widget == null) close(carry, was, stood)
        view.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP)
        scope.launch { if (reduced) lifted.snapTo(0f) else lifted.animateTo(0f, tween(LAND_MS, easing = LinearOutSlowInEasing)) }
    }

    /**
     * The card it left closes up and the one it lands in opens as their rows
     * glide: each is drawn whole behind them on the way, so there is no hole
     * between two, and its own empty room needs no ground that could cover one.
     */
    private fun close(carry: Carry, was: HomeListContent, stood: Float) {
        val row = carry.row?.key ?: return
        val moved = (stood - origin) / density.density
        val now = content
        fun HomeListContent.cardOf(key: String) = rows.firstOrNull { key in it.keys }?.box
        /** The card of [section] nearest [y]. */
        fun HomeListContent.cardOf(section: HomeLayoutSection, y: Float) =
            rows.filter { card -> card.keys.any { blocks.keyOfRow[it] in section.keys } }.minByOrNull { abs(it.box.center.y - y) }?.box
        fun flat(box: Rect) = box.copy(bottom = box.top)
        val from = carry.cards.firstOrNull { carry.key in it.keys }
        val to = sections.firstOrNull { carry.key in it.keys }
        val left = was.cardOf(row)
        val lands = now.cardOf(row)
        closings = buildList {
            // Moved within one card, that stands as it did.
            if (left != null) {
                val stands = left.translate(0f, moved)
                add(Closing(stands, if (from?.id == to?.id && lands != null) lands else sections.firstOrNull { it.id == from?.id }?.let { now.cardOf(it, stands.center.y) } ?: flat(stands)))
            }
            if (lands != null && (left == null || from?.id != to?.id)) {
                val before = carry.cards.firstOrNull { it.id == to?.id }?.let { was.cardOf(it, lands.center.y - moved) }
                add(Closing(before?.translate(0f, moved) ?: flat(lands), lands))
            }
        }
        scope.launch {
            closing.snapTo(if (reduced) 1f else 0f)
            closing.animateTo(1f, tween(HomeCardSpec.MOVE_MS))
        }
    }

    /** Asks [change] of the store; false for one that would change nothing. */
    private fun ask(change: HomeLayoutChange): Boolean = when (change) {
        is HomeLayoutChange.Item -> change.place?.let(SidebarItem::folderId)?.let { store.moveIntoFolder(it, change.item, change.after, change.placed) } ?: store.move(change.item, change.place, change.after)
        is HomeLayoutChange.Apart -> store.pinApart(change.item, change.kind, change.after, change.widgetId)
        is HomeLayoutChange.Widget -> store.moveWidget(change.widgetId, change.after)
    }

    /** Every frame while something is carried, and on its way down. */
    internal suspend fun play() {
        val carry = carry ?: return
        val width = boxSize.width
        var last = 0L
        var began = 0L
        while (this.carry === carry) withFrameNanos { now ->
            val elapsed = if (last == 0L) 0f else ((now - last) / 1e9f).coerceAtMost(0.05f)
            last = now
            if (began == 0L) began = now
            carry.clock = (now - began) / 1e9f
            when {
                carry.landing != null -> settle(carry, elapsed)
                // Turned or resized: the list it was measured on is gone.
                boxSize.width != width -> drop(cancelled = true)
                else -> {
                    if (learn() && carry.aim != null) carry.aim = HomeLanding.Aim(rest(carry))
                    val top = topOf(carry)
                    val speed = homeCarryScroll(top, top + carry.grip.box.height, topInset / density.density, boxSize.height / density.density)
                    if (speed != 0f && list.dispatchRawDelta(speed * elapsed * density.density) != 0f) {
                        sync()
                        // The list goes by under it: it rests on nothing yet.
                        carry.rests.start(carry.clock)
                        carry.rested = false
                        follow()
                    } else {
                        sync()
                        if (!carry.rested && carry.rests.rests(carry.clock)) {
                            carry.rested = true
                            follow()
                        }
                    }
                    carry.motion.step(elapsed)
                    pose = carry.motion.shown
                }
            }
        }
    }

    /** One frame of the way down: it follows its place, wherever the list moves that, and hands over once it is there. */
    private fun settle(carry: Carry, elapsed: Float) {
        val landing = carry.landing ?: return
        landing.since += elapsed
        val synced = sync()
        val target = target(carry)
        if (landing.shown == null) {
            if (!synced && landing.since < ROWS_LATE) {
                carry.motion.step(elapsed)
                pose = carry.motion.shown
                return
            }
            landing.shown = landing.since
            if (target == null || target.fades) {
                landing.fades = true
                scope.launch { shows.animateTo(0f, tween(GONE_MS)) }
            }
            landed = target?.face
            if (target != null) carry.motion.go(target.pose, glides = !reduced)
        } else {
            if (target != null) carry.motion.go(target.pose, glides = false)
            carry.motion.step(elapsed)
        }
        pose = carry.motion.shown
        if (!carry.motion.gliding && (reduced || landing.since - landing.shown!! > ROWS_GLIDE) && !landing.leaves) finish(carry)
    }

    /** Its place in the list has it, and its picture goes. */
    private fun finish(carry: Carry) {
        val more = carry.kind == Kind.Widget || carry.hidden.size > 1 || content.items.any { it is AgentHomeItem.Card && it.key == carry.row?.key }
        if (!more || reduced) return end(carry)
        carry.landing?.leaves = true
        // More than its picture shows comes in under it, then it goes.
        scope.launch {
            veil.animateTo(1f, tween(REVEAL_MS))
            shows.animateTo(0f, tween(PICTURE_FADE_MS))
            end(carry)
        }
    }

    private fun end(carry: Carry) {
        if (this.carry !== carry) return
        this.carry = null
        pose = null
        landed = null
        closings = emptyList()
        val change = carry.landing?.change
        if (change == null) {
            order = null
            return
        }
        kept = change
        // Refused, or changed again elsewhere: what the store says shows after all.
        keeping = scope.launch {
            delay(AGREES_MS)
            if (this@HomeLayout.carry == null) {
                kept = null
                order = null
            }
        }
        acknowledge()
    }

    private fun forget() {
        keeping?.cancel()
        kept = null
    }

    /** The store drew [base]: once it has what was let go where it was let go, its cards show again. */
    internal fun acknowledge() {
        val change = kept ?: return
        if (carry != null || !homeLayoutAgrees(order ?: return, base, change)) return
        forget()
        order = null
    }

    /** What the picture lands as: the row or tile the list draws there, and its mark's middle in it. */
    internal class LandedFace(val item: AgentHomeItem.Row?, val large: Boolean, val size: Size, val mark: Offset)

    private class Target(val pose: HomeCarryPose, val face: LandedFace? = null, val fades: Boolean = false)

    /** Its picture in the frame the list gives it now; null where it has none. */
    private fun target(carry: Carry): Target? {
        val top = Offset(0f, origin / density.density)
        val grip = carry.grip
        if (carry.widget != null) {
            val box = content.widgets(sections).firstOrNull { it.id == carry.widget }?.box ?: return null
            return Target(HomeCarryPose.whole(grip, box.topLeft + top + Offset(grip.box.width, grip.box.height) / 2f))
        }
        content.items.forEachIndexed { index, item ->
            when (item) {
                is AgentHomeItem.Tiles -> {
                    val at = item.rows.indexOfFirst { it.key == carry.row?.key }
                    if (at < 0) return@forEachIndexed
                    val frame = content.tiles(index)[at].translate(top)
                    val pose = HomeCarryPose.tile(frame.center, frame.size, item.large, grip.tall)
                    // The same tile, elsewhere: as it was lifted. In a line of another width it is drawn as wide as that.
                    val same = carry.kind == Kind.Tile && carry.large == item.large && abs(frame.width - grip.box.width) < 1
                    return Target(if (same) HomeCarryPose.whole(grip, frame.center) else pose, LandedFace(null, item.large, frame.size, pose.mark))
                }
                is AgentHomeItem.Row -> {
                    if (item.key != carry.row?.key) return@forEachIndexed
                    val box = content.box(index).translate(top)
                    val mark = homeMarkOf(box.height, item.nested)
                    val same = carry.kind == Kind.Row && mark == grip.mark && abs(box.height - grip.box.height) < 1
                    return Target(if (same || grip.cut) HomeCarryPose.whole(grip, box.center) else HomeCarryPose.row(box.center, box.size, mark), LandedFace(item, false, box.size, mark))
                }
                is AgentHomeItem.Card -> {
                    if (item.key != carry.row?.key) return@forEachIndexed
                    val box = content.box(index).translate(top)
                    val shown = box.copy(bottom = box.top + if (carry.kind == Kind.Card) grip.box.height else minOf(box.height, CARD_TOP))
                    return Target(if (carry.kind == Kind.Card) HomeCarryPose.whole(grip, shown.center) else HomeCarryPose.row(shown.center, shown.size, homeMarkOf(rowHeight, false)))
                }
                else -> Unit
            }
        }
        // Into a closed folder: into its picture.
        val folder = (carry.landing?.change as? HomeLayoutChange.Item)?.place ?: return null
        val index = content.items.indexOfFirst { it is AgentHomeItem.Row && blocks.keyOfRow[it.key] == folder }.takeIf { it >= 0 } ?: return null
        val box = content.box(index).translate(top)
        val side = AgentHomeSpec.mark.value
        return Target(HomeCarryPose.tile(box.topLeft + homeMarkOf(box.height, false), Size(side, side), avatar = false, grip.tall), fades = true)
    }

    /** A card on its way from one height to another, in dp of the content. */
    private class Closing(val from: Rect, val to: Rect)

    /**
     * The cards drawn whole behind their rows: the one it was lifted from,
     * while it is held, and those that close and open as it lands. In dp of
     * the content.
     */
    internal val grounds: List<Rect>
        get() {
            val carry = carry?.takeIf { it.widget == null } ?: return emptyList()
            if (carry.landing == null) return listOfNotNull(content.rows.firstOrNull { carry.row?.key in it.keys }?.box)
            val part = closing.value
            return closings.map { Rect(it.to.left, it.from.top + (it.to.top - it.from.top) * part, it.to.right, it.from.bottom + (it.to.bottom - it.from.bottom) * part) }
        }

    // Swiping between spaces.

    /** The space [direction] away from the one shown exists. */
    internal fun canStep(direction: Int): Boolean {
        if (!HOME_SPACES_SHOWN) return false
        val spaces = state.spaces
        val at = spaces.indexOf(state.space)
        return carry == null && at + direction in spaces.indices
    }

    internal fun swipeBy(dx: Float) {
        swipeJob?.cancel()
        swipe += dx
    }

    private suspend fun swipeTo(target: Float, millis: Int) {
        animate(swipe, target, animationSpec = tween(millis, easing = SETTLE_EASING)) { value, _ -> swipe = value }
    }

    /** The swipe let go: past a quarter of the width, or flung, the next space slides in; else back. */
    internal fun swipeEnd(direction: Int, velocity: Float, rtl: Boolean) {
        val width = boxSize.width.toFloat().coerceAtLeast(1f)
        val sign = if (rtl) 1f else -1f
        val far = swipe * sign / width
        val flung = velocity * sign > FLING
        if (far > 0.25f || (flung && far > 0.05f)) step(direction, rtl) else {
            swipeJob?.cancel()
            swipeJob = scope.launch { swipeTo(0f, SWIPE_MS) }
        }
    }

    /** Shows the space [direction] away, sliding it in from that side. */
    fun step(direction: Int, rtl: Boolean) {
        if (!canStep(direction)) return
        val width = boxSize.width.toFloat().coerceAtLeast(1f)
        val out = if (rtl) direction * width else -direction * width
        swipeJob?.cancel()
        swipeJob = scope.launch {
            if (!reduced) swipeTo(out, SWIPE_OUT_MS)
            store.step(direction)
            list.requestScrollToItem(0)
            swipe = if (reduced) 0f else -out
            if (!reduced) swipeTo(0f, SWIPE_MS)
        }
    }

    /** Shows [spaceId], sliding it in from its side. */
    fun show(spaceId: String, rtl: Boolean) {
        val spaces = state.spaces
        val from = spaces.indexOf(state.space)
        val to = spaces.indexOfFirst { it.id == spaceId }
        if (to < 0 || to == from) return
        if (abs(to - from) == 1) return step(to - from, rtl)
        store.activate(spaceId)
        list.requestScrollToItem(0)
    }

    private companion object {
        const val SWIPE_OUT_MS = 160
        const val SWIPE_MS = 240
        /** How long the cards something was let go among wait for the store to agree. */
        const val AGREES_MS = 4_000L
        /** The rows glide for as long as the list's own movement does, and a list that never draws them is waited for no longer than this. */
        const val ROWS_GLIDE = 0.28f
        const val ROWS_LATE = 0.4f
        const val LIFT_MS = 200
        const val LAND_MS = 250
        const val REVEAL_MS = 160
        const val PICTURE_FADE_MS = 120
        const val GONE_MS = 200
        /** The hold itself shows first, then what it takes to lift is made. */
        const val READY_MS = 50L
        /** A widget's card is carried as its top this high at most: a tall card moves as easily as a row. */
        const val CARD_TOP = 96f
        const val REMOVED_MS = 5_000L
        /** px/s past which a short swipe still turns the page. */
        const val FLING = 800f
        val SETTLE_EASING = CubicBezierEasing(0.22f, 0.4f, 0f, 1f)
    }
}

/** Runs [act] whenever carrying starts, composing nothing: a hold's menu or preview gives way to it. */
@Composable
internal fun WhenCarried(layout: HomeLayout?, act: () -> Unit) {
    if (layout == null) return
    val now by rememberUpdatedState(act)
    LaunchedEffect(layout) { snapshotFlow { layout.carried }.drop(1).collect { now() } }
}

/** Home's layout, for the rows and tiles that offer its hold and stand in for a carried entry. */
val LocalHomeLayout = staticCompositionLocalOf<HomeLayout?> { null }

/**
 * Home's layout over [store] for the list in [list], its entries [blocks];
 * null where the server keeps no layout ([available]).
 */
@Composable
fun rememberHomeLayout(
    store: SidebarLayoutStore?,
    available: Boolean,
    list: LazyListState,
    blocks: HomeLayoutBlocks,
    separates: Boolean = false,
    folders: Boolean = false,
    folderLink: ((String) -> Unit)? = null,
    folderShare: ((SidebarFolder) -> Unit)? = null,
    folderSeen: (String) -> Unit = {},
    folderEdit: ((SidebarFolder, AgentFeedRow.TabFolder?) -> Unit)? = null,
): HomeLayout? {
    if (store == null || !available) return null
    val scope = rememberCoroutineScope()
    val view = LocalView.current
    val layout = remember(store, list, scope, view) { HomeLayout(store, list, scope, view) }
    val state by store.state.collectAsStateWithLifecycle()
    layout.state = state
    layout.separates = separates
    layout.folders = folders
    layout.folderLink = folderLink
    layout.folderShare = folderShare
    layout.folderSeen = folderSeen
    layout.folderEdit = folderEdit
    val splits = state.space.splits
    val standing = state.shownFolders
    val expanded = state.expanded
    layout.blocks = remember(blocks, splits, standing, expanded) { blocks.withSplits(splits).withFolders(standing, expanded) }
    layout.reduced = rememberReduceMotion()
    layout.words = HomeLayoutWords(
        stringResource(R.string.pins_pin),
        stringResource(R.string.sidebar_layout_pin_icon),
        stringResource(R.string.pins_unpin),
        stringResource(R.string.sidebar_layout_remove),
        stringResource(R.string.sidebar_layout_pin_avatar),
        stringResource(R.string.widgets_delete_widget),
        stringResource(R.string.sidebar_layout_separate_tabs),
        stringResource(R.string.sidebar_layout_add_to_folder),
        stringResource(R.string.sidebar_layout_remove_from_folder),
        stringResource(R.string.sidebar_layout_rename_folder),
        stringResource(R.string.sidebar_layout_copy_link),
        stringResource(R.string.sidebar_layout_ungroup),
        stringResource(R.string.sidebar_layout_share_folder),
        stringResource(R.string.entity_icon_edit),
    )
    LaunchedEffect(layout, state, blocks) { layout.acknowledge() }
    LaunchedEffect(layout, layout.carry) { layout.play() }
    return layout
}

/**
 * Home's box's gestures for [layout]: a hold on an entry that then moves
 * carries it (watched before the rows, so their own hold still opens its
 * menu or preview, which the carrying closes); a shorter hold on a widget's
 * handle carries the widget. From then on every movement is taken, so neither
 * the list nor a drawer around it follows the finger too. A sideways swipe
 * shows the next or previous space; one toward no space is left alone, for the
 * phone's drawer.
 */
fun Modifier.homeLayoutGestures(layout: HomeLayout, rtl: Boolean): Modifier = this
    .pointerInput(layout) {
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
            val widget = layout.widgetAt(down.position)
            val slop = viewConfiguration.touchSlop
            // Held still until the long press, or let go.
            val early = withTimeoutOrNull(if (widget != null) HANDLE_HOLD_MS else viewConfiguration.longPressTimeoutMillis) {
                var gone = false
                while (!gone) {
                    val change = awaitPointerEvent(PointerEventPass.Initial).changes.firstOrNull { it.id == down.id }
                    gone = change == null || !change.pressed || (change.position - down.position).getDistance() > slop
                }
                true
            }
            if (early != null) return@awaitEachGesture
            // A handle lifts its widget at once: there is nothing else to hold there.
            var carrying = widget != null && layout.lift(widget, down.position)
            if (widget != null && !carrying) return@awaitEachGesture
            if (!carrying) layout.hold(down.position)
            try {
                while (true) {
                    val change = awaitPointerEvent(PointerEventPass.Initial).changes.firstOrNull { it.id == down.id } ?: break
                    if (!change.pressed) {
                        if (carrying) {
                            // Taken away by the system (a call, the phone's own gesture), it comes consumed: nothing was let go.
                            val taken = change.isConsumed
                            change.consume()
                            carrying = false
                            layout.drop(cancelled = taken)
                        }
                        break
                    }
                    if (!carrying && (change.position - down.position).getDistance() > slop) {
                        if (!layout.lift(down.position)) break
                        carrying = true
                    }
                    if (carrying) {
                        change.consume()
                        layout.move(change.position)
                    }
                }
            } finally {
                if (carrying) layout.drop(cancelled = true)
                layout.release()
                layout.cardHeld = null
            }
        }
    }
    .pointerInput(layout, rtl) {
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false)
            var direction = 0
            val start = awaitHorizontalTouchSlopOrCancellation(down.id) { change, over ->
                // Toward the next space a swipe goes left (right to left: right); toward none, it isn't ours.
                val step = if ((over < 0) != rtl) 1 else -1
                if (layout.canStep(step)) {
                    direction = step
                    change.consume()
                }
            } ?: return@awaitEachGesture
            if (direction == 0) return@awaitEachGesture
            val velocity = VelocityTracker()
            velocity.addPosition(start.uptimeMillis, start.position)
            layout.swipeBy(start.positionChange().x)
            val ended = horizontalDrag(start.id) { change ->
                velocity.addPosition(change.uptimeMillis, change.position)
                layout.swipeBy(change.positionChange().x)
                change.consume()
            }
            layout.swipeEnd(direction, if (ended) velocity.calculateVelocity().x else 0f, rtl)
        }
    }

/** How long a finger holds a widget's handle before the widget lifts. */
private const val HANDLE_HOLD_MS = 180L

/**
 * The strip of spaces, and swiping between them, are put away for now, as
 * on desktop (Steve, 2026-12-19): home shows the current space alone.
 */
internal val HOME_SPACES_SHOWN = false

/** An item of home's list pushed sideways with the space it belongs to while a swipe is on. */
fun Modifier.homeLayoutSwipe(layout: HomeLayout?): Modifier =
    if (layout == null) this else graphicsLayer { translationX = layout.swipe }

/** Whether the layout reads right to left. */
@Composable
internal fun layoutRtl(): Boolean = LocalLayoutDirection.current == LayoutDirection.Rtl
