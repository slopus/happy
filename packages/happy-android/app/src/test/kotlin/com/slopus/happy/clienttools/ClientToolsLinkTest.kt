package com.slopus.happy.clienttools

import android.content.Context
import android.os.Looper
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
import com.slopus.happy.testing.SoftwareKeys
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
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
import org.robolectric.Shadows.shadowOf
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList

/** Calls over a real session's own event stream: what may hold one up there, and what a background does to it. */
@RunWith(AndroidJUnit4::class)
class ClientToolsLinkTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val foreground = MutableStateFlow(true)
    private val agent = FakeAgent(json(CloudWire.BOOTSTRAP))
    /** "PUT <stream>" and "<call> <route>", in order. */
    private val said = CopyOnWriteArrayList<String>()
    /** The calls open on the server, as a registration lists them. */
    private val open = CopyOnWriteArrayList<String>()
    @Volatile private var snapshots: CompletableDeferred<Unit>? = null
    private lateinit var connections: AgentConnections
    private lateinit var id: String

    private val transport = object : Transport by agent {
        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
            fun ok(text: String) = TransportResponse(200, mapOf("content-type" to "application/json"), text.toByteArray())
            return when {
                path.startsWith("/v0/client-tools/streams/") -> { said += "PUT ${path.substringAfterLast('/')}"; ok("""{"handle":"android-1","calls":[${open.joinToString(",", transform = ::call)}]}""") }
                path.startsWith("/v0/client-tools/calls/") -> { said += path.removePrefix("/v0/client-tools/calls/").replace('/', ' '); TransportResponse(204) }
                path == "/v0/bootstrap/desktop" -> { snapshots?.await(); agent.request(method, path, credential, body, headers, category) }
                else -> agent.request(method, path, credential, body, headers, category)
            }
        }
    }

    private val did = CopyOnWriteArrayList<String>()
    private val screen = object : ClientToolsScreen {
        override fun currentView() = ClientToolsView("home")
        override suspend fun openLink(url: String) { did += url }
        override suspend fun switchTab(tab: String) { did += tab }
        override suspend fun createDraft(text: String, agentId: String?) = true
        override suspend fun openWebPage(url: String) = Unit
    }

    @Before fun setUp(): Unit = runBlocking {
        val secrets = context.getSharedPreferences("tools-link-secrets", Context.MODE_PRIVATE).also { it.edit().clear().commit() }
        val registry = context.getSharedPreferences("tools-link-registry", Context.MODE_PRIVATE).also { it.edit().clear().commit() }
        connections = AgentConnections(ExpoSecureStore(secrets, SoftwareKeys(), keychainService = AgentConnections.KEYCHAIN_SERVICE), registry, makeTransport = { agent })
        val origin = AgentOrigin.parse("https://acme.happy-clusters.com")
        id = connections.addServer(origin, OAuthCredential("jwt", "happy", "https://acme.happy-clusters.com/refresh", "refresh-1", origin.value, userId = Wire.USER), AccessToken("access-1", null), fallbackName = "acme").id
        agent.bootstrap = agent.bootstrap.with("health", json("""{"ready":true,"version":{"protocol":30,"daemon":"1.0"},"capabilities":{"clientTools":true}}"""))
    }

    @After fun tearDown() = scope.cancel()

    private fun json(text: String) = AgentClient.json.parseToJsonElement(text) as JsonObject
    private suspend fun eventually(what: String, check: () -> Boolean) = try {
        // Calls act on the main thread, which this one is.
        withTimeout(10_000) { while (!check()) { shadowOf(Looper.getMainLooper()).idle(); delay(5) } }
    } catch (e: Exception) { throw AssertionError("$what; did $did, said $said", e) }

    private fun call(id: String) = """{"id":"$id","agentId":"at","tool":"open_link","arguments":{"url":"happy://agents/$id"},"confirm":false,"attended":true,"confirmMs":120000,"timeoutMs":15000,"createdAt":1}"""
    private fun frame(id: String) = "event: client_tool.call\ndata: {\"call\":${call(id)}}\n\n"
    private fun hello(stream: String, gap: Boolean = false) = Wire.hello("c0", gap).replace("\"daemonId\"", "\"streamId\":\"$stream\",\"daemonId\"")

    private suspend fun connect(): AgentSession {
        val process = ClientToolsProcess(ClientToolAllowances(context.getSharedPreferences("tools-link-allowances", Context.MODE_PRIVATE))) { ClientToolsDevice("device-1", tablet = false, name = "Pixel", appVersion = "1.2.3") }
        val session = AgentSession(id, connections, File(context.cacheDir, "tools-link-${System.nanoTime()}/catalog.json"), foreground, scope, { transport }, clientToolsProcess = process)
        session.clientTools!!.show(screen, listOf("home"), active = true)
        agent.frames.send(hello("st1"))
        eventually("it registers") { session.phase.value == SyncPhase.Verified && "PUT st1" in said }
        return session
    }

    /** The home's snapshot is read again while the events after it wait: a call doesn't, whether it came alone or behind them. */
    @Test fun aCallWaitsForNoEventAheadOfIt(): Unit = runBlocking {
        val session = connect()
        val gate = CompletableDeferred<Unit>().also { snapshots = it }
        agent.frames.send(hello("st1", gap = true))
        eventually("the snapshot holds the journal") { session.phase.value == SyncPhase.P0Live }
        agent.frames.send((1..50).joinToString("") { Wire.frame("c$it", "surface.updated", json("{}")) } + frame("k1"))
        agent.frames.send(frame("k2"))
        eventually("both act and answer") { did.size == 2 && said.containsAll(listOf("k1 result", "k2 result")) }
        assertEquals("the journal still waits", SyncPhase.P0Live, session.phase.value)
        gate.complete(Unit)
        eventually("the journal goes on") { session.phase.value == SyncPhase.Verified }
        session.close()
    }

    /** Behind another app the old stream may be read once more before it closes; back in front it is always a new one. */
    @Test fun whatWaitedInTheStreamThroughABackgroundIsNotRun(): Unit = runBlocking {
        val session = connect()
        // The quickest return there is: the link never saw the app leave.
        val old = agent.frames
        val opened = agent.streamCursors.size
        session.backgrounded()
        old.send(frame("k1"))
        delay(100)
        agent.frames = Channel(Channel.UNLIMITED)
        open += "k2"
        session.returning()
        old.send(frame("k3"))
        session.foregrounded()
        eventually("a new stream opens") { agent.streamCursors.size > opened }
        agent.frames.send(hello("st2"))
        eventually("what is still open comes with the registration") { "k2 result" in said }
        agent.frames.send(frame("k4"))
        eventually("and calls come again") { "k4 result" in said }
        assertEquals(listOf("happy://agents/k2", "happy://agents/k4"), did.toList())
        assertTrue(said.none { it.startsWith("k1") || it.startsWith("k3") })
        session.close()
    }

    /** The usual return: the link stopped with the app and starts with it. */
    @Test fun callsComeAgainAfterALongBackground(): Unit = runBlocking {
        val session = connect()
        foreground.value = false
        session.backgrounded()
        eventually("the link stops") { session.phase.value == SyncPhase.Offline }
        delay(100)
        agent.frames = Channel(Channel.UNLIMITED)
        val opened = agent.streamCursors.size
        session.returning()
        foreground.value = true
        eventually("the link starts anew") { agent.streamCursors.size > opened }
        session.foregrounded()
        delay(200)
        assertEquals("one new stream, not two", opened + 1, agent.streamCursors.size)
        agent.frames.send(hello("st2"))
        eventually("it registers on the new stream") { "PUT st2" in said }
        agent.frames.send(frame("k1"))
        eventually("it acts") { "k1 result" in said }
        session.close()
    }
}
