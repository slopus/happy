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
 * A message's emoji reactions (happy-cluster's §8): read with the message, in its bubble, or a bar under one with none; the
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

    private fun ConversationState.reactions(id: String) = rows.filterIsInstance<ConversationRow.User>().first { it.messageId == id }.reactions

    private suspend fun event(type: String, payload: String) =
        signals.emit(ConversationSignal.Event(type, Json.parseToJsonElement(payload).jsonObject))

    @Test fun `a message's reactions are in its bubble`() = runTest {
        val chat = conversation()
        advanceUntilIdle()
        assertEquals(listOf(Reaction("👍", 2, listOf(Reactor(false, "u-ann"), Reactor(true, "a1")))), chat.state.value.reactions("m1")!!.list)
        assertEquals("what the long-press menu reads", chat.state.value.reactions("m1"), chat.reactionsOf("m1"))
        assertNull("a message with none", chat.state.value.reactions("m2"))
        assertEquals("no row of their own", emptyList<ConversationRow>(), chat.state.value.rows.filterIsInstance<ConversationRow.ReactionBar>())
    }

    @Test fun `the reader's toggle shows at once, then as the server answers`() = runTest {
        reactAnswer = TransportResponse(200, body = """{"reactions":[{"emoji":"👍","count":3,"reactors":[]}],"myReactions":["👍"]}""".toByteArray())
        val chat = conversation()
        advanceUntilIdle()
        chat.toggleReaction("m1", "👍")
        testScheduler.runCurrent()
        assertEquals(setOf("👍"), chat.state.value.reactions("m1")!!.mine)
        advanceUntilIdle()
        assertEquals("PUT /v0/agents/a1/messages/m1/reactions/%F0%9F%91%8D", requests.last { "/reactions/" in it })
        val after = chat.state.value.reactions("m1")!!
        assertEquals(3, after.list.single().count)
        assertEquals(4L, after.revision)
    }

    @Test fun `a refused toggle is put back`() = runTest {
        reactAnswer = TransportResponse(409, body = """{"error":"Too many.","code":"conflict"}""".toByteArray())
        val chat = conversation()
        advanceUntilIdle()
        chat.toggleReaction("m2", "🎉")
        advanceUntilIdle()
        assertNull(chat.state.value.reactions("m2"))
    }

    @Test fun `an event applies only past the revision held, and moves mine when the reactor is the reader`() = runTest {
        val chat = conversation()
        advanceUntilIdle()
        event("message.reactions.updated", """{"agentId":"a1","messageId":"m1","revision":3,"reactions":[],"change":{"reactor":{"kind":"user","id":"u-ann"},"emoji":"👍","added":false}}""")
        advanceUntilIdle()
        assertEquals(2, chat.state.value.reactions("m1")!!.list.single().count)
        event("message.reactions.updated", """{"agentId":"a1","messageId":"m1","revision":5,"reactions":[$THUMBS,{"emoji":"🎉","count":1,"reactors":[{"kind":"user","id":"u-me"}]}],"change":{"reactor":{"kind":"user","id":"u-me"},"emoji":"🎉","added":true}}""")
        advanceUntilIdle()
        val now = chat.state.value.reactions("m1")!!
        assertEquals(listOf("👍", "🎉"), now.list.map { it.emoji })
        assertEquals(setOf("🎉"), now.mine)
        assertEquals(5L, now.revision)
    }

    @Test fun `a message's own event keeps its reactions`() = runTest {
        val chat = conversation()
        advanceUntilIdle()
        event("message.updated", """{"runId":"r1","message":${message("m1", "u-ann")}}""")
        advanceUntilIdle()
        assertEquals(2, chat.state.value.reactions("m1")!!.list.single().count)
    }

    @Test fun `bars follow each message's last row, and none part a message`() {
        val text = { key: String -> ConversationRow.Text(key, "x", emptyList()) }
        val rows = listOf(text("m1:0"), text("m1:1"), text("m2:0"))
        val one = Reactions(listOf(Reaction("👍", 1, emptyList())), emptySet(), 1)
        val out = withReactions(rows, mapOf("m1" to one, "m2" to Reactions.NONE)::get)
        assertEquals(listOf("m1:0", "m1:1", "m1:reactions", "m2:0"), out.map { it.key })
        assertEquals(ReactionSide.Agent, (out[2] as ConversationRow.ReactionBar).side)
        // A row of no message between a message's own (a section of its calls) doesn't give it two bars, which would be one key twice.
        val parted = listOf(text("m1:0"), ConversationRow.Notice("n", NoticeKind.Compacted), text("m1:2"))
        assertEquals(listOf("m1:0", "n", "m1:2", "m1:reactions"), withReactions(parted, mapOf("m1" to one)::get).map { it.key })
    }

    @Test fun `only a person's message with no bubble has a bar`() {
        val one = Reactions(listOf(Reaction("👍", 1, emptyList())), emptySet(), 1)
        fun file(kind: String, sticker: com.slopus.happy.stickers.StickerMark? = null) = MediaRef("m1", 0, MediaItem(kind, "a", "image/webp", sticker = sticker))
        fun user(text: String = "", vararg files: MediaRef) = ConversationRow.User("m1:user", "m1", text, emptyList(), emptyList(), Delivery.Sent, files = files.toList())
        fun barred(row: ConversationRow.User): Boolean {
            val out = withReactions(listOf(row), { one })
            assertEquals("once: $out", 1, out.count { it is ConversationRow.ReactionBar || (it as ConversationRow.User).reactions == one })
            return out.any { it is ConversationRow.ReactionBar }
        }
        val sticker = file("image", com.slopus.happy.stickers.StickerMark("A robot", listOf("👋"), "s", "p"))
        assertEquals(false, barred(user("Hi")))
        assertEquals(false, barred(user("Look", file("image"))))
        assertEquals("a document is in a bubble", false, barred(user("", file("file"))))
        assertEquals("a picture alone", true, barred(user("", file("image"))))
        assertEquals("a sticker", true, barred(user("", sticker)))
        assertEquals("a sticker that answers", true, barred(user("", sticker).copy(reply = ConversationRow.ReplyQuote("m0"))))
        assertEquals("a picture that answers", false, barred(user("", file("image")).copy(reply = ConversationRow.ReplyQuote("m0"))))
    }
}
