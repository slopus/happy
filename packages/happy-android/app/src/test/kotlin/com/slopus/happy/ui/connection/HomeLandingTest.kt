package com.slopus.happy.ui.connection

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import com.slopus.happy.ui.connection.HomeLanding.Landing
import com.slopus.happy.ui.connection.HomeLanding.Shape
import com.slopus.happy.ui.connection.HomeLanding.Shown
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Where a carried entry lands (iOS's SidebarLandingLayoutTests): among the
 * widgets a line says it and nothing moves, with the other forms it can take
 * at the line's end; the recents' rows and its own grid part for it; and a
 * folder's row takes it only by its middle.
 */
class HomeLandingTest {
    /**
     * 390 wide: a list of two rows (the second with one under it), four
     * icons, then the recents: a row, a closed folder and a row.
     *
     *     a      8–56        icons  158–214     h  238–286
     *     b     56–152       (gap 6 before,     f  286–334
     *            (+1 row)     24 after)         i  334–382
     */
    private val shown = listOf(
        row("a", 8f, widget = "list"), row("b", 56f, 96f, widget = "list"),
        tiles("icons", 158f, "c", "d", "e", "g"),
        row("h", 238f), folder("folder:f", 286f), row("i", 334f),
    )

    private fun box(y: Float, height: Float) = Rect(16f, y, 374f, y + height)

    private fun row(item: String, y: Float, height: Float = 48f, place: String? = null, widget: String? = null) =
        Shown(Shown.Kind.Row(item, head = 48f), place ?: widget, widget, box(y, height))

    private fun folder(item: String, y: Float, widget: String? = null) = Shown(Shown.Kind.Row(item, folder = true, head = 48f), widget, widget, box(y, 48f))

    /** A line's tiles share its width, 6 apart: four icons 85 wide, their middles at 58.5, 149.5, 240.5 and 331.5; three large ones 115.33. */
    private fun tiles(id: String, y: Float, vararg items: String, large: Boolean = false, admits: Boolean = true): Shown {
        val height = if (large) 90f else 56f
        val wide = (358f - 6 * (items.size - 1)) / items.size
        val frames = items.indices.map { Rect(Offset(16f + it * (wide + 6), y), Size(wide, height)) }
        return Shown(Shown.Kind.Tiles(items.toList(), frames, large), id, id, box(y, height), admits)
    }

    private fun aim(item: String, shown: List<Shown> = this.shown, canAdd: Boolean = true, row: Boolean = false) =
        HomeLanding.Aim(HomeLanding.Rest(item, shown, 390f, canAdd = canAdd, row = row))

    private fun across(y: Float, to: Float = 362f) = Rect(28f, y - 1.5f, to, y + 1.5f)

    // Among the widgets.

    @Test fun aLineSaysWhichRowsItLandsBetweenAndTheFormsStandAtItsEnd() {
        val aim = aim("i")
        val between = aim.at(100f, 50f)
        assertEquals(Landing.Place("list", 1), between.landing)
        assertEquals(Shape.Chip, between.shape)
        assertEquals("it ends where the forms begin", across(56f, to = 186f - 8f), between.line)
        assertFalse("nothing moves until it is let go", between.parts)
        // Three forms: small (52), large (64), small and apart (52), 4 between, 6 around.
        assertEquals(
            HomeLanding.Offered(
                Rect(186f, 24f, 374f, 88f),
                listOf(
                    HomeLanding.Form(Shape.Icon, false, Rect(192f, 30f, 244f, 82f)),
                    HomeLanding.Form(Shape.Avatar, false, Rect(248f, 30f, 312f, 82f)),
                    HomeLanding.Form(Shape.Icon, true, Rect(316f, 30f, 368f, 82f)),
                ),
            ),
            between.offered,
        )
        assertEquals(Landing.Place("list", 0), aim.at(100f, 10f).landing)
        assertEquals("after what nests under its last row", Landing.Place("list", 2), aim.at(100f, 140f).landing)
        assertEquals(152f, aim.at(100f, 140f).line!!.center.y)
    }

    @Test fun itsOwnPlaceHasNoLine() {
        val aim = aim("a")
        val home = aim.at(100f, 32f)
        assertEquals(Landing.Home, home.landing)
        assertNull(home.line)
        assertNotNull(home.offered)
        assertEquals("nearer where it stood than after the last", Landing.Home, aim.at(100f, 90f).landing)
        assertEquals(Landing.Place("list", 1), aim.at(100f, 95f).landing)
    }

    @Test fun overIconsItLandsBetweenTwoOfThem() {
        val aim = aim("i")
        val first = aim.at(30f, 186f)
        assertEquals(Landing.Place("icons", 0), first.landing)
        assertEquals(Shape.Icon, first.shape)
        assertNull(first.offered)
        assertEquals(Rect(11.5f, 164f, 14.5f, 208f), first.line)
        val second = aim.at(80f, 186f)
        assertEquals(Landing.Place("icons", 1), second.landing)
        assertEquals("between the two", 104f, second.line!!.center.x, 0.01f)
        assertEquals(Landing.Place("icons", 4), aim.at(380f, 186f).landing)
        // It holds a little past its edge.
        assertEquals(Landing.Place("icons", 1), aim.at(80f, 156f).landing)
        assertEquals(Landing.Place("list", 2), aim.at(80f, 150f).landing)
        assertEquals("and the rows hold past theirs", Landing.Place("list", 2), aim.at(80f, 156f).landing)
        assertEquals(Landing.Place("icons", 1), aim.at(80f, 170f).landing)
    }

    @Test fun itsOwnGridPartsAndAnotherTakesIt() {
        val aim = aim("d", shown.take(3) + tiles("large", 220f, "x", "y", large = true) + tiles("more", 316f, "z"))
        assertEquals(Landing.Home, aim.at(150f, 186f).landing)
        assertEquals("not past the middle of the one after it", Landing.Home, aim.at(220f, 186f).landing)
        val after = aim.at(245f, 186f)
        assertEquals(Landing.Place("icons", 2), after.landing)
        assertTrue(after.parts)
        assertEquals(Shape.Whole, after.shape)
        assertEquals(2, aim.standing?.index)
        assertEquals("e stands where d did: its middle holds it there", Landing.Place("icons", 2), aim.at(200f, 186f).landing)
        // Out of it, its tiles stand as they did.
        val large = aim.at(195f, 262f)
        assertNull(aim.standing)
        assertEquals(Landing.Place("large", 1), large.landing)
        assertEquals(Shape.Avatar, large.shape)
        assertFalse(large.parts)
        assertEquals("from one icons widget to another", Landing.Place("more", 0), aim.at(30f, 344f).landing)
        assertEquals(Shape.Icon, aim.at(30f, 344f).shape)
        // Among the rows it may go large or apart; it is a small icon already.
        assertEquals(listOf(Shape.Avatar to false, Shape.Icon to true), aim.at(30f, 50f).offered!!.forms.map { it.shape to it.apart })
        assertEquals(Landing.Place("large", 0), aim.at(30f, 230f).landing)
    }

    @Test fun aFullAvatarsWidgetIsPassedOver() {
        val aim = aim("c", shown.take(3) + tiles("large", 220f, "x", "y", "z", large = true, admits = false))
        assertEquals("no large form either", listOf(true), aim.at(30f, 80f).offered!!.forms.map { it.apart })
        assertNotEquals("large", (aim.at(30f, 262f).landing as? Landing.Place)?.place)
    }

    // Forms.

    @Test fun movingAlongTheLinePicksAForm() {
        val aim = aim("i")
        aim.at(100f, 50f)
        val small = aim.at(200f, 50f)
        assertEquals(0, small.offered!!.over)
        assertEquals(Shape.Icon, small.shape)
        assertEquals("last among the icons", Landing.Place("icons", 4), small.landing)
        assertEquals("which the line there says", Rect(375.5f, 164f, 378.5f, 208f), small.line)
        assertEquals("it holds a little past its edge", 0, aim.at(250f, 50f).offered!!.over)
        val large = aim.at(270f, 50f)
        assertEquals("the first large one: a widget last of all", Landing.Apart(Shape.Avatar, "icons"), large.landing)
        assertEquals(across(214f + 12f, to = 178f), large.line)
        val apart = aim.at(340f, 50f)
        assertEquals("from between two rows: below their list", Landing.Apart(Shape.Icon, "list"), apart.landing)
        assertEquals(across(155f, to = 178f), apart.line)
        // Up and down still says where, with a longer reach.
        assertEquals(Landing.Apart(Shape.Icon, "list"), aim.at(340f, 30f).landing)
        assertEquals("above the first list: first", Landing.Apart(Shape.Icon, null), aim.at(340f, 20f).landing)
        assertEquals(across(5f, to = 178f), aim.at(340f, 20f).line)
        assertNull(aim.at(100f, 20f).offered!!.over)
    }

    @Test fun driftingSidewaysOnTheWayInPicksNothing() {
        val aim = aim("i")
        aim.at(300f, 400f)
        assertNull("over the forms, but it came in there", aim.at(300f, 140f).offered!!.over)
        assertNull(aim.at(320f, 60f).offered!!.over)
        assertEquals("moved along the line", 1, aim.at(270f, 60f).offered!!.over)
        // Out and in again.
        aim.at(270f, 400f)
        assertNull(aim.at(270f, 140f).offered!!.over)
    }

    @Test fun whatIsOffered() {
        fun forms(aim: HomeLanding.Aim) = aim.at(30f, 50f).offered?.forms?.map { it.apart }
        assertNull("a split or a folder is a whole row", forms(aim("i", row = true)))
        assertEquals("no room for another widget: among the icons there are", listOf(false), forms(aim("i", canAdd = false)))
        assertEquals("no icons yet: nothing to stand apart from", listOf(false, false), forms(aim("i", shown.take(2))))
        assertEquals("alone in its icons, it already stands apart", listOf(false), forms(aim("c", shown.take(2) + tiles("icons", 158f, "c"))))
    }

    @Test fun withNothingPinnedItCanStillBePinned() {
        val aim = aim("i", listOf(row("h", 8f), row("i", 56f)))
        assertEquals(Landing.Place(null, 0), aim.at(60f, 32f).landing)
        val pinned = aim.at(60f, 6f)
        assertEquals(Landing.Apart(Shape.Chip, null), pinned.landing)
        assertEquals(5f, pinned.line!!.center.y)
        assertEquals(2, pinned.offered!!.forms.size)
        assertEquals("it holds a little", Landing.Apart(Shape.Chip, null), aim.at(60f, 20f).landing)
        assertEquals(Landing.Place(null, 0), aim.at(60f, 24f).landing)
    }

    @Test fun withIconsAloneAListStartsBelowThem() {
        val aim = aim("i", listOf(tiles("icons", 8f, "c", "d"), row("i", 88f)))
        val listed = aim.at(60f, 74f)
        assertEquals(Landing.Apart(Shape.Chip, "icons"), listed.landing)
        assertEquals(76f, listed.line!!.center.y)
        assertEquals(Landing.Place("icons", 1), aim.at(110f, 34f).landing)
    }

    /** The recents' title has room of its own: a new section's line stands over it, and what is over the title is still pinned near it. */
    @Test fun aNewSectionsLineStandsOverTheRecentsTitle() {
        val aim = HomeLanding.Aim(HomeLanding.Rest("i", listOf(tiles("icons", 8f, "c", "d"), row("i", 124f)), 390f, title = 88f))
        val listed = aim.at(60f, 80f)
        assertEquals(Landing.Apart(Shape.Chip, "icons"), listed.landing)
        assertEquals("halfway to the title, not into it", 76f, listed.line!!.center.y)
    }

    // Around a widget's live card, a cards' gap (24) from what is beside it.

    private fun card(item: String, y: Float, height: Float, widget: String? = null) =
        Shown(Shown.Kind.Row(item, head = height, card = true), widget, widget, box(y, height))

    /** a row 8–56, two cards 80–180 and 204–304, a row 328–376. */
    private val cards = listOf(row("a", 8f, widget = "list"), card("v", 80f, 100f, "list"), card("w", 204f, 100f, "list"), row("b", 328f, widget = "list"))

    @Test fun betweenCardsTheLineStandsMidwayInTheirGap() {
        val aim = aim("i", cards + row("i", 424f))
        for ((y, index, line) in listOf(Triple(66f, 1, 68f), Triple(190f, 2, 192f), Triple(314f, 3, 316f), Triple(374f, 4, 376f))) {
            val at = aim.at(60f, y)
            assertEquals(Landing.Place("list", index), at.landing)
            assertEquals(line, at.line!!.center.y)
        }
        // One of the cards itself: nothing where it stands, a line past the other.
        val held = aim("v", cards)
        assertEquals(Landing.Home, held.at(60f, 130f).landing)
        assertEquals(Landing.Place("list", 2), held.at(60f, 314f).landing)
        assertEquals(316f, held.at(60f, 314f).line!!.center.y)
        assertEquals(Landing.Place("list", 0), held.at(60f, 8f).landing)
    }

    /** a 8–56, b 56–104, then a card 128–228. */
    @Test fun theRecentsPartWithTheCardsGapWhereverItGoes() {
        val aim = aim("a", listOf(row("a", 8f), row("b", 56f), card("w", 128f, 100f)))
        assertEquals(Landing.Place(null, 1), aim.at(60f, 90f).landing)
        // Past the card's middle: b 8–56, the card 80–180, a 204–252.
        assertEquals(Landing.Place(null, 2), aim.at(60f, 190f).landing)
        assertEquals("the card's middle is at 130 now", Landing.Place(null, 2), aim.at(60f, 131f).landing)
        assertEquals(Landing.Place(null, 1), aim.at(60f, 129f).landing)
    }

    // Among the recents.

    @Test fun theRecentsPartForOneOfThemAndHoldStill() {
        val aim = aim("h")
        // Resting: h 238–286, f 286–334, i 334–382.
        assertEquals(Landing.Home, aim.at(60f, 262f).landing)
        assertNull(aim.standing)
        // The upper part of the folder: still before it. Its middle: into it, nothing moved.
        assertEquals(Landing.Home, aim.at(60f, 299f).landing)
        val into = aim.at(60f, 302f)
        assertEquals(Landing.Into("folder:f"), into.landing)
        assertEquals(Rect(16f, 286f, 374f, 334f), into.target)
        assertNull(aim.standing)
        // Past it: the folder stands where h did.
        val past = aim.at(60f, 322f)
        assertEquals(Landing.Place(null, 1), past.landing)
        assertTrue(past.parts)
        assertEquals(1, aim.standing?.index)
        assertEquals("nothing under it now but its own place", Landing.Place(null, 1), aim.at(60f, 302f).landing)
        assertEquals("back over the folder where it stands now", Landing.Into("folder:f"), aim.at(60f, 262f).landing)
        assertEquals(Landing.Home, aim.at(60f, 242f).landing)
        assertEquals(Landing.Place(null, 2), aim.at(60f, 900f).landing)
        // Up among the widgets the recents stand as they did.
        assertEquals(Landing.Place("list", 2), aim.at(60f, 150f).landing)
        assertNull(aim.standing)
    }

    @Test fun aPinnedOneSaysWhereItGoesAmongTheRecentsWithALine() {
        val aim = aim("a")
        val first = aim.at(60f, 242f)
        assertEquals(Landing.Place(null, 0), first.landing)
        assertEquals(Shape.Chip, first.shape)
        assertEquals(across(238f), first.line)
        assertNull("down here it is unpinned, a row", first.offered)
        assertFalse(first.parts)
        assertEquals(Landing.Place(null, 1), aim.at(60f, 292f).landing)
        assertEquals(Landing.Into("folder:f"), aim.at(60f, 310f).landing)
        assertEquals(Landing.Place(null, 2), aim.at(60f, 328f).landing)
        assertEquals(across(334f), aim.at(60f, 328f).line)
        assertEquals(across(382f), aim.at(60f, 900f).line)
    }

    /** Only the middle 40% of a folder's row takes it in; the outer 30% above and below go beside it, and the row never changes. */
    @Test fun onlyTheMiddleOfAFoldersRowTakesItIn() {
        val aim = aim("a")
        val landings = (286..334).map { it to aim.at(60f, it.toFloat()).landing }
        val into = landings.filter { it.second is Landing.Into }.map { it.first }
        assertEquals("300.4 to 319.6: 30% to 70% of 48", 301..319, into.first()..into.last())
        assertEquals(19, into.size)
        assertEquals(Landing.Place(null, 1), landings.first().second)
        assertEquals(Landing.Place(null, 2), landings.last().second)
    }

    @Test fun withNoRecentsItIsStillUnpinnedBelow() {
        val aim = aim("a", shown.take(3))
        assertEquals(Landing.Place(null, 0), aim.at(60f, 300f).landing)
        assertNotNull(aim.at(60f, 300f).line)
    }

    /** An open folder in a pinned list: into it by its row, among its items, and after it where its last item ends, a little lower. */
    @Test fun anOpenFoldersItemsAreAPlaceOfTheirOwn() {
        val open = listOf(
            row("a", 8f, widget = "list"), folder("folder:p", 56f, widget = "list"),
            row("q", 104f, place = "folder:p", widget = "list"), row("r", 152f, widget = "list"), row("h", 224f),
        )
        val aim = aim("h", open)
        assertEquals(Landing.Into("folder:p"), aim.at(60f, 80f).landing)
        assertEquals(Landing.Place("list", 1), aim.at(60f, 60f).landing)
        assertEquals(Landing.Place("folder:p", 0), aim.at(60f, 100f).landing)
        assertEquals(Landing.Place("folder:p", 1), aim.at(60f, 146f).landing)
        assertEquals(Landing.Place("list", 2), aim.at(60f, 156f).landing)
        assertEquals(aim.at(60f, 146f).line, aim.at(60f, 156f).line)
        // The folder carried: its items go with it, and nothing goes into it.
        val whole = aim("folder:p", open, row = true)
        assertEquals(Landing.Home, whole.at(60f, 80f).landing)
        assertEquals(Landing.Place("list", 2), whole.at(60f, 200f).landing)
        assertEquals(Landing.Place("list", 0), whole.at(60f, 14f).landing)
    }

    @Test fun anEmptyPlaceTakesIt() {
        val empty = listOf(
            Shown(Shown.Kind.Empty(icons = true), "icons", "icons", box(8f, 56f)),
            Shown(Shown.Kind.Empty(), "list", "list", box(88f, 56f)), row("i", 168f),
        )
        val aim = aim("i", empty)
        assertEquals(Landing.Place("icons", 0), aim.at(60f, 30f).landing)
        assertEquals(Shape.Icon, aim.at(60f, 30f).shape)
        assertEquals(empty[0].box, aim.at(60f, 30f).target)
        assertEquals(Landing.Place("list", 0), aim.at(60f, 110f).landing)
        assertNull(aim.at(60f, 110f).line)
    }

    /** Read down the list a dp at a time and back: what it lands on changes once at each place, never back and forth. */
    @Test fun aimingNeverFlickers() {
        for (item in listOf("i", "a", "d", "h")) {
            val aim = aim(item)
            for (path in listOf((0..420).toList(), (420 downTo 0).toList())) {
                val seen = ArrayList<Landing>()
                for (y in path) aim.at(60f, y.toFloat()).landing.let { if (it != seen.lastOrNull()) seen += it }
                assertEquals("$item: one came twice in $seen", seen.distinct(), seen)
            }
        }
    }

    // Calm.

    /** On its way it keeps one shape, and the forms wait for the finger to rest. */
    @Test fun onItsWayItKeepsOneShapeAndTheFormsWait() {
        val aim = aim("h")
        assertEquals("among its own it is as it was", Shape.Whole, aim.at(60f, 330f, rests = false).shape)
        // Up past the grid and through the list, never slowing down.
        val shapes = ArrayList<Shape>()
        for (y in 330 downTo 20 step 4) {
            val aimed = aim.at(60f, y.toFloat(), rests = false)
            assertNull("the forms came out at $y", aimed.offered)
            if (aimed.shape != shapes.lastOrNull()) shapes += aimed.shape
        }
        assertEquals(listOf(Shape.Whole, Shape.Chip), shapes)
        val passing = aim.at(60f, 50f, rests = false)
        assertEquals("it still says where it lands, all the way across", Landing.Place("list", 1), passing.landing)
        assertEquals(across(56f), passing.line)
        val rested = aim.at(60f, 50f)
        assertNotNull(rested.offered)
        assertEquals("and the line ends where they begin", 178f, rested.line!!.right)
        assertNotNull("they stay among the rows", aim.at(60f, 90f, rests = false).offered)
        val grid = aim.at(60f, 186f, rests = false)
        assertNull("and go over a grid", grid.offered)
        assertEquals(Shape.Chip, grid.shape)
        assertEquals("resting on the icons, it is one", Shape.Icon, aim.at(60f, 186f).shape)
        assertEquals("and stays one until it rests again", Shape.Icon, aim.at(60f, 90f, rests = false).shape)
    }

    @Test fun aFormIsPickedOnlyOnceTheyAreOut() {
        val aim = aim("h")
        aim.at(100f, 50f, rests = false)
        assertEquals(Landing.Place("list", 1), aim.at(200f, 50f, rests = false).landing)
        assertEquals("out under the finger", 0, aim.at(200f, 50f).offered!!.over)
        assertEquals("on the forms it changes at once", Shape.Avatar, aim.at(270f, 50f, rests = false).shape)
        assertEquals("and back", Shape.Chip, aim.at(100f, 50f, rests = false).shape)
    }

    @Test fun aFingerRestsOnceItHasStayedAMoment() {
        val rests = HomeLanding.Rests()
        assertFalse(rests.rests(1f))
        rests.move(Offset(100f, 100f), 1f)
        assertFalse(rests.rests(1.1f))
        rests.move(Offset(104f, 103f), 1.1f)
        assertTrue("a finger is never quite still", rests.rests(1.15f))
        rests.move(Offset(104f, 120f), 1.2f)
        assertFalse(rests.rests(1.3f))
        assertTrue(rests.rests(1.35f))
        rests.start(1.4f)
        assertFalse("what is under it moved", rests.rests(1.5f))
    }

    // Whole widgets.

    @Test fun aWholeWidgetLandsBetweenTheOthers() {
        val boxes = listOf("a" to box(8f, 100f), "b" to box(114f, 56f), "c" to box(194f, 48f))
        val widgets = HomeLanding.Widgets("b", boxes, 266f, 390f)
        assertEquals("where it stands", "a" to null, widgets.at(142f))
        assertEquals(null to across(5f), widgets.at(20f))
        assertEquals("c" to across(254f), widgets.at(232f))
        val first = HomeLanding.Widgets("a", boxes, null, 390f)
        assertNull(first.at(0f).second)
        assertEquals("b" to across(182f), first.at(172f))
        assertEquals("c" to across(254f), first.at(900f))
    }

    @Test fun itsHandleStandsJustOverItAndIsTakenByAFinger() {
        val box = box(114f, 56f)
        assertEquals("28 by 4, in the 6 before its card", Rect(181f, 109f, 209f, 113f), HomeLanding.handle(box))
        assertEquals(Rect(159f, 99f, 231f, 123f), HomeLanding.handleReach(box))
    }
}
