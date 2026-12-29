package com.slopus.happy.ui.connection

import android.provider.Settings
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.layout.width
import androidx.compose.material3.DrawerState
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.PixelMap
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isPopup
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentFeedSection
import com.slopus.happy.agent.AgentLinkStatus
import com.slopus.happy.agent.ConversationKind
import com.slopus.happy.sidebar.SidebarFixtureServer
import com.slopus.happy.sidebar.SidebarFolder
import com.slopus.happy.sidebar.SidebarLayoutStore
import com.slopus.happy.sidebar.SidebarSpace
import com.slopus.happy.sidebar.SidebarWidget
import com.slopus.happy.sidebar.SidebarWidgetKind
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.home.AccountMenuEntry
import com.slopus.happy.ui.setHappyContent
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import kotlin.math.abs

/**
 * Carrying on home, frame by frame, as the screen draws it (iOS's
 * HostedSidebarArrangeTests): near the pins no row moves until the finger
 * lets go; nothing the finger isn't holding ever jumps; the picture follows
 * the finger and changes form without a cut; and once it lands nothing moves,
 * whatever the server answers and whenever. A frame is the test clock's 16 ms.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class HomeCarryTest {
    @get:Rule val rule = createComposeRule()

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
    private val server = SidebarFixtureServer(emptyList())
    /** Holds every change's answer back until it is completed. */
    private var gate: CompletableDeferred<Unit>? = null
    private val store = SidebarLayoutStore({ method, path, body ->
        if (method != "GET") gate?.await()
        server.call(method, path, body)
    }, server.events, scope, kept = { null }, keep = {})
    private lateinit var layout: HomeLayout
    private lateinit var list: LazyListState
    private var density = 3f

    @After fun stop() = scope.cancel()

    // A home.

    private val names = linkedMapOf(
        "a" to "Fix login crash", "b" to "Weekly notes", "c" to "Research", "d" to "Release", "e" to "Billing", "f" to "Design review", "g" to "Quarterly report",
        "h" to "Landing page copy", "i" to "Onboarding emails", "j" to "A much longer title that runs well past the end of a short row", "k" to "Metrics", "l" to "Support inbox",
    )

    private fun feed(more: Int = 0) = AgentFeed(
        loaded = true,
        rows = listOf<AgentFeedRow>(AgentFeedRow.Section(AgentFeedSection.Tasks)) + (names + (1..more).associate { "m$it" to "Older task $it" }).flatMap { (id, name) ->
            val row = AgentFeedRow.Conversation("a-$id", name, ConversationKind.Task, 0, taskId = id, seed = id)
            if (id == "i") listOf(row, AgentFeedRow.Conversation("a-i1", "Draft the first email", ConversationKind.Subtask, 1, parentId = "a-i")) else listOf(row)
        },
    )

    private fun list(id: String, vararg items: String) = SidebarWidget(id, SidebarWidgetKind.List, items.map(::key))
    private fun icons(id: String, vararg items: String) = SidebarWidget(id, SidebarWidgetKind.Icons, items.map(::key))
    private fun avatars(id: String, vararg items: String) = SidebarWidget(id, SidebarWidgetKind.Avatars, items.map(::key))
    private fun key(id: String) = if (':' in id) id else "task:$id"

    private val usual = listOf(list("pins", "a", "b"), icons("icons", "c", "d", "e"), avatars("large", "f"))

    private fun home(
        widgets: List<SidebarWidget> = usual,
        recents: List<String> = listOf("g", "h", "i", "j", "k", "l"),
        folders: List<SidebarFolder> = emptyList(),
        open: Set<String> = emptySet(),
        more: Int = 0,
        rtl: Boolean = false,
        fontScale: Float = 1f,
        around: @androidx.compose.runtime.Composable (@androidx.compose.runtime.Composable () -> Unit) -> Unit = { it() },
    ) {
        server.seed(listOf(SidebarSpace("home", "Home", widgets, recents.map(::key) + (1..more).map { "task:m$it" })), folders)
        scope.launch { store.follow() }
        open.forEach { store.setExpanded(it, true) }
        val feed = feed(more)
        val accounts = AccountMenu(listOf(AccountMenuEntry("agent-connection-1", "Studio", agent = true, active = true)))
        val actions = AgentHomeActions(onOpenConversation = {}, onCompose = {}, onSettings = {}, onSettingsRow = {}, onSwitchAccount = {}, onAdd = {})
        rule.setHappyContent {
            val own = LocalDensity.current
            density = own.density
            CompositionLocalProvider(LocalLayoutDirection provides if (rtl) LayoutDirection.Rtl else LayoutDirection.Ltr, LocalDensity provides Density(own.density, fontScale)) {
                list = rememberLazyListState()
                layout = rememberHomeLayout(store, true, list, remember { HomeLayoutBlocks.of(feed) }, folders = true)!!
                around { AgentHomeScreen("Studio", feed, AgentLinkStatus.Connected, accounts, actions, listState = list, layout = layout) }
            }
        }
        rule.waitUntil(5_000) { server.reads > 0 && store.state.value.loaded }
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        rule.mainClock.advanceTimeBy(500)
    }

    private val widgets: List<List<String>> get() = server.held.spaces[0].widgets.map { widget -> widget.items.map { it.removePrefix("task:") } }
    private val recents: List<String> get() = server.held.spaces[0].recents.map { it.removePrefix("task:") }

    // A finger.

    private class Frame(
        val at: Int,
        val finger: Offset,
        val picture: Rect?,
        /** Each row and tile the list draws that isn't in the hand, in dp of the screen. */
        val rows: Map<String, Rect>,
        val released: Boolean,
    )

    private fun boxes(): Map<String, Rect> {
        val drawn = SemanticsMatcher("a row, a tile or the picture") { node ->
            val tag = node.config.getOrNull(SemanticsProperties.TestTag) ?: return@SemanticsMatcher false
            tag == HomeLayoutTags.CARRY || tag.startsWith(ROW) || tag.startsWith(TILE)
        }
        return rule.onAllNodes(drawn, useUnmergedTree = true).fetchSemanticsNodes().associate { node ->
            val at = node.positionInRoot
            node.config[SemanticsProperties.TestTag] to Rect(at.x / density, at.y / density, (at.x + node.size.width) / density, (at.y + node.size.height) / density)
        }
    }

    private fun box(id: String): Rect = boxes().let { all -> all[tile(id)] ?: all[row(id)] ?: error("$id isn't drawn in ${all.keys}") }

    /** A point of [id]'s row or tile: [dx] across and [dy] down its box. */
    private fun spot(id: String, dx: Float = 0.35f, dy: Float = 0.5f): Offset = box(id).let { Offset(it.left + it.width * dx, it.top + it.height * dy) }

    private fun row(id: String) = if (id.startsWith("folder:")) ROW + "tabfolder-" + id.removePrefix("folder:") else ROW + "agent-a-$id"
    private fun tile(id: String) = TILE + "agent-a-$id"

    private fun touch(act: androidx.compose.ui.test.TouchInjectionScope.(Offset) -> Unit, at: Offset) {
        val node = rule.onNode(hasTestTag(AgentHomeTags.LIST))
        val origin = node.fetchSemanticsNode().positionInRoot
        node.performTouchInput { act(at * density - origin) }
    }

    /**
     * Holds at [start] for [hold] frames, plays down [legs] (a point, and in how many frames it is reached), lets go
     * and watches [watch] frames more; every frame. [each] runs before each frame after the hold, by its number.
     */
    private fun carry(start: Offset, vararg legs: Pair<Offset, Int>, hold: Int = 40, watch: Int = 90, cancel: Boolean = false, each: (Int) -> Unit = {}): List<Frame> {
        touch({ down(it) }, start)
        repeat(hold) { rule.mainClock.advanceTimeByFrame() }
        val frames = ArrayList<Frame>()
        fun frame(finger: Offset, released: Boolean) {
            each(frames.size)
            rule.mainClock.advanceTimeByFrame()
            val all = boxes()
            // What is in the hand is the picture's: its row or tile, or everything in the widget.
            val carried = layout.carry
            val held = carried?.widget?.let { id -> layout.sections.firstOrNull { it.widget?.id == id }?.keys?.map { "agent-a-" + it.removePrefix("task:") } }.orEmpty()
            val hidden = { tag: String -> tag == ROW + "carried" || tag.removePrefix(ROW).removePrefix(TILE).let { it in held || layout.hides(it) } }
            frames += Frame(frames.size, finger, all[HomeLayoutTags.CARRY], all.filterKeys { it != HomeLayoutTags.CARRY && !hidden(it) }, released)
        }
        var from = start
        for ((to, takes) in legs) {
            for (step in 1..takes) {
                val at = from + (to - from) * (step.toFloat() / takes)
                touch({ moveTo(it, delayMillis = 0) }, at)
                frame(at, false)
            }
            from = to
        }
        touch({ if (cancel) cancel(delayMillis = 0) else up() }, from)
        repeat(watch) { frame(from, true) }
        return frames
    }

    // Reading the frames.

    /**
     * Nothing the finger isn't holding jumps: in one frame a row goes no more than a quarter of the way it is going
     * (the list's curve goes a fifth at its fastest). Nor does the picture, past what the finger moved.
     */
    private fun assertContinuous(frames: List<Frame>, name: String) {
        /** How far [at] each frame says it went in the time a glide takes, around [now]. */
        fun way(now: Int, at: (Frame) -> Rect?, side: (Rect) -> Float): Float {
            val near = frames.subList(maxOf(0, now - GLIDE), minOf(frames.size, now + GLIDE)).mapNotNull { frame -> at(frame)?.let(side) }
            return near.max() - near.min()
        }
        val sides = listOf<(Rect) -> Float>({ it.left }, { it.top }, { it.width }, { it.height })
        var row = Triple(0f, "", 0)
        var picture = 0f to 0
        for (index in 1 until frames.size) {
            val was = frames[index - 1]
            val now = frames[index]
            for ((tag, box) in now.rows) {
                val before = was.rows[tag] ?: continue
                for (side in sides) {
                    val far = abs(side(box) - side(before))
                    // No faster than a row on its way over one other; and a grid's box is nothing to see, its tiles are.
                    if (far < 10 || (tag.startsWith(ROW + "layout-tiles") && side(box) != box.left && side(box) != box.top)) continue
                    val share = far / way(index, { it.rows[tag] }, side)
                    if (share > row.first) row = Triple(share, tag, index)
                }
            }
            val before = was.picture ?: continue
            val box = now.picture ?: continue
            val moved = now.finger - was.finger
            sides.forEachIndexed { at, side ->
                val far = abs(side(box) - side(before)) - when (at) { 0 -> abs(moved.x); 1 -> abs(moved.y); else -> 0f }
                if (far < 8) return@forEachIndexed
                val share = far / way(index, { it.picture }, side)
                if (share > picture.first) picture = share to index
            }
        }
        println("CARRY $name: ${frames.size} frames, a row's most $row, the picture's most $picture")
        if (row.first > STEP) println("CARRY $name series " + frames.filter { abs(it.at - frames[row.third].at) < 10 }.joinToString(" ") { "${it.at}:${it.rows[row.second]?.let { box -> "${box.left},${box.top}" }}" })
        if (picture.first > STEP) println("CARRY $name picture " + frames.filter { abs(it.at - frames[picture.second].at) < 10 }.joinToString(" ") { "${it.at}:${it.picture}" })
        assertTrue("$name: ${row.second} went ${row.first} of its way in frame ${row.third}", row.first <= STEP)
        assertTrue("$name: the picture went ${picture.first} of its way in frame ${picture.second}", picture.first <= STEP)
        // Up in the hand from first to last, never gone for a frame.
        val held = frames.filter { !it.released }.dropWhile { it.picture == null }
        assertTrue("$name: it was lifted", held.isNotEmpty())
        assertTrue("$name: the picture was gone at ${held.firstOrNull { it.picture == null }?.at}", held.all { it.picture != null })
    }

    /** Every row [which] stands where it stood while the finger is down. */
    private fun assertStill(frames: List<Frame>, name: String, which: (String) -> Boolean = { true }) {
        val first = frames.first()
        for (frame in frames.filter { !it.released }) for ((tag, box) in frame.rows.filterKeys(which)) {
            val before = first.rows[tag] ?: continue
            assertTrue("$name: $tag moved from $before to $box at ${frame.at}", abs(box.top - before.top) < 0.5f && abs(box.left - before.left) < 0.5f)
        }
    }

    /** Down within [within] frames of being let go, and then nothing moves, comes or goes. */
    private fun assertRests(frames: List<Frame>, name: String, within: Int = 46) {
        val released = frames.first { it.released }.at
        val landed = frames.last { it.picture != null }.at
        println("CARRY $name: landed ${(landed - released) * 16} ms after it was let go")
        assertTrue("$name: it never landed", landed < frames.last().at)
        assertTrue("$name: it took ${landed - released} frames to land", landed - released <= within)
        val last = frames.last()
        for (frame in frames.drop(landed + 1)) {
            assertEquals("$name: a row came or went after it landed, at ${frame.at}", last.rows.keys, frame.rows.keys)
            for ((tag, box) in frame.rows) {
                val end = last.rows.getValue(tag)
                assertTrue("$name: $tag moved after it landed, at ${frame.at}: $box, $end", abs(box.top - end.top) < 0.5f && abs(box.left - end.left) < 0.5f)
            }
        }
        // It hands over in the very frame it goes: its row is drawn there already.
        assertNull(layout.carry)
    }

    /** The picture came down exactly where its row (without its room at the sides) or tile then stands. */
    private fun assertLandsOn(id: String, frames: List<Frame>, name: String) {
        val picture = frames.last { it.picture != null }.picture!!
        val rows = frames.last().rows
        val place = rows[tile(id)] ?: rows[row(id)]?.let { Rect(it.left + 16, it.top, it.right - 16, it.bottom) } ?: error("$name: $id isn't drawn")
        assertTrue("$name: $picture isn't $place", listOf(picture.left - place.left, picture.top - place.top, picture.right - place.right, picture.bottom - place.bottom).all { abs(it) <= 1f })
    }

    private fun assertDrop(frames: List<Frame>, id: String, name: String) {
        assertContinuous(frames, name)
        assertRests(frames, name)
        assertLandsOn(id, frames, name)
    }

    // Tests.

    @Test fun aRecentIsPinnedAtTheLineAndNothingMovesUntilItIs() {
        home()
        val above = spot("b", dy = 0.05f)
        val frames = carry(spot("h"), above to 42, above to 24)
        assertEquals(listOf("a", "h", "b"), widgets[0])
        assertDrop(frames, "h", "pin")
        // The recents part while it passes them; the pins never do.
        val pins = setOf(row("a"), row("b"), tile("c"), tile("d"), tile("e"), tile("f"))
        assertStill(frames, "pin") { it in pins }
    }

    /** The forms stand against the cards' far side, in this order: small, large, small and apart. */
    private fun formAt(index: Int, y: Float): Offset {
        val right = PHONE_WIDTH - 16 - HomeLanding.FORM_INSET
        return Offset(
            when (index) {
                0 -> right - HomeLanding.ICON_WIDTH * 1.5f - HomeLanding.AVATAR_WIDTH - 2 * HomeLanding.FORM_GAP
                1 -> right - HomeLanding.ICON_WIDTH - HomeLanding.FORM_GAP - HomeLanding.AVATAR_WIDTH / 2
                else -> right - HomeLanding.ICON_WIDTH / 2
            },
            y,
        )
    }

    private fun form(index: Int, expected: List<List<String>>, name: String) {
        home()
        val line = spot("b", dy = 0.02f)
        val on = formAt(index, line.y)
        val frames = carry(spot("h"), line to 36, line to 18, on to 24, on to 24)
        assertEquals(expected, widgets)
        assertDrop(frames, "h", name)
        val pins = setOf(row("a"), row("b"), tile("c"), tile("d"), tile("e"), tile("f"))
        assertStill(frames, name) { it in pins }
    }

    @Test fun movingRightPicksASmallIcon() = form(0, listOf(listOf("a", "b"), listOf("c", "d", "e", "h"), listOf("f")), "form icon")
    @Test fun furtherALargeAvatar() = form(1, listOf(listOf("a", "b"), listOf("c", "d", "e"), listOf("f", "h")), "form large")
    @Test fun andFurtherASectionOfItsOwnThatNeverSplitsAList() = form(2, listOf(listOf("a", "b"), listOf("h"), listOf("c", "d", "e"), listOf("f")), "form apart")

    @Test fun aLargeAvatarGoesAmongTheSmallIcons() {
        home()
        val to = spot("c", dx = 0.9f)
        val frames = carry(spot("f"), to to 36, to to 18)
        assertEquals(listOf(listOf("a", "b"), listOf("c", "f", "d", "e")), widgets)
        assertDrop(frames, "f", "large to small")
        assertStill(frames, "large to small")
    }

    @Test fun aSmallIconGoesAmongTheLarge() {
        home()
        val to = spot("f", dx = 0.9f)
        val frames = carry(spot("d"), to to 36, to to 18)
        assertEquals(listOf(listOf("a", "b"), listOf("c", "e"), listOf("f", "d")), widgets)
        assertDrop(frames, "d", "small to large")
    }

    /**
     * As a line of avatars gives its tiles another width, each name stays under its picture in every frame and is cut
     * once, for the width its tile comes to: not letter by letter on the way.
     */
    private fun assertNamed(name: String, tiles: List<String>, start: Offset, to: Offset, expected: List<String>) {
        val seen = tiles.associateWith { ArrayList<Pair<Int, Int>>() }
        var astray = 0f to ""
        carry(start, to to 36, to to 18) { at ->
            for (id in tiles) {
                val within = hasAnyAncestor(hasTestTag(tile(id)))
                val label = rule.onAllNodes(hasText(names.getValue(id)) and within, useUnmergedTree = true).fetchSemanticsNodes().singleOrNull() ?: continue
                val mark = rule.onNode(hasTestTag(HomeLayoutTags.mark("agent-a-$id")), useUnmergedTree = true).fetchSemanticsNode()
                val off = abs(label.positionInRoot.x + label.size.width / 2f - mark.positionInRoot.x - mark.size.width / 2f) / density
                if (off > astray.first) astray = off to "$id at $at"
                val laid = ArrayList<TextLayoutResult>().also { label.config[SemanticsActions.GetTextLayoutResult].action!!(it) }.single()
                val cut = laid.getLineEnd(0, visibleEnd = true)
                if (seen.getValue(id).lastOrNull()?.second != cut) seen.getValue(id) += at to cut
            }
        }
        println("CARRY $name names: astray $astray, letters shown $seen")
        assertEquals(expected, widgets.last())
        assertTrue("$name: a name is $astray off its picture", astray.first <= 1f)
        for ((id, cuts) in seen) assertTrue("$name: $id's name was cut anew on the way: $cuts", cuts.size in 1..2)
    }

    @Test fun namesStayUnderTheirPicturesAsTwoAvatarsBecomeThree() {
        home(listOf(list("pins", "a"), avatars("large", "f", "j")), listOf("g", "h", "i", "k", "l"))
        assertNamed("two to three", listOf("f", "j"), spot("a"), spot("j", dx = 0.9f), listOf("f", "j", "a"))
    }

    @Test fun namesStayUnderTheirPicturesAsThreeAvatarsBecomeTwo() {
        home(listOf(avatars("large", "f", "j", "c")), listOf("g", "h", "i", "k", "l"))
        assertNamed("three to two", listOf("f", "j"), spot("c"), spot("h", dy = 0.05f), listOf("f", "j"))
    }

    @Test fun aNameStaysUnderItsPictureAsOneAvatarBecomesTwo() {
        home(listOf(list("pins", "a"), avatars("large", "j")), listOf("g", "h", "i", "k", "l"))
        assertNamed("one to two", listOf("j"), spot("a"), spot("j", dx = 0.9f), listOf("j", "a"))
    }

    @Test fun aNameStaysUnderItsPictureAsTwoAvatarsBecomeOne() {
        home(listOf(avatars("large", "j", "c")), listOf("g", "h", "i", "k", "l"))
        assertNamed("two to one", listOf("j"), spot("c"), spot("h", dy = 0.05f), listOf("j"))
    }

    @Test fun anIconGoesFromOneSectionToAnother() {
        home(listOf(icons("one", "a", "b", "c", "d", "e"), icons("two", "f")))
        val to = spot("f", dx = 0.1f)
        val frames = carry(spot("b"), to to 36, to to 18)
        assertEquals(listOf(listOf("a", "c", "d", "e"), listOf("b", "f")), widgets)
        assertDrop(frames, "b", "icons to icons")
    }

    @Test fun anIconMovesInItsOwnGridWhichPartsForIt() {
        home(listOf(icons("one", "a", "b", "c", "d", "e", "f")))
        val to = spot("f", dx = 0.8f)
        val frames = carry(spot("a"), to to 36, to to 24)
        assertEquals(listOf(listOf("b", "c", "d", "e", "f", "a")), widgets)
        assertDrop(frames, "a", "within a grid")
    }

    @Test fun draggedDownIntoTheListAnIconIsUnpinned() {
        home()
        val to = spot("i", dy = 0.02f)
        val frames = carry(spot("d"), to to 42, to to 18)
        assertEquals(listOf(listOf("a", "b"), listOf("c", "e"), listOf("f")), widgets)
        assertEquals(listOf("g", "h", "d", "i"), recents.take(4))
        assertDrop(frames, "d", "unpin")
        assertStill(frames, "unpin")
    }

    @Test fun theLastPinnedRowDraggedDownTakesItsSectionAlong() {
        home(listOf(list("pins", "a"), icons("icons", "c", "d")))
        val to = spot("h", dy = 0.02f)
        val frames = carry(spot("a"), to to 42, to to 18)
        assertEquals(listOf(listOf("c", "d")), widgets)
        assertEquals(listOf("g", "a", "h"), recents.take(3))
        assertDrop(frames, "a", "last out")
    }

    @Test fun aRecentMovesAmongTheRecentsWithWhatNestsUnderIt() {
        home()
        val down = spot("k", dy = 0.9f)
        val back = spot("h", dy = 0.2f)
        val frames = carry(spot("i"), down to 42, down to 18, back to 42, back to 24)
        assertEquals(listOf("g", "i", "h", "j"), recents.take(4))
        assertContinuous(frames, "recents")
        assertRests(frames, "recents")
        assertStill(frames, "recents") { it.startsWith(TILE) || it == row("a") || it == row("b") }
    }

    @Test fun aWholeSectionMovesByItsHandle() {
        home()
        val handle = rule.onNode(hasTestTag(HomeLayoutTags.handle("icons")), useUnmergedTree = true).fetchSemanticsNode()
        assertEquals("28 by 4", 28 to 4, (handle.size.width / density).toInt() to (handle.size.height / density).toInt())
        val start = (handle.positionInRoot + Offset(handle.size.width / 2f, handle.size.height / 2f)) / density
        val top = Offset(start.x, box("a").top - 10)
        val frames = carry(start, top to 36, top to 18, hold = 16)
        assertEquals(listOf(listOf("c", "d", "e"), listOf("a", "b"), listOf("f")), widgets)
        assertStill(frames, "section")
        assertContinuous(frames, "section")
        assertRests(frames, "section")
    }

    /** The middle of a folder's row takes it in, without a row moving; its edges land beside it. */
    /** A section in the hand leaves its place empty, whatever it holds: nothing of it is drawn twice. */
    private fun assertLeavesNothing(section: String, item: String, away: Offset) {
        val handle = rule.onNode(hasTestTag(HomeLayoutTags.handle(section)), useUnmergedTree = true).fetchSemanticsNode()
        val start = (handle.positionInRoot + Offset(handle.size.width / 2f, handle.size.height / 2f)) / density
        val list = rule.onNode(hasTestTag(AgentHomeTags.LIST))
        val origin = list.fetchSemanticsNode().positionInRoot
        val place = box(item)
        var left = -1
        carry(start, away to 30, away to 20, hold = 16) { at ->
            if (at != 45) return@carry
            val shot = list.captureToImage().toPixelMap()
            val page = shot[2, 40]
            left = 0
            for (y in (place.top * density - origin.y).toInt() + 2 until (place.bottom * density - origin.y).toInt() - 2 step 2)
                for (x in (place.left * density - origin.x).toInt() + 2 until (place.right * density - origin.x).toInt() - 2 step 2) if (shot[x, y] != page) left++
        }
        println("CARRY section $section left $left")
        assertEquals("$section: dots of $item drawn in its old place", 0, left)
    }

    @Test fun aSectionOfIconsLeavesNothing() {
        home()
        assertLeavesNothing("icons", "d", Offset(205f, box("a").top - 10))
    }

    @Test fun aSectionOfAvatarsLeavesNothing() {
        home()
        assertLeavesNothing("large", "f", Offset(205f, box("a").top - 10))
    }

    @Test fun aSectionOfRowsLeavesNothing() {
        home()
        assertLeavesNothing("pins", "a", Offset(205f, box("h").top))
    }

    @Test fun theMiddleOfAFolderTakesItIn() {
        home(listOf(list("pins", "a", "folder:x", "b")), listOf("g", "h", "i"), listOf(SidebarFolder("x", "Launch", listOf("task:c"))))
        val to = spot("folder:x")
        val frames = carry(spot("h"), to to 36, to to 18)
        assertEquals(listOf("task:c", "task:h"), server.held.folders.single().items)
        assertContinuous(frames, "folder middle")
        assertRests(frames, "folder middle")
        assertStill(frames, "folder middle") { it in setOf(row("a"), row("folder:x"), row("b")) }
    }

    @Test fun theEdgeOfAFolderDoesNot() {
        home(listOf(list("pins", "a", "folder:x", "b")), listOf("g", "h", "i"), listOf(SidebarFolder("x", "Launch", listOf("task:c"))))
        val to = spot("folder:x", dy = 0.12f)
        val frames = carry(spot("h"), to to 36, to to 18)
        assertEquals(listOf("task:c"), server.held.folders.single().items)
        assertEquals(listOf("a", "h", "folder:x", "b"), widgets[0])
        assertDrop(frames, "h", "folder edge")
    }

    /** The server says nothing for a second, and someone else's activity is read meanwhile: a landed row stays. */
    @Test fun aLateAnswerMovesNothing() {
        home()
        gate = CompletableDeferred()
        val above = spot("a", dy = 0.05f)
        val frames = carry(spot("h"), above to 30, above to 12, watch = 130) { frame ->
            // 0.7 s after it was let go, a read without the change; at 1 s the answer.
            if (frame == 42 + 44) server.events.tryEmit(com.slopus.happy.agent.AgentEvent(null, com.slopus.happy.agent.AgentEvent.HELLO, kotlinx.serialization.json.JsonObject(emptyMap())))
            if (frame == 42 + 62) gate!!.complete(Unit)
        }
        assertEquals(listOf("h", "a", "b"), widgets[0])
        assertDrop(frames, "h", "late")
    }

    /** A widget made here is named by the server long after it is drawn: not one of its rows is drawn anew. */
    @Test fun aNewSectionNamedLateMovesNothing() {
        home()
        gate = CompletableDeferred()
        val line = spot("b", dy = 0.02f)
        val on = formAt(2, line.y)
        val frames = carry(spot("h"), line to 36, line to 12, on to 24, on to 12, watch = 130) { if (it == 84 + 60) gate!!.complete(Unit) }
        assertEquals(4, widgets.size)
        assertDrop(frames, "h", "named late")
    }

    /** Refused, it glides back to where it stood, like any change of the list; it never cuts there. */
    @Test fun aRefusalGoesBackWithoutAJump() {
        home()
        gate = CompletableDeferred()
        val above = spot("a", dy = 0.05f)
        val frames = carry(spot("h"), above to 30, above to 12, watch = 130) {
            if (it == 42 + 40) {
                server.refuseNext = "too_many_pinned"
                gate!!.complete(Unit)
            }
        }
        assertEquals(listOf("a", "b"), widgets[0])
        assertTrue(store.state.value.failed)
        assertContinuous(frames.filter { it.rows.isNotEmpty() }, "refused")
    }

    /** Let go where it stood, or taken away by the system, it goes back and nothing is asked. */
    @Test fun aGestureTakenAwayPutsItBack() {
        home()
        val above = spot("a", dy = 0.05f)
        val frames = carry(spot("h"), above to 30, above to 12, cancel = true)
        assertTrue(server.asked.isEmpty())
        assertDrop(frames, "h", "cancelled")
    }

    /** Down the list and up again it scrolls under the picture, and lands where it is let go. */
    @Test fun nearAnEdgeTheListScrollsUnderIt() {
        home(more = 20)
        val foot = Offset(140f, 850f)
        val frames = carry(spot("a"), foot to 40, foot to 90, Offset(140f, 500f) to 20, Offset(140f, 500f) to 20)
        assertEquals("the last item out of nothing: b stays", listOf("b"), widgets[0])
        assertTrue("it went down the list: $recents", recents.indexOf("a") > 6)
        assertDrop(frames.filter { it.at >= 131 }, "a", "after scrolling")
    }

    @Test fun whatItAimsAtNeverFlickers() {
        home()
        val start = spot("h")
        val top = box("a").top
        val seen = ArrayList<HomeLanding.Landing>()
        carry(start, Offset(start.x, top) to (start.y - top).toInt(), cancel = true) { layout.aimed?.landing?.let { landing -> if (landing != seen.lastOrNull()) seen += landing } }
        assertTrue(seen.size > 4)
        assertEquals("it came back to one", seen.distinct(), seen)
        assertTrue(server.asked.isEmpty())
    }

    @Test fun rightToLeftItAllMirrors() {
        home(rtl = true)
        val line = spot("b", dx = 0.65f, dy = 0.02f)
        val on = formAt(1, line.y).let { Offset(PHONE_WIDTH - it.x, it.y) }
        val frames = carry(spot("h", dx = 0.65f), line to 36, line to 18, on to 24, on to 24)
        assertEquals(listOf("f", "h"), widgets[2])
        assertDrop(frames, "h", "right to left")
    }

    @Test fun atALargerTextSizeItLandsInTheTallerRow() {
        home(fontScale = 1.6f)
        val above = spot("b", dy = 0.05f)
        val frames = carry(spot("g"), above to 42, above to 24)
        assertEquals(listOf("a", "g", "b"), widgets[0])
        assertTrue(box("g").height > 52)
        assertDrop(frames, "g", "larger text")
    }

    @Test @Config(qualifiers = "w1280dp-h800dp-land-xhdpi") fun onATabletItLandsInTheColumn() {
        home()
        val above = spot("b", dy = 0.05f)
        val frames = carry(spot("h"), above to 42, above to 24)
        assertEquals(listOf("a", "h", "b"), widgets[0])
        assertDrop(frames, "h", "tablet")
    }

    @Test fun withMotionReducedItIsThereAtOnce() {
        Settings.Global.putFloat(ApplicationProvider.getApplicationContext<android.content.Context>().contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 0f)
        home()
        val above = spot("b", dy = 0.05f)
        val frames = carry(spot("h"), above to 42, above to 24)
        assertEquals(listOf("a", "h", "b"), widgets[0])
        assertRests(frames, "reduced", within = 3)
    }

    /** A row or a tile carried to the right, a widget by its handle too, never pulls the drawer around home open; a swipe there still does. */
    @Test fun aDragToTheRightNeverOpensTheDrawer() {
        val drawer = DrawerState(DrawerValue.Closed)
        home { content -> ModalNavigationDrawer({ ModalDrawerSheet(Modifier.width(300.dp)) { } }, drawerState = drawer, content = content) }
        val shut = drawer.currentOffset
        val handle = box("c").let { Offset(PHONE_WIDTH / 2f, it.top - 3) }
        for ((name, start) in listOf("row" to spot("h", dx = 0.1f), "tile" to spot("c", dx = 0.3f), "handle" to handle)) {
            carry(start, start + Offset(180f, 0f) to 20, start + Offset(190f, -8f) to 10, hold = if (name == "handle") 16 else 40, cancel = true, watch = 60) { assertEquals("$name: the drawer moved at $it", shut, drawer.currentOffset) }
            assertNull(layout.carry)
        }
        val start = spot("h", dx = 0.1f)
        touch({ down(it) }, start)
        for (step in 1..20) {
            touch({ moveTo(it, delayMillis = 0) }, start + Offset(9f * step, 0f))
            rule.mainClock.advanceTimeByFrame()
        }
        assertTrue("a swipe opens it", drawer.currentOffset > shut + 100)
        touch({ up() }, start + Offset(180f, 0f))
    }

    /** What is carried is said once to a screen reader in every frame: where the list has it, never its picture, nor a tile on its way out. */
    @Test fun whatIsCarriedIsSaidOnce() {
        home(listOf(list("pins", "a", "b"), icons("icons", "c")))
        val to = spot("h", dy = 0.02f)
        fun said(name: String) = rule.onAllNodes(hasText(name, substring = true) or hasContentDescription(name, substring = true)).fetchSemanticsNodes().size
        val counts = ArrayList<Int>()
        carry(spot("c"), to to 30, to to 12) { counts += said("Research") }
        assertEquals("tile to row: $counts", listOf(1), counts.distinct())
        counts.clear()
        carry(spot("h"), spot("a", dy = 0.05f) to 30, spot("a", dy = 0.05f) to 12) { counts += said("Landing page copy") }
        assertEquals("row to row: $counts", listOf(1), counts.distinct())
    }

    /** The frame the picture goes, the list draws the very same thing: a row, a small icon and a large avatar. */
    @Test fun handingOverChangesNothingOnScreen() {
        // With its press's light too, which runs on Android's own clock, not the test's: none is left waiting on the row.
        home()
        fun shot() = rule.onNode(hasTestTag(AgentHomeTags.LIST)).captureToImage().toPixelMap()
        fun check(name: String, start: Offset, vararg legs: Pair<Offset, Int>) {
            var with: PixelMap? = null
            var after: PixelMap? = null
            carry(start, *legs) {
                val landing = layout.carry?.landing
                if (landing != null && landing.since > 0.2f) with = shot() else if (landing == null && with != null && after == null) after = shot()
            }
            val one = with!!
            val other = after!!
            var differ = 0
            var most = 0f
            for (y in 0 until one.height step 2) for (x in 0 until one.width step 2) {
                val a = one[x, y]
                val b = other[x, y]
                val far = maxOf(abs(a.red - b.red), abs(a.green - b.green), abs(a.blue - b.blue))
                if (far > 0.02f) differ++
                most = maxOf(most, far)
            }
            println("CARRY $name hands over: $differ of ${one.width * one.height / 4} pixels differ, by $most at most")
            // An edge of a mark may round another way: nothing anyone sees.
            assertTrue("$name: $differ pixels change by up to $most as it hands over", differ < 20 && most < 0.05f)
        }
        val line = spot("b", dy = 0.05f)
        check("row put back", spot("i"), spot("g") to 24, spot("i") to 24, spot("i") to 12)
        check("row", spot("h"), line to 24, line to 12)
        check("icon", spot("g"), spot("d", dx = 0.9f) to 24, spot("d", dx = 0.9f) to 12)
        check("avatar", spot("k"), spot("f", dx = 0.9f) to 24, spot("f", dx = 0.9f) to 12)
        check("tile to row", spot("c"), spot("j", dy = 0.05f) to 24, spot("j", dy = 0.05f) to 12)
    }

    /**
     * What is more than its picture shows, an entry with others nested under it, comes in under the picture before that
     * goes: in no frame on its way down is its title gone.
     */
    @Test fun whatIsSetDownWithMoreUnderItIsNeverGone() {
        home()
        fun check(name: String, vararg legs: Pair<Offset, Int>) {
            val seen = ArrayList<Pair<Int, Int>>()
            carry(spot("i"), *legs) { at ->
                if (layout.carry?.landing == null && seen.isEmpty()) return@carry
                val list = rule.onNode(hasTestTag(AgentHomeTags.LIST))
                val shot = list.captureToImage().toPixelMap()
                val origin = list.fetchSemanticsNode().positionInRoot
                // Where the picture is, then where its row is.
                val box = boxes().let { it[HomeLayoutTags.CARRY] ?: it.getValue(row("i")) }
                var ink = 0
                for (y in (box.top * density - origin.y).toInt() + 3 until (box.bottom * density - origin.y).toInt() - 3 step 2)
                    for (x in (60 * density).toInt() until (260 * density).toInt() step 2) if (y in 0 until shot.height && shot[x, y].red < 0.55f) ink++
                seen += at to ink
            }
            val whole = seen.last().second
            println("CARRY $name set down: ${seen.minOf { it.second }} of $whole at least")
            assertTrue("$name: its title went to ${seen.minBy { it.second }} of $whole", whole > 50 && seen.all { it.second > whole * 0.6f })
        }
        check("put back", spot("g") to 24, spot("i") to 24, spot("i") to 12)
        check("moved", spot("k", dy = 0.9f) to 24, spot("k", dy = 0.9f) to 12)
    }

    /**
     * No row is covered by the empty place of what is carried, nor does its card open a hole between two rows, in any
     * frame: a row's mark and words are drawn in full wherever the picture isn't over them. Positions alone don't say.
     */
    private fun assertNothingCovered(name: String, start: Offset, vararg legs: Pair<Offset, Int>) {
        fun shot() = rule.onNode(hasTestTag(AgentHomeTags.LIST)).captureToImage().toPixelMap()
        val origin = rule.onNode(hasTestTag(AgentHomeTags.LIST)).fetchSemanticsNode().positionInRoot
        val dark = { shot: PixelMap, x: Int, y: Int -> shot[x, y].let { it.red < 0.55f && it.alpha > 0.9f } }
        /** The ink of a row's words, and how much of it stands over the page, not its card. */
        fun ink(shot: PixelMap, box: Rect): Int {
            var ink = 0
            val rows = (box.top * density - origin.y).toInt() + 3 until (box.bottom * density - origin.y).toInt() - 3
            for (y in rows step 2) for (x in (box.left * density + 60 * density).toInt() until (box.right * density - 40 * density).toInt() step 2) if (y in 0 until shot.height && dark(shot, x, y)) ink++
            return ink
        }
        val page = shot()[2, 40]
        val rest = shot().let { shot -> boxes().filterKeys { it.startsWith(ROW + "agent") }.mapValues { ink(shot, it.value) } }
        val faults = ArrayList<String>()
        var frames = 0
        carry(start, *legs, watch = 40) { at ->
            // As the last frame drew it.
            val shot = shot()
            val all = boxes()
            val picture = all[HomeLayoutTags.CARRY]?.let { Rect(it.left - 12, it.top - 6, it.right + 12, it.bottom + 14) }
            val rows = all.filterKeys { it in rest && layout.hides(it.removePrefix(ROW)) != true }
            frames++
            for ((tag, box) in rows) {
                if (picture != null && picture.top < box.bottom && picture.bottom > box.top) continue
                val seen = ink(shot, box)
                if (seen < rest.getValue(tag) * 0.85f) faults += "$tag at $at: $seen of ${rest.getValue(tag)}"
            }
            // Down the recents, from their first row to their last: card all the way.
            val recents = rows.filterKeys { tag -> layout.sections.last().keys.any { tag == row(it.removePrefix("task:")) } }.values
            val x = (24 * density).toInt()
            for (y in (recents.minOf { it.top } * density - origin.y + 30 * density).toInt() until (recents.maxOf { it.bottom } * density - origin.y - 30 * density).toInt().coerceAtMost(shot.height) step 3) {
                if (picture != null && y > picture.top * density - origin.y && y < picture.bottom * density - origin.y) continue
                if (shot[x, y] == page) {
                    faults += "a hole at $at, ${y / density} down"
                    break
                }
            }
        }
        println("CARRY $name covered: ${faults.size} faults in $frames frames ${faults.take(6)}")
        assertTrue("$name: ${faults.size} faults: ${faults.take(6)}", faults.isEmpty())
    }

    @Test fun nothingIsCoveredAsTheRecentsPart() {
        home()
        assertNothingCovered("recents", spot("h"), spot("k", dy = 0.9f) to 30, spot("k", dy = 0.9f) to 12)
    }

    @Test fun nothingIsCoveredAsItIsPinned() {
        home()
        assertNothingCovered("pin", spot("h"), spot("b", dy = 0.05f) to 30, spot("b", dy = 0.05f) to 12)
    }

    @Test fun nothingIsCoveredWithinAList() {
        home(listOf(list("pins", "a", "b", "c", "d", "e")), listOf("g", "h", "k"))
        assertNothingCovered("within a list", spot("a"), spot("e", dy = 0.95f) to 30, spot("e", dy = 0.95f) to 12)
    }

    @Test fun nothingIsCoveredAsItIsUnpinned() {
        home()
        assertNothingCovered("unpin", spot("a"), spot("h", dy = 0.05f) to 30, spot("h", dy = 0.05f) to 12)
    }

    /** A hold's menu gives way to carrying whole: it fades with what it offered, and never empties on its way. */
    @Test fun aMenuClosesWithWhatItOffered() {
        home()
        var open = 0
        var empty = 0
        val to = spot("d")
        fun look() {
            if (rule.onAllNodes(isPopup()).fetchSemanticsNodes().isEmpty()) return
            open++
            if (rule.onAllNodes(hasText("Unpin")).fetchSemanticsNodes().isEmpty()) empty++
        }
        carry(spot("c"), to to 30, cancel = true) { look() }
        println("CARRY a menu was up for $open frames, empty for $empty")
        assertTrue("it was up as it lifted", open in 1..29)
        assertEquals(0, empty)
    }

    /** Held still its picture is made, unseen and unsaid; let go without a move it is gone. */
    @Test fun whatIsHeldIsMadeReadyBeforeItLifts() {
        home()
        val at = spot("h")
        touch({ down(it) }, at)
        repeat(40) { rule.mainClock.advanceTimeByFrame() }
        val ready = layout.ready
        assertNotNull(ready)
        assertNull(layout.carry)
        assertTrue(rule.onAllNodes(hasTestTag(HomeLayoutTags.CARRY), useUnmergedTree = true).fetchSemanticsNodes().isEmpty())
        touch({ moveTo(it, delayMillis = 0) }, at + Offset(0f, 30f))
        assertTrue("it lifts what was made", ready === layout.carry)
        touch({ cancel(delayMillis = 0) }, at)
        repeat(60) { rule.mainClock.advanceTimeByFrame() }
        assertNull(layout.ready)
        assertNull(layout.carry)
    }

    /** While it is held nothing of it is left where it stood, and the forms' shadow comes in round, never cut off square. */
    @Test fun nothingIsLeftBehindAndNoShadowIsCutOff() {
        home()
        val from = box("h")
        val forms = SemanticsMatcher("the forms") { it.config.getOrNull(SemanticsProperties.TestTag) == HomeLayoutTags.LANDING_FORMS }
        var room: PixelMap? = null
        val edges = ArrayList<Float>()
        val line = spot("b", dy = 0.05f)
        carry(spot("h"), line to 24, line to 24, watch = 0) {
            val panel = rule.onAllNodes(forms, useUnmergedTree = true).fetchSemanticsNodes().firstOrNull() ?: return@carry
            val origin = rule.onNode(hasTestTag(AgentHomeTags.LIST)).fetchSemanticsNode().positionInRoot
            val shot = rule.onNode(hasTestTag(AgentHomeTags.LIST)).captureToImage().toPixelMap()
            room = shot
            // Just inside its box's lower corner, and just outside.
            val x = (panel.positionInRoot.x - origin.x).toInt()
            val foot = (panel.positionInRoot.y - origin.y).toInt() + panel.size.height
            edges += abs(shot[x + 2, foot - 3].red - shot[x - 2, foot - 3].red)
        }
        println("CARRY the forms' corner: " + edges.joinToString(" "))
        assertTrue(edges.size > 5)
        assertTrue("its shadow is cut off: ${edges.max()}", edges.max() < 0.012f)
        // The recents have closed up over its room but for the ground it keeps: one colour all along, title and mark gone.
        val origin = rule.onNode(hasTestTag(AgentHomeTags.LIST)).fetchSemanticsNode().positionInRoot
        val shot = room!!
        val colors = HashSet<androidx.compose.ui.graphics.Color>()
        for (y in (from.top * density + 6).toInt() until (from.bottom * density - 6).toInt() step 2) for (x in ((from.left + 24) * density).toInt() until ((from.right - 24) * density).toInt() step 2) colors += shot[x - origin.x.toInt(), y - origin.y.toInt()]
        println("CARRY left behind: ${colors.size} colours $colors")
        assertEquals("something is left where it stood", 1, colors.size)
    }

    /** The list's rows stand exactly where a carry reckons them, at any text size, or it would land beside them. */
    @Test fun everyRowStandsWhereItIsReckoned() {
        home(folders = listOf(SidebarFolder("x", "Launch", listOf("task:c"))), widgets = usual + list("more", "folder:x"), open = setOf("x"), fontScale = 1.3f)
        val content = HomeListContent(layout.items, (PHONE_WIDTH * density).toInt(), Density(density, 1.3f), emptyMap())
        val drawn = list.layoutInfo.visibleItemsInfo.associate { it.key to it.size }
        val known = content.items.withIndex().filter { (_, item) -> !content.learns(item) && item.key in drawn }
        assertTrue(known.size > 12)
        for ((index, item) in known) assertEquals(item.key, drawn[item.key], content.heights[index])
        assertNotNull(drawn["section-tasks"])
    }

    private companion object {
        const val PHONE_WIDTH = 411
        val ROW = AgentHomeTags.row("")
        val TILE = HomeLayoutTags.tile("")
        /** A row's and a picture's glide in frames, and how much of its way either goes in one at most. */
        const val GLIDE = 15
        const val STEP = 0.25f
    }
}
