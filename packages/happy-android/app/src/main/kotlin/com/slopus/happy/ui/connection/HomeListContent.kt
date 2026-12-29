package com.slopus.happy.ui.connection

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.sidebar.SidebarItem
import com.slopus.happy.sidebar.SidebarWidgetKind

/**
 * Where each tile of a grid stands ([HomeLayoutSpec]): icons four to a line,
 * large avatars three, a line of those short of full centred; in reading
 * order, whole pixels, from the grid's top and start.
 */
internal object HomeTiles {
    fun frames(count: Int, width: Int, large: Boolean, density: Density): List<IntRect> {
        val columns = if (large) HomeLayoutSpec.AVATAR_COLUMNS else HomeLayoutSpec.TILE_COLUMNS
        val gap = with(density) { HomeLayoutSpec.tileGap.roundToPx() }
        val wide = ((width - gap * (columns - 1)) / columns).coerceAtLeast(0)
        val tall = if (large) HomeLayoutSpec.avatarTileHeight(density) else with(density) { HomeLayoutSpec.tileHeight.roundToPx() }
        return List(count) { index ->
            // Large tiles centre a line short of full, as desktop does.
            val inLine = if (large) minOf(columns, count - index / columns * columns) else columns
            val shift = (columns - inLine) * (wide + gap) / 2
            IntRect(IntOffset(shift + index % columns * (wide + gap), index / columns * (tall + gap)), IntSize(wide, tall))
        }
    }

    /** How tall [frames] stand. */
    fun height(frames: List<IntRect>): Int = frames.maxOfOrNull { it.bottom } ?: 0
}

/**
 * Home's list as it is laid out, on screen or not: where each of [items]
 * stands from the first one's top, in a column [column] px wide. Every row's
 * height is known at the font size but a widget's card and a title, which are
 * as tall as they were [seen] (by key), or about that.
 */
internal class HomeListContent(val items: List<AgentHomeItem>, private val column: Int, val density: Density, private val seen: Map<String, Int>) {
    private val inset = with(density) { AgentHomeSpec.cardInset.roundToPx() }
    val heights: List<Int> = items.map(::heightOf)
    /** Each item's top, and the last one's foot. */
    val tops: List<Int> = heights.runningFold(0, Int::plus)
    val width: Float get() = column / density.density

    private fun heightOf(item: AgentHomeItem): Int = with(density) {
        when (item) {
            is AgentHomeItem.Row -> AgentHomeSpec.heightOf(item.row, this).roundToPx()
            is AgentHomeItem.LayoutGap -> gapHeight(item.first, item.tight).roundToPx()
            is AgentHomeItem.Gap -> seen[item.key] ?: HomeSectionSpec.minHeight.roundToPx()
            is AgentHomeItem.LayoutEmpty -> HomeLayoutSpec.emptyHeight.roundToPx()
            is AgentHomeItem.Card -> seen[item.key] ?: 160.dp.roundToPx()
            is AgentHomeItem.Tiles -> HomeTiles.height(framesOf(item))
        }
    }

    /** Its height is known only once it is seen. */
    fun learns(item: AgentHomeItem) = item is AgentHomeItem.Gap || item is AgentHomeItem.Card

    fun framesOf(item: AgentHomeItem.Tiles): List<IntRect> = HomeTiles.frames(item.rows.size, column - 2 * inset, item.large, density)

    /** The card of the item at [index], in dp of the content. */
    fun box(index: Int): Rect = Rect(inset / density.density, tops[index] / density.density, (column - inset) / density.density, tops[index + 1] / density.density)

    /** Each tile of the grid at [index], in dp of the content. */
    fun tiles(index: Int): List<Rect> {
        val box = box(index)
        val px = density.density
        return framesOf(items[index] as AgentHomeItem.Tiles).map { Rect(box.left + it.left / px, box.top + it.top / px, box.left + it.right / px, box.top + it.bottom / px) }
    }

    /** What the list draws of [sections], for the places [item] can land in. */
    fun shown(sections: List<HomeLayoutSection>, blocks: HomeLayoutBlocks, item: String): List<HomeLanding.Shown> {
        val shown = ArrayList<HomeLanding.Shown>()
        // What nests next is under an entry's row.
        var nests = false
        items.forEachIndexed { index, drawn ->
            val box = box(index)
            when (drawn) {
                is AgentHomeItem.LayoutGap, is AgentHomeItem.Gap -> nests = false
                is AgentHomeItem.LayoutEmpty -> shown += HomeLanding.Shown(
                    HomeLanding.Shown.Kind.Empty(icons = drawn.kind != SidebarWidgetKind.List), drawn.widgetId, drawn.widgetId, box, admits = drawn.kind == SidebarWidgetKind.List || !isRow(item),
                )
                is AgentHomeItem.Tiles -> {
                    val widget = sections.firstOrNull { it.id == drawn.sectionId }?.widget ?: return@forEachIndexed
                    shown += HomeLanding.Shown(
                        HomeLanding.Shown.Kind.Tiles(drawn.rows.map { blocks.keyOfRow[it.key].orEmpty() }, tiles(index), drawn.large), widget.id, widget.id, box,
                        admits = widget.admits(item) && !isRow(item),
                    )
                }
                is AgentHomeItem.Row, is AgentHomeItem.Card -> {
                    val key = blocks.keyOfRow[drawn.key]
                    val section = sections.firstOrNull { key in it.keys }
                    if (key == null || section == null) {
                        nests = false
                    } else if (blocks.blocks[key]?.firstOrNull()?.key == drawn.key) {
                        val folder = section.nested[key]
                        shown += HomeLanding.Shown(
                            HomeLanding.Shown.Kind.Row(key, SidebarItem.isFolder(key), box.height), folder ?: section.widget?.id, section.widget?.id, box, admits = folder == null || !SidebarItem.isGroup(item),
                        )
                        nests = true
                    } else if (nests) {
                        shown += shown.removeAt(shown.lastIndex).let { it.copy(box = it.box.union(box)) }
                    }
                }
            }
        }
        return shown
    }

    /** A widget drawn: its ID, its box in dp of the content, and what the list draws of it, its gap included. */
    class Widget(val id: String, val box: Rect, val items: List<AgentHomeItem>, val gap: AgentHomeItem.LayoutGap)

    /** Every widget drawn of [sections], top first. */
    fun widgets(sections: List<HomeLayoutSection>): List<Widget> = buildList {
        for (section in sections) {
            val id = section.widget?.id ?: continue
            val at = items.indexOfFirst { it is AgentHomeItem.LayoutGap && it.sectionId == section.id }
            if (at < 0) continue
            val drawn = items.drop(at + 1).takeWhile { it !is AgentHomeItem.LayoutGap || it.sectionId.endsWith("-after") || it.sectionId == PROJECTS_GAP }
            if (drawn.isEmpty()) continue
            add(Widget(id, box(at + 1).union(box(at + drawn.size)), drawn, items[at] as AgentHomeItem.LayoutGap))
        }
    }

    /** A card of rows drawn, by its rows' keys, and its box in dp of the content. */
    class Rows(val keys: List<String>, val box: Rect)

    /** Every card of rows, top first: a section has more than one where a widget's card stands among its rows. */
    val rows: List<Rows> by lazy(LazyThreadSafetyMode.NONE) {
        buildList {
            items.forEachIndexed { index, item ->
                if (item !is AgentHomeItem.Row) return@forEachIndexed
                if (items.getOrNull(index - 1) !is AgentHomeItem.Row) add(Rows(listOf(item.key), box(index)))
                else add(removeAt(lastIndex).let { Rows(it.keys + item.key, it.box.union(box(index))) })
            }
        }
    }

    /** Where the recents begin, their title over them, in dp of the content. */
    val below: Float?
        get() = items.indexOfFirst { it is AgentHomeItem.Gap && it.key == RECENTS_TITLE }.takeIf { it >= 0 }?.let { tops[it] / density.density }

    companion object {
        /** The room before the server's projects, which a widget can hold among its rows. */
        private const val PROJECTS_GAP = "server-projects"
        private const val RECENTS_TITLE = "section-tasks"

        /** [key] stands as a whole row wherever it is: a split, a folder or the server's projects. */
        fun isRow(key: String) = SidebarItem.isGroup(key) || key == SidebarItem.PROJECTS
    }
}

/** The middle of [row]'s mark in its card, in dp: a level in where it stands in a folder. */
internal fun homeMarkOf(height: Float, nested: Boolean): Offset =
    Offset((AgentHomeSpec.markInset + AgentHomeSpec.mark / 2 + if (nested) AgentHomeSpec.indent else 0.dp).value, height / 2)

/** How fast the list scrolls under a carried picture from [top] to [bottom] in a view showing it between [viewTop] and [viewBottom], dp a second, negative toward its top. */
internal fun homeCarryScroll(top: Float, bottom: Float, viewTop: Float, viewBottom: Float): Float {
    fun into(depth: Float) = (depth / CARRY_EDGE).coerceIn(0f, 1f)
    val up = into(viewTop + CARRY_EDGE - top)
    val down = into(bottom - (viewBottom - CARRY_EDGE))
    return when {
        up > 0 && up >= down -> -CARRY_SPEED * up * up
        down > 0 -> CARRY_SPEED * down * down
        else -> 0f
    }
}

/** How far into the view from its top or foot a carried picture scrolls it, and how fast at the very edge. */
private const val CARRY_EDGE = 72f
private const val CARRY_SPEED = 900f
