package com.slopus.happy.conversation

import com.slopus.happy.connection.TransportResponse
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.launch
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

    private val sends = java.util.Collections.synchronizedList(ArrayList<kotlinx.serialization.json.JsonObject>())

    /** What a send is refused with, as a status and a code; null takes it. */
    @Volatile private var refusal: (kotlinx.serialization.json.JsonObject) -> Pair<Int, String>? = { null }

    /** A chat on a server where no model is set up: its bootstrap has no mode and its config names none. */
    private fun TestScope.modelless(automaton: Boolean, outbox: CloudOutbox? = null, mode: String = "null") = Conversation(
        api = ConversationApi({ _, path, body, _ ->
            val route = path.substringBefore('?')
            if (route.endsWith("/send")) {
                sends += body as kotlinx.serialization.json.JsonObject
                refusal(body)?.let { (status, code) -> return@ConversationApi TransportResponse(status, body = """{"error":"No.","code":"$code"}""".toByteArray()) }
            }
            val answer = when {
                route.endsWith("/bootstrap") ->
                    """{"agent":{"id":"root","workspaceId":"w1","status":"idle","title":"Captain"},"mode":$mode,"draft":{"value":null,"updatedAt":null},"pending":[]}"""
                route.endsWith("/messages") -> """{"runs":[],"hasMore":false}"""
                route == "/v0/config" -> """{"defaults":null,"providers":[],"models":[]}"""
                else -> "{}"
            }
            TransportResponse(200, body = answer.toByteArray())
        }),
        signals = MutableSharedFlow(),
        scope = CoroutineScope(StandardTestDispatcher(testScheduler) + SupervisorJob().also { jobs += it }),
        agentId = "root",
        lane = StandardTestDispatcher(testScheduler),
        io = StandardTestDispatcher(testScheduler),
        disk = StandardTestDispatcher(testScheduler),
        now = { 1000L },
        retryDelayMillis = 1,
        record = {},
        errorShown = { _, _ -> },
        outbox = outbox,
        cloudFiles = outbox != null,
        deliveryPhase = outbox?.let { kotlinx.coroutines.flow.MutableStateFlow(com.slopus.happy.agent.SyncPhase.Verified) },
        automaton = { automaton },
    ).also { it.start() }

    /** The journal's writes are on the real disk, off the test's clock. */
    private fun TestScope.settle(done: () -> Boolean) {
        val until = System.currentTimeMillis() + 5_000
        do { advanceUntilIdle(); if (done()) return; Thread.sleep(5) } while (System.currentTimeMillis() < until)
    }

    @Test fun `a message to an automaton needs no model here and names none`() = runTest {
        val chat = modelless(automaton = true)
        advanceUntilIdle()
        chat.setDraft("Ship it")
        chat.send("Ship it")
        advanceUntilIdle()
        val body = sends.single()
        assertFalse("mode" in body)
        assertEquals("\"Ship it\"", body["text"].toString())
        assertTrue(chat.state.value.rows.filterIsInstance<ConversationRow.User>().none { it.delivery is Delivery.Failed })
    }

    private val stickers = com.slopus.happy.ui.stickers.StickerFixtures

    @Test fun `a sticker to an automaton needs no model here and names none`() = runTest {
        val chat = modelless(automaton = true)
        chat.setDisplay(TranscriptDisplay.AutomatonReplies)
        chat.setReplyPending(null, "v1")
        advanceUntilIdle()
        chat.setDraft("Still writing")
        chat.sendSticker(stickers.wand)
        advanceUntilIdle()
        val body = sends.single()
        assertFalse("mode" in body)
        assertFalse("text" in body)
        assertEquals("""[{"type":"sticker","stickerId":"s-wand"}]""", body["content"].toString())
        assertEquals("Still writing", chat.state.value.draft)
        val row = chat.state.value.rows.filterIsInstance<ConversationRow.User>().single()
        assertFalse(row.delivery is Delivery.Failed)
        assertEquals("s-wand", row.files.single().item.sticker!!.stickerId)
        assertEquals("it is thinking at once", 1000L, chat.state.value.thinkingSince)
    }

    @Test fun `written to the phone first, a sticker to an automaton is kept as one`() = runTest {
        val folder = java.nio.file.Files.createTempDirectory("outbox").toFile()
        try {
            val chat = modelless(automaton = true, outbox = CloudOutbox(folder))
            advanceUntilIdle()
            chat.sendSticker(stickers.wand)
            settle { sends.isNotEmpty() }
            assertFalse("mode" in sends.single())
        } finally {
            jobs.forEach { it.cancel() }
            folder.deleteRecursively()
        }
    }

    @Test fun `a sticker forwarded to an automaton is one`() = runTest {
        val chat = modelless(automaton = true)
        chat.setDisplay(TranscriptDisplay.AutomatonReplies)
        advanceUntilIdle()
        chat.send("", forward = stickers.forward)
        advanceUntilIdle()
        assertFalse("mode" in sends.single())
        assertFalse("content" in sends.single())
        assertEquals("s-wand", (chat.state.value.rows.first { it is ConversationRow.User } as ConversationRow.User).files.single().item.sticker!!.stickerId)
        val stored = rows(stickers.stored(sends.single())!!).single() as ConversationRow.User
        assertEquals("", stored.text)
        assertEquals("s-wand", stored.files.single().item.sticker!!.stickerId)
        assertEquals("u-grace", stored.forwardedFrom!!.authorUserId)
    }

    @Test fun `the sticker its agent sends shows, signed, and what its other tools show doesn't`() {
        val shown = rows(agent("m1", stickers.tool("t1", stickers.wand), stickers.tool("t2", stickers.owl).replace("send_sticker", "list_stickers"))).single() as ConversationRow.Media
        assertEquals("s-wand", shown.items.single().item.sticker!!.stickerId)
        assertEquals(listOf("m1:0:signed", "m1:0"), AutomatonTranscript.signed(listOf(shown)).map { it.key })
    }

    @Test fun `a message to an automaton carries the mode its chat has`() = runTest {
        val chat = modelless(automaton = true, mode = """{"providerId":"codex","modelId":"m","effort":"low","permissionMode":"auto"}""")
        advanceUntilIdle()
        chat.send("Ship it")
        advanceUntilIdle()
        assertTrue("mode" in sends.single())
    }

    @Test fun `a message to any other agent still needs a model`() = runTest {
        val chat = modelless(automaton = false)
        advanceUntilIdle()
        chat.send("Ship it")
        advanceUntilIdle()
        assertTrue(sends.isEmpty())
        assertTrue(chat.state.value.rows.filterIsInstance<ConversationRow.User>().single().delivery is Delivery.Failed)
    }

    @Test fun `kept on the phone, a message to an automaton still goes without a model once the app knows less`() = runTest {
        val folder = java.nio.file.Files.createTempDirectory("outbox").toFile()
        try {
            val outbox = CloudOutbox(folder)
            outbox.load()
            // Written while the chat was known for an automaton's, then sent by a new process that doesn't know yet.
            outbox.enqueue(CloudSend("root", "s1", "Ship it", 1L, automaton = true), null, emptyList(), emptyList(), emptyList())
            val chat = modelless(automaton = false, outbox = CloudOutbox(folder))
            jobs += launch { chat.restoreSends() }
            settle { sends.isNotEmpty() }
            assertFalse("mode" in sends.single())
            assertEquals("\"s1\"", sends.single()["id"].toString())
        } finally {
            jobs.forEach { it.cancel() }
            folder.deleteRecursively()
        }
    }

    private val budget = com.slopus.happy.messaging.PendingForward.of(
        com.slopus.happy.messaging.ChannelMessage("m7", "d-grace", 7, "u-grace", "The budget is ready."), public = false,
    )

    @Test fun `a channel message forwarded to an automaton goes in one send that names no model`() = runTest {
        val chat = modelless(automaton = true)
        chat.setDisplay(TranscriptDisplay.AutomatonReplies)
        advanceUntilIdle()
        chat.send("Can you check this?", forward = budget)
        advanceUntilIdle()
        val body = sends.single()
        assertFalse("mode" in body)
        assertEquals("\"Can you check this?\"", body["text"].toString())
        assertEquals("""{"channelId":"d-grace","messageId":"m7"}""", body["forward"].toString())
        // Its bubble says whose the words over the comment are, as any other chat's does.
        val row = chat.state.value.rows.first { it is ConversationRow.User } as ConversationRow.User
        assertEquals("Can you check this?", row.text)
        assertEquals("The budget is ready.", row.original!!.text)
        assertEquals("u-grace", row.forwardedFrom!!.authorUserId)
    }

    @Test fun `a sent forward reads in an automaton's chat from its metadata, never the server's framing`() {
        val sent = """{"id":"u1","role":"user","createdAt":9,"status":"accepted","delivery":"steer","mode":null,"runId":null,
            "content":[{"type":"text","text":"[Forwarded message from Grace]"},{"type":"text","text":"Can you check this?"}],
            "metadata":{"userId":"u-me","quotedBlocks":1,"forwarded":{"from":{"authorUserId":"u-grace","agent":null,"createdAt":5,"channelId":null,"messageId":null},"text":"The budget is ready.","blocks":1}}}"""
        val row = rows(sent).single() as ConversationRow.User
        assertEquals("Can you check this?", row.text)
        assertEquals("The budget is ready.", row.original!!.text)
    }

    @Test fun `kept on the phone, a forward to an automaton still goes without a model`() = runTest {
        val folder = java.nio.file.Files.createTempDirectory("outbox").toFile()
        try {
            val outbox = CloudOutbox(folder)
            outbox.load()
            outbox.enqueue(CloudSend("root", "s1", "", 1L, forward = budget.toJson(), automaton = true), null, emptyList(), emptyList(), emptyList())
            val chat = modelless(automaton = false, outbox = CloudOutbox(folder))
            jobs += launch { chat.restoreSends() }
            settle { sends.isNotEmpty() }
            assertFalse("mode" in sends.single())
            assertTrue("forward" in sends.single())
        } finally {
            jobs.forEach { it.cancel() }
            folder.deleteRecursively()
        }
    }

    @Test fun `written to the phone first, a message to an automaton is kept as one`() = runTest {
        val folder = java.nio.file.Files.createTempDirectory("outbox").toFile()
        try {
            val chat = modelless(automaton = true, outbox = CloudOutbox(folder))
            advanceUntilIdle()
            chat.send("Ship it")
            settle { sends.isNotEmpty() }
            assertFalse("mode" in sends.single())
        } finally {
            jobs.forEach { it.cancel() }
            folder.deleteRecursively()
        }
    }

    private val question = RepliedMessage("m9", com.slopus.happy.messaging.ForwardedFrom("u-grace", com.slopus.happy.messaging.MessageAgent(null, "u-grace"), 5), "Shall I deploy?")

    private fun words(of: List<kotlinx.serialization.json.JsonObject>) = of.map { it["text"].toString().trim('"') }

    @Test fun `a reply refused for good holds up nothing, and goes again without it after a restart`() = runTest {
        for (code in listOf("reply_deleted", "empty", "service_message")) {
            val folder = java.nio.file.Files.createTempDirectory("outbox").toFile()
            sends.clear()
            refusal = { if ("replyToId" in it) 409 to code else null }
            try {
                val chat = modelless(automaton = true, outbox = CloudOutbox(folder))
                advanceUntilIdle()
                chat.send("Yes", replyTo = question)
                chat.send("And this")
                settle { sends.size == 2 }
                assertEquals(listOf("Yes", "And this"), words(sends))
                settle { CloudOutbox(folder).let { kotlinx.coroutines.runBlocking { it.load() }; it.pending.value.singleOrNull()?.refused == true } }
                jobs.forEach { it.cancel() }

                val again = modelless(automaton = true, outbox = CloudOutbox(folder))
                jobs += launch { again.restoreSends() }
                val failed = { again.state.value.rows.filterIsInstance<ConversationRow.User>().firstOrNull { it.delivery is Delivery.Failed } }
                settle { failed() != null }
                assertEquals("nothing goes on its own", 2, sends.size)
                again.send("Later")
                settle { sends.size == 3 }
                again.retrySend(failed()!!.messageId)
                settle { sends.size == 4 }
                assertEquals(listOf("Yes", "And this", "Later", "Yes"), words(sends))
                assertFalse("replyToId" in sends.last())
                assertEquals("under its own ID", sends.first()["id"], sends.last()["id"])
            } finally {
                jobs.forEach { it.cancel() }
                folder.deleteRecursively()
            }
        }
    }

    @Test fun `a forward refused for good holds up nothing`() = runTest {
        for ((status, code) in listOf(409 to "deleted", 409 to "empty", 409 to "service_message", 404 to "not_found")) {
            val folder = java.nio.file.Files.createTempDirectory("outbox").toFile()
            sends.clear()
            refusal = { if ("forward" in it) status to code else null }
            try {
                val chat = modelless(automaton = true, outbox = CloudOutbox(folder))
                advanceUntilIdle()
                // Its words can't go back over a newer draft: they stay as a failed message.
                chat.send("Look", forward = budget)
                chat.setDraft("Newer")
                chat.send("And this")
                settle { sends.size == 2 }
                assertEquals("$code", listOf("Look", "And this"), words(sends))
            } finally {
                jobs.forEach { it.cancel() }
                folder.deleteRecursively()
            }
        }
    }

    @Test fun `a forward there is no room for says why, stays whole and holds up nothing`() = runTest {
        for (code in listOf("too_many_files", "local_full", "local_uploads_not_a_folder")) {
            val folder = java.nio.file.Files.createTempDirectory("outbox").toFile()
            sends.clear()
            refusal = { if ("forward" in it) 409 to code else null }
            try {
                val chat = modelless(automaton = true, outbox = CloudOutbox(folder))
                advanceUntilIdle()
                chat.send("Look", forward = budget)
                chat.send("And this")
                settle { sends.size == 2 }
                assertEquals(Problem.Said("No."), chat.state.value.alert)
                val failed = chat.state.value.rows.filterIsInstance<ConversationRow.User>().single { it.delivery is Delivery.Failed }
                assertEquals("Look", failed.text)
                assertEquals("u-grace", failed.forwardedFrom!!.authorUserId)
                refusal = { null }
                chat.retrySend(failed.messageId)
                settle { sends.size == 3 }
                assertEquals(sends.first(), sends.last())
            } finally {
                jobs.forEach { it.cancel() }
                folder.deleteRecursively()
            }
        }
    }
}
