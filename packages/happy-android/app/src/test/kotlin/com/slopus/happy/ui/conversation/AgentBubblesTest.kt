package com.slopus.happy.ui.conversation

import android.graphics.Bitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertIsNotDisplayed
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.DpRect
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.conversation.AgentInfo
import com.slopus.happy.conversation.Block
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.ConversationRowBuilder
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.conversation.Message
import com.slopus.happy.conversation.Presentation
import com.slopus.happy.conversation.TurnFold
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.PHONE_WIDTH
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.chat.DeliveryTags
import com.slopus.happy.ui.layout.ProvideWindowLayout
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * Always use bubbles (iOS `AgentChatBubbleTests`): the agent's words in
 * another person's bubble, its work in quieter ones of their own, how the
 * turn ended at the foot of its answer. Pictures go under
 * build/conversation-screens, or HAPPY_SHOTS_DIR.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AgentBubblesTest {
    @get:Rule
    val rule = createComposeRule()

    private val agent = AgentInfo("a1", "w1", null, "Fix the login redirect", "idle", null, null, 1, 2, 0, 0)
    private val answer = "Found it: the callback rewrote the URL before the cookie was written.\n\n- `callback.ts` now waits for the session\n- The **auth tests** pass"
    private val written = 1_755_300_000_000

    private fun built(message: Message) = ConversationRowBuilder.build(message, "a1", null, false)

    private val turn = built(Message("m1", "user", written, listOf(Block.Text("The login page loops back to itself after sign-in. Can you find out why?")))) +
        built(
            Message(
                "m2", "agent", written,
                listOf(
                    Block.Text("I'll follow the redirect first."),
                    Block.ToolCall("c1", "exec_command", "completed", Presentation.Command("grep -rn redirect sources/auth", null)),
                    Block.ToolCall("c2", "read_file", "completed", Presentation.Exploration.reads("callback.ts", "session.ts")),
                    Block.ToolCall("c4", "apply_patch", "completed", Presentation.FileDiff(listOf(Presentation.FileDiff.File("sources/auth/callback.ts", "update", 3, 1)))),
                    Block.Text(answer),
                ),
            ),
        ) + ConversationRow.TurnEnd("r1:status", "r1", "completed", 42_000, 3, answer)
    private val times = mapOf("m2" to written)

    private fun rows(open: Boolean) = TurnFold.fold("r1", turn, open).asReversed()

    private fun show(open: Boolean = false, dark: Boolean = false, bubbles: Boolean = true, chief: Boolean = false, rows: List<ConversationRow> = rows(open)) {
        rule.setHappyContent(dark) {
            ProvideWindowLayout {
                ConversationScreen(ConversationState(created = true, loaded = true, rows = rows, agent = agent, times = times), ConversationScreenActions(), bubbles = bubbles, face = if (chief) com.slopus.happy.ui.connection.chiefFace(null, null) else null)
            }
        }
    }

    private fun shot(name: String) {
        val dir = (System.getenv("HAPPY_SHOTS_DIR")?.let(::File) ?: File("build/conversation-screens")).apply { mkdirs() }
        File(dir, "$name.png").outputStream().use { rule.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun all(tag: String): List<DpRect> {
        val nodes = rule.onAllNodesWithTag(tag, useUnmergedTree = true)
        return (0 until nodes.fetchSemanticsNodes().size).map { nodes[it].bounds }.sortedBy { it.top }
    }

    @Test fun `how a turn ended moves into its answer, words and work run apart`() {
        val shown = AgentBubbles.of(rows(open = true), times)
        assertTrue(shown.rows.none { it is ConversationRow.TurnEnd })
        val last = shown.runs.getValue(shown.rows.first().key)
        assertEquals("r1:status", last.ended?.key)
        assertEquals(written, last.time)
        assertEquals(listOf(false, true, true), listOf(last.work, last.starts, last.ends))
        val work = shown.rows.mapNotNull { row -> shown.runs[row.key]?.takeIf { it.work } }
        assertTrue(work.size >= 3)
        // Newest first: the newest ends the run, the oldest starts it, and none has a time.
        assertTrue(work.first().ends && !work.first().starts)
        assertTrue(work.all { it.time == null && it.ended == null })
        assertNull("the person's own words are not the agent's", shown.runs["m1:user"])
    }

    @Test fun `a turn that ended on a tool keeps its own row, as work`() {
        val call = turn.filter { it is ConversationRow.Tool }.take(1)
        val end = ConversationRow.TurnEnd("r1:status", "r1", "stopped", 1_000, 1, null)
        val shown = AgentBubbles.of((call + end).asReversed(), times)
        assertEquals(end, shown.rows.first())
        assertEquals(true, shown.runs["r1:status"]?.work)
        assertNull(shown.runs["r1:status"]?.ended)
    }

    @Test fun `work sits in a quieter bubble apart from the words, the turn's end inside the answer`() {
        show()
        val words = all(AgentBubbleTags.WORDS)
        val work = all(AgentBubbleTags.WORK)
        assertTrue(words.isNotEmpty() && work.isNotEmpty())
        for (bubble in words + work) {
            assertDp("starts with a DM's", 20.dp, bubble.left)
            assertTrue("short of the far side: $bubble", bubble.right <= (PHONE_WIDTH - 12).dp + 0.5.dp)
        }
        for (a in words) for (b in work) assertTrue("apart: $a $b", a.bottom <= b.top || b.bottom <= a.top)
        val answer = words.last()
        val end = rule.node(TurnRowTags.TURN_END_LABEL).bounds
        assertDp("the words' edge", answer.left + 11.dp, end.left)
        assertTrue("inside", end.bottom <= answer.bottom && end.top >= answer.top)
        val time = all(DeliveryTags.TIME).last()
        assertDp("the time ends the line", answer.right - 11.dp, time.right)
        assertTrue("clear of the time", end.right < time.left)
        rule.onNode(hasText("Completed in\u00a042s"), useUnmergedTree = true).assertExists()
        rule.onNode(hasContentDescription("Copy"), useUnmergedTree = true).assertDoesNotExist()
        shot("bubbles-folded-light")
    }

    @Test fun `a tool call's bubble is as wide as what it says`() {
        show(open = true)
        val call = rule.onNode(hasTestTag(TurnRowTags.TOOL) and hasContentDescription("Explored callback.ts, session.ts", substring = true) and hasAnyAncestor(hasTestTag(AgentBubbleTags.WORK)), useUnmergedTree = true)
        call.assertExists()
        assertTrue("hugs", all(AgentBubbleTags.WORK).any { it.right - it.left < 300.dp })
        shot("bubbles-open-light")
    }

    @Test fun `dark, folded`() {
        show(dark = true)
        shot("bubbles-folded-dark")
    }

    @Test fun `dark, open`() {
        show(open = true, dark = true)
        shot("bubbles-open-dark")
    }

    private val code = "Now it waits for the session:\n\n```ts\nawait setSession(token)\nredirect(next)\n```\n\n> Ship it once the tests pass.\n\n[The auth docs](https://example.com) say the same."

    /** Two turns as Group tool calls draws them: one over, one still working. */
    private val grouped: List<ConversationRow> = run {
        val calls = turn.filterIsInstance<ConversationRow.Tool>().map { it.tool }
        built(Message("m1", "user", written, listOf(Block.Text("Can you fix the login redirect?")))) +
            built(Message("m2", "agent", written, listOf(Block.Text("I'll follow the redirect first.")))) +
            ConversationRow.Section("m3:0", calls, live = false, durationMs = 38_000) +
            built(Message("m4", "agent", written, listOf(Block.Text(code)))) +
            ConversationRow.TurnEnd("r1:status", "r1", "completed", 42_000, 3, code) +
            built(Message("m5", "user", written, listOf(Block.Text("Run the tests")))) +
            ConversationRow.Section("m6:0", built(Message("m6", "agent", written, listOf(Block.ToolCall("c5", "exec_command", "running", Presentation.Command("npm test", null))))).filterIsInstance<ConversationRow.Tool>().map { it.tool }, live = true, durationMs = null)
    }.asReversed()

    @Test fun `a section is a bubble as wide as it says, the widest while live`() {
        rule.mainClock.autoAdvance = false
        show(rows = grouped)
        rule.mainClock.advanceTimeBy(1_000)
        val work = all(AgentBubbleTags.WORK)
        assertEquals(2, work.size)
        assertTrue("over, it hugs", work[0].right < (PHONE_WIDTH - 40).dp)
        assertDp("live, the widest", (PHONE_WIDTH - 12).dp, work[1].right)
        shot("bubbles-sections-light")
    }

    @Test fun `sections, dark`() {
        rule.mainClock.autoAdvance = false
        show(rows = grouped, dark = true)
        rule.mainClock.advanceTimeBy(1_000)
        shot("bubbles-sections-dark")
    }

    @Test fun `the Chief of Staff's face is beside the last of its bubbles, all after its lane`() {
        show(open = true, chief = true)
        val faces = all(AgentBubbleTags.FACE)
        assertEquals(1, faces.size)
        val bubbles = all(AgentBubbleTags.WORDS) + all(AgentBubbleTags.WORK)
        for (bubble in bubbles) assertDp("after the lane", 48.dp, bubble.left)
        val face = faces.single()
        assertDp("lane", 12.dp, face.left)
        assertDp("28 round", 28.dp, face.right - face.left)
        assertDp("level with the answer's foot", bubbles.maxOf { it.bottom }, face.bottom)
        shot("bubbles-chief-light")
    }

    @Test fun `the Chief of Staff, dark`() {
        show(dark = true, chief = true)
        shot("bubbles-chief-dark")
    }

    @Test @Config(qualifiers = "w360dp-h780dp-xhdpi")
    fun `a narrow phone has no face, nor its lane`() {
        show(open = true, chief = true)
        rule.node(AgentBubbleTags.FACE).assertIsNotDisplayed()
        for (bubble in all(AgentBubbleTags.WORDS) + all(AgentBubbleTags.WORK)) assertDp("the plain edge", 20.dp, bubble.left)
        shot("bubbles-chief-narrow")
    }

    @Test fun `what the agent asks and can't show start where its words do`() {
        val question = ConversationRow.Undisplayable("m9", "m9", "unknown")
        show(rows = listOf<ConversationRow>(question) + rows(open = false))
        val words = all(AgentBubbleTags.WORDS)
        assertDp("the same edge", words.first().left, rule.node(ConversationRowTags.UNDISPLAYABLE).bounds.left + 5.dp)
        assertEquals(1, words.map { it.left }.distinct().size)
    }

    /** A bubble's own fill, clear of its corners, edge and words. */
    private fun fill(tag: String): Int {
        val image = rule.onAllNodesWithTag(tag, useUnmergedTree = true)[0].captureToImage().asAndroidBitmap()
        return image.getPixel(with(rule.density) { 5.dp.roundToPx() }, image.height / 2)
    }

    @Test fun `work and words look different`() {
        show(open = true)
        assertEquals(0xFFE6EAF0.toInt(), fill(AgentBubbleTags.WORK))
        assertEquals(0xFFFFFFFF.toInt(), fill(AgentBubbleTags.WORDS))
        assertNotEquals(fill(AgentBubbleTags.WORK), fill(AgentBubbleTags.WORDS))
    }

    @Test fun `turned off, the chat is on the page as before`() {
        show(bubbles = false)
        assertEquals(0, all(AgentBubbleTags.WORDS).size + all(AgentBubbleTags.WORK).size)
        rule.node(TurnRowTags.TURN_END).assertExists()
    }
}
