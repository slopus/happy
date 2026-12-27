package com.slopus.happy.ui.start

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertHasNoClickAction
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.PHONE_WIDTH
import com.slopus.happy.ui.assertActionsLabelled
import com.slopus.happy.ui.assertBox
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ConnectScreenTest {
    @get:Rule val rule = createComposeRule()

    private fun checkDomain() {
        val results = mutableListOf<TextLayoutResult>()
        rule.node(StartTags.SCAN_HINT).assertIsDisplayed().assertHasNoClickAction()
            .performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(results) }
        val layout = results.single()
        assertEquals("the English website instruction fits two lines", 2, layout.lineCount)
        val domain = "happy.engineering"
        val text = layout.layoutInput.text
        val start = text.text.indexOf(domain)
        assertTrue("the website is visible in the hint", start >= 0)
        assertEquals(layout.getLineForOffset(start), layout.getLineForOffset(start + domain.length - 1))
        assertTrue(text.spanStyles.any { it.start == start && it.end == start + domain.length && it.item.fontWeight == FontWeight.SemiBold })
    }

    @Test @Config(qualifiers = "w360dp-h640dp-xhdpi")
    fun smallPhoneKeepsTheWholeSiteInTheHint() {
        rule.setHappyContent { ConnectScreen(false, {}, {}) }
        checkDomain()
    }

    @Test @Config(qualifiers = "w448dp-h998dp-xhdpi")
    fun largePhoneKeepsTheWholeSiteInTheHint() {
        rule.setHappyContent(dark = true) { ConnectScreen(false, {}, {}, onClose = {}) }
        checkDomain()
    }

    @Test fun firstLaunchHasOnlyScanAndMore() {
        val taps = mutableListOf<String>()
        rule.setHappyContent { ConnectScreen(false, { taps += "scan" }, { taps += "setup" }) }
        rule.node(StartGalleryTags.GALLERY).assertIsDisplayed()
        rule.node(StartTags.CONNECT).assertDoesNotExist()
        rule.node(StartTags.TOGGLE).assertDoesNotExist()
        rule.node(StartTags.OR).assertDoesNotExist()
        rule.node(StartTags.CLOSE).assertDoesNotExist()
        rule.assertActionsLabelled()
        val scan = rule.node(StartTags.SCAN).bounds
        assertDp("pill width", 280, scan.width)
        assertDp("pill height", 50, scan.height)
        assertDp("centred", (PHONE_WIDTH / 2f).dp, (scan.left + scan.right) / 2)
        assertDp("24 above the bottom", rule.node(StartTags.CONTENT).bounds.bottom - 24.dp, scan.bottom)
        val gallery = rule.node(StartGalleryTags.GALLERY).bounds
        val hint = rule.node(StartTags.SCAN_HINT).assertIsDisplayed().bounds
        assertDp("gallery centred above the hint", gallery.top - 52.dp, hint.top - gallery.bottom)
        assertDp("hint centred", (PHONE_WIDTH / 2f).dp, (hint.left + hint.right) / 2)
        assertDp("hint above Scan", 16, scan.top - hint.bottom)
        rule.onNodeWithText("Scan QR code").performClick()
        rule.node(StartTags.MORE).performClick()
        rule.onNodeWithText("Get help").assertIsDisplayed()
        for (tag in listOf(StartTags.RESTORE, StartTags.SERVER, StartTags.ENTER_LINK)) rule.node(tag).assertDoesNotExist()
        rule.onNodeWithText("Set up a server").performClick()
        assertEquals(listOf("scan", "setup"), taps)
    }

    @Test fun swipingAllFourSlidesKeepsTheSingleScanAction() {
        var scans = 0
        rule.setHappyContent(dark = true) { ConnectScreen(false, { scans++ }, {}) }
        val scan = rule.node(StartTags.SCAN).bounds
        val hint = rule.node(StartTags.SCAN_HINT).bounds
        val dots = rule.node(StartGalleryTags.DOTS).bounds
        for (page in 0..3) {
            if (page > 0) rule.node(StartGalleryTags.PAGER).performTouchInput { swipeLeft() }
            rule.node(StartGalleryTags.dot(page)).assertIsSelected()
            rule.node(StartGalleryTags.art(page)).assertIsDisplayed()
            rule.node(StartGalleryTags.title(page)).assertIsDisplayed()
            rule.node(StartGalleryTags.body(page)).assertIsDisplayed()
            assertEquals(dots, rule.node(StartGalleryTags.DOTS).bounds)
            assertEquals(hint, rule.node(StartTags.SCAN_HINT).bounds)
            assertEquals(scan, rule.node(StartTags.SCAN).bounds)
            rule.node(StartTags.TOGGLE).assertDoesNotExist()
            rule.node(StartTags.CONNECT).assertDoesNotExist()
            rule.onNodeWithText("Scan QR code").performClick()
        }
        assertEquals(4, scans)
    }

    @Test fun addKeepsCloseAndTheSameGalleryAsFirstLaunch() {
        var adding by mutableStateOf(true)
        rule.setHappyContent(dark = true) {
            ConnectScreen(false, {}, {}, onClose = if (adding) ({ adding = false }) else null)
        }
        assertBox("close", rule.node(StartTags.CLOSE).bounds, 4.dp, 8.dp, 48.dp, 48.dp)
        val more = rule.node(StartTags.MORE).bounds
        val gallery = rule.node(StartGalleryTags.GALLERY).bounds
        val scan = rule.node(StartTags.SCAN).bounds
        val hint = rule.node(StartTags.SCAN_HINT).assertIsDisplayed().bounds
        rule.node(StartTags.CLOSE).performClick()
        rule.node(StartTags.CLOSE).assertDoesNotExist()
        assertEquals(more, rule.node(StartTags.MORE).bounds)
        assertEquals(gallery, rule.node(StartGalleryTags.GALLERY).bounds)
        assertEquals(hint, rule.node(StartTags.SCAN_HINT).bounds)
        assertEquals(scan, rule.node(StartTags.SCAN).bounds)
    }

    @Test @Config(qualifiers = "w360dp-h640dp-xhdpi")
    fun theButtonScrollsIntoViewAtLargeText() {
        rule.setHappyContent {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, fontScale = 2f)) {
                ConnectScreen(false, {}, {})
            }
        }
        rule.node(StartTags.SCAN).performScrollTo().assertIsDisplayed()
        rule.node(StartTags.SCAN_HINT).assertIsDisplayed()
        rule.node(StartTags.MORE).assertIsDisplayed()
    }
}
