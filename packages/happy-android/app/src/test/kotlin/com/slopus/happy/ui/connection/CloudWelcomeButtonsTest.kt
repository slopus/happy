package com.slopus.happy.ui.connection

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.R
import com.slopus.happy.connection.AgentOrigin
import com.slopus.happy.connection.CloudAccount
import com.slopus.happy.connection.CloudAccountState
import com.slopus.happy.connection.PasswordSignIn
import com.slopus.happy.connection.ServerAuthClient
import com.slopus.happy.connection.ServerAuthException
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.PHONE_WIDTH
import com.slopus.happy.ui.TOLERANCE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.start.StartSpec
import com.slopus.happy.ui.components.RoundButtonFill
import com.slopus.happy.ui.theme.DarkColors
import com.slopus.happy.ui.theme.LightColors
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The welcome's four ways in as the first screen's buttons, with real text
 * metrics: Start's pill each, Google first, Apple filled as Start, their
 * marks in one column and their words at one x; and the one pressed
 * spinning in its mark's place until its attempt ends. Where they stand
 * against the first screen is [CloudWelcomeLayoutTest]'s.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CloudWelcomeButtonsTest {
    @get:Rule val rule = createComposeRule()

    /** The account's state as the welcome sees it: the browser's and Google's presses put it in [CloudAccountState.InBrowser] and [CloudAccountState.Finishing], as the account does. */
    private val state = mutableStateOf<CloudAccountState>(CloudAccountState.SignedOut())
    private var emails = 0
    private val scope = CoroutineScope(SupervisorJob())

    @After
    fun tearDown() = scope.cancel()

    private fun screen(density: Density? = null, dark: Boolean = false) = rule.setHappyContent(dark) {
        CompositionLocalProvider(LocalDensity provides (density ?: LocalDensity.current)) {
            CloudScreen(
                state = state.value, servers = null, failure = null, here = emptySet(), joins = emptyMap(), image = { null },
                onOpenBrowser = { state.value = CloudAccountState.InBrowser }, onSignInWithGoogle = { state.value = CloudAccountState.Finishing },
                onEmail = { emails++ }, signInWithPassword = { _, _ -> PasswordSignIn.Wrong },
                onReload = {}, onJoinServer = {}, onSignOut = {}, onCreate = {}, onBack = {},
            )
        }
    }

    /** Each button's tag and its words, in the language the test runs in, in their order: Google first on Android. */
    private val buttons get() = ApplicationProvider.getApplicationContext<android.content.Context>().let { context ->
        listOf(
            CloudTags.GOOGLE to context.getString(R.string.cloud_sign_in_google),
            CloudTags.PRIMARY to context.getString(R.string.cloud_sign_in_apple),
            CloudTags.SECONDARY to context.getString(R.string.cloud_sign_in_github),
            CloudTags.EMAIL_SIGN_IN to context.getString(R.string.cloud_sign_in_email),
        )
    }

    /**
     * Start's pill, each the same: 50 tall, as wide as Start (280) and
     * centred. In each a 20 mark, 12 before its words; the marks in one
     * column and the words starting at one x, the widest label's line
     * centred in its pill.
     */
    @Test
    fun fourOfStartsPillTheirMarksInOneColumn() {
        screen()
        checkTheColumn(tall = 50.dp, wide = 280.dp)
    }

    /** Text 1.3 times as large: the column moves to make room, every label still whole and on one line, and still lined up; the pills grow with their line. */
    @Test
    fun largerTextStaysWholeAndLinedUp() {
        screen(Density(3f, fontScale = 1.3f))
        checkTheColumn(tall = null)
    }

    /**
     * Catalan's words are the longest ("Inicia la sessió amb GitHub"):
     * measured, the four grow past 280 together and stay whole and on one
     * line, and still line up; none shrinks to fit, all four Start's 17.
     */
    @Test
    @Config(qualifiers = "+ca")
    fun aLongerLanguageStaysWholeAndLinedUp() {
        assertEquals("Inicia la sessió amb GitHub", buttons[2].second)
        screen()
        checkTheColumn(tall = 50.dp)
        for ((_, label) in buttons) assertEquals("$label at 17", 17f, title(label).fontSize.value)
    }

    /**
     * Sign in with Apple is Start, by Apple's rules for a custom button: its
     * fill and ink (white on black in the light, black on near-white in the
     * dark), the others' size and weight (17, semibold); the other three
     * keep the gradient's ink, as Scan QR code does.
     */
    @Test
    fun appleByApplesRulesLight() = checkApple(dark = false)

    @Test
    fun appleByApplesRulesDark() = checkApple(dark = true)

    private fun checkApple(dark: Boolean) {
        screen(dark = dark)
        val apple = title("Sign in with Apple")
        assertEquals(17f, apple.fontSize.value)
        assertEquals(22f, apple.lineHeight.value)
        assertEquals(RoundButtonFill.of(if (dark) DarkColors else LightColors).text, apple.color)
        for ((_, label) in buttons.filter { it.first != CloudTags.PRIMARY }) {
            val other = title(label)
            assertEquals(17f, other.fontSize.value)
            assertEquals("$label's weight", other.fontWeight, apple.fontWeight)
            assertEquals(if (dark) StartSpec.darkText else StartSpec.lightText, other.color)
        }
        checkTheColumn(tall = 50.dp)
    }

    private fun title(label: String): androidx.compose.ui.text.TextStyle {
        val results = ArrayList<TextLayoutResult>()
        rule.onNode(hasText(label), useUnmergedTree = true).fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action!!(results)
        return results.single().layoutInput.style
    }

    /** [tall]: every pill's height; null, only that each is at least 50. [wide]: their width; null, only that it is at least 280. */
    private fun checkTheColumn(tall: androidx.compose.ui.unit.Dp?, wide: androidx.compose.ui.unit.Dp? = null) {
        val pills = buttons.map { rule.node(it.first).bounds }
        val marks = rule.onAllNodes(hasTestTag(CloudTags.MARK), useUnmergedTree = true).fetchSemanticsNodes().map { it.boundsInRoot }
        val labels = buttons.map { (_, label) ->
            val node = rule.onNode(hasText(label), useUnmergedTree = true)
            val results = ArrayList<TextLayoutResult>()
            node.fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action!!(results)
            // Its words wrap rather than cut: one line is all of them.
            assertEquals("$label whole, on one line", 1, results.single().lineCount)
            node.bounds
        }
        assertEquals(4, marks.size)
        val density = 3f
        for ((i, pill) in pills.withIndex()) {
            if (tall != null) assertDp("${buttons[i].second} $tall tall", tall, pill.height)
            if (tall != null) assertDp("${buttons[i].second} as tall as the first", pills[0].height, pill.height)
            assertEquals("${buttons[i].second} at least 50", true, pill.height >= 50.dp - TOLERANCE)
            if (wide != null) assertDp("${buttons[i].second} as wide as Start", wide, pill.width)
            assertDp("${buttons[i].second} as wide as the first", pills[0].width, pill.width)
            assertEquals("${buttons[i].second} at least Start's 280", true, pill.width >= 280.dp - TOLERANCE)
            assertDp("${buttons[i].second} centred", (PHONE_WIDTH / 2f).dp, (pill.left + pill.right) / 2)
            val mark = marks[i]
            assertDp("mark 20", 20.dp, (mark.width / density).dp)
            assertDp("its mark in the first column", (marks[0].left / density).dp, (mark.left / density).dp)
            assertDp("its words at the first's x", labels[0].left, labels[i].left)
            assertDp("12 from mark to words", (mark.right / density).dp + 12.dp, labels[i].left)
            assertDp("mark centred on the pill's height", (pill.top + pill.bottom) / 2, ((mark.top + mark.bottom) / 2 / density).dp)
        }
        // The widest label's line is centred: as much room before its mark as after its words.
        val widest = labels.maxBy { it.right }
        val before = (marks[0].left / density).dp - pills[0].left
        assertDp("the widest line centred", before, pills[0].right - widest.right)
        assertEquals("at least 16 before the marks", true, before >= 16.dp - TOLERANCE)
    }

    /**
     * The pill's own fill, beside its mark: Apple's Start's own (black in
     * the light, near-white in the dark); the other three the gradient
     * through Scan QR code's see-through surface, none white or black.
     */
    @Test
    fun theSamePillLight() = checkFill(dark = false)

    @Test
    fun theSamePillDark() = checkFill(dark = true)

    private fun checkFill(dark: Boolean) {
        screen(dark = dark)
        rule.waitForIdle()
        val image = rule.onRoot().captureToImage().asAndroidBitmap()
        val fills = buttons.map { (tag, _) ->
            val pill = rule.node(tag).bounds
            Color(image.getPixel(((pill.left + 10.dp).value * 3).toInt(), (((pill.top + pill.bottom) / 2).value * 3).toInt()))
        }
        val ink = if (dark) StartSpec.darkText else StartSpec.lightText
        val apple = buttons.indexOfFirst { it.first == CloudTags.PRIMARY }
        assertEquals("apple's fill, Start's", RoundButtonFill.of(if (dark) DarkColors else LightColors).background.toArgb(), fills[apple].toArgb())
        for ((i, fill) in fills.withIndex().filter { it.index != apple }) {
            assertEquals("${buttons[i].second}: see-through, not the ink", false, fill.toArgb() == ink.toArgb())
            assertEquals("${buttons[i].second}: see-through, not solid white", false, fill.toArgb() == Color.White.toArgb())
            assertEquals("${buttons[i].second}: light in the light, dark in the dark", !dark, fill.red + fill.green + fill.blue > 1.5f)
        }
    }

    /**
     * Apple, Google or GitHub pressed: from the press until the attempt
     * ends, that one spins in its mark's 20 (the browser up, Google's sheet,
     * the code's exchange), its words where they were and nothing resized,
     * and none of the four, email's included, can be pressed. Cancelled
     * (signed out again) or failed, the spinner goes and all four are back.
     */
    @Test
    fun thePressedOneSpinsInItsMarksPlaceTheOthersWait() {
        screen()
        val ends = listOf(
            CloudTags.GOOGLE to CloudAccountState.SignedOut(),
            CloudTags.PRIMARY to CloudAccountState.Failed(ServerAuthException.Reason.Unreachable),
            CloudTags.SECONDARY to CloudAccountState.SignedOut(),
            CloudTags.PRIMARY to CloudAccountState.SignedOut(),
        )
        for ((tag, end) in ends) {
            val pills = buttons.map { rule.node(it.first).bounds }
            val labels = buttons.map { rule.onNode(hasText(it.second), useUnmergedTree = true).bounds }
            val marks = rule.onAllNodes(hasTestTag(CloudTags.MARK), useUnmergedTree = true).fetchSemanticsNodes().map { it.boundsInRoot }
            rule.node(tag).performClick()
            rule.waitForIdle()
            val busy = rule.onAllNodes(hasTestTag(CloudTags.BUSY), useUnmergedTree = true).fetchSemanticsNodes().map { it.boundsInRoot }
            assertEquals("$tag: one spinner", 1, busy.size)
            assertEquals("$tag: the spinner in its mark's place", marks[buttons.indexOfFirst { it.first == tag }], busy.single())
            for ((i, button) in buttons.withIndex()) {
                rule.node(button.first).assertIsNotEnabled()
                assertEquals("$tag: ${button.second} didn't move", pills[i], rule.node(button.first).bounds)
                assertEquals("$tag: ${button.second}'s words didn't move", labels[i], rule.onNode(hasText(button.second), useUnmergedTree = true).bounds)
            }
            state.value = end
            rule.waitForIdle()
            checkReady()
        }
        rule.node(CloudTags.EMAIL_SIGN_IN).performClick()
        assertEquals("email goes straight on", 1, emails)
        checkReady()
    }

    /**
     * The browser's sign-in given up with no word from it (a Custom Tab
     * closed, the app gone and back with no redirect): on resume the
     * account is signed out again and the spinner gone. Only the browser's:
     * nothing changes while the app is away.
     */
    @Test
    fun aBrowserClosedWithNoAnswerClearsOnResume() {
        val owner = object : LifecycleOwner {
            val registry = LifecycleRegistry(this)
            override val lifecycle: Lifecycle get() = registry
        }
        owner.registry.currentState = Lifecycle.State.RESUMED
        val http = OkHttpClient()
        val account = CloudAccount(scope, AgentOrigin.parse("https://accounts.example.com"), AgentOrigin.parse("https://api.example.com"), ServerAuthClient(http), http)
        rule.setHappyContent {
            CompositionLocalProvider(LocalLifecycleOwner provides owner) {
                val now by account.state.collectAsState()
                CloudScreen(
                    state = now, servers = null, failure = null, here = emptySet(), joins = emptyMap(), image = { null },
                    onOpenBrowser = { account.browserUrl(it) }, onSignInWithGoogle = {}, onEmail = {}, signInWithPassword = { _, _ -> PasswordSignIn.Wrong },
                    onReload = {}, onJoinServer = {}, onSignOut = {}, onCreate = {}, onBack = {},
                )
                CloudBrowserReturn(account)
            }
        }
        rule.node(CloudTags.SECONDARY).performClick()
        // The tab opening: the app goes, and stays waiting.
        owner.registry.currentState = Lifecycle.State.CREATED
        rule.waitForIdle()
        assertEquals(CloudAccountState.InBrowser, account.state.value)
        rule.onNode(hasTestTag(CloudTags.BUSY), useUnmergedTree = true).assertExists()
        owner.registry.currentState = Lifecycle.State.RESUMED
        rule.waitForIdle()
        assertEquals(CloudAccountState.SignedOut(), account.state.value)
        checkReady()
    }

    /** No spinner, all four ready. */
    private fun checkReady() {
        rule.onAllNodes(hasTestTag(CloudTags.BUSY), useUnmergedTree = true).fetchSemanticsNodes().let { assertEquals("no spinner", 0, it.size) }
        for ((tag, _) in buttons) rule.node(tag).assertIsEnabled()
    }
}
