package com.slopus.happy.ui.start

import androidx.compose.ui.test.onNodeWithTag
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
                StartScreen(
                    connecting = false,
                    onStart = { taps += "start" },
                    onScan = { taps += "scan" },
                    onEnterLink = { taps += "link" },
                    onRestore = { taps += "restore" },
                    onServer = { taps += "server" },
                )
            }
            val sized = @Composable {
                if (height != null) Box(Modifier.fillMaxWidth().height(height.dp)) { screen() } else screen()
            }
            if (density != null) CompositionLocalProvider(LocalDensity provides density, content = sized) else sized()
        }
    }

    /**
     * The toggle 16 over Start, the faint "or" (20 tall, 12 either side) under
     * it, Scan QR code (50) under that and 24 above [bottom]; the slides
     * where every onboarding screen has them, centred between ⋮'s row (52
     * under [top]) and login-first's four ways to sign in (354 with what is
     * under them: the four 12 apart, the "or", Scan QR code and 24).
     */
    private fun assertMiddle(gallery: DpRect, connect: DpRect, bottom: Dp, top: Dp = 0.dp) {
        val scan = rule.node(StartTags.SCAN).bounds
        val or = rule.node(StartTags.OR).bounds
        val toggle = rule.node(StartTags.TOGGLE).bounds
        assertDp("scan 24 above the bottom", bottom - 24.dp, scan.bottom)
        assertDp("scan height", 50, scan.height)
        assertDp("or under start", connect.bottom, or.top)
        assertDp("or's line and 12 either side", 44, or.height)
        assertDp("scan under or", or.bottom, scan.top)
        assertDp("toggle 16 over start", connect.top - 16.dp, toggle.bottom)
        assertDp("slides centred above the ways to sign in", gallery.top - (top + 52.dp), bottom - 354.dp - gallery.bottom)
        assertTrue("slides over the toggle", gallery.bottom + 16.dp <= toggle.top)
    }

    private val gallery get() = rule.node(StartGalleryTags.GALLERY).bounds

    @Test
    fun phoneLayout() {
        show()
        rule.node(StartTags.CONTINUE).assertDoesNotExist()
        // No header: the gradient fills the window, and so does the content with no insets.
        rule.node(HeaderTags.BAR).assertDoesNotExist()
        assertBox("background", rule.node(StartTags.BACKGROUND).bounds, 0.dp, 0.dp, PHONE_WIDTH.dp, PHONE_HEIGHT.dp)
        assertBox("content", rule.node(StartTags.CONTENT).bounds, 0.dp, 0.dp, PHONE_WIDTH.dp, PHONE_HEIGHT.dp)

        // ⋮ top right, a 48 target 4 in.
        assertBox("more", rule.node(StartTags.MORE).bounds, (PHONE_WIDTH - 4 - 48).dp, 4.dp, 48.dp, 48.dp)

        // Connect: centred across, as wide as its label but at least 280 (iOS).
        val connect = rule.node(StartTags.CONNECT).bounds
        assertDp("connect width", 280, connect.width)
        assertDp("connect height", 50, connect.height)
        assertDp("connect centred", (PHONE_WIDTH / 2f).dp, (connect.left + connect.right) / 2)

        // No logotype (Steve): the top row holds the ⋮ alone.
        rule.onNodeWithContentDescription("Happy").assertDoesNotExist()

        // Scan QR code 24 above the bottom, as wide as Start; the slides over them.
        assertEquals(connect.left, rule.node(StartTags.SCAN).bounds.left)
        assertEquals(connect.right, rule.node(StartTags.SCAN).bounds.right)
        assertMiddle(gallery, connect, PHONE_HEIGHT.dp)
        // The art's 96 square, then the title 24 under it and its line 8 under that, in a 24-inset column.
        val art = rule.node(StartGalleryTags.art(0)).bounds
        assertBox("art", art, ((PHONE_WIDTH - 96) / 2f).dp, gallery.top, 96.dp, 96.dp)
        val title = rule.node(StartGalleryTags.title(0)).bounds
        assertBox("title", title, 24.dp, art.bottom + 24.dp, (PHONE_WIDTH - 48).dp, title.height)
        val body = rule.node(StartGalleryTags.body(0)).bounds
        assertDp("body 8 under the title", title.bottom + 8.dp, body.top)
        // Four dots, 24 targets, centred 24 under the tallest slide's words.
        val dots = rule.node(StartGalleryTags.DOTS).bounds
        assertBox("dots", dots, ((PHONE_WIDTH - 96) / 2f).dp, dots.top, 96.dp, 24.dp)
        assertTrue("dots under the words", dots.top >= body.bottom + 24.dp - 0.34.dp)
        assertDp("dots end the slides", gallery.bottom, dots.bottom)
        rule.assertActionsLabelled()
    }

    /** A phone whose only server keeps it waiting has no ✕: it chooses as everyone does, and the toggle says Waitlist. */
    @Test
    fun aPhoneKeptWaitingChoosesAndReadsWhy() {
        rule.setHappyContent {
            StartScreen(connecting = false, onStart = { taps += it.name }, onScan = { taps += "scan" }, waitlist = true)
        }
        rule.node(StartTags.CLOSE).assertDoesNotExist()
        rule.node(StartTags.TOGGLE).assertExists()
        rule.onNodeWithContentDescription("Cloud, Beta · Waitlist").assertExists()
        rule.onNodeWithText("Pair my computer").performClick()
        rule.onNodeWithText("Scan QR code").performClick()
        assertEquals(listOf("SelfHosted", "scan"), taps)
    }

    /** The toggle, Start, "or", Scan QR code, and the self-hosted flow's ⋮ top right: its ways in, then Get help with iOS's four links. */
    @Test
    fun startScanAndTheMenuAreAllThereIs() {
        show()
        rule.onNodeWithTag(StartTags.CONNECT).performClick()
        rule.onNodeWithText("or").assertExists()
        rule.onNodeWithText("Scan QR code").performClick()
        assertEquals(listOf("start", "scan"), taps)
        rule.onNodeWithContentDescription("Get help").assertDoesNotExist()
        rule.onNodeWithContentDescription("More").performClick()
        for (row in listOf("Enter link manually", "Restore Happy CLI account", "Happy CLI server")) rule.onNodeWithText(row).assertExists()
        rule.onNodeWithText("Enter link manually").performClick()
        assertEquals(listOf("start", "scan", "link"), taps)
        rule.onNodeWithContentDescription("More").performClick()
        rule.onNodeWithText("Get help").performClick()
        for (link in listOf("Ask on Discord", "DM @bra1n_dump on X", "DM @Ex3NDR on X", "Browse known issues", "Cancel")) {
            rule.onNodeWithText(link).assertExists()
        }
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
        assertDp("more under the status bar", 24 + 4, rule.node(StartTags.MORE).bounds.top)
        assertMiddle(gallery, rule.node(StartTags.CONNECT).bounds, (PHONE_HEIGHT - 48).dp, top = 24.dp)
    }

    /** Nothing here takes text: a keyboard (a dialog's) leaves the screen where it is. */
    @Test
    fun theKeyboardDoesNotMoveIt() {
        show()
        val before = rule.node(StartTags.CONNECT).bounds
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
        assertEquals(before, rule.node(StartTags.CONNECT).bounds)
    }

    /** At font scale 2.0 the words and Start's label grow along the sp curve; the title stops at 1.2; icons and the art don't grow. */
    @Test
    fun largeText() {
        show(density = LARGE_TEXT)
        val connect = rule.node(StartTags.CONNECT).bounds
        assertTrue("connect holds its 2x line", connect.height >= with(LARGE_TEXT) { 22.sp.toDp() })
        assertDp("connect centred", (PHONE_WIDTH / 2f).dp, (connect.left + connect.right) / 2)
        assertDp("art keeps its size", 96, rule.node(StartGalleryTags.art(0)).bounds.width)
        assertDp("more keeps its size", 48, rule.node(StartTags.MORE).bounds.width)
        // The slides rise beside more, no word under it, and 16 is kept between them and the toggle.
        assertTrue("16 under the top", gallery.top >= 16.dp - 0.34.dp)
        assertTrue("the title under more's row", rule.node(StartGalleryTags.title(0)).bounds.top >= rule.node(StartTags.MORE).bounds.bottom)
        assertTrue("16 over the toggle", rule.node(StartTags.TOGGLE).bounds.top - gallery.bottom >= 16.dp - 0.34.dp)
    }

    /** Large text on a short window: the screen scrolls from the top instead of squeezing. */
    @Test
    fun largeTextOnAShortWindowScrolls() {
        show(density = LARGE_TEXT, height = 120)
        val content = rule.node(StartTags.CONTENT).bounds
        assertDp("the art starts beside more", content.top + 4.dp, rule.node(StartGalleryTags.art(0)).bounds.top)
        assertDp("the title starts under more's row", content.top + 52.dp, rule.node(StartGalleryTags.title(0)).bounds.top)
        rule.node(StartTags.SCAN).performScrollTo()
        assertTrue("scan scrolls into view", rule.node(StartTags.SCAN).bounds.bottom <= content.bottom + 0.34.dp)
    }

    @Test
    fun darkModeLaysOutTheSame() {
        show(dark = true)
        assertMiddle(gallery, rule.node(StartTags.CONNECT).bounds, PHONE_HEIGHT.dp)
        assertDp("more top right", (PHONE_WIDTH - 4 - 48).dp, rule.node(StartTags.MORE).bounds.left)
    }
}
