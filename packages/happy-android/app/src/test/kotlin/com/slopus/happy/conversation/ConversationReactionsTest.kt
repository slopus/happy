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
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * A message's emoji reactions (happy-cluster's §8): read with the message, a bar under it; the
 * reader's own toggled at once and then as the server answers; an event applies only past the
 * revision held, and a message's own events don't take its reactions away.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class ConversationReactionsTest {
    private val signals = MutableSharedFlow<ConversationSignal>(extraBufferCapacity = 64)
    private val jobs = ArrayList<Job>()
    private val requests = ArrayList<String>()
    private var reactAnswer: TransportResponse? = null

    @After fun cancel() = jobs.forEach { it.cancel() }

    private companion object {
        const val MODE = """{"providerId":"codex","modelId":"openai/gpt-5.6-sol","effort":"medium","serviceTier":null,"permissionMode":"auto"}"""
        const val THUMBS = """{"emoji":"👍","count":2,"reactors":[{"kind":"user","id":"u-ann"},{"kind":"agent","id":"a1"}]}"""
    }

    private fun message(id: String, user: String, reactions: String? = null) =
        """{"id":"$id","role":"user","createdAt":1,"content":[{"type":"text","text":"Hi"}],"metadata":{"userId":"$user"},"status":"accepted","delivery":"queue","mode":$MODE,"runId":null${reactions ?: ""}}"""

    private val request: AgentRequest = { method, path, _, _ ->
        requests += "$method $path"
        fun ok(text: String) = TransportResponse(200, body = text.toByteArray())
        when {
            path.endsWith("/bootstrap") -> ok("""{"agent":{"id":"a1","workspaceId":"w1","status":"idle","title":"Chat"},"draft":{"value":null,"updatedAt":null},"pending":[]}""")
            "/reactions/" in path -> reactAnswer ?: ok("{}")
            "/messages" in path -> ok(
                """{"runs":[{"id":"r1","status":"completed","startedAt":1,"endedAt":1,"messages":[""" +
                    message("m1", "u-ann", ""","reactions":[$THUMBS],"myReactions":[],"reactionsRevision":4""") + "," +
                    message("m2", "u-me") + """]}],"hasMore":false}""",
            )
            else -> ok("{}")
        }
    }

    private fun TestScope.conversation() = Conversation(
        api = ConversationApi(request),
        signals = signals,
        scope = CoroutineScope(StandardTestDispatcher(testScheduler) + SupervisorJob().also { jobs += it }),
        agentId = "a1",
        lane = StandardTestDispatcher(testScheduler),
        io = StandardTestDispatcher(testScheduler),
        disk = StandardTestDispatcher(testScheduler),
        now = { 1000L },
        record = {},
        errorShown = { _, _ -> },
        self = { "u-me" },
    ).also { it.start() }

    private fun ConversationState.bar(id: String) = rows.filterIsInstance<ConversationRow.ReactionBar>().firstOrNull { it.messageId == id }

    private suspend fun event(type: String, payload: String) =
        signals.emit(ConversationSignal.Event(type, Json.parseToJsonElement(payload).jsonObject))

    @Test fun `a message's reactions stand under it, on its author's side`() = runTest {
        val chat = conversation()
        advanceUntilIdle()
        val rows = chat.state.value.rows
        val bar = chat.state.value.bar("m1")!!
        // Newest first: the bar is just before its message.
        assertEquals("m1", (rows[rows.indexOf(bar) + 1] as ConversationRow.User).messageId)
        assertEquals(ReactionSide.Faced, bar.side)
        assertEquals(listOf(Reaction("👍", 2, listOf(Reactor(false, "u-ann"), Reactor(true, "a1")))), bar.reactions.list)
        assertNull("a message with none has no bar", chat.state.value.bar("m2"))
    }

    @Test fun `the reader's toggle shows at once, then as the server answers`() = runTest {
        reactAnswer = TransportResponse(200, body = """{"reactions":[{"emoji":"👍","count":3,"reactors":[]}],"myReactions":["👍"]}""".toByteArray())
        val chat = conversation()
        advanceUntilIdle()
        chat.toggleReaction("m1", "👍")
        testScheduler.runCurrent()
        assertEquals(setOf("👍"), chat.state.value.bar("m1")!!.reactions.mine)
        advanceUntilIdle()
        assertEquals("PUT /v0/agents/a1/messages/m1/reactions/%F0%9F%91%8D", requests.last { "/reactions/" in it })
        val after = chat.state.value.bar("m1")!!.reactions
        assertEquals(3, after.list.single().count)
        assertEquals(4L, after.revision)
    }

    @Test fun `a refused toggle is put back`() = runTest {
        reactAnswer = TransportResponse(409, body = """{"error":"Too many.","code":"conflict"}""".toByteArray())
        val chat = conversation()
        advanceUntilIdle()
        chat.toggleReaction("m2", "🎉")
        advanceUntilIdle()
        assertNull(chat.state.value.bar("m2"))
    }

    @Test fun `an event applies only past the revision held, and moves mine when the reactor is the reader`() = runTest {
        val chat = conversation()
        advanceUntilIdle()
        event("message.reactions.updated", """{"agentId":"a1","messageId":"m1","revision":3,"reactions":[],"change":{"reactor":{"kind":"user","id":"u-ann"},"emoji":"👍","added":false}}""")
        advanceUntilIdle()
        assertEquals(2, chat.state.value.bar("m1")!!.reactions.list.single().count)
        event("message.reactions.updated", """{"agentId":"a1","messageId":"m1","revision":5,"reactions":[$THUMBS,{"emoji":"🎉","count":1,"reactors":[{"kind":"user","id":"u-me"}]}],"change":{"reactor":{"kind":"user","id":"u-me"},"emoji":"🎉","added":true}}""")
        advanceUntilIdle()
        val now = chat.state.value.bar("m1")!!.reactions
        assertEquals(listOf("👍", "🎉"), now.list.map { it.emoji })
        assertEquals(setOf("🎉"), now.mine)
        assertEquals(5L, now.revision)
    }

    @Test fun `a message's own event keeps its reactions`() = runTest {
        val chat = conversation()
        advanceUntilIdle()
        event("message.updated", """{"runId":"r1","message":${message("m1", "u-ann")}}""")
        advanceUntilIdle()
        assertEquals(2, chat.state.value.bar("m1")!!.reactions.list.single().count)
    }

    @Test fun `bars follow each message's last row, and none part a message`() {
        val text = { key: String -> ConversationRow.Text(key, "x", emptyList()) }
        val rows = listOf(text("m1:0"), text("m1:1"), text("m2:0"))
        val one = Reactions(listOf(Reaction("👍", 1, emptyList())), emptySet(), 1)
        val out = withReactionBars(rows, mapOf("m1" to one, "m2" to Reactions.NONE)::get)
        assertEquals(listOf("m1:0", "m1:1", "m1:reactions", "m2:0"), out.map { it.key })
        assertEquals(ReactionSide.Agent, (out[2] as ConversationRow.ReactionBar).side)
    }
}
