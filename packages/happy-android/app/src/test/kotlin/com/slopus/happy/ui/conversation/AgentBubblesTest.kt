package com.slopus.happy.ui.conversation

import android.graphics.Bitmap
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotDisplayed
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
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
import com.slopus.happy.ui.chat.MarkdownTags
import com.slopus.happy.ui.chat.rememberTextReveal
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
                ConversationScreen(ConversationState(created = true, loaded = true, rows = rows, agent = agent, times = times), ConversationScreenActions(), bubbles = bubbles, face = if (chief) com.slopus.happy.ui.connection.chiefFace(null) else null)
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

    @Test fun `a sticker stands alone where the bubbles start, and the turn's end keeps its row`() {
        val item = com.slopus.happy.conversation.MediaItem("image", "robot.webp", "image/webp", 512.0, 512.0, sticker = com.slopus.happy.stickers.StickerMark("A robot waving hello", listOf("👋"), "s-robot", "p-happy"))
        val sticker = ConversationRow.Media("m2:s", listOf(com.slopus.happy.conversation.MediaRef("c9", 0, item)), tool = turn.filterIsInstance<ConversationRow.Tool>().first().tool)
        val end = ConversationRow.TurnEnd("r1:status", "r1", "completed", 1_000, 1, null)
        val said = turn.filterIsInstance<ConversationRow.Text>().take(1)
        val rows = (said + sticker + end).asReversed()
        val shown = AgentBubbles.of(rows, times, stickers = true)
        assertEquals(rows, shown.rows)
        assertTrue(shown.runs.getValue(sticker.key).sticker)
        assertNull(shown.runs.getValue(sticker.key).ended)
        assertTrue("the words' run ends over it", shown.runs.getValue(said.single().key).ends)
        assertEquals("where nothing draws stickers it is a tool's picture", true, AgentBubbles.of(rows, times).runs.getValue(sticker.key).attachments)

        val ui = com.slopus.happy.ui.stickers.StickerFixtures.ui(androidx.test.core.app.ApplicationProvider.getApplicationContext())
        rule.setHappyContent {
            androidx.compose.runtime.CompositionLocalProvider(com.slopus.happy.ui.stickers.LocalStickerArt provides ui.art) {
                ProvideWindowLayout { ConversationScreen(ConversationState(created = true, loaded = true, rows = rows, agent = agent, times = times), ConversationScreenActions(), bubbles = true) }
            }
        }
        val drawn = all(com.slopus.happy.ui.stickers.StickerTags.MESSAGE).single()
        assertDp("starts with the bubbles", 12.dp, drawn.left)
        assertDp("180 wide", 180.dp, drawn.right - drawn.left)
        for (bubble in all(AgentBubbleTags.WORDS) + all(AgentBubbleTags.WORK)) assertTrue("in no bubble: $bubble $drawn", bubble.bottom <= drawn.top || bubble.top >= drawn.bottom)
    }

    private fun card(id: String, name: String): Block.ToolCall {
        val document = kotlinx.serialization.json.Json.parseToJsonElement(File("src/debug/assets/genui/fixtures/09-steps.json").readText())
        return Block.ToolCall(id, name, "completed", Presentation.GenUi(document))
    }

    private fun withCard(name: String) = (built(Message("m1", "user", written, listOf(Block.Text("Land it")))) +
        built(Message("m2", "agent", written, listOf(Block.Text("Both rebase cleanly."), card("c1", name), Block.Text("Both are on main."))))).asReversed()

    @Test fun `a finished activity's card stands alone in no bubble`() {
        val rows = withCard("python")
        val shown = AgentBubbles.of(rows, times)
        val card = shown.runs.getValue(rows.first { it is ConversationRow.GenUi }.key)
        assertEquals(listOf(true, false, true, true), listOf(card.card, card.work, card.starts, card.ends))
        assertNull(card.time)
        assertTrue("the words' runs end over it", shown.runs.getValue(rows.last { it is ConversationRow.Text }.key).ends)
        show(rows = rows)
        val drawn = all(AgentBubbleTags.CARD).single()
        assertDp("starts with the bubbles", 12.dp, drawn.left)
        assertDp("the widest", (PHONE_WIDTH - 12).dp, drawn.right)
        val words = all(AgentBubbleTags.WORDS)
        assertEquals(2, words.size)
        for (bubble in words) assertTrue("in no bubble: $bubble $drawn", bubble.bottom <= drawn.top || bubble.top >= drawn.bottom)
        val view = rule.node("genui.message").bounds
        assertDp("no margin over it", drawn.top, view.top)
        assertDp("or under it", drawn.bottom, view.bottom)
        shot("bubbles-activity-light")
    }

    @Test fun `a finished activity's card, dark`() {
        show(rows = withCard("python"), dark = true)
        shot("bubbles-activity-dark")
    }

    private fun withArtifact() = (built(Message("m1", "user", written, listOf(Block.Text("Show me")))) +
        built(Message("m2", "agent", written, listOf(Block.Text("Here it is."), Block.ToolCall("c1", "create_artifact", "completed", Presentation.Artifact("art", "html", "Motion Lab", 1))))) +
        ConversationRow.TurnEnd("r1:status", "r1", "completed", 12_000, 1, null)).filter { it !is ConversationRow.Tool }.asReversed()

    @Test fun `an artifact's card stands alone in no bubble, and the turn's end keeps its row`() {
        val rows = withArtifact()
        val shown = AgentBubbles.of(rows, times)
        assertEquals(rows, shown.rows)
        val card = shown.runs.getValue(rows.first { it is ConversationRow.Artifact }.key)
        assertEquals(listOf(true, false, true, true), listOf(card.card, card.work, card.starts, card.ends))
        assertNull(card.time)
        assertNull(card.ended)
        assertEquals("the words before it say when", written, shown.runs.getValue(rows.last { it is ConversationRow.Text }.key).time)
        show(rows = rows)
        val drawn = all(AgentBubbleTags.CARD).single()
        assertDp("starts with the bubbles", 12.dp, drawn.left)
        assertDp("the widest", (PHONE_WIDTH - 12).dp, drawn.right)
        for (bubble in all(AgentBubbleTags.WORDS) + all(AgentBubbleTags.WORK)) assertTrue("in no bubble: $bubble $drawn", bubble.bottom <= drawn.top || bubble.top >= drawn.bottom)
        val view = all(ConversationRowTags.ARTIFACT).single()
        assertDp("no margin at its start", drawn.left, view.left)
        assertDp("its end", drawn.right, view.right)
        assertDp("over it", drawn.top, view.top)
        assertDp("or under it", drawn.bottom, view.bottom)
        shot("bubbles-artifact-light")
    }

    @Test fun `an artifact's card, dark`() {
        show(rows = withArtifact(), dark = true)
        shot("bubbles-artifact-dark")
    }

    private fun withMedia(): List<ConversationRow> {
        val items = listOf(
            com.slopus.happy.conversation.MediaItem("image", "walk.png", "image/png", 1080.0, 1350.0),
            com.slopus.happy.conversation.MediaItem("file", "report.pdf", "application/pdf", null, null),
        )
        return (built(Message("m1", "user", written, listOf(Block.Text("Show me")))) +
            built(Message("m2", "agent", written, listOf(Block.Text("Here they are."), Block.ToolCall("c1", "show_file", "completed", Presentation.Media(items)))))).asReversed()
    }

    @Test fun `pictures and files stand in no bubble, their call's line in its own`() {
        val rows = withMedia()
        val run = AgentBubbles.of(rows, times).runs.getValue(rows.first { it is ConversationRow.Media }.key)
        assertEquals(listOf(true, false), listOf(run.attachments, run.work))
        show(rows = rows)
        val drawn = all(AgentBubbleTags.ATTACHMENTS).single()
        assertDp("starts with the bubbles", 12.dp, drawn.left)
        assertDp("the widest", (PHONE_WIDTH - 12).dp, drawn.right)
        assertEquals("the call's line", 1, all(AgentBubbleTags.WORK).size)
        for (bubble in all(AgentBubbleTags.WORDS) + all(AgentBubbleTags.WORK)) assertTrue("in no bubble: $bubble $drawn", bubble.bottom <= drawn.top)
        assertEquals("the call's line once", 1, all(TurnRowTags.TOOL).size)
        shot("bubbles-media-light")
    }

    @Test fun `pictures and files, dark`() {
        show(rows = withMedia(), dark = true)
        shot("bubbles-media-dark")
    }

    @Test fun `any other card stays in the words' bubble`() {
        show(rows = withCard("gen_ui"))
        assertEquals(0, all(AgentBubbleTags.CARD).size)
        assertEquals(3, all(AgentBubbleTags.WORDS).size)
    }

    @Test fun `work sits in a quieter bubble apart from the words, the turn's end inside the answer`() {
        show()
        val words = all(AgentBubbleTags.WORDS)
        val work = all(AgentBubbleTags.WORK)
        assertTrue(words.isNotEmpty() && work.isNotEmpty())
        for (bubble in words + work) {
            assertDp("starts with a DM's", 12.dp, bubble.left)
            assertTrue("short of the far side: $bubble", bubble.right <= (PHONE_WIDTH - 12).dp + 0.5.dp)
        }
        for (bubble in words) assertTrue("the words leave 36 across from their side: $bubble", bubble.right <= (PHONE_WIDTH - 36).dp + 0.5.dp)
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
        for (bubble in all(AgentBubbleTags.WORDS) + all(AgentBubbleTags.WORK)) assertDp("the plain edge", 12.dp, bubble.left)
        shot("bubbles-chief-narrow")
    }

    private val tables = "The test races the eviction timer. Here is where each read lands:\n\n" +
        "| Module | Owner | What happens | Reads lost | Fix |\n|---|---|---|---|---|\n" +
        "| `Store` | Platform | Reads land just after the cutoff was taken | 14 of 1,000 | Hold eviction until reads finish |\n" +
        "| `Clock` | Platform | Two clocks drift apart by a tick | 3 of 1,000 | One clock for both |\n" +
        "| `Eviction` | Storage | Runs while a read is open | 9 of 1,000 | Wait for the last read |\n\n" +
        "With the fix, ten runs in a row pass:\n\n| Suite | Result |\n|---|---|\n| Cache | Passed |\n| Clock | Passed |"

    private fun tabled(last: String = "\n\nI'd ship it today."): List<ConversationRow> =
        (built(Message("m1", "user", written, listOf(Block.Text("Why is the cache test flaky?")))) + built(Message("m2", "agent", written, listOf(Block.Text(tables + last)))) +
            ConversationRow.TurnEnd("r1:status", "r1", "completed", 42_000, 0, tables)).asReversed()

    @Test fun `a table is a card between bubbles that scrolls across the whole screen`() {
        show(rows = tabled(), chief = true)
        val words = all(AgentBubbleTags.WORDS)
        val cards = all(MarkdownTags.TABLE)
        assertEquals(3, words.size)
        assertEquals(2, cards.size)
        for (box in words + cards) assertDp("one edge", 48.dp, box.left)
        assertDp("8 under the words", words[0].bottom + 8.dp, cards[0].top)
        assertDp("8 over the next", cards[0].bottom + 8.dp, words[1].top)
        assertTrue("wider than the screen", cards[0].right > PHONE_WIDTH.dp)
        assertTrue("the foot is in the last", rule.node(TurnRowTags.TURN_END_LABEL).bounds.let { it.top > words[2].top && it.bottom < words[2].bottom })
        assertDp("the face beside it", words[2].bottom, all(AgentBubbleTags.FACE).single().bottom)
        shot("tables-light")
        val card = rule.onAllNodesWithTag(MarkdownTags.TABLE, useUnmergedTree = true)[0]
        card.performTouchInput { swipeLeft(startX = 300.dp.toPx(), endX = 40.dp.toPx()) }
        rule.waitForIdle()
        assertTrue("it left its lane for the screen's edge", all(MarkdownTags.TABLE).minOf { it.left } < 0.dp)
        shot("tables-scrolled-light")
        repeat(6) { rule.onAllNodesWithTag(MarkdownTags.TABLE, useUnmergedTree = true)[0].performTouchInput { swipeLeft(startX = right - 20.dp.toPx(), endX = right - 320.dp.toPx()) } }
        rule.waitForIdle()
        assertDp("stops 12 short of the far side", (PHONE_WIDTH - 12).dp, all(MarkdownTags.TABLE).maxOf { it.right })
    }

    @Test fun `tables, dark, the last ending the answer`() {
        show(rows = tabled(last = ""), dark = true)
        val words = all(AgentBubbleTags.WORDS)
        assertEquals(3, words.size)
        assertDp("the foot alone under it", all(MarkdownTags.TABLE).last().bottom + 8.dp, words.last().top)
        assertTrue(words.last().bottom - words.last().top < 32.dp)
        shot("tables-dark")
    }

    @Test @Config(qualifiers = "w1000dp-h800dp-xhdpi")
    fun `on a tablet a table starts at the column and crosses the pane`() {
        show(rows = tabled())
        assertDp("one edge", all(AgentBubbleTags.WORDS).first().left, all(MarkdownTags.TABLE).first().left)
        shot("tables-tablet")
    }

    @Test fun `a table arriving mid-answer keeps what has come and ends whole`() {
        rule.mainClock.autoAdvance = false
        val said = mutableStateOf("The test races the timer.")
        var streaming by mutableStateOf(true)
        val run = AgentRun(work = false, starts = true, ends = true, time = written)
        rule.setHappyContent {
            ProvideWindowLayout {
                val reveal = rememberTextReveal("m", streaming) { true }
                val text = said.value
                val source = androidx.compose.runtime.remember(text) { ProseSource("m", ProseKind.AgentBubble, text, com.slopus.happy.chat.markdown.parseMarkdown(text)) }
                WordsBubble(source, run, com.slopus.happy.ui.chat.MessageCallbacks(), androidx.compose.ui.Modifier, reveal)
            }
        }
        rule.mainClock.advanceTimeBy(3_000)
        val before = all(AgentBubbleTags.WORDS).single()
        said.value = "The test races the timer.\n\n| Suite | Result |\n|---|---|\n| Cache | Passed |\n\nDone."
        rule.mainClock.advanceTimeBy(100)
        val during = all(AgentBubbleTags.WORDS).first()
        assertTrue("the first words stay: $before $during", during.bottom - during.top > 30.dp)
        rule.mainClock.advanceTimeBy(5_000)
        assertEquals("the words past the table come while it still streams", 2, all(AgentBubbleTags.WORDS).count { it.bottom - it.top > 30.dp })
        streaming = false
        rule.mainClock.advanceTimeBy(3_000)
        assertEquals(2, all(AgentBubbleTags.WORDS).size)
        rule.node(DeliveryTags.TIME).assertIsDisplayed()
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
