package com.slopus.happy.chat.markdown

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MessageMathTest {
    private fun text(source: String) = parseMessageMarkdown(source).filterIsInstance<MarkdownBlock.Text>().flatMap { it.content }

    @Test fun `the four delimiters retain source and set math style`() {
        val source = "A \$x^2\$, \\(\\frac{a}{b}\\), \$\$\\sum_{i=1}^n i\$\$, and \\[\\sqrt{3}\\]."
        val spans = text(source)
        assertEquals(source, spans.joinToString("") { it.text })
        assertEquals(listOf(
            MessageMath("x^2", false), MessageMath("\\frac{a}{b}", false),
            MessageMath("\\sum_{i=1}^n i", true), MessageMath("\\sqrt{3}", true),
        ), spans.mapNotNull { it.math })
    }

    @Test fun `multiline TeX is opaque to Markdown and survives verbatim`() {
        val tex = "\\begin{aligned}\na &= b * c | d \\\\\ne &= f\n\\end{aligned}"
        val formula = "\$\$\n$tex\n\$\$"
        val spans = text("Before $formula after.")
        assertEquals(listOf("Before ", formula, " after."), spans.map { it.text })
        assertEquals(MessageMath(tex, true), spans[1].math)
        val bold = text("**see \\(a*b\\) here**").single { it.math != null }
        assertEquals(setOf(SpanStyle.Bold), bold.styles)
        assertEquals("a*b", bold.math!!.latex)
    }

    @Test fun `currency and incomplete delimiters stay text`() {
        for (source in listOf("Costs \$5 and \$10.", "Costs \$1,000 today", "Not \$x\$5", "\$ x\$", "\$x \$", "\$\$\$x\$\$\$", "Pending \\(x", "Open \$x")) {
            val spans = text(source)
            assertEquals(source, spans.joinToString("") { it.text })
            assertTrue(source, spans.none { it.math != null })
        }
        assertEquals(listOf("x"), text("It costs \$5 and \$10; now \$x\$.").mapNotNull { it.math?.latex })
        assertEquals(listOf("5+3"), text("Compute \$5+3\$.").mapNotNull { it.math?.latex })
    }

    @Test fun `escaped openers are literal and escaped closers stay inside math`() {
        val parts = text("Cost \\\$5; \\\\(x\\\\); real \$x+\\\$\$.")
        assertEquals("Cost \$5; \\(x\\); real \$x+\\\$\$.", parts.joinToString("") { it.text })
        assertEquals(listOf("x+\\\$"), parts.mapNotNull { it.math?.latex })
    }

    @Test fun `code runs and fences are opaque but surrounding prose is not`() {
        val source = "``one ` \$x\$ \\(y\\)`` then \$z\$\n````txt\n\$\$no\$\$\n```\n\\[still code\\]\n````\n~~~\n\\[more code\\]\n~~~\n\\[yes\\]"
        val blocks = parseMessageMarkdown(source)
        val first = (blocks[0] as MarkdownBlock.Text).content
        assertEquals(MarkdownSpan(setOf(SpanStyle.Code), "one ` \$x\$ \\(y\\)"), first[0])
        assertEquals(MessageMath("z", false), first.last().math)
        assertEquals(MarkdownBlock.CodeBlock("txt", "\$\$no\$\$\n```\n\\[still code\\]"), blocks[1])
        assertEquals(MarkdownBlock.CodeBlock(null, "\\[more code\\]"), blocks[2])
        assertEquals(MessageMath("yes", true), (blocks[3] as MarkdownBlock.Text).content.single().math)
        assertTrue(text("Open `\$x\$").none { it.math != null })
        assertEquals(listOf("yes"), text("Try `before\n\$notmath\$` then \$yes\$").mapNotNull { it.math?.latex })
    }

    @Test fun `links stay intact and delimiters do not change document Markdown`() {
        val link = text("[formula \$x\$](https://example.com/\$no\$)")
        assertEquals(listOf("https://example.com/\$no\$"), link.mapNotNull { it.url }.distinct())
        assertEquals(MessageMath("x", false), link.last().math)
        assertNull((parseMarkdownDocument("\$x\$").single() as MarkdownBlock.Text).content.single().math)
        assertEquals("\\unknown{x*y}", text("\$\\unknown{x*y}\$").single().math!!.latex)
    }

    @Test fun `invalid or expensive TeX need not reach the native engine`() {
        for (latex in listOf("\\frac{1", "\\includegraphics{foo}", "\\gdef\\foo{\\foo}\\foo", "x".repeat(2049),
            "{".repeat(33) + "x" + "}".repeat(33), "\\sqrt".repeat(129), "x^2".repeat(129),
        )) assertFalse(latex.take(30), acceptsMessageMath(latex))
        assertTrue(acceptsMessageMath("\\left\\{\\frac{1}{2}\\right\\}"))
    }
}
