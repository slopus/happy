package com.slopus.happy.ui.connection

import android.view.HapticFeedbackConstants
import android.view.View
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.VectorConverter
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
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.slopus.happy.R
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.sidebar.SidebarFolder
import com.slopus.happy.sidebar.SidebarItem
import com.slopus.happy.sidebar.SidebarLayoutStore
import com.slopus.happy.sidebar.SidebarOp
import com.slopus.happy.sidebar.SidebarSplit
import com.slopus.happy.sidebar.SidebarWidgetKind
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.rememberReduceMotion
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.abs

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
 * sidebar; held and moved, it is carried, and dropped it goes where it was
 * let go, in its card or another, as an icon or a row ([start], [drag],
 * [drop]). What the drop shows is what stays: the carried order is kept over
 * the store's until the store draws the same, so no row moves after the drop
 * settles, and the server's answer, the same order, moves nothing either. A
 * sideways swipe over home shows the next or previous space ([swipe]).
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
    /** Where the list's rows start under the bar, which carrying scrolls from. */
    internal var topInset = 0f
    /** The rows of an entry being carried or set down are left out of it: it travels alone. */
    val folded: String? get() = carry?.key

    /** The cards as the store draws them, each open folder's items under it. */
    val base: List<HomeLayoutSection> get() = homeLayoutSections(state.space, blocks, state.shownFolders, state.expanded)

    /** The order shown while an entry is carried, and after its drop until the store draws the same. */
    private var order by mutableStateOf<List<HomeLayoutSection>?>(null)
    val sections: List<HomeLayoutSection> get() = order ?: base

    /**
     * An entry carried: a row's or a tile's ([large] a bot's large avatar), [size] as it was picked up, [grab] where the finger holds it;
     * [folder] the key of the folder it was picked up in.
     */
    class Carry(val key: String, val row: AgentFeedRow, val tile: Boolean, val size: IntSize, val grab: Offset, val large: Boolean = false, val folder: String? = null)

    var carry by mutableStateOf<Carry?>(null)
        private set
    /** The finger, in the list's box. */
    private var pointer by mutableStateOf(Offset.Zero)
    /** Where the carried entry is drawn while it is set down; unspecified while it follows the finger. */
    private val settle = Animatable(Offset.Unspecified, Offset.VectorConverter)
    private var settling by mutableStateOf(false)
    /** Bumped when carrying starts: a hold's menu or preview gives way to it. */
    var carried by mutableIntStateOf(0)
        private set
    private var orderJob: Job? = null

    /** The list's box in the window, and each tile and grid of tiles in it, to know what is under a finger. */
    internal var boxOrigin = Offset.Zero
    internal var boxSize = IntSize.Zero
    internal val tiles = mutableStateMapOf<String, Rect>()
    internal val grids = mutableStateMapOf<String, Rect>()

    /** How far home's cards are pushed sideways by a swipe between spaces. */
    var swipe by mutableFloatStateOf(0f)
        private set
    private var swipeJob: Job? = null

    /** An entry taken out of the sidebar, and the move that puts it back, for a few seconds: into [folderId] for one taken out of a folder. */
    class Removed(val key: String, val widgetId: String?, val after: String?, val pinned: Boolean, val split: SidebarSplit? = null, val folderId: String? = null)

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
        // A bot goes large where the space's avatars have room (desktop's "Pin as large avatar").
        val avatar = widget?.kind != SidebarWidgetKind.Avatars && space.pinsAsAvatar(key)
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
        return if (held) holdActions(rowKey) else emptyList()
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

    /** The folder a carried entry would go into, its row lit, while the finger is over it. */
    var dropInto by mutableStateOf<String?>(null)
        private set

    /** Opens or closes a folder: a tap on its row. */
    fun toggle(folderId: String) {
        val open = folderId !in state.expanded
        store.setExpanded(folderId, open)
        if (open) folderSeen(folderId)
    }

    /** The widget card whose own hold fired: a card lifts only then, so a hold on one of its buttons never does. */
    internal var cardHeld: String? = null

    /** Whether the person may delete the widget [key] names; set by home ([com.slopus.happy.widgets.WidgetsState.deletable]). */
    internal var widgetDeletable: (String) -> Boolean = { false }
    /** Asks, then deletes the widget [key] names; set by home. */
    internal var deleteWidget: (String) -> Unit = {}

    /** Takes [key] out of the space shown, offering for a few seconds to put it back where it stood. */
    fun remove(key: String) {
        val space = state.space
        val section = base.firstOrNull { key in it.keys }
        val widget = space.widgetOf(key)
        val after = section?.let { homeLayoutAfter(space, it, key) }
        // One in a folder comes back into it, after the item that was above it there.
        val folder = state.shownFolders.firstOrNull { key in it.items }
        val folderAfter = folder?.items?.let { items -> items.getOrNull(items.indexOf(key) - 1) }
        store.remove(key)
        removed = Removed(
            key, widget?.id, if (folder != null) folderAfter else after, widget != null,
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
        // A split went with both its tabs: they come back, and joined again.
        if (taken.split != null) return store.restore(taken.split, taken.widgetId, taken.after)
        if (taken.folderId != null && (store.moveIntoFolder(taken.folderId, taken.key, taken.after, placed = true) || store.moveIntoFolder(taken.folderId, taken.key))) return
        if (!store.move(taken.key, taken.widgetId, taken.after)) store.opened(taken.key)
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

    /** What a finger at [point] would pick up: a tile, or an entry's first row in one of the space's cards. */
    internal fun pickup(point: Offset): Carry? {
        val window = point + boxOrigin
        for ((key, rect) in tiles) {
            if (!rect.contains(window)) continue
            val row = blocks.blocks[key]?.firstOrNull() ?: return null
            val section = sections.placeOf(key)?.first ?: return null
            return Carry(key, row, tile = true, IntSize(rect.width.toInt(), rect.height.toInt()), window - rect.topLeft, large = section.large)
        }
        val info = list.layoutInfo
        val item = info.visibleItemsInfo.firstOrNull { val top = it.offset - info.viewportStartOffset; point.y >= top && point.y < top + it.size } ?: return null
        val key = keyOf(item.key as? String ?: return null) ?: return null
        val row = blocks.blocks[key]?.firstOrNull() ?: return null
        val top = item.offset - info.viewportStartOffset
        // A widget's card, however tall, is carried as its compact row, under the finger.
        if (row is AgentFeedRow.Widget && rowHeight > 0) return Carry(key, row, tile = false, IntSize(boxSize.width, rowHeight), Offset(point.x, rowHeight / 2f))
        val folder = sections.firstNotNullOfOrNull { it.nested[key] }
        return Carry(key, row, tile = false, IntSize(boxSize.width, item.size), Offset(point.x, point.y - top), folder = folder)
    }

    /** Starts carrying [pickup] from [point]. */
    internal fun start(pickup: Carry, point: Offset) {
        orderJob?.cancel()
        settling = false
        // A folder travels closed, its items with it.
        order = sections.map { section ->
            if (pickup.key !in section.open) section
            else section.copy(keys = section.keys.filter { section.nested[it] != pickup.key }, nested = section.nested.filterValues { it != pickup.key }, open = section.open - pickup.key)
        }
        dropInto = null
        carry = pickup
        pointer = point
        carried++
        view.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP)
    }

    internal fun drag(point: Offset) {
        pointer = point
        place()
    }

    /** Puts the carried entry where the finger now is, if that is somewhere else. */
    private fun place() {
        val carry = carry ?: return
        val current = order ?: return
        val (section, index, folder) = target(carry, current) ?: return
        val (now, at) = current.placeOf(carry.key) ?: return
        if (now.id == section && at == index && folder == dropInto) return
        // Large avatars take bots alone, three at most: anything else isn't shown going in.
        val into = current.firstOrNull { it.id == section }
        if (into?.widget?.copy(items = into.keys)?.admits(carry.key) == false) return
        val next = current.moved(carry.key, section, index, folder, carry.folder)
        // A split or a folder goes into no folder.
        if (SidebarItem.isGroup(carry.key) && next.inFolder(carry.key)) return
        dropInto = folder
        order = next
        view.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
    }

    /**
     * The card and place the finger points at: a grid of tiles it is over,
     * else the nearest row, empty card or title; over the middle of a
     * folder's row, the end of that folder (its key third).
     */
    private fun target(carry: Carry, current: List<HomeLayoutSection>): Triple<String, Int, String?>? {
        val window = pointer + boxOrigin
        for ((widgetId, rect) in grids) {
            if (!rect.contains(window)) continue
            val section = current.firstOrNull { it.id == widgetId } ?: continue
            val others = section.keys.filter { it != carry.key }
            val half = (tileOf(section)?.height ?: 0f) / 2
            val index = others.count { key ->
                val tile = tiles[key] ?: return@count false
                val center = tile.center
                center.y < window.y - half || (abs(center.y - window.y) <= half && center.x < window.x)
            }
            return Triple(widgetId, index, null)
        }
        val info = list.layoutInfo
        // A row is placed by its middle, anything drawn as the other form by the finger.
        val middle = if (ghostTile() != carry.tile || carry.tile) pointer.y else pointer.y - carry.grab.y + carry.size.height / 2f
        var best: Triple<String, Int, String?>? = null
        var distance = Float.MAX_VALUE
        for (item in info.visibleItemsInfo) {
            val itemKey = item.key as? String ?: continue
            val center = item.offset - info.viewportStartOffset + item.size / 2f
            val candidate: Triple<String, Int, String?> = when {
                itemKey == "section-tasks" -> Triple(HomeLayoutSection.RECENTS, 0, null)
                itemKey.startsWith("layout-empty-") -> Triple(itemKey.removePrefix("layout-empty-"), 0, null)
                itemKey.startsWith("layout-tiles-") -> continue
                itemKey.startsWith("layout-") -> itemKey.removePrefix("layout-").takeIf { id -> current.any { it.id == id } }?.let { Triple(it, 0, null) } ?: continue
                else -> {
                    val key = keyOf(itemKey) ?: continue
                    if (key == carry.key) continue
                    val section = current.placeOf(key)?.first ?: continue
                    val others = section.keys.filter { it != carry.key }
                    val index = others.indexOf(key)
                    // Over a folder's row, nearer its middle than its edges (held while still over it): into it, last.
                    val band = item.size / if (dropInto == key) 2f else 4f
                    if (SidebarItem.isFolder(key) && !SidebarItem.isGroup(carry.key) && carry.folder != key && abs(center - middle) < band) {
                        val end = others.indexOfLast { it == key || section.nested[it] == key } + 1
                        best = Triple(section.id, end, key)
                        distance = 0f
                        break
                    }
                    Triple(section.id, if (middle < center) index else index + 1, null)
                }
            }
            val d = abs(center - middle)
            if (d < distance) {
                distance = d
                best = candidate
            }
        }
        return best
    }

    /** Sets the carried entry down where it shows, and sends the move; [cancelled] puts it back. */
    internal fun drop(cancelled: Boolean) {
        val carry = carry ?: return
        val current = order
        val into = dropInto?.let(SidebarItem::folderId)
        dropInto = null
        // Among a folder's items it is said against the folder's order, anywhere else against the space's.
        val inFolder = if (cancelled || current == null || into != null) null else homeLayoutFolderDrop(current, carry.key)
        val drop = if (cancelled || current == null || into != null || inFolder != null) null else homeLayoutDrop(state.space, current, carry.key)
        val moved = when {
            cancelled || current == null -> false
            // Dropped on a folder's row, it goes in last and the folder opens on it.
            into != null -> store.moveIntoFolder(into, carry.key).also { if (it) store.setExpanded(into, true) }
            inFolder != null -> store.moveIntoFolder(inFolder.first, carry.key, inFolder.second, placed = true)
            else -> drop != null && store.move(carry.key, drop.first, drop.second)
        }
        if (cancelled || !moved) order = null
        view.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP)
        val from = pointer - carry.grab + boxOrigin
        scope.launch {
            settling = true
            settle.snapTo(from)
            // Into the place it shows in now: its tile, or its row.
            withFrameNanos { }
            val to = slotOf(carry)
            if (to != null && !reduced) settle.animateTo(to, tween(SETTLE_MS, easing = SETTLE_EASING))
            if (this@HomeLayout.carry === carry) {
                this@HomeLayout.carry = null
                settling = false
                acknowledge()
            }
        }
        if (moved) {
            // The store shows the move at once; should it draw anything else (a refusal), the drop gives way.
            orderJob?.cancel()
            orderJob = scope.launch {
                delay(ORDER_HOLD_MS)
                if (this@HomeLayout.carry == null) order = null
            }
        }
    }

    /** The window position the carried entry is set down at. */
    private fun slotOf(carry: Carry): Offset? {
        tiles[carry.key]?.let { return it.topLeft }
        val info = list.layoutInfo
        val item = info.visibleItemsInfo.firstOrNull { it.key == carry.row.key } ?: return null
        return boxOrigin + Offset(0f, (item.offset - info.viewportStartOffset).toFloat())
    }

    /** The store drew [base]: once it is what the drop shows, the drop's order gives way to it. */
    internal fun acknowledge() {
        val shown = order ?: return
        if (carry != null) return
        if (shown.map { it.id to it.keys } == base.map { it.id to it.keys }) order = null
    }

    /** Where the carried entry is drawn, in the window, and whether it is carried at all. */
    internal fun ghostAt(): Offset? {
        val carry = carry ?: return null
        if (settling && settle.value.isSpecified()) return settle.value
        // Carried in its own form it stays where the finger took it; in another, it is centred on the finger.
        if (ghostSameForm(carry)) return pointer - carry.grab + boxOrigin
        val size = ghostSize()
        return pointer + boxOrigin - Offset(if (ghostTile()) size.width / 2f else 0f, size.height / 2f)
    }

    /** The carried entry is drawn as a tile while it stands among icons or large avatars, else as a row. */
    internal fun ghostTile(): Boolean {
        val carry = carry ?: return false
        return sections.placeOf(carry.key)?.first?.tiles ?: carry.tile
    }

    /** The carried entry is drawn as a large avatar while it stands among them. */
    internal fun ghostLarge(): Boolean {
        val carry = carry ?: return false
        val section = sections.placeOf(carry.key)?.first ?: return carry.large
        return section.large
    }

    /** It is drawn in the form it was picked up in. */
    private fun ghostSameForm(carry: Carry) = ghostTile() == carry.tile && ghostLarge() == carry.large

    /** The carried entry's size in the form it is drawn in. */
    internal fun ghostSize(): IntSize {
        val carry = carry ?: return IntSize.Zero
        if (ghostSameForm(carry)) return carry.size
        if (!ghostTile()) return IntSize(boxSize.width, rowHeight)
        return sections.placeOf(carry.key)?.first?.let(::tileOf)?.let { IntSize(it.width.toInt(), it.height.toInt()) } ?: carry.size
    }

    /** One of [section]'s tiles, where it is drawn, for the size its tiles have. */
    private fun tileOf(section: HomeLayoutSection): Rect? = section.keys.firstNotNullOfOrNull { tiles[it] }

    /** A row's height on home, in px. */
    internal var rowHeight = 0

    /** [rowKey]'s row or tile stands in for the carried entry: drawn empty, the room it will take. */
    fun hides(rowKey: String): Boolean = carry?.row?.key == rowKey

    /** The speed the list scrolls at under a carried entry near its top or foot. */
    private fun scrollSpeed(): Float {
        val carry = carry ?: return 0f
        if (settling) return 0f
        val edge = EDGE * view.resources.displayMetrics.density
        val y = pointer.y
        val top = topInset + edge
        val bottom = boxSize.height - edge
        return when {
            y < top -> -((top - y) / edge).coerceIn(0f, 1f)
            y > bottom -> ((y - bottom) / edge).coerceIn(0f, 1f)
            else -> 0f
        }.takeIf { carry.size != IntSize.Zero } ?: 0f
    }

    internal suspend fun autoscroll() {
        while (carry != null) {
            withFrameNanos { }
            val speed = scrollSpeed()
            if (speed != 0f) {
                list.scrollBy(speed * 14 * view.resources.displayMetrics.density)
                place()
            }
        }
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
        const val SETTLE_MS = 220
        const val SWIPE_OUT_MS = 160
        const val SWIPE_MS = 240
        const val ORDER_HOLD_MS = 1_500L
        const val REMOVED_MS = 5_000L
        /** dp from the list's top or foot where a carried entry scrolls it. */
        const val EDGE = 64
        /** px/s past which a short swipe still turns the page. */
        const val FLING = 800f
        val SETTLE_EASING = CubicBezierEasing(0.22f, 0.4f, 0f, 1f)
    }
}

private fun Offset.isSpecified() = this != Offset.Unspecified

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
    layout.rowHeight = with(androidx.compose.ui.platform.LocalDensity.current) { AgentHomeSpec.rowHeight().roundToPx() }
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
    LaunchedEffect(layout, layout.carry != null) { layout.autoscroll() }
    return layout
}

/**
 * Home's box's gestures for [layout]: a hold on an entry that then moves
 * carries it (watched before the rows, so their own hold still opens its
 * menu or preview, which the carrying closes), and a sideways swipe shows
 * the next or previous space. A swipe toward no space is left alone, for the
 * phone's drawer.
 */
fun Modifier.homeLayoutGestures(layout: HomeLayout, rtl: Boolean): Modifier = this
    .pointerInput(layout) {
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
            val pickup = layout.pickup(down.position) ?: return@awaitEachGesture
            val slop = viewConfiguration.touchSlop
            // Held still until the long press, or let go.
            val early = withTimeoutOrNull(viewConfiguration.longPressTimeoutMillis) {
                var gone = false
                while (!gone) {
                    val change = awaitPointerEvent(PointerEventPass.Initial).changes.firstOrNull { it.id == down.id }
                    gone = change == null || !change.pressed || (change.position - down.position).getDistance() > slop
                }
                true
            }
            if (early != null) return@awaitEachGesture
            var carrying = false
            try {
                while (true) {
                    val change = awaitPointerEvent(PointerEventPass.Initial).changes.firstOrNull { it.id == down.id } ?: break
                    if (!change.pressed) {
                        if (carrying) {
                            change.consume()
                            layout.drop(cancelled = false)
                            carrying = false
                        }
                        break
                    }
                    if (!carrying && (change.position - down.position).getDistance() > slop) {
                        if (pickup.row is AgentFeedRow.Widget && layout.cardHeld != pickup.key) break
                        carrying = true
                        layout.start(pickup, change.position)
                    }
                    if (carrying) {
                        change.consume()
                        layout.drag(change.position)
                    }
                }
            } finally {
                if (carrying) layout.drop(cancelled = true)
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
