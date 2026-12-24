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
import kotlinx.coroutines.async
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
        val open = ForwardedFrom("u-bob", MessageAgent(null, "u-bob"), 7, task = ForwardedTask("Fix the login", "a1", "m9"))
        for (from in listOf(open, open.copy(task = ForwardedTask()))) assertEquals("kept as it was", from, ForwardedFrom.parse(from.toJson()))
        val hidden = json("""{"authorUserId":"u-bob","agent":null,"createdAt":7,"task":{"name":null,"agentId":null,"messageId":null}}""")
        assertEquals(ForwardedTask(), ForwardedFrom.parse(hidden)!!.task)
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
        for (code in listOf("reply_deleted", "empty", "service_message")) unanswered(code)
    }

    private fun unanswered(code: String) {
        var refuse = true
        val server = server { body ->
            if (refuse) throw AgentApiException(409, code, "Gone.")
            message(body.id(), 43, "Yes")
        }
        opened(server) { feed, _, _ ->
            feed.send("Yes", emptyList(), replyToId = "m42")
            val failed = feed.until { it.pending.singleOrNull()?.failed != null }.pending.single()
            assertEquals(code, (failed.failed as MessagingRefusal.Conflict).code)
            assertEquals("Yes", failed.text)
            assertNull(failed.replyToId)
            refuse = false
            feed.retry(failed.id)
            feed.until { it.pending.isEmpty() }
            assertEquals(listOf(failed.id, failed.id), server.posts().map { it.second!!.id() })
            assertFalse("replyToId" in server.posts().last().second!!)
        }
    }

    private val sticker = ""","attachments":[{"digest":"sha256:wand","name":"sticker.webp","mime":"image/webp","size":1000,"kind":"photo","photo":{"width":384,"height":200},"animated":true,"sticker":{"description":"A wand","emoji":["✨"],"stickerId":"s-wand","packId":"p"}}]"""

    /** docs/stickers.md: `replyToId` stands beside `stickerId`, and nothing else does. */
    @Test fun aStickerAnswersAMessageAndClosesTheBar() {
        val server = server { body -> message(body.id(), 43, "", "m42", sticker) }
        opened(server) { feed, source, _ ->
            feed.reply(feed.view.value.quoted("m42"))
            feed.until { it.replyToId == "m42" }
            feed.sendSticker(com.slopus.happy.ui.stickers.StickerFixtures.wand, "m42")
            feed.until { it.replyToId == null }
            assertNull(source.drafts.replies.value["c1"])
            val sent = feed.until { it.pending.isEmpty() && it.messages.size == 3 }.messages.last()
            assertEquals("m42", sent.replyToId)
            val body = server.posts().single().second!!
            assertEquals(setOf("id", "stickerId", "replyToId", "mutationId"), body.keys)
            assertEquals("m42", body.string("replyToId"))
            feed.sendSticker(com.slopus.happy.ui.stickers.StickerFixtures.wand)
            feed.until { it.pending.isEmpty() && server.posts().size == 2 }
            assertEquals(setOf("id", "stickerId", "mutationId"), server.posts().last().second!!.keys)
        }
    }

    /** What waits to be forwarded is kept on the phone, and what goes is only where it is. */
    @Test fun aStickerKeptToBeForwardedIsStillOne() {
        val original = ChannelMessage.parse(json(message("f1", 9, "", extra = sticker)))!!
        val kept = PendingForward.parse(Json.parseToJsonElement(PendingForward.of(original, public = true).toJson().toString()))!!
        assertEquals(original.attachments, kept.message.attachments)
        assertTrue(kept.message.attachments.single().animated)
        assertEquals("s-wand", kept.message.attachments.single().sticker!!.stickerId)
        val server = server { body -> message(body.id(), 43, "", extra = sticker + ""","forwardedFrom":{"authorUserId":"u-ann","agent":null,"createdAt":9,"channelId":"c1","messageId":"f1"}""") }
        opened(server) { feed, _, _ ->
            feed.send("", emptyList(), forward = kept)
            assertEquals(kept.message.attachments, feed.view.value.pending.singleOrNull()?.attachments ?: kept.message.attachments)
            val sent = feed.until { it.pending.isEmpty() && it.messages.size == 3 }.messages.last()
            assertEquals("s-wand", sent.attachments.single().sticker!!.stickerId)
            assertEquals("f1", sent.forwardedFrom!!.messageId)
            assertEquals(setOf("id", "forward", "mutationId"), server.posts().single().second!!.keys)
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
        val drafts = MessagingTextDrafts(scope, { json("""{"a":"old words","b":{"text":"new","replyToId":"m1"}}""") }) { saved.send(it); true }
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

    @Test fun anAgentsReplyIsKeptWholeAndTakesAForwardsPlace() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val saved = kotlinx.coroutines.channels.Channel<JsonObject>(kotlinx.coroutines.channels.Channel.UNLIMITED)
        val answer = com.slopus.happy.conversation.RepliedMessage("m1", ForwardedFrom("ann", null, 3), "Ship it?")
        val key = MessagingSource.agentDraft("a1")
        val drafts = MessagingTextDrafts(scope, { null }) { saved.send(it); true }
        drafts.answer(key, answer)
        var kept = saved.receive()
        while (kept[key] == null) kept = saved.receive()
        val again = MessagingTextDrafts(scope, { kept }, { true })
        withTimeout(5_000) { again.answers.first { it.isNotEmpty() } }
        assertEquals(answer, again.answers.value[key])
        val forward = PendingForward(ChannelMessage("m2", "c", 1, "ann", "Hi"), ForwardedFrom("ann"))
        again.forward(key, forward)
        assertEquals(emptyMap<String, Any>(), again.answers.value)
        again.answer(key, answer)
        assertEquals(emptyMap<String, Any>(), again.forwards.value)
        scope.cancel()
    }

    @Test fun aSentLinkGoesAtTheEndOfTheDraft() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val drafts = MessagingTextDrafts(scope, { json("""{"a":{"text":"Two things:\nfirst","replyToId":"m1"}}""") }) { true }
        withTimeout(5_000) {
            assertEquals(true, drafts.append("a", "[Plan](l)"))
            assertEquals("after the words, never in their place", "Two things:\nfirst\n[Plan](l)", drafts.text.value["a"])
            assertEquals(true, drafts.append("b", "[Plan](l)"))
            assertEquals("[Plan](l)", drafts.text.value["b"])
            assertEquals("the reply stays", "m1", drafts.replies.value["a"])
        }
        scope.cancel()
    }

    @Test fun sharedWordsGoOverADraftOnceTheyAreOnDiskOrNotAtAll() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val read = kotlinx.coroutines.CompletableDeferred<JsonObject>()
        val saved = java.util.concurrent.CopyOnWriteArrayList<JsonObject>()
        var full = true
        val drafts = MessagingTextDrafts(scope, { read.await() }) { if (!full) saved += it; !full }
        withTimeout(5_000) {
            val first = async { drafts.prepend("a", "Shared") }
            read.complete(json("""{"a":{"text":"mine","replyToId":"m1"}}"""))
            assertEquals("not kept, and said", false, first.await())
            assertEquals("the draft as it was", "mine", drafts.text.value["a"])
            full = false
            assertEquals(true, drafts.prepend("a", "Shared"))
            assertEquals("once, over the draft on disk", "Shared\n\nmine", drafts.text.value["a"])
            assertEquals(json("""{"a":{"text":"Shared\n\nmine","replyToId":"m1"}}"""), saved.first())
            assertEquals(true, drafts.prepend("b", "Alone"))
            assertEquals("Alone", drafts.text.value["b"])
        }
        scope.cancel()
        assertEquals("a connection that is gone keeps nothing", false, drafts.prepend("a", "Late"))
    }

    private val elsewhere = PendingForward.of(ChannelMessage.parse(json(message("f1", 9, "The branch is cut.").replace("\"c1\"", "\"c-far\"")))!!, public = true)

    @Test fun aForwardShowsAtOnceAndGoesAfterItsCommentWhichGoesOnce() {
        var down = true
        // Nothing is answered until both were seen waiting: that state is over as soon as the comment has gone.
        val seen = java.util.concurrent.CountDownLatch(1)
        val server = server { body ->
            seen.await(5, java.util.concurrent.TimeUnit.SECONDS)
            if (down && "forward" in body) throw AgentApiException(403, "forbidden", "No.")
            message(body.id(), if ("forward" in body) 44 else 43)
        }
        opened(server) { feed, source, _ ->
            source.attachForward("c1", elsewhere)
            assertEquals("f1", feed.until { it.forward != null }.forward!!.message.id)
            feed.send(" Look at this ", emptyList(), forward = feed.view.value.forward)
            val sending = feed.until { it.pending.size == 2 && it.forward == null }.pending
            seen.countDown()
            assertEquals(listOf("Look at this", "The branch is cut."), sending.map { it.text })
            assertEquals("u-ann", sending[1].forward!!.from.authorUserId)
            val failed = feed.until { it.pending.singleOrNull()?.failed != null }.pending.single()
            assertEquals("the comment is there, the forward is not", sending[1].id, failed.id)
            down = false
            feed.retry(failed.id)
            feed.until { it.pending.isEmpty() }
            val posts = server.posts().map { it.second!! }
            assertEquals("the comment once, the forward under one id", listOf(sending[0].id, failed.id, failed.id), posts.map { it.id() })
            assertEquals(json("""{"channelId":"c-far","messageId":"f1"}"""), posts[2]["forward"])
            assertEquals("a forward carries nothing else", setOf("id", "forward", "mutationId"), posts[2].keys)
            assertEquals(posts[1], posts[2])
        }
    }

    @Test fun aForwardWaitsForItsCommentAndGoesAloneWithoutOne() {
        var down = true
        val server = server { body -> if (down) throw AgentApiException(403, "forbidden", "No.") else message(body.id(), 43) }
        opened(server) { feed, _, _ ->
            feed.send("Look", emptyList(), forward = elsewhere)
            val both = feed.until { view -> view.pending.size == 2 && view.pending.all { it.failed != null } }.pending
            assertEquals("only the comment was tried", listOf(both[0].id), server.posts().map { it.second!!.id() })
            down = false
            // Whichever is asked again, both go, in their order.
            feed.retry(both[1].id)
            feed.until { it.pending.isEmpty() }
            assertEquals(both.map { it.id }, server.posts().drop(1).map { it.second!!.id() })
            feed.send("  ", emptyList(), forward = elsewhere)
            feed.until { it.pending.isEmpty() && server.posts().size == 4 }
            assertTrue("forward" in server.posts().last().second!!)
        }
    }

    @Test fun aForwardWhoseOriginalWasDeletedIsSaidOnceAndGone() {
        val server = server { body -> if ("forward" in body) throw AgentApiException(409, "deleted", "Gone.") else message(body.id(), 43, "Look") }
        opened(server) { feed, source, _ ->
            source.attachForward("c1", elsewhere)
            feed.until { it.forward != null }
            feed.send("Look", emptyList(), forward = elsewhere)
            withTimeout(5_000) { feed.forwardGone.first() }
            val view = feed.until { it.pending.isEmpty() }
            assertNull(view.forward)
            assertEquals("Look", view.messages.last().text)
        }
    }

    private val agents = PendingForward(
        ChannelMessage("a-m1", "agent:launch", 0, "u-bob", "The plan is ready.", createdAt = 9, attachments = listOf(MessagingFile("tool:call1/0", "plan.png", "image/png", 9, MessagingFileKind.Photo))),
        ForwardedFrom("u-bob", MessageAgent(null, "u-bob", "Scout"), 9), ForwardSource.Agent("launch", "a-m1"),
    )

    @Test fun anAgentsMessageIsForwardedByItsConversation() {
        val server = server { body -> message(body.id(), 43, "The plan is ready.", extra = ""","forwardedFrom":{"authorUserId":"u-bob","agent":{"agentId":null,"ownerUserId":"u-bob","name":"Scout"},"createdAt":9,"channelId":null,"messageId":null}""") }
        opened(server) { feed, source, _ ->
            source.attachForward("c1", agents)
            val waiting = feed.until { it.forward != null }
            assertEquals("its picture is read from there until it is here", agents.source, waiting.forwardedFileSource("tool:call1/0"))
            assertNull(waiting.forwardedFileSource("another"))
            feed.send("", emptyList(), forward = waiting.forward)
            val sent = feed.until { it.pending.isEmpty() && it.messages.size == 3 }.messages.last()
            assertEquals(json("""{"agentId":"launch","messageId":"a-m1"}"""), server.posts().single().second!!["forward"])
            assertEquals(agents.from, sent.forwardedFrom)
        }
    }

    @Test fun aForwardRefusedForGoodIsGoneAndLaterMessagesGo() {
        for (code in listOf("empty", "service_message")) {
            val server = server { body -> if ("forward" in body) throw AgentApiException(409, code, "No.") else message(body.id(), 43, "Later") }
            opened(server) { feed, _, _ ->
                feed.send("", emptyList(), forward = agents)
                assertEquals(code, (withTimeout(5_000) { feed.forwardGone.first() } as MessagingRefusal.Conflict).code)
                feed.send("Later", emptyList())
                assertEquals("Later", feed.until { it.pending.isEmpty() && it.messages.size == 3 }.messages.last().text)
            }
        }
    }

    @Test fun anAgentsMessageThatIsNotFoundIsUnavailable() {
        val server = server { body -> if ("forward" in body) throw AgentApiException(404, "not_found", "Not found.") else message(body.id(), 43, "Look") }
        opened(server) { feed, _, _ ->
            feed.send("Look", emptyList(), forward = agents)
            assertEquals(MessagingRefusal.NotFound, withTimeout(5_000) { feed.forwardGone.first() })
            assertEquals("Look", feed.until { it.pending.isEmpty() }.messages.last().text)
        }
    }

    @Test fun oneStillBeingWrittenWaitsToBeSentAgain() {
        val server = server { _ -> throw AgentApiException(409, "unfinished", "Still being written.") }
        opened(server) { feed, _, _ ->
            feed.send("", emptyList(), forward = agents)
            val failed = feed.until { it.pending.singleOrNull()?.failed != null }.pending.single()
            assertEquals(ClusterMessaging.UNFINISHED, (failed.failed as MessagingRefusal.Conflict).code)
            assertEquals(agents, failed.forward)
        }
    }

    @Test fun aForwardKeptByAnOlderVersionIsAChannels() {
        val now = elsewhere.toJson()
        assertEquals(json("""{"channelId":"c-far","messageId":"f1"}"""), now["source"])
        assertEquals(elsewhere, PendingForward.parse(JsonObject(now - "source")))
        assertEquals(ForwardSource.Channel("c-far", "f1"), PendingForward.parse(JsonObject(now - "source"))!!.source)
        assertEquals(agents, PendingForward.parse(Json.parseToJsonElement(agents.toJson().toString())))
    }

    @Test fun whoseWordsItHoldsMayBeUnsaid() {
        fun from(agent: String, author: String = "\"u-bob\"") = ForwardedFrom.parse(json("""{"authorUserId":$author,"agent":$agent,"createdAt":7}"""))!!
        val task = ForwardedFrom("u-bob", MessageAgent(null, "u-bob"), 7)
        assertEquals(task, from("""{"agentId":null,"ownerUserId":"u-bob","name":null}"""))
        assertEquals(task, from("""{"agentId":"","ownerUserId":"u-bob"}"""))
        assertEquals("Scout", from("""{"ownerUserId":"u-bob","name":"Scout"}""").agent!!.name)
        assertEquals("", from("null", "null").authorUserId)
    }

    @Test fun aMessageKeepsAllItsFilesAndItsWholeTextButTheListOnlyItsStart() {
        val files = (1..25).joinToString(",") { """{"digest":"d$it","name":"$it.pdf","mime":"application/pdf","size":9,"kind":"document","document":{}}""" }
        val long = "word ".repeat(20_000)
        val read = ChannelMessage.parse(json(message("m1", 1, long, extra = ""","attachments":[$files]""")))!!
        assertEquals(25, read.attachments.size)
        assertEquals(100_000, read.text.length)
        assertEquals(2_000, read.forLastLine().text.length)
    }

    @Test fun aReplyAndAForwardTakeEachOthersPlace() = opened { feed, source, _ ->
        feed.reply(feed.view.value.quoted("m42"))
        feed.until { it.replyToId == "m42" }
        source.attachForward("c1", elsewhere)
        assertNull(feed.until { it.forward != null && it.replyToId == null }.replyToId)
        feed.reply(feed.view.value.quoted("m42"))
        assertNull(feed.until { it.replyToId == "m42" && it.forward == null }.forward)
        source.attachForward("c1", elsewhere)
        feed.until { it.forward != null }
        feed.dropForward()
        feed.until { it.forward == null }
    }

    @Test fun aForwardIsKeptWithTheDraftAsItWas() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val saved = kotlinx.coroutines.channels.Channel<JsonObject>(kotlinx.coroutines.channels.Channel.UNLIMITED)
        val photo = """{"digest":"d","name":"a.jpg","mime":"image/jpeg","size":9,"kind":"photo","photo":{"width":4,"height":3,"thumbhash":"t","preview":{"digest":"p","mime":"image/webp","width":2,"height":2,"size":3,"thumbhash":null}}}"""
        val full = message("m1", 1, "Look", extra = ""","editedAt":5,"version":"7","attachments":[$photo],"embeds":[{"type":"space","spaceId":"s","title":"Plan"},{"type":"genui","document":{"a":1},"media":[{"index":0,"digest":"g"}]},{"type":"artifact","artifactId":"x","version":2,"title":"T","artifactKind":"html"}]""")
            .replace("\"user\"", "\"agent\",\"agent\":{\"agentId\":\"a1\",\"ownerUserId\":\"u-ann\"}")
        val forward = PendingForward.of(ChannelMessage.parse(json(full))!!, public = false)
        assertNull("a private chat is not named", forward.from.channelId)
        assertTrue(forward.holds("d") && forward.holds("g") && !forward.holds("p"))
        val drafts = MessagingTextDrafts(scope, { json("""{"a":"words"}""") }) { saved.send(it); true }
        withTimeout(5_000) { drafts.text.first { it.isNotEmpty() } }
        drafts.forward("a", forward)
        val kept = withTimeout(5_000) { saved.receive() }
        val again = MessagingTextDrafts(scope, { kept }, { true })
        withTimeout(5_000) { assertEquals(forward, again.forwards.first { it.isNotEmpty() }["a"]) }
        assertEquals("words", again.text.value["a"])
        scope.cancel()
    }

    @Test fun aChannelsLastMessageIsKnownFromTheListAndFollowsTheEvents() = runBlocking {
        fun listed(last: String) = """{"channel":{"id":"c1","kind":"channel","name":"general","lastSeq":42},"membership":{"notify":"all"},"read":{"readSeq":42,"lastSeq":42}$last}"""
        assertNull("an older server", JoinedChannel.parse(json(listed("")))!!.preview)
        assertNull("an empty channel", JoinedChannel.parse(json(listed(""","lastMessage":null""")))!!.preview)
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
        val source = MessagingSource(server().backend, events, scope, { "u-me" })
        source.put(JoinedChannel.parse(json(listed(""","lastMessage":${message("m42", 42, "Hi")}""")))!!)
        suspend fun until(what: (ChannelMessage?) -> Boolean) = withTimeout(5_000) { source.list.first { what(it["c1"]!!.preview) }["c1"]!! }
        assertEquals("Hi", until { it != null }.preview!!.text)
        assertEquals("kept on disk", "Hi", MessagingSource.fromJson(MessagingSource.toJson(source.list.value))!!["c1"]!!.preview!!.text)
        events.emit(AgentEvent(null, MessagingSource.MESSAGE_UPDATED, json("""{"message":${message("m42", 42, "Hello", extra = ""","editedAt":50""")}}""")))
        until { it?.text == "Hello" }
        events.emit(AgentEvent(null, MessagingSource.MESSAGE_UPDATED, json("""{"message":${message("m7", 7, "Old", extra = ""","editedAt":60""")}}""")))
        events.emit(AgentEvent(null, MessagingSource.MESSAGE_CREATED, json("""{"message":${message("m43", 43, "New")}}""")))
        assertEquals("an older one's edit is not the last", 43L, until { it?.text == "New" }.preview!!.seq)
        // The channel moved on without saying to what: the line is unknown rather than wrong.
        source.put(JoinedChannel.parse(json(listed("").replace(":42", ":50")))!!)
        until { it == null }
        scope.cancel()
    }

    private companion object {
        fun JsonObject.string(name: String) = (get(name) as? kotlinx.serialization.json.JsonPrimitive)?.content
        fun JsonObject.id() = string("id")!!
    }
}
