package com.slopus.happy.connection

import com.slopus.happy.agent.AgentClient
import com.slopus.happy.conversation.ConversationApi
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import mockwebserver3.MockResponse
import mockwebserver3.MockResponseBody
import mockwebserver3.MockWebServer
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import okio.BufferedSink
import org.junit.Assert.*
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.net.InetAddress
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit.SECONDS
import java.util.zip.GZIPOutputStream

class CloudHttpTest {
    private class Fixture(h2: Boolean) {
        private val leaf = HeldCertificate.Builder().addSubjectAlternativeName("127.0.0.1").build()
        private val roots = HandshakeCertificates.Builder().addTrustedCertificate(leaf.certificate).build()
        val protocols = CopyOnWriteArrayList<Protocol>()
        val client = OkHttpClient.Builder().sslSocketFactory(roots.sslSocketFactory(), roots.trustManager)
            .addNetworkInterceptor { chain ->
                protocols.add(chain.connection()!!.protocol())
                chain.proceed(chain.request())
            }.build()
        val server = MockWebServer().apply {
            useHttps(HandshakeCertificates.Builder().heldCertificate(leaf).build().sslSocketFactory())
            if (!h2) protocols = listOf(Protocol.HTTP_1_1)
            start(InetAddress.getByName("127.0.0.1"), 0)
        }
        val origin = AgentOrigin.parse("https://127.0.0.1:${server.port}")
        fun account(timeout: Long = 35_000) = HttpsTransport(origin, roots.sslSocketFactory(), requestTimeoutMillis = timeout, cloudClient = client)
        val transport = account()
        fun respond(body: String = "{}") = server.enqueue(MockResponse.Builder().body(body).build())
        fun take() = checkNotNull(server.takeRequest(3, SECONDS))
    }

    private fun exercise(h2: Boolean = true, block: suspend Fixture.() -> Unit) = runBlocking {
        val fixture = Fixture(h2)
        fixture.server.use {
            try { withTimeout(15_000) { fixture.block() } }
            finally { fixture.transport.close() }
        }
    }

    @Test fun productionSelectsOnlyCloudServerAccounts() = runBlocking {
        val cloud = checkNotNull(HappyCloud.serverOf(checkNotNull(HappyCloud.base), "team"))
        suspend fun pooled(origin: AgentOrigin, address: String = origin.host, tailcat: Boolean = false): Boolean {
            val connection = agentTransport(address, origin.port, origin.value, tailcat) as HttpsTransport
            return try { connection.cloud != null } finally { connection.close() }
        }
        assertTrue(pooled(cloud))
        assertFalse(pooled(cloud, cloud.value)) // A public pairing.
        assertFalse(pooled(cloud, tailcat = true))
        assertFalse(pooled(AgentOrigin.parse("${cloud.value}:8443")))
        assertFalse(pooled(AgentOrigin.parse("https://extra.${cloud.host}")))
        assertFalse(pooled(AgentOrigin.parse("https://self-hosted.example")))
        assertFalse(pooled(checkNotNull(HappyCloud.api)))
        assertFalse(pooled(checkNotNull(HappyCloud.accounts)))
    }

    @Test fun eventStreamDesktopChatAndComposerSendShareOneHttp2Connection() = exercise {
        val client = AgentClient(transport, "first", cloud = true)
        val api = ConversationApi { method, path, body, category -> client.send(method, path, body, category = category) }
        val waiting = GatedEvents()
        server.enqueue(waiting.response())
        val stream = client.events("cursor")
        try {
            assertEquals("data: first\n\n", withTimeout(2_000) { stream.read() }!!.decodeToString())
            val events = take()
            assertEquals("cursor", events.headers["Last-Event-ID"])
            assertEquals("text/event-stream", events.headers["Accept"])
            assertNull(events.headers["Accept-Encoding"])
            assertNull(events.headers["User-Agent"])
            assertEquals("1", events.headers["X-Happy-Image-Refs"])
            assertNull(stream.headers["content-encoding"])
            assertNull(stream.headers["content-length"])
            respond()
            client.send("GET", "/v0/bootstrap/desktop")
            respond()
            client.send("GET", "/v0/agents/a/bootstrap")
            respond()
            api.send("a", "stable-message-id", "hello", emptyList(), null)
            respond()
            transport.request("GET", "/v0/agents/a/messages?after=last%2Fid", "renewed")
            val requests = List(4) { take() }
            assertTrue(requests.all { it.connectionIndex == events.connectionIndex })
            assertEquals(List(5) { Protocol.HTTP_2 }, protocols)
            assertEquals("Bearer first", requests[0].headers["Authorization"])
            assertEquals("gzip", requests[0].headers["Accept-Encoding"])
            assertEquals(TailcatHttp.PROTOCOL.toString(), requests[0].headers[TailcatHttp.PROTOCOL_HEADER])
            assertEquals("1", requests[1].headers["X-Happy-Image-Refs"])
            assertTrue(requests[2].body!!.utf8().contains("\"id\":\"stable-message-id\""))
            assertEquals("application/json", requests[2].headers["Content-Type"])
            assertEquals("Bearer renewed", requests[3].headers["Authorization"])
            assertEquals("/v0/agents/a/messages?after=last%2Fid", requests[3].target)
            waiting.release.countDown()
            assertEquals("data: last\n\n", stream.readAll().decodeToString())
            assertEquals(0, transport.diagnostics().openFlows)
        } finally { waiting.release.countDown(); stream.close() }
    }

    @Test fun replacementThroughWrappedTransportRotatesThePoolAndLeavesOriginalReaderLive() = exercise {
        val credentials = AgentConnectionCredentials(origin.host, origin.port, "", "", origin.value, false)
        val endpoint = AgentEndpointTransport(AgentEndpoint(credentials) {}) { transport }
        val wrapped = TransportDiagnosticsRegistry().track("account", endpoint)
        val client = AgentClient(wrapped, "token", cloud = true)
        val first = GatedEvents()
        val second = GatedEvents()
        try {
            server.enqueue(first.response())
            val old = client.events(null)
            val oldConnection = take().connectionIndex
            assertNotNull(old.read())
            server.enqueue(second.response())
            val replacement = withContext(FreshCloudConnection) { client.events("last") }
            val newConnection = take().connectionIndex
            assertNotEquals(oldConnection, newConnection)
            assertNotNull(replacement.read())
            assertEquals(2, wrapped.diagnostics()!!.openFlows)
            respond()
            client.send("GET", "/v0/health")
            assertEquals(newConnection, take().connectionIndex)
            first.release.countDown()
            assertEquals("data: last\n\n", old.readAll().decodeToString())
            old.close()
            assertEquals(1, wrapped.diagnostics()!!.openFlows)
            second.release.countDown()
            assertEquals("data: last\n\n", replacement.readAll().decodeToString())
            replacement.close()
        } finally { first.release.countDown(); second.release.countDown(); wrapped.close() }
    }

    @Test fun http11FallbackKeepsQueriesAndDecodesChunkedEvents() = exercise(h2 = false) {
        server.enqueue(MockResponse.Builder().chunkedBody("data: one\n\n", 2).build())
        val stream = transport.stream("/v0/events/stream", "token")
        assertEquals("data: one\n\n", stream.readAll().decodeToString())
        stream.close()
        val events = take()
        respond()
        transport.request("GET", "/v0/health", "token", headers = mapOf("User-Agent" to "Happy Test", "If-None-Match" to "etag"))
        val read = take()
        assertEquals(events.connectionIndex, read.connectionIndex)
        assertEquals(origin.authority, read.headers["Host"])
        assertEquals("Happy Test", read.headers["User-Agent"])
        assertEquals("etag", read.headers["If-None-Match"])
        assertEquals(List(2) { Protocol.HTTP_1_1 }, protocols)
    }

    /** A real gzip member. The peer cannot finish it until the first event has been read. */
    private class GatedEvents : MockResponseBody {
        val release = CountDownLatch(1)
        private val output = ByteArrayOutputStream()
        private val gzip = GZIPOutputStream(output, true)
        private val first = run {
            gzip.write("data: first\n\n".toByteArray())
            gzip.flush()
            output.size()
        }
        private val bytes = run {
            gzip.use { it.write("data: last\n\n".toByteArray()) }
            output.toByteArray()
        }
        override val contentLength = bytes.size.toLong()
        override fun writeTo(sink: BufferedSink) {
            sink.write(bytes, 0, first).flush()
            if (release.await(8, SECONDS)) sink.write(bytes, first, bytes.size - first)
        }
        fun response() = MockResponse.Builder().addHeader("Content-Type", "text/event-stream")
            .addHeader("Content-Encoding", "gzip").body(this).build()
    }
}
