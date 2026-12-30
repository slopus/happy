package com.slopus.happy.connection

import android.content.Context
import android.os.SystemClock
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.artifacts.ArtifactSource
import com.slopus.happy.auth.ExpoSecureStore
import com.slopus.happy.browser.BrowserPolicy
import com.slopus.happy.browser.BrowserProxy
import com.slopus.happy.testing.SoftwareKeys
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.cancel
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockResponseBody
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import okhttp3.Credentials
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import okio.BufferedSink
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.ServerSocket
import java.net.Socket
import java.time.Duration
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/**
 * What of a Happy Cloud server's connection outlives a try, and must not
 * outlive the next: connections that died with nothing said while the phone
 * slept, a renewal of the access token stuck on one, and the page's own
 * proxy. Each is broken here, and the same client asked again.
 */
@RunWith(AndroidJUnit4::class)
class CloudRecoveryTest {
    /** The way to [to]: [sleep] loses every connection open on it, telling neither end; new ones pass. */
    private class Way(private val to: Int) {
        private val loopback = InetAddress.getByName("127.0.0.1")
        private val server = ServerSocket(0, 50, loopback)
        private val open = CopyOnWriteArrayList<Array<Any>>()
        private val sockets = CopyOnWriteArrayList<Socket>()
        val port get() = server.localPort

        init {
            thread(isDaemon = true) {
                while (true) {
                    val near = try { server.accept() } catch (_: Exception) { return@thread }
                    val far = Socket(loopback, to)
                    sockets += listOf(near, far)
                    val lost = arrayOf<Any>(false).also { open += it }
                    for ((from, into) in listOf(near to far, far to near)) thread(isDaemon = true) {
                        runCatching {
                            val bytes = ByteArray(16 * 1024)
                            while (true) {
                                val size = from.getInputStream().read(bytes)
                                if (lost[0] == true) continue
                                if (size < 0) break
                                into.getOutputStream().write(bytes, 0, size)
                            }
                        }
                        if (lost[0] != true) runCatching { into.close() }
                    }
                }
            }
        }

        fun sleep() = open.forEach { it[0] = true }

        fun close() {
            server.close()
            sockets.forEach { runCatching { it.close() } }
        }
    }

    private val leaf = HeldCertificate.Builder().addSubjectAlternativeName("127.0.0.1").build()
    private val roots = HandshakeCertificates.Builder().addTrustedCertificate(leaf.certificate).build()
    private val http = OkHttpClient.Builder().sslSocketFactory(roots.sslSocketFactory(), roots.trustManager).build()
    private val server = MockWebServer().apply {
        useHttps(HandshakeCertificates.Builder().heldCertificate(leaf).build().sslSocketFactory())
        start(InetAddress.getByName("127.0.0.1"), 0)
    }
    private val way = Way(server.port)
    private val origin = AgentOrigin.parse("https://127.0.0.1:${way.port}")
    private val transport = HttpsTransport(origin, roots.sslSocketFactory(), attachmentIdleMillis = 400, cloudClient = http, doubtAfterMillis = 200)
    private val client = AgentClient(transport, "token", cloud = true).apply { cloudDeadlineMillis = 500 }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    @After fun tearDown() {
        scope.cancel()
        runBlocking { transport.close() }
        way.close()
        server.close()
    }

    private fun test(block: suspend CoroutineScope.() -> Unit): Unit = runBlocking { withTimeout(12_000, block) }
    private fun respond(body: String = "{}") = server.enqueue(MockResponse.Builder().body(body).build())
    private suspend fun read() = client.send("GET", "/v0/artifacts/a1").text
    private suspend fun fails(block: suspend () -> Any) {
        val error = runCatching { block() }.exceptionOrNull()
        assertEquals("$error", AgentConnectionException.Reason.Unavailable, (error as? AgentConnectionException)?.reason)
    }

    /** Events that greet, then say nothing until [last]. */
    private class Events : MockResponseBody {
        val last = CountDownLatch(1)
        override val contentLength = 12L
        override fun writeTo(sink: BufferedSink) {
            sink.writeUtf8("data:1").flush()
            if (last.await(10, TimeUnit.SECONDS)) sink.writeUtf8("data:2").flush()
        }
        fun response() = MockResponse.Builder().addHeader("Content-Type", "text/event-stream").body(this).build()
    }

    @Test fun aSharedConnectionThatDiedInSleepCostsOneTryNotEveryOne() = test {
        respond("before")
        assertEquals("before", read())
        way.sleep()
        respond("after")
        fails { read() }
        assertEquals("after", read())
    }

    @Test fun theEventStreamsRetryLeavesADeadConnectionToo() = test {
        respond()
        read()
        way.sleep()
        val events = Events()
        server.enqueue(events.response())
        fails { client.eventsWithDeadline(null, 500) }
        val stream = client.eventsWithDeadline(null, 2_000)
        assertEquals("data:1", stream.read()!!.decodeToString())
        events.last.countDown()
        stream.close()
    }

    @Test fun backInFrontNothingWaitsOnAConnectionFromBefore() = test {
        respond("before")
        assertEquals("before", read())
        way.sleep()
        transport.resumed()
        respond("after")
        assertEquals("after", read())
    }

    @Test fun aReadGivenUpOnLeavesTheHealthyEventStreamAlone() = test {
        val events = Events()
        server.enqueue(events.response())
        val stream = client.events(null)
        assertEquals("data:1", stream.read()!!.decodeToString())
        server.enqueue(MockResponse.Builder().headersDelay(3, TimeUnit.SECONDS).body("late").build())
        fails { read() }
        respond("next")
        assertEquals("next", read())
        transport.resumed()
        respond("again")
        assertEquals("again", read())
        events.last.countDown()
        assertEquals("data:2", stream.read()!!.decodeToString())
        stream.close()
    }

    @Test fun aReadLeftEarlyKeepsTheConnection() = test {
        respond()
        read()
        server.enqueue(MockResponse.Builder().headersDelay(1, TimeUnit.SECONDS).body("late").build())
        val left = async(Dispatchers.IO) { read() }
        delay(50)
        left.cancelAndJoin()
        respond()
        read()
        assertEquals(1, List(3) { server.takeRequest().connectionIndex }.distinct().size)
    }

    @Test fun anArtifactsFileThatStallsIsGivenUpOnLongBeforeItsDeadline() = test {
        server.enqueue(MockResponse.Builder().bodyDelay(10, TimeUnit.SECONDS).body("late").build())
        fails { client.send("GET", "/v0/artifacts/a1/versions/1/files/README.md", category = RequestCategory.File) }
    }

    // The access token.

    private var now = 1_000_000L
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val connections by lazy {
        AgentConnections(
            secrets = ExpoSecureStore(context.getSharedPreferences(AgentConnections.SECRETS_PREFS, Context.MODE_PRIVATE), SoftwareKeys(), keychainService = AgentConnections.KEYCHAIN_SERVICE),
            registry = context.getSharedPreferences(AgentConnections.REGISTRY_PREFS, Context.MODE_PRIVATE),
            // Keeping a server reads its face, which is no part of this.
            makeTransport = {
                object : Transport {
                    override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory) = TransportResponse(404)
                    override suspend fun close() {}
                }
            },
            now = { now },
            serverAuth = ServerAuthClient(http, now = { now }),
        )
    }
    private val team = AgentOrigin.parse("https://happy.acme.example")

    private fun grant(tag: String): MockResponse = MockResponse.Builder().addHeader("Content-Type", "application/json")
        .body("""{"access_token":"${jwt(team.value, tag = tag)}","token_type":"Bearer","expires_in":600,"refresh_token":"refresh-$tag"}""").build()

    private suspend fun signedIn() = connections.addServer(
        team, OAuthCredential("jwt", "happy", "https://127.0.0.1:${way.port}/oauth/token", "refresh-0", "${team.value}/", userId = "u1"),
        AccessToken("access-0", now), fallbackName = "happy.acme.example",
    ).id

    private suspend fun bearer(id: String) = connections.bearer(id, connections.credentials(id)!!)

    @Test fun aTokenThatExpiredInSleepIsRenewedAtOnce() = test {
        val id = signedIn()
        server.enqueue(grant("one"))
        assertEquals(jwt(team.value, tag = "one"), bearer(id))
        way.sleep()
        now += 3_600_000
        server.enqueue(grant("two"))
        assertEquals(jwt(team.value, tag = "two"), bearer(id))
    }

    @Test fun whoeverLeavesARenewalLeavesAtOnceAndItsRotationIsKept() = test {
        val id = signedIn()
        server.enqueue(grant("one").newBuilder().headersDelay(1, TimeUnit.SECONDS).build())
        val asking = async(Dispatchers.IO) { bearer(id) }
        assertNotNull(server.takeRequest(3, TimeUnit.SECONDS))
        withTimeout(500) { asking.cancelAndJoin() }
        assertEquals(jwt(team.value, tag = "one"), bearer(id))
        assertEquals("refresh-one", connections.credentials(id)?.oauth?.refreshToken)
        assertEquals(1, server.requestCount)
    }

    @Test fun manyWaitOnOneRenewalNotOnOneEach() = test {
        val id = signedIn()
        server.enqueue(MockResponse.Builder().code(503).headersDelay(500, TimeUnit.MILLISECONDS).build())
        List(6) { async(Dispatchers.IO) { fails { bearer(id) } } }.awaitAll()
        assertEquals(1, server.requestCount)
        server.enqueue(grant("one"))
        assertEquals(jwt(team.value, tag = "one"), bearer(id))
    }

    // The page's proxy.

    @Test fun aPagesProxyOutlivesSleepWithItsListenerAndConnections() = test {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest) = MockResponse.Builder().body("hi").build()
        }
        val proxy = BrowserProxy(scope)
        val host = "http://acloud.happy-artifact.invalid"
        val page = proxy.open(BrowserProxy.Scope.Artifact(client, ArtifactSource.Catalog("a1"), 1, BrowserPolicy.Authority.of(host)!!, network = null), isolated = true)
        // The page's own port and credentials throughout, as WebView's.
        val port = proxy.port
        val web = OkHttpClient.Builder().proxy(Proxy(Proxy.Type.HTTP, InetSocketAddress(BrowserProxy.LOOPBACK, port)))
            .readTimeout(3, TimeUnit.SECONDS)
            .build()
        fun get(path: String) = web.newCall(Request.Builder().url(host + path).header("Proxy-Authorization", Credentials.basic(page.username, page.password)).build())
            .execute().use { it.code to it.body.string() }
        assertEquals(200 to "hi", get("/index.html"))
        assertEquals(200 to "hi", get("/api/data"))
        way.sleep()
        proxy.dropListener()
        org.robolectric.shadows.ShadowSystemClock.advanceBy(Duration.ofHours(1))
        assertTrue(SystemClock.elapsedRealtime() > 0)
        var opened: Pair<Int, String>? = null
        repeat(20) { if (opened == null) { opened = runCatching { get("/index.html") }.getOrNull(); if (opened == null) delay(100) } }
        assertEquals(200 to "hi", opened)
        assertEquals(200 to "hi", get("/api/data"))
        page.close()
    }
}
