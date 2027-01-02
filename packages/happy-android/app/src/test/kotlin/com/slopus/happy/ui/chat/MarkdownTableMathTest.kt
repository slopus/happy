package com.slopus.happy.ui.chat

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.chat.markdown.MarkdownBlock
import com.slopus.happy.chat.markdown.parseMessageMarkdown
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.setHappyContent
import io.ratex.DisplayItem
import io.ratex.DisplayList
import io.ratex.RaTeXColor
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Formulas in a table's cells. A row is as tall as its tallest cell, which
 * asks each cell for its intrinsic height, and a cell that subcomposes to
 * learn its width can't answer: Compose throws, and the chat can't be opened.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class MarkdownTableMathTest {
    @get:Rule
    val rule = createComposeRule()

    /** Shows [source]'s table with every formula [width] ems wide and [height] tall. */
    private fun show(source: String, width: Double, height: Double, card: Boolean) {
        val table = parseMessageMarkdown(source).filterIsInstance<MarkdownBlock.Table>().single()
        rule.setHappyContent {
            CompositionLocalProvider(
                LocalChatMathLayout provides { _, _, _ ->
                    DisplayList(width, height, 0.0, listOf(DisplayItem.Line(0.0, height / 2, width, 0.05, RaTeXColor.Black)))
                },
            ) {
                Column { if (card) TableCard(table) { 0 to 0 } else MarkdownBlockView(table) }
            }
        }
        rule.waitForIdle()
    }

    private fun formulas(): List<SemanticsNode> = rule.onAllNodesWithTag(MarkdownTags.INLINE_MATH, useUnmergedTree = true).fetchSemanticsNodes()

    private fun tableBounds() = rule.onNodeWithTag(MarkdownTags.TABLE, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot

    private fun drawsInHeaderAndBody(card: Boolean) {
        show("| Size \$n\$ | Notes |\n|---|---|\n| \$N=210\$ | plain |\n| about \$r \\approx 0.89\$ here | plain |", 2.0, 1.0, card)
        assertEquals("one formula in the header, two in the body", 3, formulas().size)
    }

    @Test fun `a grid draws formulas in its header and body`() = drawsInHeaderAndBody(card = false)

    @Test fun `a card draws formulas in its header and body`() = drawsInHeaderAndBody(card = true)

    @Test fun `a tall formula makes its row taller`() {
        show("| A | B |\n|---|---|\n| \$x\$ | plain |", 2.0, 6.0, card = false)
        val formula = formulas().single().boundsInRoot
        val table = tableBounds()
        assertTrue("the formula is as tall as it is set: ${formula.height}", formula.height >= with(rule.density) { MarkdownSpec.tableCellText.fontSize.toPx() } * 6)
        assertTrue("$formula in $table", formula.top >= table.top && formula.bottom <= table.bottom)
    }

    @Test fun `a wide formula shrinks to its cell`() {
        // The narrowest column, 80, has 56 past its padding; 5 ems of 16 want 80 and 2 pixels.
        show("| A | B |\n|---|---|\n| \$x\$ | plain |", 5.0, 1.0, card = false)
        val room = with(rule.density) { (MarkdownSpec.TABLE_MIN_COL_WIDTH - MarkdownSpec.TABLE_CELL_H_PADDING) * density }
        val width = formulas().single().boundsInRoot.width
        assertTrue("$width in $room", width <= room + 1f && width > room - 4f)
    }
}
