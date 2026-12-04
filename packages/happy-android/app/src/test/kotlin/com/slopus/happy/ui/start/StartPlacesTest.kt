package com.slopus.happy.ui.start

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.DpRect
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private const val SMALL_PHONE = "w360dp-h640dp-xhdpi"
private const val PARAGRAPH =
    "Your agents keep working in the cloud, even with your laptop closed. Collaborate with your team on tasks and documents, and share a feed."

/**
 * Happy Cloud's paragraph over the toggle takes the room between the dots
 * and the toggle, never Start's: the toggle, Start, Scan QR code and the
 * next screen's Scan are where they were before it (the values here are
 * main's before the paragraph, 2026-12-04), on a large phone and the
 * smallest; the slides only rise where the paragraph needs it (on the
 * smallest, into the ⋮'s row: main had the art at 84), 16 kept
 * under the dots, and so the welcome's art can be where these are.
 * Choosing a way moves nothing, Start one width. For every wording under
 * comparison ([StartVariant]); on the large phone those without the
 * paragraph are main's to the dp.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class StartPlacesTest {
    @get:Rule val rule = createComposeRule()

    private var install by mutableStateOf(false)

    @After fun reset() {
        StartVariants.debug = StartVariant.P
    }

    private val parts = listOf(
        StartGalleryTags.art(0),
        StartGalleryTags.title(0),
        StartGalleryTags.DOTS,
        StartTags.CLOUD_NOTE,
        StartTags.TOGGLE,
        StartTags.CONNECT,
        StartTags.SCAN,
    )

    private fun show() = rule.setHappyContent {
        if (install) {
            InstallDesktopScreen(false, null, {}, {}, {}, {}, {}, {})
        } else {
            StartScreen(connecting = false, onStart = {}, onScan = {})
        }
    }

    private fun measure(): Map<String, DpRect> = parts.filter { it != StartTags.CLOUD_NOTE || StartVariants.current.paragraph }.associateWith { rule.node(it).bounds }

    private fun whereTheyWere(variant: StartVariant, toggle: Int, start: Int, scan: Int, art: Float?, title: Float?) {
        StartVariants.debug = variant
        show()
        rule.waitForIdle()
        val selfHosted = measure()
        assertDp("the toggle where it was", toggle, selfHosted.getValue(StartTags.TOGGLE).top)
        assertDp("start where it was", start, selfHosted.getValue(StartTags.CONNECT).top)
        assertDp("scan where it was", scan, selfHosted.getValue(StartTags.SCAN).top)
        if (art != null) assertDp("the art where it was", art.dp, selfHosted.getValue(StartGalleryTags.art(0)).top)
        if (title != null) assertDp("the title where it was", title.dp, selfHosted.getValue(StartGalleryTags.title(0)).top)
        if (variant.paragraph) {
            val note = selfHosted.getValue(StartTags.CLOUD_NOTE)
            assertDp("the paragraph 16 over the toggle", selfHosted.getValue(StartTags.TOGGLE).top - 16.dp, note.bottom)
            if (art == null) assertDp("the slides risen to 16 over the paragraph", selfHosted.getValue(StartGalleryTags.DOTS).bottom + 16.dp, note.top)
        }
        rule.onNodeWithText(PARAGRAPH).assertDoesNotExist()

        rule.node(StartTags.TOGGLE_CLOUD).performClick()
        rule.waitForIdle()
        if (variant.paragraph) rule.onNodeWithText(PARAGRAPH).assertExists() else rule.onNodeWithText(PARAGRAPH).assertDoesNotExist()
        val cloud = measure()
        for (tag in selfHosted.keys) assertEquals("$tag on Happy Cloud", selfHosted.getValue(tag), cloud.getValue(tag))

        // The next screen's Scan is where Start is.
        install = true
        rule.waitForIdle()
        assertDp("pair my computer's scan where it was", start, rule.node(InstallDesktopTags.SCAN).bounds.top)
    }

    // Main's, before the paragraph: art 209.33 and 84, title 329.33 and 204 (large and small).
    @Test fun p() = whereTheyWere(StartVariant.P, toggle = 659, start = 723, scan = 817, art = 209.33f, title = 329.33f)
    @Test fun a() = whereTheyWere(StartVariant.A, toggle = 659, start = 723, scan = 817, art = 209.33f, title = 329.33f)
    @Test fun b() = whereTheyWere(StartVariant.B, toggle = 659, start = 723, scan = 817, art = 209.33f, title = 329.33f)
    @Test fun c() = whereTheyWere(StartVariant.C, toggle = 659, start = 723, scan = 817, art = 209.33f, title = 329.33f)

    // On the smallest the slides rise into the ⋮'s row: P's for its paragraph (to 30), and every variant's so Happy Cloud's
    // welcome, whose words and four buttons take more than these, can have its art where these have theirs (to 48; main had 84).
    @Test @Config(qualifiers = SMALL_PHONE) fun pSmall() = whereTheyWere(StartVariant.P, toggle = 408, start = 472, scan = 566, art = null, title = null)
    @Test @Config(qualifiers = SMALL_PHONE) fun aSmall() = whereTheyWere(StartVariant.A, toggle = 408, start = 472, scan = 566, art = 48f, title = 168f)
    @Test @Config(qualifiers = SMALL_PHONE) fun bSmall() = whereTheyWere(StartVariant.B, toggle = 408, start = 472, scan = 566, art = 48f, title = 168f)
    @Test @Config(qualifiers = SMALL_PHONE) fun cSmall() = whereTheyWere(StartVariant.C, toggle = 408, start = 472, scan = 566, art = 48f, title = 168f)
}
