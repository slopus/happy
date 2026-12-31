package com.slopus.happy.browser

import com.slopus.happy.agent.AgentClient
import com.slopus.happy.artifacts.ArtifactSource
import com.slopus.happy.spaces.Space
import com.slopus.happy.spaces.SpacePage
import com.slopus.happy.connection.AgentConnectionException
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.connection.TransportSocket
import com.slopus.happy.links.ComputerRefusal
import com.slopus.happy.links.ComputerRefusedException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.runTest
import okhttp3.Credentials
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread

/**
 * [BrowserProxy] end to end against a byte-level fake daemon (iOS's
 * HostedBrowserTests / HostedBrowserFailureTests, without WebKit): the
 * client is OkHttp through the loopback proxy, the daemon a local socket
 * standing in for the agent's Tailcat socket.
 */
@RunWith(RobolectricTestRunner::class)
class BrowserProxyTest {
    /** The agent's socket: counts connections, records every request head, answers by path. */
    private class Daemon {
        val server = ServerSocket(0, 50, InetAddress.getLoopbackAddress())
        val connections = AtomicInteger()
        val ended = AtomicInteger()
        val heads = CopyOnWriteArrayList<String>()
        val nextEvent = Semaphore(0)

        init {
            thread(isDaemon = true) {
                while (true) {
                    val socket = try {
                        server.accept()
                    } catch (_: Exception) {
                        return@thread
                    }
                    connections.incrementAndGet()
                    thread(isDaemon = true) {
                        try {
                            serve(socket)
                        } catch (_: Exception) {
                        } finally {
                            ended.incrementAndGet()
                        }
                    }
                }
            }
        }

        private fun serve(socket: Socket): Unit = socket.use {
            val input = socket.getInputStream()
            val output = socket.getOutputStream()
            while (true) {
                val head = StringBuilder()
                while (!head.endsWith("\r\n\r\n")) {
                    val byte = input.read()
                    if (byte < 0) return
                    head.append(byte.toChar())
                }
                val text = head.toString()
                heads += text
                val length = Regex("(?i)content-length: (\\d+)").find(text)?.groupValues?.get(1)?.toInt() ?: 0
                val body = ByteArray(length).also { var read = 0; while (read < length) read += input.read(it, read, length - read) }
                val target = text.substringBefore("\r\n").split(' ')[1]
                val keepAlive = text.contains("Connection: keep-alive")
                // A live artifact's proxy, and the destinations it opens: localhost:4191 is its dev server.
                if (text.startsWith("CONNECT /v0/workspaces/host1/proxy ") || text.startsWith("CONNECT /v0/artifacts/live1/proxy ") || text.startsWith("CONNECT /v0/networks/host/proxy ") || text.startsWith("CONNECT localhost:4191 ") || text.startsWith("CONNECT cdn.example.com:80 ")) {
                    output.write("HTTP/1.1 200 Connection Established\r\n\r\n".toByteArray())
                    output.flush()
                    continue
                }
                if (text.startsWith("CONNECT secure.example:443 ")) {
                    // TLS follows, which this daemon doesn't speak.
                    output.write("HTTP/1.1 200 Connection Established\r\n\r\n".toByteArray())
                    output.flush()
                    return
                }
                if (text.startsWith("CONNECT public.test:") || text.startsWith("CONNECT localhost:3128 ")) {
                    // Happy Cloud's network carries only its loopback, and none of its reserved ports.
                    val refusal = """{"error":"Destination not allowed","code":"destination_not_allowed"}"""
                    output.write("HTTP/1.1 403 Forbidden\r\nContent-Type: application/json\r\nContent-Length: ${refusal.length}\r\n\r\n$refusal".toByteArray())
                    output.flush()
                    return
                }
                if (text.startsWith("CONNECT localhost:4193 ")) {
                    output.write("HTTP/1.1 200 Connection Established\r\n\r\n".toByteArray())
                    output.flush()
                    continue
                }
                // Happy Cloud's twin to a port nothing listens on: it opens, then ends.
                if (text.contains("Host: localhost:4193")) return
                if (text.startsWith("CONNECT localhost:4192 ")) {
                    output.write("HTTP/1.1 200 Connection Established\r\n\r\n".toByteArray())
                    output.flush()
                    continue
                }
                when {
                    text.contains("Host: localhost:4192") -> {
                        // A dev server that lets an idle keep-alive go after one answer, as Node does after five seconds.
                        val answer = "once:$target"
                        output.write("HTTP/1.1 200 OK\r\nContent-Length: ${answer.length}\r\n\r\n$answer".toByteArray())
                        output.flush()
                        return
                    }
                    text.contains("Host: localhost:4191") || text.contains("Host: cdn.example.com") -> {
                        val answer = "site:$target"
                        output.write("HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: ${answer.length}\r\n\r\n$answer".toByteArray())
                    }
                    target.startsWith("/v0/spaces/") && target.substringBefore('?').endsWith("/events") -> {
                        output.write("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n".toByteArray())
                        fun event(id: Int) {
                            val frame = "id: $id\ndata: {\"cursor\":$id}\n\n"
                            output.write("${frame.length.toString(16)}\r\n$frame\r\n".toByteArray())
                            output.flush()
                        }
                        event(8)
                        // Only a client that already received the first event can unlock the next one.
                        if (!nextEvent.tryAcquire(5, TimeUnit.SECONDS)) return
                        event(9)
                        output.write("0\r\n\r\n".toByteArray())
                    }
                    target.startsWith("/v0/spaces/") -> {
                        val answer = "space:".toByteArray() + body
                        output.write(("HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Security-Policy: sandbox allow-scripts; connect-src 'self'\r\n" +
                            "Set-Cookie: session=private\r\nContent-Length: ${answer.size}\r\nETag: v2\r\n\r\n").toByteArray() + answer)
                    }
                    target.startsWith("/v0/artifacts/a1/api/echo") -> {
                        val answer = "echo:" + body.decodeToString()
                        output.write("HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nSet-Cookie: a=1\r\nSet-Cookie: b=2\r\nContent-Length: ${answer.length}\r\n\r\n$answer".toByteArray())
                    }
                    target.startsWith("/v0/artifacts/a1/api/chunks") ->
                        output.write("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n3\r\none\r\n0\r\nX-Done: yes\r\n\r\n".toByteArray())
                    target.startsWith("/v0/artifacts/a1/api/conflict") ->
                        output.write("HTTP/1.1 409 Conflict\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}".toByteArray())
                    target.startsWith("/v0/artifacts/a1/api/eof") -> {
                        output.write("HTTP/1.1 200 OK\r\n\r\nuntil-close".toByteArray())
                        output.flush()
                        return
                    }
                    target.startsWith("/v0/artifacts/a1/api/truncated") -> {
                        output.write("HTTP/1.1 200 OK\r\nContent-Length: 50\r\n\r\nshort".toByteArray())
                        output.flush()
                        return
                    }
                    target == "/v0/artifacts/a1/versions/3/files/index.html" ->
                        output.write("HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Security-Policy: sandbox allow-scripts\r\nContent-Length: 2\r\nConnection: close\r\n\r\nhi".toByteArray())
                    else -> output.write("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n".toByteArray())
                }
                output.flush()
                if (!keepAlive) return
            }
        }

        fun close() = server.close()
    }

    /** A site the phone reaches itself, as `public.test` ([directs]): answers `phone:<target>`. */
    private class Site {
        val server = ServerSocket(0, 50, InetAddress.getLoopbackAddress())
        val connections = AtomicInteger()
        val url get() = "http://public.test:${server.localPort}"

        init {
            thread(isDaemon = true) {
                while (true) {
                    val socket = try {
                        server.accept()
                    } catch (_: Exception) {
                        return@thread
                    }
                    connections.incrementAndGet()
                    thread(isDaemon = true) {
                        runCatching {
                            socket.use {
                                val input = it.getInputStream()
                                while (true) {
                                    val head = StringBuilder()
                                    while (!head.endsWith("\r\n\r\n")) {
                                        val byte = input.read()
                                        if (byte < 0) return@use
                                        head.append(byte.toChar())
                                    }
                                    val answer = "phone:" + head.toString().substringBefore("\r\n").split(' ')[1]
                                    it.getOutputStream().write("HTTP/1.1 200 OK\r\nContent-Length: ${answer.length}\r\n\r\n$answer".toByteArray())
                                    it.getOutputStream().flush()
                                }
                            }
                        }
                    }
                }
            }
        }

        fun close() = server.close()
    }

    private class Sockets(val port: Int, private val hostWorkspace: Boolean = false) : Transport {
        val lookups = CopyOnWriteArrayList<String>()
        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
            lookups += "$method $path"
            if (hostWorkspace && path == "/v0/workspaces") {
                val response = """{"workspaces":[{"id":"host1","status":"active","compute":{"type":"host"}}]}"""
                return TransportResponse(200, body = response.toByteArray())
            }
            throw AgentConnectionException(AgentConnectionException.Reason.Unavailable)
        }

        override suspend fun socket(): TransportSocket = LocalSocket(Socket(InetAddress.getLoopbackAddress(), port))
        override suspend fun close() {}
    }

    private lateinit var daemon: Daemon
    private lateinit var scope: CoroutineScope
    private lateinit var proxy: BrowserProxy
    private lateinit var page: BrowserProxy.Page
    private lateinit var http: OkHttpClient
    private lateinit var client: AgentClient
    @Volatile private var site: Site? = null
    /** What the phone dialed itself, past a network's loopback. */
    private val directs = CopyOnWriteArrayList<String>()
    private val origin = "http://aeachtest.happy-artifact.invalid"

    @Before fun setUp() {
        daemon = Daemon()
        scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        proxy = BrowserProxy(scope)
        BrowserDirect.dialer = { authority ->
            directs += authority.text
            val site = site?.takeIf { authority.host == "public.test" } ?: throw BrowserException(BrowserException.Kind.Upstream, 502)
            LocalSocket(Socket(InetAddress.getLoopbackAddress(), site.server.localPort))
        }
        client = AgentClient(Sockets(daemon.server.localPort), "device-token")
        val authority = BrowserPolicy.Authority.of(origin)!!
        page = proxy.open(BrowserProxy.Scope.Artifact(client, ArtifactSource.Catalog("a1"), 3, authority, network = null), webView = false)
        http = OkHttpClient.Builder()
            .proxy(Proxy(Proxy.Type.HTTP, InetSocketAddress(BrowserProxy.LOOPBACK, proxy.port)))
            .proxyAuthenticator { _, response -> response.request.newBuilder().header("Proxy-Authorization", Credentials.basic(page.username, page.password)).build() }
            .readTimeout(10, TimeUnit.SECONDS)
            .build()
    }

    @After fun tearDown() {
        BrowserDirect.dialer = null
        page.close()
        proxy.shutdown()
        scope.cancel()
        daemon.close()
    }

    private fun through(page: BrowserProxy.Page) = http.newBuilder()
        .proxyAuthenticator { _, response -> response.request.newBuilder().header("Proxy-Authorization", Credentials.basic(page.username, page.password)).build() }
        .build()

    @Test fun aSpaceUsesTheArtifactSandboxOnlyOnItsOwnOrigin() {
        val url = "http://aspace.happy-artifact.invalid"
        val id = "lunchballot0000000000001"
        val space = Space(id, "html", "Test", "u1", "revision", 1, 2)
        val draft = SpacePage(space, true, 2, "Draft", setOf("index.html", "two words.png"))
        val cloud = AgentClient(Sockets(daemon.server.localPort), "device-token", cloud = true)
        val route = BrowserProxy.Scope.Space(cloud, BrowserPolicy.Authority.of(url)!!, draft)
        assertTrue(runCatching { proxy.open(route) }.isFailure)
        val profile = proxy.open(route, webView = true, isolated = true)
        val browser = through(profile)
        fun call(request: Request.Builder) = browser.newCall(request.build()).execute()
        fun get(url: String) = call(Request.Builder().url(url))
        get("$url/index.html").use {
            assertEquals(200, it.code)
            assertEquals(listOf("sandbox allow-scripts allow-same-origin; connect-src 'self'"), it.headers("Content-Security-Policy"))
            assertEquals(null, it.header("Permissions-Policy"))
            assertEquals(null, it.header("Access-Control-Allow-Origin"))
            assertEquals("private, no-store", it.header("Cache-Control"))
            assertEquals(null, it.header("Set-Cookie"))
        }
        assertTrue(daemon.heads.single().startsWith("GET /v0/spaces/$id/versions/2/files/index.html "))
        val api = "$url/api/v1/kv/ballot"
        for (other in listOf("null", origin, "https://example.org")) {
            call(Request.Builder().url(api).header("Origin", other)).use { assertEquals(403, it.code) }
        }
        call(Request.Builder().url(api).header("Sec-Fetch-Site", "cross-site")).use { assertEquals(403, it.code) }
        assertEquals(1, daemon.heads.size)
        call(Request.Builder().url(api).put("vote".toRequestBody()).header("Origin", url).header("Cookie", "private")
            .header("If-Match", "v1").header("Authorization", "Bearer bogus").header("Content-Type", "application/json")).use {
            assertEquals("space:vote", it.body.string())
            assertEquals("v2", it.header("ETag"))
        }
        val request = daemon.heads.last()
        assertTrue(request.startsWith("PUT /v0/spaces/$id/preview/api/v1/kv/ballot "))
        assertTrue(request.contains("Authorization: Bearer device-token"))
        assertTrue(request.contains("If-Match: v1"))
        assertFalse(request.contains("bogus") || request.contains("private"))
        for (bad in listOf("$url/memory-access", "$url/api/other", "$url/publish", "$url/other.html")) {
            get(bad).use { assertEquals(bad, 403, it.code) }
        }
        // Like any Cloud artifact without a source, there is no other network to borrow.
        for (external in listOf("$origin/index.html", "http://public.test/")) {
            get(external).use { assertEquals(503, it.code) }
        }
        // Even a same-origin request cannot change native grants.
        for (grant in listOf("$url/memory-access", "$url/preview/memory-access", "$url/v0/spaces/$id/memory-access")) {
            call(Request.Builder().url(grant).put("""{"access":"write"}""".toRequestBody()).header("Origin", url)).use { assertEquals(403, it.code) }
            call(Request.Builder().url(grant).delete().header("Origin", url)).use { assertEquals(403, it.code) }
        }
        assertEquals(2, daemon.heads.size)
        assertTrue(directs.isEmpty())
        assertEquals("/v0/spaces/$id/api/v1/kv", SpaceBridge.path("/api/v1/kv", draft.copy(preview = false, number = 1)))
        for (path in listOf("/api/v1/../publish", "/api/v1/%2e%2e/other", "/api/v1/%252F", "/api/v1/%5c", "//host/file")) {
            assertTrue(path, runCatching { SpaceBridge.path(path, draft) }.isFailure)
        }
        assertTrue(runCatching { SpaceBridge.response(HttpHead("HTTP/1.1 302 Found", listOf("Location" to "https://example.org"))) }.isFailure)
        profile.close()
    }

    @Test fun spaceUsesTheSourcelessArtifactNetworkForExternalResources() {
        val transport = Sockets(daemon.server.localPort, hostWorkspace = true)
        val paired = AgentClient(transport, "device-token")
        val url = "http://aspace.happy-artifact.invalid"
        val space = Space("lunchballot0000000000001", "html", "Test", "u1", "revision", 1, 2)
        val live = SpacePage(space, false, 1, "Test", setOf("index.html", "app.js"))
        val profile = proxy.open(BrowserProxy.Scope.Space(paired, BrowserPolicy.Authority.of(url)!!, live), isolated = true)
        try {
            val browser = through(profile)
            browser.newCall(Request.Builder().url("$url/app.js").build()).execute().use { assertEquals(200, it.code) }
            assertTrue(transport.lookups.isEmpty())
            assertTrue(daemon.heads.single().startsWith("GET /v0/spaces/${space.id}/versions/1/files/app.js "))
            browser.newCall(Request.Builder().url("http://cdn.example.com/lib.js").build()).execute().use {
                assertEquals("site:/lib.js", it.body.string())
            }
            assertEquals(listOf("GET /v0/workspaces"), transport.lookups)
            val tunnel = daemon.heads.single { it.startsWith("CONNECT /v0/") }
            assertTrue(tunnel.startsWith("CONNECT /v0/workspaces/host1/proxy "))
            assertTrue(tunnel.contains("Authorization: Bearer device-token"))
            assertTrue(daemon.heads.filter { !it.contains(" /v0/") }.none { it.contains("device-token") || it.contains("Proxy-Authorization:") })
            assertTrue(directs.isEmpty())
        } finally {
            profile.close()
        }
    }

    @Test fun spaceAndArtifactRespectTheSameServerSandbox() {
        val sandbox = "sandbox allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads"
        for (policy in listOf(null, sandbox, "$sandbox; default-src 'self'")) {
            val server = HttpHead("HTTP/1.1 200 OK", listOfNotNull(policy?.let { "Content-Security-Policy" to it }))
            val artifact = server.artifactResponse()
            val space = SpaceBridge.response(server)
            assertEquals(artifact.value("Content-Security-Policy"), space.value("Content-Security-Policy"))
            assertEquals(1, space.fields.count { it.first.equals("Content-Security-Policy", true) })
        }
    }

    /** The SDK fetches relative URLs from the same synthetic origin as an HTML artifact. */
    @Test fun spaceSdkPreservesJsonWritesAndStreamsEventsBeforeTheAnswerEnds() {
        val id = "lunchballot0000000000001"
        val space = Space(id, "html", "Lunch ballot", "u1", "revision", 1, 2)
        for (preview in listOf(false, true)) {
            val url = "http://aspace${if (preview) "draft" else "live"}.happy-artifact.invalid/api/v1"
            val prefix = "/v0/spaces/$id${if (preview) "/preview" else ""}/api/v1"
            val bundle = SpacePage(space, preview, if (preview) 2 else 1, space.title, setOf("index.html"))
            val profile = proxy.open(BrowserProxy.Scope.Space(client, BrowserPolicy.Authority.of(url)!!, bundle), isolated = true)
            val browser = through(profile)
            fun request(path: String) = Request.Builder().url(url + path).header("Origin", url.substringBefore("/api/v1"))
                .header("Sec-Fetch-Site", "same-origin")
            fun write(method: String, path: String, payload: String, condition: Pair<String, String>? = null) {
                val bytes = payload.toByteArray()
                val call = request(path).method(method, bytes.toRequestBody()).header("content-type", "application/json").header("accept", "application/json")
                if (condition != null) call.header(condition.first, condition.second)
                browser.newCall(call.build()).execute().use {
                    assertEquals(200, it.code)
                    assertEquals(null, it.header("Access-Control-Allow-Origin"))
                    org.junit.Assert.assertArrayEquals("space:".toByteArray() + bytes, it.body.bytes())
                }
                val sent = daemon.heads.last()
                assertTrue(sent.startsWith("$method $prefix$path HTTP/1.1\r\n"))
                assertTrue(sent.contains("content-length: ${bytes.size}\r\n", ignoreCase = true))
                assertTrue(sent.contains("content-type: application/json\r\n", ignoreCase = true))
                if (condition != null) assertTrue(sent.contains("${condition.first}: ${condition.second}\r\n", ignoreCase = true))
            }
            try {
                val kv = "/kv/entry?key=team%2Flunch"
                write("PUT", kv, """{"value":"🍜","writeId":"first"}""", "if-none-match" to "*")
                write("PUT", kv, """{"value":"café","writeId":"second"}""", "if-match" to "\"v1\"")
                write("DELETE", kv, """{"writeId":"third"}""", "if-match" to "\"v2\"")
                // Larger than one socket read, with a UTF-8 byte length different from the string length.
                write("POST", "/memory/assert", """{"entityId":"lunch","predicate":"core/note","value":"${"麺".repeat(24000)}"}""")
                for (kind in listOf("kv", "memory")) {
                    val path = "/$kind/events?since=7"
                    browser.newCall(request(path).header("accept", "text/event-stream").build()).execute().use {
                        assertEquals(200, it.code)
                        assertEquals(null, it.header("Access-Control-Allow-Origin"))
                        assertEquals("text/event-stream", it.header("Content-Type"))
                        val source = it.body.source()
                        for (cursor in 8..9) {
                            assertEquals("id: $cursor", source.readUtf8LineStrict())
                            assertEquals("data: {\"cursor\":$cursor}", source.readUtf8LineStrict())
                            assertEquals("", source.readUtf8LineStrict())
                            if (cursor == 8) daemon.nextEvent.release()
                        }
                        assertTrue(source.exhausted())
                    }
                    assertTrue(daemon.heads.last().startsWith("GET $prefix$path "))
                    assertTrue(daemon.heads.last().contains("accept: text/event-stream", ignoreCase = true))
                }
            } finally {
                profile.close()
            }
        }
        assertEquals(12, daemon.heads.size) // One request each. No forwarded OPTIONS or replayed writes.
    }

    @Test fun aWidgetsPageHasItselfItsPageApiAndNothingElse() {
        val id = "evlfbiljyljurct27m8x6uhg"
        val url = "http://apage.happy-widget.invalid"
        val html = WidgetBridge.html("body{}", "<p>é</p>".toByteArray())
        val route = BrowserProxy.Scope.Widget(client, BrowserPolicy.Authority.of(url)!!, id, html)
        assertTrue("never the app's own profile", runCatching { proxy.open(route) }.isFailure)
        val profile = proxy.open(route, isolated = true)
        val browser = through(profile)
        fun call(request: Request.Builder) = browser.newCall(request.build()).execute()
        call(Request.Builder().url("$url/")).use {
            assertEquals("<!doctype html><style>body{}</style><p>é</p>", it.body.string())
            assertEquals("text/html; charset=utf-8", it.header("Content-Type"))
            assertEquals("no-store", it.header("Cache-Control"))
            val policy = it.headers("Content-Security-Policy").single()
            for (part in listOf("default-src 'none'", "connect-src 'self' data: blob:", "frame-src 'none'", "form-action 'none'", "sandbox allow-scripts allow-popups")) assertTrue(part, part in policy)
            for (never in listOf("http", "allow-same-origin", "allow-modals", "allow-downloads", "allow-forms", "allow-top-navigation", "escape")) assertFalse(never, never in policy)
        }
        assertTrue("without asking the server", daemon.heads.isEmpty())
        val kv = "/api/v1/kv/entry?key=team%2Flunch"
        call(Request.Builder().url(url + kv).put("{}".toRequestBody()).header("Origin", "null").header("Sec-Fetch-Site", "cross-site").header("Cookie", "private").header("Authorization", "Bearer bogus")).use {
            assertEquals(404, it.code)
            assertEquals(listOf("null"), it.headers("Access-Control-Allow-Origin"))
        }
        val sent = daemon.heads.single()
        assertTrue(sent, sent.startsWith("PUT /v0/widgets/$id$kv HTTP/1.1"))
        assertTrue(sent.contains("Authorization: Bearer device-token"))
        assertFalse(sent.contains("bogus") || sent.contains("private"))
        for (bad in listOf("/v0/widgets", "/media/0", "/api/v1/", "/api/v2/x", "/x.js", "/api/v1/%2e%2e/x")) call(Request.Builder().url(url + bad)).use { assertEquals(bad, 403, it.code) }
        fun ask(path: String, headers: String) = call(Request.Builder().url(url + path).method("OPTIONS", null).header("Origin", "null").header("Access-Control-Request-Method", "PUT").header("Access-Control-Request-Headers", headers))
        ask(kv, "content-type,if-match").use {
            assertEquals(204, it.code)
            assertEquals("null", it.header("Access-Control-Allow-Origin"))
            assertEquals("content-type,if-match", it.header("Access-Control-Allow-Headers"))
        }
        ask("/v0/widgets", "accept").use { assertEquals(403, it.code) }
        ask(kv, "x;y").use { assertEquals(403, it.code) }
        for (other in listOf(url, "https://example.org")) call(Request.Builder().url(url + kv).header("Origin", other)).use { assertEquals(other, 403, it.code) }
        // No other origin, the server's own or another page's: nothing is dialed.
        for (outside in listOf("http://public.test/", "http://localhost:4191/", "$origin/index.html", "http://other.happy-widget.invalid/")) {
            call(Request.Builder().url(outside)).use { assertTrue(outside, it.code >= 400) }
        }
        assertTrue(runCatching { call(Request.Builder().url("https://secure.example/")).close() }.isFailure)
        assertEquals(1, daemon.heads.size)
        assertTrue(directs.isEmpty())
        profile.close()
    }

    @Test fun anIsolatedPageCannotReachAnotherPagesOrigin() {
        // A WebView in a profile of its own, as with MULTI_PROFILE: its credential, its workspace.
        val other = proxy.open(BrowserProxy.Scope.Web(client) { BrowserNetwork.workspace("wsother") }, webView = true, isolated = true)
        through(other).newCall(Request.Builder().url("$origin/index.html").build()).execute().use {
            // Sent to its own workspace as any web address, which knows no such host.
            assertEquals("browser_proxy_upstream_refused", it.header("X-Happy-Proxy-Error"))
        }
        assertTrue(daemon.heads.any { it.startsWith("CONNECT /v0/workspaces/wsother/proxy ") })
        assertFalse(daemon.heads.any { it.contains("/v0/artifacts/") })
        // The shared WebView credential finds no shared page to borrow either.
        OkHttpClient.Builder()
            .proxy(Proxy(Proxy.Type.HTTP, InetSocketAddress(BrowserProxy.LOOPBACK, proxy.port)))
            .proxyAuthenticator { _, response -> if (response.request.header("Proxy-Authorization") != null) null else response.request.newBuilder().header("Proxy-Authorization", Credentials.basic(proxy.webUsername, proxy.webPassword)).build() }
            .build().newCall(Request.Builder().url("$origin/index.html").build()).execute().use { assertEquals(407, it.code) }
        other.close()
    }

    private fun get(path: String) = http.newCall(Request.Builder().url(origin + path).build()).execute()

    @Test fun apiRequestsReuseOneUpstreamConnection() {
        repeat(5) { index ->
            val response = http.newCall(Request.Builder().url("$origin/api/echo?n=$index").post("body$index".toRequestBody()).build()).execute()
            response.use {
                assertEquals(200, it.code)
                assertEquals("echo:body$index", it.body.string())
                assertEquals(listOf("a=1", "b=2"), it.headers("Set-Cookie"))
            }
        }
        response("/api/chunks") { assertEquals("one", it.body.string()) }
        assertEquals(1, daemon.connections.get())
        // Every request authenticated on the native side, keep-alive, scoped to the artifact.
        assertTrue(daemon.heads.all { it.contains("Authorization: Bearer device-token") && it.contains("Host: server.tailcat") })
        assertTrue(daemon.heads.all { it.contains("Connection: keep-alive") })
        assertFalse(daemon.heads.any { it.contains("Proxy-Authorization") })
    }

    @Test fun daemonErrorsPassThroughAndStillPool() {
        response("/api/conflict") {
            assertEquals(409, it.code)
            assertEquals(null, it.header("X-Happy-Proxy-Error"))
        }
        response("/api/echo") { assertEquals(200, it.code) }
        assertEquals(1, daemon.connections.get())
    }

    @Test fun closingThePageAfterAnAnswerDoesNotCloseTheReturnedUpstreamLease() = runTest {
        var upstreamClosed = false
        val remote = object : TransportSocket {
            override suspend fun read(maximumBytes: Int): ByteArray = error("the whole answer is already read")
            override suspend fun write(bytes: ByteArray) = error("the request was already sent")
            override fun close() { upstreamClosed = true }
        }
        val lastWrite = CompletableDeferred<Unit>()
        val local = object : TransportSocket {
            override suspend fun read(maximumBytes: Int): ByteArray {
                lastWrite.await()
                return byteArrayOf() // The page goes away during its final write.
            }
            override suspend fun write(bytes: ByteArray) {
                lastWrite.complete(Unit)
                awaitCancellation()
            }
            override fun close() {}
        }
        val pool = BrowserConnectionPool({ remote to "token" })
        try {
            val lease = pool.take()
            val head = HttpHead.parse("HTTP/1.1 409 Conflict\r\nContent-Length: 2\r\n\r\n".toByteArray())!!.first
            val framing = BrowserResponseBody(head, "GET")
            val delivered = proxy.relay(remote, local, framing, "{}".toByteArray()) { reusable -> pool.release(lease, reusable) }
            assertFalse(delivered)
            assertFalse("the page must not close a socket already returned to the pool", upstreamClosed)
            assertSame(lease, pool.take())
        } finally {
            pool.stop()
        }
        assertTrue(upstreamClosed)
    }

    @Test fun closeDelimitedAndTruncatedAnswersAreNeverPooled() {
        response("/api/eof") { assertEquals("until-close", it.body.string()) }
        response("/api/echo") { assertEquals(200, it.code) }
        assertEquals(2, daemon.connections.get())
        // Truncated after its head: the page sees the cut, not a second answer.
        response("/api/truncated") { runCatching { it.body.string() }.onSuccess { body -> assertFalse(body.contains("browser_proxy")) } }
        response("/api/echo") { assertEquals(200, it.code) }
        // The truncated answer used the pooled connection, which then closed.
        assertEquals(3, daemon.connections.get())
    }

    @Test fun filesGetTheirOwnConnectionAndASameOriginSandbox() {
        response("/index.html") {
            assertEquals("hi", it.body.string())
            assertEquals("sandbox allow-scripts allow-same-origin", it.header("Content-Security-Policy"))
        }
        response("/index.html") { assertEquals(200, it.code) }
        assertEquals(2, daemon.connections.get())
        assertTrue(daemon.heads.all { it.contains("Connection: close") })
    }

    @Test fun refusedPathsAndExternalRequestsFailLocallyWithoutUpstream() {
        response("/api/..%2F..%2Fv0%2Fagents") {
            assertEquals(403, it.code)
            assertEquals("browser_proxy_forbidden", it.header("X-Happy-Proxy-Error"))
        }
        // A bundled artifact without a workspace reaches nothing else.
        http.newCall(Request.Builder().url("http://example.com/").build()).execute().use {
            assertEquals(503, it.code)
            assertEquals("browser_proxy_route_unavailable", it.header("X-Happy-Proxy-Error"))
        }
        assertEquals(0, daemon.connections.get())
    }

    /** The listener gone under an open page (iOS's suspension; here a failed accept): it listens again, on its port, by itself. */
    @Test fun aDeadListenerListensAgainForTheSamePage() {
        val port = proxy.port
        response("/index.html") { assertEquals(200, it.code) }
        repeat(3) {
            proxy.dropListener()
            val deadline = System.currentTimeMillis() + 5_000
            // One that reached the old listener as it went is dropped, and asked again as the page would.
            while (System.currentTimeMillis() < deadline && runCatching { response("/index.html") { it.code } }.isFailure) Thread.sleep(10)
            assertEquals(port, proxy.port)
            response("/index.html") { assertEquals(200, it.code) }
        }
    }

    @Test fun aSignInThatEndedIsNotAConnectionThatFailed() {
        fun of(reason: AgentConnectionException.Reason) = BrowserFailure.of(BrowserUpstreamException(AgentConnectionException(reason)))
        assertEquals(BrowserFailure(502, "Bad Gateway", "browser_proxy_upstream_transport"), of(AgentConnectionException.Reason.Unavailable))
        for (reason in listOf(AgentConnectionException.Reason.SignInRequired, AgentConnectionException.Reason.Revoked, AgentConnectionException.Reason.ServerBanned)) {
            assertEquals(BrowserFailure(403, "Forbidden", BrowserProxyRefusal.ACCESS_REFUSED), of(reason))
        }
    }

    @Test fun closingThePageClosesPooledConnections() {
        response("/api/echo") { assertEquals(200, it.code) }
        assertEquals(1, daemon.connections.get())
        assertEquals(0, daemon.ended.get())
        page.close()
        // The pooled socket is closed: the daemon's read ends.
        val deadline = System.currentTimeMillis() + 5000
        while (daemon.ended.get() == 0 && System.currentTimeMillis() < deadline) Thread.sleep(10)
        assertEquals(1, daemon.ended.get())
    }

    /** WebView reports only ERR_TUNNEL_CONNECTION_FAILED for a refused CONNECT: the page keeps why, per host (iOS 34aa464e1). */
    @Test fun aRefusedTunnelIsKeptForItsHost() {
        val other = proxy.open(BrowserProxy.Scope.Web(client) { BrowserNetwork.workspace("wsother") }, webView = true, isolated = true)
        assertEquals(null, other.refusals.last("https://secure.example/"))
        runCatching { through(other).newCall(Request.Builder().url("https://secure.example/").build()).execute().close() }
        assertEquals(BrowserProxyRefusal(404, "browser_proxy_upstream_refused"), other.refusals.last("https://secure.example/"))
        assertEquals(null, other.refusals.last("https://elsewhere.example/"))
        assertEquals(null, page.refusals.last("https://secure.example/"))
        other.refusals.clear()
        assertEquals(null, other.refusals.last("https://secure.example/"))
        other.close()
    }

    /** A live artifact's page (happy-agent API.md, "Live URLs"): every request through the artifact's own proxy, its /api the site's. */
    @Test fun aLivePageGoesThroughItsArtifactsProxyWithNoApiBridge() {
        val live = proxy.open(BrowserProxy.Scope.Live(client, "live1", BrowserPolicy.Authority.of("http://localhost:4191/")!!), webView = false)
        try {
            val site = through(live)
            site.newCall(Request.Builder().url("http://localhost:4191/").build()).execute().use { assertEquals("site:/", it.body.string()) }
            site.newCall(Request.Builder().url("http://localhost:4191/api/v1/kv/entry?key=a").put("{}".toRequestBody()).build()).execute().use {
                assertEquals("site:/api/v1/kv/entry?key=a", it.body.string())
            }
            // Another host the page loads is the artifact proxy's to allow, not another network's.
            site.newCall(Request.Builder().url("http://cdn.example.com/lib.js").build()).execute().use { assertEquals("site:/lib.js", it.body.string()) }
            // HTTPS is a tunnel of its own through the same route, its TLS end to end.
            runCatching { site.newCall(Request.Builder().url("https://secure.example/").build()).execute().close() }
            // The page's GET and PUT to its own host share one tunnel; the CDN and the TLS host each have one.
            val outer = daemon.heads.filter { it.startsWith("CONNECT /v0/") }
            assertEquals(3, outer.size)
            assertTrue(outer.all { it.startsWith("CONNECT /v0/artifacts/live1/proxy HTTP/1.1\r\n") && it.contains("Authorization: Bearer device-token") })
            assertTrue(daemon.heads.any { it.startsWith("CONNECT secure.example:443 ") })
            assertTrue(daemon.heads.any { it.startsWith("PUT /api/v1/kv/entry?key=a HTTP/1.1\r\n") })
            // No daemon route but the tunnels, and no credential to the site.
            assertFalse(daemon.heads.any { it.contains("/v0/artifacts/live1/api") || it.contains("/v0/workspaces/") || it.contains("/versions/") })
            assertTrue(daemon.heads.filter { !it.startsWith("CONNECT /v0/") }.none { it.contains("device-token") })
        } finally {
            live.close()
        }
    }

    /** On Happy Cloud every tunnel is a session the person has eight of at once: plain http to one host keeps one. */
    @Test fun plainHttpToOneHostKeepsOneTunnel() {
        val web = proxy.open(BrowserProxy.Scope.Web(client) { BrowserNetwork.network("host") }, webView = true, isolated = true)
        try {
            val site = through(web)
            repeat(20) { index ->
                site.newCall(Request.Builder().url("http://localhost:4191/module$index.js").build()).execute().use { assertEquals("site:/module$index.js", it.body.string()) }
            }
            site.newCall(Request.Builder().url("http://localhost:4191/api").post("{}".toRequestBody()).build()).execute().use { assertEquals("site:/api", it.body.string()) }
            val outer = daemon.heads.filter { it.startsWith("CONNECT /v0/") }
            assertEquals(1, outer.size)
            assertTrue(outer.single().startsWith("CONNECT /v0/networks/host/proxy HTTP/1.1\r\n"))
            assertEquals(1, daemon.heads.count { it.startsWith("CONNECT localhost:4191 ") })
            assertTrue(daemon.heads.filter { !it.startsWith("CONNECT") && it.contains("Host: localhost:4191") }.all { it.contains("Connection: keep-alive") })
        } finally {
            web.close()
        }
    }

    /** A target that let an idle keep-alive go: the request goes again on a fresh tunnel, and the page never sees it. */
    @Test fun aKeptTunnelTheTargetClosedIsReplaced() {
        val web = proxy.open(BrowserProxy.Scope.Web(client) { BrowserNetwork.network("host") }, webView = true, isolated = true)
        try {
            val site = through(web)
            repeat(3) { index ->
                site.newCall(Request.Builder().url("http://localhost:4192/page$index").build()).execute().use { assertEquals("once:/page$index", it.body.string()) }
            }
            assertEquals(3, daemon.heads.count { it.startsWith("CONNECT localhost:4192 ") })
        } finally {
            web.close()
        }
    }

    @Test fun aLivePageWhoseComputerIsGoneSaysSo() {
        val live = proxy.open(BrowserProxy.Scope.Live(client, "gone1", BrowserPolicy.Authority.of("http://localhost:4191/")!!), webView = false)
        try {
            // Plain http: the proxy's own answer, as WebView's main frame sees it.
            through(live).newCall(Request.Builder().url("http://localhost:4191/").build()).execute().use {
                assertEquals(503, it.code)
                assertEquals("browser_proxy_live_unavailable", it.header("X-Happy-Proxy-Error"))
            }
            // A tunnel: the refusal is kept for its host.
            runCatching { through(live).newCall(Request.Builder().url("https://localhost:4191/").build()).execute().close() }
            assertEquals(BrowserProblem.LiveUnavailable, live.refusals.last("https://localhost:4191/")?.problem)
            assertTrue(daemon.heads.none { it.contains("/v0/workspaces/") })
        } finally {
            live.close()
        }
    }

    /** A computer link's page: its agent left, so another way to the computer is asked for, and a refusal of that is said. */
    @Test fun aComputersPageFindsAnotherWayWhenItsAgentLeaves() {
        val networks = ArrayDeque(listOf("left", "host"))
        var asked = 0
        val web = proxy.open(
            BrowserProxy.Scope.Web(client, computer = true) {
                asked++
                networks.removeFirstOrNull()?.let { BrowserNetwork.network(it) } ?: throw ComputerRefusedException(ComputerRefusal.NoAgent)
            },
            webView = true, isolated = true,
        )
        try {
            repeat(2) { through(web).newCall(Request.Builder().url("http://localhost:4191/a").build()).execute().use { assertEquals("site:/a", it.body.string()) } }
            assertEquals("asked once, and again once its network was gone", 2, asked)
        } finally {
            web.close()
        }
        networks += "left"
        val gone = proxy.open(
            BrowserProxy.Scope.Web(client, computer = true) { networks.removeFirstOrNull()?.let { BrowserNetwork.network(it) } ?: throw ComputerRefusedException(ComputerRefusal.NoAgent) },
            webView = true, isolated = true,
        )
        try {
            through(gone).newCall(Request.Builder().url("http://localhost:4191/a").build()).execute().use {
                assertEquals(BrowserProblem.Computer(ComputerRefusal.NoAgent), BrowserProblem.response(it.code, it.header("X-Happy-Proxy-Error"), hasBody = true, link = null))
            }
            assertEquals("never from the phone", emptyList<String>(), directs)
        } finally {
            gone.close()
        }
    }

    /** A computer link's page whose agent moved asks for its network again before the next tunnel. */
    @Test fun aComputersPageAsksAgainWhenItsAgentMoved() {
        val moved = MutableSharedFlow<Unit>()
        val asked = AtomicInteger(0)
        val web = proxy.open(BrowserProxy.Scope.Web(client, computer = true, moved = moved) { asked.incrementAndGet(); BrowserNetwork.network("host") }, webView = true, isolated = true)
        try {
            fun load() = through(web).newCall(Request.Builder().url("http://localhost:4191/a").build()).execute().use { assertEquals("site:/a", it.body.string()) }
            repeat(2) { load() }
            assertEquals(1, asked.get())
            runBlocking { moved.subscriptionCount.first { it > 0 }; moved.emit(Unit); moved.emit(Unit) }
            load()
            assertEquals(2, asked.get())
        } finally {
            web.close()
        }
    }

    /** A tunnel that opened and ended without an answer is the server not responding, not the computer out of reach. */
    @Test fun aTunnelThatEndsWithoutAnAnswerIsTheServerNotResponding() {
        val web = proxy.open(BrowserProxy.Scope.Web(client) { BrowserNetwork.network("host") }, webView = true, isolated = true)
        try {
            for (request in listOf(Request.Builder().url("http://localhost:4193/"), Request.Builder().url("http://localhost:4193/").header("Connection", "close"))) {
                through(web).newCall(request.build()).execute().use {
                    assertEquals(502, it.code)
                    val error = it.header("X-Happy-Proxy-Error")
                    assertEquals("browser_proxy_upstream_response_invalid", error)
                    assertEquals(BrowserProblem.ServerNotResponding, BrowserProblem.response(it.code, error, hasBody = true, link = null))
                }
            }
        } finally {
            web.close()
        }
    }

    /** Happy Cloud's network says `destinations: "loopback"`: its dev servers through the tunnel, the rest of the page from the phone. */
    @Test fun aNetworkThatCarriesOnlyItsLoopbackLeavesTheRestToThePhone() {
        val site = Site().also { this.site = it }
        val web = proxy.open(BrowserProxy.Scope.Web(client) { BrowserNetwork.network("host", BrowserDestinations.Loopback) }, webView = true, isolated = true)
        try {
            val browser = through(web)
            browser.newCall(Request.Builder().url("http://localhost:4191/").build()).execute().use { assertEquals("site:/", it.body.string()) }
            repeat(3) { index ->
                browser.newCall(Request.Builder().url("${site.url}/lib$index.js").build()).execute().use { assertEquals("phone:/lib$index.js", it.body.string()) }
            }
            // A tunnel (HTTPS, a WebSocket) is the phone's too.
            Socket(BrowserProxy.LOOPBACK, proxy.port).use { socket ->
                val authority = site.url.removePrefix("http://")
                socket.getOutputStream().write("CONNECT $authority HTTP/1.1\r\nHost: $authority\r\nProxy-Authorization: ${web.authorization}\r\n\r\nGET /tunnelled HTTP/1.1\r\nHost: $authority\r\n\r\n".toByteArray())
                socket.soTimeout = 5000
                val answer = StringBuilder()
                while (!answer.endsWith("phone:/tunnelled")) {
                    val byte = socket.getInputStream().read()
                    if (byte < 0) break
                    answer.append(byte.toChar())
                }
                assertTrue(answer.toString(), answer.startsWith("HTTP/1.1 200 Connection Established") && answer.endsWith("phone:/tunnelled"))
            }
            assertEquals(1, daemon.heads.count { it.startsWith("CONNECT localhost:4191 ") })
            assertTrue(daemon.heads.none { "public.test" in it })
            assertTrue(directs.all { it == site.url.removePrefix("http://") })
            // One kept connection for the three plain requests, one for the tunnel.
            assertEquals(2, site.connections.get())
        } finally {
            web.close()
            site.close()
        }
    }

    /** A network whose lookup didn't say: its refusal of a destination past the loopback teaches it, and a refused loopback port stays refused. */
    @Test fun aDestinationTheNetworkRefusesIsDialedFromThePhone() {
        val site = Site().also { this.site = it }
        val web = proxy.open(BrowserProxy.Scope.Web(client) { BrowserNetwork.network("host") }, webView = true, isolated = true)
        try {
            val browser = through(web)
            browser.newCall(Request.Builder().url("http://localhost:3128/").build()).execute().use {
                assertEquals(403, it.code)
                assertEquals("browser_proxy_upstream_refused", it.header("X-Happy-Proxy-Error"))
            }
            browser.newCall(Request.Builder().url("${site.url}/first").header("Connection", "close").build()).execute().use { assertEquals("phone:/first", it.body.string()) }
            browser.newCall(Request.Builder().url("${site.url}/second").build()).execute().use { assertEquals("phone:/second", it.body.string()) }
            // Asked once; from then on the phone dials it.
            assertEquals(1, daemon.heads.count { it.startsWith("CONNECT public.test:") })
            assertEquals(listOf(site.url.removePrefix("http://")), directs.distinct())
            assertEquals(1, daemon.heads.count { it.startsWith("CONNECT localhost:3128 ") })
            browser.newCall(Request.Builder().url("http://localhost:4191/").build()).execute().use { assertEquals("site:/", it.body.string()) }
        } finally {
            web.close()
            site.close()
        }
    }

    private fun response(path: String, check: (okhttp3.Response) -> Unit) = get(path).use(check)
}
