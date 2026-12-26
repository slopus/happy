package com.slopus.happy.ui.chat

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.ResolvedTextDirection
import androidx.compose.ui.text.withLink
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.chat.markdown.parseMessageMarkdown
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.setHappyContent
import io.ratex.DisplayItem
import io.ratex.DisplayList
import io.ratex.RaTeXColor
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Inline formulas and the lines they stand on. A line is its style's line
 * height, and as tall as its formula where that is taller (a matrix, a nested
 * fraction), so a formula never covers the lines above and below it.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class MarkdownTallMathTest {
    @get:Rule
    val rule = createComposeRule()

    /** Shows [source] in a narrow column, its formulas [height] ems tall, and answers with the layout of the text that holds them. */
    private fun layout(source: String, height: Double): TextLayoutResult {
        rule.setHappyContent {
            CompositionLocalProvider(
                LocalChatMathLayout provides { _, _, _ ->
                    DisplayList(2.0, height, 0.0, listOf(DisplayItem.Line(0.0, height / 2, 2.0, 0.05, RaTeXColor.Black)))
                },
            ) {
                Column(Modifier.width(240.dp)) { for (block in parseMessageMarkdown(source)) MarkdownBlockView(block) }
            }
        }
        rule.waitForIdle()
        return rule.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsActions.GetTextLayoutResult), useUnmergedTree = true).fetchSemanticsNodes()
            .map { node -> ArrayList<TextLayoutResult>().also { node.config.getOrNull(SemanticsActions.GetTextLayoutResult)?.action?.invoke(it) }.single() }
            .single { it.placeholderRects.isNotEmpty() }
    }

    /** Every formula inside its own line, which is in the middle of the text. */
    private fun assertOnItsLine(layout: TextLayoutResult) {
        val formula = layout.placeholderRects.filterNotNull().single()
        val line = (0 until layout.lineCount).single { formula.center.y >= layout.getLineTop(it) && formula.center.y < layout.getLineBottom(it) }
        assertTrue("line $line of ${layout.lineCount} is in the middle", line > 0 && line < layout.lineCount - 1)
        assertTrue(
            "$formula in line $line, ${layout.getLineTop(line)} to ${layout.getLineBottom(line)}",
            formula.top >= layout.getLineTop(line) - 1f && formula.bottom <= layout.getLineBottom(line) + 1f,
        )
    }

    private val words = "words enough to fill the lines over a formula \$x\$ and then more words to fill the lines under it"

    @Test fun `a tall formula opens its line in a paragraph`() = assertOnItsLine(layout(words, 4.0))

    @Test fun `a tall formula opens its line in a list`() = assertOnItsLine(layout("- $words", 4.0))

    @Test fun `a tall formula opens its line in a heading`() = assertOnItsLine(layout("## $words", 4.0))

    @Test fun `the other lines keep their height beside a tall formula`() {
        val layout = layout(words, 4.0)
        val height = with(rule.density) { MarkdownSpec.text.lineHeight.toPx() }
        val lines = (0 until layout.lineCount).map { layout.getLineBottom(it) - layout.getLineTop(it) }
        assertEquals("one line is taller: $lines", 1, lines.count { it > height + 1f })
        assertEquals("the rest are as set: $lines", layout.lineCount - 1, lines.count { it in height - 1f..height + 1f })
    }

    @Test fun `a formula no taller than its line leaves every line as it was`() {
        val layout = layout(words, 1.0)
        val height = with(rule.density) { MarkdownSpec.text.lineHeight.toPx() }
        for (line in 0 until layout.lineCount) assertEquals("line $line", height, layout.getLineBottom(line) - layout.getLineTop(line), 1f)
    }

    /** [text] with a formula where it says "F" or an object replacement character, [height] sp tall, measured as it is and with its lines opened. */
    private fun opened(text: AnnotatedString, height: Int, width: Int, direction: LayoutDirection = LayoutDirection.Ltr): Pair<TextLayoutResult, TextLayoutResult> {
        lateinit var measurer: TextMeasurer
        rule.setHappyContent { measurer = rememberTextMeasurer() }
        rule.waitForIdle()
        val formulas = text.indices.filter { text[it] == 'F' || text[it] == '\uFFFC' }.map { AnnotatedString.Range(Placeholder(20.sp, height.sp, PlaceholderVerticalAlign.TextCenter), it, it + 1) }
        fun measure(words: AnnotatedString) = measurer.measure(words, MarkdownSpec.text, placeholders = formulas, constraints = Constraints(maxWidth = width), layoutDirection = direction)
        val plain = measure(text)
        return plain to measure(openTallLines(text, plain))
    }

    private fun starts(layout: TextLayoutResult) = (0 until layout.lineCount).map(layout::getLineStart)

    @Test fun `newlines beside a tall formula add no empty lines`() {
        val (plain, open) = opened(AnnotatedString("one\ntwo F two\nthree\n\nfour F\nfive"), 90, 900)
        assertEquals(starts(plain), starts(open))
        assertTrue("the text is taller", open.size.height > plain.size.height)
    }

    @Test fun `a newline after a tall formula at the end keeps its empty line`() {
        val (plain, open) = opened(AnnotatedString("one\ntwo F\n"), 90, 900)
        assertEquals(3, plain.lineCount)
        assertEquals(3, open.lineCount)
        val formula = open.placeholderRects.single()!!
        assertTrue("$formula in ${open.getLineTop(1)} to ${open.getLineBottom(1)}", formula.top >= open.getLineTop(1) - 1f && formula.bottom <= open.getLineBottom(1) + 1f)
    }

    @Test fun `the lines of right-to-left words keep their direction`() {
        val words = "\u0645\u0631\u062D\u0628\u0627 \u0628\u0643\u0645 "
        val (plain, open) = opened(AnnotatedString(words.repeat(6) + "latin F latin " + words.repeat(6)), 90, 600, LayoutDirection.Rtl)
        assertTrue("it wraps", plain.lineCount > 3)
        assertEquals(ResolvedTextDirection.Rtl, plain.getParagraphDirection(0))
        assertEquals(starts(plain), starts(open))
        for (start in starts(open)) assertEquals("from $start", ResolvedTextDirection.Rtl, open.getParagraphDirection(start))
    }

    @Test fun `words against the app's direction keep their order and side`() {
        val words = "\u0645\u0631\u062D\u0628\u0627 \u0628\u0643\u0645 "
        // Each line starts with a number: alone in a left-to-right paragraph it would go left of the words.
        val (plain, open) = opened(AnnotatedString(words.repeat(3) + "\n12 " + words + "\uFFFC " + words + "\n34 " + words.repeat(3)), 90, 900)
        assertEquals(starts(plain), starts(open))
        val text = plain.layoutInput.text
        for (line in 0 until plain.lineCount) {
            val letters = (plain.getLineStart(line) until plain.getLineEnd(line)).filter { !text[it].isWhitespace() }
            fun order(layout: TextLayoutResult) = letters.sortedBy { layout.getBoundingBox(it).left }
            assertEquals("line $line", order(plain), order(open))
        }
    }

    @Test fun `a link that wraps across a tall formula stays one`() {
        val text = buildAnnotatedString {
            append("before ")
            withLink(LinkAnnotation.Url("https://example.com")) { append("a link of many words with F in it that wraps over several lines") }
        }
        val (plain, open) = opened(text, 90, 500)
        assertTrue("it wraps", plain.lineCount > 2)
        assertEquals(text.text, open.layoutInput.text.text)
        assertEquals(text.getLinkAnnotations(0, text.length), open.layoutInput.text.getLinkAnnotations(0, text.length))
    }

    @Test fun `text whose formulas fit is left as it is`() {
        val text = AnnotatedString("words that wrap over some lines around F and then go on for a few more")
        val (plain, open) = opened(text, 20, 500)
        assertTrue("it wraps", plain.lineCount > 2)
        assertSame(text, open.layoutInput.text)
    }
}
