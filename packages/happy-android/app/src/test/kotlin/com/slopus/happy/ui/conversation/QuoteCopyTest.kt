package com.slopus.happy.ui.conversation

import android.content.ClipboardManager
import android.content.Context
import android.graphics.Bitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.chat.markdown.parseMessageMarkdown
import com.slopus.happy.conversation.AgentInfo
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.chat.MarkdownTags
import com.slopus.happy.ui.chat.MessageCallbacks
import com.slopus.happy.ui.chat.userMessageBubblePalette
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * A quote in a chat (a drafted email, say) offers the code block's copy:
 * in a Happy Agent chat the quiet icon at its top right, a check for 1.6 s,
 * copying its Markdown with one level of `>` markers taken off. Pictures go under
 * build/conversation-screens.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class QuoteCopyTest {
    @get:Rule
    val rule = createComposeRule()

    private val agent = AgentInfo("a1", "w1", null, "Draft the reply", "idle", null, null, 1_755_300_000_000, 1_755_400_000_000, 0, 2)
    private val clipboard get() = RuntimeEnvironment.getApplication().getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager

    private val markdown = """
        Here's a draft:

        > Hi Logan,
        >
        > Thanks for the call today. I'll send the contract over by Friday, and we can go through any questions then.
        >
        > > Earlier: can you send it this week?

        Want me to send it?
    """.trimIndent()
    private val answer = ConversationRow.Text("a:0", markdown, parseMessageMarkdown(markdown))
    private val copied = "Hi Logan,\n\nThanks for the call today. I'll send the contract over by Friday, and we can go through any questions then.\n\n> Earlier: can you send it this week?"

    private fun showScreen(dark: Boolean = false) {
        rule.setHappyContent(dark) {
            ConversationScreen(ConversationState(created = true, loaded = true, rows = listOf(answer), agent = agent), ConversationScreenActions())
        }
    }

    private fun shot(name: String) {
        val dir = File("build/conversation-screens").apply { mkdirs() }
        File(dir, "$name.png").outputStream().use { rule.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun said(label: String) = SemanticsMatcher.expectValue(SemanticsProperties.ContentDescription, listOf(label))

    @Test fun `a quote's copy is the code block's icon at its corner, copying its Markdown without its markers`() {
        showScreen()
        // Only the outermost quote offers one.
        val quotes = rule.onAllNodesWithTag(MarkdownTags.QUOTE, useUnmergedTree = true)
        assertEquals(2, quotes.fetchSemanticsNodes().size)
        assertEquals(1, rule.onAllNodesWithTag(MarkdownTags.QUOTE_COPY, useUnmergedTree = true).fetchSemanticsNodes().size)
        val quote = quotes[0].bounds
        val glyph = rule.node(MarkdownTags.QUOTE_COPY_GLYPH).bounds
        assertDp("glyph", 14, glyph.width)
        assertDp("from the right", 6 + 5, quote.right - glyph.right)
        assertDp("from the top", 6 + 5, glyph.top - quote.top)
        val copy = rule.node(MarkdownTags.QUOTE_COPY)
        copy.assert(said("Copy"))
        assertDp("reached 40 around", 40, copy.bounds.height)
        shot("quote-copy-icon")
        copy.performClick()
        rule.waitForIdle()
        assertEquals(copied, clipboard.primaryClip?.getItemAt(0)?.text?.toString())
        rule.node(MarkdownTags.QUOTE_COPY).assert(said("Copied"))
        shot("quote-copy-copied")
        rule.mainClock.advanceTimeBy(1_650)
        rule.waitForIdle()
        rule.node(MarkdownTags.QUOTE_COPY).assert(said("Copy"))
    }

    @Test fun `dark, the icon sits on the chat`() {
        showScreen(dark = true)
        rule.node(MarkdownTags.QUOTE_COPY).assert(said("Copy"))
        shot("quote-copy-icon-dark")
    }

    @Test fun `outside a Happy Agent chat the quote has the code block's Copy pill`() {
        rule.setHappyContent { ConversationRowView(answer, userMessageBubblePalette(null, false), ConversationRowActions(MessageCallbacks(), onRetryFailure = {}, loadMedia = { ByteArray(0) })) }
        rule.node(MarkdownTags.QUOTE_COPY_GLYPH).assertDoesNotExist()
        rule.node(MarkdownTags.QUOTE_COPY).performClick()
        rule.waitForIdle()
        assertEquals(copied, clipboard.primaryClip?.getItemAt(0)?.text?.toString())
        rule.onNodeWithText("Copied", useUnmergedTree = true).assertExists()
    }
}
