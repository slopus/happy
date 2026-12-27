package com.slopus.happy.connection

import com.slopus.happy.agent.AgentClient
import com.slopus.happy.conversation.ConversationApi
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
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
        fun account(timeout: Long = 35_000, silence: Long = 30_000) =
            HttpsTransport(origin, roots.sslSocketFactory(), requestTimeoutMillis = timeout, cloudClient = client, pictureSilenceMillis = silence)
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

    @Test fun noRedirectNoCookiesAndNoAutomaticReplayOfPlainSend() = exercise {
        server.enqueue(MockResponse.Builder().code(302).addHeader("Location", "${origin.value}/other")
            .addHeader("Set-Cookie", "account=one; Secure").build())
        respond()
        assertEquals(302, transport.request("GET", "/v0/health", "one").status)
        assertEquals("/v0/health", take().target)
        assertEquals(1, server.requestCount)
        transport.request("GET", "/v0/config", "two")
        val next = take()
        assertNull(next.headers["Cookie"])
        assertEquals("Bearer two", next.headers["Authorization"])
        server.enqueue(MockResponse.Builder().code(503).addHeader("Retry-After", "0").body("busy").build())
        respond()
        val body = """{"id":"message","text":"hello"}""".toByteArray()
        assertEquals(503, transport.request("POST", "/v0/agents/a/send", "two", body).status)
        assertEquals("POST", take().method)
        assertEquals(3, server.requestCount)
        for (name in listOf("Host", "authorization", "Cookie", "Content-Length", "Proxy-Authorization", "Happy-Protocol")) {
            val failure = runCatching { transport.request("GET", "/v0/config", "token", headers = mapOf(name to "wrong")) }.exceptionOrNull()
            assertEquals(AgentConnectionException.Reason.InvalidResponse, (failure as AgentConnectionException).reason)
        }
        for (path in listOf("/v0/config\r\nInjected:", "/v0/../other", "/v0/config#fragment")) {
            val failure = runCatching { transport.request("GET", path, "token") }.exceptionOrNull()
            assertEquals(AgentConnectionException.Reason.InvalidResponse, (failure as AgentConnectionException).reason)
        }
        assertEquals(3, server.requestCount)
    }

    @Test fun accountsHaveSeparatePoolsEvenWithTheSameOriginAndTemplate() = exercise {
        val other = account()
        try {
            respond()
            transport.request("GET", "/v0/config", "first")
            val a = take()
            respond()
            other.request("GET", "/v0/config", "other")
            val b = take()
            assertNotEquals(a.connectionIndex, b.connectionIndex)
            transport.close()
            respond()
            other.request("GET", "/v0/health", "renewed")
            val renewed = take()
            assertEquals(b.connectionIndex, renewed.connectionIndex)
            assertEquals("Bearer renewed", renewed.headers["Authorization"])
            assertUnavailable { transport.request("GET", "/v0/config", "closed") }
            assertUnavailable { transport.stream("/v0/events/stream", "closed") }
            assertEquals(3, server.requestCount)
        } finally { other.close() }
    }

    @Test fun filesProgressAndOtherMutationsUseTheOriginalTlsPath() = exercise(h2 = false) {
        val route = "/v0/agents/a/send"
        val plain = """{"text":"hi","id":"stable"}""".toByteArray()
        suspend fun raw(method: String, path: String, data: ByteArray? = null, category: RequestCategory = RequestCategory.Query) {
            respond()
            transport.request(method, path, "token", data, category = category)
            assertEquals("close", take().headers["Connection"])
        }
        raw("GET", "/v0/config", category = RequestCategory.File)
        raw("PUT", "/v0/agents/a/attachments", plain, RequestCategory.File)
        raw("POST", "/v0/tasks", plain)
        raw("POST", route, """{"text":"hi"}""".toByteArray())
        raw("POST", route, """{"text":"hi","id":7}""".toByteArray())
        raw("POST", route, """{"text":"hi","id":"stable","forward":{}}""".toByteArray())
        raw("POST", route, """{"text":"hi","id":"stable","content":[{}]}""".toByteArray())
        var written = 0
        withContext(BodyProgress { _, bytes -> written = bytes }) { raw("POST", route, plain) }
        assertEquals(plain.size, written)
        assertTrue(protocols.isEmpty())
    }

    /** Avatars, icons and chat pictures share the account's connection; uploads and other files keep their own. */
    @Test fun picturesShareTheApiConnection() = exercise {
        respond()
        transport.request("GET", "/v0/health", "token")
        val api = take()
        respond("avatar")
        assertEquals("avatar", transport.request("GET", "/v0/bots/one/avatar?size=128", "token", category = RequestCategory.Picture).text)
        assertEquals(api.connectionIndex, take().connectionIndex)
        server.enqueue(MockResponse.Builder().code(206).addHeader("Content-Range", "bytes 0-3/9").body("part").build())
        val part = transport.request("GET", "/v0/agents/a/attachments/b", "token", headers = mapOf("Range" to "bytes=0-3"), category = RequestCategory.Picture)
        assertEquals(206, part.status)
        assertEquals("bytes 0-3/9", part.headers["content-range"])
        val ranged = take()
        assertEquals("bytes=0-3", ranged.headers["Range"])
        assertEquals(api.connectionIndex, ranged.connectionIndex)
        assertEquals(List(3) { Protocol.HTTP_2 }, protocols)
    }

    /** OkHttp's Dispatcher allows five calls a host only to asynchronous ones: every place in the queue is on the wire, and an API call still gets through. */
    @Test fun aFullPictureQueueReadsAtOnceAndLeavesRoomForApiCalls() = exercise {
        assertEquals(5, client.dispatcher.maxRequestsPerHost)
        val drawn = CountDownLatch(1)
        val asked = java.util.concurrent.atomic.AtomicInteger()
        server.dispatcher = object : mockwebserver3.Dispatcher() {
            override fun dispatch(request: mockwebserver3.RecordedRequest): MockResponse {
                if ("/avatar" in request.target) {
                    asked.incrementAndGet()
                    drawn.await(8, SECONDS)
                }
                return MockResponse.Builder().body("{}").build()
            }
        }
        val queue = com.slopus.happy.media.PictureQueue.reading(cloud = true)
        try {
            // The connection is up, as it is once the app has started: what comes at once shares it.
            transport.request("GET", "/v0/health", "token")
            coroutineScope {
                val pictures = List(20) { bot ->
                    async(kotlinx.coroutines.Dispatchers.IO) { queue.read("$bot") { transport.request("GET", "/v0/bots/$bot/avatar", "token", category = RequestCategory.Picture) } }
                }
                withTimeout(5_000) { while (asked.get() < 16) kotlinx.coroutines.delay(5) }
                kotlinx.coroutines.delay(100)
                assertEquals(16, asked.get())
                assertEquals("{}", withTimeout(2_000) { transport.request("GET", "/v0/config", "token") }.text)
                assertEquals(16, asked.get())
                drawn.countDown()
                pictures.forEach { assertEquals("{}", it.await().text) }
            }
            assertEquals(1, List(22) { take().connectionIndex }.distinct().size)
        } finally { drawn.countDown(); queue.close() }
    }

    @Test fun onlyReadsOfPicturesShareTheApiConnection() = exercise(h2 = false) {
        respond()
        transport.request("PUT", "/v0/profile/photo", "token", byteArrayOf(1), category = RequestCategory.Picture)
        assertEquals("close", take().headers["Connection"])
        respond()
        transport.request("POST", "/v0/agents/a/send", "token", """{"text":"hi","id":"stable"}""".toByteArray(), category = RequestCategory.Picture)
        assertEquals("close", take().headers["Connection"])
        assertTrue(protocols.isEmpty())
    }

    @Test fun aSilentPictureIsGivenUpOnAndASlowOneIsNot() = exercise {
        val quick = account(timeout = 500, silence = 1_000)
        try {
            // Longer than a query may take, never silent for a second.
            server.enqueue(MockResponse.Builder().body("0123456789").throttleBody(2, 300, java.util.concurrent.TimeUnit.MILLISECONDS).build())
            assertEquals("0123456789", quick.request("GET", "/v0/bots/one/avatar", "token", category = RequestCategory.Picture).text)
            server.enqueue(MockResponse.Builder().bodyDelay(4, SECONDS).body("late").build())
            withTimeout(3_000) { assertUnavailable { quick.request("GET", "/v0/bots/two/avatar", "token", category = RequestCategory.Picture) } }
            assertEquals(0, quick.diagnostics().openFlows)
        } finally { quick.close() }
    }

    @Test fun resettingPicturesStopsThemAndResettingQueriesDoesNot() = exercise {
        coroutineScope {
            server.enqueue(MockResponse.Builder().headersDelay(600, java.util.concurrent.TimeUnit.MILLISECONDS).body("drawn").build())
            val kept = async(start = CoroutineStart.UNDISPATCHED) { transport.request("GET", "/v0/bots/one/avatar", "token", category = RequestCategory.Picture) }
            take()
            transport.reset(RequestCategory.Query)
            assertEquals("drawn", kept.await().text)
            server.enqueue(MockResponse.Builder().headersDelay(2, SECONDS).body("late").build())
            val gone = async(start = CoroutineStart.UNDISPATCHED) { assertUnavailable { transport.request("GET", "/v0/bots/one/avatar", "token", category = RequestCategory.Picture) } }
            take()
            transport.reset(RequestCategory.Picture)
            withTimeout(1_000) { gone.await() }
        }
    }

    private suspend fun assertUnavailable(block: suspend () -> Any) {
        val error = runCatching { block() }.exceptionOrNull()
        assertEquals(AgentConnectionException.Reason.Unavailable, (error as AgentConnectionException).reason)
    }

    @Test fun cancelAndCategoryResetsStopOnlyTheSelectedBlockedCalls() = exercise {
        val events = GatedEvents()
        server.enqueue(events.response())
        val stream = transport.stream("/v0/events/stream", "token")
        assertNotNull(stream.read())
        val connection = take().connectionIndex
        try {
            coroutineScope {
                val reading = async(start = CoroutineStart.UNDISPATCHED) { assertUnavailable { stream.read() ?: error("EOF") } }
                server.enqueue(MockResponse.Builder().headersDelay(2, SECONDS).body("late").build())
                val query = async(start = CoroutineStart.UNDISPATCHED) { assertUnavailable { transport.request("GET", "/v0/config", "token") } }
                assertEquals(connection, take().connectionIndex)
                assertEquals(2, transport.diagnostics().openFlows)
                transport.reset(RequestCategory.File)
                assertEquals(2, transport.diagnostics().openFlows)
                transport.reset(RequestCategory.Query)
                withTimeout(1_000) { query.await() }
                assertEquals(1, transport.diagnostics().openFlows)
                assertTrue(reading.isActive)
                respond()
                transport.request("GET", "/v0/config", "token")
                assertNotEquals(connection, take().connectionIndex)
                transport.reset(RequestCategory.Realtime)
                withTimeout(1_000) { reading.await() }
                assertEquals(0, transport.diagnostics().openFlows)
            }
        } finally { events.release.countDown(); stream.close() }
    }

    @Test fun noStarvationWithMoreStreamsThanOkHttpAsyncSlotsAndResetClosesThemAll() = exercise {
        val gated = List(6) { GatedEvents() }
        try {
            val streams = gated.map {
                server.enqueue(it.response())
                transport.stream("/v0/events/stream", "token").also { stream -> assertNotNull(stream.read()) }
            }
            respond("ready")
            assertEquals("ready", withTimeout(2_000) { transport.request("GET", "/v0/config", "token") }.text)
            assertEquals(6, transport.diagnostics().openFlows)
            assertEquals(1, List(7) { take().connectionIndex }.distinct().size)
            transport.reset()
            assertEquals(0, transport.diagnostics().openFlows)
            streams.forEach { stream -> assertUnavailable { stream.read() ?: error("EOF") }; stream.close() }
            respond()
            transport.request("GET", "/v0/config", "token")
            assertEquals(0, take().exchangeIndex)
        } finally { gated.forEach { it.release.countDown() } }
    }

    @Test fun ownDeadlineStreamSilenceAndCallerCancellationRemainDistinct() = exercise {
        val short = account(timeout = 600)
        val events = GatedEvents()
        try {
            server.enqueue(MockResponse.Builder().bodyDelay(2, SECONDS).body("late").build())
            assertUnavailable { short.request("GET", "/v0/health", "token") }
            assertEquals(0, short.diagnostics().openFlows)
            server.enqueue(events.response())
            val stream = short.stream("/v0/events/stream", "token", silenceMillis = 500)
            assertNotNull(stream.read())
            assertUnavailable { stream.read() ?: error("EOF") }
            assertEquals(0, short.diagnostics().openFlows)
            server.enqueue(MockResponse.Builder().headersDelay(2, SECONDS).body("late").build())
            val error = runCatching { withTimeout(100) { short.stream("/v0/events/stream", "token") } }.exceptionOrNull()
            assertTrue(error is TimeoutCancellationException)
            assertEquals(0, short.diagnostics().openFlows)
            respond("recovered")
            assertEquals("recovered", short.request("GET", "/v0/health", "token").text)
        } finally { events.release.countDown(); short.close() }
    }

    @Test fun closeCancelsBlockedStreamReadsAndQueriesOnRetiredAndCurrentConnections() = exercise {
        val events = GatedEvents()
        try {
            server.enqueue(events.response())
            val stream = transport.stream("/v0/events/stream", "token")
            assertNotNull(stream.read())
            take()
            transport.reset(RequestCategory.Query)
            coroutineScope {
                val reading = async(start = CoroutineStart.UNDISPATCHED) { assertUnavailable { stream.read() ?: error("EOF") } }
                server.enqueue(MockResponse.Builder().headersDelay(2, SECONDS).body("late").build())
                val query = async(start = CoroutineStart.UNDISPATCHED) { assertUnavailable { transport.request("GET", "/v0/config", "token") } }
                take()
                transport.close()
                withTimeout(1_000) { reading.await(); query.await() }
                assertEquals(0, transport.diagnostics().openFlows)
            }
        } finally { events.release.countDown() }
    }

    @Test fun pooledTlsUsesPlatformTrustAndVerifiesTheOriginBeforeSendingCredentials() = exercise {
        val unknown = HttpsTransport(origin, cloudClient = OkHttpClient())
        val loopback = client.newBuilder().dns(object : okhttp3.Dns {
            override fun lookup(hostname: String) = listOf(InetAddress.getByName("127.0.0.1"))
        }).build()
        val mismatched = HttpsTransport(AgentOrigin.parse("https://localhost:${origin.port}"), cloudClient = loopback)
        try {
            for (account in listOf(unknown, mismatched)) {
                val failure = runCatching { account.request("GET", "/v0/health", "must-not-arrive") }.exceptionOrNull()
                assertEquals(NetworkFailure.Tls, NetworkFailure.of(failure))
                assertEquals(0, account.diagnostics().openFlows)
            }
            assertEquals(0, server.requestCount)
        } finally { unknown.close(); mismatched.close() }
    }

    @Test fun bufferedGzipPreservesResponseMetadataAndExplicitNegotiation() = exercise {
        val bytes = "one line\n".repeat(10_000).toByteArray()
        val compressed = ByteArrayOutputStream().also { out -> GZIPOutputStream(out).use { it.write(bytes) } }.toByteArray()
        server.enqueue(MockResponse.Builder().addHeader("Content-Encoding", "gzip").addHeader("ETag", "tag")
            .body(okio.Buffer().write(compressed)).build())
        val response = transport.request("GET", "/v0/bootstrap/desktop", "token")
        assertArrayEquals(bytes, response.body)
        assertEquals("gzip", take().headers["Accept-Encoding"])
        assertNull(response.headers["content-encoding"])
        assertEquals(bytes.size.toString(), response.headers["content-length"])
        assertEquals("tag", response.headers["etag"])
        respond()
        transport.request("GET", "/v0/config", "token", headers = mapOf("Accept-Encoding" to "identity"))
        assertEquals(listOf("identity"), take().headers.values("Accept-Encoding"))
    }
}
