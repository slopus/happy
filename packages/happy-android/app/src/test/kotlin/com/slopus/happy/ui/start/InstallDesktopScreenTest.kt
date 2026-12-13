package com.slopus.happy.ui.start

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.unit.DpRect
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.PHONE_WIDTH
import com.slopus.happy.ui.assertActionsLabelled
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.components.HeaderTags
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private const val PHONE_HEIGHT = 891

/** The screen after Start: the TV and its words, Scan QR code at the bottom, the site, and the first screen's ⋮ under the standard bar. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class InstallDesktopScreenTest {
    @get:Rule
    val rule = createComposeRule()

    private val taps = mutableListOf<String>()

    private fun show(dark: Boolean = false) {
        rule.setHappyContent(dark = dark) {
            InstallDesktopScreen(
                scanning = false,
                customServerLabel = null,
                onBack = { taps += "back" },
                onScan = { taps += "scan" },
                onOpenSite = { taps += "site" },
                onEnterLink = { taps += "link" },
                onRestore = { taps += "restore" },
                onServer = { taps += "server" },
            )
        }
    }

    @Test
    fun phoneLayout() {
        show()
        rule.node(HeaderTags.BAR).assertExists()
        rule.onNodeWithText("Open Happy on your computer").assertExists()
        rule.onNodeWithText("Download Happy from happy.engineering").assertExists()
        rule.onNodeWithText("Follow setup until you see a\u00A0QR\u00A0code.").assertExists()
        // The two steps are all the words under the title: nothing about Link Mobile App or Settings.
        rule.onNodeWithText("Link\u00A0Mobile\u00A0App", substring = true).assertDoesNotExist()
        rule.onNodeWithText("Mobile\u00A0access", substring = true).assertDoesNotExist()
        rule.node(InstallDesktopTags.BACKGROUND).assertExists()

        // The TV 96, the title 24 under it, the steps 14 under that; Scan where Start is, over the first screen's "or" (44) and Scan (50), 24 above the bottom.
        val art = rule.node(InstallDesktopTags.ART).bounds
        val title = rule.node(InstallDesktopTags.TITLE).bounds
        val scan = rule.node(InstallDesktopTags.SCAN).bounds
        assertDp("art", 96, art.width)
        assertDp("art square", 96, art.height)
        assertDp("title 24 under the art", art.bottom + 24.dp, title.top)
        assertDp("scan where start is", PHONE_HEIGHT.dp - 24.dp - 50.dp - 44.dp, scan.bottom)
        assertTrue("scan at least 280 wide", scan.width >= 280.dp - 0.34.dp)
        for ((name, box) in listOf("art" to art, "title" to title, "scan" to scan)) {
            assertDp("$name centred", (PHONE_WIDTH / 2f).dp, (box.left + box.right) / 2)
        }
        assertSteps(title, lines = listOf(1, 1))
        rule.assertActionsLabelled()
    }

    /**
     * "1." and "2." start on one line down the block and so do the steps' words, a step's lines one under another;
     * the block is as wide as its longest line and centred, and each step has [lines] lines of 24.
     */
    private fun assertSteps(title: DpRect, lines: List<Int>, width: Int = PHONE_WIDTH) {
        val numbers = listOf("1.", "2.").map { rule.onNodeWithText(it, useUnmergedTree = true).getUnclippedBoundsInRoot() }
        val words = listOf("Download Happy from happy.engineering", "Follow setup until you see a\u00A0QR\u00A0code.")
            .map { rule.onNodeWithText(it, useUnmergedTree = true).getUnclippedBoundsInRoot() }
        assertDp("the steps 14 under the title", title.bottom + 14.dp, numbers[0].top)
        assertDp("the numbers in one column", numbers[0].left, numbers[1].left)
        assertDp("the numbers as wide as each other", numbers[0].width, numbers[1].width)
        assertDp("the words start on one line", words[0].left, words[1].left)
        assertDp("the words 8 after their number", numbers[0].right + 8.dp, words[0].left)
        assertDp("the second step 6 under the first", words[0].bottom + 6.dp, words[1].top)
        for (index in words.indices) {
            assertDp("step ${index + 1} has ${lines[index]} lines", 24 * lines[index], words[index].height)
            assertDp("step ${index + 1}'s number is on its first line", words[index].top, numbers[index].top)
        }
        assertDp("the block centred", (width / 2f).dp, (numbers[0].left + words[0].right) / 2)
        assertTrue("the block inside the 24 side padding", numbers[0].left >= 24.dp - 0.34.dp && words.maxOf { it.right } <= width.dp - 24.dp + 0.34.dp)
    }

    /** On a 360 wide phone the first step breaks before the site, which stays whole, and both wrap under their own first word. */
    @Test
    @Config(qualifiers = "w360dp-h640dp-xhdpi")
    fun onASmallPhoneTheStepsWrapUnderThemselves() {
        show()
        val title = rule.node(InstallDesktopTags.TITLE).bounds
        assertSteps(title, lines = listOf(2, 1), width = 360)
        val scan = rule.node(InstallDesktopTags.SCAN).bounds
        val steps = rule.node(InstallDesktopTags.DESCRIPTION).bounds
        assertTrue("the steps end over Scan QR code", steps.bottom <= scan.top)
        rule.node(InstallDesktopTags.SITE).performClick()
        assertEquals(listOf("site"), taps)
    }

    /** The TV is a picture here: it has no tap of its own, and nothing replays it. */
    @Test
    fun theTvIsStill() {
        show()
        rule.onNodeWithContentDescription("Play again").assertDoesNotExist()
        rule.node(InstallDesktopTags.ART).performClick()
        assertEquals(emptyList<String>(), taps)
    }

    /** The TV is where the first screen's slides have their art, and Scan where Start is. */
    @Test
    fun theArtAndTheButtonAreWhereTheFirstScreensAre() {
        var install by mutableStateOf(false)
        rule.setHappyContent {
            if (install) {
                InstallDesktopScreen(false, null, {}, {}, {}, {}, {}, {})
            } else {
                StartScreen(connecting = false, onStart = {}, onScan = {})
            }
        }
        val slideArt = rule.node(StartGalleryTags.art(0)).bounds
        val start = rule.node(StartTags.CONNECT).bounds
        install = true
        rule.waitForIdle()
        assertEquals(slideArt, rule.node(InstallDesktopTags.ART).bounds)
        val scan = rule.node(InstallDesktopTags.SCAN).bounds
        assertDp("scan's top", start.top, scan.top)
        assertDp("scan's bottom", start.bottom, scan.bottom)
    }

    /** On a tablet too the bar is the window's, as the first screen's top row is: ⋮ where Start's is, back across from it. */
    @Test
    @Config(qualifiers = "w1280dp-h800dp-xhdpi")
    fun onATabletTheMenuIsWhereTheFirstScreensIs() {
        var install by mutableStateOf(false)
        rule.setHappyContent {
            if (install) {
                InstallDesktopScreen(false, null, {}, {}, {}, {}, {}, {})
            } else {
                StartScreen(connecting = false, onStart = {}, onScan = {})
            }
        }
        val help = rule.node(StartTags.MORE).bounds
        install = true
        rule.waitForIdle()
        val menu = rule.node(InstallDesktopTags.MORE).bounds
        assertDp("⋮ at the window's end, as Start's", help.right, menu.right)
        assertTrue("back at the window's start, not the column's", rule.node(HeaderTags.LEFT).bounds.left < 16.dp)
    }

    @Test
    fun scanTheSiteAndBack() {
        show()
        rule.onNodeWithText("Scan QR code").performClick()
        rule.node(InstallDesktopTags.SITE).performClick()
        rule.node(HeaderTags.LEFT).performClick()
        assertEquals(listOf("scan", "site", "back"), taps)
    }

    /** ⋮ holds the self-hosted flow's other ways in, then Get help; no Happy Cloud. */
    @Test
    fun theMenuIsTheFirstScreens() {
        show()
        for ((label, tap) in listOf(
            "Enter link manually" to "link",
            "Restore Happy CLI account" to "restore",
            "Happy CLI server" to "server",
        )) {
            rule.onNodeWithContentDescription("More").performClick()
            rule.node(StartTags.MENU).assertExists()
            rule.onNodeWithText(label).performClick()
            rule.node(StartTags.MENU).assertDoesNotExist()
            assertEquals(tap, taps.last())
        }
        rule.onNodeWithContentDescription("More").performClick()
        rule.onNodeWithText("Connect to Happy Cloud").assertDoesNotExist()
        rule.onNodeWithText("Get help").performClick()
        rule.onNodeWithText("DM @Ex3NDR on X").assertExists()
    }

    @Test
    fun darkModeLaysOutTheSame() {
        show(dark = true)
        val scan = rule.node(InstallDesktopTags.SCAN).bounds
        assertDp("scan centred", (PHONE_WIDTH / 2f).dp, (scan.left + scan.right) / 2)
        assertDp("scan where start is", PHONE_HEIGHT.dp - 24.dp - 50.dp - 44.dp, scan.bottom)
    }
}
