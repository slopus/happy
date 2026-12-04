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
import androidx.compose.ui.test.onNodeWithContentDescription
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The first screen: the toggle over Start, Scan QR code under it either way, and Connect's ✕. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ConnectToggleTest {
    @get:Rule
    val rule = createComposeRule()

    private val started = mutableListOf<StartWay>()
    private var scans = 0
    private var closed = 0

    private fun show(close: Boolean = false) {
        rule.setHappyContent {
            StartScreen(connecting = false, onStart = { started += it }, onScan = { scans++ }, onClose = if (close) ({ closed++ }) else null)
        }
    }

    private fun chosen(tag: String) = rule.node(tag).assert(SemanticsMatcher.expectValue(SemanticsProperties.Selected, true))

    /** Self Hosted is chosen first; the toggle is as wide as Start and 16 over it; Happy Cloud's Waitlist pill sits on its top edge, 12 in from its end. */
    @Test
    fun theToggleSitsOverStart() {
        show()
        chosen(StartTags.TOGGLE_SELF_HOSTED)
        val toggle = rule.node(StartTags.TOGGLE).bounds
        val start = rule.node(StartTags.CONNECT).bounds
        assertDp("toggle height", 48, toggle.height)
        assertDp("as wide as start", start.width, toggle.width)
        assertDp("16 over start", start.top - 16.dp, toggle.bottom)
        rule.onNodeWithText("Pair my computer").assertExists()
        rule.node(StartTags.CLOSE).assertDoesNotExist()
        val selfHosted = rule.node(StartTags.TOGGLE_SELF_HOSTED).bounds
        val cloud = rule.node(StartTags.TOGGLE_CLOUD).bounds
        assertTrue("self hosted first", selfHosted.right <= cloud.left)
        val pill = rule.node(ConnectToggleTags.badge(1)).bounds
        assertDp("the pill straddles the top edge", toggle.top, (pill.top + pill.bottom) / 2)
        assertDp("the pill 12 in from the half's end", toggle.right - 12.dp, pill.right)
        rule.onNodeWithContentDescription("Happy Cloud, Waitlist").assertExists()
    }

    /** A tap only chooses: Start's words change, the slides (what Happy is) and everything else stay; Start goes the way chosen. */
    @Test
    fun aTapChoosesAndStartGoesThatWay() {
        show()
        val start = rule.node(StartTags.CONNECT).bounds
        val scan = rule.node(StartTags.SCAN).bounds
        val title = rule.node(StartGalleryTags.title(0)).bounds
        rule.node(StartTags.CONNECT).performClick()
        rule.node(StartTags.TOGGLE_CLOUD).performClick()
        rule.waitForIdle()
        chosen(StartTags.TOGGLE_CLOUD)
        assertEquals(listOf(StartWay.SelfHosted), started)
        rule.onNodeWithText("Self Hosted").assertExists()
        rule.onNodeWithText("Join the Happy\u00A0Cloud waitlist").assertExists()
        rule.onNodeWithText("Any\u00A0model. Your\u00A0team. One\u00A0app.").assertExists()
        assertEquals(start, rule.node(StartTags.CONNECT).bounds)
        assertEquals(scan, rule.node(StartTags.SCAN).bounds)
        assertDp("the title's top stays", title.top, rule.node(StartGalleryTags.title(0)).bounds.top)
        rule.node(StartTags.CONNECT).performClick()
        assertEquals(listOf(StartWay.SelfHosted, StartWay.Cloud), started)
    }

    /** Scan QR code is there whichever way is chosen, under a faint "or", and scans without choosing. */
    @Test
    fun scanIsThereEitherWay() {
        show()
        rule.onNodeWithText("or").assertExists()
        rule.node(StartTags.SCAN).performClick()
        rule.node(StartTags.TOGGLE_CLOUD).performClick()
        rule.waitForIdle()
        rule.onNodeWithText("or").assertExists()
        rule.node(StartTags.SCAN).performClick()
        assertEquals(2, scans)
        assertEquals(emptyList<StartWay>(), started)
    }

    /** Connect's: ✕ at the top left, mirroring ?. */
    @Test
    fun connectHasCloseAtTheTopLeft() {
        show(close = true)
        assertBox("close", rule.node(StartTags.CLOSE).bounds, 4.dp, 4.dp, 48.dp, 48.dp)
        assertDp("⋮ still top right", (PHONE_WIDTH - 4 - 48).dp, rule.node(StartTags.MORE).bounds.left)
        rule.node(StartTags.CLOSE).performClick()
        assertEquals(1, closed)
    }
}
