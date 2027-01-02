package com.slopus.happy.ui.chat

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.IntrinsicMeasurable
import androidx.compose.ui.layout.IntrinsicMeasureScope
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.Measurable
import androidx.compose.ui.layout.MeasurePolicy
import androidx.compose.ui.layout.MeasureScope
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.ResolvedTextDirection
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.isSpecified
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

    /** Shows [source] in a narrow column, its formulas [height] ems tall and `z` [short], and answers with the layout of the text that holds them. */
    private fun layout(source: String, height: Double, width: Int = 240, fontScale: Float = 1f, short: Double = height, direction: LayoutDirection = LayoutDirection.Ltr): TextLayoutResult {
        rule.setHappyContent {
            CompositionLocalProvider(
                LocalDensity provides Density(3f, fontScale),
                LocalLayoutDirection provides direction,
                LocalChatMathLayout provides { _, math, _ ->
                    DisplayList(2.0, if (math.latex == "z") short else height, 0.0, listOf(DisplayItem.Line(0.0, 0.5, 2.0, 0.05, RaTeXColor.Black)))
                },
            ) {
                Column(Modifier.width(width.dp)) { for (block in parseMessageMarkdown(source)) MarkdownBlockView(block) }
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

    /** Every formula inside its own line. */
    private fun assertHaveRoom(layout: TextLayoutResult) = layout.layoutInput.placeholders.zip(layout.placeholderRects).forEach { (formula, rect) ->
        val line = layout.getLineForOffset(formula.start)
        assertTrue(
            "$rect in line $line, ${layout.getLineTop(line)} to ${layout.getLineBottom(line)}",
            rect!!.top >= layout.getLineTop(line) - 1f && rect.bottom <= layout.getLineBottom(line) + 1f,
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
        fun measure(words: AnnotatedString, least: Int) = measurer.measure(words, MarkdownSpec.text, placeholders = formulas, constraints = Constraints(minWidth = least, maxWidth = width), layoutDirection = direction)
        return measure(text, 0) to openTallLines(text, ::measure).let { measure(it.text, it.width) }
    }

    /** What is in [plain]'s lines, in the same order from left to right in [open]. */
    private fun assertSameOrder(plain: TextLayoutResult, open: TextLayoutResult) {
        assertEquals(starts(plain), starts(open))
        val text = plain.layoutInput.text
        for (line in 0 until plain.lineCount) {
            val letters = (plain.getLineStart(line) until plain.getLineEnd(line)).filter { !text[it].isWhitespace() }
            fun order(layout: TextLayoutResult) = letters.sortedBy { layout.getBoundingBox(it).center.x }
            assertEquals("line $line", order(plain), order(open))
        }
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
        assertSameOrder(plain, open)
    }

    @Test fun `a number that starts a line of words against the app's direction stays on its side`() {
        // The number is right of the formula and the word only because of the words on the line before.
        val word = "\u05E9\u05DC\u05D5\u05DD"
        val (plain, open) = opened(AnnotatedString("$word! 12 = $word 12 \uFFFC $word"), 90, 354)
        assertEquals(listOf(0, 16), starts(plain))
        assertEquals(starts(plain), starts(open))
        // On its own, only a right-to-left paragraph puts it there; the line stays where a left-to-right one starts.
        assertEquals(ResolvedTextDirection.Rtl, open.getParagraphDirection(16))
        assertEquals(0f, open.getLineLeft(1), 1f)
        assertEquals("the formula is where it was", plain.placeholderRects.single()!!.left, open.placeholderRects.single()!!.left, 1f)
    }

    @Test fun `two newlines after a tall formula at the end keep their lines`() {
        val (plain, open) = opened(AnnotatedString("F\n\n"), 90, 900)
        assertEquals(3, plain.lineCount)
        assertEquals(3, open.lineCount)
        assertHaveRoom(open)
    }

    @Test fun `a line whose order hangs on the next one stays with it`() {
        // The sign that ends the formula's line is between words of its own direction only because of the next line.
        val word = "\u05E9\u05DC\u05D5\u05DD"
        val (plain, open) = opened(AnnotatedString("a $word \uFFFC - $word a"), 90, 240)
        assertEquals(starts(plain), starts(open))
        assertEquals("the sign ends the first line", 9, plain.getLineEnd(0, visibleEnd = true) - 1)
        assertTrue("no paragraph starts at the second", open.layoutInput.text.paragraphStyles.none { it.start == plain.getLineStart(1) })
        assertHaveRoom(open)
    }

    @Test fun `an empty line among words against the app's direction is kept`() {
        val word = "\u05E9\u05DC\u05D5\u05DD"
        val (plain, open) = opened(AnnotatedString("$word \uFFFC $word\n$word\n\n$word"), 90, 900)
        assertEquals(4, plain.lineCount)
        assertEquals(starts(plain), starts(open))
    }

    @Test fun `a newline after words against the app's direction leaves their formula its room`() {
        val word = "\u05E9\u05DC\u05D5\u05DD"
        val (plain, open) = opened(AnnotatedString("\uFFFC $word $word (\n"), 90, 900)
        assertEquals(2, plain.lineCount)
        assertEquals(2, open.lineCount)
        assertHaveRoom(open)
    }

    @Test fun `every formula has room where more than one is tall`() {
        val (_, open) = opened(AnnotatedString("before F and then some words and F again, F and a few more words after it F"), 90, 400)
        assertEquals(4, open.placeholderRects.size)
        assertHaveRoom(open)
    }

    @Test fun `a formula that fit its line still does once the line before it is opened`() {
        // The short formula's line starts a paragraph without the Arabic letters that set the height before.
        val source = "\u0645\u0631\u062D\u0628\u0627 \$x\$ \u0645\u0631\u062D\u0628\u0627 word \$z\$ word \u0645\u0631\u062D\u0628\u0627"
        assertHaveRoom(layout(source, 4.0, 155, 2f, short = 1.5))
    }

    @Test fun `a line that wraps elsewhere without the next one stays with it`() {
        // A word broken over two lines: its first part alone breaks once more.
        val open = layout("\$x\$...don't", 4.0, 72)
        assertEquals(listOf(0, 9), starts(open))
        assertHaveRoom(open)
    }

    @Test fun `a line without a formula does not wrap in less than the text had`() {
        // The whole text's width is more than either line needs alone, and the second would break inside its word.
        val open = layout("\$x\$ ( here", 4.0, direction = LayoutDirection.Rtl)
        assertEquals(listOf(0, 4), starts(open))
        assertHaveRoom(open)
    }

    @Test fun `a row is as tall as the opened lines in it`() {
        // Asked for its height alone, a text answers with the one it has without its least width: here, a line more.
        val text = object : MeasurePolicy {
            override fun MeasureScope.measure(measurables: List<Measurable>, constraints: Constraints) = layout(constraints.minWidth, 200) {}
            override fun IntrinsicMeasureScope.minIntrinsicHeight(measurables: List<IntrinsicMeasurable>, width: Int) = 275
        }
        rule.setHappyContent {
            Row(Modifier.width(240.dp).height(IntrinsicSize.Min)) { Layout(Modifier.leastWidth(OpenedText(AnnotatedString(""), 90, 200)).testTag("text"), text) }
        }
        val drawn = rule.onNodeWithTag("text").fetchSemanticsNode()
        assertEquals(IntSize(90, 200), drawn.size)
        assertEquals(200, drawn.layoutInfo.parentInfo!!.height)
    }

    @Test fun `lines that stay together are as tall as their formula in large text`() {
        // Large text does not grow as much as small text does, and a formula's height is no text size.
        val word = "\u05E9\u05DC\u05D5\u05DD"
        val open = layout("a $word \$x\$ $word - $word 12 $word a", 4.0, fontScale = 2f)
        val formula = open.placeholderRects.filterNotNull().single()
        assertTrue("lines stay together", open.layoutInput.text.paragraphStyles.any { it.item.lineHeight.isSpecified })
        assertHaveRoom(open)
        for (line in 0 until open.lineCount) assertTrue("line $line is ${open.getLineBottom(line) - open.getLineTop(line)}, the formula ${formula.height}", open.getLineBottom(line) - open.getLineTop(line) <= formula.height + 2f)
    }

    @Test fun `opened lines of right-to-left words stay on their side`() {
        val word = "\u05E9\u05DC\u05D5\u05DD"
        val (plain, open) = opened(AnnotatedString("$word $word \uFFFC $word $word"), 90, 160, LayoutDirection.Rtl)
        assertTrue("it wraps", plain.lineCount > 1)
        assertEquals(plain.size.width, open.size.width)
        for (line in 0 until plain.lineCount) assertEquals("line $line", plain.getLineRight(line), open.getLineRight(line), 1f)
    }

    @Test fun `letters with their direction overridden stay in order`() {
        // Hebrew letters set from left to right: a line that starts after the character that says so stays with it.
        val (_, open) = opened(AnnotatedString("\u202D\uFFFC \u05D0\u05D1\u202C"), 90, 65)
        assertEquals(2, open.lineCount)
        assertTrue("no paragraph starts at the second", open.layoutInput.text.paragraphStyles.none { it.start == open.getLineStart(1) })
        assertHaveRoom(open)
    }

    @Test fun `a long text whose lines cannot part still gives its formula room`() {
        val word = "\u05E9\u05DC\u05D5\u05DD"
        val (plain, open) = opened(AnnotatedString("a $word \uFFFC " + "- ".repeat(4000) + "$word a"), 90, 300)
        assertEquals(starts(plain), starts(open))
        assertHaveRoom(open)
    }

    @Test fun `bold words stay bold`() {
        val text = buildAnnotatedString {
            append("words before ")
            withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append("bold words with F among them that wrap over several lines") }
            append(" and after")
        }
        val (plain, open) = opened(text, 90, 500)
        assertTrue("it is opened", open.layoutInput.text.paragraphStyles.size > 1)
        assertEquals(text.spanStyles, open.layoutInput.text.spanStyles)
        assertEquals(starts(plain), starts(open))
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
