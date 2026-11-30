package com.slopus.happy.ui.call

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.call.CallActivity
import com.slopus.happy.call.CallProblem
import com.slopus.happy.call.CallState
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertBox
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.ProvideWindowLayout
import com.slopus.happy.ui.layout.WindowLayout
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The voice call's bar over the window ([CallFrame]): it pushes what is under
 * it down by its height, never covers it, and lays its row out at its foot.
 * The test window has no status bar, so the bar is its 48 dp least.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CallBarLayoutTest {
    @get:Rule val rule = createComposeRule()

    private val state = MutableStateFlow<CallState>(CallState.Idle)
    private var ended = 0
    private var mutes = 0
    private var paywalls = 0

    private fun show() = rule.setHappyContent {
        CallFrame(state, MutableStateFlow(0f), onMute = { mutes++ }, onEnd = { ended++ }, onPaywall = { paywalls++ }) {
            Box(Modifier.fillMaxSize().testTag("page"))
        }
    }

    @Test
    fun withNoCallTheWindowIsTheWindow() {
        show()
        assertBox("page", rule.node("page").bounds, 0.dp, 0.dp, 411.dp, 891.dp)
        rule.node(CallBarTags.BAR).assertDoesNotExist()
    }

    @Test
    fun aCallPushesThePageDownByTheBarAndLaysItsRowAtTheFoot() {
        show()
        // The waves and the clock run while a call is live: the clock is moved by hand.
        rule.mainClock.autoAdvance = false
        state.value = CallState.Active(CallActivity.Listening, muted = false, since = android.os.SystemClock.elapsedRealtime())
        rule.mainClock.advanceTimeBy(CallBarSpec.MOTION_MS + 100L)
        val bar = rule.node(CallBarTags.BAR).bounds
        assertBox("bar", bar, 0.dp, 0.dp, 411.dp, CallBarSpec.minHeight)
        // Pushed, not covered: the page starts at the bar's foot and keeps the rest of the window.
        assertBox("page", rule.node("page").bounds, 0.dp, bar.bottom, 411.dp, 891.dp - bar.bottom)
        // Mute and end take a touch in 48 dp squares on the bar's foot, at its ends.
        assertBox("mute", rule.node(CallBarTags.MUTE).bounds, 0.dp, bar.bottom - 48.dp, 48.dp, 48.dp)
        assertBox("end", rule.node(CallBarTags.END).bounds, 411.dp - 48.dp, bar.bottom - 48.dp, 48.dp, 48.dp)
        // With no status bar above, the whole of each box is inside the window: 48 usable, none cut off.
        for (tag in listOf(CallBarTags.MUTE, CallBarTags.END)) {
            val box = rule.node(tag).bounds
            assertTrue("$tag starts inside the window (${box.top})", box.top >= 0.dp)
            assertTrue("$tag is 48 tall (${box.height})", box.height >= 48.dp)
        }
        // "Happy" and the clock, centred together in the row.
        val title = rule.node(CallBarTags.TITLE).bounds
        val clock = rule.node(CallBarTags.SUBTITLE).bounds
        assertDp("title and clock touch across the gap", title.right + CallBarSpec.titleSpacing, clock.left)
        assertDp("centred", 411.dp / 2, (title.left + clock.right) / 2)
        assertDp("in the row at the foot", bar.bottom - CallBarSpec.row / 2, (title.top + title.bottom) / 2)
        rule.onNodeWithText("0:00", useUnmergedTree = true).assertExists()
        rule.node(CallBarTags.MUTE).performClick()
        rule.node(CallBarTags.END).performClick()
        assertEquals(1, mutes)
        assertEquals(1, ended)
    }

    @Test
    fun midwayThePageMovesWithTheBarsFoot() {
        show()
        rule.mainClock.autoAdvance = false
        state.value = CallState.Connecting
        rule.mainClock.advanceTimeBy(CallBarSpec.MOTION_MS / 2L)
        val bar = rule.node(CallBarTags.BAR).bounds
        val page = rule.node("page").bounds
        assertTrue("on its way: ${page.top}", page.top > 0.dp && page.top < CallBarSpec.minHeight)
        // Slid from above the screen, its whole height, its foot where the page starts.
        assertDp("bar's height", CallBarSpec.minHeight, bar.height)
        assertDp("foot on the page", page.top, bar.bottom)
    }

    @Test
    fun aCallThatCantStartSaysWhyWithOnlyAClose() {
        show()
        state.value = CallState.Ended(CallProblem.NotSetUp)
        rule.waitForIdle()
        rule.onNodeWithText("Voice isn’t set up for this connection yet", useUnmergedTree = true).assertExists()
        rule.node(CallBarTags.MUTE).assertDoesNotExist()
        rule.node(CallBarTags.SUBTITLE).assertDoesNotExist()
        assertTrue(rule.node("page").bounds.top >= CallBarSpec.minHeight)
    }

    /** Free time used: the bar says so, and a tap on it is the paywall; no other ended bar opens it. */
    @Test
    fun aTapOnTheUsedUpBarIsThePaywall() {
        show()
        state.value = CallState.Ended(CallProblem.Connection)
        rule.waitForIdle()
        assertTrue(!rule.onNode(hasContentDescription("Voice call, Call ended", substring = true)).fetchSemanticsNode().config.contains(SemanticsActions.OnClick))
        state.value = CallState.Ended(CallProblem.LimitReached)
        rule.waitForIdle()
        val summary = rule.onNode(hasContentDescription("Voice call, Free voice time used", substring = true))
        assertEquals("Voice time", summary.fetchSemanticsNode().config[SemanticsActions.OnClick].label)
        summary.performClick()
        assertEquals(1, paywalls)
    }

    /** What TalkBack is given: one polite summary, and two buttons that say what they do. */
    @Test
    fun theBarReadsAsOneSummaryAndTwoButtons() {
        show()
        rule.mainClock.autoAdvance = false
        val since = android.os.SystemClock.elapsedRealtime() - 42_000
        state.value = CallState.Active(CallActivity.Listening, muted = false, since = since)
        rule.mainClock.advanceTimeBy(CallBarSpec.MOTION_MS + 100L)
        val summary = rule.onNode(hasContentDescription("Voice call, Listening", substring = true)).fetchSemanticsNode()
        val said = summary.config[SemanticsProperties.ContentDescription].single()
        assertTrue(said, said.matches(Regex("Voice call, Listening, \\d+:\\d\\d")))
        assertEquals(LiveRegionMode.Polite, summary.config[SemanticsProperties.LiveRegion])
        for ((tag, words) in listOf(CallBarTags.MUTE to "Mute microphone", CallBarTags.END to "End call")) {
            val button = rule.node(tag).fetchSemanticsNode()
            assertEquals(listOf(words), button.config[SemanticsProperties.ContentDescription])
            assertEquals(Role.Button, button.config[SemanticsProperties.Role])
            assertTrue(button.config.contains(SemanticsActions.OnClick))
        }
        rule.node(CallBarTags.MUTE).performClick()
        assertEquals(1, mutes)
        state.value = CallState.Active(CallActivity.Listening, muted = true, since = since)
        rule.mainClock.advanceTimeBy(100L)
        assertEquals(listOf("Unmute microphone"), rule.node(CallBarTags.MUTE).fetchSemanticsNode().config[SemanticsProperties.ContentDescription])
    }

    @Test
    fun theBarGoesAndThePageComesBackUp() {
        show()
        state.value = CallState.Connecting
        rule.waitForIdle()
        rule.onNodeWithText("Connecting…", useUnmergedTree = true).assertExists()
        state.value = CallState.Idle
        rule.waitForIdle()
        assertBox("page", rule.node("page").bounds, 0.dp, 0.dp, 411.dp, 891.dp)
    }

    /**
     * The slide moves the screens, never composes them again: the window's
     * layout under the bar ([ProvideWindowLayout], a static local) stays the
     * window's while the root shrinks and grows by the bar every frame, as
     * HappyApp's tablet shell sits under it.
     */
    @Test
    fun theSlideNeverComposesTheScreensUnderIt() {
        val compositions = intArrayOf(0)
        val layouts = mutableSetOf<WindowLayout>()
        rule.setHappyContent {
            CallFrame(state, MutableStateFlow(0f), onMute = {}, onEnd = {}) {
                ProvideWindowLayout(Modifier.fillMaxSize()) { CountedPage(compositions, layouts) }
            }
        }
        rule.waitForIdle()
        val composed = compositions[0]
        rule.mainClock.autoAdvance = false
        for (next in listOf(CallState.Connecting, CallState.Idle)) {
            state.value = next
            var page = rule.node("page").bounds.top
            val tops = mutableSetOf(page)
            repeat(CallBarSpec.MOTION_MS / 16 + 4) {
                rule.mainClock.advanceTimeByFrame()
                page = rule.node("page").bounds.top
                tops += page
            }
            assertTrue("the page slid with the bar: $tops", tops.size > 5)
        }
        assertEquals("composed again while the bar slid", composed, compositions[0])
        assertEquals(listOf(891.dp), layouts.map { it.height })
    }

    @Test
    fun theHeightIsTheStatusBarAndARow() {
        assertDp("no status bar", 48, CallBarSpec.height(0.dp))
        assertDp("a 24 status bar", 48, CallBarSpec.height(24.dp))
        assertDp("a punch hole's 52", 76, CallBarSpec.height(52.dp))
    }

    @Test
    fun theVoiceGlyphIsThreeRoundBars() {
        val bars = VoiceGlyphSpec.bars(24f)
        assertEquals(3, bars.size)
        assertEquals(listOf(5.55f, 10.8f, 16.05f), bars.map { Math.round(it.left * 100) / 100f })
        assertEquals(listOf(10f, 17f, 12.67f), bars.map { Math.round(it.height * 100) / 100f })
        for (bar in bars) {
            assertEquals(2.4f, bar.width, 0.001f)
            assertEquals(12f, (bar.top + bar.bottom) / 2, 0.001f)
        }
    }

    @Test
    fun theWavesReachTwentyNineBelowTheBar() {
        assertEquals(29f, CallWaves.OVERHANG)
        val waves = CallWaves(seed = 1)
        val flat = waves.crests(390f, 59f, flat = true)
        assertEquals(3, flat.size)
        assertTrue(flat.all { crest -> crest.start.y == 59f && crest.segments.all { it.to.y == 59f } })
    }
}

/** A screen under the bar that counts how often it is composed and with what window. */
@Composable
private fun CountedPage(compositions: IntArray, layouts: MutableSet<WindowLayout>) {
    val layout = LocalWindowLayout.current
    SideEffect {
        compositions[0]++
        layouts += layout
    }
    Box(Modifier.fillMaxSize().testTag("page"))
}
