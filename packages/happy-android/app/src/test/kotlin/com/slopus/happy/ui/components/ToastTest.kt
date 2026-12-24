package com.slopus.happy.ui.components

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyDescendant
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.PHONE_WIDTH
import com.slopus.happy.ui.assertBox
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.theme.HappyColors
import com.slopus.happy.ui.theme.HappyTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * [Toast]: what didn't work, over the top of a screen. It takes no room
 * (the screen under it is where it is without one), has a close button, is
 * replaced where it is by a newer one, is read out as it comes, grows with
 * its words, and is a warning-coloured ground under regular text.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ToastTest {
    @get:Rule val rule = createComposeRule()

    private var text by mutableStateOf<String?>(null)
    private var tone by mutableStateOf(ToastTone.Warning)
    private var closes = 0
    private lateinit var colors: HappyColors

    private fun screen(dark: Boolean = false, density: Density? = null) = rule.setHappyContent(dark) {
        colors = HappyTheme.colors
        CompositionLocalProvider(LocalDensity provides (density ?: LocalDensity.current)) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Box(Modifier.size(200.dp).testTag("content"))
                Toast(text, { closes++ }, tone = tone)
            }
        }
    }

    private fun layout(): TextLayoutResult {
        val results = ArrayList<TextLayoutResult>()
        rule.node(ToastTags.TEXT).fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action!!(results)
        return results.single()
    }

    /** 12 from the top and the sides, 48 tall for a line, its close 48 square at its end; and nothing under it moves. */
    @Test
    fun itLiesOverTheTopAndTakesNoRoom() {
        screen()
        rule.node(ToastTags.TOAST).assertDoesNotExist()
        val content = rule.node("content").bounds
        text = "That code is wrong or has expired."
        rule.waitForIdle()
        val toast = rule.node(ToastTags.TOAST).bounds
        assertBox("toast", toast, 12.dp, 12.dp, (PHONE_WIDTH - 24).dp, 48.dp)
        assertBox("close", rule.node(ToastTags.CLOSE).bounds, toast.right - 48.dp, toast.top, 48.dp, 48.dp)
        assertDp("its words 16 in", toast.left + 16.dp, rule.node(ToastTags.TEXT).bounds.left)
        assertDp("its words end at the close", toast.right - 48.dp, rule.node(ToastTags.TEXT).bounds.right)
        assertEquals("the screen under it is where it was", content, rule.node("content").bounds)
        text = null
        rule.waitForIdle()
        rule.node(ToastTags.TOAST).assertDoesNotExist()
        assertEquals(content, rule.node("content").bounds)
    }

    /** It slides down from above its place as it comes, over the screen, and is at rest within a third of a second. */
    @Test
    fun itSlidesInFromTheTop() {
        rule.mainClock.autoAdvance = false
        screen()
        rule.mainClock.advanceTimeByFrame()
        text = "Happy Cloud couldn't be reached."
        // Composed, and not a frame further.
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(80)
        val during = rule.node(ToastTags.TOAST).bounds
        assertEquals("on its way down: ${during.top}", true, during.top < 12.dp)
        rule.mainClock.advanceTimeBy(ToastSpec.ENTER_MS + 100L)
        assertDp("at rest", 12.dp, rule.node(ToastTags.TOAST).bounds.top)
    }

    /** A newer one takes its place where it is; the close button only tells the caller, who drops it. No timer puts it away. */
    @Test
    fun aNewOneReplacesItAndItsCloseTellsTheCaller() {
        screen()
        text = "That code is wrong or has expired."
        rule.waitForIdle()
        val first = rule.node(ToastTags.TOAST).bounds
        text = "Too many tries. Wait a moment."
        rule.waitForIdle()
        rule.node(ToastTags.TEXT).assertTextEquals("Too many tries. Wait a moment.")
        assertEquals("one toast, where it was", first, rule.node(ToastTags.TOAST).bounds)
        // It waits for the person, however long.
        rule.mainClock.advanceTimeBy(60_000)
        rule.node(ToastTags.TEXT).assertTextEquals("Too many tries. Wait a moment.")
        assertEquals(0, closes)
        rule.node(ToastTags.CLOSE).performClick()
        assertEquals(1, closes)
        rule.node(ToastTags.TOAST).assertExists()
        text = null
        rule.waitForIdle()
        rule.node(ToastTags.TOAST).assertDoesNotExist()
    }

    /** TalkBack reads it as it comes and as it changes, and its close is a button that says so. */
    @Test
    fun itIsReadOutAsItComes() {
        text = "That code is wrong or has expired."
        screen()
        rule.node(ToastTags.TEXT).assert(SemanticsMatcher.expectValue(SemanticsProperties.LiveRegion, LiveRegionMode.Polite))
        rule.node(ToastTags.CLOSE).assert(SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Button))
        rule.node(ToastTags.CLOSE).assert(hasAnyDescendant(hasContentDescription("Close")))
    }

    /** Text at twice its size, and a long sentence: every line of it shows, the toast as tall as they need. */
    @Test
    fun largeTextIsNeverCut() {
        text = "Happy Cloud couldn't be reached. Check your connection and try again in a moment, or come back later."
        screen(density = Density(3f, fontScale = 2f))
        val words = layout()
        assertEquals("nothing cut", false, words.hasVisualOverflow)
        assertEquals("on several lines: ${words.lineCount}", true, words.lineCount >= 4)
        val toast = rule.node(ToastTags.TOAST).bounds
        val shown = rule.node(ToastTags.TEXT).bounds
        assertEquals("as tall as its words: ${toast.height}", true, toast.height >= 40.dp * words.lineCount)
        assertEquals("its words inside it", true, shown.top >= toast.top && shown.bottom <= toast.bottom)
        assertDp("still 12 from the top", 12.dp, toast.top)
        assertEquals("its close stays a 48 target", 48.dp, rule.node(ToastTags.CLOSE).bounds.height)
    }

    /** A warning's ground is the theme's warning colour over its surface; its words are the regular text, not red, not bold. */
    @Test
    fun aWarningColouredGroundUnderRegularText() {
        text = "That code is wrong or has expired."
        screen()
        val words = layout().layoutInput.style
        assertEquals(colors.text, words.color)
        assertNotEquals(colors.textDestructive, words.color)
        assertEquals(FontWeight.Normal, words.fontWeight ?: FontWeight.Normal)
        val warning = colors.boxWarning.border.copy(alpha = ToastSpec.WARNING_TINT).compositeOver(colors.surface)
        assertEquals("the warning ground", warning.toArgb(), ground())
        assertNotEquals("not the plain surface", colors.surface.toArgb(), ground())
        tone = ToastTone.Notice
        assertEquals("a notice is on the surface", colors.surface.toArgb(), ground())
    }

    @Test
    fun theWarningGroundInTheDark() {
        text = "That code is wrong or has expired."
        screen(dark = true)
        assertEquals(colors.text, layout().layoutInput.style.color)
        assertEquals(colors.boxWarning.border.copy(alpha = ToastSpec.WARNING_TINT).compositeOver(colors.surface).toArgb(), ground())
        assertEquals("opaque: nothing under it shows through", 255, Color(ground()).alpha.times(255).toInt())
    }

    /** The colour inside the toast, between its edge and its words. */
    private fun ground(): Int {
        rule.waitForIdle()
        val toast = rule.node(ToastTags.TOAST).bounds
        val density = 3
        return rule.onRoot().captureToImage().asAndroidBitmap().getPixel((toast.left.value + 8).toInt() * density, (toast.top.value + 24).toInt() * density)
    }
}
