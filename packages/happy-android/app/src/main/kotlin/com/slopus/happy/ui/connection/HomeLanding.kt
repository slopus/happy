package com.slopus.happy.ui.connection

import androidx.compose.runtime.Immutable
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import kotlin.math.abs

/**
 * Where an entry carried over home's list lands, and what says so (iOS's
 * SidebarLandingLayout, desktop's `pinnedMeasure` and `pinnedAt`). The list is
 * measured once, as it stood when the entry was lifted ([Rest]); the finger is
 * then read against that alone ([Aim]), never against rows a carry has moved,
 * so what it aims at stays still under it.
 *
 * Among the widgets nothing moves until the entry is let go: a line says where
 * it lands, and once the finger rests ([Rests]) the other forms it can be
 * pinned in stand at the line's end ([Offered]), a small icon, a large avatar,
 * or the first icon of a widget of its own. Up and down says where, moving onto a form says as what. Two things
 * part as an entry passes: the recents' rows, for one of them, and a grid of
 * tiles, for one of its own. The middle 40% of a folder's row takes it in
 * ([EDGE]); above and below that it goes before or after the folder.
 *
 * Everything is in dp of the list's content, across from its start edge, so
 * right to left reads the same.
 */
object HomeLanding {
    /** The outer share of a folder's row, above and below, that lands beside it rather than in it. */
    const val EDGE = 0.3f
    /** A landing line's thickness, and how far in from a card's sides it runs. */
    const val LINE = 3f
    const val LINE_INSET = 12f
    /** A line between tiles, short of their top and foot by this. */
    const val TILE_LINE_INSET = 6f
    /** The forms offered: how tall and wide each stands, the room between two and around them all, and before them on the line. */
    const val FORM_HEIGHT = 52f
    const val ICON_WIDTH = 52f
    const val AVATAR_WIDTH = 64f
    const val FORM_GAP = 4f
    const val FORM_INSET = 6f
    const val FORM_LEAD = 8f
    /** How far past its edge what the finger is on holds it: a grid, the rows, the forms, the widgets as a whole, and its own grid. */
    const val GRID_HOLD = 6f
    const val ROWS_HOLD = 8f
    const val FORM_HOLD = 8f
    const val FOOT_HOLD = 10f
    const val OWN_HOLD = 4f
    /** How far sideways a finger moves among the widgets before it can pick a form: drifting on the way up picks nothing. */
    const val SIDEWAYS = 24f
    /** On a form, how far up or down it goes before the line follows. */
    const val FORM_REACH = 28f
    /** Two places at one height (a folder's end, and after the folder) part this far either side of it. */
    const val NESTED = 6f
    /** The handle over a widget that carries it whole, and how far around it a finger takes it. */
    val HANDLE = Size(28f, 4f)
    const val HANDLE_REACH_X = 22f
    const val HANDLE_REACH_Y = 10f

    private val gap = HomeLayoutSpec.tileGap.value

    /** How the carried entry is drawn, and what it is pinned as: as it was lifted, a row shortened to leave the forms in sight, or a tile. */
    enum class Shape { Whole, Chip, Icon, Avatar }

    /**
     * One thing the list draws, top first. [place] is the widget or folder it
     * stands in, null the recents; [widget] the widget whose card it is in,
     * null the recents'; [admits]: its place takes the carried entry.
     */
    @Immutable
    data class Shown(val kind: Kind, val place: String?, val widget: String?, val box: Rect, val admits: Boolean = true) {
        sealed interface Kind {
            /** An entry's row, [box] spanning what nests under it. [folder]: it takes the carried entry in, on its own row, [head] tall. [card]: a widget's live card, with room around it. */
            data class Row(val item: String, val folder: Boolean = false, val head: Float = 0f, val card: Boolean = false) : Kind
            data class Tiles(val items: List<String>, val frames: List<Rect>, val large: Boolean = false) : Kind
            /** An empty widget's place; [icons]: it takes tiles. */
            data class Empty(val icons: Boolean = false) : Kind
        }

        /** Its own row, without what nests under it. */
        internal val headed: Rect
            get() = (kind as? Kind.Row)?.head?.takeIf { it > 0 }?.let { Rect(box.left, box.top, box.right, box.top + it) } ?: box

        /** There is a cards' gap between it and [under], the next in its section. */
        internal fun parts(under: Shown): Boolean = listOf(this, under).any { it.place == it.widget && (it.kind as? Kind.Row)?.card == true }

        internal fun holds(item: String): Boolean = when (kind) {
            is Kind.Row -> kind.item == item
            is Kind.Tiles -> item in kind.items
            is Kind.Empty -> false
        }
    }

    /** Where the entry goes when let go. */
    sealed interface Landing {
        /** Where it stood. */
        data object Home : Landing
        /** Among a place's entries, counted without itself (0: first). */
        data class Place(val place: String?, val index: Int) : Landing
        /** Last in the folder whose row stands as this entry. */
        data class Into(val folder: String) : Landing
        /** In a widget of its own, after another, first for null. [Shape.Chip]: a list. */
        data class Apart(val shape: Shape, val after: String?) : Landing
    }

    /** One form offered at the line's end; [apart]: it starts an icons widget of its own. */
    @Immutable
    data class Form(val shape: Shape, val apart: Boolean, val frame: Rect)

    /** The forms offered, and the one the finger is on. */
    @Immutable
    data class Offered(val frame: Rect, val forms: List<Form>, val over: Int? = null)

    /**
     * What a finger says where it is: where the entry lands, the [line] there
     * (across a list, or down between two tiles), the folder's row or empty
     * place it goes into ([target], outlined), and whether what is around it
     * [parts] for it: then it is shown landed.
     */
    @Immutable
    data class Aimed(
        val landing: Landing,
        val shape: Shape,
        val line: Rect? = null,
        val target: Rect? = null,
        val offered: Offered? = null,
        val parts: Boolean = false,
    )

    internal data class Slot(
        /** Where the finger aims for it. */
        val y: Float,
        val landing: Landing,
        val line: Rect? = null,
        val target: Rect? = null,
        val shape: Shape = Shape.Chip,
        /** Where a widget of its own goes from here, and its line. */
        val after: String? = null,
        val apart: Rect? = null,
    )

    internal data class Grid(val widget: String, val shape: Shape, val box: Rect, val tiles: List<Rect>)

    internal data class Choice(val shape: Shape, val apart: Boolean, val landing: Landing, val line: Rect? = null, val target: Rect? = null)

    internal data class Join(val item: String, val box: Rect)

    private class Card(val id: String, val shown: MutableList<Shown>) {
        val box: Rect get() = shown.map { it.box }.reduce(Rect::union)
    }

    /**
     * The list as it stood when [item] was lifted, which every place it can
     * land is read from. [shown]: what the list draws, the carried entry where
     * it stood. The cards stand [side] in from a list [width] wide. [canAdd]:
     * there is room for another widget. [row]: it is a whole row anywhere, a
     * split or a folder.
     */
    class Rest(
        val item: String,
        shown: List<Shown>,
        val width: Float,
        val side: Float = AgentHomeSpec.cardInset.value,
        internal val cardGap: Float = AgentHomeSpec.cardGap.value,
        canAdd: Boolean = true,
        row: Boolean = false,
        /** Where the recents' title begins, over their rows. */
        title: Float? = null,
    ) {
        /** Its own grid, and which tile it is there. */
        internal val own: Grid?
        internal val ownIndex: Int
        internal val slots: List<Slot>
        internal val grids: List<Grid>
        internal val forms: List<Choice>
        /** Below this it is among the recents. */
        internal val foot: Float
        internal val recents: List<Slot>
        /** The recents' rows part for it: it is one of them. */
        internal val parts: Boolean
        internal val below: List<Shown>
        internal val joins: List<Join>

        init {
            // A carried folder's items go with it.
            val nested = shown.filter { it.place == item }
            val drawn = shown.filter { it.place != item }.map { entry ->
                if (nested.isEmpty() || !entry.holds(item)) entry else entry.copy(box = nested.fold(entry.box) { box, under -> box.union(under.box) })
            }
            // The widgets, each with what it draws, and the recents after them.
            val widgets = ArrayList<Card>()
            val rest = ArrayList<Shown>()
            for (entry in drawn) {
                val id = entry.widget
                if (id == null) rest += entry
                else if (widgets.lastOrNull()?.id == id) widgets.last().shown += entry
                else widgets += Card(id, mutableListOf(entry))
            }
            below = rest

            val end = widgets.lastOrNull()?.box?.bottom
            val next = below.firstOrNull()?.box?.top
            val room = end?.let { maxOf(0f, (next ?: (it + cardGap)) - it) } ?: 0f
            // Below every widget, where one that isn't there yet goes.
            val last = across(end?.let { it + minOf(title?.let { top -> top - it } ?: room, cardGap) / 2 } ?: (title ?: next)?.let { maxOf(LINE, it - gap / 2) } ?: LINE)
            foot = end?.let { it + room / 2 } ?: next?.let { it + gap / 2 } ?: cardGap

            val rows = ArrayList<Slot>()
            val others = ArrayList<Grid>()
            var mine: Grid? = null
            var index = 0
            var lists = false
            widgets.forEachIndexed { at, card ->
                val first = card.shown.first()
                val before = widgets.getOrNull(at - 1)?.id
                when (val kind = first.kind) {
                    is Shown.Kind.Tiles -> {
                        val grid = Grid(card.id, if (kind.large) Shape.Avatar else Shape.Icon, first.box, kind.frames)
                        if (item in kind.items) {
                            mine = grid
                            index = kind.items.indexOf(item)
                        } else if (first.admits && !row && kind.items.isNotEmpty()) others += grid
                    }
                    is Shown.Kind.Empty -> if (!kind.icons || (first.admits && !row)) {
                        if (!kind.icons) lists = true
                        rows += slots(card.shown, card.box.bottom, card.id, before, card.box)
                    }
                    is Shown.Kind.Row -> {
                        lists = true
                        rows += slots(card.shown, card.box.bottom, card.id, before, card.box)
                    }
                }
            }
            if (!lists && canAdd) {
                val after = widgets.lastOrNull()?.id
                rows += Slot(last.center.y, Landing.Apart(Shape.Chip, after), line = last, after = after, apart = last)
            }
            own = mine
            ownIndex = index
            slots = rows
            grids = others

            // What it can be pinned as that it isn't, and an icon apart from the others once there are some, unless it stands alone already.
            fun form(shape: Shape): Choice? {
                val card = widgets.firstOrNull { card ->
                    when (val kind = card.shown.first().kind) {
                        is Shown.Kind.Tiles -> kind.large == (shape == Shape.Avatar)
                        is Shown.Kind.Empty -> kind.icons && shape == Shape.Icon
                        is Shown.Kind.Row -> false
                    }
                } ?: return if (canAdd) Choice(shape, false, Landing.Apart(shape, widgets.lastOrNull()?.id), line = last) else null
                val first = card.shown.first()
                if (!first.admits) return null
                val tiles = first.kind as? Shown.Kind.Tiles ?: return Choice(shape, false, Landing.Place(card.id, 0), target = card.box)
                return Choice(shape, false, Landing.Place(card.id, tiles.items.size), line = line(tiles.frames, tiles.items.size))
            }
            forms = if (row || rows.isEmpty()) emptyList() else buildList {
                if (mine?.shape != Shape.Icon) form(Shape.Icon)?.let(::add)
                if (mine?.shape != Shape.Avatar) form(Shape.Avatar)?.let(::add)
                val icons = widgets.any { (it.shown.first().kind as? Shown.Kind.Tiles)?.large == false }
                if (canAdd && icons && !(mine?.shape == Shape.Icon && mine?.tiles?.size == 1)) add(Choice(Shape.Icon, true, Landing.Apart(Shape.Icon, null)))
            }

            recents = slots(below, below.maxOfOrNull { it.box.bottom } ?: 0f, null, null, Rect.Zero).ifEmpty {
                listOf(Slot(foot + cardGap, Landing.Place(null, 0), line = across(foot + cardGap / 2)))
            }
            // Alone in a folder, its folder has nothing left to part around it.
            val home = below.firstOrNull { it.holds(item) }
            parts = home != null && (home.place == null || below.any { it !== home && it.place == home.place })

            val holder = drawn.firstOrNull { it.holds(item) }?.place
            joins = if (row) emptyList() else drawn.mapNotNull { entry ->
                val kind = entry.kind as? Shown.Kind.Row ?: return@mapNotNull null
                if (kind.folder && kind.item != item && kind.item != holder) Join(kind.item, entry.headed) else null
            }
        }

        private fun across(y: Float) = Rect(side + LINE_INSET, y - LINE / 2, maxOf(side + LINE_INSET, width - side - LINE_INSET), y + LINE / 2)

        /** The places between a card's rows, each folder's among them. */
        private fun slots(entries: List<Shown>, end: Float, widget: String?, before: String?, box: Rect): List<Slot> = buildList {
            for (place in entries.map { it.place }.distinct()) {
                val own = entries.indices.filter { entries[it].place == place }
                val first = entries[own.first()]
                if (!first.admits && own.none { entries[it].holds(item) }) continue
                val folder = place != widget
                val empty = first.kind as? Shown.Kind.Empty
                if (own.size == 1 && empty != null) {
                    add(Slot(first.box.center.y, Landing.Place(place, 0), target = first.box, shape = if (empty.icons) Shape.Icon else Shape.Chip, after = widget, apart = across(box.bottom + gap / 2)))
                    continue
                }
                val carried = own.firstOrNull { entries[it].holds(item) }
                val others = own.filter { it != carried }
                for (index in 0..others.size) {
                    val above = others.getOrNull(index - 1)
                    val under = others.getOrNull(index)
                    val leads = index == 0 && !folder
                    val apart = across(if (leads) box.top - gap / 2 else box.bottom + gap / 2)
                    val after = if (leads) before else widget
                    if (carried != null && (above == null || above < carried) && (under == null || carried < under)) {
                        add(Slot(entries[carried].headed.center.y, Landing.Home, after = after, apart = apart))
                        continue
                    }
                    // Over the row under it, midway in the room beside a widget's card, or at the end of what the place draws.
                    var y = under?.let { at ->
                        val top = entries[at].box.top
                        entries.getOrNull(at - 1)?.takeIf { it.parts(entries[at]) }?.let { (it.box.bottom + top) / 2 } ?: top
                    } ?: if (folder) above?.let { entries[it].box.bottom } ?: end else end
                    val line = across(y)
                    if (folder && under == null) y -= NESTED
                    val last = under ?: entries.size
                    if (!folder && last > 0 && entries[last - 1].place != place) y += NESTED
                    add(Slot(y, Landing.Place(place, index), line = line, after = after, apart = apart))
                }
            }
        }

        /** The forms' frames beside a line at [y], against the cards' far side. */
        internal fun offered(y: Float, over: Int?): Offered? {
            if (forms.isEmpty()) return null
            fun wide(form: Choice) = if (form.shape == Shape.Avatar) AVATAR_WIDTH else ICON_WIDTH
            val wide = forms.map(::wide).sum() + (forms.size - 1) * FORM_GAP + 2 * FORM_INSET
            val tall = FORM_HEIGHT + 2 * FORM_INSET
            val frame = Rect(Offset(width - side - wide, y - tall / 2), Size(wide, tall))
            var x = frame.left + FORM_INSET
            return Offered(
                frame,
                forms.map { form -> Form(form.shape, form.apart, Rect(Offset(x, frame.top + FORM_INSET), Size(wide(form), FORM_HEIGHT))).also { x += wide(form) + FORM_GAP } },
                over,
            )
        }
    }

    /** The line down before tile [index] of [tiles], or after the last. */
    internal fun line(tiles: List<Rect>, index: Int): Rect? {
        val tile = tiles.getOrNull(maxOf(index, 1) - 1) ?: return null
        // At the head of a line below the first, it stands there, not after the one above.
        val head = index > 0 && index < tiles.size && tiles[index].top > tile.top
        val beside = if (head) tiles[index] else tile
        val x = if (index > 0 && !head) beside.right + gap / 2 else beside.left - gap / 2
        return Rect(x - LINE / 2, beside.top + TILE_LINE_INSET, x + LINE / 2, beside.bottom - TILE_LINE_INSET)
    }

    /**
     * Where something with its middle at [center] lands among [tiles] (0:
     * first, their count: last), in reading order: on the line it is over,
     * after every tile there whose middle it is past.
     */
    internal fun place(center: Offset, tiles: List<Rect>): Int {
        if (tiles.isEmpty()) return 0
        val tops = tiles.map { it.top }.distinct().sorted()
        val top = tops.lastOrNull { it - gap / 2 <= center.y } ?: tops.first()
        return tiles.indexOfFirst { it.top == top } + tiles.count { it.top == top && it.center.x < center.x }
    }

    /**
     * Whether the finger has slowed down enough to mean the place it is over:
     * it stayed within [REACH] of a point for [DWELL] seconds. Times are in
     * seconds.
     */
    class Rests {
        private var at: Offset? = null
        private var since = 0f

        /** The finger is at [point], at [time]. */
        fun move(point: Offset, time: Float) {
            if (at?.let { (point - it).getDistance() <= REACH } == true) return
            at = point
            since = time
        }

        /** What is under it moved instead: it starts over. */
        fun start(time: Float) {
            since = time
        }

        fun rests(time: Float): Boolean = at != null && time - since >= DWELL

        companion object {
            const val REACH = 10f
            const val DWELL = 0.14f
        }
    }

    /**
     * Where the finger has the entry now, and what it was on, which holds it a
     * little past its edge. Read ([at]) for every move; it keeps what it said.
     *
     * Where it lands is said at once. What is in the hand is calmer: off its
     * own place it shrinks once, and only a finger that rests turns it into
     * what the place under it draws, or brings the forms out.
     */
    class Aim(val rest: Rest) {
        private enum class Zone { Own, Grid, Rows, Below }

        private var zone: Zone? = if (rest.own == null) null else Zone.Own
        /** Where the finger came in among the widgets, until it moves sideways. */
        private var came: Float? = null
        private var over: Int? = null
        private var slot: Int? = null
        /** Where the parted recents have it. */
        private var parted: Landing.Place? = null
        private var ownIndex = rest.ownIndex
        private var shape = Shape.Whole
        /** The forms are out: the finger rested among the widgets' rows. */
        private var offers = false

        /** What it is in the hand on its way anywhere: small, and still itself. */
        private val small: Shape = rest.own?.shape ?: Shape.Chip

        /** The place it stands parted in, for what draws the rows: null where they stand as they did. */
        val standing: Landing.Place?
            get() = when {
                zone == Zone.Own && rest.own != null && ownIndex != rest.ownIndex -> Landing.Place(rest.own.widget, ownIndex)
                zone == Zone.Below && parted != home -> parted
                else -> null
            }

        /** Where it stood among the recents. */
        private val home: Landing.Place? = rest.below.indexOfFirst { it.holds(rest.item) }.takeIf { it >= 0 }?.let { at ->
            val place = rest.below[at].place
            Landing.Place(place, rest.below.take(at).count { it.place == place })
        }

        /** Reads the finger, at [x], with the carried picture's middle at [y]; [rests]: it has slowed down there. */
        fun at(x: Float, y: Float, rests: Boolean = true): Aimed {
            val picked = over != null
            val aimed = read(x, y, rests)
            if (rests || over != null) shape = aimed.shape
            else if (picked || (shape == Shape.Whole && aimed.shape != Shape.Whole)) shape = small
            return if (aimed.shape == shape) aimed else aimed.copy(shape = shape)
        }

        private fun read(x: Float, y: Float, rests: Boolean): Aimed {
            rest.own?.let { own ->
                // It holds it a little past its edge, and as long as nothing else is nearer.
                val hold = if (zone == Zone.Own) OWN_HOLD else -OWN_HOLD
                val far = maxOf(0f, own.box.top - hold - y, y - own.box.bottom - hold)
                val nearest = (rest.slots.map { abs(it.y - y) } + rest.grids.map { maxOf(0f, it.box.top - y, y - it.box.bottom) }).minOrNull() ?: Float.MAX_VALUE
                if (far == 0f || (y <= rest.foot && far < nearest)) {
                    enter(Zone.Own)
                    ownIndex = place(Offset(x, y), own.tiles.filterIndexed { index, _ -> index != ownIndex })
                    return Aimed(if (ownIndex == rest.ownIndex) Landing.Home else Landing.Place(own.widget, ownIndex), Shape.Whole, parts = true)
                }
                ownIndex = rest.ownIndex
            }
            val among = zone == Zone.Grid || zone == Zone.Rows
            return if (y > rest.foot + if (among) FOOT_HOLD else 0f) below(y) else pinned(x, y, among, rests)
        }

        private fun enter(next: Zone) {
            if (next == Zone.Own || next == Zone.Below) {
                came = null
                over = null
                slot = null
                offers = false
            }
            if (next != Zone.Below) parted = null
            zone = next
        }

        private fun joined(y: Float, joins: List<Join>): Join? = joins.firstOrNull { y >= it.box.top + it.box.height * EDGE && y <= it.box.bottom - it.box.height * EDGE }

        /** Among the recents: parting for one of them, else a line. */
        private fun below(y: Float): Aimed {
            enter(Zone.Below)
            if (!rest.parts) {
                joined(y, rest.joins.filter { it.box.top >= rest.foot })?.let { return Aimed(Landing.Into(it.item), Shape.Chip, target = it.box) }
                val at = rest.recents.minBy { abs(it.y - y) }
                return Aimed(at.landing, Shape.Chip, at.line, at.target)
            }
            val shown = parting()
            // The rows hold as they are while it is over the middle of a folder's.
            shown.firstOrNull { entry ->
                val kind = entry.kind as? Shown.Kind.Row ?: return@firstOrNull false
                entry.admits && kind.folder && rest.joins.any { it.item == kind.item } && joined(y, listOf(Join(kind.item, entry.headed))) != null
            }?.let { return Aimed(Landing.Into((it.kind as Shown.Kind.Row).item), Shape.Whole, target = it.headed, parts = true) }
            val drop = drop(y, shown.filter { it.kind is Shown.Kind.Row && (it.admits || it.holds(rest.item)) })
            parted = drop
            return Aimed(if (drop == null || drop == home) Landing.Home else drop, Shape.Whole, parts = true)
        }

        /** The place among [shown] whose drawn span [y] is over, else the nearest, past every row there whose middle it is below. */
        private fun drop(y: Float, shown: List<Shown>): Landing.Place? {
            // An open folder's rows part its place's in two spans, which count as one place.
            val spans = ArrayList<MutableList<Shown>>()
            for (entry in shown) if (spans.lastOrNull()?.first()?.place == entry.place && spans.isNotEmpty()) spans.last() += entry else spans += mutableListOf(entry)
            val at = spans.indices.minByOrNull { index -> maxOf(0f, spans[index].first().box.top - y, y - spans[index].last().box.bottom) } ?: return null
            val place = spans[at].first().place
            fun rows(span: List<Shown>) = span.filter { !it.holds(rest.item) }
            return Landing.Place(place, spans.take(at).filter { it.first().place == place }.sumOf { rows(it).size } + rows(spans[at]).count { it.box.center.y < y })
        }

        /** The recents as they stand parted around it now. */
        private fun parting(): List<Shown> {
            val from = rest.below.indexOfFirst { it.holds(rest.item) }
            val parted = parted
            if (from < 0 || parted == null || parted == home) return rest.below
            val rows = rest.below.toMutableList()
            val moved = rows.removeAt(from).copy(place = parted.place)
            val peers = rows.indices.filter { rows[it].place == parted.place }
            val to = peers.getOrNull(parted.index) ?: peers.lastOrNull()?.let { last ->
                // Past what stands in a folder there, one level in.
                var end = last + 1
                while (parted.place == null && end < rows.size && rows[end].place != null) end++
                end
            } ?: from
            rows.add(to, moved)
            var y = rest.below.first().box.top
            return rows.mapIndexed { at, entry ->
                if (at > 0 && rows[at - 1].parts(entry)) y += rest.cardGap
                entry.copy(box = entry.box.translate(0f, y - entry.box.top)).also { y += entry.box.height }
            }
        }

        /** Among the widgets: over a grid, beside its tiles; else at the nearest place between rows, or on a form offered there. */
        private fun pinned(x: Float, y: Float, among: Boolean, rests: Boolean): Aimed {
            // Drifting sideways on the way here picks nothing.
            if (!among) came = x else if (came?.let { abs(x - it) >= SIDEWAYS } == true) came = null
            // What it is on already holds a little past its edge.
            val hold = when (zone) {
                Zone.Grid -> GRID_HOLD
                Zone.Rows -> -ROWS_HOLD
                else -> 0f
            }
            enter(if (zone == Zone.Grid) Zone.Grid else Zone.Rows)
            val row = rest.slots.indices.minByOrNull { abs(rest.slots[it].y - y) }
            fun far(grid: Grid) = maxOf(0f, grid.box.top - hold - y, y - grid.box.bottom - hold)
            val grid = rest.grids.minByOrNull(::far)
            if (grid != null && (row == null || far(grid) < abs(rest.slots[row].y - y))) {
                zone = Zone.Grid
                over = null
                slot = null
                offers = false
                val index = place(Offset(x, y.coerceIn(grid.box.top, grid.box.bottom)), grid.tiles)
                return Aimed(Landing.Place(grid.widget, index), grid.shape, line(grid.tiles, index))
            }
            zone = Zone.Rows
            if (rests) offers = true
            if (row == null) return Aimed(Landing.Home, Shape.Whole)
            pick(x)
            // On a form, up and down still says where, but takes a longer reach.
            if (over == null || slot?.let { abs(rest.slots[it].y - y) > FORM_REACH } != false) slot = row
            val at = rest.slots[slot ?: row]
            val offered = if (offers) rest.offered(at.line?.center?.y ?: at.y, over) else null
            // The line ends where the forms begin.
            fun beside(line: Rect?): Rect? =
                if (line == null || offered == null || line.width <= line.height) line else line.copy(right = maxOf(line.left, offered.frame.left - FORM_LEAD))
            over?.let { picked ->
                val form = rest.forms[picked]
                return if (form.apart) Aimed(Landing.Apart(form.shape, at.after), form.shape, beside(at.apart), offered = offered)
                else Aimed(form.landing, form.shape, beside(form.line), form.target, offered)
            }
            joined(y, rest.joins.filter { it.box.bottom <= rest.foot })?.let { return Aimed(Landing.Into(it.item), Shape.Chip, target = it.box, offered = offered) }
            return Aimed(at.landing, at.shape, beside(at.line), at.target, offered)
        }

        /** Which form the finger is on, if it means one. */
        private fun pick(x: Float) {
            val offered = if (offers) rest.offered(0f, null) else null
            if (came != null || offered == null || x < offered.frame.left - if (over == null) 0f else FORM_HOLD) {
                over = null
                return
            }
            over?.let { if (x >= offered.forms[it].frame.left - FORM_HOLD && x <= offered.forms[it].frame.right + FORM_HOLD) return }
            over = offered.forms.indices.minByOrNull { maxOf(0f, offered.forms[it].frame.left - x, x - offered.forms[it].frame.right) }
        }
    }

    /** The small handle over a widget that carries it whole, just above its card. */
    fun handle(over: Rect): Rect = Rect(Offset(over.center.x - HANDLE.width / 2, over.top - gap / 2 - HANDLE.height / 2), HANDLE)
    fun handleReach(over: Rect): Rect = handle(over).let { Rect(it.left - HANDLE_REACH_X, it.top - HANDLE_REACH_Y, it.right + HANDLE_REACH_X, it.bottom + HANDLE_REACH_Y) }

    /**
     * A whole widget, [carried] by its handle: the others hold still, and a
     * line between two of them says where it lands. [boxes]: every widget's,
     * top first. [below]: where the recents begin.
     */
    class Widgets(carried: String, boxes: List<Pair<String, Rect>>, below: Float?, width: Float, side: Float = AgentHomeSpec.cardInset.value, cardGap: Float = AgentHomeSpec.cardGap.value) {
        private class Slot(val y: Float, val after: String?, val line: Rect?)

        /** Between the others, by where the carried one's middle is nearest. */
        private val slots: List<Slot> = buildList {
            boxes.forEachIndexed { at, (id, box) ->
                fun slot(after: String?, y: Float) = add(Slot(y, after, Rect(side + LINE_INSET, y - LINE / 2, maxOf(side + LINE_INSET, width - side - LINE_INSET), y + LINE / 2)))
                // Next to itself is where it stands.
                if (id == carried) {
                    add(Slot(box.center.y, boxes.getOrNull(at - 1)?.first, null))
                    return@forEachIndexed
                }
                if (at == 0) slot(null, maxOf(LINE / 2, box.top - gap / 2))
                if (boxes.getOrNull(at + 1)?.first == carried) return@forEachIndexed
                slot(id, (box.bottom + (boxes.getOrNull(at + 1)?.second?.top ?: below ?: (box.bottom + cardGap))) / 2)
            }
        }

        /** The widget it lands after, first for null, with its middle at [y], and the line that says so; none where it stands already. */
        fun at(y: Float): Pair<String?, Rect?> = slots.minByOrNull { abs(it.y - y) }.let { it?.after to it?.line }
    }
}

internal fun Rect.union(other: Rect) = Rect(minOf(left, other.left), minOf(top, other.top), maxOf(right, other.right), maxOf(bottom, other.bottom))
