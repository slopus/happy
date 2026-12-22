package com.slopus.happy.messaging

import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.conversation.ConversationFeatures
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Replies and forwards (happy-cluster docs/messaging-replies-forwards.md): what goes on the wire, what quotes read, and the reply kept with the draft. */
class ChannelRepliesTest {
    private fun json(text: String) = Json.parseToJsonElement(text).jsonObject
    private fun message(id: String, seq: Long, text: String = id, replyTo: String? = null, extra: String = "") =
        """{"id":"$id","channelId":"c1","seq":$seq,"kind":"user","authorUserId":"u-ann","text":"$text","status":"active","createdAt":$seq,"replyToId":${replyTo?.let { "\"$it\"" }}$extra}"""

    /** The routes over a fixed channel: 41..42 is its newest page, and 42 answers 2. */
    private class Server(val answer: (method: String, path: String, body: JsonObject?) -> String?) {
        val asked = mutableListOf<Pair<String, JsonObject?>>()
        val backend = ClusterMessaging(AgentClient(object : Transport {
            override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                val sent = body?.decodeToString()?.takeIf { it.startsWith("{") }?.let { Json.parseToJsonElement(it).jsonObject }
                synchronized(asked) { asked += "$method ${path.removePrefix("/v0/messaging/channels")}" to sent }
                return TransportResponse(200, body = (answer(method, path, sent) ?: throw AgentApiException(404, "not_found", "No such thing.")).toByteArray())
            }
            override suspend fun close() {}
        }, "token"))
        fun posts() = synchronized(asked) { asked.filter { it.first.startsWith("POST") && it.first.endsWith("/messages") } }
    }

    private val newest = """{"messages":[${message("m41", 41)},${message("m42", 42, replyTo = "m2")}],"referencedMessages":[${message("m2", 2, "Monday?")}],"nextBeforeSeq":41,"nextAfterSeq":null}"""

    private fun server(post: (JsonObject) -> String = { message(it.id(), 43) }) = Server { method, path, body ->
        when {
            method == "GET" && path == "/v0/messaging/channels/c1" -> """{"channel":{"id":"c1","kind":"channel","name":"general","lastSeq":42},"membership":{"notify":"all"},"read":{"readSeq":42,"lastSeq":42}}"""
            method == "GET" && path.endsWith("/members") -> """{"members":[]}"""
            method == "GET" && "aroundId=m2" in path -> """{"messages":[${message("m2", 2, "Monday?")}],"referencedMessages":[]}"""
            method == "GET" && "aroundId=" in path -> null
            method == "GET" && "/messages" in path -> newest
            method == "POST" && path.endsWith("/messages") -> """{"message":${post(body!!)},"referencedMessages":[]}"""
            method == "POST" -> """{"read":{"readSeq":42,"lastSeq":42}}"""
            else -> null
        }
    }

    private fun opened(server: Server = server(), drafts: String? = null, test: suspend (ChannelFeed, MessagingSource, MutableSharedFlow<AgentEvent>) -> Unit) = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
        val source = MessagingSource(server.backend, events, scope, { "u-me" }, keptDrafts = { drafts?.let(::json) })
        val feed = ChannelFeed(source, "c1", scope)
        try {
            withTimeout(5_000) { feed.view.first { it.loaded } }
            test(feed, source, events)
        } finally { scope.cancel() }
    }

    private suspend fun ChannelFeed.until(what: (ChannelView) -> Boolean) = withTimeout(5_000) { view.first(what) }

    @Test fun theServerSaysWhetherItTakesThem() {
        val features = ConversationFeatures.of(json("""{"capabilities":{"channelReplies":true,"channelForwards":true}}"""))
        assertTrue(features.channelReplies && features.channelForwards)
        val older = ConversationFeatures.of(json("""{"capabilities":{"reactions":true}}"""))
        assertFalse(older.channelReplies || older.channelForwards)
    }

    @Test fun aForwardedMessageSaysWhose() {
        val from = ChannelMessage.parse(json(message("m", 1, extra = ""","forwardedFrom":{"authorUserId":"u-bob","agent":{"agentId":"a1","ownerUserId":"u-bob"},"createdAt":7,"channelId":"c9","messageId":"m9"}""")))!!.forwardedFrom
        assertEquals(ForwardedFrom("u-bob", MessageAgent("a1", "u-bob"), 7, "c9", "m9"), from)
        val private = ChannelMessage.parse(json(message("m", 1, extra = ""","forwardedFrom":{"authorUserId":"u-bob","agent":null,"createdAt":7,"channelId":null,"messageId":null}""")))!!.forwardedFrom
        assertEquals(ForwardedFrom("u-bob", createdAt = 7), private)
        assertNull(ChannelMessage.parse(json(message("m", 1, extra = ""","forwardedFrom":null""")))!!.forwardedFrom)
        assertNull(ChannelMessage.parse(json(message("m", 1)))!!.forwardedFrom)
    }

    @Test fun whatAPageAnswersIsReadByQuotesAndIsNoHistory() = opened { feed, _, _ ->
        val view = feed.view.value
        assertEquals(listOf("m41", "m42"), view.messages.map { it.id })
        assertEquals("Monday?", view.quoted("m2")!!.text)
        assertTrue(view.hasOlder)
    }

    @Test fun anEditOrADeleteOfAnOriginalOutsideTheHistoryMovesItsQuoteAlone() = opened { feed, _, events ->
        events.emit(AgentEvent(null, MessagingSource.MESSAGE_UPDATED, json("""{"message":${message("m2", 2, "Tuesday?", extra = ""","editedAt":50""")},"referencedMessages":[]}""")))
        feed.until { it.quoted("m2")?.text == "Tuesday?" }
        events.emit(AgentEvent(null, MessagingSource.MESSAGE_UPDATED, json("""{"message":${message("m2", 2, "", extra = ""","deletedAt":60""").replace("active", "deleted")},"referencedMessages":[]}""")))
        assertEquals(listOf("m41", "m42"), feed.until { it.quoted("m2")?.deleted == true }.messages.map { it.id })
    }

    @Test fun anEventsReplyBringsWhatItAnswers() = opened { feed, _, events ->
        events.emit(AgentEvent(null, MessagingSource.MESSAGE_CREATED, json("""{"message":${message("m43", 43, replyTo = "m7")},"referencedMessages":[${message("m7", 7, "Seven")}]}""")))
        val view = feed.until { it.messages.size == 3 }
        assertEquals("Seven", view.quoted("m7")!!.text)
    }

    @Test fun aReplyShowsItsQuoteAtOnceGoesOutWithItAndLeavesTheDraft() {
        val held = CompletableDeferred<Unit>()
        val server = server { body -> runBlocking { held.await() }; message(body.id(), 43, "Yes", "m42") }
        opened(server) { feed, source, _ ->
            feed.reply(feed.view.value.quoted("m42"))
            feed.until { it.replyToId == "m42" }
            feed.send("Yes", emptyList(), replyToId = "m42")
            val sending = feed.until { it.pending.isNotEmpty() && it.replyToId == null }
            assertEquals("m42", sending.pending.single().replyToId)
            assertEquals("m42", sending.quoted("m42")!!.text)
            assertNull(source.drafts.replies.value["c1"])
            held.complete(Unit)
            assertEquals("m42", feed.until { it.pending.isEmpty() }.messages.last().replyToId)
            val body = server.posts().single().second!!
            assertEquals("m42", body.string("replyToId"))
            assertEquals("Yes", body.string("text"))
        }
    }

    @Test fun aReplyWhoseOriginalWentStaysUnsentAndGoesOutAsAnOrdinaryMessageAgain() {
        var refuse = true
        val server = server { body ->
            if (refuse) throw AgentApiException(409, "reply_deleted", "Gone.")
            message(body.id(), 43, "Yes")
        }
        opened(server) { feed, _, _ ->
            feed.send("Yes", emptyList(), replyToId = "m42")
            val failed = feed.until { it.pending.singleOrNull()?.failed != null }.pending.single()
            assertEquals(ClusterMessaging.REPLY_DELETED, (failed.failed as MessagingRefusal.Conflict).code)
            assertEquals("Yes", failed.text)
            assertNull(failed.replyToId)
            refuse = false
            feed.retry(failed.id)
            feed.until { it.pending.isEmpty() }
            assertEquals(listOf(failed.id, failed.id), server.posts().map { it.second!!.id() })
            assertFalse("replyToId" in server.posts().last().second!!)
        }
    }

    @Test fun aReplyGoesWithItsOriginal() = opened { feed, _, events ->
        feed.reply(feed.view.value.quoted("m42"))
        feed.until { it.replyToId == "m42" }
        events.emit(AgentEvent(null, MessagingSource.MESSAGE_UPDATED, json("""{"message":${message("m42", 42, "", extra = ""","deletedAt":60""").replace("active", "deleted")}}""")))
        assertNull(feed.until { it.replyToId == null }.replyToId)
    }

    @Test fun aKeptReplyIsReadAgainAndOneThatIsGoneIsDropped() {
        opened(Server { method, path, body -> if ("aroundId" !in path && "/messages?" in path) """{"messages":[${message("m41", 41)}],"nextBeforeSeq":41}""" else server().answer(method, path, body) }, """{"c1":{"text":"","replyToId":"m2"}}""") { feed, _, _ ->
            assertEquals("Monday?", feed.until { it.quoted("m2") != null }.quoted("m2")!!.text)
            assertEquals("m2", feed.view.value.replyToId)
        }
        opened(drafts = """{"c1":{"text":"still here","replyToId":"gone"}}""") { feed, source, _ ->
            withTimeout(5_000) { source.drafts.replies.first { "c1" !in it && source.drafts.text.value["c1"] != null } }
            feed.until { it.replyToId == null }
            assertEquals("still here", source.drafts.text.value["c1"])
        }
    }

    @Test fun draftsKeepWordsAndRepliesAndReadWhatOlderVersionsWrote() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val saved = kotlinx.coroutines.channels.Channel<JsonObject>(kotlinx.coroutines.channels.Channel.UNLIMITED)
        val drafts = MessagingTextDrafts(scope, { json("""{"a":"old words","b":{"text":"new","replyToId":"m1"}}""") }) { saved.send(it) }
        withTimeout(5_000) {
            assertEquals(mapOf("a" to "old words", "b" to "new"), drafts.text.first { it.isNotEmpty() })
            assertEquals(mapOf("b" to "m1"), drafts.replies.first { it.isNotEmpty() })
            drafts.change("b", "")
            assertEquals(json("""{"a":"old words","b":{"text":"","replyToId":"m1"}}"""), saved.receive())
            drafts.reply("b", null)
            assertEquals(json("""{"a":"old words"}"""), saved.receive())
        }
        scope.cancel()
    }

    @Test fun aForwardGoesToEachChatOnItsOwnAfterItsComment() {
        var down = true
        val server = Server { _, path, body ->
            if (down && "/c-down/" in path && "forward" in body!!) throw AgentApiException(403, "forbidden", "No.")
            """{"message":${message(body!!.id(), 1)},"referencedMessages":[]}"""
        }
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        runBlocking {
            val forward = MessagingSource(server.backend, MutableSharedFlow(), scope, { "u-me" }).forward("c1", "m42")
            assertEquals(mapOf("c-down" to MessagingRefusal.Forbidden), forward.send(listOf("c-up", "c-down"), " Look at this "))
            val up = server.posts().filter { it.first == "POST /c-up/messages" }.map { it.second!! }
            assertEquals("Look at this", up[0].string("text"))
            assertEquals(json("""{"channelId":"c1","messageId":"m42"}"""), up[1]["forward"])
            assertEquals("a forward carries nothing else", setOf("id", "forward", "mutationId"), up[1].keys)
            val first = server.posts().last { it.first == "POST /c-down/messages" }.second!!
            down = false
            val before = server.posts().size
            assertEquals(emptyMap<String, MessagingRefusal>(), forward.send(listOf("c-up", "c-down"), "Look at this"))
            val again = server.posts().drop(before)
            assertEquals("only what failed, its comment not twice", listOf("POST /c-down/messages"), again.map { it.first })
            assertEquals("under the same ids", first, again.single().second)
        }
        scope.cancel()
    }

    private companion object {
        fun JsonObject.string(name: String) = (get(name) as? kotlinx.serialization.json.JsonPrimitive)?.content
        fun JsonObject.id() = string("id")!!
    }
}
