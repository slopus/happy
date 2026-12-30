package com.slopus.happy.sidebar

import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.EntityIcon
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.long
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import com.slopus.happy.links.PlaceLink
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.put

/**
 * What one sidebar entry stands for, by the server's own ID for it
 * (happy-cluster docs/sidebar-layout.md, "Items"): a bot, a task, a channel or
 * direct message, an automaton, a Happy Space, a widget, one of the app's own
 * pages, a link ([SidebarLink]), two of them split ([SidebarSplit]), or a folder of them ([SidebarFolder]).
 * Keys are plain strings (`bot:<id>`); these read and make them.
 */
object SidebarItem {
    const val ACTIVITY = "nav:activity"
    const val ARTIFACTS = "nav:artifacts"
    const val AUTOMATIONS = "nav:automations"
    const val PIPELINES = "nav:pipelines"
    const val HANDBOOK = "nav:handbook"
    const val MEMORY = "nav:memory"
    const val FILES = "nav:files"
    const val PLUGINS = "nav:plugins"
    const val INBOX = "nav:inbox"
    /** The Spaces catalog: Artifacts opened on Spaces. */
    const val SPACES = "nav:spaces"
    /** A Happy Cloud server's Projects section (flag `projects`), drawn where the server places it. */
    const val PROJECTS = "nav:projects"
    /** The Widgets page: no space pins it by default. */
    const val WIDGETS = com.slopus.happy.widgets.Widget.NAV_ITEM

    private val NAV = setOf(ACTIVITY, ARTIFACTS, AUTOMATIONS, PIPELINES, WIDGETS, HANDBOOK, MEMORY, FILES, PLUGINS, INBOX, SPACES, PROJECTS)
    private val KINDS = setOf("nav", "bot", "task", "channel", "automaton", "space", "widget", "split", "project", "artifact", "vault", "agent", "folder", "link")
    private const val OLD_VAULT = "surface"
    private const val SPLIT = "split:"
    private const val FOLDER = "folder:"

    fun bot(id: String) = "bot:$id"
    fun task(id: String) = "task:$id"
    fun channel(id: String) = "channel:$id"
    fun space(id: String) = "space:$id"
    fun automaton(id: String) = "automaton:$id"
    fun artifact(id: String) = "artifact:$id"
    /** A vault, a tab as any other. */
    fun vault(id: String) = "vault:$id"
    /** A subtask's or helper's conversation; the server makes a root conversation's its own item (`task:`, `bot:`…). */
    fun agent(id: String) = "agent:$id"
    /** A Happy Cloud server's project's tab (prototype), not Happy Agent's projects. */
    fun project(id: String) = "project:$id"
    fun link(id: String) = "link:$id"
    fun widget(id: String) = com.slopus.happy.widgets.Widget.item(id)
    fun split(id: String) = SPLIT + id
    fun folder(id: String) = FOLDER + id

    /** Two items standing as one ([SidebarSplit]). */
    fun isSplit(key: String) = key.startsWith(SPLIT)

    /** A folder of items ([SidebarFolder]). */
    fun isFolder(key: String) = key.startsWith(FOLDER)

    /** A folder's ID, or null for any other item. */
    fun folderId(key: String): String? = if (isFolder(key)) key.removePrefix(FOLDER) else null

    /** It stands as one row of its own and in a list or the recents alone: a split or a folder. Neither goes into a folder. */
    fun isGroup(key: String) = isSplit(key) || isFolder(key)

    /** [key] with a split's or folder's ID read through [idOf]; any other item is the server's own already. */
    internal fun renamed(key: String, idOf: (String) -> String) = when {
        isSplit(key) -> split(idOf(key.removePrefix(SPLIT)))
        isFolder(key) -> folder(idOf(key.removePrefix(FOLDER)))
        else -> key
    }

    /**
     * An item key the server sent or this phone kept, or null for one this app cannot name. A vault was
     * `surface:<id>` once, and still is from an older server: one item under two names, read as `vault:<id>`.
     * One that is no vault of the person's draws nothing, as any item whose thing isn't here.
     */
    fun read(value: String?): String? {
        if (value == null) return null
        val at = value.indexOf(':')
        if (at <= 0 || at == value.length - 1) return null
        val kind = value.substring(0, at)
        if (kind == OLD_VAULT) return vault(value.substring(at + 1))
        if (kind !in KINDS) return null
        if (kind == "nav" && value !in NAV) return null
        return value
    }

    /** The server keeps it in every space's recents on its own: a bot, a task, a channel or direct message. */
    fun implicit(key: String) = key.startsWith("bot:") || key.startsWith("task:") || key.startsWith("channel:")
}

/**
 * A widget is one block of pinned items: [List] draws them as rows, [Icons] as
 * a grid of tiles, [Avatars] as large tiles, at most [SidebarLayout.LIMIT_AVATARS].
 */
enum class SidebarWidgetKind(val wire: String) { List("list"), Icons("icons"), Avatars("avatars") }

@Immutable
data class SidebarWidget(val id: String, val kind: SidebarWidgetKind, val items: List<String>) {
    /** [item] may come in: a list takes all; icons and avatars anything but a split or a folder, and avatars no more once full. */
    fun admits(item: String): Boolean = when (kind) {
        SidebarWidgetKind.List -> true
        SidebarWidgetKind.Icons -> !SidebarItem.isGroup(item)
        SidebarWidgetKind.Avatars -> !SidebarItem.isGroup(item) && (item in items || items.size < SidebarLayout.LIMIT_AVATARS)
    }
}

/**
 * Split tabs: two items of one space standing as one entry, `split:<id>`, made
 * on desktop, which shows them side by side. It stands in a list widget or
 * the recents, never among icons or avatars. The phone draws them as one row
 * of two halves and opens the half tapped. Neither has an entry of its own
 * meanwhile. [ratio] is the leading pane's share of desktop's width.
 */
@Immutable
data class SidebarSplit(val id: String, val leading: String, val trailing: String, val ratio: Double = 0.5) {
    val key: String get() = SidebarItem.split(id)
    val items: List<String> get() = listOf(leading, trailing)
}

/**
 * A tab folder (happy-cluster docs/sidebar-layout.md, "Folders"): items of
 * the sidebar grouped under one name, `folder:<id>`, the server's and not one
 * member's. Its unguessable ID is its link: anyone on the server who has it
 * may add it to their sidebar, rename it and change what is in it, and
 * everyone who has it sees the same [items] in the same order. It stands in
 * a list widget or the recents, never among icons or avatars, and holds no
 * split or folder. While it stands in a space its items stand nowhere else
 * there. [items] are those the reader sees, in the folder's order.
 */
@Immutable
data class SidebarFolder(
    val id: String,
    val name: String,
    val items: List<String>,
    val createdBy: String? = null,
    val revision: Long = 0,
    /** Another member has it in their sidebar too. */
    val shared: Boolean = false,
    /** The picture, icon, art or emoji it was given (`capabilities.sidebarFolderAvatars`), the same for everyone who has it; null for none. */
    val icon: EntityIcon? = null,
) {
    val key: String get() = SidebarItem.folder(id)

    companion object {
        /** Where a folder's picture is read, put and taken away. */
        fun avatarPath(id: String) = "${SidebarOp.PATH}/folders/${AgentClient.escape(id)}/avatar"

        /** A folder of the wire, the items the app can't name left out of it; null for one without an ID or a name. */
        fun of(element: JsonElement?): SidebarFolder? {
            val folder = element.obj ?: return null
            val id = folder["id"].str ?: return null
            return SidebarFolder(
                id,
                folder["name"].str ?: return null,
                folder["items"].arr?.mapNotNull { SidebarItem.read(it.str)?.takeUnless(SidebarItem::isGroup) }.orEmpty(),
                folder["createdBy"].str,
                folder["revision"].long ?: 0,
                (folder["shared"] as? JsonPrimitive)?.booleanOrNull ?: false,
                EntityIcon.of(avatarPath(id), folder["avatar"]),
            )
        }
    }
}

/**
 * One sidebar of several, which the person swipes between: its own widgets of
 * pinned items above its own recents. [hidden] are the items the member took
 * out of this space: they stand nowhere in it, and one the server lists on its
 * own is not drawn either until it is opened, moved or raised again.
 */
@Immutable
data class SidebarSpace(
    val id: String,
    val name: String,
    val widgets: List<SidebarWidget>,
    val recents: List<String>,
    val hidden: List<String> = emptyList(),
    /** The splits standing in this space's widgets and recents. */
    val splits: List<SidebarSplit> = emptyList(),
) {
    /** The widget that pins [item], if one does. */
    fun widgetOf(item: String): SidebarWidget? = widgets.firstOrNull { item in it.items }

    /** [item] can be pinned as a large avatar here: no split or folder, and the space has no avatars widget or its first has room. */
    fun pinsAsAvatar(item: String): Boolean =
        !SidebarItem.isGroup(item) && widgets.firstOrNull { it.kind == SidebarWidgetKind.Avatars }?.admits(item) != false

    /** The split [item] is one half of, if any. */
    fun splitOf(item: String): SidebarSplit? = splits.firstOrNull { item in it.items }

    /** [item] stands somewhere here: pinned, in the recents, or as half of a split. */
    fun places(item: String) = item in recents || widgetOf(item) != null || splitOf(item) != null

    /** [key] has an entry of its own here, pinned or in the recents. */
    fun stands(key: String) = key in recents || widgetOf(key) != null
}

/** A link the person has in their layout (`links`): `link:<id>` stands as any item, but in no split. */
@Immutable
data class SidebarLink(val id: String, val title: String, val link: PlaceLink) {
    companion object {
        fun of(value: JsonElement?): SidebarLink? {
            val o = value.obj ?: return null
            return SidebarLink(o["id"].str ?: return null, o["title"].str ?: return null, PlaceLink.of(o["link"]))
        }
    }
}

/**
 * The member's whole layout as the server keeps it, every order the server's,
 * and the [revision] it was read at. The client never makes an order key: it
 * says where something goes, first or after another one, and draws the
 * server's answer; until the answer comes, [apply] lays the change over what
 * the server last said, so it shows at once.
 */
@Immutable
data class SidebarLayout(
    val spaces: List<SidebarSpace>,
    val revision: Long,
    /** Every folder that stands in one of the spaces, by ID. */
    val folders: List<SidebarFolder> = emptyList(),
    /** Every link the person has in one of the spaces. */
    val links: List<SidebarLink> = emptyList(),
) {
    /** The folders standing in [space], in no order. */
    fun foldersIn(space: SidebarSpace): List<SidebarFolder> = folders.filter { space.stands(it.key) }

    /** The folder standing in [space] that [item] is in, if one is. */
    fun folderOf(space: SidebarSpace, item: String): SidebarFolder? =
        if (SidebarItem.isGroup(item)) null else folders.firstOrNull { item in it.items && space.stands(it.key) }

    /** With [spaceId]'s space edited; null from [edit], or a space it doesn't hold, leaves this as it is. */
    private fun change(spaceId: String, edit: (SidebarSpace) -> SidebarSpace?): SidebarLayout {
        val space = spaces.firstOrNull { it.id == spaceId } ?: return this
        val next = edit(space)?.takeIf { it != space } ?: return this
        return copy(spaces = spaces.map { if (it === space) next else it })
    }

    /** [change], but [unchanged] where [edit] refuses. */
    private fun changeOr(unchanged: SidebarLayout, spaceId: String, edit: (SidebarSpace) -> SidebarSpace?): SidebarLayout =
        change(spaceId, edit).takeIf { it !== this } ?: unchanged

    /** With [item] out of every folder standing in [space]: it leaves the folder for everyone. */
    private fun outOfFolders(space: SidebarSpace, item: String): SidebarLayout {
        if (SidebarItem.isGroup(item) || folders.none { item in it.items && space.stands(it.key) }) return this
        return copy(folders = folders.map { if (item in it.items && space.stands(it.key)) it.copy(items = it.items - item) else it })
    }

    /** The layout with [op] laid over it, as the server will make it; one it would refuse leaves this as it is. */
    fun apply(op: SidebarOp): SidebarLayout {
        val inSpace = spaces.firstOrNull { it.id == op.spaceId }
        return when (op) {
            is SidebarOp.CreateSpace -> if (spaces.size >= LIMIT_SPACES) this else copy(
                spaces = spaces + SidebarSpace(
                    op.spaceId, op.name,
                    listOf(SidebarWidget(startingWidget(op.spaceId), SidebarWidgetKind.List, DEFAULT_PINS)),
                    // Its implicit items come with the server's answer.
                    recents = emptyList(),
                ),
            )
            is SidebarOp.RenameSpace -> change(op.spaceId) { if (it.name == op.name) null else it.copy(name = op.name) }
            is SidebarOp.MoveSpace -> {
                val space = spaces.firstOrNull { it.id == op.spaceId } ?: return this
                placeAfter(spaces, space, op.afterSpaceId?.let { after -> spaces.firstOrNull { it.id == after } ?: return this }) { a, b -> a.id == b.id }
                    ?.let { copy(spaces = it) } ?: this
            }
            is SidebarOp.RemoveSpace -> if (spaces.size <= 1 || spaces.none { it.id == op.spaceId }) this else copy(spaces = spaces.filter { it.id != op.spaceId })
            is SidebarOp.CreateWidget -> change(op.spaceId) { space ->
                if (space.widgets.size >= LIMIT_WIDGETS) return@change null
                val after = op.afterWidgetId?.let { id -> space.widgets.firstOrNull { it.id == id } ?: return@change null }
                placeAfter(space.widgets, SidebarWidget(op.widgetId, op.kind, emptyList()), after) { a, b -> a.id == b.id }?.let { space.copy(widgets = it) }
            }
            is SidebarOp.MoveWidget -> change(op.spaceId) { space ->
                val widget = space.widgets.firstOrNull { it.id == op.widgetId } ?: return@change null
                val after = op.afterWidgetId?.let { id -> space.widgets.firstOrNull { it.id == id } ?: return@change null }
                placeAfter(space.widgets, widget, after) { a, b -> a.id == b.id }?.let { space.copy(widgets = it) }
            }
            is SidebarOp.RemoveWidget -> change(op.spaceId) { space ->
                val widget = space.widgets.firstOrNull { it.id == op.widgetId } ?: return@change null
                // Its items go to the top of the recents, in its order.
                space.copy(widgets = space.widgets - widget, recents = widget.items + space.recents.filter { it !in widget.items })
            }
            // One in a folder standing here comes out of it, for everyone.
            is SidebarOp.MoveItem -> (inSpace?.let { outOfFolders(it, op.item) } ?: this).changeOr(this, op.spaceId) change@{ before ->
                if (SidebarItem.isSplit(op.item) && before.splits.none { it.key == op.item }) return@change null
                if (SidebarItem.isFolder(op.item) && folders.none { it.key == op.item }) return@change null
                // Half of a split comes out of it.
                val space = before.released(op.item)
                val target = op.widgetId?.let { id -> space.widgets.firstOrNull { it.id == id } ?: return@change null }
                val list = target?.items ?: space.recents
                val there = op.item in list
                if (!op.placed && there && op.item !in space.hidden) return@change null
                if (target != null && !there && target.items.size >= LIMIT_PINNED) return@change null
                // The server's `not_a_list` and `too_many_avatars`.
                if (target != null && !target.admits(op.item)) return@change null
                val placed = if (!op.placed) {
                    if (target != null) list + op.item else listOf(op.item) + list
                } else {
                    placeAfter(list, op.item, op.afterItem) { a, b -> a == b } ?: return@change null
                }
                val out = space.without(op.item).let { it.copy(hidden = it.hidden - op.item) }
                if (target != null) out.copy(widgets = out.widgets.map { if (it.id == target.id) it.copy(items = placed) else it })
                else out.copy(recents = placed)
            }
            // Taken out and kept out: an item the server lists on its own would otherwise be drawn again at once.
            // One in a folder standing here comes out of it too.
            is SidebarOp.RemoveItem -> (inSpace?.let { outOfFolders(it, op.item) } ?: this).changeOr(this, op.spaceId) change@{ space ->
                val split = space.splits.firstOrNull { it.key == op.item }
                when {
                    // A split goes with both its items.
                    split != null -> space.without(split.key).copy(hidden = space.hidden + split.items, splits = space.splits - split)
                    SidebarItem.isSplit(op.item) || op.item in space.hidden -> null
                    else -> space.released(op.item).without(op.item).copy(hidden = space.hidden + op.item)
                }
            }
            // A folder opened from its link joins the space this way, on top of its recents.
            is SidebarOp.OpenItem -> change(op.spaceId) {
                if (it.places(op.item) || SidebarItem.isSplit(op.item) || folderOf(it, op.item) != null) null
                else it.copy(recents = listOf(op.item) + it.recents, hidden = it.hidden - op.item)
            }
            // Every space, as the server will; what this app can't draw waits for its answer.
            is SidebarOp.VisitItem -> if (SidebarItem.read(op.item) == null) this
            else spaces.fold(this) { layout, space -> layout.apply(SidebarOp.OpenItem(space.id, op.item)) }
            is SidebarOp.CreateSplit -> change(op.spaceId) { before ->
                if (op.item == op.onto || SidebarItem.isGroup(op.item) || SidebarItem.isGroup(op.onto)) return@change null
                val space = before.released(op.item).without(op.item)
                val widget = space.widgetOf(op.onto)
                if (widget == null && op.onto !in space.recents || (widget != null && widget.kind != SidebarWidgetKind.List)) return@change null
                val split = SidebarSplit(op.splitId, op.onto, op.item)
                space.replaced(op.onto, listOf(split.key)).copy(splits = space.splits + split, hidden = space.hidden - op.item)
            }
            // The leading item takes the split's place, the trailing one right after it.
            is SidebarOp.SeparateSplit -> change(op.spaceId) { space ->
                space.splits.firstOrNull { it.id == op.splitId }?.let { space.replaced(it.key, it.items).copy(splits = space.splits - it) }
            }
            is SidebarOp.CreateFolder -> {
                val space = inSpace ?: return this
                val items = op.items
                if (folders.any { it.id == op.folderId } || items.any(SidebarItem::isGroup) || items.distinct().size != items.size || items.size > LIMIT_PINNED) return this
                // It stands where its first item stood, in a list or the recents: right after the other half where
                // that item was half of a split. Else (among icons, hidden, in another folder here) on top of the recents.
                val first = items.firstOrNull()?.takeIf { it !in space.hidden && folderOf(space, it) == null }
                val split = first?.let(space::splitOf)
                val anchor = split?.key ?: first
                val widget = anchor?.let(space::widgetOf)
                val stands = anchor != null && (widget?.kind == SidebarWidgetKind.List || (widget == null && anchor in space.recents))
                var next = when {
                    !stands -> space.copy(recents = listOf(op.key) + space.recents)
                    split != null -> space.replaced(split.key, listOf(split.key, op.key))
                    else -> space.replaced(anchor!!, listOf(op.key, anchor))
                }
                for (item in items) next = next.released(item).without(item).let { it.copy(hidden = it.hidden - item) }
                val out = items.fold(this) { layout, item -> layout.outOfFolders(space, item) }
                out.copy(
                    spaces = spaces.map { if (it === space) next else it },
                    folders = out.folders + SidebarFolder(op.folderId, op.name, items),
                )
            }
            is SidebarOp.RenameFolder -> {
                val folder = folders.firstOrNull { it.id == op.folderId }?.takeIf { it.name != op.name } ?: return this
                copy(folders = folders.map { if (it === folder) it.copy(name = op.name) else it })
            }
            is SidebarOp.MoveFolderItem -> {
                val space = inSpace ?: return this
                val folder = folders.firstOrNull { it.id == op.folderId } ?: return this
                if (SidebarItem.isGroup(op.item) || op.afterItem == op.item) return this
                val inside = op.item in folder.items
                if (!inside && folder.items.size >= LIMIT_PINNED) return this
                val items = when {
                    !op.placed -> if (inside) return this else folder.items + op.item
                    else -> placeAfter(folder.items, op.item, op.afterItem) { a, b -> a == b } ?: return this
                }
                // Its own place in the space goes, and any other folder it was in there lets it go.
                val out = outOfFolders(space, op.item).let { layout -> layout.copy(folders = layout.folders.map { if (it.id == folder.id) it.copy(items = items) else it }) }
                val next = space.released(op.item).without(op.item).let { it.copy(hidden = it.hidden - op.item) }
                out.copy(spaces = spaces.map { if (it === space) next else it })
            }
            // Out of the folder for everyone; here it stands right after the folder.
            is SidebarOp.RemoveFolderItem -> {
                val folder = folders.firstOrNull { it.id == op.folderId }?.takeIf { op.item in it.items } ?: return this
                val out = copy(folders = folders.map { if (it === folder) it.copy(items = it.items - op.item) else it })
                out.change(op.spaceId) { space ->
                    if (!space.stands(folder.key)) null
                    else space.without(op.item).replaced(folder.key, listOf(folder.key, op.item)).let { it.copy(hidden = it.hidden - op.item) }
                }
            }
            // Ungrouped for everyone: wherever it stood, its items take its place, in order.
            is SidebarOp.DeleteFolder -> {
                val folder = folders.firstOrNull { it.id == op.folderId } ?: return this
                copy(
                    spaces = spaces.map { space ->
                        if (!space.stands(folder.key) && folder.key !in space.hidden) space
                        else space.replaced(folder.key, folder.items.filter { !space.places(it) }).copy(hidden = space.hidden - folder.key)
                    },
                    folders = folders - folder,
                )
            }
        }
    }

    companion object {
        const val LIMIT_SPACES = 24
        const val LIMIT_WIDGETS = 16
        const val LIMIT_PINNED = 96
        const val LIMIT_AVATARS = 3

        /** What every new space starts with pinned, in one list. */
        val DEFAULT_PINS = listOf(SidebarItem.ACTIVITY, SidebarItem.ARTIFACTS, SidebarItem.AUTOMATIONS)

        /** The ID of the widget the space made here as [spaceId] starts with, until the server names both. */
        internal fun startingWidget(spaceId: String) = "$spaceId:pinned"

        /** What is drawn before the server has answered: the Home every member starts with. */
        val Starting = SidebarLayout(
            listOf(SidebarSpace("home", "Home", listOf(SidebarWidget("home-pinned", SidebarWidgetKind.List, DEFAULT_PINS)), emptyList())),
            revision = -1,
        )

        /**
         * The `Sidebar` a read or a change's answer carries, as far as it can be
         * read: spaces and widgets by their order keys, entries into their
         * widget or the recents by theirs. An entry of a widget the read
         * doesn't hold, or of an item this app can't name, has nowhere to stand.
         */
        fun parse(value: JsonElement?): SidebarLayout? {
            val o = value.obj ?: return null
            val spaces = o["spaces"].arr ?: return null
            val entries = o["entries"].arr ?: return null
            val revision = o["revision"].long ?: return null
            class Shell(val id: String, val name: String, val orderKey: String, val widgets: List<Triple<String, SidebarWidgetKind, String>>)
            val shells = ArrayList<Shell>()
            val widgetSpaces = HashMap<String, String>()
            for (candidate in spaces) {
                val space = candidate.obj ?: continue
                val id = space["id"].str ?: continue
                val name = space["name"].str ?: continue
                val orderKey = space["orderKey"].str ?: continue
                val widgets = space["widgets"].arr.orEmpty().mapNotNull { element ->
                    val widget = element.obj ?: return@mapNotNull null
                    val widgetId = widget["id"].str ?: return@mapNotNull null
                    val kind = SidebarWidgetKind.entries.firstOrNull { it.wire == widget["kind"].str } ?: return@mapNotNull null
                    val key = widget["orderKey"].str ?: return@mapNotNull null
                    widgetSpaces[widgetId] = id
                    Triple(widgetId, kind, key)
                }.sortedBy { it.third }
                shells += Shell(id, name, orderKey, widgets)
            }
            shells.sortBy { it.orderKey }
            // An item this app can't name stays in its split, whose other half is then drawn alone.
            val splits = HashMap<String, MutableList<SidebarSplit>>()
            for (candidate in o["splits"].arr.orEmpty()) {
                val split = candidate.obj ?: continue
                val items = split["items"].arr?.mapNotNull { it.str?.let { key -> SidebarItem.read(key) ?: key } }?.takeIf { it.size == 2 } ?: continue
                splits.getOrPut(split["spaceId"].str ?: continue) { ArrayList() } +=
                    SidebarSplit(split["id"].str ?: continue, items[0], items[1], (split["ratio"] as? JsonPrimitive)?.doubleOrNull ?: 0.5)
            }
            val folders = o["folders"].arr.orEmpty().mapNotNull(SidebarFolder::of)
            val folderKeys = folders.mapTo(HashSet()) { it.key }
            val placed = HashMap<Pair<String, String?>, MutableList<Pair<String, String>>>()
            for (candidate in entries) {
                val entry = candidate.obj ?: continue
                val item = SidebarItem.read(entry["item"].str) ?: continue
                val spaceId = entry["spaceId"].str ?: continue
                if (SidebarItem.isSplit(item) && splits[spaceId]?.any { it.key == item } != true) continue
                if (SidebarItem.isFolder(item) && item !in folderKeys) continue
                val orderKey = entry["orderKey"].str ?: continue
                val widgetId = when (val raw = entry["widgetId"]) {
                    null, is JsonNull -> null
                    else -> raw.str ?: continue
                }
                if (widgetId != null && widgetSpaces[widgetId] != spaceId) continue
                placed.getOrPut(spaceId to widgetId) { ArrayList() } += item to orderKey
            }
            val hidden = HashMap<String, MutableList<String>>()
            for (candidate in o["hidden"].arr.orEmpty()) {
                val entry = candidate.obj ?: continue
                val item = SidebarItem.read(entry["item"].str) ?: continue
                hidden.getOrPut(entry["spaceId"].str ?: continue) { ArrayList() } += item
            }
            fun itemsOf(spaceId: String, widgetId: String?) = placed[spaceId to widgetId].orEmpty().sortedBy { it.second }.map { it.first }.distinct()
            return SidebarLayout(
                spaces = shells.map { shell ->
                    SidebarSpace(
                        shell.id, shell.name,
                        shell.widgets.map { (id, kind, _) -> SidebarWidget(id, kind, itemsOf(shell.id, id)) },
                        itemsOf(shell.id, null),
                        hidden[shell.id].orEmpty(),
                        splits[shell.id].orEmpty(),
                    )
                },
                revision = revision,
                folders = folders,
                links = o["links"].arr.orEmpty().mapNotNull(SidebarLink::of),
            )
        }

        private fun <T> placeAfter(list: List<T>, value: T, after: T?, same: (T, T) -> Boolean): List<T>? {
            val rest = list.filterNot { same(it, value) }
            if (after == null) return listOf(value) + rest
            val at = rest.indexOfFirst { same(it, after) }
            if (at < 0) return null
            return rest.subList(0, at + 1) + value + rest.subList(at + 1, rest.size)
        }

        private fun SidebarSpace.without(item: String) = copy(
            widgets = widgets.map { if (item in it.items) it.copy(items = it.items - item) else it },
            recents = recents - item,
        )

        /** With [key]'s place taken by [items], in order. */
        private fun SidebarSpace.replaced(key: String, items: List<String>): SidebarSpace {
            fun List<String>.with() = if (key in this) flatMap { if (it == key) items else listOf(it) } else this
            return copy(widgets = widgets.map { it.copy(items = it.items.with()) }, recents = recents.with())
        }

        /** With the split [item] is half of dissolved, its other half in the split's place; [item] then stands nowhere. */
        private fun SidebarSpace.released(item: String): SidebarSpace {
            val split = splitOf(item) ?: return this
            return replaced(split.key, split.items - item).copy(splits = splits - split)
        }
    }
}

/** One request a change is sent as. */
data class SidebarRequest(val method: String, val path: String, val body: JsonObject)

/**
 * One change the person asked for, as it is sent. Where things go is first
 * (`null`), after another one, or ([SidebarOp.MoveItem.placed] false) the
 * server's own place for it. Spaces and widgets made here carry the ID they
 * are shown under until the server names them ([LOCAL]).
 */
@Immutable
sealed interface SidebarOp {
    val spaceId: String

    data class CreateSpace(override val spaceId: String, val name: String) : SidebarOp
    data class RenameSpace(override val spaceId: String, val name: String) : SidebarOp
    data class MoveSpace(override val spaceId: String, val afterSpaceId: String?) : SidebarOp
    data class RemoveSpace(override val spaceId: String) : SidebarOp
    /** A new widget after [afterWidgetId], or first for null. */
    data class CreateWidget(override val spaceId: String, val widgetId: String, val kind: SidebarWidgetKind, val afterWidgetId: String?) : SidebarOp
    data class MoveWidget(override val spaceId: String, val widgetId: String, val afterWidgetId: String?) : SidebarOp
    data class RemoveWidget(override val spaceId: String, val widgetId: String) : SidebarOp

    /**
     * Into [widgetId], or the recents for null. [placed]: after [afterItem], or
     * first for null; not placed, an item already there stays put and one from
     * elsewhere goes last in a widget and first in the recents.
     */
    data class MoveItem(
        override val spaceId: String,
        val item: String,
        val widgetId: String?,
        val afterItem: String? = null,
        val placed: Boolean = false,
    ) : SidebarOp

    data class RemoveItem(override val spaceId: String, val item: String) : SidebarOp
    data class OpenItem(override val spaceId: String, val item: String) : SidebarOp

    /**
     * Steve's unified visit: [item] was opened, from anywhere. Sent without a
     * space, so it joins the top of the recents of every space of the
     * person's where it stands nowhere or was taken out; any key goes, the
     * server ignores what can't be an item.
     */
    data class VisitItem(val item: String) : SidebarOp {
        override val spaceId: String get() = ""
    }

    /** [item] joins [onto] as its trailing half. The phone makes none but to undo one's removal. */
    data class CreateSplit(override val spaceId: String, val splitId: String, val item: String, val onto: String) : SidebarOp
    /** A split's two items stand on their own again. */
    data class SeparateSplit(override val spaceId: String, val splitId: String) : SidebarOp

    /** A new folder holding [items], in order, standing where the first stood ([folderId] [LOCAL] until named). */
    data class CreateFolder(override val spaceId: String, val folderId: String, val name: String, val items: List<String> = emptyList()) : SidebarOp {
        val key: String get() = SidebarItem.folder(folderId)
    }
    /** Renames a folder for everyone who has it. */
    data class RenameFolder(override val spaceId: String, val folderId: String, val name: String) : SidebarOp

    /**
     * [item] into the folder, or moved within it, out of its own place in
     * [spaceId]: [placed], after [afterItem] or first for null; not placed, one
     * already in stays put and a new one goes last.
     */
    data class MoveFolderItem(override val spaceId: String, val folderId: String, val item: String, val afterItem: String? = null, val placed: Boolean = false) : SidebarOp
    /** [item] out of the folder for everyone; in [spaceId] it stands right after the folder. */
    data class RemoveFolderItem(override val spaceId: String, val folderId: String, val item: String) : SidebarOp
    /** Ungroups the folder for everyone: its items take its place wherever it stood. */
    data class DeleteFolder(override val spaceId: String, val folderId: String) : SidebarOp

    /** The request this change is sent as, under [mutationId], IDs made here named through [idOf]. */
    fun request(mutationId: String, idOf: (String) -> String): SidebarRequest {
        fun space(id: String) = "$PATH/spaces/${AgentClient.escape(idOf(id))}"
        fun widget(id: String) = "$PATH/widgets/${AgentClient.escape(idOf(id))}"
        fun item(key: String) = SidebarItem.renamed(key, idOf)
        fun folder(id: String) = "$PATH/folders/${AgentClient.escape(idOf(id))}"
        return when (this) {
            is CreateSpace -> SidebarRequest("POST", "$PATH/spaces", buildJsonObject { put("name", name); put("mutationId", mutationId) })
            is RenameSpace -> SidebarRequest("PATCH", space(spaceId), buildJsonObject { put("name", name); put("mutationId", mutationId) })
            is MoveSpace -> SidebarRequest("PATCH", space(spaceId), buildJsonObject { put("afterSpaceId", afterSpaceId?.let(idOf)); put("mutationId", mutationId) })
            is RemoveSpace -> SidebarRequest("DELETE", space(spaceId), buildJsonObject { put("mutationId", mutationId) })
            is CreateWidget -> SidebarRequest("POST", "${space(spaceId)}/widgets", buildJsonObject { put("kind", kind.wire); put("afterWidgetId", afterWidgetId?.let(idOf)); put("mutationId", mutationId) })
            is MoveWidget -> SidebarRequest("PATCH", widget(widgetId), buildJsonObject { put("afterWidgetId", afterWidgetId?.let(idOf)); put("mutationId", mutationId) })
            is RemoveWidget -> SidebarRequest("DELETE", widget(widgetId), buildJsonObject { put("mutationId", mutationId) })
            is MoveItem -> SidebarRequest("POST", "$PATH/entries/move", buildJsonObject {
                put("spaceId", idOf(spaceId))
                put("item", item(item))
                put("widgetId", widgetId?.let(idOf))
                if (placed) put("afterItem", afterItem?.let(::item))
                put("mutationId", mutationId)
            })
            is RemoveItem -> SidebarRequest("POST", "$PATH/entries/remove", buildJsonObject { put("spaceId", idOf(spaceId)); put("item", item(item)); put("mutationId", mutationId) })
            is OpenItem -> SidebarRequest("POST", "$PATH/entries/open", buildJsonObject { put("spaceId", idOf(spaceId)); put("item", item(item)); put("mutationId", mutationId) })
            is VisitItem -> SidebarRequest("POST", "$PATH/entries/open", buildJsonObject { put("item", item); put("mutationId", mutationId) })
            is CreateSplit -> SidebarRequest("POST", "$PATH/splits", buildJsonObject {
                put("spaceId", idOf(spaceId))
                put("item", item)
                put("onto", onto)
                put("side", "trailing")
                put("mutationId", mutationId)
            })
            is SeparateSplit -> SidebarRequest("DELETE", "$PATH/splits/${AgentClient.escape(idOf(splitId))}", buildJsonObject { put("mutationId", mutationId) })
            is CreateFolder -> SidebarRequest("POST", "$PATH/folders", buildJsonObject {
                put("spaceId", idOf(spaceId))
                put("name", name)
                put("items", JsonArray(items.map(::JsonPrimitive)))
                put("mutationId", mutationId)
            })
            is RenameFolder -> SidebarRequest("PATCH", folder(folderId), buildJsonObject { put("name", name); put("mutationId", mutationId) })
            is MoveFolderItem -> SidebarRequest("POST", "${folder(folderId)}/items/move", buildJsonObject {
                put("item", item)
                if (placed) put("afterItem", afterItem)
                put("spaceId", idOf(spaceId))
                put("mutationId", mutationId)
            })
            is RemoveFolderItem -> SidebarRequest("POST", "${folder(folderId)}/items/remove", buildJsonObject {
                put("item", item)
                put("spaceId", idOf(spaceId))
                put("mutationId", mutationId)
            })
            is DeleteFolder -> SidebarRequest("DELETE", folder(folderId), buildJsonObject { put("mutationId", mutationId) })
        }
    }

    /** This change naming what the server called the things made here, for one queued before they were named. */
    fun renamed(idOf: (String) -> String): SidebarOp = when (this) {
        is CreateSpace -> this
        is RenameSpace -> copy(spaceId = idOf(spaceId))
        is MoveSpace -> copy(spaceId = idOf(spaceId), afterSpaceId = afterSpaceId?.let(idOf))
        is RemoveSpace -> copy(spaceId = idOf(spaceId))
        is CreateWidget -> copy(spaceId = idOf(spaceId), afterWidgetId = afterWidgetId?.let(idOf))
        is MoveWidget -> copy(spaceId = idOf(spaceId), widgetId = idOf(widgetId), afterWidgetId = afterWidgetId?.let(idOf))
        is RemoveWidget -> copy(spaceId = idOf(spaceId), widgetId = idOf(widgetId))
        is MoveItem -> copy(spaceId = idOf(spaceId), item = SidebarItem.renamed(item, idOf), widgetId = widgetId?.let(idOf), afterItem = afterItem?.let { SidebarItem.renamed(it, idOf) })
        is RemoveItem -> copy(spaceId = idOf(spaceId), item = SidebarItem.renamed(item, idOf))
        is OpenItem -> copy(spaceId = idOf(spaceId), item = SidebarItem.renamed(item, idOf))
        is VisitItem -> this
        is CreateSplit -> copy(spaceId = idOf(spaceId))
        is SeparateSplit -> copy(spaceId = idOf(spaceId), splitId = idOf(splitId))
        is CreateFolder -> copy(spaceId = idOf(spaceId))
        is RenameFolder -> copy(spaceId = idOf(spaceId), folderId = idOf(folderId))
        is MoveFolderItem -> copy(spaceId = idOf(spaceId), folderId = idOf(folderId))
        is RemoveFolderItem -> copy(spaceId = idOf(spaceId), folderId = idOf(folderId))
        is DeleteFolder -> copy(spaceId = idOf(spaceId), folderId = idOf(folderId))
    }

    /** It still names something made here that the server never named: a creation it refused. */
    val unnamed: Boolean
        get() = when (this) {
            is CreateSpace -> false
            is CreateWidget -> spaceId.startsWith(LOCAL) || afterWidgetId?.startsWith(LOCAL) == true
            is MoveWidget -> spaceId.startsWith(LOCAL) || widgetId.startsWith(LOCAL) || afterWidgetId?.startsWith(LOCAL) == true
            is RemoveWidget -> spaceId.startsWith(LOCAL) || widgetId.startsWith(LOCAL)
            is MoveItem -> spaceId.startsWith(LOCAL) || widgetId?.startsWith(LOCAL) == true || local(item) || afterItem?.let(::local) == true
            is RemoveItem -> spaceId.startsWith(LOCAL) || local(item)
            is OpenItem -> spaceId.startsWith(LOCAL) || local(item)
            is SeparateSplit -> spaceId.startsWith(LOCAL) || splitId.startsWith(LOCAL)
            is RenameFolder -> spaceId.startsWith(LOCAL) || folderId.startsWith(LOCAL)
            is MoveFolderItem -> spaceId.startsWith(LOCAL) || folderId.startsWith(LOCAL)
            is RemoveFolderItem -> spaceId.startsWith(LOCAL) || folderId.startsWith(LOCAL)
            is DeleteFolder -> spaceId.startsWith(LOCAL) || folderId.startsWith(LOCAL)
            else -> spaceId.startsWith(LOCAL)
        }

    companion object {
        const val PATH = "/v0/sidebar"
        /** The prefix of an ID given to a space, widget or split made here, until the server names it. */
        const val LOCAL = "local-"
        private const val LOCAL_SPLIT = "split:$LOCAL"
        private const val LOCAL_FOLDER = "folder:$LOCAL"

        /** A split or folder made here that the server never named. */
        private fun local(item: String) = item.startsWith(LOCAL_SPLIT) || item.startsWith(LOCAL_FOLDER)
    }
}
