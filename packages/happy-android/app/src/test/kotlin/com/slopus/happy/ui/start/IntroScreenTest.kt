package com.slopus.happy.ui.start

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.CloudAccountState
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.PHONE_WIDTH
import com.slopus.happy.ui.assertActionsLabelled
import com.slopus.happy.ui.assertBox
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.connection.CloudTags
import com.slopus.happy.ui.connection.CloudWelcome
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The first screen of the computer-first and account-first welcomes, and the sign-in after it. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class IntroScreenTest {
    @get:Rule val rule = createComposeRule()

    private val taps = mutableListOf<String>()

    @Test fun continueThenScanAndTheMenuAreAllThereIs() {
        rule.setHappyContent { IntroScreen(false, { taps += "continue" }, { taps += "scan" }, { taps += "setup" }) }
        rule.node(StartGalleryTags.GALLERY).assertIsDisplayed()
        for (tag in listOf(StartTags.CONNECT, StartTags.TOGGLE, StartTags.OR, StartTags.CLOSE)) rule.node(tag).assertDoesNotExist()
        rule.assertActionsLabelled()
        val go = rule.node(StartTags.CONTINUE).bounds
        val scan = rule.node(StartTags.SCAN).bounds
        assertDp("pill width", 280, go.width)
        assertDp("pill height", 50, go.height)
        assertDp("centred", (PHONE_WIDTH / 2f).dp, (go.left + go.right) / 2)
        assertDp("scan 12 under continue", go.bottom + 12.dp, scan.top)
        assertEquals("scan as wide", go.left to go.right, scan.left to scan.right)
        assertDp("scan as tall", go.height, scan.height)
        assertDp("24 above the bottom", rule.node(StartTags.CONTENT).bounds.bottom - 24.dp, scan.bottom)
        val gallery = rule.node(StartGalleryTags.GALLERY).bounds
        assertDp("gallery centred above the buttons", gallery.top - 52.dp, go.top - gallery.bottom)
        rule.onNodeWithText("Continue").performClick()
        rule.onNodeWithText("Scan QR code").performClick()
        rule.node(StartTags.MORE).performClick()
        rule.onNodeWithText("Get help").assertIsDisplayed()
        for (tag in listOf(StartTags.RESTORE, StartTags.SERVER, StartTags.ENTER_LINK)) rule.node(tag).assertDoesNotExist()
        rule.onNodeWithText("Set up a server").performClick()
        assertEquals(listOf("continue", "scan", "setup"), taps)
    }

    @Test @Config(qualifiers = "w360dp-h640dp-xhdpi")
    fun swipingAllFourSlidesKeepsTheButtonsOnASmallPhone() = swipesKeepTheButtons()

    @Test fun swipingAllFourSlidesKeepsTheButtons() = swipesKeepTheButtons()

    private fun swipesKeepTheButtons() {
        rule.setHappyContent(dark = true) { IntroScreen(false, { taps += "continue" }, { taps += "scan" }, {}) }
        val still = listOf(StartTags.CONTINUE, StartTags.SCAN, StartGalleryTags.DOTS).associateWith { rule.node(it).bounds }
        assertEquals(4, StartSlides.size)
        for (page in 0..3) {
            if (page > 0) rule.node(StartGalleryTags.PAGER).performTouchInput { swipeLeft() }
            rule.node(StartGalleryTags.dot(page)).assertIsSelected()
            rule.node(StartGalleryTags.art(page)).assertIsDisplayed()
            rule.node(StartGalleryTags.title(page)).assertIsDisplayed()
            rule.node(StartGalleryTags.body(page)).assertIsDisplayed()
            for ((tag, at) in still) assertEquals(at, rule.node(tag).assertIsDisplayed().bounds)
            rule.onNodeWithText("Continue").performClick()
        }
        assertEquals(List(4) { "continue" }, taps)
    }

    @Test fun addKeepsCloseAndTheSameGalleryAsFirstLaunch() {
        var adding by mutableStateOf(true)
        rule.setHappyContent(dark = true) { IntroScreen(false, {}, {}, {}, onClose = if (adding) ({ adding = false }) else null) }
        assertBox("close", rule.node(StartTags.CLOSE).bounds, 4.dp, 8.dp, 48.dp, 48.dp)
        val still = listOf(StartTags.MORE, StartGalleryTags.GALLERY, StartTags.CONTINUE, StartTags.SCAN).associateWith { rule.node(it).bounds }
        rule.node(StartTags.CLOSE).performClick()
        rule.node(StartTags.CLOSE).assertDoesNotExist()
        for ((tag, at) in still) assertEquals(at, rule.node(tag).bounds)
    }

    private fun atTextScale(scale: Float, content: @Composable () -> Unit) = rule.setHappyContent {
        CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, fontScale = scale), content = content)
    }

    @Test @Config(qualifiers = "w360dp-h640dp-xhdpi")
    fun theButtonsScrollIntoViewAtLargeText() {
        atTextScale(2f) { IntroScreen(false, { taps += "continue" }, { taps += "scan" }, {}) }
        rule.node(StartTags.CONTINUE).performScrollTo().assertIsDisplayed().performClick()
        rule.node(StartTags.SCAN).performScrollTo().assertIsDisplayed().performClick()
        rule.node(StartTags.MORE).assertIsDisplayed()
        assertEquals(listOf("continue", "scan"), taps)
    }

    private val ways = listOf(CloudTags.GOOGLE, CloudTags.PRIMARY, CloudTags.SECONDARY, CloudTags.EMAIL_SIGN_IN, CloudTags.SKIP_ACCOUNT)

    @Composable private fun SignIn() = CloudWelcome(
        CloudAccountState.SignedOut(), { taps += it.id }, { taps += "google" }, { taps += "email" }, { _, _ -> error("unused") },
        onBack = {}, onSkip = { taps += "skip" },
    )

    /** At ordinary text the whole sign-in is in view on a small phone, the way out last and clear of the pills. */
    @Test @Config(qualifiers = "w360dp-h640dp-xhdpi")
    fun theSignInFitsASmallPhone() {
        rule.setHappyContent { SignIn() }
        for (tag in ways) rule.node(tag).assertIsDisplayed()
        val skip = rule.node(CloudTags.SKIP_ACCOUNT).bounds
        assertDp("skip 4 under the last pill", rule.node(CloudTags.EMAIL_SIGN_IN).bounds.bottom + 4.dp, skip.top)
        assertTrue("skip in the window", skip.bottom <= 640.dp - 24.dp + 0.34.dp)
        rule.node(StartGalleryTags.title(0)).assertIsDisplayed()
        rule.node(StartGalleryTags.body(0)).assertIsDisplayed()
        assertTrue("the words over the pills", rule.node(StartGalleryTags.body(0)).bounds.bottom <= rule.node(CloudTags.GOOGLE).bounds.top)
    }

    /** Happy Cloud's still page, for a phone alone, keeps no room for slides it doesn't show: it fits a small phone too. */
    @Test @Config(qualifiers = "w360dp-h640dp-xhdpi")
    fun thePhoneAlonesSignInFitsASmallPhone() {
        rule.setHappyContent {
            CloudWelcome(CloudAccountState.SignedOut(), {}, {}, {}, { _, _ -> error("unused") }, onBack = {}, still = true)
        }
        rule.node(StartGalleryTags.dot(0)).assertDoesNotExist()
        rule.node(CloudTags.SKIP_ACCOUNT).assertDoesNotExist()
        assertDp("24 above the bottom", 640.dp - 24.dp, rule.node(CloudTags.EMAIL_SIGN_IN).bounds.bottom)
    }

    @Test @Config(qualifiers = "w360dp-h640dp-xhdpi")
    fun everyWayOfTheSignInIsReachedAtLargeText() {
        atTextScale(2f) { SignIn() }
        for (tag in ways) rule.node(tag).performScrollTo().assertIsDisplayed().performClick()
        assertEquals(listOf("google", "apple", "github", "email", "skip"), taps)
    }
}
