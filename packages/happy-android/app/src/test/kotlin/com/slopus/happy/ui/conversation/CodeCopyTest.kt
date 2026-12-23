package com.slopus.happy.ui.conversation

import android.content.Context
import android.graphics.Bitmap
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.Density
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.chat.markdown.parseMessageMarkdown
import com.slopus.happy.conversation.AgentInfo
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.chat.LiftSelected
import com.slopus.happy.ui.chat.MarkdownTags
import com.slopus.happy.ui.chat.MessageCallbacks
import com.slopus.happy.ui.chat.MessageLiftTags
import com.slopus.happy.ui.chat.userMessageBubblePalette
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * Copying in a Happy Agent chat: nothing on the page offers it, a hold
 * does, and a long press on inline code takes the span whole. Pictures go
 * under build/conversation-screens.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CodeCopyTest {
    @get:Rule
    val rule = createComposeRule()

    private val context: Context get() = ApplicationProvider.getApplicationContext()
    private val typesetter: Typesetter get() = Typesetter.of(context)
    private val agent = AgentInfo("a1", "w1", null, "Fix the login redirect", "idle", null, null, 1_755_300_000_000, 1_755_400_000_000, 0, 2)

    private val markdown = """
        Run `npm test -- --watch` before you push.

        ```ts
        await setSession(token)
        redirect(next)
        ```

        > Ship it once the tests pass.
    """.trimIndent()
    private val answer = ConversationRow.Text("a:0", markdown, parseMessageMarkdown(markdown))

    @After fun relax() {
        ProseSelection.selected = null
        LiftSelected.selected = null
    }

    private fun showScreen(dark: Boolean = false) {
        rule.setHappyContent(dark) {
            ConversationScreen(ConversationState(created = true, loaded = true, rows = listOf(answer), agent = agent), ConversationScreenActions())
        }
    }

    private fun shot(name: String) {
        val dir = File("build/conversation-screens").apply { mkdirs() }
        File(dir, "$name.png").outputStream().use { rule.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    /** How many things on screen say [label], in words or to a screen reader. */
    private fun nodesSaying(label: String) =
        rule.onAllNodes(hasText(label) or hasContentDescription(label), useUnmergedTree = true).fetchSemanticsNodes().size

    /** Where inline code sits on the drawn paragraph, in its segment's pixels. */
    private fun codePoint(): Offset {
        val prose = typesetter.prose(ProseSource(answer.key, ProseKind.Answer, answer.text, answer.blocks), typesetter.geometry.at(Density(context), false))
        val segment = prose.segments.first() as DrawnSegment
        val piece = segment.parts.first().pieces.single()
        val box = piece.layout.getBoundingBox(piece.text.text.indexOf("test"))
        return Offset(piece.x + box.center.x, segment.tops[0] + piece.y + box.center.y)
    }

    @Test fun `a fenced block, a quote and an answer have no copy button`() {
        showScreen()
        rule.node(MarkdownTags.CODE_BLOCK).assertExists()
        rule.node(MarkdownTags.QUOTE).assertExists()
        for (label in listOf("Copy", "Copy code")) {
            assertEquals(label, 0, nodesSaying(label))
        }
        shot("code-no-copy")
    }

    @Test fun `a long press on inline code selects the span whole, not its word`() {
        val selected = ArrayList<String>()
        ProseSelection.selected = { selected += it }
        // No lift here: the answer selects in place.
        rule.setHappyContent { ConversationRowView(answer, userMessageBubblePalette(null, false), ConversationRowActions(MessageCallbacks(), onRetryFailure = {}, loadMedia = { ByteArray(0) })) }
        val at = codePoint()
        rule.onAllNodesWithTag(ProseTags.TEXT, useUnmergedTree = true)[0].performTouchInput { longClick(at) }
        rule.mainClock.advanceTimeBy(200)
        rule.waitForIdle()
        assertEquals(listOf("npm test -- --watch"), selected)
    }

    @Test fun `held on inline code, the lift's Select takes the span whole`() {
        val selected = ArrayList<String>()
        LiftSelected.selected = { selected += it }
        showScreen()
        val at = codePoint()
        rule.onAllNodesWithTag(ProseTags.TEXT, useUnmergedTree = true)[0].performTouchInput { longClick(at) }
        rule.waitForIdle()
        rule.node(MessageLiftTags.SELECT).performClick()
        rule.waitForIdle()
        assertEquals(listOf("npm test -- --watch"), selected)
        shot("code-inline-selected")
    }

    @Test fun `held elsewhere, Select still takes everything`() {
        val selected = ArrayList<String>()
        LiftSelected.selected = { selected += it }
        showScreen()
        val at = codePoint()
        rule.onAllNodesWithTag(ProseTags.TEXT, useUnmergedTree = true)[0].performTouchInput { longClick(Offset(8f, at.y)) }
        rule.waitForIdle()
        rule.node(MessageLiftTags.SELECT).performClick()
        rule.waitForIdle()
        assertEquals(1, selected.size)
        assertEquals(true, selected.single().startsWith("Run npm test -- --watch before you push."))
    }
}
