package com.slopus.happy.conversation

import com.slopus.happy.connection.TransportResponse
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class AutomatonTranscriptTest {
    private val jobs = ArrayList<Job>()

    @After fun cancel() = jobs.forEach { it.cancel() }

    private fun call(id: String, name: String, arguments: String, status: String = "completed", presentation: String? = null) =
        """{"type":"tool_call","id":"$id","name":"$name","status":"$status","arguments":$arguments${presentation?.let { ""","presentation":$it""" }.orEmpty()}}"""

    private val render = """{"genuiRender":1,"fallback":"Pick","root":"t","elements":{"t":{"type":"text","props":{"spans":[{"text":"Pick one"}]}}}}"""

    private fun user(id: String, words: String, metadata: String = "") =
        """{"id":"$id","role":"user","createdAt":1,"status":"accepted","delivery":"queue","mode":null,"metadata":{$metadata},"content":[{"type":"text","text":"$words"}]}"""

    private fun agent(id: String, vararg blocks: String, metadata: String = "") =
        """{"id":"$id","role":"agent","createdAt":2,"metadata":{$metadata},"content":[${blocks.joinToString(",")}]}"""

    /** Everything an automaton's root agent writes in a turn, most of which its chat hides. */
    private val turn = agent(
        "m1",
        """{"type":"reasoning","text":"Thinking it over"}""",
        """{"type":"text","text":"Words outside a reply"}""",
        call("b1", "Bash", """{"command":"ls"}"""),
        call("l1", "automaton_log", """{"text":"Started"}"""),
        call("r1", "automaton_reply", """{"text":"  Hello **there**  "}"""),
        call("g1", "gen_ui", "{}", presentation = """{"type":"gen_ui","document":$render}"""),
        call("r2", "automaton_reply", """{"text":""}"""),
        call("r3", "automaton_reply", """{"text":"Refused"}""", status = "failed"),
    )

    private fun message(json: String) = Message.parse(kotlinx.serialization.json.Json.parseToJsonElement(json))!!

    private fun rows(json: String, agentId: String = "root") =
        ConversationRowBuilder.build(message(json), agentId, null, false, display = TranscriptDisplay.AutomatonReplies)

    @Test fun `its chat keeps people's words, the replies and the cards, nothing else`() {
        val agentRows = rows(turn)
        assertEquals(2, agentRows.size)
        assertEquals("Hello **there**", (agentRows[0] as ConversationRow.Text).text)
        assertTrue(agentRows[1] is ConversationRow.GenUi)
        assertTrue(rows(user("u1", "Ship it")).single() is ConversationRow.User)
        // Another agent's words, its own notes to itself and the server's notices aren't people's.
        assertTrue(rows(agent("c1", """{"type":"text","text":"From a subtask"}""", metadata = """"senderAgentId":"sub"""")).isEmpty())
        assertTrue(rows(user("s1", "Note to self", metadata = """"senderAgentId":"root"""")).isEmpty())
        assertTrue(rows("""{"id":"x","role":"service","createdAt":3,"metadata":{},"content":[{"type":"text","text":"Compacted"}]}""").isEmpty())
        // The same messages in any other chat show as they always have.
        assertTrue(ConversationRowBuilder.build(message(turn), "root", null, false).size > 2)
    }

    @Test fun `replies are signed where they begin, and again after a person's words`() {
        val reply = ConversationRow.Text("m1:0", "Hi", emptyList())
        val card = ConversationRow.Text("m1:1", "More", emptyList())
        val person = ConversationRow.User("u1:user", "u1", "Ok", emptyList(), emptyList(), Delivery.Sent)
        val signed = AutomatonTranscript.signed(listOf(reply, card, person, reply.copy(key = "m2:0")))
        assertEquals(listOf("m1:0:signed", "m1:0", "m1:1", "u1:user", "m2:0:signed", "m2:0"), signed.map { it.key })
        assertTrue(signed[0] is ConversationRow.Signature)
    }

    @Test fun `its log is its automaton_log calls, oldest first`() {
        val second = agent("m2", call("l2", "automaton_log", """{"text":"Then this"}"""), call("l3", "automaton_log", """{"text":"  "}"""))
        val log = AutomatonTranscript.log(listOf(message(turn), message(second)))
        assertEquals(listOf("Started", "Then this"), log.map { it.text })
        assertEquals(listOf("l1", "l2"), log.map { it.id })
    }

    private fun TestScope.conversation(display: TranscriptDisplay) = Conversation(
        api = ConversationApi({ _, path, _, _ ->
            val route = path.substringBefore('?')
            val body = when {
                route.endsWith("/bootstrap") ->
                    """{"agent":{"id":"root","workspaceId":"w1","status":"thinking","title":"Captain"},"mode":null,"draft":{"value":null,"updatedAt":null},"pending":[]}"""
                route.endsWith("/messages") ->
                    """{"runs":[{"id":"r1","status":"running","startedAt":1,"messages":[${user("u1", "Ship it")},$turn]}],"hasMore":false}"""
                else -> "{}"
            }
            TransportResponse(200, body = body.toByteArray())
        }),
        signals = MutableSharedFlow(),
        scope = CoroutineScope(StandardTestDispatcher(testScheduler) + SupervisorJob().also { jobs += it }),
        agentId = "root",
        lane = StandardTestDispatcher(testScheduler),
        io = StandardTestDispatcher(testScheduler),
        disk = StandardTestDispatcher(testScheduler),
        now = { 1000L },
        record = {},
        errorShown = { _, _ -> },
        initialDisplay = display,
    ).also { it.start() }

    @Test fun `its chat thinks only while a reply is pending, never from its run, and offers no Stop`() = runTest {
        val conversation = conversation(TranscriptDisplay.AutomatonReplies)
        advanceUntilIdle()
        var state = conversation.state.value
        assertTrue(state.loaded)
        assertFalse(state.working)
        assertNull(state.activity)
        // Newest first: the card, the reply, the signature, the person's message.
        assertEquals(listOf("Signature", "Text", "GenUi").reversed(), state.rows.take(3).map { it::class.simpleName })
        assertTrue(state.rows.none { it is ConversationRow.TurnEnd || it is ConversationRow.Reasoning || it is ConversationRow.Tool })
        assertEquals(listOf("Started"), state.log.map { it.text })

        conversation.setReplyPending(500L, "v2")
        advanceUntilIdle()
        state = conversation.state.value
        assertEquals(Activity.Thinking, state.activity)
        assertEquals(500L, state.thinkingSince)
        assertFalse(state.working)

        conversation.setReplyPending(null, "v3")
        advanceUntilIdle()
        assertNull(conversation.state.value.activity)
    }

    @Test fun `a chat found to be an automaton's is shown as its replies`() = runTest {
        val conversation = conversation(TranscriptDisplay.Full)
        advanceUntilIdle()
        assertTrue(conversation.state.value.working)
        assertTrue(conversation.state.value.rows.any { it is ConversationRow.Reasoning || it is ConversationRow.Tool || it is ConversationRow.Section })
        conversation.setDisplay(TranscriptDisplay.AutomatonReplies)
        advanceUntilIdle()
        val state = conversation.state.value
        assertEquals(TranscriptDisplay.AutomatonReplies, state.display)
        assertFalse(state.working)
        assertEquals(4, state.rows.size)
    }

    @Test fun `a person's message is thinking at once, until the server says anything newer`() = runTest {
        val conversation = conversation(TranscriptDisplay.AutomatonReplies)
        conversation.setReplyPending(null, "v1")
        advanceUntilIdle()
        conversation.awaitReply()
        advanceUntilIdle()
        assertEquals(1000L, conversation.state.value.thinkingSince)
        assertFalse(conversation.state.value.working)
        conversation.setReplyPending(1200L, "v2")
        advanceUntilIdle()
        assertEquals(1200L, conversation.state.value.thinkingSince)
        conversation.setReplyPending(null, "v3")
        advanceUntilIdle()
        assertNull(conversation.state.value.thinkingSince)
    }

    @Test fun `reactions under a reply don't sign the next one again`() {
        val reply = ConversationRow.Text("m1:0", "Hi", emptyList())
        val bar = ConversationRow.ReactionBar("m1:reactions", "m1", Reactions.NONE, ReactionSide.Agent)
        val signed = AutomatonTranscript.signed(listOf(reply, bar, reply.copy(key = "m2:0")))
        assertEquals(listOf("m1:0:signed", "m1:0", "m1:reactions", "m2:0"), signed.map { it.key })
    }
}
