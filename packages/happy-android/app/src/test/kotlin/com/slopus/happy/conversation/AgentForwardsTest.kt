package com.slopus.happy.conversation

import com.slopus.happy.messaging.ForwardSource
import com.slopus.happy.messaging.ForwardedFrom
import com.slopus.happy.messaging.MessageAgent
import com.slopus.happy.messaging.MessageEmbed
import com.slopus.happy.messaging.PendingForward
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** What a forward of an agent's message carries, as contract 10.6 says the server does. */
class AgentForwardsTest {
    private val names = mapOf("u-ann" to "Ann Lee", "u-me" to "Sam")

    private fun message(content: String, role: String = "agent", metadata: String = "{}") =
        Message.parse(Json.parseToJsonElement("""{"id":"m1","role":"$role","createdAt":5,"content":[$content],"metadata":$metadata}"""))!!

    private fun forward(message: Message, display: TranscriptDisplay = TranscriptDisplay.Full, name: String? = null): PendingForward =
        AgentForwards.of(message, "a1", display, "u-me", { names[it] ?: "Someone" }) { MessageAgent(it, "u-ann", name) }

    private fun carries(message: Message, display: TranscriptDisplay = TranscriptDisplay.Full) = AgentForwards.carries(message, "a1", display)

    private fun text(words: String) = """{"type":"text","text":"$words"}"""
    private fun call(id: String, name: String, presentation: String? = null, status: String = "completed", more: String = "") =
        """{"type":"tool_call","id":"$id","name":"$name","status":"$status"${presentation?.let { ""","presentation":$it""" }.orEmpty()}$more}"""
    private fun media(name: String, read: Boolean = false) = """{"type":"media","items":[{"kind":"image","name":"$name","mimeType":"image/png","width":40,"height":30}]${if (read) ""","read":true""" else ""}}"""
    private fun artifact(id: String) = """{"type":"artifact","artifactId":"$id","artifactType":"html","title":"$id","version":2,"shows":"latest"}"""

    @Test fun itsWordsAndWhatItShowedInOrder() {
        val sent = forward(message(listOf(
            """{"type":"reasoning","text":"Hidden"}""", text("First"),
            call("c1", "bash", """{"type":"command","command":"ls","output":"secret"}"""),
            call("c2", "show", media("a.png")), call("c3", "view", media("looked.png", read = true)), call("c4", "show", media("failed.png"), status = "failed"),
            call("c5", "make", artifact("one")), call("c6", "make", artifact("two")), call("c7", "make", artifact("one")),
            call("c8", "save_space_draft", more = ""","result":{"space":{"id":"s1","title":"Launch"}}"""),
            call("c9", "read_space", more = ""","result":{"space":{"id":"s2","title":"Read"}}"""),
            text("Second"),
        ).joinToString(",")))
        assertEquals("First\n\nSecond", sent.message.text)
        assertEquals(listOf("a.png"), sent.message.attachments.map { it.name })
        assertEquals("once each, where it was last", listOf("two", "one", "s1"), sent.message.embeds.map { (it as? MessageEmbed.Artifact)?.artifactId ?: (it as MessageEmbed.Space).spaceId })
        assertEquals("a task is never named", ForwardedFrom("u-ann", MessageAgent(null, "u-ann"), 5), sent.from)
        assertEquals(ForwardSource.Agent("a1", "m1"), sent.source)
        val ref = AgentForwards.ref(sent.source as ForwardSource.Agent, sent.message.attachments.single().digest)
        assertEquals("/v0/agents/a1/tool-calls/c2/media/0", ConversationApi.mediaPath("elsewhere", ref))
        assertFalse("nothing of its work", "secret" in sent.toJson().toString() || "Hidden" in sent.toJson().toString())
        assertEquals(sent, PendingForward.parse(Json.parseToJsonElement(sent.toJson().toString())))
        assertEquals("Scout", forward(message(text("Hi")), name = "Scout").from.agent!!.name)
    }

    @Test fun anotherAgentsMessageComesWithoutItsAddress() {
        val sent = forward(message(text("Message from agent b2:\\nDone."), role = "user", metadata = """{"senderAgentId":"b2"}"""))
        assertEquals("Done.", sent.message.text)
        assertEquals("u-ann", sent.from.agent!!.ownerUserId)
    }

    @Test fun onlyWhatSomeoneSaidOrShowedCanBeForwarded() {
        assertTrue(carries(message(text("Hi"))))
        assertTrue("a person's", carries(message(text("Hi"), role = "user", metadata = """{"userId":"u-ann"}""")))
        assertTrue("another agent's", carries(message(text("Hi"), role = "user", metadata = """{"senderAgentId":"b2"}""")))
        assertTrue("a card alone", carries(message(call("c1", "make", artifact("one")))))
        assertFalse("reasoning and calls", carries(message("""{"type":"reasoning","text":"Hm"},""" + call("c1", "bash", """{"type":"command","command":"ls","output":null}"""))))
        assertFalse("a picture only looked at", carries(message(call("c1", "view", media("a.png", read = true)))))
        assertFalse("a call still running", carries(message(call("c1", "show", media("a.png"), status = "running"))))
        assertFalse("a service record", carries(message(text("Compacted"), role = "service")))
        assertFalse("nothing", carries(message(text("  "))))
    }

    @Test fun anAutomatonsWordsAreItsReplies() {
        val reply = { id: String, words: String -> call(id, "automaton_reply", more = ""","arguments":{"text":"$words"}""") }
        val sent = forward(message(listOf(text("Notes to self"), reply("c1", "Build is green."), call("c2", "show", media("a.png")), reply("c3", "Anything else?")).joinToString(",")), TranscriptDisplay.AutomatonReplies, "Digest")
        assertEquals("Build is green.\n\nAnything else?", sent.message.text)
        assertEquals("only what its chat shows", 0, sent.message.attachments.size)
        assertEquals("the message's own ID", "m1", sent.source.messageId)
        assertFalse(carries(message(text("Notes to self")), TranscriptDisplay.AutomatonReplies))
    }

    private fun holding(own: String, words: String = "We ship on Monday.\\n\\nDetails attached.", from: String = """{"authorUserId":"u-ann","agent":null,"createdAt":1}""") = message(
        """${text("[Forwarded message]")},{"type":"file","attachment":"d1","name":"one.pdf"},{"type":"file","attachment":"d2","name":"two.pdf"}$own""",
        role = "user", metadata = """{"userId":"u-me","forwarded":{"from":$from,"text":"$words","blocks":3,"embeds":[{"type":"space","spaceId":"s1","title":"Launch"}]}}""",
    )

    @Test fun aForwardAlonePassesOnTheFirstOriginal() {
        val sent = forward(holding(""))
        assertEquals("We ship on Monday.\n\nDetails attached.", sent.message.text)
        assertEquals(ForwardedFrom("u-ann", null, 1), sent.from)
        assertEquals(listOf("one.pdf", "two.pdf"), sent.message.attachments.map { it.name })
        assertEquals(1, sent.message.embeds.size)
    }

    @Test fun underItsSendersWordsItIsTheirsWithTheOriginalQuoted() {
        val sent = forward(holding(""",${text("What do you think?")},{"type":"file","attachment":"d3","name":"mine.pdf"}"""))
        assertEquals("What do you think?\n\nForwarded from Ann Lee, with 2 files:\n> We ship on Monday.\n> \n> Details attached.", sent.message.text)
        assertEquals("the original's files last", listOf("mine.pdf", "one.pdf", "two.pdf"), sent.message.attachments.map { it.name })
        assertEquals(ForwardedFrom("u-me", null, 5), sent.from)
        assertNull(sent.from.messageId)
        val bots = """{"authorUserId":"u-ann","agent":{"agentId":null,"ownerUserId":"u-ann","name":"Scout"},"createdAt":1}"""
        assertEquals("no words of the original's: no colon", "Look\n\nForwarded from Scout, with 2 files", forward(holding(",${text("Look")}", "", bots)).message.text)
        val happys = """{"authorUserId":"u-ann","agent":{"agentId":"","ownerUserId":"u-ann"},"createdAt":1}"""
        assertEquals("no comment, only a file", "Forwarded from Happy (for Ann Lee), with 2 files:\n> Yes", forward(holding(""",{"type":"file","attachment":"d3","name":"mine.pdf"}""", "Yes", happys)).message.text)
    }

    private fun answered(message: Message, display: TranscriptDisplay = TranscriptDisplay.Full, name: String? = null) =
        AgentForwards.answered(message, "a1", display, "u-me") { MessageAgent(it, "u-ann", name) }

    @Test fun aReplyQuotesWhatItsSenderSaidElseWhatTheyPassedOn() {
        assertEquals("What do you think?", answered(holding(",${text("What do you think?")}")).text)
        val passed = answered(holding(""))
        assertEquals("We ship on Monday.\n\nDetails attached.", passed.text)
        assertEquals("whoever sent it here is answered", ForwardedFrom("u-me", null, 5), passed.from)
        assertEquals(listOf("one.pdf", "two.pdf"), passed.attachments.map { it.name })
        val file = answered(holding(""",{"type":"file","attachment":"d3","name":"mine.pdf"}"""))
        assertEquals("", file.text)
        assertEquals(listOf("mine.pdf"), file.attachments.map { it.name })
    }

    @Test fun aReplysQuoteIsItsFirstLineOrWhatItShowed() {
        fun quote(message: Message, display: TranscriptDisplay = TranscriptDisplay.Full, name: String? = null) =
            answered(message, display, name).let { assertEquals("kept as it is", it, RepliedMessage.parse(Json.parseToJsonElement(it.toJson().toString()))); it.quote("a1", null).named(it.from) { id -> names[id] ?: "Someone" } }
        assertEquals("Happy" to "First", quote(message(text("\\nFirst\\nSecond"))).let { it.author to it.text })
        assertEquals("Scout", quote(message(text("Hi")), name = "Scout").author)
        assertEquals("Ann Lee", quote(message(text("Hi"), role = "user", metadata = """{"userId":"u-ann"}""")).author)
        val picture = quote(message(call("c2", "show", media("a.png"))))
        assertEquals(ConversationRow.QuoteKind.Photo, picture.kind)
        assertEquals("/v0/agents/a1/tool-calls/c2/media/0", ConversationApi.mediaPath("a1", picture.media!!))
        assertEquals("one", quote(message(call("c5", "make", artifact("one")))).text)
        val reply = call("c1", "automaton_reply", more = ""","arguments":{"text":"Build is green."}""")
        assertEquals("Digest" to "Build is green.", quote(message(text("Notes to self") + "," + reply), TranscriptDisplay.AutomatonReplies, "Digest").let { it.author to it.text })
    }
}
