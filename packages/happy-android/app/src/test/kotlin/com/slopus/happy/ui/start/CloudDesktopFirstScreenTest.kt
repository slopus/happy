package com.slopus.happy.ui.start

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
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

/** mobile-cloud-desktop-first's test screen: Pair my computer's frame, its words, Continue on this phone where Start is, back alone in the bar. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CloudDesktopFirstScreenTest {
    @get:Rule
    val rule = createComposeRule()

    private val taps = mutableListOf<String>()

    private fun show(dark: Boolean = false) {
        rule.setHappyContent(dark = dark) {
            CloudDesktopFirstScreen(onBack = { taps += "back" }, onContinue = { taps += "continue" }, onOpenSite = { taps += "site" })
        }
    }

    @Test
    fun phoneLayout() {
        show()
        rule.node(HeaderTags.BAR).assertExists()
        rule.onNodeWithText("Start Happy Cloud on your computer").assertExists()
        rule.onNodeWithText(
            "Agents need your Claude or Codex sign-in, which is easiest on a computer.\n" +
                "Get Happy Desktop, sign in to Happy Cloud there, then sign in here with the same account.",
        ).assertExists()
        rule.onNodeWithContentDescription("Download from happy.engineering").assertExists()
        rule.node(CloudDesktopFirstTags.BACKGROUND).assertExists()
        rule.onNodeWithContentDescription("More").assertDoesNotExist()

        // As Pair my computer's: the TV 96, the title 24 under it, the lines 8 under that, the site 4 under; Continue where Start is.
        val art = rule.node(CloudDesktopFirstTags.ART).bounds
        val title = rule.node(CloudDesktopFirstTags.TITLE).bounds
        val description = rule.node(CloudDesktopFirstTags.DESCRIPTION).bounds
        val site = rule.node(CloudDesktopFirstTags.SITE).bounds
        val proceed = rule.node(CloudDesktopFirstTags.CONTINUE).bounds
        assertDp("art", 96, art.width)
        assertDp("art square", 96, art.height)
        assertDp("title 24 under the art", art.bottom + 24.dp, title.top)
        assertDp("description 8 under the title", title.bottom + 8.dp, description.top)
        assertDp("site 4 under the description", description.bottom + 4.dp, site.top)
        assertDp("site a 40 target", 40, site.height)
        assertDp("continue where start is", PHONE_HEIGHT.dp - 24.dp - 50.dp - 44.dp, proceed.bottom)
        assertTrue("continue at least 280 wide", proceed.width >= 280.dp - 0.34.dp)
        for ((name, box) in listOf("art" to art, "title" to title, "continue" to proceed, "site" to site)) {
            assertDp("$name centred", (PHONE_WIDTH / 2f).dp, (box.left + box.right) / 2)
        }
        rule.assertActionsLabelled()
    }

    /**
     * Continue on this phone is where Start was. Its words are longer than
     * a slide's, so the TV, the same size in the same column, moves up for
     * them, as Pair my computer's would.
     */
    @Test
    fun continueIsWhereStartIs() {
        var next by mutableStateOf(false)
        rule.setHappyContent {
            if (next) {
                CloudDesktopFirstScreen({}, {}, {})
            } else {
                StartScreen(connecting = false, onStart = {}, onScan = {})
            }
        }
        val slideArt = rule.node(StartGalleryTags.art(0)).bounds
        val start = rule.node(StartTags.CONNECT).bounds
        next = true
        rule.waitForIdle()
        val art = rule.node(CloudDesktopFirstTags.ART).bounds
        assertEquals(slideArt.left, art.left)
        assertEquals(slideArt.right, art.right)
        assertDp("art square", 96, art.height)
        assertTrue("art no lower than the slides'", art.top <= slideArt.top)
        val proceed = rule.node(CloudDesktopFirstTags.CONTINUE).bounds
        assertDp("continue's top", start.top, proceed.top)
        assertDp("continue's bottom", start.bottom, proceed.bottom)
    }

    @Test
    fun continueTheSiteAndBack() {
        show()
        rule.onNodeWithText("Continue on this phone").performClick()
        rule.onNodeWithContentDescription("Download from happy.engineering").performClick()
        rule.node(HeaderTags.LEFT).performClick()
        assertEquals(listOf("continue", "site", "back"), taps)
    }

    @Test
    fun darkModeLaysOutTheSame() {
        show(dark = true)
        val proceed = rule.node(CloudDesktopFirstTags.CONTINUE).bounds
        assertDp("continue centred", (PHONE_WIDTH / 2f).dp, (proceed.left + proceed.right) / 2)
        assertDp("continue where start is", PHONE_HEIGHT.dp - 24.dp - 50.dp - 44.dp, proceed.bottom)
    }
}
