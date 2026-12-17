package com.slopus.happy.conversation

import com.slopus.happy.chat.markdown.MarkdownBlock
import com.slopus.happy.chat.markdown.SpanStyle
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.references.HappyReferences
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * Mentions in agent conversations (happy-cluster's §3.1): the composer's `[Ann Lee](happy://users/ann)`
 * is the mention, a send names them in `mentions` where health says `conversationMentions`, and a
 * mention of the reader is tinted as theirs.
 */
class ConversationMentionsTest {
    private val mode = Mode("codex", "openai/gpt-5.6-sol", "medium", null, "auto")

    private fun sentBody(mentions: Boolean, text: String): JsonObject = runBlocking {
        var body: JsonObject? = null
        val api = ConversationApi(null, { _, _, sent, _ ->
            body = sent?.jsonObject
            TransportResponse(202, body = "{}".toByteArray())
        }, mentions = { mentions })
        api.send("a1", "s1", text, emptyList(), mode)
        body!!
    }

    @Test fun aSendNamesWhomItMentionsOnceEachWhereTheServerTakesThem() {
        val text = "[Ann Lee](happy://users/ann) and [Bo](happy://users/bo), again [Ann Lee](happy://users/ann); ![x](happy://users/cy)"
        assertEquals("""["ann","bo"]""", sentBody(true, text)["mentions"].toString())
        assertNull(sentBody(false, text)["mentions"])
        assertNull(sentBody(true, "No one")["mentions"])
    }

    @Test fun atMostTwentyAreNamed() {
        assertEquals((1..20).map { "u$it" }, HappyReferences.mentioned((1..25).joinToString(" ") { "[P$it](happy://users/u$it)" }))
    }

    @Test fun aMentionOfTheReaderIsTheirs() {
        val builder = ConversationRowBuilder().apply { self = { "me" } }
        val message = Message(id = "m1", role = "agent", createdAt = 1, content = listOf(Block.Text("Ask [Me](happy://users/me) or [Ann](happy://users/ann)")))
        val text = builder.rows(message, "a1", null, false).filterIsInstance<ConversationRow.Text>().single()
        val spans = (text.blocks.single() as MarkdownBlock.Text).content.filter { it.url != null }
        assertEquals(listOf(true, false), spans.map { SpanStyle.OwnMention in it.styles })
    }
}
