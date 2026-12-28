package com.slopus.happy.ui.start

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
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
import com.slopus.happy.connection.CloudLastSignIn
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.PHONE_WIDTH
import com.slopus.happy.ui.assertActionsLabelled
import com.slopus.happy.ui.assertBox
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.connection.AccountScreen
import com.slopus.happy.ui.connection.CloudTags
import com.slopus.happy.ui.connection.CloudWelcome
import com.slopus.happy.ui.connection.LoginScreen
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The first screens with no toggle, the intro and login-first's, and the account step's sign-in. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class IntroScreenTest {
    @get:Rule val rule = createComposeRule()

    private val taps = mutableListOf<String>()

    @Test fun continueThenScanAndTheMenuAreAllThereIs() {
        rule.setHappyContent { IntroScreen(false, { taps += "continue" }, { taps += "scan" }, { taps += "setup" }) }
        rule.node(StartGalleryTags.GALLERY).assertIsDisplayed()
        for (tag in listOf(StartTags.CONNECT, StartTags.TOGGLE, StartTags.CLOSE)) rule.node(tag).assertDoesNotExist()
        rule.assertActionsLabelled()
        val go = rule.node(StartTags.CONTINUE).bounds
        val scan = rule.node(StartTags.SCAN).bounds
        assertDp("pill width", 280, go.width)
        assertDp("pill height", 50, go.height)
        assertDp("centred", (PHONE_WIDTH / 2f).dp, (go.left + go.right) / 2)
        rule.onNodeWithText("or").assertIsDisplayed()
        val or = rule.node(StartTags.OR).bounds
        assertDp("or under continue", go.bottom, or.top)
        assertDp("scan under or", or.bottom, scan.top)
        assertEquals("scan as wide", go.left to go.right, scan.left to scan.right)
        assertDp("scan as tall", go.height, scan.height)
        assertDp("24 above the bottom", rule.node(StartTags.CONTENT).bounds.bottom - 24.dp, scan.bottom)
        rule.onNodeWithText("Continue").performClick()
        rule.onNodeWithText("Scan QR code").performClick()
        rule.node(StartTags.MORE).performClick()
        rule.onNodeWithText("Get help").assertIsDisplayed()
        for (tag in listOf(StartTags.RESTORE, StartTags.SERVER, StartTags.ENTER_LINK)) rule.node(tag).assertDoesNotExist()
        rule.onNodeWithText("Set up a server").performClick()
        assertEquals(listOf("continue", "scan", "setup"), taps)
    }

    @Test fun nothingMovesBetweenTheScreens() = nothingMoves()
    @Test @Config(qualifiers = "w360dp-h640dp-xhdpi") fun nothingMovesOnASmallPhone() = nothingMoves()
    // Longer words than English's, on the narrowest phones: they widen the buttons alike and wrap nowhere.
    @Test @Config(qualifiers = "de-w360dp-h800dp-xhdpi") fun nothingMovesInGerman() = nothingMoves()
    @Test @Config(qualifiers = "ru-w360dp-h800dp-xhdpi") fun nothingMovesInRussian() = nothingMoves()
    @Test @Config(qualifiers = "es-w360dp-h800dp-xhdpi") fun nothingMovesInSpanish() = nothingMoves()
    @Test @Config(qualifiers = "pl-w360dp-h800dp-xhdpi") fun nothingMovesInPolish() = nothingMoves()
    @Test @Config(qualifiers = "it-w360dp-h800dp-xhdpi") fun nothingMovesInItalian() = nothingMoves()
    @Test @Config(qualifiers = "ca-w360dp-h800dp-xhdpi") fun nothingMovesInCatalan() = nothingMoves()
    @Test @Config(qualifiers = "pt-w360dp-h800dp-xhdpi") fun nothingMovesInPortuguese() = nothingMoves()
    @Test @Config(qualifiers = "ja-w360dp-h800dp-xhdpi") fun nothingMovesInJapanese() = nothingMoves()
    /** French titles take a third line. */
    @Test @Config(qualifiers = "fr-w360dp-h640dp-xhdpi") fun nothingMovesInFrenchOnASmallPhone() = nothingMoves()
    /** 360 by 640 with its status and navigation bars. */
    @Test @Config(qualifiers = "w360dp-h568dp-xhdpi") fun nothingMovesOnASmallPhoneWithBars() = nothingMoves()
    @Test @Config(qualifiers = "w1280dp-h800dp-xhdpi") fun nothingMovesOnATablet() = nothingMoves()

    /** The art's frame and the title's top, which every screen shares. */
    private fun hero(art: String, title: String) = rule.node(art).assertIsDisplayed().bounds to rule.node(title).assertIsDisplayed().bounds.top
    private val slide get() = hero(StartGalleryTags.art(0), StartGalleryTags.title(0))

    /**
     * Two button frames on every screen, the filled button's and the second
     * action's, Scan QR code or the words alone; and one art and title.
     */
    private fun nothingMoves() {
        var screen by mutableStateOf("toggle")
        rule.setHappyContent {
            when (screen) {
                "toggle" -> StartScreen(false, {}, {})
                "intro" -> IntroScreen(false, {}, {}, {})
                "login" -> Login()
                "account" -> SignIn()
                "phone" -> CloudWelcome(CloudAccountState.SignedOut(), {}, {}, {}, { _, _ -> error("unused") }, onBack = {}, still = true)
                else -> InstallDesktopScreen(false, null, {}, {}, {}, {}, {}, {}, onPhone = {})
            }
        }
        val primary = rule.node(StartTags.CONNECT).bounds
        val scan = rule.node(StartTags.SCAN).bounds
        val or = rule.node(StartTags.OR).bounds
        val gallery = rule.node(StartGalleryTags.GALLERY).bounds
        val hero = slide
        assertTrue("the slides over the toggle", gallery.bottom <= rule.node(StartTags.TOGGLE).bounds.top)
        screen = "intro"
        assertEquals("Continue", primary, rule.node(StartTags.CONTINUE).bounds)
        assertEquals("the intro's scan", scan, rule.node(StartTags.SCAN).bounds)
        assertEquals("the intro's or", or, rule.node(StartTags.OR).bounds)
        assertEquals("the intro's slides", gallery, rule.node(StartGalleryTags.GALLERY).bounds)
        assertEquals("the intro's art and title", hero, slide)
        screen = "login"
        assertEquals("login's scan", scan, rule.node(StartTags.SCAN).bounds)
        assertEquals("login's or", or, rule.node(StartTags.OR).bounds)
        assertEquals("login's art and title", hero, slide)
        assertTrue("login's slides over its buttons", rule.node(StartGalleryTags.GALLERY).bounds.bottom <= rule.node(CloudTags.GOOGLE).bounds.top)
        // The last way to sign in is in the first row, its own words' width; Japanese glyphs make its pill a little taller, upwards.
        val email = rule.node(CloudTags.EMAIL_SIGN_IN).bounds
        assertEquals("login's email", primary.bottom, email.bottom)
        screen = "account"
        assertEquals("the account step's skip", scan, rule.node(CloudTags.SKIP_ACCOUNT).bounds)
        assertEquals("the account step's email", email, rule.node(CloudTags.EMAIL_SIGN_IN).bounds)
        rule.node(StartTags.OR).assertDoesNotExist()
        assertEquals("the account step's art and title", hero, slide)
        assertTrue("the account step's words over its buttons", rule.node(StartGalleryTags.body(0)).bounds.bottom <= rule.node(CloudTags.GOOGLE).bounds.top)
        screen = "computer"
        assertEquals("the computer screen's scan", primary, rule.node(InstallDesktopTags.SCAN).bounds)
        assertEquals("Can't access a computer?", scan, rule.node(InstallDesktopTags.ON_PHONE).bounds)
        assertEquals("the computer screen's art and title", hero, hero(InstallDesktopTags.ART, InstallDesktopTags.TITLE))
        assertTrue("the steps over its buttons", rule.node(InstallDesktopTags.DESCRIPTION).bounds.bottom <= rule.node(InstallDesktopTags.SCAN).bounds.top)
        screen = "phone"
        assertEquals("the phone alone's sign-in's art and title", hero, slide)
        assertTrue("its words over its buttons", rule.node(StartGalleryTags.body(0)).bounds.bottom <= rule.node(CloudTags.GOOGLE).bounds.top)
    }

    @Test fun theStepsAfterKeepTheArtAndTitle() = stepsAfter()
    @Test @Config(qualifiers = "w360dp-h640dp-xhdpi") fun theStepsAfterKeepTheArtAndTitleOnASmallPhone() = stepsAfter()

    /** A title and words of any length grow down from where the first screen's title is: no art or title moves for them. */
    private fun stepsAfter() {
        var words by mutableStateOf<Pair<String, String>?>(null)
        rule.setHappyContent {
            when (val step = words) {
                null -> IntroScreen(false, {}, {}, {})
                else -> HeroStep(words = { HeroTitle(step.first); Text(step.second) }, actions = {})
            }
        }
        val first = slide
        for (lines in 1..3) {
            words = List(lines) { "Title" }.joinToString("\n") to List(lines) { "Words" }.joinToString("\n")
            assertEquals("$lines lines", first, hero(HeroStepTags.ART, HeroStepTags.TITLE))
        }
        words = null
        assertEquals(first, slide)
    }

    private val providers = listOf(CloudTags.GOOGLE, CloudTags.PRIMARY, CloudTags.SECONDARY, CloudTags.EMAIL_SIGN_IN)

    @Composable private fun Login(state: CloudAccountState = CloudAccountState.SignedOut(), entering: CloudLastSignIn.Method? = null) = LoginScreen(
        state, false, { taps += it.id }, { taps += "google" }, { taps += "email" }, { taps += "scan" }, { taps += "setup" }, entering = entering,
    )

    /** Everything in view, in order and clear of one another: ⋮'s row or the slides beside it, the words, the dots, the pills, "or", Scan QR code. */
    private fun loginFits(height: Int) {
        rule.setHappyContent { Login() }
        rule.node(CloudTags.SKIP_ACCOUNT).assertDoesNotExist()
        rule.node(StartTags.CONTINUE).assertDoesNotExist()
        for (page in 0..3) {
            if (page > 0) rule.node(StartGalleryTags.PAGER).performTouchInput { swipeLeft() }
            rule.node(StartGalleryTags.art(page)).assertIsDisplayed()
            assertTrue("no word beside the menu", rule.node(StartGalleryTags.title(page)).bounds.top >= rule.node(StartTags.MORE).bounds.bottom)
            assertTrue("the dots under the words", rule.node(StartGalleryTags.body(page)).bounds.bottom <= rule.node(StartGalleryTags.DOTS).bounds.top)
        }
        assertTrue("the art in the window", rule.node(StartGalleryTags.GALLERY).bounds.top >= 0.dp)
        val down = (listOf(StartGalleryTags.DOTS) + providers + StartTags.OR + StartTags.SCAN)
            .map { rule.node(it).assertIsDisplayed().bounds }
        for ((above, below) in down.zipWithNext()) assertTrue("$above over $below", above.bottom <= below.top)
        assertDp("24 above the bottom", height.dp - 24.dp, down.last().bottom)
        for (tag in providers + StartTags.SCAN) rule.node(tag).performClick()
        assertEquals(listOf("google", "apple", "github", "email", "scan"), taps)
    }

    @Test fun theLoginFits() = loginFits(891)
    @Test @Config(qualifiers = "w360dp-h640dp-xhdpi") fun theLoginFitsASmallPhone() = loginFits(640)
    /** 360 by 640 with its status and navigation bars. */
    @Test @Config(qualifiers = "w360dp-h568dp-xhdpi") fun theLoginFitsASmallPhoneWithBars() = loginFits(568)

    @Test @Config(qualifiers = "w360dp-h640dp-xhdpi")
    fun everyWayOfTheLoginIsReachedAtLargeText() {
        atTextScale(2f) { Login() }
        for (tag in providers + StartTags.SCAN) rule.node(tag).performScrollTo().assertIsDisplayed().performClick()
        assertEquals(listOf("google", "apple", "github", "email", "scan"), taps)
    }

    /** Signed in and going on, or an attempt out: nothing here opens anything else. A failed one says so, and can be tried again. */
    @Test fun theLoginWaitsForItsAttempt() {
        var state by mutableStateOf<CloudAccountState>(CloudAccountState.SignedIn)
        var entering by mutableStateOf<CloudLastSignIn.Method?>(CloudLastSignIn.Method.Email)
        rule.setHappyContent { Login(state, entering) }
        for (tag in providers + StartTags.SCAN) rule.node(tag).assertIsNotEnabled()
        entering = null
        state = CloudAccountState.Finishing
        for (tag in providers + StartTags.SCAN) rule.node(tag).assertIsNotEnabled()
        val scan = rule.node(StartTags.SCAN).bounds
        state = CloudAccountState.SignedOut(expired = true)
        rule.onNodeWithText("Happy Cloud", substring = true).assertDoesNotExist()
        rule.node(CloudTags.GOOGLE).assertIsEnabled().performClick()
        assertEquals(scan, rule.node(StartTags.SCAN).bounds)
        assertEquals(listOf("google"), taps)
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

    @Composable private fun SignIn() = AccountScreen(
        CloudAccountState.SignedOut(), { taps += it.id }, { taps += "google" }, { taps += "email" }, onSkip = { taps += "skip" }, onBack = {},
    )

    /** At ordinary text the whole sign-in is in view on a small phone, the way out last and clear of the pills. */
    @Test @Config(qualifiers = "w360dp-h640dp-xhdpi")
    fun theSignInFitsASmallPhone() {
        rule.setHappyContent { SignIn() }
        for (tag in ways) rule.node(tag).assertIsDisplayed()
        val skip = rule.node(CloudTags.SKIP_ACCOUNT).bounds
        assertDp("skip 24 above the bottom", 640.dp - 24.dp, skip.bottom)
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
