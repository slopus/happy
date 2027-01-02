package com.slopus.happy.ui.connection

import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.DpRect
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentLinkStatus
import com.slopus.happy.agent.Wire
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertBox
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.components.GlassSpec
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.home.AccountMenuEntry
import com.slopus.happy.ui.home.HomeAnnouncement
import com.slopus.happy.ui.home.LocalHomeAnnouncements
import com.slopus.happy.ui.home.LocalHomeRowObserver
import com.slopus.happy.ui.node
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.ThemePreference
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The phone's search: the list's first item, which travels into the
 * header's row and back. At rest, on its way and open, turned round, and
 * from wherever the list was scrolled.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class HomeSearchTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val actions = AgentHomeActions({}, {}, {}, {}, {}, {})
    private val accounts = AccountMenu(listOf(AccountMenuEntry("agent-connection-1", "Studio", agent = true, active = true)))
    private val feed = AgentFeed.derive(AgentHomeLayoutTest.catalog(AgentHomeLayoutTest.big(40)))

    @Composable
    private fun Home(feed: AgentFeed = this.feed, status: AgentLinkStatus = AgentLinkStatus.Connected) =
        HappyTheme(preference = ThemePreference.Light) { AgentHomeScreen("Studio", feed, status, accounts, actions) }

    private fun show(content: @Composable () -> Unit = { Home() }) = rule.setContent(composable = content)

    private val bar get() = rule.node(AgentHomeTags.BAR).bounds
    private val pill get() = rule.node(AgentSearchTags.PILL).bounds
    private fun gone(tag: String) = rule.onAllNodesWithTag(tag, useUnmergedTree = true).assertCountEquals(0)
    private fun back() = rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }

    /** Holds the clock, and taps search: the first frame of its way. */
    private fun tap() {
        rule.mainClock.autoAdvance = false
        rule.node(AgentHomeTags.SEARCH).performClick()
        // The press takes a frame or two to be a click.
        repeat(4) {
            if (rule.onAllNodesWithTag(AgentSearchTags.PILL, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()) return
            rule.mainClock.advanceTimeByFrame()
            rule.waitForIdle()
        }
    }

    private fun frames(count: Int, each: () -> Unit = {}) = repeat(count) {
        rule.mainClock.advanceTimeByFrame()
        rule.waitForIdle()
        each()
    }

    private fun settle() {
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
    }

    @Test
    fun atRestItHeadsTheListAsWideAsTheCards() {
        show()
        assertBox("the pill", rule.node(AgentHomeTags.SEARCH).bounds, 16.dp, bar.bottom + GlassSpec.feather, 379.dp, 48.dp)
        assertTrue("over every section", rule.node(AgentHomeTags.row("section-places")).bounds.top >= rule.node(AgentHomeTags.SEARCH).bounds.bottom)
        gone(AgentSearchTags.PILL)
        gone(AgentSearchTags.FIELD)
        gone(AgentSearchTags.CLOSE)
    }

    @Test
    fun openItIsTheHeadersRowWithTheCloseAtItsEnd() {
        show()
        val header = bar
        rule.node(AgentHomeTags.SEARCH).performClick()
        rule.waitForIdle()
        assertBox("the pill", pill, 16.dp, header.bottom - 56.dp, (379 - 48 - 8).dp, 48.dp)
        assertBox("the close", rule.node(AgentSearchTags.CLOSE).bounds, (411 - 16 - 48).dp, header.bottom - 56.dp, 48.dp, 48.dp)
        assertDp("the magnifier leads", 16 + 14, rule.node(AgentSearchTags.GLYPH).bounds.left)
        rule.node(AgentSearchTags.FIELD).assertIsFocused()
        gone(AgentHomeTags.COMPOSE)
        // Clearing keeps search open; the X closes it.
        rule.node(AgentSearchTags.FIELD).performTextInput("number 3")
        rule.node(AgentSearchTags.CLEAR).performClick()
        rule.waitForIdle()
        gone(AgentSearchTags.CLEAR)
        rule.node(AgentSearchTags.CLOSE).performClick()
        rule.waitForIdle()
        gone(AgentSearchTags.PILL)
        gone(AgentSearchTags.RESULTS)
        assertEquals(header, bar)
        rule.node(AgentHomeTags.COMPOSE).assertExists()
    }

    /** One element: its first frame is the resting pill to the pixel, and every frame after goes the same way without a jump. */
    @Test
    fun itTravelsFromItsVeryPlaceInTheList() {
        show()
        val rest = rule.node(AgentHomeTags.SEARCH).bounds
        val row = rule.node(AgentHomeTags.row("agent-at1")).bounds
        tap()
        assertEquals(rest, pill)
        assertDp("the words centred", (rest.left + rest.right) / 2, rule.node(AgentSearchTags.GLYPH).bounds.let { it.left + wordsGroup() / 2 })
        // The caret is at the leading edge from the start.
        val caret = rule.node(AgentSearchTags.FIELD).bounds.left
        assertDp("the field's text", 16 + 14 + 20 + 8, caret)
        var before = pill
        var results: DpRect? = null
        var middle = false
        val density = rule.activity.resources.displayMetrics.density
        frames(40) {
            val now = pill
            assertTrue("up: $before to $now", now.top <= before.top && before.top - now.top < 24.dp)
            assertTrue("narrower", now.width <= before.width)
            assertEquals("only the end gives way", rest.left, now.left)
            // The header and the list go with it.
            val gone = rest.top - now.top
            assertDp("the list", row.top - gone, rule.node(AgentHomeTags.row("agent-at1")).bounds.top)
            assertEquals("the field waits where it ends", caret, rule.node(AgentSearchTags.FIELD).bounds.left)
            // The results stand still.
            val at = rule.node(AgentSearchTags.RESULTS).bounds
            assertEquals(results ?: at, at)
            results = at
            // As it is drawn, scaled: the unclipped bounds leave the scale out.
            val close = rule.node(AgentSearchTags.CLOSE).fetchSemanticsNode().boundsInRoot
            // Scaled to nothing it has no bounds of its own.
            if (gone > 1.dp) assertEquals("the close's end", rest.right.value * density, close.right, 1.1f)
            if (gone > 20.dp && gone < 50.dp) {
                middle = true
                assertTrue("the close part grown: $close", close.width > 8 * density && close.width < 44 * density)
            }
            before = now
        }
        assertTrue("seen halfway", middle)
        assertDp("there after 40 frames", bar56(), pill.top)
        settle()
    }

    /** The header's row, from the results' own ground: its foot less a 64 row, the 48 pill centred. */
    private fun bar56() = rule.node(com.slopus.happy.ui.components.GlassBarTags.BAR).bounds.bottom - 56.dp

    private fun wordsGroup() = 28.dp + rule.onNode(androidx.compose.ui.test.hasText("Search") and androidx.compose.ui.test.hasAnyAncestor(androidx.compose.ui.test.hasTestTag(AgentHomeTags.SEARCH)), useUnmergedTree = true).bounds.width

    /** The list's pill and the travelling one change places in one frame: there is always one to see. */
    @Test
    fun itIsOnScreenInEveryFrame() {
        show()
        val rest = rule.node(AgentHomeTags.SEARCH).bounds
        fun seen(what: String, top: androidx.compose.ui.unit.Dp) {
            val image = rule.onRoot().captureToImage()
            val density = image.width / 411f
            val at = image.toPixelMap()[(40 * density).toInt(), ((top.value + 6) * density).toInt()]
            assertEquals(what, com.slopus.happy.ui.theme.LightColors.surfaceHigh, at)
        }
        seen("at rest", rest.top)
        rule.mainClock.autoAdvance = false
        rule.node(AgentHomeTags.SEARCH).performTouchInput { down(center); up() }
        val shown = { rule.onAllNodesWithTag(AgentSearchTags.PILL, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        repeat(8) { i ->
            seen("opening, frame $i", if (shown()) pill.top else rest.top)
            frames(1)
        }
        rule.mainClock.advanceTimeBy(1_000)
        back()
        repeat(50) { i ->
            seen("closing, frame $i", if (shown()) pill.top else rest.top)
            frames(1)
        }
        assertTrue("back in the list", !shown())
        settle()
    }

    /** The tap's ripple, unseen while the pill is away, doesn't wait there to play when it is back. */
    @Test
    fun itComesBackWithoutTheTapsRipple() {
        show()
        val rest = rule.node(AgentHomeTags.SEARCH).bounds
        rule.mainClock.autoAdvance = false
        rule.node(AgentHomeTags.SEARCH).performTouchInput { down(center); up() }
        // No picture is taken on the way: each one draws, which lets a ripple run.
        frames(8)
        rule.mainClock.advanceTimeBy(1_000)
        back()
        frames(50)
        gone(AgentSearchTags.PILL)
        repeat(12) { i ->
            val image = rule.onRoot().captureToImage()
            val density = image.width / 411f
            assertEquals("back, frame $i", com.slopus.happy.ui.theme.LightColors.surfaceHigh, image.toPixelMap()[(100 * density).toInt(), ((rest.top.value + 6) * density).toInt()])
            frames(1)
        }
        settle()
    }

    @Test
    fun turnedRoundEitherWayItGoesOnFromWhereItIs() {
        show()
        val rest = rule.node(AgentHomeTags.SEARCH).bounds
        tap()
        frames(6)
        val out = pill
        assertTrue("on its way: $out", out.top < rest.top && out.top > bar56())
        back()
        frames(1)
        assertTrue("no jump: $out to $pill", kotlin.math.abs((pill.top - out.top).value) < 20)
        frames(8)
        val returning = pill
        assertTrue("on its way back: $returning", returning.top > bar56())
        rule.node(AgentSearchTags.PILL).performClick()
        frames(1)
        assertTrue("no jump: $returning to $pill", kotlin.math.abs((pill.top - returning.top).value) < 20)
        settle()
        assertDp("open", bar56(), pill.top)
        back()
        rule.waitForIdle()
        gone(AgentSearchTags.PILL)
        assertEquals(rest, rule.node(AgentHomeTags.SEARCH).bounds)
    }

    @Test
    fun itReturnsToWhereTheListHasItScrolled() {
        show()
        rule.node(AgentHomeTags.LIST).performTouchInput { swipeUp(startY = 1500f, endY = 1500f - 40.dp.toPx() - viewConfiguration.touchSlop, durationMillis = 600) }
        rule.waitForIdle()
        val rest = rule.node(AgentHomeTags.SEARCH).bounds
        val row = rule.node(AgentHomeTags.row("agent-at1")).bounds
        assertTrue("partly under the header: $rest", rest.top < bar.bottom && rest.bottom > bar.bottom)
        tap()
        assertEquals(rest, pill)
        settle()
        assertDp("open", bar56(), pill.top)
        rule.mainClock.autoAdvance = false
        back()
        frames(60)
        settle()
        gone(AgentSearchTags.PILL)
        assertEquals(rest, rule.node(AgentHomeTags.SEARCH).bounds)
        assertEquals(row, rule.node(AgentHomeTags.row("agent-at1")).bounds)
    }

    /** Restored open: there at once, though the list's place left the pill behind; closing leaves the list be. */
    @Test
    fun restoredOpenItIsOpenAtOnce() {
        val tester = StateRestorationTester(rule)
        tester.setContent { Home() }
        rule.node(AgentHomeTags.SEARCH).performClick()
        rule.waitForIdle()
        rule.node(AgentHomeTags.LIST).performScrollToIndex(20)
        val row = rule.node(AgentHomeTags.row("agent-at20")).bounds
        val open = pill
        rule.mainClock.autoAdvance = false
        tester.emulateSavedInstanceStateRestore()
        assertEquals(open, pill)
        assertDp("the close whole", 48, rule.node(AgentSearchTags.CLOSE).bounds.width)
        settle()
        back()
        rule.waitForIdle()
        gone(AgentSearchTags.PILL)
        gone(AgentHomeTags.SEARCH)
        // Nothing carried the list up while search was open: its pill was scrolled away.
        assertEquals(row, rule.node(AgentHomeTags.row("agent-at20")).bounds)
    }

    /** A frame of the way lays out and draws; no row of home is composed again for it. */
    @Test
    fun theWayComposesNoRowAgain() {
        val composed = HashMap<String, Int>()
        val observer: (String) -> Unit = { id -> composed[id] = (composed[id] ?: 0) + 1 }
        show { CompositionLocalProvider(LocalHomeRowObserver provides observer) { Home() } }
        tap()
        frames(2)
        val before = composed.toMap()
        frames(12)
        assertEquals(before, composed)
        settle()
    }

    @Test
    fun rightToLeftItIsMirrored() {
        show { CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) { Home() } }
        rule.node(AgentHomeTags.SEARCH).performClick()
        rule.waitForIdle()
        assertBox("the pill", pill, (411 - 16 - 323).dp, bar56(), 323.dp, 48.dp)
        assertBox("the close", rule.node(AgentSearchTags.CLOSE).bounds, 16.dp, bar56(), 48.dp, 48.dp)
        assertDp("the magnifier leads", 411 - 16 - 14, rule.node(AgentSearchTags.GLYPH).bounds.right)
    }

    @Test
    fun largeTextGrowsThePillInsideTheRow() {
        show { CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, 2f)) { Home() } }
        val height = HomeSearchSpec.heightOf(Density(rule.activity.resources.displayMetrics.density, 2f))
        assertTrue("taller than a row, inside the bar's: $height", height > 48.dp && height <= 64.dp)
        assertDp("the text and its room", height, rule.node(AgentHomeTags.SEARCH).bounds.height)
        rule.node(AgentHomeTags.SEARCH).performClick()
        rule.waitForIdle()
        assertDp("the open pill", height, pill.height)
        assertDp("the close as tall", height, rule.node(AgentSearchTags.CLOSE).bounds.width)
    }

    /** Search was in the header of every state; it heads each of them, clear of what they say. */
    @Test
    fun theStatesWithoutAListHaveItToo() {
        val empty = AgentFeed.derive(AgentHomeLayoutTest.catalog(Wire.bootstrap()))
        var state by mutableStateOf(empty to AgentLinkStatus.Connected)
        show { Home(state.first, state.second) }
        for ((shown, page) in listOf((empty to AgentLinkStatus.Connected) to AgentHomeTags.EMPTY, (AgentFeed.Empty to AgentLinkStatus.Revoked) to AgentHomeTags.UNAVAILABLE, (AgentFeed.Empty to AgentLinkStatus.Connecting) to AgentHomeTags.SPINNER)) {
            state = shown
            rule.waitForIdle()
            val rest = rule.node(AgentHomeTags.SEARCH).bounds
            assertBox(page, rest, 16.dp, bar.bottom + GlassSpec.feather, 379.dp, 48.dp)
            if (page != AgentHomeTags.SPINNER) assertDp("$page starts 16 under it", rest.bottom + 16.dp, rule.node(page).bounds.top)
            rule.node(AgentHomeTags.SEARCH).performClick()
            rule.waitForIdle()
            assertDp("$page: open", bar56(), pill.top)
            back()
            rule.waitForIdle()
            assertEquals(rest, rule.node(AgentHomeTags.SEARCH).bounds)
        }
    }

    /** Home's pinned notices stay over it (their own contract), go up with it, and are back where they were. */
    @Test
    fun aPinnedNoticeStaysOverItAndGoesWithIt() {
        val notice = HomeAnnouncement("n", "You're in", "Open your server", {}, {})
        show { CompositionLocalProvider(LocalHomeAnnouncements provides listOf(notice)) { Home() } }
        val card = rule.node("home.announcement.n").bounds
        val rest = rule.node(AgentHomeTags.SEARCH).bounds
        assertTrue(card.bottom <= rest.top)
        tap()
        assertEquals(rest, pill)
        settle()
        assertDp("open", bar56(), pill.top)
        back()
        rule.waitForIdle()
        assertEquals(rest, rule.node(AgentHomeTags.SEARCH).bounds)
        assertEquals(card, rule.node("home.announcement.n").bounds)
    }

    /** Animations off: nothing travels, the two fade into each other. */
    @Test
    fun withAnimationsOffItOnlyFades() {
        Settings.Global.putFloat(rule.activity.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 0f)
        try {
            show()
            val rest = rule.node(AgentHomeTags.SEARCH).bounds
            val row = rule.node(AgentHomeTags.row("agent-at1")).bounds
            tap()
            frames(5) {
                assertDp("in its place", bar56(), pill.top)
                assertEquals(rest, rule.node(AgentHomeTags.SEARCH).bounds)
                assertEquals(row, rule.node(AgentHomeTags.row("agent-at1")).bounds)
            }
            settle()
            back()
            rule.waitForIdle()
            gone(AgentSearchTags.PILL)
        } finally {
            Settings.Global.putFloat(rule.activity.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f)
        }
    }
}
