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
 * ([artifacts]), a vault ([vaults]) or a subtask's or helper's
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
): Map<String, AgentFeedRow> = buildMap {
    for (key in placed) {
        val kind = key.substringBefore(':')
        val id = key.substringAfter(':')
        when (kind) {
            "artifact" -> artifacts[id]?.let { put(key, AgentFeedRow.Artifact(it)) }
            "vault" -> vaults[id]?.let { put(key, AgentFeedRow.Vault(it.id, it.name, it.showsLock, it.picture, it.thumbhash)) }
            "agent" -> agentTitle(id)?.let { title ->
                val row = feed.rows.firstOrNull { it is AgentFeedRow.Conversation && it.agentId == id } as? AgentFeedRow.Conversation
                put(key, AgentFeedRow.AgentEntry(id, title, row?.copy(depth = 0)))
            }
        }
    }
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
 * [nested] in it (by the folder's key).
 */
@Immutable
data class HomeLayoutSection(
    val widget: SidebarWidget?,
    val keys: List<String>,
    val nested: Map<String, String> = emptyMap(),
    val open: Set<String> = emptySet(),
) {
    val id: String get() = widget?.id ?: RECENTS
    /** Drawn as large bot avatars. */
    val large: Boolean get() = widget?.kind == SidebarWidgetKind.Avatars
    /** Drawn as a grid of tiles: icons, or large bot avatars. */
    val tiles: Boolean get() = widget?.kind.let { it == SidebarWidgetKind.Icons || it == SidebarWidgetKind.Avatars }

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
 * stand nowhere else in the space.
 */
fun homeLayoutSections(space: SidebarSpace, blocks: HomeLayoutBlocks, folders: List<SidebarFolder> = emptyList(), expanded: Set<String> = emptySet()): List<HomeLayoutSection> {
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
        if (standing.isEmpty() || (widget != null && widget.kind != SidebarWidgetKind.List)) return HomeLayoutSection(widget, keys)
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
        return HomeLayoutSection(widget, out, nested, open)
    }
    return space.widgets.map { widget -> section(widget, widget.items.filter { it in blocks.blocks }) } +
        section(null, fresh + placed)
}

/**
 * Where an entry dropped into a folder lands, said against the folder's own
 * order (`POST /v0/sidebar/folders/{id}/items/move`): the folder's ID and the
 * item of it drawn above it (null: first). Null where it stands in no folder.
 */
fun homeLayoutFolderDrop(sections: List<HomeLayoutSection>, key: String): Pair<String, String?>? {
    val section = sections.firstOrNull { key in it.keys } ?: return null
    val folder = section.nested[key] ?: return null
    val folderId = SidebarItem.folderId(folder) ?: return null
    for (index in section.keys.indexOf(key) - 1 downTo 0) {
        val above = section.keys[index]
        if (above == folder) break
        if (section.nested[above] == folder) return folderId to above
    }
    return folderId to null
}

/**
 * Where an entry dropped into [section] at its place there lands, said against
 * what the server holds there (desktop's sidebarLayoutAfterOf): the nearest
 * entry above it the server has placed, skipping the moved one and any it has
 * not placed yet, or first (null). Naming an unplaced one would be refused.
 */
fun homeLayoutAfter(space: SidebarSpace, section: HomeLayoutSection, moved: String): String? {
    val held = section.widget?.let { widget -> space.widgets.firstOrNull { it.id == widget.id }?.items } ?: space.recents
    val at = section.keys.indexOf(moved)
    for (index in at - 1 downTo 0) {
        val key = section.keys[index]
        if (key != moved && key in held) return key
    }
    return null
}

/**
 * The move a carried [key] set down where [sections] now show it sends
 * (`POST /v0/sidebar/entries/move`): the widget it stands in (null for the
 * recents, which unpins it) and the placed item above it there (null: first).
 * Null where it stands nowhere.
 */
fun homeLayoutDrop(space: SidebarSpace, sections: List<HomeLayoutSection>, key: String): Pair<String?, String?>? {
    val section = sections.firstOrNull { key in it.keys } ?: return null
    return section.widget?.id to homeLayoutAfter(space, section, key)
}

/**
 * [sections] with [key] taken out of wherever it stands and put in [sectionId]
 * at [index]: into the folder [into] names, or into an open folder where it
 * lands among its items. Right under an open folder's row it is the first of
 * its items, right under its last item one of them only if it was ([wasIn]).
 * A split or a folder goes into none.
 */
fun List<HomeLayoutSection>.moved(key: String, sectionId: String, index: Int, into: String? = null, wasIn: String? = null): List<HomeLayoutSection> {
    val without = map { if (key in it.keys) it.copy(keys = it.keys - key, nested = it.nested - key) else it }
    return without.map { section ->
        if (section.id != sectionId) return@map section
        val keys = section.keys.toMutableList().apply { add(index.coerceIn(0, size), key) }
        val at = keys.indexOf(key)
        val folder = into ?: run {
            if (SidebarItem.isGroup(key)) return@run null
            val above = keys.getOrNull(at - 1) ?: return@run null
            if (above in section.open) return@run above
            val around = section.nested[above] ?: return@run null
            around.takeIf { keys.getOrNull(at + 1)?.let(section.nested::get) == it || it == wasIn }
        }
        section.copy(keys = keys, nested = if (folder != null) section.nested + (key to folder) else section.nested)
    }
}

/** [key] would land among an open folder's items here: a split or a folder never may. */
fun List<HomeLayoutSection>.inFolder(key: String): Boolean = any { section ->
    val at = section.keys.indexOf(key)
    at >= 0 && section.keys.getOrNull(at + 1)?.let(section.nested::get) != null
}

/** The section [key] stands in, and where. */
fun List<HomeLayoutSection>.placeOf(key: String): Pair<HomeLayoutSection, Int>? {
    for (section in this) {
        val at = section.keys.indexOf(key)
        if (at >= 0) return section to at
    }
    return null
}

/**
 * Home's list for one space: each widget's card (rows, or a grid of tiles for icons or
 * large bot avatars, or a quiet card saying how to fill an empty one), the
 * recents under their title, then the projects. A grid of tiles stands as
 * close to what is before and after it as its tiles to each other (the gaps
 * around it are [AgentHomeItem.Gap.tight]). [folded] is the entry being
 * carried: its nested rows are left out, as it travels alone, and only then
 * does an empty avatars widget show, as a card to drop a bot on; at rest it
 * takes no room at all.
 */
fun homeLayoutItems(sections: List<HomeLayoutSection>, blocks: HomeLayoutBlocks, folded: String? = null): List<AgentHomeItem> {
    val out = ArrayList<AgentHomeItem>()
    fun rows(section: HomeLayoutSection) {
        for (key in section.keys) {
            val block = blocks.blocks[key] ?: continue
            // The server's Projects section: its title, then its projects in a card of their own.
            if (key == SidebarItem.PROJECTS) {
                out += AgentHomeItem.Gap(AgentFeedSection.ServerProjects, first = out.isEmpty())
                block.forEach { out += AgentHomeItem.Row(it, first = false, last = false) }
                if (key != section.keys.last()) out += AgentHomeItem.LayoutGap("${SidebarItem.PROJECTS}-after", first = false)
                continue
            }
            val card = block.first() as? AgentFeedRow.Widget
            when {
                // In a folder an entry is its own row alone, a level in.
                key in section.nested -> out += AgentHomeItem.Row(block.first(), first = false, last = false, nested = true)
                card != null -> out += AgentHomeItem.Card(card)
                key == folded -> out += AgentHomeItem.Row(block.first(), first = false, last = false)
                else -> block.forEach { out += AgentHomeItem.Row(it, first = false, last = false) }
            }
        }
    }
    for (section in sections) {
        val widget = section.widget
        if (widget == null) {
            out += AgentHomeItem.Gap(AgentFeedSection.Tasks, first = out.isEmpty())
            rows(section)
            continue
        }
        // An empty avatars widget is nothing at rest, as on desktop; while an entry is carried it is a place to land.
        if (section.keys.isEmpty() && section.large && folded == null) continue
        out += AgentHomeItem.LayoutGap(widget.id, first = out.isEmpty())
        when {
            section.keys.isEmpty() -> out += AgentHomeItem.LayoutEmpty(widget.id, widget.kind)
            section.tiles -> out += AgentHomeItem.Tiles(widget.id, section.keys.filter { it != SidebarItem.PROJECTS }.mapNotNull { blocks.blocks[it]?.first() }, widget.kind)
            else -> rows(section)
        }
    }
    var projectSection = false
    for (row in blocks.projects) {
        if (row is AgentFeedRow.Section) {
            projectSection = true
            out += AgentHomeItem.Gap(row.section, first = out.isEmpty())
        } else if (projectSection) {
            out += AgentHomeItem.Row(row, first = false, last = false)
        }
    }
    for (index in out.indices) {
        val tight = out.getOrNull(index - 1) is AgentHomeItem.Tiles || out.getOrNull(index + 1) is AgentHomeItem.Tiles
        if (!tight) continue
        when (val gap = out[index]) {
            is AgentHomeItem.Gap -> out[index] = gap.copy(tight = true)
            is AgentHomeItem.LayoutGap -> out[index] = gap.copy(tight = true)
            else -> Unit
        }
    }
    for (index in out.indices) {
        val item = out[index] as? AgentHomeItem.Row ?: continue
        out[index] = item.copy(first = out.getOrNull(index - 1) !is AgentHomeItem.Row, last = out.getOrNull(index + 1) !is AgentHomeItem.Row)
    }
    return out
}
