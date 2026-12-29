package com.slopus.happy.agent

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.artifacts.ArtifactClient
import com.slopus.happy.auth.ExpoSecureStore
import com.slopus.happy.connection.AgentConnectionCredentials
import com.slopus.happy.connection.AgentConnections
import com.slopus.happy.connection.ByteSource
import com.slopus.happy.connection.LinkState
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.connection.TransportStream
import com.slopus.happy.conversation.NewTask
import com.slopus.happy.conversation.NewWork
import com.slopus.happy.conversation.WorkChoice
import com.slopus.happy.conversation.WorkKind
import com.slopus.happy.documents.DocumentStreamEvent
import com.slopus.happy.ui.conversation.makeConversation
import com.slopus.happy.ui.conversation.conversationLinkState
import com.slopus.happy.ui.conversation.linkState
import com.slopus.happy.testing.SoftwareKeys
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.flow.take
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.runInterruptible
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/** An agent connection's live link: snapshot, journal, reconnect, cache and revocation. */
@RunWith(AndroidJUnit4::class)
class AgentSessionTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val agent = FakeAgent(
        Wire.bootstrap(
            bots = listOf(Wire.bot("b1", "Happy", Wire.agent("ab1"))),
            tasks = listOf(Wire.task("t1", "Fix login", Wire.agent("at1"))),
            memberships = listOf(Wire.membership("t1", "1")),
        ),
    )
    private val cacheDir = File(context.cacheDir, "agent-session-test")
    private val open = MutableStateFlow<String?>(null)
    private val foreground = MutableStateFlow(true)
    private val time = java.util.concurrent.atomic.AtomicLong(1_000)
    private lateinit var connections: AgentConnections
    private lateinit var id: String

    @Before
    fun setUp(): Unit = runBlocking {
        cacheDir.deleteRecursively()
        val secrets = context.getSharedPreferences(AgentConnections.SECRETS_PREFS, Context.MODE_PRIVATE).also { it.edit().clear().commit() }
        val registry = context.getSharedPreferences(AgentConnections.REGISTRY_PREFS, Context.MODE_PRIVATE).also { it.edit().clear().commit() }
        connections = AgentConnections(ExpoSecureStore(secrets, SoftwareKeys(), keychainService = AgentConnections.KEYCHAIN_SERVICE), registry, makeTransport = { agent })
        id = connections.add(AgentConnectionCredentials("addr", 24781, "dv1", "token"), "Mac").id
        agent.calls.clear()
        open.value = id
    }

    @After
    fun tearDown() = scope.cancel()

    private fun sessions(transport: (AgentConnectionCredentials) -> Transport = { agent }) =
        AgentSessions(connections, scope, cacheDir, open, foreground, makeTransport = transport, clock = { time.get() })

    private suspend fun <T> eventually(read: () -> T, check: (T) -> Boolean) {
        withTimeout(10_000) { while (!check(read())) kotlinx.coroutines.delay(20) }
    }

    /**
     * A daemon draining to restart says so on the stream: the headers say
     * restarting through the drop as the old process goes, and the new
     * process's hello clears it. Another process's `daemon.draining`,
     * replayed from a journal kept across a restart, doesn't bring it back.
     */
    @Test
    fun aDrainingDaemonIsRestartingUntilANewProcessSaysHello() = runBlocking {
        val session = sessions().session(id)!!
        agent.frames.send(Wire.hello("c0"))
        eventually({ session.phase.value }) { it == SyncPhase.Verified }
        assertFalse(session.draining.value)
        agent.frames.send(Wire.frame("c1", "daemon.draining", buildJsonObject { put("daemonId", "d1"); put("draining", true) }))
        eventually({ session.draining.value }) { it }
        assertEquals(LinkState.Restarting, session.status.value.linkState(syncing = false, network = true, draining = session.draining.value))
        assertEquals(LinkState.WaitingForNetwork, session.status.value.linkState(syncing = false, network = false, draining = true))
        // The old process goes: the stream drops and is opened again, still restarting.
        var dropped = agent.frames
        agent.frames = Channel(Channel.UNLIMITED)
        dropped.close()
        eventually({ agent.streamCursors.size }) { it == 2 }
        assertTrue("said through the reconnect", session.draining.value)
        assertEquals(LinkState.Restarting, session.status.value.linkState(syncing = false, network = true, draining = session.draining.value))
        // A new process says hello, not draining.
        agent.frames.send("event: hello\ndata: {\"cursor\":\"c1\",\"gap\":false,\"resumed\":true,\"daemonId\":\"d2\",\"draining\":false}\n\n")
        eventually({ session.draining.value }) { !it }
        agent.frames.send(Wire.frame("c2", "daemon.draining", buildJsonObject { put("daemonId", "d1"); put("draining", true) }))
        agent.frames.send(Wire.frame("c3", "agent.updated", Wire.updated("agentId", "at1", "01", "02", buildJsonObject { put("status", "thinking") })))
        eventually({ session.catalog.value.cursor }) { it == "c3" }
        assertFalse("an older process's drain, replayed", session.draining.value)
        // A hello that says it is draining.
        dropped = agent.frames
        agent.frames = Channel(Channel.UNLIMITED)
        dropped.close()
        eventually({ agent.streamCursors.size }) { it == 3 }
        agent.frames.send("event: hello\ndata: {\"cursor\":\"c3\",\"gap\":false,\"resumed\":true,\"daemonId\":\"d2\",\"draining\":true}\n\n")
        eventually({ session.draining.value }) { it }
    }

    /** The person wrote in a chat elsewhere: the server's private event names it, and its push alerts go. */
    @Test
    fun pushNotificationClearedTakesAwayThatChatsAlerts() = runBlocking {
        val cleared = java.util.concurrent.CopyOnWriteArrayList<Triple<String, String, List<String>>>()
        val session = AgentSessions(connections, scope, cacheDir, open, foreground, clearPushes = { c, a, ids -> cleared += Triple(c, a, ids) }, makeTransport = { agent }).session(id)!!
        agent.frames.send(Wire.hello("c0"))
        eventually({ session.phase.value }) { it == SyncPhase.Verified }
        agent.frames.send(Wire.frame("c1", "push.notification.cleared", buildJsonObject {
            put("agentId", "at1")
            put("notificationIds", kotlinx.serialization.json.buildJsonArray { add(kotlinx.serialization.json.JsonPrimitive("n1")); add(kotlinx.serialization.json.JsonPrimitive("n2")) })
        }))
        eventually({ cleared.toList() }) { it.isNotEmpty() }
        assertEquals(listOf(Triple(id, "at1", listOf("n1", "n2"))), cleared.toList())
    }

    @Test
    fun cursorResumesBeforeThirtySecondsAndStartsFreshAtThirtySeconds() = runBlocking {
        val session = sessions().session(id)!!
        agent.frames.send(Wire.hello("c0"))
        agent.frames.send(Wire.frame("c1", "agent.updated", Wire.updated("agentId", "at1", "01", "02", buildJsonObject { put("status", "thinking") })))
        eventually({ session.catalog.value.cursor }) { it == "c1" }
        time.set(30_999)
        var dropped = agent.frames
        agent.frames = Channel(Channel.UNLIMITED)
        dropped.close()
        eventually({ agent.streamCursors.size }) { it == 2 }
        assertEquals(listOf(null, "c1"), agent.streamCursors.toList())
        assertEquals(1, agent.calls.count { it == "GET /v0/bootstrap/desktop" })
        agent.frames.send(Wire.hello("c1"))
        eventually({ session.phase.value }) { it == SyncPhase.Verified }
        time.set(60_999)
        dropped = agent.frames
        agent.frames = Channel(Channel.UNLIMITED)
        dropped.close()
        eventually({ agent.streamCursors.size }) { it == 3 }
        eventually({ agent.calls.count { it == "GET /v0/bootstrap/desktop" } }) { it == 2 }
        assertEquals(listOf(null, "c1", null), agent.streamCursors.toList())
    }

    @Test
    fun aFailedFreshBootstrapCannotBecomeResumableJustBecauseHelloArrived() = runBlocking {
        val reads = java.util.concurrent.atomic.AtomicInteger()
        val secondRead = CompletableDeferred<Unit>()
        val failRead = CompletableDeferred<Unit>()
        val session = sessions { object : Transport by agent {
            override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                if (path == "/v0/bootstrap/desktop" && reads.incrementAndGet() == 2) {
                    secondRead.complete(Unit)
                    failRead.await()
                    throw java.io.IOException("bootstrap interrupted")
                }
                return agent.request(method, path, credential, body, headers, category)
            }
        } }.session(id)!!
        agent.frames.send(Wire.hello("c0"))
        eventually({ session.phase.value }) { it == SyncPhase.Verified }
        time.set(31_000)
        val dropped = agent.frames
        agent.frames = Channel(Channel.UNLIMITED)
        dropped.close()
        secondRead.await()
        agent.frames.send(Wire.hello("c0"))
        eventually({ session.phase.value }) { it == SyncPhase.P0Live }
        agent.frames = Channel(Channel.UNLIMITED)
        failRead.complete(Unit)
        eventually({ agent.streamCursors.size }) { it == 3 }
        eventually({ reads.get() }) { it == 3 }
        assertEquals(listOf(null, null, null), agent.streamCursors.toList())
    }

    @Test
    fun aHeartbeatRenewsTheResumeWindowAndFreshHelloDoesNotReadBootstrapTwice() = runBlocking {
        val session = sessions().session(id)!!
        agent.frames.send(Wire.hello("c0", gap = true))
        eventually({ session.phase.value }) { it == SyncPhase.Verified }
        assertEquals(1, agent.calls.count { it == "GET /v0/bootstrap/desktop" })
        eventually({ agent.streamReads.get() }) { it == 3 }
        time.set(25_000)
        agent.frames.send(": heartbeat\n\n")
        eventually({ agent.streamReads.get() }) { it == 4 }
        time.set(54_999)
        val dropped = agent.frames
        agent.frames = Channel(Channel.UNLIMITED)
        dropped.close()
        eventually({ agent.streamCursors.size }) { it == 2 }
        assertEquals(listOf(null, "c0"), agent.streamCursors.toList())
        assertEquals(1, agent.calls.count { it == "GET /v0/bootstrap/desktop" })
    }

    @Test
    fun bootstrapHealthAndTeammatesAreSharedWithoutExtraReadsOnConnectOrReconnect() = runBlocking {
        val health = buildJsonObject {
            put("ready", true); put("version", buildJsonObject { put("protocol", 30) })
            put("capabilities", buildJsonObject { put("feed", true); put("search", true); put("collaborativeDocuments", true); put("dailyUsage", true); put("userEnvironment", true) })
        }
        agent.bootstrap = agent.bootstrap.with("health", health).with("feedUnread", 0).with("teammates", kotlinx.serialization.json.JsonArray(listOf(buildJsonObject { put("id", "u2"); put("name", "Ann") })))
        agent.resources["/v0/feed?limit=50"] = AgentClient.json.parseToJsonElement("""{"items":[],"unread":0,"hasMore":false}""") as kotlinx.serialization.json.JsonObject
        val session = sessions().session(id)!!
        agent.frames.send(Wire.hello("c0"))
        eventually({ session.feedLibrary.state.value.loaded }) { it }
        assertEquals(mapOf("u2" to "Ann"), session.team.names(setOf("u2", "unknown")))
        assertTrue(session.client.search)
        assertTrue(com.slopus.happy.documents.DocumentRoutes.collaborativeDocuments(session.client))
        val dropped = agent.frames
        agent.frames = Channel(Channel.UNLIMITED)
        dropped.close()
        eventually({ agent.streamCursors.size }) { it == 2 }
        agent.frames.send(Wire.hello("c0"))
        eventually({ session.phase.value }) { it == SyncPhase.Verified }
        assertEquals(0, agent.calls.count { it == "GET /v0/health" || it == "GET /v0/config" || it.startsWith("GET /v0/users?") })
        assertEquals(2, agent.calls.count { it == "STREAM /v0/events/stream" })
    }

    @Test
    fun bootstrapWithoutHealthOrNodeVerifiesWithCapabilitiesOffAndKeepsIdentity() = runBlocking {
        agent.bootstrap = kotlinx.serialization.json.JsonObject(agent.bootstrap - "health" - "config")
        val session = sessions().session(id)!!
        agent.frames.send(Wire.hello("c0"))
        eventually({ session.phase.value }) { it == SyncPhase.Verified }
        assertEquals("Studio", connections.accounts.value.single().name)
        assertFalse(session.client.search)
        assertEquals(0, agent.calls.count { it == "GET /v0/health" || it == "GET /v0/config" })
        assertFalse(com.slopus.happy.documents.DocumentRoutes.collaborativeDocuments(session.client))
        assertEquals(1, agent.calls.count { it == "GET /v0/health" })
    }

    @Test
    fun connectWarmsTwoOrdinaryConnectionsAndChatUsesBothAtVerification(): Unit = runBlocking {
        val pool = com.slopus.happy.connection.IdleFlows()
        val warmed = CompletableDeferred<Unit>()
        val releaseStreamHead = CompletableDeferred<Unit>()
        val homeStarted = CompletableDeferred<Unit>()
        val releaseHome = CompletableDeferred<Unit>()
        val releaseChat = java.util.concurrent.CountDownLatch(1)
        val used = java.util.concurrent.ConcurrentHashMap.newKeySet<Int>()
        val opened = java.util.concurrent.atomic.AtomicInteger()
        val streamAsked = java.util.concurrent.atomic.AtomicBoolean()
        val warms = java.util.concurrent.atomic.AtomicInteger()
        val manager = sessions { object : Transport by agent {
            override suspend fun stream(path: String, credential: String, headers: Map<String, String>, silenceMillis: Long): TransportStream {
                streamAsked.set(true)
                releaseStreamHead.await()
                return agent.stream(path, credential, headers, silenceMillis)
            }
            override suspend fun warm(count: Int) {
                if (warms.get() == 0) assertFalse(streamAsked.get()) else assertTrue(streamAsked.get())
                assertEquals(2, count)
                pool.warm(count) {
                    val number = opened.incrementAndGet()
                    object : com.slopus.happy.connection.HttpFlow {
                        val input = java.util.concurrent.LinkedBlockingQueue<ByteArray>()
                        override fun read(maximumBytes: Int, timeoutMillis: Long): ByteArray {
                            if (maximumBytes > 1) releaseChat.await()
                            return input.take()
                        }
                        override fun write(bytes: ByteArray, timeoutMillis: Long) {
                            assertEquals(5_000L, timeoutMillis)
                            used += number
                            val path = bytes.toString(Charsets.UTF_8)
                            val body = if (path.contains("/bootstrap")) """{"agent":{"id":"at1","status":"idle"},"pending":[],"cursor":"c0"}""" else """{"runs":[],"hasMore":false,"cursor":"c0"}"""
                            input.put("HTTP/1.1 200 OK\r\nContent-Length: ${body.toByteArray().size}\r\n\r\n$body".toByteArray())
                        }
                        override fun close() { input.offer(ByteArray(0)) }
                        override fun abort() = close()
                    }
                }
                warms.incrementAndGet()
                warmed.complete(Unit)
            }
            override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                if (path == "/v0/bootstrap/desktop") { homeStarted.complete(Unit); releaseHome.await() }
                if (path.startsWith("/v0/agents/at1/")) {
                    val head = com.slopus.happy.connection.TailcatHttp.requestHead(method, path, 24781, credential, body, headers, close = false)
                    return com.slopus.happy.connection.exchangeHttp(pool, method, head, body, 35_000) { error("chat must reuse warmed flows") }
                }
                return agent.request(method, path, credential, body, headers, category)
            }
            override suspend fun close() { pool.shut(); agent.close() }
        } }
        try {
            val session = manager.session(id)!!
            // The first warm starts before the stream; later connects still warm after handoff.
            withTimeout(10_000) { warmed.await() }
            releaseStreamHead.complete(Unit)
            withTimeout(10_000) { homeStarted.await() }
            assertEquals(2, pool.count)
            assertEquals(2, opened.get())
            assertTrue(agent.calls.none { it.contains("/v0/artifacts") || it.contains("/v0/git/watch") })
            // Navigation shares the verification boundary, before its secondary child is launched.
            manager.setOpenChat(id, "at1")
            agent.frames.send(Wire.hello("c0"))
            releaseHome.complete(Unit)
            eventually({ session.phase.value }) { it == SyncPhase.Verified }
            eventually({ used.size }) { it == 2 }
            assertEquals(0, pool.count)
            releaseChat.countDown()
            session.ChatReader("at1").take()!!
            assertEquals(2, pool.count)
            assertEquals(2, opened.get())
            // Reconnect with both flows idle. A chat left open immediately takes
            // them for its restored reads, racing the reconnect's warm request.
            manager.setOpenChat(null, null)
            val old = agent.frames
            agent.frames = Channel(Channel.UNLIMITED)
            old.close()
            eventually({ warms.get() }) { it == 2 }
            assertEquals(2, pool.count)
            assertEquals(2, opened.get())
        } finally { releaseChat.countDown(); pool.shut() }
    }

    @Test
    fun activeRunWarmsBeforeCacheRestoreWithoutWaitingForWarmCompletionAndReconnectStillWarms(): Unit = runBlocking {
        val cache = File(cacheDir, "early-warm.json").also {
            it.parentFile!!.mkdirs()
            it.writeText(AgentClient.json.encodeToString(AgentCatalog.serializer(), AgentCatalog(loaded = true, cursor = "kept")))
        }
        val active = MutableSharedFlow<Boolean>(replay = 1)
        val releaseWarm = CompletableDeferred<Unit>()
        val releaseHead = CompletableDeferred<Unit>()
        val handoffs = java.util.concurrent.CopyOnWriteArrayList<String>()
        val cacheAtWarm = java.util.concurrent.CopyOnWriteArrayList<Boolean>()
        val events = java.util.concurrent.CopyOnWriteArrayList<String>()
        val warms = java.util.concurrent.atomic.AtomicInteger()
        val session = AgentSession(id, connections, cache, active, scope, makeTransport = { object : Transport by agent {
            override suspend fun warm(count: Int) {
                events += "warm $count"
                warms.incrementAndGet()
                releaseWarm.await()
            }
            override suspend fun stream(path: String, credential: String, headers: Map<String, String>, silenceMillis: Long): TransportStream {
                events += "stream"
                releaseHead.await()
                return agent.stream(path, credential, headers, silenceMillis)
            }
        } })
        session.client.observeAsk = { method, path ->
            handoffs += "$method $path"
            if (method == "WARM") cacheAtWarm += session.catalog.value.loaded
        }
        active.emit(true)
        eventually({ session.catalog.value.loaded }) { it }
        eventually({ handoffs.toList() }) { "STREAM /v0/events/stream" in it }
        assertEquals("warm 2", events.first())
        assertEquals(listOf(false), cacheAtWarm.toList())
        assertEquals(listOf("WARM 2", "STREAM /v0/events/stream"), handoffs.toList())
        assertFalse(releaseWarm.isCompleted)
        assertTrue(agent.calls.isEmpty())
        releaseHead.complete(Unit)
        agent.frames.send(Wire.hello("c0"))
        eventually({ session.phase.value }) { it == SyncPhase.Verified }
        assertEquals(1, warms.get())
        releaseWarm.complete(Unit)
        handoffs.clear()
        val old = agent.frames
        agent.frames = Channel(Channel.UNLIMITED)
        old.close()
        eventually({ warms.get() }) { it == 2 }
        val nextStream = handoffs.indexOf("STREAM /v0/events/stream")
        val nextWarm = handoffs.indexOf("WARM 2")
        assertTrue(handoffs.toString(), nextStream >= 0 && nextWarm > nextStream)
    }

    private suspend fun assertNoInitialWarm(front: Boolean, selected: Boolean) {
        File(cacheDir, "$id.json").also {
            it.parentFile!!.mkdirs()
            it.writeText(AgentClient.json.encodeToString(AgentCatalog.serializer(), AgentCatalog(loaded = true)))
        }
        foreground.value = front
        open.value = if (selected) id else null
        val warms = java.util.concurrent.atomic.AtomicInteger()
        val session = sessions { object : Transport by agent {
            override suspend fun warm(count: Int) { warms.incrementAndGet() }
        } }.session(id)!!
        eventually({ session.catalog.value.loaded }) { it }
        assertEquals(0, warms.get())
        assertTrue(agent.streamCursors.isEmpty())
    }

    @Test fun inactiveAccountRestoresCacheWithoutWarming(): Unit = runBlocking { assertNoInitialWarm(front = true, selected = false) }

    @Test fun backgroundAccountRestoresCacheWithoutWarming(): Unit = runBlocking { assertNoInitialWarm(front = false, selected = true) }

    @Test
    fun anEarlyWarmFailureStillRestoresAndConnects(): Unit = runBlocking {
        val warms = java.util.concurrent.atomic.AtomicInteger()
        val session = sessions { object : Transport by agent {
            override suspend fun warm(count: Int) {
                warms.incrementAndGet()
                throw java.io.IOException("warm failed")
            }
        } }.session(id)!!
        agent.frames.send(Wire.hello("c0"))
        eventually({ session.phase.value }) { it == SyncPhase.Verified }
        assertTrue(session.catalog.value.loaded)
        assertEquals(1, warms.get())
    }

    @Test
    fun backgroundCancelsAnEarlyWarmStillInFlight(): Unit = runBlocking {
        val started = CompletableDeferred<Unit>()
        val cancelled = CompletableDeferred<Unit>()
        sessions { object : Transport by agent {
            override suspend fun warm(count: Int) {
                started.complete(Unit)
                try { kotlinx.coroutines.awaitCancellation() }
                finally { cancelled.complete(Unit) }
            }
        } }.session(id)!!
        withTimeout(10_000) { started.await() }
        foreground.value = false
        withTimeout(10_000) { cancelled.await() }
    }

    @Test
    fun secondaryStagesAreOrderedAndWaitForChatReadsAtEveryBoundary(): Unit = runBlocking {
        agent.bootstrap = agent.bootstrap.with("health", buildJsonObject {
            put("ready", true); put("version", buildJsonObject { put("protocol", 30) })
            put("capabilities", buildJsonObject { put("feed", true) })
        }).with("feedUnread", 0)
        val homeStarted = CompletableDeferred<Unit>()
        val releaseHome = CompletableDeferred<Unit>()
        val outboxStarted = CompletableDeferred<Unit>()
        val releaseOutbox = CompletableDeferred<Unit>()
        val stages = listOf("GET /v0/feed?limit=50", "GET /v0/artifacts?limit=100", "POST /v0/git/watch")
        val stageStarted = stages.map { CompletableDeferred<Unit>() }
        val stageEnded = stages.map { CompletableDeferred<Unit>() }
        val releaseStage = stages.map { CompletableDeferred<Unit>() }
        val chatStarted = stages.map { CompletableDeferred<Unit>() }
        val releaseChat = stages.map { CompletableDeferred<Unit>() }
        val chatRequests = java.util.concurrent.atomic.AtomicIntegerArray(stages.size)
        val activeChats = java.util.concurrent.atomic.AtomicInteger()
        val activeStages = java.util.concurrent.atomic.AtomicInteger()
        val initialFeed = java.util.concurrent.atomic.AtomicBoolean(true)
        val asked = java.util.concurrent.CopyOnWriteArrayList<String>()
        val violations = java.util.concurrent.CopyOnWriteArrayList<String>()
        val manager = sessions { object : Transport by agent {
            override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                fun answer(text: String) = TransportResponse(200, body = text.toByteArray())
                if (path == "/v0/bootstrap/desktop") { homeStarted.complete(Unit); releaseHome.await() }
                if (path == "/outbox-probe") { outboxStarted.complete(Unit); releaseOutbox.await(); return answer("{}") }
                // Open documents link at hello independently of the automatic stages.
                if (path == "/v0/artifacts/d1/document/state") return answer("""{"seq":0,"update":"AAA=","stateVector":"AA=="}""")
                if (path == "/v0/artifacts/d1/document/subscribe") return answer("""{"seq":0}""")
                if (path.startsWith("/v0/agents/read")) {
                    val index = path.substringAfter("/v0/agents/read").substringBefore('/').toInt()
                    activeChats.incrementAndGet()
                    if (chatRequests.incrementAndGet(index) == 2) chatStarted[index].complete(Unit)
                    try {
                        releaseChat[index].await()
                        return answer(if (path.endsWith("/bootstrap")) """{"agent":{"id":"read$index","status":"idle"},"pending":[]}""" else """{"runs":[],"hasMore":false}""")
                    } finally { activeChats.decrementAndGet() }
                }
                val key = "$method $path"
                // First availability has its own initial page; the later automatic refresh is staged.
                if (key == stages.first() && initialFeed.compareAndSet(true, false)) return answer("""{"items":[],"unread":0,"hasMore":false}""")
                val index = stages.indexOf(key)
                if (index >= 0) {
                    asked += key
                    if (activeStages.incrementAndGet() != 1) violations += "overlapping P2: $key"
                    if (activeChats.get() != 0) violations += "P2 during chat: $key"
                    stageStarted[index].complete(Unit)
                    try {
                        releaseStage[index].await()
                        return when (index) {
                            0 -> answer("""{"items":[],"unread":0,"hasMore":false}""")
                            1 -> answer("""{"artifacts":[],"nextPageCursor":null}""")
                            2 -> answer("""{"snapshots":{}}""")
                            else -> answer("""{"seq":0}""")
                        }
                    } finally { activeStages.decrementAndGet(); stageEnded[index].complete(Unit) }
                }
                return agent.request(method, path, credential, body, headers, category)
            }
        } }
        val session = manager.session(id)!!
        withTimeout(10_000) { homeStarted.await() }
        session.intents.handle(setOf("probe")) { session.client.send("POST", "/outbox-probe") }
        session.intents.enqueue("probe", "one")
        val document = async { session.documents.document("d1").start() }
        // Navigation and the verified transition share this boundary; the hint records the pending reads synchronously.
        manager.setOpenChat(id, "read0")
        agent.frames.send("event: hello\ndata: {\"cursor\":\"c0\",\"gap\":false,\"resumed\":true,\"daemonId\":\"d1\",\"streamId\":\"st1\"}\n\n")
        releaseHome.complete(Unit)
        eventually({ session.phase.value }) { it == SyncPhase.Verified }
        withTimeout(10_000) { chatStarted[0].await(); outboxStarted.await() }
        assertTrue(asked.toString(), asked.isEmpty())
        releaseChat[0].complete(Unit)
        for (index in stages.indices) {
            withTimeout(10_000) { stageStarted[index].await() }
            if (index < stages.lastIndex) {
                manager.setOpenChat(id, "read${index + 1}")
                withTimeout(10_000) { chatStarted[index + 1].await() }
            }
            releaseStage[index].complete(Unit)
            withTimeout(10_000) { stageEnded[index].await() }
            if (index < stages.lastIndex) releaseChat[index + 1].complete(Unit)
        }
        withTimeout(10_000) { document.await() }
        assertEquals(stages, asked.toList())
        assertTrue(violations.toString(), violations.isEmpty())
        releaseOutbox.complete(Unit)
    }

    @Test
    fun homeHoldsSecondaryReadsUntilBootstrapIsVerified() = runBlocking {
        val requested = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        val seen = java.util.concurrent.CopyOnWriteArrayList<String>()
        val session = sessions { object : Transport by agent {
            override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                seen += "$method $path"
                if (path == "/v0/bootstrap/desktop") { requested.complete(Unit); release.await() }
                return agent.request(method, path, credential, body, headers, category)
            }
        } }.session(id)!!
        requested.await()
        session.markRead("at1")
        agent.frames.send(Wire.hello("c0"))
        eventually({ session.phase.value }) { it == SyncPhase.P0Live }
        assertEquals(listOf("STREAM /v0/events/stream"), agent.calls.toList())
        assertEquals(AgentLinkStatus.Connected, session.status.value)
        assertEquals(listOf("GET /v0/bootstrap/desktop"), seen.toList())
        release.complete(Unit)
        eventually({ session.phase.value }) { it == SyncPhase.Verified }
        eventually({ agent.calls.toList() }) { "GET /v0/artifacts?limit=100" in it && "POST /v0/git/watch" in it }
        assertEquals(1, agent.calls.count { it == "GET /v0/artifacts?limit=100" })
        assertEquals(listOf("STREAM /v0/events/stream", "GET /v0/bootstrap/desktop"), agent.calls.take(2))
    }

    /**
     * No bot is made from the phone for now (Kirill), on a Happy Agent
     * daemon whose bots carry no kind too: new work is a task, with no Task
     * | Bot choice, whatever was kept.
     */
    @Test
    fun newWorkIsATaskWhereTheDaemonsBotsCarryNoKind() = runBlocking {
        val session = sessions().session(id)!!
        eventually({ session.catalog.value.loaded }) { it }
        assertTrue(session.catalog.value.bots.isNotEmpty())
        assertFalse(session.makesBots)
        val conversation = session.makeConversation("a9", null, newTask = NewTask("t9", "w9", "a9", "m9"), initialChoice = WorkChoice(WorkKind.Bot, "Kept"))
        try {
            assertEquals(NewWork(WorkChoice(), bots = false), conversation.state.value.newWork)
        } finally { conversation.close() }
    }

    @Test
    fun restoredChatGoesBetweenStreamAndHomeAndAdoptsHistoryOnce() = runBlocking {
        agent.resources["/v0/agents/at1/bootstrap"] = AgentClient.json.parseToJsonElement("""{"agent":{"id":"at1","workspaceId":"wat1","status":"idle","title":"Fix login"},"pending":[],"cursor":"c0"}""") as kotlinx.serialization.json.JsonObject
        agent.resources["/v0/agents/at1/messages?limit=100&omitToolData=true"] = AgentClient.json.parseToJsonElement("""{"runs":[],"hasMore":false,"cursor":"c0"}""") as kotlinx.serialization.json.JsonObject
        val manager = sessions()
        manager.setOpenChat(id, "at1")
        val session = manager.session(id)!!
        eventually({ session.catalog.value.loaded }) { it }
        val conversation = session.makeConversation("at1", null)
        try {
            conversation.start()
            eventually({ conversation.state.value.synced }) { it }
            assertEquals(setOf("STREAM /v0/events/stream", "GET /v0/agents/at1/bootstrap", "GET /v0/agents/at1/messages?limit=100&omitToolData=true", "GET /v0/bootstrap/desktop"), agent.calls.toSet())
            agent.frames.send(Wire.hello("c0"))
            eventually({ session.phase.value }) { it == SyncPhase.Verified }
            eventually({ agent.calls.toList() }) { "GET /v0/artifacts?limit=100" in it }
            assertEquals("Fix login", conversation.state.value.title)
            assertEquals(1, agent.calls.count { "/messages?" in it })
            assertEquals(1, agent.calls.count { it == "GET /v0/agents/at1/bootstrap" })
            assertEquals(0, agent.calls.count { it == "GET /v0/config" })
        } finally { conversation.close() }
    }

    @Test
    fun aLateChatHintStartsWhileHomeIsStillReadingAndIsAdoptedOnce() = runBlocking {
        agent.resources["/v0/agents/at1/bootstrap"] = AgentClient.json.parseToJsonElement("""{"agent":{"id":"at1","status":"idle"},"pending":[]}""") as kotlinx.serialization.json.JsonObject
        agent.resources["/v0/agents/at1/messages?limit=100&omitToolData=true"] = AgentClient.json.parseToJsonElement("""{"runs":[],"hasMore":false}""") as kotlinx.serialization.json.JsonObject
        val homeStarted = CompletableDeferred<Unit>()
        val releaseHome = CompletableDeferred<Unit>()
        val manager = sessions { object : Transport by agent {
            override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                if (path == "/v0/bootstrap/desktop") { homeStarted.complete(Unit); releaseHome.await() }
                return agent.request(method, path, credential, body, headers, category)
            }
        } }
        val session = manager.session(id)!!
        homeStarted.await()
        manager.setOpenChat(id, "at1")
        eventually({ agent.calls.count { "/messages?" in it } }) { it == 1 }
        assertFalse(session.catalog.value.loaded)
        val conversation = session.makeConversation("at1", null)
        try {
            conversation.start()
            eventually({ conversation.state.value.synced }) { it }
            assertEquals(1, agent.calls.count { "/messages?" in it })
            releaseHome.complete(Unit)
            eventually({ session.catalog.value.loaded }) { it }
            assertEquals(1, agent.calls.count { it == "GET /v0/bootstrap/desktop" })
        } finally { conversation.close() }
    }

    @Test
    fun coldHomeRequestsStreamBeforeBootstrapAndUsesBootstrapIdentity() = runBlocking {
        val session = sessions().session(id)!!
        eventually({ session.catalog.value.loaded }) { it }
        assertEquals(listOf("STREAM /v0/events/stream", "GET /v0/bootstrap/desktop"), agent.calls.toList())
        assertEquals("Studio", connections.accounts.value.single().name)
        assertEquals(0, agent.calls.count { it == "GET /v0/health" || it == "GET /v0/config" || it == "GET /v0/node/avatar" })
    }

    @Test
    fun artifactFilesUseOnlyTheSelectedConnectionsCredential() = runBlocking {
        foreground.value = false
        open.value = null
        val other = connections.add(AgentConnectionCredentials("other-addr", 24781, "dv2", "other-token"), "Other").id
        val seen = mutableListOf<Triple<String, String, String>>()
        val sessions = sessions { credentials ->
            object : Transport by agent {
                override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                    seen += Triple(credentials.address, credential, path)
                    return TransportResponse(200, body = byteArrayOf(1, 2, 3))
                }
            }
        }
        ArtifactClient(sessions.session(other)!!.client).file("r1", 2, "images/plot #1.png")
        assertEquals(listOf(Triple("other-addr", "other-token", "/v0/artifacts/r1/versions/2/files/images/plot%20%231.png")), seen)
        seen.clear()
        ArtifactClient(sessions.session(id)!!.client).file("r1", 2, "report.md")
        assertEquals(listOf(Triple("addr", "token", "/v0/artifacts/r1/versions/2/files/report.md")), seen)
    }

    @Test
    fun liveDocumentFramesGoToTheirDocumentNeverTheJournal() = runBlocking {
        val session = sessions().session(id)!!
        val subscribed = CompletableDeferred<Unit>()
        val heard = async {
            withTimeout(10_000) {
                session.documents.streams.events("d1")
                    .onEach { if (it is DocumentStreamEvent.Connected) subscribed.complete(Unit) }
                    .take(2).toList()
            }
        }
        val journal = mutableListOf<String>()
        val listening = launch(start = kotlinx.coroutines.CoroutineStart.UNDISPATCHED) {
            session.events.collect { journal += it.type }
        }
        agent.frames.send("event: hello\ndata: {\"cursor\":\"c0\",\"gap\":false,\"resumed\":true,\"daemonId\":\"d1\",\"streamId\":\"st1\"}\n\n")
        eventually({ session.documents.streams.current }) { it == "st1" }
        // Seeing the stream's id does not mean callbackFlow's collector has registered yet.
        withTimeout(10_000) { subscribed.await() }
        agent.frames.send("event: document.update\ndata: {\"surfaceId\":\"d1\",\"seq\":3,\"update\":\"AAA=\"}\n\n")
        agent.frames.send(Wire.frame("c1", "agent.updated", Wire.updated("agentId", "at1", "01", "02", buildJsonObject { put("status", "thinking") })))
        val events = heard.await()
        assertEquals(DocumentStreamEvent.Connected("st1"), events[0])
        assertEquals(3, (events[1] as DocumentStreamEvent.Update).frame.seq)
        eventually({ journal.toList() }) { "agent.updated" in it }
        listening.cancel()
        assertFalse("A document frame never reaches the journal", "document.update" in journal)
        assertEquals("c1", session.catalog.value.cursor)
    }

    @Test
    fun theSnapshotThenTheJournalKeepHomeCurrent() = runBlocking {
        val session = sessions().session(id)!!
        agent.frames.send(Wire.hello("c0"))
        eventually({ session.status.value }) { it == AgentLinkStatus.Connected }
        assertEquals(listOf("ab1", "at1"), session.feed.first { it.loaded }.conversations.map { it.agentId })
        assertNull(agent.streamCursors.single())

        agent.frames.send(Wire.frame("c1", "agent.updated", Wire.updated("agentId", "at1", "01", "02", buildJsonObject { put("status", "thinking") })))
        eventually({ session.feed.value.conversations.single { it.agentId == "at1" } }) { it.working }
        assertEquals("c1", session.catalog.value.cursor)
        assertTrue(session.agent("at1").first()!!.working)
    }

    @Test
    fun aDroppedStreamResumesFromTheLastCursor() = runBlocking {
        val session = sessions().session(id)!!
        agent.frames.send(Wire.hello("c0"))
        agent.frames.send(Wire.frame("c1", "agent.updated", Wire.updated("agentId", "at1", "01", "02", buildJsonObject { put("status", "thinking") })))
        eventually({ session.catalog.value.cursor }) { it == "c1" }
        val dropped = agent.frames
        agent.frames = Channel(Channel.UNLIMITED)
        dropped.close()
        eventually({ agent.streamCursors.size }) { it == 2 }
        assertEquals("c1", agent.streamCursors[1])
        // One snapshot read only: a resumed stream needs none.
        assertEquals(1, agent.calls.count { it == "GET /v0/bootstrap/desktop" })
    }

    @Test
    fun signInRequiredStopsAnOpenStreamAndSigningInResumesIt() = runBlocking {
        val session = sessions().session(id)!!
        agent.frames.send(Wire.hello("c0"))
        // A resume cursor is usable after bootstrap verification, later than stream hello.
        eventually({ session.phase.value }) { it == SyncPhase.Verified }
        // A refused refresh elsewhere (git watch, a request) while the stream stays open.
        connections.update(id) { it.copy(signInRequired = true) }
        eventually({ session.status.value }) { it == AgentLinkStatus.SignInRequired }
        agent.frames = Channel(Channel.UNLIMITED)
        connections.update(id) { it.copy(signInRequired = false) }
        eventually({ agent.streamCursors.size }) { it == 2 }
        assertEquals("c0", agent.streamCursors[1])
        assertEquals(1, agent.calls.count { it == "GET /v0/bootstrap/desktop" })
    }

    @Test
    fun signingInAfterRevocationDuringInitialBootstrapStartsFreshAndVerifies() = runBlocking {
        val reads = java.util.concurrent.atomic.AtomicInteger()
        val firstRead = CompletableDeferred<Unit>()
        val session = sessions { object : Transport by agent {
            override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                if (path == "/v0/bootstrap/desktop" && reads.incrementAndGet() == 1) {
                    firstRead.complete(Unit)
                    kotlinx.coroutines.awaitCancellation()
                }
                return agent.request(method, path, credential, body, headers, category)
            }
        } }.session(id)!!
        firstRead.await()
        agent.frames.send(Wire.hello("c0"))
        eventually({ session.phase.value }) { it == SyncPhase.P0Live }
        assertEquals(AgentLinkStatus.Connected, session.status.value)
        connections.update(id) { it.copy(signInRequired = true) }
        eventually({ session.status.value }) { it == AgentLinkStatus.SignInRequired }
        agent.frames = Channel(Channel.UNLIMITED)
        connections.update(id) { it.copy(signInRequired = false) }
        eventually({ agent.streamCursors.size }) { it == 2 }
        assertEquals(listOf(null, null), agent.streamCursors.toList())
        agent.frames.send(Wire.hello("c0"))
        eventually({ session.phase.value }) { it == SyncPhase.Verified }
        assertEquals(2, reads.get())
        assertEquals("c0", session.catalog.value.cursor)
    }

    /** A stream whose reads block their thread, as Tailcat's do: going to the background stops it at once, and coming back opens another. */
    @Test
    fun theBackgroundStopsALinkWhoseReadsBlock() = runBlocking {
        val chunks = java.util.concurrent.LinkedBlockingQueue<String>()
        val streams = java.util.concurrent.atomic.AtomicInteger()
        val stopped = CompletableDeferred<Unit>()
        val session = sessions {
            object : Transport by agent {
                override suspend fun stream(path: String, credential: String, headers: Map<String, String>, silenceMillis: Long): TransportStream {
                    streams.incrementAndGet()
                    var headSent = false
                    return TransportStream.open(object : ByteSource {
                        override suspend fun read(): ByteArray = try {
                            runInterruptible(Dispatchers.IO) {
                                if (headSent) chunks.take().toByteArray().let { "${it.size.toString(16)}\r\n".toByteArray() + it + "\r\n".toByteArray() }
                                else "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ntransfer-encoding: chunked\r\n\r\n".toByteArray().also { headSent = true }
                            }
                        } catch (e: kotlinx.coroutines.CancellationException) {
                            stopped.complete(Unit)
                            throw e
                        }

                        override fun close() {}
                    })
                }
            }
        }.session(id)!!
        chunks.put(Wire.hello("c0"))
        eventually({ session.status.value }) { it == AgentLinkStatus.Connected }
        foreground.value = false
        withTimeout(2_000) { stopped.await() }
        foreground.value = true
        eventually({ streams.get() }) { it == 2 }
    }

    @Test
    fun aGapReadsTheSnapshotAgain(): Unit = runBlocking {
        val session = sessions().session(id)!!
        agent.frames.send(Wire.hello("c0"))
        eventually({ session.phase.value }) { it == SyncPhase.Verified }
        agent.bootstrap = Wire.bootstrap(bots = listOf(Wire.bot("b2", "Other", Wire.agent("ab2"))), cursor = "c7")
        agent.frames.send(Wire.hello("c7", gap = true))
        eventually({ session.feed.value.conversations.map { it.agentId } }) { it == listOf("ab2") }
    }

    @Test
    fun homeUpdatingClearsAtVerifiedWhileSecondaryReadsRemainPending(): Unit = runBlocking {
        val homeStarted = CompletableDeferred<Unit>()
        val releaseHome = CompletableDeferred<Unit>()
        val resourceStarted = CompletableDeferred<Unit>()
        val releaseSecondary = CompletableDeferred<Unit>()
        agent.resources["/v0/agents/at1"] = buildJsonObject { put("agent", Wire.agent("at1", version = "03")) }
        val session = sessions { object : Transport by agent {
            override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                when (path) {
                    "/v0/bootstrap/desktop" -> { homeStarted.complete(Unit); releaseHome.await() }
                    "/v0/artifacts?limit=100" -> releaseSecondary.await()
                    "/v0/agents/at1" -> { resourceStarted.complete(Unit); releaseSecondary.await() }
                }
                return agent.request(method, path, credential, body, headers, category)
            }
        } }.session(id)!!
        withTimeout(10_000) { homeStarted.await() }
        eventually({ session.homeUpdating.value }) { it }
        assertEquals(LinkState.Connecting, session.status.value.linkState(session.homeUpdating.value, network = true))
        agent.frames.send(Wire.hello("c0"))
        eventually({ session.phase.value }) { it == SyncPhase.P0Live }
        assertEquals(LinkState.Syncing, session.status.value.linkState(session.homeUpdating.value, network = true))
        releaseHome.complete(Unit)
        eventually({ session.phase.value }) { it == SyncPhase.Verified }
        eventually({ session.homeUpdating.value }) { !it }
        // A broken resource version chain catches up in the background after home's P0.
        agent.frames.send(Wire.frame("c1", "agent.updated", Wire.updated("agentId", "at1", "missing", "03", buildJsonObject { put("status", "thinking") })))
        withTimeout(10_000) { resourceStarted.await() }
        eventually({ session.isSyncing.value }) { it }
        assertEquals(LinkState.Online, session.status.value.linkState(session.homeUpdating.value, network = true))
        releaseSecondary.complete(Unit)
    }

    @Test
    fun chatUpdatingClearsWithHistoryWhileHomeAndP2RemainPending(): Unit = runBlocking {
        // The chat's read covers the stream's start, so its hello asks for no second read that could still be running at the end.
        agent.resources["/v0/agents/at1/bootstrap"] = AgentClient.json.parseToJsonElement("""{"agent":{"id":"at1","status":"idle"},"pending":[],"cursor":"c0"}""") as kotlinx.serialization.json.JsonObject
        agent.resources["/v0/agents/at1/messages?limit=100&omitToolData=true"] = AgentClient.json.parseToJsonElement("""{"runs":[],"hasMore":false,"cursor":"c0"}""") as kotlinx.serialization.json.JsonObject
        val homeStarted = CompletableDeferred<Unit>()
        val releaseHome = CompletableDeferred<Unit>()
        val messagesStarted = CompletableDeferred<Unit>()
        val releaseMessages = CompletableDeferred<Unit>()
        val p2Started = CompletableDeferred<Unit>()
        val releaseP2 = CompletableDeferred<Unit>()
        val manager = sessions { object : Transport by agent {
            override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                when (path) {
                    "/v0/bootstrap/desktop" -> { homeStarted.complete(Unit); releaseHome.await() }
                    "/v0/agents/at1/messages?limit=100&omitToolData=true" -> { messagesStarted.complete(Unit); releaseMessages.await() }
                    "/v0/artifacts?limit=100" -> { p2Started.complete(Unit); releaseP2.await() }
                }
                return agent.request(method, path, credential, body, headers, category)
            }
        } }
        val session = manager.session(id)!!
        withTimeout(10_000) { homeStarted.await() }
        manager.setOpenChat(id, "at1")
        withTimeout(10_000) { messagesStarted.await() }
        val conversation = session.makeConversation("at1", null)
        try {
            conversation.start()
            eventually({ conversation.state.value.syncing }) { it }
            assertEquals(LinkState.Connecting, session.status.value.conversationLinkState(conversation.state.value, network = true))
            agent.frames.send(Wire.hello("c0"))
            eventually({ session.phase.value }) { it == SyncPhase.P0Live }
            assertEquals(LinkState.Syncing, session.status.value.conversationLinkState(conversation.state.value, network = true))
            releaseMessages.complete(Unit)
            eventually({ conversation.state.value.synced }) { it }
            assertTrue(session.isSyncing.value)
            assertEquals(LinkState.Online, session.status.value.conversationLinkState(conversation.state.value, network = true))
            assertFalse(p2Started.isCompleted)
            releaseHome.complete(Unit)
            eventually({ session.phase.value }) { it == SyncPhase.Verified }
            withTimeout(10_000) { p2Started.await() }
            assertEquals(LinkState.Online, session.status.value.conversationLinkState(conversation.state.value, network = true))
        } finally {
            releaseHome.complete(Unit)
            releaseMessages.complete(Unit)
            releaseP2.complete(Unit)
            conversation.close()
        }
    }

    @Test
    fun bootstrapAndGapReadsStaySyncingUntilTheirResponsesArrive() = runBlocking {
        var gate = CompletableDeferred<Unit>()
        val session = sessions {
            object : Transport by agent {
                override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                    if (path == "/v0/bootstrap/desktop") gate.await()
                    return agent.request(method, path, credential, body, headers)
                }
            }
        }.session(id)!!
        eventually({ session.isSyncing.value }) { it }
        assertFalse(session.feed.value.loaded)
        gate.complete(Unit)
        agent.frames.send(Wire.hello("c0"))
        eventually({ session.status.value }) { it == AgentLinkStatus.Connected }
        eventually({ session.isSyncing.value }) { !it }

        gate = CompletableDeferred()
        agent.frames.send(Wire.hello("c7", gap = true))
        eventually({ session.isSyncing.value }) { it }
        assertEquals(AgentLinkStatus.Connected, session.status.value)
        gate.complete(Unit)
        eventually({ session.isSyncing.value }) { !it }
    }

    @Test
    fun theCatalogIsCachedForOfflineHome() = runBlocking {
        val first = sessions().session(id)!!
        eventually({ first.feed.value.loaded }) { it }
        eventually({ File(cacheDir, "$id.json").exists() }) { it }
        first.close()
        open.value = null
        val offline = sessions { error("no network") }.session(id)!!
        // Read off the main thread, so it comes a moment after the session is made.
        eventually({ offline.feed.value.conversations.map { it.agentId } }) { it == listOf("ab1", "at1") }
    }

    @Test
    fun aColdProcessReadsTheSnapshotDespiteItsKeptCursor() = runBlocking {
        val first = sessions().session(id)!!
        agent.frames.send(Wire.hello("c0"))
        agent.frames.send(Wire.frame("c1", "agent.updated", Wire.updated("agentId", "at1", "01", "02", buildJsonObject { put("status", "thinking") })))
        eventually({ first.catalog.value.cursor }) { it == "c1" }
        eventually({ File(cacheDir, "$id.json").takeIf { it.exists() }?.readText().orEmpty() }) { "\"c1\"" in it }
        first.close()
        agent.calls.clear()
        agent.streamCursors.clear()
        agent.frames = Channel(Channel.UNLIMITED)

        val again = sessions().session(id)!!
        eventually({ agent.streamCursors.size }) { it == 1 }
        assertNull(agent.streamCursors.single())
        eventually({ agent.calls.count { it == "GET /v0/bootstrap/desktop" } }) { it == 1 }
        agent.frames.send(Wire.hello("c9", gap = true))
        eventually({ again.phase.value }) { it == SyncPhase.Verified }
        assertEquals(1, agent.calls.count { it == "GET /v0/bootstrap/desktop" })
    }

    @Test
    fun goingBehindAndComingBackDoesNotReadTheSnapshotAgain() = runBlocking {
        val session = sessions().session(id)!!
        agent.frames.send(Wire.hello("c0"))
        eventually({ session.phase.value }) { it == SyncPhase.Verified }
        assertEquals(1, agent.calls.count { it == "GET /v0/bootstrap/desktop" })
        foreground.value = false
        agent.frames.close()
        agent.frames = Channel(Channel.UNLIMITED)
        kotlinx.coroutines.delay(100)
        foreground.value = true
        eventually({ agent.streamCursors.size }) { it == 2 }
        assertEquals("c0", agent.streamCursors[1])
        assertEquals(1, agent.calls.count { it == "GET /v0/bootstrap/desktop" })
    }

    /**
     * Pipelines follow the person's Pipelines plugin (happy-cluster API.md,
     * "Feature plugins"): what is available is read once health says the
     * server has feature plugins, uninstalling elsewhere hides home's row
     * live through the event, and the next connect reads it again.
     */
    @Test
    fun pipelinesFollowTheFeaturePluginLive() = runBlocking {
        fun features(available: Boolean) = buildJsonObject {
            put("features", kotlinx.serialization.json.JsonArray(listOf(buildJsonObject { put("id", "pipelines"); put("available", available) })))
        }
        agent.bootstrap = agent.bootstrap.with("health", buildJsonObject {
            put("ready", true); put("version", buildJsonObject { put("protocol", 30) })
            put("capabilities", buildJsonObject { put("pipelines", true); put("features", true) })
        })
        agent.resources["/v0/features"] = features(true)
        val session = sessions().session(id)!!
        agent.frames.send(Wire.hello("c0"))
        eventually({ agent.calls.count { it == "GET /v0/features" } }) { it == 1 }
        eventually({ AgentFeedRow.Pipelines in session.feed.value.rows }) { it }
        agent.frames.send(Wire.frame("c1", Feature.UPDATED, features(false)))
        eventually({ AgentFeedRow.Pipelines in session.feed.value.rows }) { !it }
        assertTrue(session.pipelinesTurnedOff.value)
        assertEquals(1, agent.calls.count { it == "GET /v0/features" })
        // Installed again elsewhere while the stream was down: the next connect reads it.
        agent.resources["/v0/features"] = features(true)
        val dropped = agent.frames
        agent.frames = Channel(Channel.UNLIMITED)
        dropped.close()
        eventually({ agent.streamCursors.size }) { it == 2 }
        agent.frames.send(Wire.hello("c1"))
        eventually({ AgentFeedRow.Pipelines in session.feed.value.rows }) { it }
        assertEquals(2, agent.calls.count { it == "GET /v0/features" })
    }

    /** A server whose health doesn't say `capabilities.features` has every feature available, and is never asked. */
    @Test
    fun withoutFeaturePluginsPipelinesAreAlwaysAvailable() = runBlocking {
        agent.bootstrap = agent.bootstrap.with("health", buildJsonObject {
            put("ready", true); put("version", buildJsonObject { put("protocol", 30) })
            put("capabilities", buildJsonObject { put("pipelines", true) })
        })
        val session = sessions().session(id)!!
        agent.frames.send(Wire.hello("c0"))
        eventually({ AgentFeedRow.Pipelines in session.feed.value.rows }) { it }
        agent.frames.send(Wire.frame("c1", Feature.UPDATED, buildJsonObject {
            put("features", kotlinx.serialization.json.JsonArray(listOf(buildJsonObject { put("id", "pipelines"); put("available", false) })))
        }))
        agent.frames.send(Wire.frame("c2", "agent.updated", Wire.updated("agentId", "at1", "01", "02", buildJsonObject { put("status", "thinking") })))
        eventually({ session.catalog.value.cursor }) { it == "c2" }
        assertTrue(AgentFeedRow.Pipelines in session.feed.value.rows)
        assertFalse(session.pipelinesTurnedOff.value)
        assertEquals(0, agent.calls.count { it == "GET /v0/features" })
    }

    @Test
    fun aClosedConnectionOrBackgroundAppHoldsNoLink() = runBlocking {
        foreground.value = false
        val session = AgentSession(id, connections, null, foreground, scope, { agent })
        kotlinx.coroutines.delay(300)
        assertTrue(agent.calls.isEmpty())
        foreground.value = true
        eventually({ agent.calls.contains("STREAM /v0/events/stream") }) { it }
        eventually({ session.feed.value.conversations }) { it.isNotEmpty() }
    }

    @Test
    fun periodicIdentityRefreshStopsInBackgroundAndOnDisposal() = runBlocking {
        val discoveryScope = CoroutineScope(SupervisorJob(scope.coroutineContext[kotlinx.coroutines.Job]) + Dispatchers.Default)
        open.value = null
        val opened = java.util.concurrent.atomic.AtomicInteger()
        val closed = java.util.concurrent.atomic.AtomicInteger()
        AgentSessions(connections, discoveryScope, null, open, foreground, identityRefreshMillis = 25) {
            opened.incrementAndGet()
            object : Transport by agent { override suspend fun close() { closed.incrementAndGet() } }
        }
        eventually({ agent.calls.count { it == "GET /v0/config" } }) { it >= 2 }
        assertEquals(1, opened.get())
        assertEquals(0, closed.get())
        assertFalse(agent.calls.any { it.startsWith("STREAM") || it.contains("bootstrap") })
        foreground.value = false
        kotlinx.coroutines.delay(100)
        val background = agent.calls.count { it == "GET /v0/config" }
        kotlinx.coroutines.delay(100)
        assertEquals(background, agent.calls.count { it == "GET /v0/config" })
        assertEquals(1, closed.get())
        foreground.value = true
        eventually({ agent.calls.count { it == "GET /v0/config" } }) { it > background }
        discoveryScope.coroutineContext[kotlinx.coroutines.Job]!!.cancel()
        discoveryScope.coroutineContext[kotlinx.coroutines.Job]!!.join()
        val disposed = agent.calls.count { it == "GET /v0/config" }
        kotlinx.coroutines.delay(100)
        assertEquals(disposed, agent.calls.count { it == "GET /v0/config" })
        assertEquals(opened.get(), closed.get())
    }

    @Test
    fun discoveryDoesNotSendAvatarEtagForMissingPicture() = runBlocking {
        foreground.value = false
        open.value = null
        val missing = File(cacheDir, "does-not-exist.png")
        connections.update(id) { it.copy(avatarFile = missing.path, avatarETag = "stale") }
        val headersSeen = CompletableDeferred<Map<String, String>>()
        AgentSessions(connections, scope, null, open, foreground, identityRefreshMillis = 25) {
            object : Transport by agent {
                override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse = when (path) {
                    "/v0/config" -> TransportResponse(200, body = """{"config":{"node":{"name":"Mac","avatar":{"thumbhash":"hash"}}}}""".toByteArray())
                    "/v0/node/avatar" -> { headersSeen.complete(headers); TransportResponse(404) }
                    else -> agent.request(method, path, credential, body, headers)
                }
            }
        }
        foreground.value = true
        assertFalse(withTimeout(5_000) { headersSeen.await() }.containsKey("If-None-Match"))
    }

    @Test
    fun foregroundDiscoveryRefreshesUnselectedAccountsAndDoesNotCancelHealthyStream() = runBlocking {
        val other = connections.add(AgentConnectionCredentials("other", 24781, "other-device", "other-token"), "Other")
        val failRefresh = java.util.concurrent.atomic.AtomicBoolean(false)
        val otherConfigs = java.util.concurrent.atomic.AtomicInteger()
        val failures = java.util.concurrent.atomic.AtomicInteger()
        val manager = AgentSessions(connections, scope, null, open, foreground, identityRefreshMillis = 25) { credentials ->
            object : Transport by agent {
                override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                    if (path == "/v0/config" && credentials.deviceId == "other-device") {
                        otherConfigs.incrementAndGet()
                        if (failRefresh.get()) {
                            failures.incrementAndGet()
                            throw com.slopus.happy.connection.AgentConnectionException(com.slopus.happy.connection.AgentConnectionException.Reason.Unavailable)
                        }
                        return TransportResponse(200, body = """{"config":{"api":{"publicUrl":"https://other.example"}}}""".toByteArray())
                    }
                    return agent.request(method, path, credential, body, headers)
                }
            }
        }
        val session = manager.session(id)!!
        agent.frames.send(Wire.hello("c0"))
        eventually({ session.status.value }) { it == AgentLinkStatus.Connected }
        eventually({ otherConfigs.get() }) { it >= 2 }
        assertEquals("https://other.example", connections.credentials(other.id)!!.publicUrl)
        failRefresh.set(true)
        eventually({ failures.get() }) { it >= 3 }
        assertEquals(AgentLinkStatus.Connected, session.status.value)
        assertEquals(1, agent.calls.count { it == "STREAM /v0/events/stream" })
        failRefresh.set(false)
        val before = otherConfigs.get()
        eventually({ otherConfigs.get() }) { it > before }
    }

    @Test
    fun httpsRequestDeadlinesAllowSessionReconnectAndSettingsRetry() = runBlocking {
        val certificate = okhttp3.tls.HeldCertificate.Builder().commonName("localhost").addSubjectAlternativeName("localhost").build()
        val serverKeys = okhttp3.tls.HandshakeCertificates.Builder().heldCertificate(certificate).build()
        val clientRoots = okhttp3.tls.HandshakeCertificates.Builder().addTrustedCertificate(certificate.certificate).build()
        mockwebserver3.MockWebServer().apply {
            useHttps(serverKeys.sslSocketFactory())
            protocols = listOf(okhttp3.Protocol.HTTP_1_1)
            start()
        }.use { server ->
            val https = com.slopus.happy.connection.HttpsTransport(com.slopus.happy.connection.AgentOrigin.parse("https://localhost:${server.port}"), clientRoots.sslSocketFactory(), requestTimeoutMillis = 1_000)
            val bootstraps = java.util.concurrent.atomic.AtomicInteger()
            val settings = java.util.concurrent.atomic.AtomicInteger()
            val path = "/v0/user-settings/${DesktopSettings.PROJECTS_VISIBILITY}"
            server.enqueue(mockwebserver3.MockResponse.Builder().headersDelay(3, java.util.concurrent.TimeUnit.SECONDS).body("late").build())
            val session = AgentSession(id, connections, null, foreground, scope, { object : Transport by agent {
                override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                    if ((path == "/v0/bootstrap/desktop" && bootstraps.incrementAndGet() == 1) ||
                        (method == "PUT" && path.startsWith("/v0/user-settings/") && settings.incrementAndGet() == 1)) {
                        return https.request(method, path, credential, body, headers)
                    }
                    return agent.request(method, path, credential, body, headers)
                }
                override suspend fun stream(path: String, credential: String, headers: Map<String, String>, silenceMillis: Long): TransportStream {
                    agent.frames.trySend(Wire.hello("c0"))
                    return agent.stream(path, credential, headers, silenceMillis)
                }
            } })
            try {
                eventually({ session.phase.value }) { it == SyncPhase.Verified }
                assertTrue(bootstraps.get() >= 2)
                agent.resources[path] = buildJsonObject { put("setting", Wire.projectsHidden(true, "v1")) }
                server.enqueue(mockwebserver3.MockResponse.Builder().headersDelay(3, java.util.concurrent.TimeUnit.SECONDS).body("late").build())
                session.setProjectsHidden(true)
                eventually({ settings.get() }) { it >= 2 }
                eventually({ session.catalog.value.pendingSettings }) { it.isEmpty() }
                // The collector remains alive for a later, distinct change.
                agent.resources[path] = buildJsonObject { put("setting", Wire.projectsHidden(false, "v2")) }
                session.setProjectsHidden(false)
                eventually({ settings.get() }) { it >= 3 }
                eventually({ session.catalog.value.pendingSettings }) { it.isEmpty() }
                assertEquals(AgentLinkStatus.Connected, session.status.value)
            } finally { session.close(); https.close() }
        }
    }

    @Test
    fun aComputerThatDoesNotAnswerIsConnectingUntilItDoes() = runBlocking {
        assertConnectingWhileDown(id)
    }

    @Test
    fun aServerThatDoesNotAnswerIsConnectingUntilItDoes() = runBlocking {
        // Happy Cloud's server, or a team's.
        val origin = com.slopus.happy.connection.AgentOrigin.parse("https://acme.happy.example")
        val credential = com.slopus.happy.connection.OAuthCredential("jwt", "happy", "https://acme.happy.example/refresh", "refresh-1", origin.value, userId = "u1")
        assertConnectingWhileDown(connections.addServer(origin, credential, com.slopus.happy.connection.AccessToken("access-1", null), fallbackName = "acme").id)
    }

    /** No link is ever offline: asked again and again while [connection] doesn't answer, before it ever has and after a drop, it says connecting throughout. */
    private suspend fun assertConnectingWhileDown(connection: String) {
        val down = java.util.concurrent.atomic.AtomicBoolean(true)
        val asked = java.util.concurrent.atomic.AtomicInteger()
        val session = AgentSession(connection, connections, null, foreground, scope, { object : Transport by agent {
            override suspend fun stream(path: String, credential: String, headers: Map<String, String>, silenceMillis: Long): TransportStream {
                if (down.get()) { asked.incrementAndGet(); throw java.io.IOException("no answer") }
                return agent.stream(path, credential, headers, silenceMillis)
            }
            override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                if (down.get()) {
                    asked.incrementAndGet()
                    throw java.io.IOException("no answer")
                }
                return agent.request(method, path, credential, body, headers)
            }
        } })
        val seen = java.util.Collections.synchronizedList(mutableListOf<AgentLinkStatus>())
        val watching = scope.launch { session.status.collect { seen += it } }
        try {
            eventually({ asked.get() }) { it >= 3 }
            assertEquals(listOf(AgentLinkStatus.Connecting), seen.toList().distinct())
            down.set(false)
            agent.frames.send(Wire.hello("c0"))
            eventually({ session.status.value }) { it == AgentLinkStatus.Connected }
            seen.clear()
            down.set(true)
            val again = asked.get()
            val dropped = agent.frames
            agent.frames = Channel(Channel.UNLIMITED)
            dropped.close()
            eventually({ asked.get() }) { it >= again + 2 }
            assertEquals(listOf(AgentLinkStatus.Connecting), seen.toList().dropWhile { it == AgentLinkStatus.Connected }.distinct())
        } finally {
            watching.cancel()
            session.close()
        }
    }

    @Test
    fun theNetworkBackALinkNotLiveStartsOverAtOnce() = runBlocking {
        // The first try went out with no network and hangs; the backoff after it would be seconds more.
        val streams = java.util.concurrent.atomic.AtomicInteger()
        val session = AgentSession(id, connections, null, foreground, scope, { object : Transport by agent {
            override suspend fun stream(path: String, credential: String, headers: Map<String, String>, silenceMillis: Long): TransportStream {
                if (streams.incrementAndGet() == 1) kotlinx.coroutines.awaitCancellation()
                return agent.stream(path, credential, headers, silenceMillis)
            }
        } })
        try {
            eventually({ streams.get() }) { it == 1 }
            agent.frames.send(Wire.hello("c0"))
            session.networkReturned()
            eventually({ session.status.value }) { it == AgentLinkStatus.Connected }
            // Live, a return changes nothing: the link isn't asked for again.
            val asked = streams.get()
            session.networkReturned()
            kotlinx.coroutines.delay(200)
            assertEquals(AgentLinkStatus.Connected, session.status.value)
            assertEquals(asked, streams.get())
        } finally { session.close() }
    }

    @Test
    fun aLinkNotRunningIsLeftAloneByANetworkReturn() = runBlocking {
        foreground.value = false
        val session = AgentSession(id, connections, null, foreground, scope, { agent })
        try {
            kotlinx.coroutines.delay(200)
            session.networkReturned()
            kotlinx.coroutines.delay(200)
            assertTrue(agent.calls.none { it.endsWith("/v0/health") })
        } finally { session.close() }
    }

    @Test
    fun v2EndpointRemovalKeepsConnectingWithoutTailcat() = runBlocking {
        val credentials = AgentConnectionCredentials("https://agent.example", 443, "v2device", "token", "https://agent.example", false)
        val account = connections.add(credentials, "V2")
        val session = AgentSession(account.id, connections, null, foreground, scope, { value ->
            if (value.publicUrl == null) {
                com.slopus.happy.connection.agentTransport(value.address, value.port, null, value.tailcatAvailable != false).also {
                    assertFalse(it is com.slopus.happy.connection.TailcatTransport)
                }
            } else object : Transport by agent {
                override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse =
                    if (path == "/v0/bootstrap/desktop") TransportResponse(200, body = """{"config":{"api":{"publicUrl":null}}}""".toByteArray())
                    else agent.request(method, path, credential, body, headers)
            }
        })
        kotlinx.coroutines.withTimeout(5_000) {
            while (connections.credentials(account.id).let { it?.tailcatAvailable != false || it.publicUrl != null }) kotlinx.coroutines.delay(20)
        }
        // The endpoint gone is no reason to stop: asked again, it is connecting.
        assertEquals(AgentLinkStatus.Connecting, session.status.value)
        session.close()
    }

    @Test
    fun aRevokedPhoneStopsAndIsMarked(): Unit = runBlocking {
        agent.revoked = true
        val session = sessions().session(id)!!
        eventually({ session.status.value }) { it == AgentLinkStatus.Revoked }
        eventually({ connections.accounts.value.single().revoked }) { it }
    }

    @Test
    fun aRemovedConnectionHasNoSession() = runBlocking {
        val sessions = sessions()
        assertTrue(sessions.session(id) != null)
        connections.remove(id)
        assertNull(sessions.session(id))
    }

    @Test
    fun aTaskMadeInAChatIsListedAtOnce(): Unit = runBlocking {
        val session = sessions().session(id)!!
        eventually({ session.feed.value.loaded }) { it }
        session.upsertTask(Wire.task("t9", "New Task", Wire.agent("at9")))
        eventually({ session.feed.value.conversations.map { it.agentId } }) { "at9" in it }
    }

    /**
     * Viewers ride the stream its hello names: what is viewed goes to
     * `PUT /v0/viewers/streams/:streamId`, and `viewers.updated` frames land
     * on the answer.
     */
    @Test
    fun viewersFollowTheStreamItsHelloNames(): Unit = runBlocking {
        val chat = com.slopus.happy.viewers.ViewerTarget.agent("at1")
        agent.resources["/v0/viewers/streams/st1"] = kotlinx.serialization.json.Json.parseToJsonElement(
            """{"targets":[{"target":{"type":"agent","id":"at1"},"viewers":[{"userId":"kirill","here":true,"lastSeenAt":5000}]}]}""",
        ) as kotlinx.serialization.json.JsonObject
        val session = sessions().session(id)!!
        agent.frames.send("event: hello\ndata: {\"cursor\":\"c0\",\"gap\":false,\"resumed\":false,\"daemonId\":\"d1\",\"streamId\":\"st1\"}\n\n")
        eventually({ session.phase.value }) { it == SyncPhase.Verified }
        val viewing = scope.launch { session.viewers.view(chat) }
        eventually({ session.viewers.lists.value[chat] }) { it == listOf(com.slopus.happy.viewers.Viewer("kirill", true, 5_000)) }
        assertEquals(com.slopus.happy.viewers.ViewersAvailability.Served, session.viewers.availability.value)
        assertTrue(agent.calls.contains("PUT /v0/viewers/streams/st1"))
        agent.frames.send("event: viewers.updated\ndata: {\"target\":{\"type\":\"agent\",\"id\":\"at1\"},\"viewer\":{\"userId\":\"kirill\",\"here\":false,\"lastSeenAt\":6000}}\n\n")
        eventually({ session.viewers.lists.value[chat] }) { it == listOf(com.slopus.happy.viewers.Viewer("kirill", false, 6_000)) }
        viewing.cancel()
    }

    /** A computer without viewers (standalone, older) answers 404: the slot stays hidden and nothing more is asked. */
    @Test
    fun aComputerWithoutViewersIsAskedOnce(): Unit = runBlocking {
        val session = sessions().session(id)!!
        agent.frames.send("event: hello\ndata: {\"cursor\":\"c0\",\"gap\":false,\"resumed\":false,\"daemonId\":\"d1\",\"streamId\":\"st1\"}\n\n")
        eventually({ session.phase.value }) { it == SyncPhase.Verified }
        val viewing = scope.launch { session.viewers.view(com.slopus.happy.viewers.ViewerTarget.surface("s1")) }
        eventually({ session.viewers.availability.value }) { it == com.slopus.happy.viewers.ViewersAvailability.Refused }
        val more = scope.launch { session.viewers.view(com.slopus.happy.viewers.ViewerTarget.surface("s2")) }
        kotlinx.coroutines.delay(800)
        assertEquals(1, agent.calls.count { it.startsWith("PUT /v0/viewers/") })
        viewing.cancel(); more.cancel()
    }

    /** A session whose `POST /v0/surfaces/:id/leave` waits for [gate], then answers [status] with [error]. */
    private fun leavingSession(gate: CompletableDeferred<Unit>, status: Int, error: String? = null, bodies: MutableList<String> = mutableListOf()): AgentSession {
        agent.bootstrap = Wire.bootstrap(
            bots = listOf(Wire.bot("b1", "Happy", Wire.agent("ab1"))),
            surfaces = listOf(Wire.surface("s1", "Groceries", "todo"), Wire.surface("s2", "Plan", "document", mapOf(Wire.USER to "2"))),
        )
        return sessions {
            object : Transport by agent {
                override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                    if (!path.endsWith("/leave")) return agent.request(method, path, credential, body, headers)
                    agent.calls += "$method $path"
                    bodies += body?.decodeToString().orEmpty()
                    gate.await()
                    val text = if (status in 200..299) "{}" else "{\"error\":${error?.let { "\"$it\"" } ?: "null"},\"code\":\"refused\"}"
                    return TransportResponse(status, mapOf("content-type" to "application/json"), text.toByteArray())
                }
            }
        }.session(id)!!
    }

    /** The Surfaces the person is in, as the phone holds them, what is on its way included. */
    private fun surfaces(session: AgentSession) = session.surfaces.value.let { catalog -> catalog.surfaces.filter(catalog::joined) }.map { it.id }

    @Test
    fun refreshingSurfacesMergesVersionsAndRetainsAccessibleUnjoinedInstances() = runBlocking {
        agent.bootstrap = Wire.bootstrap(surfaces = listOf(Wire.surface("s1", "Groceries", "todo").with("version", "02"),
            Wire.surface("s2", "Team notes", "document", mapOf("u2" to "1")).with("version", "01")))
        agent.resources["/v0/surfaces"] = buildJsonObject { put("surfaces", kotlinx.serialization.json.JsonArray(listOf(
            Wire.surface("s1", "Old title", "todo").with("version", "01"), Wire.surface("s3", "Launch", "todo").with("version", "01")))) }
        val session = sessions().session(id)!!
        eventually({ session.surfaces.value.surfaces.size }) { it == 2 }
        assertTrue(session.refreshSurfaces())
        eventually({ session.surfaces.value.surfaces.size }) { it == 3 }
        assertEquals("Groceries", session.surfaces.value["s1"]?.name)
        assertEquals("Team notes", session.surfaces.value["s2"]?.name)
    }

    @Test
    fun aSurfacesChatIsMadeOnceAskedAgainWhileUnreachableAndThenKnown() = runBlocking {
        agent.bootstrap = Wire.bootstrap(surfaces = listOf(Wire.surface("s1", "Plan", "document").with("version", "01")))
        val asked = mutableListOf<String>()
        val session = sessions(transport = { object : Transport by agent {
            override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                if (path != "/v0/surfaces/s1/chat") return agent.request(method, path, credential, body, headers, category)
                asked += body?.decodeToString().orEmpty()
                // The first try never arrives; the second makes the chat.
                if (asked.size == 1) return TransportResponse(503, body = "{}".toByteArray())
                val answer = buildJsonObject {
                    put("agent", buildJsonObject { put("id", "chat-agent"); put("workspaceId", "w-chat") })
                    put("surface", Wire.surface("s1", "Plan", "document").with("chatAgentId", "chat-agent").with("version", "02"))
                }
                return TransportResponse(200, mapOf("content-type" to "application/json"), answer.toString().toByteArray())
            }
        } }).session(id)!!
        eventually({ session.surfaces.value.loaded }) { it }
        assertEquals("chat-agent", session.ensureSurfaceChat("s1"))
        assertEquals("Asked twice", 2, asked.size)
        assertEquals("under one mutationId", 1, asked.map { Regex("\"mutationId\":\"([^\"]+)\"").find(it)?.groupValues?.get(1) }.distinct().size)
        // The HTTP answer commits the catalog before the derived SurfaceCatalog publishes it.
        val known = withTimeout(10_000) { session.surfaces.first { it["s1"]?.chatAgentId == "chat-agent" } }
        assertEquals("chat-agent", known["s1"]?.chatAgentId)
        // Known now: opened without asking.
        assertEquals("chat-agent", session.ensureSurfaceChat("s1"))
        assertEquals(2, asked.size)
    }

    @Test
    fun unsupportedSurfaceRefreshLeavesTheKeptCatalogAvailable() = runBlocking {
        agent.bootstrap = Wire.bootstrap(surfaces = listOf(Wire.surface("s1", "Groceries", "todo")))
        val session = sessions().session(id)!!
        eventually({ session.surfaces.value.loaded }) { it }
        assertFalse(session.refreshSurfaces())
        assertEquals("Groceries", session.surfaces.value["s1"]?.name)
    }

    @Test
    fun leavingASurfaceTakesItsRowAtOnceAndAsksTheAgent(): Unit = runBlocking {
        val gate = CompletableDeferred<Unit>()
        val bodies = mutableListOf<String>()
        val session = leavingSession(gate, 200, bodies = bodies)
        eventually({ surfaces(session) }) { it == listOf("s1", "s2") }

        val answer = async { session.leaveSurface("s1") }
        // Gone while the agent is still asked.
        eventually({ surfaces(session) }) { it == listOf("s2") }
        eventually({ agent.calls }) { "POST /v0/surfaces/s1/leave" in it }
        // A second press while the first is on its way sends nothing more and shares its answer.
        // Undispatched, so it is pressed before the gate opens and not after the first is answered.
        val again = async(start = kotlinx.coroutines.CoroutineStart.UNDISPATCHED) { session.leaveSurface("s1") }
        gate.complete(Unit)
        assertNull(answer.await())
        assertNull(again.await())
        assertEquals(1, agent.calls.count { it == "POST /v0/surfaces/s1/leave" })
        assertTrue("It names its mutation", bodies.single().contains("\"mutationId\":\""))
        // Out of the person's list too, so it stays gone once the leave is answered; still in the catalog.
        assertEquals(listOf("s2"), surfaces(session))
        // leaveSurface commits the catalog; its derived SurfaceCatalog publishes independently.
        val left = withTimeout(10_000) { session.surfaces.first { !it.joined(it["s1"]!!) } }
        assertFalse(left.joined(left["s1"]!!))
    }

    @Test
    fun openingASurfaceNotJoinedJoinsItAtOnceAndTheAnswerPlacesIt(): Unit = runBlocking {
        agent.bootstrap = Wire.bootstrap(surfaces = listOf(Wire.surface("s1", "Groceries", "todo"), Wire.surface("s2", "Plan", "document", mapOf("u2" to "1"))))
        agent.resources["/v0/surfaces/s2/join"] = buildJsonObject {
            put("surface", Wire.surface("s2", "Plan", "document", mapOf("u2" to "1", Wire.USER to "5")).with("version", "02"))
        }
        val session = sessions().session(id)!!
        eventually({ session.surfaces.value.surfaces.size }) { it == 2 }
        eventually({ surfaces(session) }) { it == listOf("s1") }
        assertEquals(listOf("Groceries"), session.surfaces.value.of("todo").map { it.name })

        val answer = session.joinSurface("s2")
        assertNull(withTimeout(5_000) { answer.await() })
        assertEquals(1, agent.calls.count { it == "POST /v0/surfaces/s2/join" })
        // The computer's answer put it after Groceries ("5" > "1").
        eventually({ surfaces(session) }) { it == listOf("s1", "s2") }
        eventually({ session.surfaces.value["s2"]?.version }) { it == "02" }
        // A joined Surface is only opened.
        assertNull(session.joinSurface("s1").await())
        assertEquals(0, agent.calls.count { it == "POST /v0/surfaces/s1/join" })
    }

    /**
     * Opening a task the person left joins them; opening an archived one
     * theirs to restore unarchives it under its version, then joins them.
     * Both are in their list at once and stay with the answers.
     */
    @Test
    fun openingALeftOrArchivedTaskBringsThePersonBackIn(): Unit = runBlocking {
        agent.bootstrap = Wire.bootstrap(
            tasks = listOf(
                Wire.task("t1", "Fix login", Wire.agent("at1")),
                Wire.task("t2", "Left", Wire.agent("at2")),
                Wire.task("t3", "Archived", Wire.agent("at3", archivedAt = 5L), archived = true).with("canArchive", true),
            ),
            memberships = listOf(Wire.membership("t1", "1")),
        )
        agent.resources["/v0/tasks/t2/join"] = buildJsonObject {
            put("task", Wire.task("t2", "Left", Wire.agent("at2"), version = "02"))
            put("membership", Wire.membership("t2", "0"))
        }
        agent.resources["/v0/tasks/t3"] = buildJsonObject { put("task", Wire.task("t3", "Archived", Wire.agent("at3", archivedAt = 5L), archived = true)) }
        agent.resources["/v0/tasks/t3/unarchive"] = buildJsonObject { put("task", Wire.task("t3", "Archived", Wire.agent("at3", version = "02"), version = "02")) }
        agent.resources["/v0/tasks/t3/join"] = buildJsonObject {
            put("task", Wire.task("t3", "Archived", Wire.agent("at3", version = "02"), version = "02"))
            put("membership", Wire.membership("t3", "2"))
        }
        val session = sessions().session(id)!!
        fun tasks() = session.feed.value.conversations.mapNotNull { it.taskId }
        eventually({ tasks() }) { it == listOf("t1") }

        val left = session.taskAccess("at2").first { it != null }!!
        assertEquals(TaskAccess.State.Join, left.state)
        assertTrue(withTimeout(5_000) { session.bringIn(left)!!.await() })
        assertEquals(1, agent.calls.count { it == "POST /v0/tasks/t2/join" })
        eventually({ tasks() }) { it == listOf("t2", "t1") }
        assertEquals(TaskAccess.State.Member, session.taskAccess("at2").first()?.state)

        val archived = session.taskAccess("at3").first { it != null }!!
        assertEquals(TaskAccess.State.Restore, archived.state)
        assertTrue(withTimeout(5_000) { session.bringIn(archived)!!.await() })
        val sent = agent.calls.filter { it.contains("/v0/tasks/t3") }
        assertEquals(listOf("GET /v0/tasks/t3", "POST /v0/tasks/t3/unarchive", "POST /v0/tasks/t3/join"), sent)
        eventually({ tasks() }) { it == listOf("t2", "t1", "t3") }
        assertEquals(TaskAccess.State.Member, session.taskAccess("at3").first()?.state)
        // A member has nothing to ask.
        assertNull(session.bringIn(TaskAccess("t1", TaskAccess.State.Member)))
        assertNull(session.bringIn(TaskAccess("t3", TaskAccess.State.Locked)))
    }

    @Test
    fun aJoinThatCannotGoYetSurvivesRelaunchAndRetriesTheSameMutation(): Unit = runBlocking {
        agent.bootstrap = Wire.bootstrap(surfaces = listOf(Wire.surface("s2", "Plan", "document", mapOf("u2" to "1"))))
        var accepting = false
        val mutations = java.util.concurrent.CopyOnWriteArrayList<String>()
        val transport = object : Transport by agent {
            override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                if (!path.endsWith("/join")) return agent.request(method, path, credential, body, headers, category)
                mutations += body!!.decodeToString()
                return if (!accepting) TransportResponse(503, body = "{}".toByteArray())
                else TransportResponse(200, body = buildJsonObject {
                    put("surface", Wire.surface("s2", "Plan", "document", mapOf("u2" to "1", Wire.USER to "5")).with("version", "02"))
                }.toString().toByteArray())
            }
        }
        val first = sessions(transport = { transport }).session(id)!!
        eventually({ first.surfaces.value.loaded }) { it }
        eventually({ File(cacheDir, "$id.json").exists() }) { it }
        assertNull(first.joinSurface("s2").await())
        eventually({ surfaces(first) }) { it == listOf("s2") }
        assertEquals(1, first.intents.pending.value.size)
        assertTrue(first.joinRefusals.value.isEmpty())
        first.close()
        foreground.value = false
        accepting = true
        val restored = sessions(transport = { transport }).session(id)!!
        eventually({ surfaces(restored) }) { it == listOf("s2") }
        assertEquals(1, mutations.size)
        agent.frames = Channel(Channel.UNLIMITED)
        agent.frames.send(Wire.hello("c0"))
        foreground.value = true
        eventually({ restored.intents.pending.value }) { it.isEmpty() }
        assertEquals(2, mutations.size)
        assertEquals(mutations[0], mutations[1])
        eventually({ restored.surfaces.value["s2"]?.version }) { it == "02" }
    }

    @Test
    fun aRefusedJoinTakesTheRowOutAgainAndKeepsTheReason(): Unit = runBlocking {
        agent.bootstrap = Wire.bootstrap(surfaces = listOf(Wire.surface("s1", "Groceries", "todo"), Wire.surface("s2", "Plan", "document", mapOf("u2" to "1"))))
        val gate = CompletableDeferred<Unit>()
        val session = sessions {
            object : Transport by agent {
                override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                    if (!path.endsWith("/join")) return agent.request(method, path, credential, body, headers)
                    gate.await()
                    return TransportResponse(403, body = "{\"error\":\"Only members of the team may join.\",\"code\":\"forbidden\"}".toByteArray())
                }
            }
        }.session(id)!!
        eventually({ session.surfaces.value.surfaces.size }) { it == 2 }
        val answer = session.joinSurface("s2")
        // Shown in the list while the computer is asked.
        eventually({ surfaces(session) }) { it == listOf("s1", "s2") }
        gate.complete(Unit)
        assertEquals("Only members of the team may join.", withTimeout(5_000) { answer.await() })
        eventually({ surfaces(session) }) { it == listOf("s1") }
        assertEquals(mapOf("s2" to "Only members of the team may join."), session.joinRefusals.value)
        session.dismissJoinRefusal("s2")
        assertEquals(emptyMap<String, String>(), session.joinRefusals.value)
    }

    @Test
    fun aRefusedLeaveBringsTheRowBackWithTheAgentsWords(): Unit = runBlocking {
        val gate = CompletableDeferred<Unit>()
        val session = leavingSession(gate, 409, "You own this Surface.")
        eventually({ surfaces(session) }) { it == listOf("s1", "s2") }
        val answer = async { session.leaveSurface("s1") }
        eventually({ surfaces(session) }) { it == listOf("s2") }
        gate.complete(Unit)
        assertEquals("You own this Surface.", answer.await())
        eventually({ surfaces(session) }) { it == listOf("s1", "s2") }
    }

    @Test
    fun aLeaveTheAgentCantTakeYetStaysAndGoneAlreadyCountsAsLeft(): Unit = runBlocking {
        val gate = CompletableDeferred<Unit>().apply { complete(Unit) }
        val failing = leavingSession(gate, 500)
        eventually({ surfaces(failing) }) { it == listOf("s1", "s2") }
        // Not a no: kept and tried again (iOS IntentOutbox), the row gone meanwhile.
        assertNull(failing.leaveSurface("s2"))
        eventually({ surfaces(failing) }) { it == listOf("s1") }
        assertEquals(listOf("s2"), failing.intents.pending.value.map { it.target })
        failing.close()
        agent.calls.clear()

        // Kept through the relaunch, it goes as the link is back; gone already (404) is left.
        agent.frames = Channel(Channel.UNLIMITED)
        val gone = leavingSession(gate, 404, "Not found.")
        agent.frames.send(Wire.hello("c0"))
        eventually({ agent.calls }) { "POST /v0/surfaces/s2/leave" in it }
        eventually({ gone.intents.pending.value }) { it.isEmpty() }
        eventually({ surfaces(gone) }) { it == listOf("s1") }
    }

    /**
     * iOS 36e59d9f6's intents: a chat read here has no dot at once, and the
     * read is kept through a relaunch until the computer has it.
     */
    @Test
    fun aReadIsKeptUntilTheComputerHasItAndItsDotGoesAtOnce(): Unit = runBlocking {
        agent.bootstrap = Wire.bootstrap(bots = listOf(Wire.bot("b1", "Happy", Wire.agent("ab1", unread = true))))
        val reads = java.util.concurrent.atomic.AtomicInteger()
        val answering = java.util.concurrent.atomic.AtomicBoolean(false)
        val transport = { _: AgentConnectionCredentials ->
            object : Transport by agent {
                override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                    if (path != "/v0/agents/ab1/read") return agent.request(method, path, credential, body, headers)
                    reads.incrementAndGet()
                    return if (answering.get()) TransportResponse(200, body = "{}".toByteArray()) else TransportResponse(503, body = "{\"code\":\"busy\"}".toByteArray())
                }
            }
        }
        val first = sessions(transport = transport).session(id)!!
        agent.frames.send(Wire.hello("c0"))
        eventually({ first.feed.value.conversations.firstOrNull { it.agentId == "ab1" }?.unread }) { it == true }
        first.markRead("ab1")
        eventually({ first.feed.value.conversations.first { it.agentId == "ab1" }.unread }) { !it }
        eventually({ reads.get() }) { it >= 1 }
        first.close()

        // A relaunch: the computer still says unread, the kept read still clears it, and goes once it can.
        answering.set(true)
        agent.frames = Channel(Channel.UNLIMITED)
        val second = sessions(transport = transport).session(id)!!
        eventually({ second.intents.pending.value.map { it.kind } }) { it == listOf(Intent.READ) }
        assertEquals(false, second.feed.value.conversations.firstOrNull { it.agentId == "ab1" }?.unread ?: false)
        agent.frames.send(Wire.hello("c0"))
        eventually({ second.intents.pending.value }) { it.isEmpty() }
        assertTrue(reads.get() >= 2)
    }

    @Test
    fun aTakenLeaveAndRenameShowAtOnceAndTheLeftTaskStaysGone(): Unit = runBlocking {
        agent.bootstrap = Wire.bootstrap(
            bots = listOf(Wire.bot("b1", "Happy", Wire.agent("ab1"))),
            tasks = listOf(Wire.task("t1", "Fix login", Wire.agent("at1")), Wire.task("t2", "Ship", Wire.agent("at2"))),
            memberships = listOf(Wire.membership("t1", "1"), Wire.membership("t2", "2")),
        )
        val bodies = java.util.concurrent.CopyOnWriteArrayList<String>()
        val transport = { _: AgentConnectionCredentials ->
            object : Transport by agent {
                override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                    if (method == "GET" && path == "/v0/bots/b1") return TransportResponse(200, body = "{\"bot\":{\"id\":\"b1\",\"version\":\"v3\"}}".toByteArray())
                    if (method == "GET" || path == "/v0/health" || path == "/v0/config") return agent.request(method, path, credential, body, headers)
                    agent.calls += "$method $path ${headers["If-Match"].orEmpty()}".trim()
                    bodies += body?.decodeToString().orEmpty()
                    return TransportResponse(200, body = "{}".toByteArray())
                }
            }
        }
        val session = sessions(transport = transport).session(id)!!
        agent.frames.send(Wire.hello("c0"))
        eventually({ session.feed.value.conversations.map { it.agentId } }) { "at1" in it && "at2" in it }
        val leave = session.leave("task", "t1")
        val rename = session.rename("bot", "b1", "Chief")
        eventually({ agent.calls }) { "POST /v0/tasks/t1/leave" in it && "PATCH /v0/bots/b1 v3" in it }
        eventually({ session.intents.pending.value }) { it.isEmpty() }
        assertTrue(bodies.any { "\"mutationId\":\"${leave.id}\"" in it })
        assertTrue(bodies.any { "\"name\":\"Chief\"" in it && "\"mutationId\":\"${rename.id}\"" in it })
        // Taken, the left task stays gone before the computer's event says so.
        eventually({ session.feed.value.conversations.map { it.agentId } }) { "at1" !in it && "at2" in it }
        assertEquals("Chief", session.feed.value.title("ab1"))
    }

    @Test
    fun aRefusedArchiveBringsTheTaskBackAndHomeSaysWhy(): Unit = runBlocking {
        val transport = { _: AgentConnectionCredentials ->
            object : Transport by agent {
                override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                    agent.calls += "$method $path"
                    return when {
                        method == "GET" && path == "/v0/tasks/t1" -> TransportResponse(200, body = "{\"task\":{\"id\":\"t1\",\"version\":\"v7\"}}".toByteArray())
                        path == "/v0/tasks/t1/archive" -> TransportResponse(403, body = "{\"error\":\"Only the owner can archive this task.\",\"code\":\"forbidden\"}".toByteArray())
                        else -> agent.request(method, path, credential, body, headers)
                    }
                }
            }
        }
        val session = sessions(transport = transport).session(id)!!
        agent.frames.send(Wire.hello("c0"))
        eventually({ session.feed.value.conversations.map { it.agentId } }) { "at1" in it }
        session.archive("task", "t1")
        // Gone at once, back when the computer says no, with its words on home's notice.
        eventually({ session.feed.value.conversations.map { it.agentId } }) { "at1" !in it || session.notice.value != null }
        eventually({ session.notice.value }) { it == "Only the owner can archive this task." }
        eventually({ session.feed.value.conversations.map { it.agentId } }) { "at1" in it }
        assertTrue("POST /v0/tasks/t1/archive" in agent.calls)
    }

    /**
     * Happy Cloud answers an archive with the task `archiving` while its
     * agent cleans up (API.md, "Archiving"): the archive settles on that
     * answer, and the task stays gone through the cleanup's events and the
     * read they cause.
     */
    @Test
    fun anArchiveAnsweredArchivingSettlesAndTheTaskNeverComesBack(): Unit = runBlocking {
        val archiving = Wire.task("t1", "Fix login", Wire.agent("at1", status = "working").with("archivingAt", 5L))
            .with("status", "archiving").with("archivingAt", 5L).with("version", "02")
        val transport = { _: AgentConnectionCredentials ->
            object : Transport by agent {
                override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                    agent.calls += "$method $path"
                    val task = buildJsonObject { put("task", archiving) }.toString().toByteArray()
                    return when {
                        method == "GET" && path == "/v0/tasks/t1" -> TransportResponse(200, body = task)
                        path == "/v0/tasks/t1/archive" -> TransportResponse(200, body = task)
                        else -> agent.request(method, path, credential, body, headers)
                    }
                }
            }
        }
        val session = sessions(transport = transport).session(id)!!
        agent.frames.send(Wire.hello("c0"))
        eventually({ session.feed.value.conversations.map { it.agentId } }) { "at1" in it }
        session.archive("task", "t1")
        // Gone at once (home is derived off the test's thread, so waited for), and from then on every home is watched.
        eventually({ session.feed.value.conversations.map { it.agentId } }) { "at1" !in it }
        val cameBack = CompletableDeferred<Unit>()
        val watch = scope.launch { session.feed.collect { home -> if (home.conversations.any { it.agentId == "at1" }) cameBack.complete(Unit) } }
        eventually({ session.intents.pending.value }) { it.isEmpty() }
        assertTrue("POST /v0/tasks/t1/archive" in agent.calls)
        agent.frames.send(Wire.frame("c1", "task.updated", Wire.updated("taskId", "t1", "01", "02", buildJsonObject {
            put("status", "archiving"); put("archivingAt", 5L)
        })))
        agent.frames.send(Wire.frame("c2", "agent.updated", Wire.updated("agentId", "at1", "01", "02", buildJsonObject {
            put("archivingAt", 5L); put("canSendMessages", false); put("status", "working")
        })))
        eventually({ session.catalog.value.cursor }) { it == "c2" }
        eventually({ agent.calls }) { "GET /v0/tasks/t1" in it }
        eventually({ session.catalog.value.tasks["t1"] }) { it != null }
        watch.cancel()
        assertFalse("the task came back", cameBack.isCompleted)
        // Home from the catalog the read left, whether or not it is derived yet.
        assertFalse("at1" in AgentFeed.derive(session.catalog.value).conversations.map { it.agentId })
        assertNull(session.notice.value)
    }

    @Test
    fun anArchivedWorkspaceLeavesHomeWithItsChatsAndNamesTheVersionItArchives(): Unit = runBlocking {
        agent.bootstrap = Wire.bootstrap(
            projects = listOf(Wire.project("p1", "rig", listOf(Wire.agent("ap1", workspaceId = "p1", title = "Main", orderKey = "1")))),
            workspaces = listOf(Wire.workspace("w1", "p1", "fix-login", listOf(Wire.agent("aw1", workspaceId = "w1", title = "In the workspace", orderKey = "1")))),
        )
        val archives = ArrayList<Pair<String, String?>>()
        val transport = { _: AgentConnectionCredentials ->
            object : Transport by agent {
                override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                    agent.calls += "$method $path"
                    return when {
                        method == "GET" && path == "/v0/workspaces/w1" -> TransportResponse(200, body = "{\"workspace\":{\"id\":\"w1\",\"version\":\"v5\"}}".toByteArray())
                        path == "/v0/workspaces/w1/archive" -> {
                            archives += path to headers["If-Match"]
                            TransportResponse(202, body = "{\"workspace\":{\"id\":\"w1\",\"status\":\"archiving\"}}".toByteArray())
                        }
                        else -> agent.request(method, path, credential, body, headers)
                    }
                }
            }
        }
        val session = sessions(transport = transport).session(id)!!
        agent.frames.send(Wire.hello("c0"))
        eventually({ session.feed.value.conversations.map { it.agentId } }) { it == listOf("ap1", "aw1") }
        // The worktree's workspace names its archive; the project archives only as a whole project.
        val folders = session.feed.value.rows.filterIsInstance<AgentFeedRow.Folder>()
        assertEquals(listOf(null, ArchiveTarget("workspace", "w1")), folders.map { it.archive })

        session.archive("workspace", "w1")
        // Gone at once with its chat, and still gone once the computer has taken it.
        eventually({ session.feed.value }) { feed -> feed.rows.none { it is AgentFeedRow.Folder && it.id == "w1" } && feed.conversations.map { it.agentId } == listOf("ap1") }
        eventually({ session.intents.pending.value }) { it.isEmpty() }
        assertEquals(listOf("/v0/workspaces/w1/archive" to "v5"), archives)
        assertEquals(listOf("ap1"), session.feed.value.conversations.map { it.agentId })
    }

    @Test
    fun hidingProjectsOnTheDesktopHidesThemHereLiveAndAChangeHereIsSent(): Unit = runBlocking {
        agent.bootstrap = Wire.bootstrap(
            bots = listOf(Wire.bot("b1", "Happy", Wire.agent("ab1"))),
            projects = listOf(Wire.project("p1", "rig", listOf(Wire.agent("ap1")))),
            userSettings = emptyList(),
        )
        val session = sessions().session(id)!!
        agent.frames.send(Wire.hello("c0"))
        eventually({ session.status.value }) { it == AgentLinkStatus.Connected }
        eventually({ session.feed.value.conversations.map { it.agentId } }) { it == listOf("ab1", "ap1") }
        assertFalse(session.projectsHidden.value)

        // The desktop hides them: home drops the projects as the event comes.
        agent.frames.send(Wire.frame("c1", "user_settings.updated", buildJsonObject { put("setting", Wire.projectsHidden(true, "v1")) }))
        eventually({ session.projectsHidden.value }) { it }
        eventually({ session.feed.value.conversations.map { it.agentId } }) { it == listOf("ab1") }

        // Shown again from this phone: at once here, then PUT to the agent with its mutation id and time.
        val path = "/v0/user-settings/${DesktopSettings.PROJECTS_VISIBILITY}"
        agent.resources[path] = buildJsonObject { put("setting", Wire.projectsHidden(false, "v2")) }
        session.setProjectsHidden(false)
        eventually({ session.feed.value.conversations.map { it.agentId } }) { it == listOf("ab1", "ap1") }
        eventually({ agent.calls }) { "PUT $path" in it }
        eventually({ session.catalog.value.pendingSettings }) { it.isEmpty() }
        assertFalse(session.projectsHidden.value)
        assertEquals("v2", session.catalog.value.settings.getValue(DesktopSettings.PROJECTS_VISIBILITY)["version"].toString().trim('"'))
    }

    /** `sidebar.hideSubtasks`: home lists subtasks until the person hides them, and the switch stores `true`. */
    @Test
    fun subtasksShowUntilTheSwitchStoresTrue(): Unit = runBlocking {
        agent.bootstrap = withSubtask(emptyList())
        val path = "/v0/user-settings/${DesktopSettings.HIDE_SUBTASKS}"
        val writes = java.util.concurrent.CopyOnWriteArrayList<kotlinx.serialization.json.JsonElement?>()
        val session = sessions(transport = { object : Transport by agent {
            override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                if (method == "PUT" && path.endsWith(DesktopSettings.HIDE_SUBTASKS)) writes += (AgentClient.json.parseToJsonElement(body!!.decodeToString()) as JsonObject)["value"]
                return agent.request(method, path, credential, body, headers, category)
            }
        } }).session(id)!!
        agent.frames.send(Wire.hello("c0"))
        eventually({ session.status.value }) { it == AgentLinkStatus.Connected }
        eventually({ session.feed.value.conversations.map { it.agentId } }) { it == listOf("ab1", "as1") }
        assertFalse(session.subtasksHidden.value)

        for ((hidden, version) in listOf(true to "v1", false to "v2")) {
            agent.resources[path] = buildJsonObject { put("setting", Wire.setting(DesktopSettings.HIDE_SUBTASKS, JsonPrimitive(hidden), version)) }
            session.setSubtasksHidden(hidden)
            eventually({ session.feed.value.conversations.map { it.agentId } }) { it == if (hidden) listOf("ab1") else listOf("ab1", "as1") }
            eventually({ session.subtasksHidden.value }) { it == hidden }
            eventually({ session.catalog.value.pendingSettings }) { it.isEmpty() }
        }
        assertEquals(listOf<kotlinx.serialization.json.JsonElement?>(JsonPrimitive(true), JsonPrimitive(false)), writes.toList())
    }

    /** Hidden subtasks never show for a moment: not as the first list comes, nor as the kept one is read on a cold start. */
    @Test
    fun hiddenSubtasksNeverShowWhileHomeLoads(): Unit = runBlocking {
        agent.bootstrap = withSubtask(listOf(Wire.setting(DesktopSettings.HIDE_SUBTASKS, JsonPrimitive(true), "v1")))
        val drawn = java.util.concurrent.CopyOnWriteArrayList<List<String>>()
        val first = sessions().session(id)!!
        val watch = scope.launch(kotlinx.coroutines.Dispatchers.Unconfined) { first.feed.collect { feed -> if (feed.loaded) drawn += feed.conversations.map { it.agentId } } }
        agent.frames.send(Wire.hello("c0"))
        eventually({ first.status.value }) { it == AgentLinkStatus.Connected }
        eventually({ first.feed.value.conversations.map { it.agentId } }) { it == listOf("ab1") }
        eventually({ File(cacheDir, "$id.json").exists() }) { it }
        watch.cancel()
        first.close()
        open.value = null

        val offline = sessions { error("no network") }.session(id)!!
        val again = scope.launch(kotlinx.coroutines.Dispatchers.Unconfined) { offline.feed.collect { feed -> if (feed.loaded) drawn += feed.conversations.map { it.agentId } } }
        eventually({ offline.feed.value.conversations.map { it.agentId } }) { it == listOf("ab1") }
        again.cancel()
        assertEquals(setOf(listOf("ab1")), drawn.toSet())
    }

    private fun withSubtask(settings: List<JsonObject>) = Wire.bootstrap(
        bots = listOf(Wire.bot("b1", "Happy", Wire.agent("ab1", subtasks = listOf(Wire.agent("as1", title = "Review", subtask = true, parent = "ab1"))))),
        capabilities = mapOf("hideSubtasksSetting" to true), userSettings = settings,
    )

    @Test
    fun bothSharingPreferencesQueueOfflineThenClearTheirOverrideWhenEnabled(): Unit = runBlocking {
        agent.bootstrap = Wire.bootstrap(userSettings = emptyList()).with("health", buildJsonObject { put("ready", true); put("version", buildJsonObject { put("protocol", 31) }) })
        val writes = java.util.concurrent.CopyOnWriteArrayList<Pair<String, kotlinx.serialization.json.JsonObject>>()
        val transport: (AgentConnectionCredentials) -> Transport = {
            object : Transport by agent {
                override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                    if (path == "/v0/health") return TransportResponse(200, body = "{\"ready\":true,\"version\":{\"protocol\":31}}".toByteArray())
                    if (method == "PUT" && path.startsWith("/v0/user-settings/")) {
                        val key = path.substringAfterLast('/')
                        val sent = AgentClient.json.decodeFromString<kotlinx.serialization.json.JsonObject>(body!!.decodeToString())
                        writes += key to sent
                        val setting = Wire.setting(key, sent.getValue("value"), if (sent["value"] == kotlinx.serialization.json.JsonNull) "02" else "01")
                        return TransportResponse(200, body = buildJsonObject { put("setting", setting) }.toString().toByteArray())
                    }
                    return agent.request(method, path, credential, body, headers, category)
                }
            }
        }
        var session = sessions(transport = transport).session(id)!!
        agent.frames.send(Wire.hello("c0"))
        eventually({ session.sharing.value }) { it == AgentSharingState.Ready(true, true) }
        eventually({ File(cacheDir, "$id.json").exists() }) { it }
        foreground.value = false
        session.close()
        agent.frames = Channel(Channel.UNLIMITED)
        session = sessions(transport = transport).session(id)!!
        eventually({ session.sharing.value }) { it == AgentSharingState.Ready(true, true) }
        AutoJoinKind.entries.forEach { session.setAutoJoin(it, false) }
        eventually({ session.sharing.value }) { it == AgentSharingState.Ready(false, false) }
        assertTrue(writes.isEmpty())
        assertEquals(AutoJoinKind.entries.map { it.key }.toSet(), session.catalog.value.pendingSettings.keys)
        foreground.value = true
        agent.frames.send(Wire.hello("c0"))
        eventually({ session.catalog.value.pendingSettings }) { it.isEmpty() }
        assertEquals(2, writes.size)
        assertTrue(writes.all { it.second["value"] == kotlinx.serialization.json.JsonPrimitive(false) })
        AutoJoinKind.entries.forEach { session.setAutoJoin(it, true) }
        eventually({ session.sharing.value }) { it == AgentSharingState.Ready(true, true) }
        eventually({ writes.size }) { it == 4 }
        eventually({ session.catalog.value.pendingSettings }) { it.isEmpty() }
        assertTrue(writes.takeLast(2).all { it.second["value"] == kotlinx.serialization.json.JsonNull })
        assertTrue(writes.all { it.second["mutationId"] != null && it.second["updatedAt"] != null })
        agent.frames.send(Wire.frame("c1", "user_settings.updated", buildJsonObject {
            put("setting", Wire.setting(AutoJoinKind.Surfaces.key, kotlinx.serialization.json.JsonPrimitive(false), "03"))
        }))
        eventually({ session.sharing.value }) { it == AgentSharingState.Ready(true, false) }
    }
}
