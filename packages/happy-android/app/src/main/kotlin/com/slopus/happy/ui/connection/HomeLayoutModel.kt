package com.slopus.happy.ui.connection

import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentFeedSection
import com.slopus.happy.sidebar.SidebarFolder
import com.slopus.happy.sidebar.SidebarItem
import com.slopus.happy.sidebar.SidebarSpace
import com.slopus.happy.sidebar.SidebarSplit
import com.slopus.happy.sidebar.SidebarWidget
import com.slopus.happy.sidebar.SidebarWidgetKind

/**
 * Every entry the new sidebar can draw, by its item key, built from home's own
 * rows so a row looks and behaves the same wherever it stands (desktop's
 * sidebarLayoutEntriesOf): each entry's row with the rows nested under it,
 * which travel with it. [listed] are those the server keeps in the recents on
 * its own (bots, tasks, channels and direct messages), in home's order; one it
 * has not placed yet is drawn on top of the recents until it has. Nothing else
 * is drawn outside what the server places (Steve, "Close this gaps"): home's
 * pages, Inbox and Plugins included, stand only where the layout puts them.
 * [projects] (Happy Agent's) stay their own section
 * under the recents; a Happy Cloud server's Projects section is the entry
 * `nav:projects`, its rows in the person's order, drawn where placed. Its
 * [serverProjects] are also tabs (`project:<id>`), drawn where the server
 * placed them: none is listed on its own.
 */
@Immutable
data class HomeLayoutBlocks(
    val blocks: Map<String, List<AgentFeedRow>>,
    val listed: List<String>,
    val projects: List<AgentFeedRow> = emptyList(),
) {
    /** The entry a row belongs to: its own, or the one it is nested under. */
    val keyOfRow: Map<String, String> = buildMap { for ((key, block) in blocks) for (row in block) put(row.key, key) }

    /**
     * With an entry for each of [splits]: its two items' rows as one, or the
     * one home has a row for in its place. What nests under the two is left
     * out: a row of two halves has nowhere to nest it.
     */
    fun withSplits(splits: List<SidebarSplit>): HomeLayoutBlocks {
        if (splits.isEmpty()) return this
        val joined = LinkedHashMap(blocks)
        for (split in splits) {
            val leading = blocks[split.leading]
            val trailing = blocks[split.trailing]
            joined[split.key] = if (leading != null && trailing != null) listOf(AgentFeedRow.Split(split.id, leading.first(), trailing.first()))
            else leading ?: trailing ?: continue
        }
        return copy(blocks = joined)
    }

    /**
     * With an entry for each of [folders]: its one row ([AgentFeedRow.TabFolder]),
     * [expanded] or not. Its items keep their own entries, drawn under it
     * while it is open ([homeLayoutSections]); its mark is its own picture,
     * else the first of them home has a row for, where that wears one of its own.
     */
    fun withFolders(folders: List<SidebarFolder>, expanded: Set<String>): HomeLayoutBlocks {
        if (folders.isEmpty()) return this
        val joined = LinkedHashMap(blocks)
        for (folder in folders) {
            val shown = folder.items.mapNotNull { blocks[it]?.firstOrNull() }
            // Shared with the person, home has its share's row under the same key: its New and who shared it go on the folder's.
            val shared = blocks[folder.key]?.firstOrNull() as? AgentFeedRow.Shared
            joined[folder.key] = listOf(
                AgentFeedRow.TabFolder(
                    folder.id, folder.name, shown.firstOrNull()?.takeIf { it.ownPicture }, folder.id in expanded, shown.size,
                    new = shared?.new == true, sharedBy = shared?.byName, icon = folder.icon,
                ),
            )
        }
        return copy(blocks = joined)
    }

    companion object {
        fun of(
            feed: AgentFeed,
            widgets: List<com.slopus.happy.widgets.Widget> = emptyList(),
            serverProjects: List<com.slopus.happy.serverprojects.ServerProject> = emptyList(),
            /** The placed entries home has no row of its own for ([sidebarEntryRows]), by item key. */
            entries: Map<String, AgentFeedRow> = emptyMap(),
        ): HomeLayoutBlocks {
            val blocks = LinkedHashMap<String, MutableList<AgentFeedRow>>()
            val listed = ArrayList<String>()
            val projects = ArrayList<AgentFeedRow>()
            var section: AgentFeedSection? = null
            var open: MutableList<AgentFeedRow>? = null
            fun start(key: String, row: AgentFeedRow, lists: Boolean) {
                if (key in blocks) {
                    open = null
                    return
                }
                open = mutableListOf(row).also { blocks[key] = it }
                if (lists) listed += key
            }
            // On every client Activity (`nav:activity`) is the Feed and the inbox its own entry (`nav:inbox`).
            for (row in feed.rows) {
                if (row is AgentFeedRow.Section) {
                    section = row.section
                    open = null
                    if (section == AgentFeedSection.Projects) projects += row
                    continue
                }
                if (section == AgentFeedSection.Projects) {
                    projects += row
                    continue
                }
                // A server's Projects section is one entry (`nav:projects`), drawn where the server places it.
                if (section == AgentFeedSection.ServerProjects) {
                    blocks.getOrPut(SidebarItem.PROJECTS) { mutableListOf() } += row
                    continue
                }
                when (row) {
                    is AgentFeedRow.Inbox -> start(SidebarItem.INBOX, row, false)
                    is AgentFeedRow.Feed -> start(SidebarItem.ACTIVITY, row, false)
                    AgentFeedRow.Artifacts -> start(SidebarItem.ARTIFACTS, row, false)
                    AgentFeedRow.Plugins -> start(SidebarItem.PLUGINS, row, false)
                    AgentFeedRow.Pipelines -> start(SidebarItem.PIPELINES, row, false)
                    AgentFeedRow.Automations -> start(SidebarItem.AUTOMATIONS, row, false)
                    AgentFeedRow.Widgets -> start(SidebarItem.WIDGETS, row, false)
                    AgentFeedRow.Handbook -> start(SidebarItem.HANDBOOK, row, false)
                    AgentFeedRow.Memory -> start(SidebarItem.MEMORY, row, false)
                    AgentFeedRow.Files -> start(SidebarItem.FILES, row, false)
                    is AgentFeedRow.OpenSpace -> start(SidebarItem.space(row.id), row, false)
                    is AgentFeedRow.Channel -> start(SidebarItem.channel(row.channelId), row, true)
                    is AgentFeedRow.DirectMessage -> start(SidebarItem.channel(row.channelId), row, true)
                    // A shared Space or automaton is its own entry (`space:`, `automaton:`), as iOS's.
                    is AgentFeedRow.Shared -> start(row.item.wire, row, true)
                    is AgentFeedRow.Conversation -> when {
                        row.depth > 0 -> open?.add(row)
                        row.botId != null -> start(SidebarItem.bot(row.botId), row, true)
                        row.taskId != null -> start(SidebarItem.task(row.taskId), row, true)
                        else -> open = null
                    }
                    else -> open = null
                }
            }
            // Every live widget can stand in the layout (`widget:<id>`); none is listed on its own.
            for (widget in widgets) blocks.getOrPut(SidebarItem.widget(widget.id)) { mutableListOf(AgentFeedRow.Widget(widget)) }
            if (feed.spaces) blocks.getOrPut(SidebarItem.SPACES) { mutableListOf(AgentFeedRow.SpacesCatalog) }
            for ((key, row) in entries) blocks.getOrPut(key) { mutableListOf(row) }
            for (project in serverProjects) {
                blocks.getOrPut(SidebarItem.project(project.id)) { mutableListOf(AgentFeedRow.ServerProject(project.id, project.name, project.icon, tab = true)) }
            }
            return HomeLayoutBlocks(blocks, listed, projects)
        }
    }
}

/** Every item key [spaces] place: in a widget, the recents, a split or one of their [folders]. */
fun sidebarPlaced(spaces: List<SidebarSpace>, folders: List<SidebarFolder> = emptyList()): Set<String> =
    spaces.flatMapTo(LinkedHashSet()) { space -> space.recents + space.widgets.flatMap { it.items } + space.splits.flatMap { it.items } } + folders.flatMap { it.items }

/**
 * The rows of [placed] entries that are none of home's own: an artifact
 * ([artifacts]), a vault ([vaults]), a link ([sidebarLinkRows]) or a subtask's or helper's
 * conversation ([agentTitle]), as the app draws them elsewhere. One whose
 * data isn't here (not read yet, deleted, not the person's) is left out, and
 * so not drawn, as an entry of any kind is.
 */
fun sidebarEntryRows(
    placed: Collection<String>,
    artifacts: Map<String, com.slopus.happy.artifacts.ArtifactSummary>,
    vaults: com.slopus.happy.agent.VaultList,
    agentTitle: (String) -> String?,
    feed: AgentFeed,
    links: Map<String, AgentFeedRow> = emptyMap(),
): Map<String, AgentFeedRow> = buildMap {
    for (key in placed) {
        val kind = key.substringBefore(':')
        val id = key.substringAfter(':')
        when (kind) {
            "artifact" -> artifacts[id]?.let { put(key, AgentFeedRow.Artifact(it)) }
            "vault" -> vaults[id]?.let { put(key, AgentFeedRow.Vault(it.id, it.name, it.showsLock, it.picture, it.thumbhash)) }
            "link" -> links[key]?.let { put(key, it) }
            "agent" -> agentTitle(id)?.let { title ->
                val row = feed.rows.firstOrNull { it is AgentFeedRow.Conversation && it.agentId == id } as? AgentFeedRow.Conversation
                put(key, AgentFeedRow.AgentEntry(id, title, row?.copy(depth = 0)))
            }
        }
    }
}

/**
 * [links]' rows by their item keys: a computer's says which it opens on, one
 * the person can't see opens nothing. [computers]: the names of those they
 * can, by ID; null until read.
 */
fun sidebarLinkRows(links: List<com.slopus.happy.sidebar.SidebarLink>, computers: Map<String, String>?): Map<String, AgentFeedRow> = links.associate { link ->
    val computer = link.link as? com.slopus.happy.links.PlaceLink.Computer
    val name = computer?.let { computers?.get(it.computerId) }
    val gone = computer != null && computers != null && name == null
    SidebarItem.link(link.id) to AgentFeedRow.Link(link.id, link.title, if (gone) com.slopus.happy.links.PlaceLink.Unknown else link.link, name)
}

/** It wears a picture, an icon or an emoji of its own: a bot's avatar, a task's, channel's or Space's own icon. */
internal val AgentFeedRow.ownPicture: Boolean
    get() = when (this) {
        is AgentFeedRow.Conversation -> icon != null || (picture != null && (botId != null || ownIcon))
        is AgentFeedRow.Channel -> icon != null
        is AgentFeedRow.OpenSpace -> icon != null
        is AgentFeedRow.Vault -> picture != null && !locked
        else -> false
    }

/**
 * One card of a space: a widget's pinned items, or the recents ([widget] null).
 * [keys] in the order drawn: an [open] folder's items right under it, each
 * [nested] in it (by the folder's key). [id] is what its rows are keyed by: the
 * ID a widget made here was first drawn under, so that they stay the same rows
 * once the server names it.
 */
@Immutable
data class HomeLayoutSection(
    val widget: SidebarWidget?,
    val keys: List<String>,
    val nested: Map<String, String> = emptyMap(),
    val open: Set<String> = emptySet(),
    val id: String = widget?.id ?: RECENTS,
) {
    /** Drawn as large avatars. */
    val large: Boolean get() = widget?.kind == SidebarWidgetKind.Avatars
    /** Drawn as a grid of tiles: icons, or large avatars. */
    val tiles: Boolean get() = widget?.kind.let { it == SidebarWidgetKind.Icons || it == SidebarWidgetKind.Avatars }
    /** An empty avatars widget is drawn nowhere, as on desktop. */
    val drawn: Boolean get() = keys.isNotEmpty() || !large

    companion object {
        const val RECENTS = "recents"
    }
}

/**
 * The cards one space draws (desktop's sidebarLayoutView): one per widget, in
 * order, then the recents. Only entries home has a row for are drawn. In the
 * recents, what the server lists on its own but has not placed yet (a task
 * made a moment ago) comes first, as the server will put it; anything the
 * person took out of the space stays out. A folder of [folders] standing here
 * that is [expanded] has its items drawn right under it; open or not, they
 * stand nowhere else in the space. [madeAs]: the ID a widget made here was
 * first drawn under, by its own ([com.slopus.happy.sidebar.SidebarLayoutStore.State.madeAs]).
 */
fun homeLayoutSections(
    space: SidebarSpace,
    blocks: HomeLayoutBlocks,
    folders: List<SidebarFolder> = emptyList(),
    expanded: Set<String> = emptySet(),
    madeAs: Map<String, String> = emptyMap(),
): List<HomeLayoutSection> {
    val pinned = space.widgets.flatMapTo(HashSet()) { it.items }
    // Both halves of a split stand in it, and a folder's items in it.
    space.splits.flatMapTo(pinned) { it.items }
    val standing = folders.filter { space.stands(it.key) }.associateBy { it.key }
    standing.values.flatMapTo(pinned) { it.items }
    val placed = space.recents.filter { it in blocks.blocks }
    val known = placed.toHashSet()
    val hidden = space.hidden.toHashSet()
    val fresh = blocks.listed.filter { it !in pinned && it !in known && it !in hidden }
    val seen = HashSet<String>()
    fun section(widget: SidebarWidget?, keys: List<String>): HomeLayoutSection {
        // Icons and avatars hold no folder; one the server still sent there is never opened.
        val id = widget?.let { madeAs[it.id] ?: it.id } ?: HomeLayoutSection.RECENTS
        if (standing.isEmpty() || (widget != null && widget.kind != SidebarWidgetKind.List)) return HomeLayoutSection(widget, keys, id = id)
        val out = ArrayList<String>()
        val nested = HashMap<String, String>()
        val open = HashSet<String>()
        for (key in keys) {
            if (!seen.add(key)) continue
            out += key
            val folder = standing[key]?.takeIf { it.id in expanded } ?: continue
            open += key
            for (item in folder.items) if (item in blocks.blocks && seen.add(item)) {
                out += item
                nested[item] = key
            }
        }
        return HomeLayoutSection(widget, out, nested, open, id)
    }
    return space.widgets.map { widget -> section(widget, widget.items.filter { it in blocks.blocks }) } +
        section(null, fresh + placed)
}

/** What letting go of something carried asks of the store ([com.slopus.happy.sidebar.SidebarLayoutStore]). */
sealed interface HomeLayoutChange {
    /** [item] into the widget, the folder (by its key) or the recents for null [place]: after [after], or first for null; last for a folder where not [placed]. */
    data class Item(val item: String, val place: String?, val after: String?, val placed: Boolean = true) : HomeLayoutChange
    /** [item] into a widget of its own after another, first for null, shown as [widgetId] until the server names it. */
    data class Apart(val item: String, val kind: SidebarWidgetKind, val after: String?, val widgetId: String) : HomeLayoutChange
    /** A whole widget after another, first for null. */
    data class Widget(val widgetId: String, val after: String?) : HomeLayoutChange
}

/** The items of [place] drawn in order: a widget's, a folder's (by its key) or the recents' for null, none a folder's own items. */
private fun List<HomeLayoutSection>.itemsOf(place: String?): List<String> =
    if (place != null && SidebarItem.isFolder(place)) firstOrNull { place in it.keys }?.let { section -> section.keys.filter { section.nested[it] == place } }.orEmpty()
    else firstOrNull { it.widget?.id == place }?.let { section -> section.keys.filter { it !in section.nested } }.orEmpty()

/** Where [key] stands: its widget, its folder's key, or null for the recents, said with whether it is drawn at all. */
private fun List<HomeLayoutSection>.placeOf(key: String): Pair<Boolean, String?> {
    val section = firstOrNull { key in it.keys } ?: return false to null
    return true to (section.nested[key] ?: section.widget?.id)
}

/**
 * The place [key] is drawn in and the item it stands after there, said against
 * what [space] holds (desktop's sidebarLayoutAfterOf): the nearest above it the
 * server has placed, or first (null). Naming one it has not placed yet would be
 * refused.
 */
private fun List<HomeLayoutSection>.standing(space: SidebarSpace, key: String): Pair<String?, String?>? {
    val (drawn, place) = placeOf(key)
    if (!drawn) return null
    val items = itemsOf(place)
    val above = items.subList(0, items.indexOf(key))
    val held = if (place != null && SidebarItem.isFolder(place)) above else place?.let { id -> space.widgets.firstOrNull { it.id == id }?.items } ?: space.recents
    return place to above.lastOrNull { it in held }
}

/** Without [keys], and without the card they leave empty: a widget the last item is taken out of goes with it. */
private fun List<HomeLayoutSection>.without(keys: Set<String>): List<HomeLayoutSection> = mapNotNull { section ->
    if (section.keys.none { it in keys }) return@mapNotNull section
    val widget = section.widget?.let { it.copy(items = it.items - keys) }
    section.copy(widget = widget, keys = section.keys - keys, nested = section.nested - keys, open = section.open - keys).takeUnless { widget?.items?.isEmpty() == true }
}

/**
 * [this] with [key] taken out of wherever it is drawn and set down at [index]
 * among the items of [place] (a widget, an open folder by its key, the recents
 * for null), counted without it; an open folder takes its items along. As they
 * were where [key] or the place isn't drawn, or the place doesn't take it.
 */
fun List<HomeLayoutSection>.moved(key: String, place: String?, index: Int): List<HomeLayoutSection> {
    val from = firstOrNull { key in it.keys } ?: return this
    val folder = place?.takeIf(SidebarItem::isFolder)
    if (folder != null && SidebarItem.isGroup(key)) return this
    val target = (if (folder != null) firstOrNull { folder in it.open } else firstOrNull { it.widget?.id == place }) ?: return this
    if (folder == null && target.widget?.admits(key) == false) return this
    val block = listOf(key) + from.keys.filter { from.nested[it] == key }
    // Its own place stays, even with nothing else in it.
    val without = if (target === from) map { if (it === from) it.copy(keys = it.keys - block.toSet(), nested = it.nested - key) else it } else without(block.toSet())
    val peers = without.itemsOf(place)
    return without.map { section ->
        if (section.id != target.id) return@map section
        val at = peers.getOrNull(index.coerceAtLeast(0))?.let(section.keys::indexOf)
            ?: folder?.let { section.keys.indexOf(peers.lastOrNull() ?: it) + 1 }
            ?: section.keys.size
        section.copy(
            widget = section.widget?.let { if (key in it.items || folder != null) it else it.copy(items = it.items + key) },
            keys = section.keys.toMutableList().apply { addAll(at, block) },
            nested = section.nested + from.nested.filterKeys { it != key && it in block } + if (folder != null) mapOf(key to folder) else emptyMap(),
            open = if (key in from.open) section.open + key else section.open,
        )
    }
}

/**
 * The cards once [key] is let go at [landing], as the store will draw them, and
 * the change that makes it so; as they were, and none, for where it already
 * stands or a place that refuses it. [widgetId]: what a widget it makes is
 * shown under.
 */
fun homeLayoutLanded(space: SidebarSpace, sections: List<HomeLayoutSection>, key: String, landing: HomeLanding.Landing, widgetId: String): Pair<List<HomeLayoutSection>, HomeLayoutChange?> {
    val stays = sections to null
    return when (landing) {
        HomeLanding.Landing.Home -> stays
        is HomeLanding.Landing.Place -> {
            val next = sections.moved(key, landing.place, landing.index)
            val now = next.standing(space, key)
            if (now == null || now == sections.standing(space, key)) stays else next to HomeLayoutChange.Item(key, now.first, now.second)
        }
        is HomeLanding.Landing.Into -> {
            if (SidebarItem.isGroup(key) || sections.none { key in it.keys }) return stays
            val open = sections.any { landing.folder in it.open }
            // Into a closed one it goes out of sight.
            (if (open) sections.moved(key, landing.folder, Int.MAX_VALUE) else sections.without(setOf(key))) to HomeLayoutChange.Item(key, landing.folder, null, placed = false)
        }
        is HomeLanding.Landing.Apart -> {
            val kind = when (landing.shape) {
                HomeLanding.Shape.Icon -> SidebarWidgetKind.Icons
                HomeLanding.Shape.Avatar -> SidebarWidgetKind.Avatars
                else -> SidebarWidgetKind.List
            }
            val from = sections.firstOrNull { key in it.keys }
            if (from == null || !SidebarWidget(widgetId, kind, emptyList()).admits(key)) return stays
            val block = listOf(key) + from.keys.filter { from.nested[it] == key }
            val made = HomeLayoutSection(
                SidebarWidget(widgetId, kind, listOf(key)), block,
                from.nested.filterKeys { it != key && it in block }, if (key in from.open) setOf(key) else emptySet(),
            )
            // An empty avatars widget is the one that then shows (SidebarLayoutStore.pinApart).
            val others = sections.filterNot { made.large && !it.drawn }
            val at = landing.after?.let { after -> others.indexOfFirst { it.widget?.id == after } + 1 } ?: 0
            // Before the card it leaves goes, which it may stand after.
            val next = others.subList(0, at).without(block.toSet()) + made + others.subList(at, others.size).without(block.toSet())
            next to HomeLayoutChange.Apart(key, kind, landing.after, widgetId)
        }
    }
}

/** The cards once the widget [widgetId] is let go after another one, first for null, and the change; none where it already stands there. */
fun homeLayoutLanded(sections: List<HomeLayoutSection>, widgetId: String, after: String?): Pair<List<HomeLayoutSection>, HomeLayoutChange?> {
    val drawn = sections.filter { it.widget != null && it.drawn }.map { it.widget?.id }
    val at = drawn.indexOf(widgetId)
    if (at < 0 || after == widgetId || after == drawn.getOrNull(at - 1)) return sections to null
    val moved = sections.first { it.widget?.id == widgetId }
    val rest = sections - moved
    val to = after?.let { id -> rest.indexOfFirst { it.widget?.id == id } + 1 } ?: 0
    return rest.subList(0, to) + moved + rest.subList(to, rest.size) to HomeLayoutChange.Widget(widgetId, after)
}

/** Whether [home] has what was let go where [shown] has it: others may have come to the recents meanwhile. */
fun homeLayoutAgrees(shown: List<HomeLayoutSection>, home: List<HomeLayoutSection>, change: HomeLayoutChange): Boolean {
    val now = home.filter { it.drawn }
    val wanted = shown.filter { it.drawn }
    if (change is HomeLayoutChange.Widget) return now.filter { it.widget != null }.map { it.keys } == wanted.filter { it.widget != null }.map { it.keys }
    val item = if (change is HomeLayoutChange.Apart) change.item else (change as HomeLayoutChange.Item).item
    val at = now.indexOfFirst { item in it.keys }
    if (at != wanted.indexOfFirst { item in it.keys }) return false
    if (at < 0) return true
    // Alone in its widget, it may only have changed what that is.
    if (now[at].widget?.kind != wanted[at].widget?.kind) return false
    if (now[at].keys == wanted[at].keys) return true
    fun above(keys: List<String>) = keys.getOrNull(keys.indexOf(item) - 1)
    return now[at].widget == null && above(now[at].keys) == above(wanted[at].keys)
}

/**
 * Home's list for one space: each widget's card (rows, or a grid of tiles for icons or
 * large avatars, or a quiet card saying how to fill an empty one; an empty
 * avatars widget draws nothing), the recents under their title, then the
 * projects. The room before a card is an item of its own, its title another,
 * so that a title moves with its card. A grid of tiles stands as close to what
 * is before and after it as its tiles to each other
 * ([AgentHomeItem.LayoutGap.tight]). A widget's live card among a list's rows
 * is a card of its own, as far from what is beside it as cards are from each
 * other ([AgentHomeItem.LayoutGap.within]). A widget wears its handle where
 * there are others to move it among.
 */
fun homeLayoutItems(sections: List<HomeLayoutSection>, blocks: HomeLayoutBlocks): List<AgentHomeItem> {
    val out = ArrayList<AgentHomeItem>()
    fun title(section: AgentFeedSection) {
        out += AgentHomeItem.LayoutGap(section.key, first = out.isEmpty())
        out += AgentHomeItem.Gap(section, first = false, spaced = false)
    }
    fun rows(section: HomeLayoutSection) {
        for (key in section.keys) {
            val block = blocks.blocks[key] ?: continue
            // The server's Projects section: its title, then its projects in a card of their own.
            if (key == SidebarItem.PROJECTS) {
                title(AgentFeedSection.ServerProjects)
                block.forEach { out += AgentHomeItem.Row(it, first = false, last = false) }
                if (key != section.keys.last()) out += AgentHomeItem.LayoutGap("${SidebarItem.PROJECTS}-after", first = false)
                continue
            }
            val card = block.first() as? AgentFeedRow.Widget
            val alone = card != null && key !in section.nested
            val above = out.lastOrNull()
            if (above is AgentHomeItem.Card || (alone && above is AgentHomeItem.Row)) {
                out += AgentHomeItem.LayoutGap("before-${block.first().key}", first = false, within = true)
            }
            when {
                // In a folder an entry is its own row alone, a level in.
                key in section.nested -> out += AgentHomeItem.Row(block.first(), first = false, last = false, nested = true)
                card != null -> out += AgentHomeItem.Card(card)
                else -> block.forEach { out += AgentHomeItem.Row(it, first = false, last = false) }
            }
        }
    }
    val handles = sections.count { it.widget != null && it.drawn } > 1
    for (section in sections) {
        val widget = section.widget
        if (widget == null) {
            title(AgentFeedSection.Tasks)
            rows(section)
            continue
        }
        if (!section.drawn) continue
        out += AgentHomeItem.LayoutGap(section.id, first = out.isEmpty(), handle = handles)
        when {
            section.keys.isEmpty() -> out += AgentHomeItem.LayoutEmpty(widget.id, widget.kind, section.id)
            section.tiles -> out += AgentHomeItem.Tiles(section.id, section.keys.filter { it != SidebarItem.PROJECTS }.mapNotNull { blocks.blocks[it]?.first() }, widget.kind)
            else -> rows(section)
        }
    }
    var projectSection = false
    for (row in blocks.projects) {
        if (row is AgentFeedRow.Section) {
            projectSection = true
            title(row.section)
        } else if (projectSection) {
            out += AgentHomeItem.Row(row, first = false, last = false)
        }
    }
    for (index in out.indices) {
        val gap = out[index] as? AgentHomeItem.LayoutGap ?: continue
        if (out.getOrNull(index - 1) is AgentHomeItem.Tiles || out.getOrNull(index + 1) is AgentHomeItem.Tiles) out[index] = gap.copy(tight = true)
    }
    for (index in out.indices) {
        val item = out[index] as? AgentHomeItem.Row ?: continue
        out[index] = item.copy(first = out.getOrNull(index - 1) !is AgentHomeItem.Row, last = out.getOrNull(index + 1) !is AgentHomeItem.Row)
    }
    return out
}
