package com.slopus.happy.agent

import android.content.Context
import com.slopus.happy.attachments.AttachmentPreview
import kotlinx.coroutines.CompletableDeferred
import com.slopus.happy.connection.*
import com.slopus.happy.ui.conversation.conversationLinkState
import com.slopus.happy.conversation.*
import kotlinx.serialization.json.jsonPrimitive
import java.io.File
import java.net.SocketException
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicInteger
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.auth.ExpoSecureStore
import com.slopus.happy.connection.AccessToken
import com.slopus.happy.connection.AgentConnections
import com.slopus.happy.connection.AgentOrigin
import com.slopus.happy.connection.OAuthCredential
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.conversation.makeConversation
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** Real OAuth, session, SSE, history, draft and send paths with failures at the wire. */
@RunWith(AndroidJUnit4::class)
class CloudRecoveryTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val agent = FakeAgent(AgentClient.json.parseToJsonElement(CloudWire.BOOTSTRAP) as JsonObject)
    private val foreground = MutableStateFlow(true)
    private lateinit var connections: AgentConnections
    private lateinit var id: String

    @Before
    fun setUp(): Unit = runBlocking {
        val secrets = context.getSharedPreferences(AgentConnections.SECRETS_PREFS, Context.MODE_PRIVATE).also { it.edit().clear().commit() }
        val registry = context.getSharedPreferences(AgentConnections.REGISTRY_PREFS, Context.MODE_PRIVATE).also { it.edit().clear().commit() }
        connections = AgentConnections(ExpoSecureStore(secrets, SoftwareKeys(), keychainService = AgentConnections.KEYCHAIN_SERVICE), registry, makeTransport = { agent })
        val origin = AgentOrigin.parse("https://acme.happy-clusters.com")
        val credential = OAuthCredential("jwt", "happy", "https://acme.happy-clusters.com/refresh", "refresh-1", origin.value, userId = Wire.USER)
        id = connections.addServer(origin, credential, AccessToken("access-1", null), fallbackName = "acme").id
        agent.calls.clear()
    }

    @After
    fun tearDown() = scope.cancel()

    private suspend fun <T> eventually(read: () -> T, check: (T) -> Boolean) {
        withTimeout(10_000) { while (!check(read())) kotlinx.coroutines.delay(20) }
    }

    private fun json(text: String) = AgentClient.json.parseToJsonElement(text) as JsonObject


    private val mode = """{"providerId":"codex","modelId":"openai/gpt-5.6-sol","effort":"medium","serviceTier":null,"permissionMode":"auto"}"""
    private val disk = File(context.cacheDir, "recovery-${System.nanoTime()}/catalog.json")
    private val sendProgress = CopyOnWriteArrayList<Boolean>()
    private val sends = CopyOnWriteArrayList<JsonObject>()
    private val tasks = CopyOnWriteArrayList<JsonObject>()
    private val uploads = CopyOnWriteArrayList<String>()
    private val resumeSend = CompletableDeferred<Unit>()
    private val homes = AtomicInteger()
    private val reads = AtomicInteger()
    private val bootstraps = AtomicInteger()
    @Volatile private var historyGate: CompletableDeferred<Unit>? = null
    @Volatile private var homeGate: CompletableDeferred<Unit>? = null
    @Volatile private var loseNextHome = false
    @Volatile private var failRead = false
    @Volatile private var newer = false
    @Volatile private var failKind = "none"
    @Volatile private var posted: String? = null

    private fun ok(s: String) = TransportResponse(200, mapOf("content-type" to "application/json"), s.toByteArray())
    private fun msg(mid: String, text: String) = """{"id":"$mid","role":"user","createdAt":1,"status":"accepted","delivery":"steer","mode":$mode,"runId":null,"content":[{"type":"text","text":"$text"}],"metadata":{}}"""
    private fun run(r: String, m: String) = """{"id":"$r","status":"completed","startedAt":1,"messages":[$m]}"""

    private val testTransport = object : Transport by agent {
        override suspend fun request(
            method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory,
        ): TransportResponse {
            if (path == "/v0/bootstrap/desktop") {
                homes.incrementAndGet()
                homeGate?.await()
                if (loseNextHome) {
                    loseNextHome = false
                    throw SocketException("Connection reset")
                }
            }
            if (method == "POST" && path == "/v0/tasks") {
                tasks += json(body!!.decodeToString())
                if (failKind == "create") throw SocketException("Connection reset")
                return ok("""{"task":{"id":"new","agent":${CloudWire.agent("new-agent", "new")}}}""")
            }
            if (method == "PUT" && path.contains("/attachments/")) {
                uploads += body!!.decodeToString()
                val attachment = path.substringBefore('?').substringAfterLast('/')
                return ok("""{"attachment":{"id":"$attachment"}}""")
            }
            if (path.endsWith("/send")) {
                val request = json(body!!.decodeToString())
                sendProgress += kotlinx.coroutines.currentCoroutineContext()[BodyProgress] != null
                sends += request
                if (path.contains("/at/")) when (failKind) {
                    "acknowledge" -> return ok("""{"message":${msg(request.getValue("id").jsonPrimitive.content, "accepted")}}""")
                    "stall" -> resumeSend.await()
                    "reset" -> throw SocketException("Connection reset")
                    "refused" -> return TransportResponse(400, mapOf("content-type" to "application/json"), """{"error":{"code":"invalid_message"}}""".toByteArray())
                    "unavailable" -> return TransportResponse(503, body = "{}".toByteArray())
                    "lost" -> {
                        posted = request["id"]!!.jsonPrimitive.content
                        throw SocketException("Connection reset")
                    }
                    "mixed" -> when (sends.size) {
                        1 -> throw java.io.EOFException()
                        2 -> throw AgentConnectionException(AgentConnectionException.Reason.Unavailable)
                    }
                }
                return ok("{}")
            }
            if (path.endsWith("/draft")) return ok("{}")
            if (path.endsWith("/bootstrap") && path.contains("/agents/")) {
                bootstraps.incrementAndGet()
                historyGate?.await()
                val name = path.substringBeforeLast('/').substringAfterLast('/')
                return ok("""{"agent":${CloudWire.agent(name, name)},"mode":$mode,"pending":[],"cursor":"c0"}""")
            }
            if (path.startsWith("/v0/agents/") && path.contains("/messages?")) {
                reads.incrementAndGet()
                historyGate?.await()
                if (failRead) throw SocketException("Connection reset")
                val rows = mutableListOf<String>()
                if (!path.contains("after=")) rows += run("r1", msg("m1", "old"))
                if (newer) rows += run("r2", msg("m2", "new"))
                posted?.let { rows += run("r3", msg(it, "accepted")) }
                return ok("""{"runs":[${rows.joinToString(",")}],"hasMore":false,"cursor":"c0"}""")
            }
            return agent.request(method, path, credential, body, headers, category)
        }
    }

    private suspend fun connect(): AgentSession {
        val s = AgentSession(id, connections, disk, foreground, scope, { testTransport })
        assertTrue(s.client.cloud)
        agent.frames.send(Wire.hello("c0"))
        eventually({ s.phase.value }) { it == SyncPhase.Verified }
        return s
    }

    private suspend fun open(s: AgentSession, name: String = "at"): Conversation {
        val c = s.makeConversation(name, null)
        c.start()
        eventually({ c.state.value }) { it.synced && it.rows.isNotEmpty() }
        return c
    }

    private fun Conversation.users() = state.value.rows.filterIsInstance<ConversationRow.User>()
    private suspend fun waitFailure(c: Conversation) = eventually({ c.users() }) { rows -> rows.any { it.delivery is Delivery.Failed } }
    private suspend fun Conversation.commit(text: String) = assertTrue(submit(text, emptyList(), emptyList()))
    private suspend fun drained(s: AgentSession) = eventually({ s.cloudOutbox!!.pending.value }) { it.isEmpty() }

    @Test fun openingHelloJoinsAPreparedReadStillWaitingForBothReplies() = runBlocking {
        val gate = CompletableDeferred<Unit>().also { historyGate = it }
        val s = AgentSession(id, connections, disk, foreground, scope, { testTransport }, openChat = { "at" }, initiallyActive = true)
        val chat = s.makeConversation("at", null).also { it.start() }
        eventually({ chat.state.value }) { it.syncing && reads.get() == 1 && bootstraps.get() == 1 && agent.streamReads.get() >= 2 }
        val before = agent.streamReads.get()
        agent.frames.send(Wire.hello("c0"))
        // The stream has emitted hello. Cross the conversation's lane before releasing the replies.
        eventually({ agent.streamReads.get() }) { it > before }
        chat.restoreSends()
        gate.complete(Unit)
        eventually({ chat.state.value }) { it.synced }
        assertEquals(1, reads.get())
        assertEquals(1, bootstraps.get())
        s.close()
    }

    @Test fun freshOfflineSendsDrainInOrderWithNoSelectedChatWhileHistoryWaits() = runBlocking {
        val s = connect()
        val chat = open(s)
        foreground.value = false
        eventually({ s.phase.value }) { it == SyncPhase.Offline }
        val gate = CompletableDeferred<Unit>().also { historyGate = it }
        chat.commit("one")
        chat.commit("two")
        val ids = s.cloudOutbox!!.pending.value.map { it.id }
        val before = agent.streamCursors.size
        foreground.value = true
        eventually({ agent.streamCursors.size }) { it > before }
        assertTrue(sends.isEmpty())
        agent.frames.send(Wire.hello("c0"))
        eventually({ chat.state.value }) { it.syncing }
        drained(s)
        assertEquals(ids, sends.map { it.getValue("id").jsonPrimitive.content })
        assertEquals(listOf("one", "two"), sends.map { it.getValue("text").jsonPrimitive.content })
        assertEquals(listOf(false, false), sendProgress.toList())
        gate.complete(Unit)
        eventually({ chat.state.value }) { it.synced && !it.syncing }
        assertEquals(listOf("two", "one", "old"), chat.users().map { it.text })
        s.close()
    }

    @Test fun visibleResumeWaitsForVerificationButAnOlderPreloadCannotEraseThePostReply() = runBlocking {
        val s = AgentSession(id, connections, disk, foreground, scope, { testTransport }, openChat = { "at" }, initiallyActive = true)
        agent.frames.send(Wire.hello("c0"))
        eventually({ s.phase.value }) { it == SyncPhase.Verified }
        val chat = open(s)
        foreground.value = false
        eventually({ s.phase.value }) { it == SyncPhase.Offline }
        val history = CompletableDeferred<Unit>().also { historyGate = it }
        val home = CompletableDeferred<Unit>().also { homeGate = it }
        failKind = "acknowledge"
        chat.commit("one")
        val id = s.cloudOutbox!!.pending.value.single().id
        foreground.value = true
        eventually({ reads.get() }) { it == 2 }
        agent.frames.send(Wire.hello("c0", gap = true))
        eventually({ s.phase.value }) { it == SyncPhase.P0Live && homes.get() == 2 }
        assertTrue(sends.isEmpty())
        home.complete(Unit)
        drained(s)
        eventually({ chat.state.value }) { it.syncing }
        assertEquals(id, sends.single().getValue("id").jsonPrimitive.content)
        history.complete(Unit)
        eventually({ chat.state.value }) { it.synced && !it.syncing }
        assertEquals(listOf("accepted", "old"), chat.users().map { it.text })
        assertEquals(3, reads.get()) // The gap invalidated even a preload at the same cursor.
        s.close()
    }

    @Test fun disconnectedPostReconcilesBeforeAnyLaterSendEvenWhenCovered() = runBlocking {
        val s = connect()
        val chat = open(s)
        failKind = "stall"
        chat.commit("already accepted")
        eventually({ sends.size }) { it == 1 }
        posted = sends.single().getValue("id").jsonPrimitive.content
        chat.setObserving(false)
        eventually({ chat.state.value }) { !it.synced }
        foreground.value = false
        eventually({ s.phase.value }) { it == SyncPhase.Offline }
        val history = CompletableDeferred<Unit>().also { historyGate = it }
        failKind = "none"
        chat.commit("second")
        foreground.value = true
        agent.frames.send(Wire.hello("c0"))
        eventually({ reads.get() }) { it == 2 }
        assertEquals(1, sends.size)
        history.complete(Unit)
        drained(s)
        assertEquals(listOf("already accepted", "second"), sends.map { it.getValue("text").jsonPrimitive.content })
        assertTrue(!chat.state.value.synced)
        s.close()
    }

    @Test fun aRestoredQueueReusesItsEarlyReadOnlyAfterHelloProvesCoverage() = runBlocking {
        val first = connect()
        failKind = "stall"
        open(first).commit("restore")
        eventually({ sends.size }) { it == 1 }
        first.close()
        failKind = "none"
        val resumed = AgentSession(id, connections, disk, foreground, scope, { testTransport }, openChat = { "at" }, initiallyActive = true)
        val hold = resumed.conversations.hold("at") { resumed.makeConversation("at", null) }
        eventually({ hold.conversation.state.value }) { it.synced && it.holdsSends }
        assertEquals(1, sends.size)
        assertEquals(2, reads.get())
        agent.frames.send(Wire.hello("c0"))
        drained(resumed)
        assertEquals(2, reads.get())
        assertEquals(2, bootstraps.get())
        assertEquals(listOf(sends.first(), sends.first()), sends.toList())
        hold.release()
        resumed.close()
    }

    @Test fun aPostThatLosesVerificationDuringAuthorizationWaitsForTheNewLink() = runBlocking {
        val s = connect()
        val chat = open(s)
        val atWire = CompletableDeferred<Unit>()
        val release = java.util.concurrent.CountDownLatch(1)
        s.client.observeAsk = { method, path ->
            if (method == "POST" && path.endsWith("/send")) {
                atWire.complete(Unit)
                check(release.await(10, java.util.concurrent.TimeUnit.SECONDS))
            }
        }
        try {
            chat.commit("one")
            withTimeout(10_000) { atWire.await() }
            foreground.value = false
            eventually({ s.phase.value }) { it == SyncPhase.Offline }
        } finally {
            s.client.observeAsk = null
            release.countDown()
        }
        chat.restoreSends() // A turn on the writer's lane after authorization returned.
        assertTrue(sends.isEmpty())
        val id = s.cloudOutbox!!.pending.value.single().id
        foreground.value = true
        agent.frames.send(Wire.hello("c0"))
        drained(s)
        assertEquals(id, sends.single().getValue("id").jsonPrimitive.content)
        s.close()
    }

    @Test fun restartResumesWithoutOpeningTheChat() = runBlocking {
        val session = connect()
        val chat = open(session)
        failKind = "reset"
        chat.setDraft("first")
        chat.commit("first")
        eventually({ sends.size }) { it > 0 }
        session.close()
        val before = sends.size
        failKind = "none"
        val resumed = connect()
        eventually({ sends.size }) { it > before }
        drained(resumed)
        assertEquals(listOf(sends.first()), sends.distinct())
        resumed.close()
    }

    @Test fun aForwardOnItsWaySurvivesARestartWhole() = runBlocking {
        val session = connect()
        val chat = open(session)
        failKind = "reset"
        val forward = com.slopus.happy.messaging.PendingForward.of(com.slopus.happy.messaging.ChannelMessage("m7", "d-grace", 7, "u-grace", "The budget is ready."), public = false)
        assertTrue(chat.submit("", emptyList(), emptyList(), forward = forward))
        eventually({ sends.size }) { it > 0 }
        session.close()
        val before = sends.size
        failKind = "none"
        val resumed = connect()
        eventually({ sends.size }) { it > before }
        drained(resumed)
        assertEquals(listOf(sends.first()), sends.distinct())
        assertEquals("""{"channelId":"d-grace","messageId":"m7"}""", sends.first()["forward"].toString())
        resumed.close()
    }

    @Test fun historyConfirmsLostReplyBeforeAnyReplay() = runBlocking {
        val session = connect()
        val chat = open(session)
        failKind = "lost"
        chat.commit("once")
        eventually({ posted }) { it != null }
        session.close()
        val before = sends.size
        val resumed = connect()
        eventually({ reads.get() }) { it > 1 }
        drained(resumed)
        assertEquals(before, sends.size)
        resumed.close()
    }

    @Test fun terminalFailureSurvivesRestartAndBlocksOnlyItsOwnChat() = runBlocking {
        val session = connect()
        val chat = open(session)
        failKind = "refused"
        chat.commit("first")
        waitFailure(chat)
        chat.commit("second")
        val other = open(session, "other")
        other.commit("other")
        eventually({ sends.size }) { it == 2 }
        assertTrue(sends.last().toString().contains("other"))
        session.close()
        val resumed = connect()
        val hold = resumed.conversations.hold("at") { resumed.makeConversation("at", null) }
        val restored = hold.conversation
        waitFailure(restored)
        failKind = "none"
        restored.retrySend(restored.users().first { it.delivery is Delivery.Failed }.messageId)
        drained(resumed)
        val at = sends.filterNot { it.toString().contains("other") }
        assertEquals(3, at.size)
        assertEquals(at[0], at[1])
        assertTrue(at[2].toString().contains("second"))
        hold.release()
        resumed.close()
    }

    @Test fun anInFlightSendBlocksOnlyItsOwnChat() = runBlocking {
        val s = connect()
        val chat = open(s)
        val other = open(s, "other")
        failKind = "stall"
        chat.commit("first")
        eventually({ sends.size }) { it == 1 }
        chat.commit("second")
        other.commit("independent")
        eventually({ sends.size }) { it == 2 }
        assertEquals("independent", sends.last().getValue("text").jsonPrimitive.content)
        resumeSend.complete(Unit)
        drained(s)
        assertEquals(listOf("first", "independent", "second"), sends.map { it.getValue("text").jsonPrimitive.content })
        s.close()
    }

    @Test fun failedFirstCreationRestoresOriginalIdsTextAndOwnedAttachment() = runBlocking {
        val s = connect()
        failKind = "create"
        val task = NewTask("new", "unused", "new-agent", "mutation")
        val choice = WorkChoice(name = "Start here")
        val chat = s.makeConversation(task.agentId, null, newTask = task, initialChoice = choice)
        chat.start()
        chat.setMode(Mode("codex", "openai/gpt-5.6-sol", "medium", null, "auto"))
        chat.setDraft("my first message")
        eventually({ chat.state.value }) { it.draft == "my first message" && it.mode != null }
        val file = File(context.cacheDir, "upload.txt").apply { writeText("offline bytes") }
        val item = AttachmentPreview(id = "part", uri = file.toURI().toString(), width = 0, height = 0, mimeType = "text/plain", size = file.length(), name = file.name)
        assertTrue(chat.submit("my first message", listOf(item), emptyList()))
        val saved = s.cloudOutbox!!.pending.value.single()
        assertEquals(task, saved.task)
        assertEquals(choice, saved.choice)
        assertTrue(file.delete())
        waitFailure(chat)
        assertTrue(sends.isEmpty())
        s.close()
        failKind = "none"
        val resumed = connect()
        eventually({ sends.size }) { it == 1 }
        drained(resumed)
        assertEquals(1, tasks.distinct().size)
        assertEquals(task.mutationId, tasks.last().getValue("mutationId").jsonPrimitive.content)
        assertEquals(task.agentId, tasks.last().getValue("agentId").jsonPrimitive.content)
        assertEquals(task.taskId, tasks.last().getValue("id").jsonPrimitive.content)
        assertEquals(saved.id, sends.single().getValue("id").jsonPrimitive.content)
        assertEquals("my first message", sends.single().getValue("text").jsonPrimitive.content)
        assertEquals(listOf("offline bytes"), uploads.toList())
        assertTrue(sends.single().toString().contains("upload.txt"))
        eventually({ resumed.cloudOutbox!!.attachment(saved.files.single()).file.exists() }) { !it }
        resumed.close()
    }

    @Test fun removingAnAccountCancelsTheWriterAndWipesItsOutbox() = runBlocking {
        val selected = MutableStateFlow<String?>(id)
        val directory = disk.parentFile!!
        val sessions = AgentSessions(connections, scope, directory, selected, foreground, makeTransport = { testTransport })
        val s = sessions.session(id)!!
        agent.frames.send(Wire.hello("c0"))
        eventually({ s.phase.value }) { it == SyncPhase.Verified }
        failKind = "stall"
        open(s).commit("private")
        eventually({ sends.size }) { it == 1 }
        val journal = sessions.keptFile(id, "outbox")!!
        assertTrue(journal.exists())
        selected.value = null
        eventually({ s.phase.value }) { it == SyncPhase.Offline }
        connections.remove(id)
        eventually({ journal.exists() }) { !it }
        assertEquals(null, sessions.running(id))
        assertEquals(1, sends.size)
    }

    @Test fun eofAndTimeoutRetryOnePayload() = runBlocking {
        val s = connect()
        failKind = "mixed"
        open(s).commit("one")
        drained(s)
        assertEquals(3, sends.size)
        assertEquals(1, sends.distinct().size)
        s.close()
    }

    @Test fun retryAfterResetReusesTheSameIdAndPayload() = runBlocking {
        val s = connect()
        val chat = open(s)
        failKind = "reset"
        chat.commit("retry")
        waitFailure(chat)
        assertEquals(3, sends.size)
        failKind = "none"
        chat.retrySend(chat.users().first { it.delivery is Delivery.Failed }.messageId)
        drained(s)
        assertEquals(4, sends.size)
        assertEquals(1, sends.distinct().size)
        s.close()
    }

    @Test fun aFailedReadKeepsTheCachedRowsStaleUntilAutomaticRecovery() = runBlocking {
        val s = connect()
        val chat = open(s)
        failRead = true
        newer = true
        chat.retryLoad()
        eventually({ chat.state.value }) { it.error != null }
        assertTrue(chat.users().any { it.text == "old" })
        assertEquals(LinkState.Syncing, s.status.value.conversationLinkState(chat.state.value, true))
        failRead = false
        eventually({ chat.users() }) { rows -> rows.any { it.text == "new" } }
        assertEquals(LinkState.Online, s.status.value.conversationLinkState(chat.state.value, true))
        s.close()
    }

    @Test fun repeatedHttpFailuresRecoverWithoutAStreamTransition() = runBlocking {
        val s = connect()
        val chat = open(s)
        failKind = "unavailable"
        chat.commit("retry after backoff")
        waitFailure(chat)
        failKind = "none"
        drained(s)
        assertEquals(4, sends.size)
        assertEquals(1, sends.distinct().size)
        s.close()
    }

    @Test fun unreadableAttachmentLeavesDraftAndQueueUntouched() = runBlocking {
        val s = connect()
        val chat = open(s)
        chat.setDraft("still mine")
        eventually({ chat.state.value.draft }) { it == "still mine" }
        val missing = File(context.cacheDir, "missing.txt").toURI().toString()
        val item = AttachmentPreview(id = "missing", uri = missing, width = 0, height = 0, mimeType = "text/plain", size = 1, name = "missing.txt")
        assertTrue(!chat.submit("still mine", listOf(item), emptyList()))
        assertEquals("still mine", chat.state.value.draft)
        assertTrue(s.cloudOutbox!!.pending.value.isEmpty())
        assertTrue(sends.isEmpty())
        s.close()
    }

    @Test fun aQuickForegroundReturnRevalidatesEvenIfTheFlowConflatedThePause() = runBlocking {
        val s = connect()
        val before = agent.streamCursors.size
        s.backgrounded()
        assertEquals(SyncPhase.Offline, s.phase.value)
        s.foregrounded()
        eventually({ agent.streamCursors.size }) { it > before }
        assertEquals(AgentLinkStatus.Connecting, s.status.value)
        agent.frames.send(Wire.hello("c0"))
        eventually({ s.phase.value }) { it == SyncPhase.Verified }
        s.close()
    }

    @Test fun networkMoveClosesTheDeliveryGateBeforeRedial() = runBlocking {
        val s = connect()
        val before = agent.streamCursors.size
        s.networkMoved()
        assertTrue(s.phase.value != SyncPhase.Verified)
        eventually({ agent.streamCursors.size }) { it > before }
        assertTrue(s.phase.value != SyncPhase.Verified)
        agent.frames.send(Wire.hello("c0"))
        eventually({ s.phase.value }) { it == SyncPhase.Verified }
        s.close()
    }

    @Test fun missedSnapshotOnALiveStreamForcesReplacement() = runBlocking {
        val s = connect()
        val before = agent.streamCursors.size
        loseNextHome = true
        agent.frames.send(Wire.frame("c1", "surface.updated", json("{}")))
        eventually({ agent.streamCursors.size }) { it > before }
        assertEquals(null, agent.streamCursors.last())
        agent.frames.send(Wire.hello("c1"))
        eventually({ s.phase.value }) { it == SyncPhase.Verified }
        assertEquals(3, homes.get())
        s.close()
    }

    @Test fun interruptedGapCannotResumeFromTheUnverifiedCursor() = runBlocking {
        val s = connect()
        val before = agent.streamCursors.size
        agent.bootstrap = json(CloudWire.BOOTSTRAP.replace("\"at\"", "\"fresh\"").replace("c0", "c8"))
        loseNextHome = true
        s.networkReturned()
        eventually({ agent.streamCursors.size }) { it > before }
        agent.frames.send(Wire.hello("c8", gap = true))
        eventually({ agent.streamCursors.size }) { it > before + 1 }
        assertEquals(null, agent.streamCursors.last())
        agent.frames.send(Wire.hello("c8"))
        eventually({ s.phase.value }) { it == SyncPhase.Verified }
        eventually({ s.feed.value.conversations }) { rows -> rows.any { it.agentId == "fresh" } }
        assertEquals(3, homes.get())
        s.close()
    }
}
