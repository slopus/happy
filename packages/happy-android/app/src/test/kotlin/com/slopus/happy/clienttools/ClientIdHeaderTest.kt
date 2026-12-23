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

    private suspend fun connect(process: ClientToolsProcess): AgentSession {
        val session = AgentSession(id, connections, disk, foreground, scope, { transport }, clientToolsProcess = process)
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
