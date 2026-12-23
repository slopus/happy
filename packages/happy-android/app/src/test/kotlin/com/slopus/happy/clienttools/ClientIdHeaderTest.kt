package com.slopus.happy.clienttools

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.CloudWire
import com.slopus.happy.agent.FakeAgent
import com.slopus.happy.agent.SyncPhase
import com.slopus.happy.agent.Wire
import com.slopus.happy.agent.with
import com.slopus.happy.auth.ExpoSecureStore
import com.slopus.happy.connection.AccessToken
import com.slopus.happy.connection.AgentConnections
import com.slopus.happy.connection.AgentOrigin
import com.slopus.happy.connection.HttpsTransport
import com.slopus.happy.connection.OAuthCredential
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.connection.TransportStream
import com.slopus.happy.conversation.Conversation
import com.slopus.happy.forms.FormDevice
import com.slopus.happy.genui.GenUiCard
import com.slopus.happy.genui.PluginSubmission
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.conversation.makeConversation
import com.slopus.happy.ui.genui.GenUiActionApi
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockResponseBody
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import okhttp3.OkHttpClient
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import okio.BufferedSink
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.net.SocketException
import java.util.concurrent.CopyOnWriteArrayList

/** Which app a message came from (docs/client-tools.md): the client's ID with every request, over a real session. */
@RunWith(AndroidJUnit4::class)
class ClientIdHeaderTest {
    private class Asked(val call: String, val headers: Map<String, String>, val body: JsonObject?) {
        val clientId get() = headers["X-Happy-Client-Id"]
    }

    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val foreground = MutableStateFlow(true)
    private val disk = File(context.cacheDir, "client-id-${System.nanoTime()}/catalog.json")
    private val agent = FakeAgent(json(CloudWire.BOOTSTRAP))
    private val asked = CopyOnWriteArrayList<Asked>()
    @Volatile private var losesSends = false
    private lateinit var connections: AgentConnections
    private lateinit var id: String

    private val transport = object : Transport by agent {
        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
            asked += Asked("$method $path", headers, body?.let { runCatching { json(it.decodeToString()) }.getOrNull() })
            fun ok(text: String) = TransportResponse(200, mapOf("content-type" to "application/json"), text.toByteArray())
            return when {
                path.endsWith("/send") -> if (losesSends) throw SocketException("Connection reset") else ok("{}")
                path == "/v0/agents/at/bootstrap" -> ok("""{"agent":${CloudWire.agent("at", "at")},"mode":$MODE,"pending":[],"cursor":"c0","slashCommands":[{"name":"code-review","hasArguments":true,"description":"Review.","kind":"skill"}]}""")
                path.startsWith("/v0/agents/at/messages?") -> ok("""{"runs":[],"hasMore":false,"cursor":"c0"}""")
                path.endsWith("/start") -> ok("""{"agentId":"at"}""")
                method != "GET" -> ok("{}")
                else -> agent.request(method, path, credential, body, headers, category)
            }
        }

        override suspend fun stream(path: String, credential: String, headers: Map<String, String>, silenceMillis: Long): TransportStream {
            asked += Asked("STREAM $path", headers, null)
            return agent.stream(path, credential, headers, silenceMillis)
        }
    }

    @Before fun setUp(): Unit = runBlocking {
        val secrets = context.getSharedPreferences("client-id-secrets", Context.MODE_PRIVATE).also { it.edit().clear().commit() }
        val registry = context.getSharedPreferences("client-id-registry", Context.MODE_PRIVATE).also { it.edit().clear().commit() }
        connections = AgentConnections(ExpoSecureStore(secrets, SoftwareKeys(), keychainService = AgentConnections.KEYCHAIN_SERVICE), registry, makeTransport = { agent })
        val origin = AgentOrigin.parse("https://acme.happy-clusters.com")
        val credential = OAuthCredential("jwt", "happy", "https://acme.happy-clusters.com/refresh", "refresh-1", origin.value, userId = Wire.USER)
        id = connections.addServer(origin, credential, AccessToken("access-1", null), fallbackName = "acme").id
    }

    @After fun tearDown() = scope.cancel()

    private fun json(text: String) = AgentClient.json.parseToJsonElement(text) as JsonObject
    private suspend fun eventually(check: () -> Boolean) = withTimeout(10_000) { while (!check()) delay(20) }

    private fun serve(clientTools: Boolean) {
        agent.bootstrap = agent.bootstrap.with("health", json("""{"ready":true,"version":{"protocol":30,"daemon":"1.0"},"capabilities":{"clientTools":$clientTools,"userEnvironment":true}}"""))
    }

    /** A new process: its own ID, as `AppGraph` makes one. */
    private fun process() = ClientToolsProcess(ClientToolAllowances(context.getSharedPreferences("client-id-allowances", Context.MODE_PRIVATE))) {
        ClientToolsDevice("device-1", tablet = false, name = "Pixel", appVersion = "1.2.3")
    }

    private suspend fun connect(process: ClientToolsProcess, over: Transport = transport): AgentSession {
        val session = AgentSession(id, connections, disk, foreground, scope, { over }, clientToolsProcess = process)
        agent.frames.send(Wire.hello("c0"))
        eventually { session.phase.value == SyncPhase.Verified }
        return session
    }

    private suspend fun open(session: AgentSession): Conversation = session.makeConversation("at", null).also { chat ->
        chat.start()
        eventually { chat.state.value.synced && chat.state.value.commands.isNotEmpty() }
    }

    /** One of everything a person can say to an agent; what each asked of the server. */
    private suspend fun sayEverything(session: AgentSession): Map<String, Asked> {
        val chat = open(session)
        asked.clear()
        assertTrue(chat.submit("hello", emptyList(), emptyList()))
        eventually { asked.any { it.call.endsWith("/send") } }
        chat.runCommand("code-review", "focus on auth")
        eventually { asked.count { it.call.endsWith("/send") } == 2 }
        GenUiActionApi(session.client).submit(PluginSubmission(CARD, "save", "p1", "s1", "m1"))
        session.genuiForms.answer("f1", "a1", "submit", json("""{"name":"x"}"""), null, FormDevice("form-device", "android", "1.2.3"))
        session.homeCards.start("h1", json(MODE), "t1", "device-1")
        session.client.sendBytes("PUT", "/v0/agents/at/attachments/i1", ByteArray(1), emptyMap())
        val sends = asked.filter { it.call.endsWith("/send") }
        fun one(call: String) = asked.single { it.call == call }
        return mapOf(
            "send" to sends.single { it.body!!["text"] == JsonPrimitive("hello") },
            "skill" to sends.single { "read_skill" in it.body!!["content"].toString() },
            "card" to asked.single { it.call.startsWith("POST ") && it.body?.get("element") == JsonPrimitive("save") },
            "form" to one("POST /v0/forms/f1/answer"),
            "home card" to one("POST /v0/home-cards/h1/start"),
            "upload" to one("PUT /v0/agents/at/attachments/i1"),
        )
    }

    @Test fun everythingAPersonSaysCarriesTheClientsId(): Unit = runBlocking {
        serve(clientTools = true)
        val process = process()
        val session = connect(process)
        val said = sayEverything(session)
        assertEquals(said.mapValues { process.clientId }, said.mapValues { it.value.clientId })
        // The device's own IDs are said as before; a send's from the first, though nothing was reported yet.
        for (sent in listOf("send", "skill")) assertEquals(sent, JsonPrimitive("device-1"), said.getValue(sent).body!!["deviceId"])
        assertEquals("form-device", said.getValue("form").headers["X-Happy-Device-Id"])
        assertEquals(JsonPrimitive("device-1"), said.getValue("home card").body!!["deviceId"])
        // The client a new sign-in's onboarding asks through is the same app.
        session.onboardingClient(connections.grant(id)).send("POST", "/v0/onboarding/chief/start")
        assertEquals(process.clientId, asked.single { it.call == "POST /v0/onboarding/chief/start" }.clientId)
        session.close()
    }

    /**
     * The transport the app makes for a Happy Cloud server, over TLS to a server that answers as [transport] does:
     * reads, plain sends and the event stream go through OkHttp, the rest through sockets of its own, and each
     * makes its own request head.
     */
    @Test fun theClientsIdIsOnTheWireToHappyCloud(): Unit = runBlocking {
        serve(clientTools = true)
        val certificate = HeldCertificate.Builder().addSubjectAlternativeName("127.0.0.1").build()
        val roots = HandshakeCertificates.Builder().addTrustedCertificate(certificate.certificate).build()
        val http = OkHttpClient.Builder().sslSocketFactory(roots.sslSocketFactory(), roots.trustManager).build()
        val overHttp2 = CopyOnWriteArrayList<String>()
        val server = MockWebServer().apply {
            useHttps(HandshakeCertificates.Builder().heldCertificate(certificate).build().sslSocketFactory())
            dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse = runBlocking {
                    val headers = java.util.TreeMap<String, String>(String.CASE_INSENSITIVE_ORDER).apply { request.headers.forEach { (name, value) -> put(name, value) } }
                    if (request.version == "HTTP/2") overHttp2 += "${request.method} ${request.target}"
                    if (request.target.startsWith("/v0/events/stream")) {
                        val events = transport.stream(request.target, "", headers, 60_000)
                        MockResponse.Builder().addHeader("content-type", "text/event-stream").body(object : MockResponseBody {
                            override val contentLength = -1L
                            override fun writeTo(sink: BufferedSink) = runBlocking {
                                while (true) { sink.write(events.read()?.takeIf { it.isNotEmpty() } ?: break); sink.flush() }
                            }
                        }).build()
                    } else {
                        val answer = transport.request(request.method, request.target, "", request.body?.toByteArray(), headers, RequestCategory.Query)
                        MockResponse.Builder().code(answer.status).addHeader("content-type", "application/json").body(answer.body.decodeToString()).build()
                    }
                }
            }
            start(java.net.InetAddress.getByName("127.0.0.1"), 0)
        }
        server.use {
            val real = HttpsTransport(AgentOrigin.parse("https://127.0.0.1:${server.port}"), roots.sslSocketFactory(), cloudClient = http)
            val process = process()
            val session = connect(process, over = real)
            try {
                val said = sayEverything(session)
                assertEquals(said.mapValues { process.clientId }, said.mapValues { it.value.clientId })
                session.client.send("GET", "/v0/health")
                val tools = AgentClientToolsBackend(session.client)
                tools.register("st1", ClientToolsWire.registration(process.clientId, process.device(), active = true, tools = emptyList()))
                tools.running("k1", process.clientId)
                tools.result("k1", process.clientId, ClientToolOutcome.Denied)
                for (call in listOf("GET /v0/health", "PUT /v0/client-tools/streams/st1", "POST /v0/client-tools/calls/k1/status", "POST /v0/client-tools/calls/k1/result")) {
                    assertEquals(call, process.clientId, asked.last { it.call == call }.clientId)
                }
                // Both ways out were taken: the pooled one, and the sockets the other requests have.
                assertTrue("$overHttp2", overHttp2.containsAll(listOf("GET /v0/health", "POST /v0/agents/at/send")))
                assertTrue(overHttp2.none { it.startsWith("PUT ") })
                // The next stream says it too, health having been read.
                asked.clear()
                session.networkMoved()
                eventually { asked.any { it.call.startsWith("STREAM ") } }
                assertEquals(process.clientId, asked.first { it.call.startsWith("STREAM ") }.clientId)
            } finally {
                agent.frames.close()
                session.close()
                real.close()
            }
        }
    }

    @Test fun aServerWithoutClientToolsIsNotTold(): Unit = runBlocking {
        serve(clientTools = false)
        val session = connect(process())
        val said = sayEverything(session)
        assertEquals(said.mapValues { null }, said.mapValues { it.value.clientId })
        assertEquals("form-device", said.getValue("form").headers["X-Happy-Device-Id"])
        session.onboardingClient(connections.grant(id)).send("POST", "/v0/onboarding/chief/start")
        assertTrue(asked.none { it.clientId != null })
        session.close()
    }

    @Test fun nothingIsToldBeforeTheServerSaysItHasClientTools(): Unit = runBlocking {
        serve(clientTools = true)
        val process = process()
        val session = connect(process)
        assertEquals(null, asked.first { it.call.startsWith("GET /v0/bootstrap/desktop") }.clientId)
        assertEquals(null, asked.first { it.call.startsWith("STREAM ") }.clientId)
        // The next stream of the same session says it.
        foreground.value = false
        eventually { session.phase.value == SyncPhase.Offline }
        asked.clear()
        foreground.value = true
        eventually { asked.any { it.call.startsWith("STREAM ") } }
        assertEquals(process.clientId, asked.first { it.call.startsWith("STREAM ") }.clientId)
        session.close()
    }

    @Test fun aQueuedMessageSentAfterARestartCarriesTheNewProcess(): Unit = runBlocking {
        serve(clientTools = true)
        val before = process()
        val first = connect(before)
        val chat = open(first)
        losesSends = true
        assertTrue(chat.submit("queued", emptyList(), emptyList()))
        eventually { asked.any { it.call.endsWith("/send") } }
        first.close()
        val lost = asked.last { it.call.endsWith("/send") }
        assertEquals(before.clientId, lost.clientId)
        asked.clear()
        losesSends = false
        val after = process()
        assertNotEquals(before.clientId, after.clientId)
        val second = connect(after)
        eventually { second.cloudOutbox!!.pending.value.isEmpty() }
        val sent = asked.last { it.call.endsWith("/send") }
        assertEquals(lost.body, sent.body)
        assertEquals(after.clientId, sent.clientId)
        // It may be sent before this client is registered: its device still says where it came from.
        assertEquals(JsonPrimitive("device-1"), sent.body!!["deviceId"])
        second.close()
    }

    private companion object {
        const val MODE = """{"providerId":"codex","modelId":"openai/gpt-5.6-sol","effort":"medium","serviceTier":null,"permissionMode":"auto"}"""
        val CARD = GenUiCard.ToolCall("at", "call1")
    }
}
