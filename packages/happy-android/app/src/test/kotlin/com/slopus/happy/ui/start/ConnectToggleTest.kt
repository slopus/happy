package com.slopus.happy.ui.start

import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.PHONE_WIDTH
import com.slopus.happy.ui.assertBox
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

/** The first screen with Happy Cloud offered: the toggle over Start, and Connect's ✕. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ConnectToggleTest {
    @get:Rule
    val rule = createComposeRule()

    private val started = mutableListOf<StartWay>()
    private var closed = 0

    private fun show(close: Boolean = false) {
        rule.setHappyContent {
            StartScreen(connecting = false, onStart = { started += it }, cloudOffered = true, onClose = if (close) ({ closed++ }) else null)
        }
    }

    private fun chosen(tag: String) = rule.node(tag).assert(SemanticsMatcher.expectValue(SemanticsProperties.Selected, true))

    /** Happy Cloud is chosen first; the toggle is as wide as Start and 16 over it. */
    @Test
    fun theToggleSitsOverStart() {
        show()
        chosen(StartTags.TOGGLE_CLOUD)
        val toggle = rule.node(StartTags.TOGGLE).bounds
        val start = rule.node(StartTags.CONNECT).bounds
        assertDp("toggle height", 48, toggle.height)
        assertDp("as wide as start", start.width, toggle.width)
        assertDp("16 over start", start.top - 16.dp, toggle.bottom)
        rule.onNodeWithText("Sign in to Happy\u00A0Cloud").assertExists()
        rule.node(StartTags.CLOSE).assertDoesNotExist()
    }

    /** A tap only chooses: the slides and Start's words change, nothing under the slides moves; Start goes the way chosen. */
    @Test
    fun aTapChoosesAndStartGoesThatWay() {
        show()
        val start = rule.node(StartTags.CONNECT).bounds
        val title = rule.node(StartGalleryTags.title(0)).bounds
        rule.node(StartTags.CONNECT).performClick()
        rule.node(StartTags.TOGGLE_COMPUTER).performClick()
        rule.waitForIdle()
        chosen(StartTags.TOGGLE_COMPUTER)
        assertEquals(listOf(StartWay.Cloud), started)
        rule.onNodeWithText("Pair my computer").assertExists()
        rule.onNodeWithText("Happy on your\u00A0computer").assertExists()
        assertEquals(start, rule.node(StartTags.CONNECT).bounds)
        assertDp("the title's top stays", title.top, rule.node(StartGalleryTags.title(0)).bounds.top)
        rule.node(StartTags.CONNECT).performClick()
        assertEquals(listOf(StartWay.Cloud, StartWay.Computer), started)
    }

    /** Connect's: ✕ at the top left, mirroring ?. */
    @Test
    fun connectHasCloseAtTheTopLeft() {
        show(close = true)
        assertBox("close", rule.node(StartTags.CLOSE).bounds, 4.dp, 4.dp, 48.dp, 48.dp)
        assertDp("help still top right", (PHONE_WIDTH - 4 - 48).dp, rule.node(StartTags.HELP).bounds.left)
        rule.node(StartTags.CLOSE).performClick()
        assertEquals(1, closed)
    }
}
