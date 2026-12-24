package com.slopus.happy.ui.chat

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.chat.markdown.MarkdownBlock
import com.slopus.happy.chat.markdown.parseMarkdown
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * A table's column is as wide as its longest word as drawn (iOS
 * `TableColumnWordsTests`): the character-count estimate alone broke bold,
 * wide and enlarged ones.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class MarkdownTableWordsTest {
    @get:Rule
    val rule = createComposeRule()

    private val words = listOf("Desktop", "Android", "WWWWWWWW", "notifications")
    private val sentence = "Types, formatting, build, and the state tests all pass on the final code."

    /** Shows the table as a card and as a grid, the text [scale] times its size. */
    private fun show(scale: Float) {
        val source = "| Part | Result |\n|---|---|\n" + words.joinToString("\n") { "| **$it** | ok |" } + "\n| Notes | $sentence |"
        val table = parseMarkdown(source).filterIsInstance<MarkdownBlock.Table>().single()
        rule.setHappyContent {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, scale)) {
                Column {
                    TableCard(table) { 0 to 0 }
                    MarkdownBlockView(table, null)
                }
            }
        }
    }

    private fun lines(text: String): List<Int> {
        val nodes = rule.onAllNodesWithText(text, useUnmergedTree = true)
        val count = nodes.fetchSemanticsNodes().size
        assertEquals("$text in the card and the grid", 2, count)
        return (0 until count).map { index ->
            val results = mutableListOf<TextLayoutResult>()
            nodes[index].performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(results) }
            results.single().lineCount
        }
    }

    private fun check(scale: Float) {
        show(scale)
        assertEquals("words broken at $scale", emptyList<String>(), words.filter { word -> lines(word).any { it != 1 } })
        assertTrue("a sentence still wraps", lines(sentence).all { it > 1 })
    }

    @Test fun `no word breaks at the default size`() = check(1f)

    @Test fun `no word breaks in smaller text`() = check(0.85f)

    @Test fun `no word breaks in larger text`() = check(1.3f)

    @Test fun `no word breaks in the largest text`() = check(1.8f)
}
