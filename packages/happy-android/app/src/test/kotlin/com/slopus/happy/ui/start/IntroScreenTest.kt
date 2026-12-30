package com.slopus.happy.ui.start

import android.content.Context
import android.content.res.Configuration
import androidx.compose.ui.test.swipeUp
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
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
import androidx.compose.ui.unit.width
import androidx.compose.ui.unit.height
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.R
import com.slopus.happy.connection.CloudAccountState
import com.slopus.happy.connection.CloudLastSignIn
import com.slopus.happy.connection.CloudMe
import com.slopus.happy.connection.CloudProfile
import com.slopus.happy.model.settings.Languages
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertBox
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.components.RoundButton
import com.slopus.happy.ui.connection.CloudHome
import com.slopus.happy.ui.connection.CloudTags
import com.slopus.happy.ui.connection.CloudWelcome
import com.slopus.happy.ui.connection.LoginScreen
import com.slopus.happy.ui.connection.ServersScreen
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import java.util.Locale
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Both first screens, and that every screen after them has its art, title and buttons where they do. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class IntroScreenTest {
    @get:Rule val rule = createComposeRule()

    private val taps = mutableListOf<String>()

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

    private val lists = listOf(CloudProfile(CloudMe("ada", "Ada", "ada@example.org", "ada"), "cloud", 1L))

    /**
     * Two button frames on every screen, the filled button's and the second's,
     * whoever they are for; and one art and title but on Your servers, whose
     * cards need the room.
     */
    private fun nothingMoves() {
        var screen by mutableStateOf("intro")
        var way by mutableStateOf(R.string.cloud_sign_in)
        rule.setHappyContent {
            val context = LocalContext.current
            val second = StartWay(context.getString(way), {})
            when (screen) {
                "intro" -> IntroScreen(false, {}, StartMenuItems())
                "login" -> Login()
                "sign in" -> SignIn()
                "computer" -> InstallDesktopScreen(false, {}, {}, second, StartMenuItems(), onBack = {})
                else -> ServersScreen(
                    lists, home = { CloudHome(waitlist = false, servers = emptyList(), account = Unit) }, failed = { null }, here = emptySet(), image = { _, _ -> null }, busy = false,
                    onDesktop = {}, createHere = StartWay(context.getString(createFromHere(LocalConfiguration.current)), {}), onOpen = { _, _, _ -> }, onRetry = {}, onSignIn = {}, onSignOut = {}, menu = StartMenuItems(),
                )
            }
        }
        val primary = rule.node(StartTags.CONTINUE).bounds
        val more = rule.node(StartTags.MORE).bounds
        val hero = slide
        assertTrue("the slides over the button", rule.node(StartGalleryTags.GALLERY).bounds.bottom <= primary.top)
        screen = "login"
        assertEquals("login's art and title", hero, slide)
        assertEquals("login's menu", more, rule.node(StartTags.MORE).bounds)
        assertTrue("login's slides over its buttons", rule.node(StartGalleryTags.GALLERY).bounds.bottom <= rule.node(CloudTags.GOOGLE).bounds.top)
        val ways = providers.map { rule.node(it).bounds }
        assertTrue("the ways start higher than one button", ways.first().top < primary.top)
        screen = "sign in"
        assertEquals("the sign-in's art and title", hero, slide)
        assertEquals("the sign-in's ways", ways, providers.map { rule.node(it).bounds })
        assertTrue("its words over its buttons", rule.node(StartGalleryTags.body(0)).bounds.bottom <= rule.node(CloudTags.GOOGLE).bounds.top)
        screen = "computer"
        assertEquals("the computer's Scan QR code", primary, rule.node(InstallDesktopTags.SCAN).bounds)
        val second = rule.node(InstallDesktopTags.SECOND).bounds
        assertEquals("as wide as the first", primary.left to primary.right, second.left to second.right)
        assertEquals("the computer's art and title", hero, hero(InstallDesktopTags.ART, InstallDesktopTags.TITLE))
        assertTrue("the steps over its buttons", rule.node(InstallDesktopTags.DESCRIPTION).bounds.bottom <= rule.node(InstallDesktopTags.SCAN).bounds.top)
        way = R.string.cloud_continue_on_mobile
        assertEquals("Continue on mobile is where Sign in is", second, rule.node(InstallDesktopTags.SECOND).bounds)
        assertEquals("Scan stays for either", primary, rule.node(InstallDesktopTags.SCAN).bounds)
        screen = "servers"
        assertEquals("Create from computer", primary, rule.node(CloudTags.PRIMARY).bounds)
        assertEquals("Create from this phone", second, rule.node(CloudTags.SECONDARY).bounds)
        assertEquals("Your servers' menu", more, rule.node(CloudTags.MENU).bounds)
    }

    @Test @Config(qualifiers = "w360dp-h640dp-xhdpi") fun yourServersButtonsAreOneLineInEveryLanguage() = oneLine()
    @Test @Config(qualifiers = "w320dp-h568dp-xhdpi") fun yourServersButtonsAreOneLineOnTheNarrowestPhone() = oneLine()

    /** Both of its titles, and a tablet's, on one line of the button in all 13 languages. */
    private fun oneLine() {
        var titles by mutableStateOf(emptyList<String>())
        rule.setHappyContent {
            StartGroup { titles.forEach { RoundButton(it, onClick = {}, Modifier.testTag(it)) } }
        }
        val app = ApplicationProvider.getApplicationContext<Context>()
        assertEquals(13, Languages.supported.size)
        for (language in Languages.supported) {
            val local = app.createConfigurationContext(Configuration(app.resources.configuration).apply { setLocale(Locale.forLanguageTag(language.code)) })
            titles = listOf(R.string.cloud_create_from_computer, R.string.cloud_create_from_phone, R.string.cloud_create_from_device).map(local::getString)
            for (title in titles) assertDp("${language.code}: $title", 50, rule.node(title).bounds.height)
        }
    }

    /** A tablet is no phone, and the app calls it this device. */
    @Test @Config(qualifiers = "w800dp-h1280dp-mdpi") fun aTabletCreatesFromThisDevice() = createsFrom("Create from this device")
    @Test fun aPhoneCreatesFromThisPhone() = createsFrom("Create from this phone")

    private fun createsFrom(title: String) {
        val app = ApplicationProvider.getApplicationContext<Context>()
        assertEquals(title, app.getString(createFromHere(app.resources.configuration)))
    }

    @Test fun theStepsAfterKeepTheArtAndTitle() = stepsAfter()
    @Test @Config(qualifiers = "w360dp-h640dp-xhdpi") fun theStepsAfterKeepTheArtAndTitleOnASmallPhone() = stepsAfter()

    /** A title and words of any length grow down from where the first screen's title is: no art or title moves for them. */
    private fun stepsAfter() {
        var words by mutableStateOf<Pair<String, String>?>(null)
        rule.setHappyContent {
            when (val step = words) {
                null -> IntroScreen(false, {}, StartMenuItems())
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

    @Test @Config(qualifiers = "w360dp-h700dp-xhdpi") fun aShortWindowHasOneSmallerArt() = shortArt()
    @Test @Config(qualifiers = "w360dp-h560dp-xhdpi") fun aShorterWindowHasTheSameArt() = shortArt()

    private fun shortArt() {
        rule.setHappyContent { IntroScreen(false, {}, StartMenuItems()) }
        assertDp("art", 40, rule.node(StartGalleryTags.art(0)).bounds.width)
    }

    /**
     * Words of any length: on the line while they stay 16 over the first button there, then exactly 16 over it as they
     * rise, and at the bar, scrolling, when they would have to go past it.
     */
    @Test fun wordsTooTallForTheLineRiseOnlyAsFarAsTheyNeed() {
        var height by mutableStateOf(40.dp)
        rule.setHappyContent {
            HeroStep(
                words = { androidx.compose.foundation.layout.Box(Modifier.testTag("words").fillMaxWidth().height(height)) },
                actions = { RoundButton("Go", {}, Modifier.testTag("go")) },
            )
        }
        val line = rule.node(HeroStepTags.ART).bounds
        val go = rule.node("go").bounds
        val room = go.top - 16.dp - (line.bottom + 24.dp)
        var risen = 0
        for (more in listOf(-40, 0, 1, 30, 100)) {
            height = room + more.dp
            rule.waitForIdle()
            val art = rule.node(HeroStepTags.ART).bounds
            if (more > 0) { risen++; assertDp("risen by what it needs", line.top - more.dp, art.top) } else assertEquals("on the line", line, art)
            if (more >= 0) assertDp("16 over the button", go.top - 16.dp, rule.node("words").bounds.bottom)
            assertEquals("the button stays", go, rule.node("go").bounds)
        }
        assertEquals(3, risen)
        height = 900.dp
        rule.waitForIdle()
        assertDp("never past the bar", 64, rule.node(HeroStepTags.ART).bounds.top)
        rule.node("words").performTouchInput { swipeUp(startY = 400f, endY = 0f, durationMillis = 400) }
        assertTrue("it scrolls", rule.node(HeroStepTags.ART).bounds.top < 64.dp)
        assertEquals("the button stays", go, rule.node("go").bounds)
    }

    private val providers = listOf(CloudTags.GOOGLE, CloudTags.PRIMARY, CloudTags.SECONDARY, CloudTags.EMAIL_SIGN_IN)

    @Composable private fun Login(state: CloudAccountState = CloudAccountState.SignedOut(), entering: CloudLastSignIn.Method? = null) = LoginScreen(
        state, false, { taps += it.id }, { taps += "google" }, { taps += "email" }, { _, _ -> error("unused") }, StartMenuItems(onScan = { taps += "scan" }), entering = entering,
    )

    /** Everything in view, in order and clear of one another: ⋮'s row or the slides beside it, the words, the dots, the pills. */
    private fun loginFits(height: Int) {
        rule.setHappyContent { Login() }
        rule.node(StartTags.CONTINUE).assertDoesNotExist()
        for (page in 0..3) {
            if (page > 0) rule.node(StartGalleryTags.PAGER).performTouchInput { swipeLeft() }
            rule.node(StartGalleryTags.art(page)).assertIsDisplayed()
            assertTrue("no word beside the menu", rule.node(StartGalleryTags.title(page)).bounds.top >= rule.node(StartTags.MORE).bounds.bottom)
            assertTrue("the dots under the words", rule.node(StartGalleryTags.body(page)).bounds.bottom <= rule.node(StartGalleryTags.DOTS).bounds.top)
        }
        assertTrue("the art in the window", rule.node(StartGalleryTags.GALLERY).bounds.top >= 0.dp)
        val down = (listOf(StartGalleryTags.DOTS) + providers)
            .map { rule.node(it).assertIsDisplayed().bounds }
        for ((above, below) in down.zipWithNext()) assertTrue("$above over $below", above.bottom <= below.top)
        assertDp("24 above the bottom", height.dp - 24.dp, down.last().bottom)
        for (tag in providers) rule.node(tag).performClick()
        assertEquals(listOf("google", "apple", "github", "email"), taps)
    }

    @Test fun theLoginFits() = loginFits(891)
    @Test @Config(qualifiers = "w360dp-h640dp-xhdpi") fun theLoginFitsASmallPhone() = loginFits(640)
    /** 360 by 640 with its status and navigation bars. */
    @Test @Config(qualifiers = "w360dp-h568dp-xhdpi") fun theLoginFitsASmallPhoneWithBars() = loginFits(568)

    @Test @Config(qualifiers = "w360dp-h640dp-xhdpi")
    fun everyWayOfTheLoginIsReachedAtLargeText() {
        atTextScale(2f) { Login() }
        for (tag in providers) rule.node(tag).performScrollTo().assertIsDisplayed().performClick()
        assertEquals(listOf("google", "apple", "github", "email"), taps)
    }

    /** Signed in and going on, or an attempt out: nothing here opens anything else. A failed one says so, and can be tried again. */
    @Test fun theLoginWaitsForItsAttempt() {
        var state by mutableStateOf<CloudAccountState>(CloudAccountState.SignedIn)
        var entering by mutableStateOf<CloudLastSignIn.Method?>(CloudLastSignIn.Method.Email)
        rule.setHappyContent { Login(state, entering) }
        for (tag in providers) rule.node(tag).assertIsNotEnabled()
        entering = null
        state = CloudAccountState.Finishing
        for (tag in providers) rule.node(tag).assertIsNotEnabled()
        rule.node(StartTags.MORE).performClick()
        rule.node(StartTags.SCAN).assertIsNotEnabled()
        rule.node(StartTags.GET_HELP).assertIsEnabled().performClick()
        rule.onNodeWithText("Cancel").performClick()
        val email = rule.node(CloudTags.EMAIL_SIGN_IN).bounds
        state = CloudAccountState.SignedOut(expired = true)
        rule.onNodeWithText("Happy Cloud", substring = true).assertDoesNotExist()
        rule.node(CloudTags.GOOGLE).assertIsEnabled().performClick()
        assertEquals(email, rule.node(CloudTags.EMAIL_SIGN_IN).bounds)
        assertEquals(listOf("google"), taps)
    }

    @Test @Config(qualifiers = "w360dp-h640dp-xhdpi")
    fun swipingAllFourSlidesKeepsTheButtonsOnASmallPhone() = swipesKeepTheButtons()

    @Test fun swipingAllFourSlidesKeepsTheButtons() = swipesKeepTheButtons()

    private fun swipesKeepTheButtons() {
        rule.setHappyContent(dark = true) { IntroScreen(false, { taps += "continue" }, StartMenuItems()) }
        val still = listOf(StartTags.CONTINUE, StartGalleryTags.DOTS).associateWith { rule.node(it).bounds }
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
        rule.setHappyContent(dark = true) { IntroScreen(false, {}, StartMenuItems(), onClose = if (adding) ({ adding = false }) else null) }
        assertBox("close", rule.node(StartTags.CLOSE).bounds, 16.dp, 10.dp, 44.dp, 44.dp)
        val still = listOf(StartTags.MORE, StartGalleryTags.GALLERY, StartTags.CONTINUE).associateWith { rule.node(it).bounds }
        rule.node(StartTags.CLOSE).performClick()
        rule.node(StartTags.CLOSE).assertDoesNotExist()
        for ((tag, at) in still) assertEquals(at, rule.node(tag).bounds)
    }

    private fun atTextScale(scale: Float, content: @Composable () -> Unit) = rule.setHappyContent {
        CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, fontScale = scale), content = content)
    }

    @Test @Config(qualifiers = "w360dp-h640dp-xhdpi")
    fun continueScrollsIntoViewAtLargeText() {
        atTextScale(2f) { IntroScreen(false, { taps += "continue" }, StartMenuItems()) }
        rule.node(StartTags.CONTINUE).performScrollTo().assertIsDisplayed().performClick()
        rule.node(StartTags.MORE).assertIsDisplayed()
        assertEquals(listOf("continue"), taps)
    }

    @Composable private fun SignIn() = CloudWelcome(
        CloudAccountState.SignedOut(), { taps += it.id }, { taps += "google" }, { taps += "email" }, { _, _ -> error("unused") }, onBack = {},
    )

    /** At ordinary text the whole sign-in is in view on a small phone, with no slide to swipe to. */
    @Test @Config(qualifiers = "w360dp-h640dp-xhdpi")
    fun theSignInFitsASmallPhone() {
        rule.setHappyContent { SignIn() }
        for (tag in providers) rule.node(tag).assertIsDisplayed()
        rule.node(StartGalleryTags.dot(0)).assertDoesNotExist()
        rule.node(StartGalleryTags.art(1)).assertDoesNotExist()
        assertDp("24 above the bottom", 640.dp - 24.dp, rule.node(CloudTags.EMAIL_SIGN_IN).bounds.bottom)
        rule.node(StartGalleryTags.title(0)).assertIsDisplayed()
        rule.node(StartGalleryTags.body(0)).assertIsDisplayed()
        assertTrue("the words over the pills", rule.node(StartGalleryTags.body(0)).bounds.bottom <= rule.node(CloudTags.GOOGLE).bounds.top)
    }

    @Test @Config(qualifiers = "w360dp-h640dp-xhdpi")
    fun everyWayOfTheSignInIsReachedAtLargeText() {
        atTextScale(2f) { SignIn() }
        for (tag in providers) rule.node(tag).performScrollTo().assertIsDisplayed().performClick()
        assertEquals(listOf("google", "apple", "github", "email"), taps)
    }
}
