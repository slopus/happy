package com.slopus.happy.ui.start

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.click
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowToast

/**
 * Ten taps on the first screen while Happy Cloud isn't offered turn it on:
 * the toggle fades in where its place was kept, on My computer, and
 * nothing else moves.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class StartCloudTapsTest {
    @get:Rule
    val rule = createComposeRule()

    private var offered by mutableStateOf(false)
    private var turnedOn = 0

    private fun show() {
        rule.setHappyContent {
            StartScreen(
                connecting = false,
                onStart = {},
                cloudOffered = offered,
                onTurnOnCloud = {
                    turnedOn++
                    offered = true
                },
            )
        }
    }

    /** A tap on the gradient between the logo and the slides, not on a control. */
    private fun tap() {
        rule.node(StartTags.CONTENT).performTouchInput { click(center.copy(y = 80.dp.toPx())) }
        rule.waitForIdle()
    }

    private fun chosen(tag: String) = rule.node(tag).assert(SemanticsMatcher.expectValue(SemanticsProperties.Selected, true))

    @Test
    fun tenTapsTurnHappyCloudOnAndNothingMoves() {
        show()
        val start = rule.node(StartTags.CONNECT).bounds
        val toggle = rule.node(StartTags.TOGGLE).bounds
        val title = rule.node(StartGalleryTags.title(0)).bounds
        assertDp("the toggle's place is kept, 16 over start", start.top - 16.dp, toggle.bottom)
        rule.onNodeWithText("Happy Cloud").assertDoesNotExist()

        repeat(9) { tap() }
        assertEquals("nine taps do nothing", 0, turnedOn)
        tap()
        assertEquals(1, turnedOn)
        assertEquals("Happy Cloud is on", ShadowToast.getTextOfLatestToast())

        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        chosen(StartTags.TOGGLE_COMPUTER)
        rule.onNodeWithText("Pair my computer").assertExists()
        assertEquals("start stays", start, rule.node(StartTags.CONNECT).bounds)
        assertEquals("the toggle comes where its place was", toggle, rule.node(StartTags.TOGGLE).bounds)
        assertDp("the slides stay", title.top, rule.node(StartGalleryTags.title(0)).bounds.top)

        repeat(10) { tap() }
        assertEquals("once offered, the taps do nothing more", 1, turnedOn)
    }

    /** Taps on a control don't count. */
    @Test
    fun tapsOnAControlDoNotCount() {
        show()
        repeat(10) { rule.node(StartTags.HELP).performTouchInput { click() } }
        assertEquals(0, turnedOn)
    }

    /** Offered from the start (PostHog's flag arriving, or the build), the taps do nothing. */
    @Test
    fun offeredAlreadyTheTapsDoNothing() {
        offered = true
        show()
        repeat(10) { tap() }
        assertEquals(0, turnedOn)
        chosen(StartTags.TOGGLE_CLOUD)
    }
}
