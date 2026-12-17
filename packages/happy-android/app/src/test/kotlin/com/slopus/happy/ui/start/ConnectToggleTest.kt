package com.slopus.happy.ui.start

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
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
import org.junit.Assert.assertFalse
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

    /** Self Hosted is chosen first; the toggle is as wide as Start and 16 over it; Happy Cloud's Beta sits on its top edge, 12 in from its end. */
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
        val beta = rule.node(ConnectToggleTags.badge(1)).bounds
        assertDp("beta straddles the top edge", toggle.top, (beta.top + beta.bottom) / 2)
        assertDp("beta 12 in from the half's end", toggle.right - 12.dp, beta.right)
        rule.onNodeWithContentDescription("Happy Cloud, Beta").assertExists()
    }

    /** The accessibility name was complete even when the words on screen ended in an ellipsis. */
    private fun wholeLabel(label: String) {
        val text = rule.onNodeWithText(label, useUnmergedTree = true)
        val layouts = mutableListOf<TextLayoutResult>()
        text.performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(layouts) }
        val layout = layouts.single()
        assertEquals(ConnectToggleSpec.label.fontSize, layout.layoutInput.style.fontSize)
        assertFalse("$label cut short", layout.hasVisualOverflow || layout.isLineEllipsized(layout.lineCount - 1))
        assertTrue("badge clear of $label", rule.node(ConnectToggleTags.badge(1)).bounds.bottom <= text.bounds.top)
    }

    @Test
    @Config(qualifiers = "w360dp-h640dp-xxhdpi")
    fun bothLabelsStayWholeAtDoubleSize() {
        rule.setHappyContent {
            CompositionLocalProvider(LocalDensity provides Density(3f, fontScale = 2f)) {
                StartScreen(connecting = false, onStart = {}, onScan = {})
            }
        }
        val toggle = rule.node(StartTags.TOGGLE).bounds
        val start = rule.node(StartTags.CONNECT).bounds
        for (tag in listOf(StartTags.TOGGLE_CLOUD, StartTags.TOGGLE_SELF_HOSTED)) {
            val choice = rule.node(tag)
            choice.assert(SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.RadioButton))
            choice.performClick()
            chosen(tag)
            wholeLabel("Self Hosted")
            wholeLabel("Happy Cloud")
            rule.onNodeWithContentDescription("Happy Cloud, Beta").assertExists()
            rule.onNodeWithText(if (tag == StartTags.TOGGLE_CLOUD) "Sign up" else "Pair my computer").assertExists()
            assertEquals(toggle, rule.node(StartTags.TOGGLE).bounds)
            assertEquals(start, rule.node(StartTags.CONNECT).bounds)
        }
    }

    @Test
    fun theCloudThumbAndWaitlistBadgeFollowTheRtlChoice() {
        rule.setHappyContent {
            CompositionLocalProvider(LocalDensity provides Density(3f, fontScale = 2f), LocalLayoutDirection provides LayoutDirection.Rtl) {
                StartScreen(connecting = false, onStart = {}, onScan = {}, waitlist = true)
            }
        }
        val cloud = rule.node(StartTags.TOGGLE_CLOUD)
        cloud.performClick()
        chosen(StartTags.TOGGLE_CLOUD)
        rule.onNodeWithContentDescription("Happy Cloud, Beta · Waitlist").assertExists()
        wholeLabel("Happy Cloud")
        val track = rule.node(StartTags.TOGGLE)
        val badge = rule.node(ConnectToggleTags.badge(1)).bounds
        assertDp("badge inset from RTL end", track.bounds.left + 12.dp, badge.left)
        assertTrue("cloud on the left", cloud.bounds.right <= rule.node(StartTags.TOGGLE_SELF_HOSTED).bounds.left)
        val pixels = track.captureToImage().toPixelMap()
        // A point inside the left thumb, well away from its words and rounded corners.
        assertEquals(StartSpec.lightText, pixels[pixels.width / 16, pixels.height / 2])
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
        rule.onNodeWithText("Sign up").assertExists()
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
