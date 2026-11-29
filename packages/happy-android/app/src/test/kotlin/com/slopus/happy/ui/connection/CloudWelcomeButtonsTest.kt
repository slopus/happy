package com.slopus.happy.ui.connection

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.R
import com.slopus.happy.connection.CloudAccountState
import com.slopus.happy.connection.PasswordSignIn
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.PHONE_WIDTH
import com.slopus.happy.ui.TOLERANCE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.start.StartSpec
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The welcome's four ways in, as the accounts service's sign-in page draws
 * them (happy-accounts src/pages.rs, `choose`), with real text metrics:
 * one pill each, their marks in one column and their words at one x.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CloudWelcomeButtonsTest {
    @get:Rule val rule = createComposeRule()

    private fun screen(density: Density? = null, dark: Boolean = false) = rule.setHappyContent(dark) {
        CompositionLocalProvider(LocalDensity provides (density ?: LocalDensity.current)) {
            CloudScreen(
                state = CloudAccountState.SignedOut(), servers = null, failure = null, here = emptySet(), joins = emptyMap(), image = { null },
                onOpenBrowser = {}, onSignInWithGoogle = {}, onEmail = {}, signInWithPassword = { _, _ -> PasswordSignIn.Wrong },
                onReload = {}, onJoinServer = {}, onContinue = {}, onCreate = {}, onSignOut = {}, onBack = {},
            )
        }
    }

    /** Each button's tag and its words, in the language the test runs in. */
    private val buttons get() = ApplicationProvider.getApplicationContext<android.content.Context>().let { context ->
        listOf(
            CloudTags.PRIMARY to context.getString(R.string.cloud_sign_in_apple),
            CloudTags.GOOGLE to context.getString(R.string.cloud_sign_in_google),
            CloudTags.SECONDARY to context.getString(R.string.cloud_sign_in_github),
            CloudTags.EMAIL_SIGN_IN to context.getString(R.string.cloud_sign_in_email),
        )
    }

    /**
     * The page's pill, each the same: 50 tall, as wide as its form (320)
     * and centred. In each a 20 mark, 12 before its words; the marks in
     * one column and the words starting at one x, the widest label's
     * line centred in its pill, as the page's start padding does.
     */
    @Test
    fun fourOfTheSamePillTheirMarksInOneColumn() {
        screen()
        checkTheColumn(tall = 50.dp)
    }

    /** Text 1.3 times as large: the column moves to make room, every label still whole and on one line, and still lined up; the pills grow with their line. */
    @Test
    fun largerTextStaysWholeAndLinedUp() {
        screen(Density(3f, fontScale = 1.3f))
        checkTheColumn(tall = null)
    }

    /**
     * Catalan's words are the longest ("Inicia la sessió amb GitHub"),
     * longer than the page's 102 a side allows for: measured, they stay
     * whole and on one line, and still line up. Apple's title, too long
     * for its button at 21, is as large as fits, and no smaller than the
     * others'.
     */
    @Test
    @Config(qualifiers = "+ca")
    fun aLongerLanguageStaysWholeAndLinedUp() {
        assertEquals("Inicia la sessió amb GitHub", buttons[2].second)
        screen()
        checkTheColumn(tall = 50.dp)
        val apple = title(buttons[0].second).fontSize.value
        assertEquals("apple's title shrunk to fit: $apple", true, apple in 17f..21f)
    }

    /**
     * Sign in with Apple by Apple's rules, in the shared layout: a title of
     * 21 (43% of 50), semibold, in pure black on white in the light and
     * pure white on black in the dark; the other three keep the page's.
     */
    @Test
    fun appleByApplesRulesLight() = checkApple(dark = false)

    @Test
    fun appleByApplesRulesDark() = checkApple(dark = true)

    private fun checkApple(dark: Boolean) {
        screen(dark = dark)
        val apple = title("Sign in with Apple")
        assertEquals(21f, apple.fontSize.value)
        assertEquals(26f, apple.lineHeight.value)
        assertEquals(if (dark) Color.White else Color.Black, apple.color)
        for ((_, label) in buttons.drop(1)) {
            val other = title(label)
            assertEquals(17f, other.fontSize.value)
            assertEquals(if (dark) StartSpec.darkText else StartSpec.lightText, other.color)
        }
        checkTheColumn(tall = 50.dp)
    }

    private fun title(label: String): androidx.compose.ui.text.TextStyle {
        val results = ArrayList<TextLayoutResult>()
        rule.onNode(hasText(label), useUnmergedTree = true).fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action!!(results)
        return results.single().layoutInput.style
    }

    /** [tall]: every pill's height; null, only that each is at least 50. */
    private fun checkTheColumn(tall: androidx.compose.ui.unit.Dp?) {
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
            assertDp("${buttons[i].second} as wide as the form", 320.dp, pill.width)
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
     * The pill's own fill, beside its mark: Apple's pure white in the light
     * and pure black in the dark; the other three the gradient through the
     * page's see-through surface, none white or black.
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
        assertEquals("apple's own fill", (if (dark) Color.Black else Color.White).toArgb(), fills[0].toArgb())
        for ((i, fill) in fills.withIndex().drop(1)) {
            assertEquals("${buttons[i].second}: see-through, not the ink", false, fill.toArgb() == ink.toArgb())
            assertEquals("${buttons[i].second}: see-through, not solid white", false, fill.toArgb() == Color.White.toArgb())
            assertEquals("${buttons[i].second}: light in the light, dark in the dark", !dark, fill.red + fill.green + fill.blue > 1.5f)
        }
    }
}
