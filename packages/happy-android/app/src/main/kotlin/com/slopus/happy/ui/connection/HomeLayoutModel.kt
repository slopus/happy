package com.slopus.happy.ui.connection

import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentFeedSection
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
 * has not placed yet is drawn on top of the recents until it has. [places] are
 * home's own pages drawn above it where home lists places while the space
 * shown doesn't place them (Plugins, `nav:plugins`); [projects] (Happy Agent's) stay their own section
 * under the recents, as does a Happy Cloud server's Projects section. Its
 * [serverProjects] are also tabs (`project:<id>`), drawn where the server
 * placed them: none is listed on its own.
 */
@Immutable
data class HomeLayoutBlocks(
    val blocks: Map<String, List<AgentFeedRow>>,
    val listed: List<String>,
    val places: List<AgentFeedRow> = emptyList(),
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
            val places = ArrayList<AgentFeedRow>()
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
            // Activity is the Feed, and the inbox its own entry (`nav:inbox`), drawn above the layout while the space
            // shown doesn't place it; without a Feed, Activity is the inbox.
            val hasFeed = feed.rows.any { it is AgentFeedRow.Feed }
            for (row in feed.rows) {
                if (row is AgentFeedRow.Section) {
                    section = row.section
                    open = null
                    if (section == AgentFeedSection.Projects || section == AgentFeedSection.ServerProjects) projects += row
                    continue
                }
                if (section == AgentFeedSection.Projects || section == AgentFeedSection.ServerProjects) {
                    projects += row
                    continue
                }
                when (row) {
                    is AgentFeedRow.Inbox -> if (hasFeed) {
                        start(SidebarItem.INBOX, row, false)
                        places += row
                    } else {
                        start(SidebarItem.ACTIVITY, row, false)
                        blocks.getOrPut(SidebarItem.INBOX) { mutableListOf(row.copy(entry = true)) }
                    }
                    is AgentFeedRow.Feed -> start(SidebarItem.ACTIVITY, row, false)
                    AgentFeedRow.Artifacts -> start(SidebarItem.ARTIFACTS, row, false)
                    // Plugins stands where the layout places `nav:plugins`, else above it as before.
                    AgentFeedRow.Plugins -> {
                        start(SidebarItem.PLUGINS, row, false)
                        places += row
                    }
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
                    else -> {
                        open = null
                        if (row.homePlace) places += row
                    }
                }
            }
            // Every live widget can stand in the layout (`widget:<id>`); none is listed on its own.
            for (widget in widgets) blocks.getOrPut(SidebarItem.widget(widget.id)) { mutableListOf(AgentFeedRow.Widget(widget)) }
            if (feed.spaces) blocks.getOrPut(SidebarItem.SPACES) { mutableListOf(AgentFeedRow.SpacesCatalog) }
            for ((key, row) in entries) blocks.getOrPut(key) { mutableListOf(row) }
            for (project in serverProjects) {
                blocks.getOrPut(SidebarItem.project(project.id)) { mutableListOf(AgentFeedRow.ServerProject(project.id, project.name, project.icon, tab = true)) }
            }
            return HomeLayoutBlocks(blocks, listed, places, projects)
        }

        private val AgentFeedRow.homePlace: Boolean get() = this == AgentFeedRow.Plugins
    }
}

/** Every item key [spaces] place: in a widget, the recents or a split. */
fun sidebarPlaced(spaces: List<SidebarSpace>): Set<String> =
    spaces.flatMapTo(LinkedHashSet()) { space -> space.recents + space.widgets.flatMap { it.items } + space.splits.flatMap { it.items } }

/**
 * The rows of [placed] entries that are none of home's own: an artifact
 * ([artifacts]), a Surface ([surfaces]) or a subtask's or helper's
 * conversation ([agentTitle]), as the app draws them elsewhere. One whose
 * data isn't here (not read yet, deleted, not the person's) is left out, and
 * so not drawn, as an entry of any kind is.
 */
fun sidebarEntryRows(
    placed: Collection<String>,
    artifacts: Map<String, com.slopus.happy.artifacts.ArtifactSummary>,
    surfaces: com.slopus.happy.agent.SurfaceCatalog,
    agentTitle: (String) -> String?,
    feed: AgentFeed,
): Map<String, AgentFeedRow> = buildMap {
    for (key in placed) {
        val kind = key.substringBefore(':')
        val id = key.substringAfter(':')
        when (kind) {
            "artifact" -> artifacts[id]?.let { put(key, AgentFeedRow.Artifact(it)) }
            "surface" -> surfaces[id]?.let { put(key, AgentFeedRow.Surface(it.id, it.name, it.type)) }
            "agent" -> agentTitle(id)?.let { title ->
                val row = feed.rows.firstOrNull { it is AgentFeedRow.Conversation && it.agentId == id } as? AgentFeedRow.Conversation
                put(key, AgentFeedRow.AgentEntry(id, title, row?.copy(depth = 0)))
            }
        }
    }
}

/** One card of a space: a widget's pinned items, or the recents ([widget] null). [keys] in the order drawn. */
@Immutable
data class HomeLayoutSection(val widget: SidebarWidget?, val keys: List<String>) {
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
 * person took out of the space stays out.
 */
fun homeLayoutSections(space: SidebarSpace, blocks: HomeLayoutBlocks): List<HomeLayoutSection> {
    val pinned = space.widgets.flatMapTo(HashSet()) { it.items }
    // Both halves of a split stand in it.
    space.splits.flatMapTo(pinned) { it.items }
    val placed = space.recents.filter { it in blocks.blocks }
    val known = placed.toHashSet()
    val hidden = space.hidden.toHashSet()
    val fresh = blocks.listed.filter { it !in pinned && it !in known && it !in hidden }
    return space.widgets.map { widget -> HomeLayoutSection(widget, widget.items.filter { it in blocks.blocks }) } +
        HomeLayoutSection(null, fresh + placed)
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

/** [sections] with [key] taken out of wherever it stands and put in [sectionId] at [index]. */
fun List<HomeLayoutSection>.moved(key: String, sectionId: String, index: Int): List<HomeLayoutSection> {
    val without = map { if (key in it.keys) it.copy(keys = it.keys - key) else it }
    return without.map { section ->
        if (section.id != sectionId) section
        else section.copy(keys = section.keys.toMutableList().apply { add(index.coerceIn(0, size), key) })
    }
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
 * Home's list for one space: [places] the layout has no item for (where home
 * lists places), each widget's card (rows, or a grid of tiles for icons or
 * large bot avatars, or a quiet card saying how to fill an empty one), the
 * recents under their title, then the projects. A grid of tiles stands as
 * close to what is before and after it as its tiles to each other (the gaps
 * around it are [AgentHomeItem.Gap.tight]). [folded] is the entry being
 * carried: its nested rows are left out, as it travels alone, and only then
 * does an empty avatars widget show, as a card to drop a bot on; at rest it
 * takes no room at all.
 */
fun homeLayoutItems(sections: List<HomeLayoutSection>, blocks: HomeLayoutBlocks, places: Boolean, folded: String? = null): List<AgentHomeItem> {
    val out = ArrayList<AgentHomeItem>()
    fun rows(keys: List<String>) {
        for (key in keys) {
            val block = blocks.blocks[key] ?: continue
            val card = block.first() as? AgentFeedRow.Widget
            if (card != null) out += AgentHomeItem.Card(card)
            else if (key == folded) out += AgentHomeItem.Row(block.first(), first = false, last = false)
            else block.forEach { out += AgentHomeItem.Row(it, first = false, last = false) }
        }
    }
    val placed = sections.flatMapTo(HashSet()) { it.keys }
    val unplaced = blocks.places.filter { blocks.keyOfRow[it.key] !in placed }
    if (places && unplaced.isNotEmpty()) {
        out += AgentHomeItem.Gap(AgentFeedSection.Places, first = true)
        unplaced.forEach { out += AgentHomeItem.Row(it, first = false, last = false) }
    }
    for (section in sections) {
        val widget = section.widget
        if (widget == null) {
            out += AgentHomeItem.Gap(AgentFeedSection.Tasks, first = out.isEmpty())
            rows(section.keys)
            continue
        }
        // An empty avatars widget is nothing at rest, as on desktop; while an entry is carried it is a place to land.
        if (section.keys.isEmpty() && section.large && folded == null) continue
        out += AgentHomeItem.LayoutGap(widget.id, first = out.isEmpty())
        when {
            section.keys.isEmpty() -> out += AgentHomeItem.LayoutEmpty(widget.id, widget.kind)
            section.tiles -> out += AgentHomeItem.Tiles(widget.id, section.keys.mapNotNull { blocks.blocks[it]?.first() }, widget.kind)
            else -> rows(section.keys)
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
