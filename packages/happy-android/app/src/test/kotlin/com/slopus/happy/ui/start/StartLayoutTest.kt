package com.slopus.happy.ui.start

import android.view.View
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpRect
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.sp
import androidx.compose.ui.unit.width
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.PHONE_WIDTH
import com.slopus.happy.ui.assertActionsLabelled
import com.slopus.happy.ui.assertBox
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
private val LARGE_TEXT = Density(3f, fontScale = 2f)

/** The first screen at phone size, at font scale 2.0 and inside the window's insets. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class StartLayoutTest {
    @get:Rule
    val rule = createComposeRule()

    private val taps = mutableListOf<String>()
    private lateinit var view: View

    private fun show(dark: Boolean = false, density: Density? = null, height: Int? = null) {
        rule.setHappyContent(dark = dark) {
            view = LocalView.current
            val screen = @Composable {
                IntroScreen(
                    scanning = false,
                    onContinue = { taps += "continue" },
                    menu = StartMenuItems(onScan = { taps += "scan" }, onEnterLink = { taps += "link" }, onRestore = { taps += "restore" }),
                )
            }
            val sized = @Composable {
                if (height != null) Box(Modifier.fillMaxWidth().height(height.dp)) { screen() } else screen()
            }
            if (density != null) CompositionLocalProvider(LocalDensity provides density, content = sized) else sized()
        }
    }

    /**
     * Continue over the room the next screens' second button has (12, 50),
     * 24 above [bottom]; the slides where every onboarding screen has them,
     * centred between the bar (64 under [top]) and the buttons.
     */
    private fun assertMiddle(gallery: DpRect, go: DpRect, bottom: Dp, top: Dp = 0.dp) {
        assertDp("continue over a second button's room", bottom - (24 + 50 + 12).dp, go.bottom)
        assertDp("slides centred over the buttons", gallery.top - (top + 64.dp), go.top - gallery.bottom)
    }

    private val gallery get() = rule.node(StartGalleryTags.GALLERY).bounds

    @Test
    fun phoneLayout() {
        show()
        // The gradient fills the window, and so does the content with no insets.
        assertBox("background", rule.node(StartTags.BACKGROUND).bounds, 0.dp, 0.dp, PHONE_WIDTH.dp, PHONE_HEIGHT.dp)
        assertBox("content", rule.node(StartTags.CONTENT).bounds, 0.dp, 0.dp, PHONE_WIDTH.dp, PHONE_HEIGHT.dp)

        // The bar every step has, 64 tall: ⋮ in its 44 glass control, 16 in, and nothing before it.
        assertDp("bar", 64, rule.node(HeaderTags.BAR).bounds.height)
        rule.node(HeaderTags.LEFT).assertDoesNotExist()
        assertBox("more", rule.node(StartTags.MORE).bounds, (PHONE_WIDTH - 16 - 44).dp, 10.dp, 44.dp, 44.dp)

        // Continue: centred across, as wide as the longest of the buttons it takes turns with, at least 280 (iOS).
        val go = rule.node(StartTags.CONTINUE).bounds
        assertDp("continue width", 280, go.width)
        assertDp("continue height", 50, go.height)
        assertDp("continue centred", (PHONE_WIDTH / 2f).dp, (go.left + go.right) / 2)

        // No logotype (Steve): the top row holds the ⋮ alone.
        rule.onNodeWithContentDescription("Happy").assertDoesNotExist()

        assertMiddle(gallery, go, PHONE_HEIGHT.dp)
        // The art's 136 slot, then the title 24 under it and its line 12 under that, in a 24-inset column.
        val art = rule.node(StartGalleryTags.art(0)).bounds
        assertBox("art", art, ((PHONE_WIDTH - 136) / 2f).dp, gallery.top, 136.dp, 136.dp)
        val title = rule.node(StartGalleryTags.title(0)).bounds
        assertBox("title", title, 24.dp, art.bottom + 24.dp, (PHONE_WIDTH - 48).dp, title.height)
        val body = rule.node(StartGalleryTags.body(0)).bounds
        assertDp("body 12 under the title", title.bottom + 12.dp, body.top)
        // Four dots, 24 targets, centred 24 under the tallest slide's words.
        val dots = rule.node(StartGalleryTags.DOTS).bounds
        assertBox("dots", dots, ((PHONE_WIDTH - 96) / 2f).dp, dots.top, 96.dp, 24.dp)
        assertTrue("dots under the words", dots.top >= body.bottom + 24.dp - 0.34.dp)
        assertDp("dots end the slides", gallery.bottom, dots.bottom)
        rule.assertActionsLabelled()
    }

    /** Continue, and a ⋮ with every way in it has no button for, then Get help with iOS's four links. */
    @Test
    fun continueAndTheMenuAreAllThereIs() {
        show()
        rule.node(StartTags.CLOSE).assertDoesNotExist()
        rule.onNodeWithText("Continue").performClick()
        rule.onNodeWithText("Scan QR code").assertDoesNotExist()
        for ((row, tap) in listOf("Scan QR code" to "scan", "Enter link manually" to "link", "Restore Happy CLI account" to "restore")) {
            rule.onNodeWithContentDescription("More").performClick()
            rule.onNodeWithText(row).performClick()
            assertEquals(tap, taps.last())
        }
        rule.onNodeWithContentDescription("More").performClick()
        rule.onNodeWithText("Get help").performClick()
        for (link in listOf("Ask on Discord", "DM @bra1n_dump on X", "DM @Ex3NDR on X", "Browse known issues", "Cancel")) {
            rule.onNodeWithText(link).assertExists()
        }
        assertEquals(listOf("continue", "scan", "link", "restore"), taps)
    }

    /** The content keeps out of the status and navigation bars; the gradient still fills the window behind them. */
    @Test
    fun contentStaysInsideTheInsets() {
        show()
        rule.runOnIdle {
            val px = view.resources.displayMetrics.density
            val insets = WindowInsetsCompat.Builder()
                .setInsets(WindowInsetsCompat.Type.statusBars(), Insets.of(0, (24 * px).toInt(), 0, 0))
                .setInsets(WindowInsetsCompat.Type.navigationBars(), Insets.of(0, 0, 0, (48 * px).toInt()))
                .build()
            ViewCompat.dispatchApplyWindowInsets(view, insets)
        }
        rule.waitForIdle()
        assertBox("background", rule.node(StartTags.BACKGROUND).bounds, 0.dp, 0.dp, PHONE_WIDTH.dp, PHONE_HEIGHT.dp)
        assertBox("content", rule.node(StartTags.CONTENT).bounds, 0.dp, 24.dp, PHONE_WIDTH.dp, (PHONE_HEIGHT - 24 - 48).dp)
        assertDp("more under the status bar", 24 + 10, rule.node(StartTags.MORE).bounds.top)
        assertMiddle(gallery, rule.node(StartTags.CONTINUE).bounds, (PHONE_HEIGHT - 48).dp, top = 24.dp)
    }

    /** Nothing here takes text: a keyboard (a dialog's) leaves the screen where it is. */
    @Test
    fun theKeyboardDoesNotMoveIt() {
        show()
        val before = rule.node(StartTags.CONTINUE).bounds
        rule.runOnIdle {
            val px = view.resources.displayMetrics.density
            val insets = WindowInsetsCompat.Builder()
                .setInsets(WindowInsetsCompat.Type.ime(), Insets.of(0, 0, 0, (300 * px).toInt()))
                .setVisible(WindowInsetsCompat.Type.ime(), true)
                .build()
            ViewCompat.dispatchApplyWindowInsets(view, insets)
        }
        rule.waitForIdle()
        assertBox("content", rule.node(StartTags.CONTENT).bounds, 0.dp, 0.dp, PHONE_WIDTH.dp, PHONE_HEIGHT.dp)
        assertEquals(before, rule.node(StartTags.CONTINUE).bounds)
    }

    /** At font scale 2.0 the words and Continue's label grow along the sp curve; the title stops at 1.2; icons and the art don't grow. */
    @Test
    fun largeText() {
        show(density = LARGE_TEXT)
        val go = rule.node(StartTags.CONTINUE).bounds
        assertTrue("continue holds its 2x line", go.height >= with(LARGE_TEXT) { 22.sp.toDp() })
        assertDp("continue centred", (PHONE_WIDTH / 2f).dp, (go.left + go.right) / 2)
        assertDp("art keeps its size", 136, rule.node(StartGalleryTags.art(0)).bounds.width)
        assertDp("more keeps its size", 44, rule.node(StartTags.MORE).bounds.width)
        // The slides rise beside more, no word under it, and 16 is kept between them and the button.
        assertTrue("16 under the top", gallery.top >= 16.dp - 0.34.dp)
        assertTrue("the title under more's row", rule.node(StartGalleryTags.title(0)).bounds.top >= rule.node(StartTags.MORE).bounds.bottom)
        assertTrue("16 over the button", go.top - gallery.bottom >= 16.dp - 0.34.dp)
    }

    /** Large text on a short window: the screen scrolls from the top instead of squeezing. */
    @Test
    fun largeTextOnAShortWindowScrolls() {
        show(density = LARGE_TEXT, height = 120)
        val content = rule.node(StartTags.CONTENT).bounds
        assertDp("the art starts beside more", content.top + 16.dp, rule.node(StartGalleryTags.art(0)).bounds.top)
        assertDp("the title starts under more's row", content.top + (16 + 40 + 8).dp, rule.node(StartGalleryTags.title(0)).bounds.top)
        rule.node(StartTags.CONTINUE).performScrollTo()
        assertTrue("continue scrolls into view", rule.node(StartTags.CONTINUE).bounds.bottom <= content.bottom + 0.34.dp)
    }

    @Test
    fun darkModeLaysOutTheSame() {
        show(dark = true)
        assertMiddle(gallery, rule.node(StartTags.CONTINUE).bounds, PHONE_HEIGHT.dp)
        assertDp("more top right", (PHONE_WIDTH - 16 - 44).dp, rule.node(StartTags.MORE).bounds.left)
    }
}
