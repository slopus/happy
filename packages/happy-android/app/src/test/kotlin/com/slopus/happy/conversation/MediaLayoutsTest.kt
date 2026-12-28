package com.slopus.happy.conversation

import com.slopus.happy.chat.markdown.SpanStyle
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** Pictures an agent places in its words with `<img>` (happy-agent `API.md`, "Media layouts in text"). */
class MediaLayoutsTest {
    private val HIDDEN = """<div style="display: none">hidden<img src="a.png"></div><img src="b.png">"""

    private fun fixture(name: String) = Json.parseToJsonElement(File("../../happy-ios/Tests/HappyCoreTests/Fixtures/$name").readText()).jsonObject

    private fun item(name: String) = MediaItem("image", name, "image/jpeg", 1200.0, 1058.0, source = MediaItem.Source("shots/$name", "/work/shots/$name"))
    private fun ref(name: String) = MediaRef("call-$name", 0, item(name))
    private fun call(name: String, id: String = "call-$name") = Block.ToolCall(id, "Read", "completed", Presentation.Media(listOf(item(name))))
    private fun agent(id: String, vararg blocks: Block) = Message(id, "agent", 1, blocks.toList())

    private fun ConversationRowBuilder.all(vararg messages: Message, streaming: Boolean = false): List<ConversationRow> {
        fromStart()
        return messages.flatMap { rows(it, "a1", null, streaming && it === messages.last()) }
    }
    private fun List<ConversationRow>.said() = map { row ->
        when (row) {
            is ConversationRow.Text -> row.current
            is ConversationRow.Media -> (if (row.tool != null) "tool:" else "words:") + row.items.joinToString(",") { it.item.name }
            else -> row.toString()
        }
    }

    // The reference's own cases (generated from @slopus/happy-agent-client), shared with iOS.

    @Test fun `splits as the reference does`() {
        val cases = fixture("media-layout-blocks.json")["cases"]!!.jsonArray
        assertTrue(cases.size > 20)
        for (case in cases) {
            val text = case.jsonObject["text"]!!.jsonPrimitive.content
            val expected = case.jsonObject["segments"]!!.jsonArray.map { it.jsonObject }.map { segment ->
                if (segment["type"]!!.jsonPrimitive.content == "markdown") MediaLayouts.Segment.Markdown(segment["text"]!!.jsonPrimitive.content)
                else MediaLayouts.Segment.Layout(segment["html"]!!.jsonPrimitive.content, segment["complete"]!!.jsonPrimitive.boolean)
            }
            assertEquals(text, expected, MediaLayouts.split(text))
        }
    }

    @Test fun `places the pictures the reference does, in its order`() {
        val fixture = fixture("media-layout-html.json")
        val sources = fixture["sources"]!!.jsonObject.mapValues { it.value.jsonPrimitive.int }
        val wrong = ArrayList<String>()
        for (case in fixture["cases"]!!.jsonArray.map { it.jsonObject }) {
            if (case["truncated"]!!.jsonPrimitive.boolean) continue
            val html = case["html"]!!.jsonPrimitive.content
            // The reference places a hidden picture and never draws it; here it has no place at all (below).
            if (html == HIDDEN) continue
            val expected = case["placed"]!!.jsonArray.map { it.jsonPrimitive.int }
            val placed = MediaLayouts.parse(html) { source -> sources[source]?.let { MediaRef("c", it, item("$it")) } }.orEmpty()
                .filterIsInstance<MediaLayouts.Piece.Pictures>().flatMap { it.items }.map { it.index }
            if (placed != expected) wrong += "$html\n  expected $expected, placed $placed"
        }
        assertEquals("${wrong.size} differ:\n" + wrong.take(25).joinToString("\n"), 0, wrong.size)
    }

    @Test fun `what a block hides isn't shown`() {
        val pieces = MediaLayouts.parse(HIDDEN) { ref(it) }
        assertEquals(listOf(MediaLayouts.Piece.Pictures(listOf(ref("b.png")))), pieces)
    }

    // In a conversation.

    @Test fun `a picture shown earlier stands among the words that name it`() {
        val text = "I read the handwriting myself:\n\n<img src=\"/work/shots/key2.jpg\">\n\n## What the records say\n- one"
        val rows = ConversationRowBuilder().all(agent("m1", call("key2.jpg")), agent("m2", Block.Text(text)))
        assertEquals(listOf("tool:key2.jpg", "I read the handwriting myself:", "words:key2.jpg", "## What the records say\n- one"), rows.said())
        assertEquals("every row has a key of its own", rows.size, rows.map { it.key }.toSet().size)
        assertEquals("m2:0", rows[1].key)
        assertEquals("the viewer pages through it once", 1, ConversationViewing.entries(rows.asReversed(), "Picture", "Video").size)
    }

    @Test fun `a picture is named as the agent wrote it, or by its whole path, and the latest one wins`() {
        val builder = ConversationRowBuilder()
        val first = agent("m1", call("a.jpg", "old"))
        val second = agent("m2", call("a.jpg", "new"), Block.Text("<img src=\"shots/a.jpg\">"))
        val rows = builder.all(first, second)
        assertEquals("new", (rows.last() as ConversationRow.Media).items.single().toolCallId)
        // Only what came before it: the text above a call never shows what it had yet to show.
        val early = builder.all(agent("m3", Block.Text("<img src=\"shots/b.jpg\">"), call("b.jpg")))
        assertEquals(listOf("<img src=\"shots/b.jpg\">", "tool:b.jpg"), early.said())
    }

    @Test fun `a grid's pictures stand together and its captions stay`() {
        val html = "<div style=\"display:grid\"><img src=\"shots/a.jpg\"><img src=\"shots/b.jpg\"><img src=\"shots/a.jpg\"></div>\n" +
            "<figure><img src='shots/c.jpg'><figcaption>Before &amp; <strong>after</strong>\n &lt;x&gt; &#8212;</figcaption></figure>\nDone."
        val rows = ConversationRowBuilder().all(agent("m1", call("a.jpg"), call("b.jpg"), call("c.jpg"), Block.Text(html))).drop(3)
        assertEquals(listOf("words:a.jpg,b.jpg", "words:c.jpg", "Before & after <x> —", "Done."), rows.said())
        val caption = ((rows[2] as ConversationRow.Text).blocks.single() as com.slopus.happy.chat.markdown.MarkdownBlock.Text).content
        assertEquals(setOf(SpanStyle.Bold), caption.single { it.text == "after" }.styles)
    }

    @Test fun `a tag naming nothing shown, in code or never closed stays as written`() {
        for (text in listOf(
            "See\n\n<img src=\"/etc/passwd\">\n\nthere",
            "<img src=\"https://example.com/a.jpg\">",
            "```html\n<img src=\"shots/a.jpg\">\n```",
            "<div><img src=\"shots/a.jpg\">",
            "Write `<img src=\"shots/a.jpg\">` to show it",
            "a < b and <b>c</b>",
        )) {
            val rows = ConversationRowBuilder().all(agent("m1", call("a.jpg")), agent("m2", Block.Text(text)))
            assertEquals(listOf("tool:a.jpg", text), rows.said())
        }
        assertNull(MediaLayouts.parse("<img src=\"shots/a.jpg\">" + " ".repeat(MediaLayouts.MAX_HTML)) { ref("a.jpg") })
    }

    @Test fun `while it is written, half a tag never shows`() {
        val text = "Look:\n\n<img src=\"shots/a.jpg\">\n\nThat was <b> it"
        val shown = agent("m1", call("a.jpg"))
        val builder = ConversationRowBuilder()
        var pictured = false
        for (end in 1..text.length) {
            val message = agent("m2", Block.Text(text.substring(0, end)))
            // As the conversation does: a delta grows its row, or the rows are built again.
            builder.all(shown, agent("m2", Block.Text(text.substring(0, end - 1))), streaming = true)
            builder.grow(message, 0)
            val rows = builder.all(shown, message, streaming = true)
            assertFalse("at $end: ${rows.said()}", rows.said().any { "<i" in it || it.endsWith("\n<") })
            assertEquals(rows.size, rows.map { it.key }.toSet().size)
            val now = rows.any { it is ConversationRow.Media && it.inWords }
            assertTrue("once there it stays", now || !pictured)
            pictured = now
        }
        assertEquals(listOf("tool:a.jpg", "Look:", "words:a.jpg", "That was <b> it"), builder.all(shown, agent("m2", Block.Text(text)), streaming = true).said())
    }

    @Test fun `words built before the history that shows their picture are built again when it is read`() {
        val builder = ConversationRowBuilder()
        val words = agent("m2", Block.Text("<img src=\"shots/a.jpg\">"))
        val before = builder.all(words)
        assertEquals(listOf("<img src=\"shots/a.jpg\">"), before.said())
        assertEquals("words:a.jpg", builder.all(agent("m1", call("a.jpg")), words).said().last())
        val again = builder.all(agent("m1", call("a.jpg")), words)
        assertSame("and then kept", again.last(), builder.all(agent("m1", call("a.jpg")), words).last())
    }

    @Test fun `a folded turn keeps the whole answer, its picture among it`() {
        val rows = ConversationRowBuilder().all(
            agent("m1", Block.Text("Reading.\n\n<img src=\"shots/a.jpg\">")),
            agent("m2", call("a.jpg"), Block.ToolCall("t", "Bash", "completed", null)),
            agent("m3", Block.Text("Middle <x>\n\n<img src=\"shots/a.jpg\">\n\nmore")),
            agent("m4", Block.Text("First.\n\n<img src=\"shots/a.jpg\">\n\nLast.")),
        ) + ConversationRow.TurnEnd(key = "r:status", turn = "r", reason = "completed", durationMs = 1, tools = 2, copyText = null, endedAt = 1)
        val closed = TurnFold.fold("r", rows, open = false)
        assertEquals(
            listOf("m2:0", "r:trace", "m4:0", "m4:0/1", "m4:0/2", "r:status"),
            closed.map { it.key },
        )
    }

    @Test fun `a block is read as a browser reads it`() {
        fun shown(html: String) = MediaLayouts.parse(html) { if (it == "a.png" || it == "café.png") ref(it) else null }?.map { piece ->
            when (piece) {
                is MediaLayouts.Piece.Pictures -> piece.items.joinToString(",") { it.item.name }
                is MediaLayouts.Piece.Caption -> piece.text
                is MediaLayouts.Piece.Words -> error("no Markdown in a block")
            }
        }
        val image = "<img src=a.png>"
        assertEquals(listOf("café.png"), shown("<img src='caf&eacute;.png'>"))
        assertEquals(listOf("a.png", "© 2026 – Café & A B"), shown("<figure>$image<figcaption>&copy; 2026 &ndash; Caf&eacute; &amp A&#32;&#32;B</figcaption></figure>"))
        assertEquals(listOf("a.png", "keep"), shown("<div>$image<span style='display:none'><!-- </span> -->HIDDEN</span>keep</div>"))
        assertEquals(listOf("a.png", "keep"), shown("<div>$image<script>const s = '<script>';</script>keep</div>"))
        assertEquals(listOf("a.png", "keep"), shown("<div>$image<span style='display:none;display:block'>keep</span></div>"))
        assertEquals(listOf("a.png", "A12B"), shown("<div>${image}A<custom>12</custom>B</div>"))
        assertEquals(listOf("a.png", "First line\nSecond line"), shown("<figure>$image<figcaption>\n  First line <br>\n  <em> Second</em> line\n</figcaption></figure>"))
        assertEquals(listOf("a.png", "✓ ✗ →"), shown("$image &check; &cross; &rightarrow;"))
        assertEquals(listOf("a.png"), shown("<img src=a&period;png>"))
        assertEquals(listOf("a.png", "keeprest"), shown("<div>$image<select><input>keep</select>rest</div>"))
        assertEquals(listOf("a.png", "keeprest"), shown("<div>$image<form>hidden<form>also hidden</form>keep</form>rest</div>"))
        // HTML breaks out of a drawing, and one closed at once holds nothing.
        assertEquals(listOf("a.png"), shown("<div><svg><path d='x'/>$image</svg></div>"))
        assertEquals(listOf("a.png", "keep"), shown("<div><svg/>${image}keep</div>"))
        assertEquals(listOf("a.png", "keep"), shown("<div><svg><title>gone</title><text>gone</text></svg>${image}keep</div>"))
    }

    @Test fun `a block past the reference's limits stays as written`() {
        val image = "<img src=\"shots/a.jpg\">"
        for ((within, past) in listOf(
            "<div>$image${"x".repeat(8000)}</div>" to "<div>$image${"x".repeat(8001)}</div>",
            "<div>${"<br>".repeat(498)}$image</div>" to "<div>${"<br>".repeat(499)}$image</div>",
            "<div>".repeat(31) + image + "</div>".repeat(31) to "<div>".repeat(32) + image + "</div>".repeat(32),
        )) {
            assertTrue(ConversationRowBuilder().all(agent("m1", call("a.jpg")), agent("m2", Block.Text(within))).drop(1).any { it is ConversationRow.Media })
            assertEquals(listOf("tool:a.jpg", past), ConversationRowBuilder().all(agent("m1", call("a.jpg")), agent("m2", Block.Text(past))).said())
        }
    }

    @Test fun `an indented tag and one in a fence with CRLF are code`() {
        for (text in listOf("    <img src=\"shots/a.jpg\">", "```html\r\n<img src=\"shots/a.jpg\">\r\n```")) {
            assertEquals(listOf("tool:a.jpg", text.trim()), ConversationRowBuilder().all(agent("m1", call("a.jpg")), agent("m2", Block.Text(text))).said())
        }
    }

    @Test fun `words after a picture grow in their own row`() {
        val shown = agent("m1", call("a.jpg"))
        val builder = ConversationRowBuilder()
        val start = "Look:\n\n<img src=\"shots/a.jpg\">\n\nThat"
        val rows = builder.all(shown, agent("m2", Block.Text(start)), streaming = true)
        assertTrue(builder.grow(agent("m2", Block.Text("$start was")), 0))
        assertTrue(builder.grow(agent("m2", Block.Text("$start was it")), 0))
        assertEquals(listOf("tool:a.jpg", "Look:", "words:a.jpg", "That was it"), rows.said())
        assertFalse("another picture makes rows", builder.grow(agent("m2", Block.Text("$start was it\n<img src=\"/work/shots/a.jpg\">\nx")), 0))
    }

    @Test fun `a block an earlier part of the message gains is shown`() {
        val shown = agent("m1", call("a.jpg"))
        val builder = ConversationRowBuilder()
        val image = "<img src=\"shots/a.jpg\">"
        builder.all(shown, agent("m2", Block.Text(image), Block.Text("later")), streaming = true)
        assertFalse(builder.grow(agent("m2", Block.Text("$image\n<figure>important"), Block.Text("later")), 0))
    }

    @Test fun `an earlier message grows with what was shown before it, not after`() {
        val builder = ConversationRowBuilder()
        val text = "<img src=\"shots/a.jpg\">\n\nWords"
        builder.fromStart()
        val rows = builder.rows(agent("m1", Block.Text(text)), "a1", null, true)
        builder.rows(agent("m2", call("a.jpg")), "a1", null, true)
        assertTrue(builder.grow(agent("m1", Block.Text("$text more")), 0))
        assertEquals(listOf("$text more"), rows.said())
    }

    @Test fun `a comparison after a picture shows while it is written`() {
        val rows = ConversationRowBuilder().all(agent("m1", call("a.jpg")), agent("m2", Block.Text("<img src=\"shots/a.jpg\"> 2 < 3")), streaming = true)
        assertEquals(listOf("tool:a.jpg", "words:a.jpg", "2 < 3"), rows.said())
    }

    @Test fun `a block's length counts its line ends as written`() {
        val block = "<div><img src=\"shots/a.jpg\">" + "\r\n".repeat(16_400) + "</div>"
        assertEquals(listOf("tool:a.jpg", block), ConversationRowBuilder().all(agent("m1", call("a.jpg")), agent("m2", Block.Text(block))).said())
    }

    @Test fun `a picture shown again keeps its place among the shared media`() {
        val messages = listOf(agent("m1", call("a.jpg")), agent("m2", call("b.jpg")), agent("m3", Block.Text("<img src=\"shots/a.jpg\">")))
        val rows = ConversationRowBuilder().all(*messages.toTypedArray())
        assertEquals(Shared.of(messages, "a1", null).media.map { it.key }, Shared.of(rows.asReversed()).media.map { it.key })
    }

    @Test fun `many short lines take no longer each`() {
        val text = "a\n".repeat(500_000) + "<x"
        val start = System.nanoTime()
        assertEquals(1, MediaLayouts.split(text).size)
        assertTrue("${(System.nanoTime() - start) / 1_000_000} ms", System.nanoTime() - start < 5_000_000_000)
    }

    @Test fun `a message its pictures part has one time, and is one message in a call`() {
        val words = agent("m2", Block.Text("Before.\n\n<img src=\"shots/a.jpg\">\n\nAfter."))
        val rows = ConversationRowBuilder().all(agent("m1", call("a.jpg")), words)
        val bubbles = com.slopus.happy.ui.conversation.AgentBubbles.of(rows.asReversed(), mapOf("m2" to 2L))
        assertEquals(listOf("m2:0/2"), bubbles.runs.filter { it.value.time != null }.keys.toList())
        val target = com.slopus.happy.call.CallTarget("a1", "T", com.slopus.happy.call.CallTarget.Kind.Task, com.slopus.happy.call.CallTarget.Status.Idle)
        val heard = com.slopus.happy.call.CallTargetState.from(ConversationState(created = true, loaded = true, rows = rows.asReversed()), target).messages.single()
        assertEquals("m2:0" to "Before.\n\nAfter.", heard.id to heard.text)
    }

    @Test fun `a quote of an answer that opens on a picture says its words`() {
        assertEquals("The chart is wrong.", MediaLayouts.words("<img src=\"shots/a.jpg\">\n\nThe chart is wrong."))
        assertEquals("<img src=\"shots/a.jpg\">", MediaLayouts.words("<img src=\"shots/a.jpg\">"))
        val grid = "<div>" + "<img src=\"shots/a.jpg\">\n".repeat(200) + "</div>\n\nAll pass."
        val replied = AgentForwards.answered(agent("m", Block.Text(grid)), "a1", TranscriptDisplay.Full, null) { com.slopus.happy.messaging.MessageAgent(it, "u") }
        assertEquals("All pass.", replied.quote("a1", null).text)
        // A person's tag is their words.
        val asked = Message("u", "user", 1, listOf(Block.Text("<img src=broken.png>\nWhy does this fail?")))
        val question = AgentForwards.answered(asked, "a1", TranscriptDisplay.Full, "me") { com.slopus.happy.messaging.MessageAgent(it, "u") }
        assertEquals("<img src=broken.png>\nWhy does this fail?", question.text)
        assertEquals("<img src=broken.png>", question.quote("a1", null).text)
    }

    @Test fun `the file a picture came from is read, kept and read again`() {
        val wire = """{"type":"media","items":[{"kind":"image","name":"a","mimeType":"image/png","size":1,"width":2,"height":2,"thumbhash":"x","source":{"path":"a.png","absolutePath":"/w/a.png"}}]}"""
        val media = Presentation.parse(Json.parseToJsonElement(wire)) as Presentation.Media
        assertEquals(MediaItem.Source("a.png", "/w/a.png"), media.items.single().source)
        val message = agent("m", Block.ToolCall("c", "Read", "completed", media))
        val kept = KeptConversation(listOf(Run("r", "completed", 1, listOf(message))), emptyList(), false, null, null)
        val back = KeptConversation.parse(Json.parseToJsonElement(kept.json().toString()) as JsonObject)!!
        assertTrue(back.checked)
        assertEquals(media, (back.runs.single().messages.single().content.single() as Block.ToolCall).presentation)
    }
}
