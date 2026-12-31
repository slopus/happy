package com.slopus.happy.browser

import com.slopus.happy.agent.AgentClient
import com.slopus.happy.artifacts.ArtifactSource
import com.slopus.happy.connection.AgentConnectionException
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.connection.TransportSocket
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/** iOS's `BrowserTests` and `BrowserResponseTests`: the in-app browser's proxy policy, heads, tunnel and failures. */
class BrowserTest {
    private class Bytes(vararg pending: String) : TransportSocket {
        val pending = pending.map { it.toByteArray() }.toMutableList()
        val writes = mutableListOf<ByteArray>()
        var closed = false
        override suspend fun read(maximumBytes: Int): ByteArray = if (pending.isEmpty()) ByteArray(0) else pending.removeAt(0)
        override suspend fun write(bytes: ByteArray) {
            writes += bytes
        }

        override fun close() {
            closed = true
        }
    }

    private class Sockets(val bytes: Bytes) : Transport {
        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse =
            throw AgentConnectionException(AgentConnectionException.Reason.Unavailable)

        override suspend fun socket(): TransportSocket = bytes
        override suspend fun close() {}
    }

    private class Routing(val responses: Map<String, String>, val statuses: Map<String, Int> = emptyMap()) : Transport {
        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory) =
            TransportResponse(statuses[path] ?: if (responses[path] == null) 404 else 200, body = (responses[path] ?: "{}").toByteArray())

        override suspend fun close() {}
    }

    private fun head(text: String) = HttpHead.parse(text.toByteArray())!!.first

    private fun throwsBrowser(kind: BrowserException.Kind? = null, block: () -> Unit) {
        try {
            block()
            fail("expected a BrowserException")
        } catch (e: BrowserException) {
            if (kind != null) assertEquals(kind, e.kind)
        }
    }

    @Test fun classification() {
        val hosts = listOf(
            "localhost", "localhost.", "a.localhost", "127.0.0.1", "127.1", "0x7f000001", "2130706433", "0.0.0.0", "Mac.local", "intranet",
            "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.2", "169.254.1.2", "100.64.0.1", "[::1]", "[fd00::1]", "[fe80::1]",
            "[::ffff:127.0.0.1]", "[::ffff:7f00:1]",
        )
        for (host in hosts) assertEquals(host, BrowserPolicy.Route.Web, BrowserPolicy.route("http://$host:5173/"))
        for (host in listOf("example.com", "172.32.0.1", "192.169.1.2", "8.8.8.8", "[2606:4700::1111]")) {
            assertEquals(host, BrowserPolicy.Route.Web, BrowserPolicy.route("https://$host/"))
        }
        assertEquals(BrowserPolicy.Route.Web, BrowserPolicy.route("https://preview.example.com"))
        assertEquals(BrowserPolicy.Route.System, BrowserPolicy.route("mailto:steve@example.com"))
        assertEquals(BrowserPolicy.Route.System, BrowserPolicy.route("tel:1234"))
    }

    @Test fun authority() {
        assertEquals("example.com:443", BrowserPolicy.Authority.of("https://EXAMPLE.com")?.text)
        assertEquals("[::1]:5173", BrowserPolicy.Authority.of("http://[::1]:5173")?.text)
        assertNull(BrowserPolicy.Authority.of("http://user:secret@localhost"))
        assertNull(BrowserPolicy.Authority.of("http://:80"))
        // Browsers canonicalize these before CONNECT; the proxy compares the same text.
        assertEquals("127.0.0.1:80", BrowserPolicy.Authority.of("http://0x7f000001")?.text)
        assertEquals("127.0.0.1:80", BrowserPolicy.Authority.of("http://127.1")?.text)
        assertEquals("[::1]:80", BrowserPolicy.Authority.parse("[0:0:0:0:0:0:0:1]:80")?.text)
        assertEquals("[fd00::1:0:0:1]:443", BrowserPolicy.Authority.parse("[FD00:0:0:0:1:0:0:1]:443")?.text)
        assertEquals(BrowserPolicy.Authority("abc.invalid", 80), BrowserPolicy.Authority.parse("abc.invalid:80"))
        assertNull(BrowserPolicy.Authority.parse("abc.invalid"))
        assertNull(BrowserPolicy.Authority.parse("abc.invalid:80/path"))
    }

    @Test fun workspaceSelectionUsesArtifactThenChatThenLocalHost() = runBlocking {
        val client = AgentClient(
            Routing(
                mapOf(
                    "/v0/artifacts/art1" to """{"artifact":{"updatedSource":{"workspaceId":"artifactworkspace"}}}""",
                    "/v0/agents/chat1" to """{"agent":{"id":"chat1","workspaceId":"chatworkspace","status":"idle"}}""",
                    "/v0/workspaces" to """{"workspaces":[{"id":"runnerworkspace","status":"active","compute":{"type":"host","runnerId":"runner1"}},{"id":"hostworkspace","status":"active","compute":{"type":"host"}}]}""",
                ),
            ),
            "test",
        )
        assertEquals("/v0/workspaces/artifactworkspace/proxy", client.browserNetwork(agentId = "chat1", artifactId = "art1").path)
        assertEquals("/v0/workspaces/chatworkspace/proxy", client.browserNetwork(agentId = "chat1").path)
        assertEquals("/v0/workspaces/hostworkspace/proxy", client.browserNetwork().path)
        val runnerOnly = AgentClient(
            Routing(mapOf("/v0/workspaces" to """{"workspaces":[{"id":"runnerworkspace","status":"active","compute":{"type":"host","runnerId":"runner1"}}]}""")),
            "test",
        )
        val error = runCatching { runnerOnly.browserNetwork() }.exceptionOrNull()
        assertEquals("must not silently use a runner as the host fallback", BrowserException.Kind.Unavailable, (error as? BrowserException)?.kind)
    }

    @Test fun aChatOpensInItsAgentsNetworkAndAnOlderComputerInTheWorkspace() = runBlocking {
        val client = AgentClient(
            Routing(
                mapOf(
                    "/v0/agents/chat1" to """{"agent":{"id":"chat1","workspaceId":"botworkspace","status":"idle"}}""",
                    "/v0/workspaces/botworkspace/agents/chat1/proxy" to """{"networkId":"c-chat1_env2"}""",
                ),
            ),
            "test",
        )
        assertEquals("/v0/networks/c-chat1_env2/proxy", client.browserNetwork(agentId = "chat1").path)
        // A daemon without the agent network route has only the workspace's.
        val older = AgentClient(Routing(mapOf("/v0/agents/chat1" to """{"agent":{"id":"chat1","workspaceId":"hostworkspace","status":"idle"}}""")), "test")
        assertEquals("/v0/workspaces/hostworkspace/proxy", older.browserNetwork(agentId = "chat1").path)
        // A team server signed in to has no workspace proxy: no network named is none at all.
        val team = AgentClient.lazy { AgentClient.Link(Routing(mapOf("/v0/agents/chat1" to """{"agent":{"id":"chat1","workspaceId":"teamworkspace","status":"idle"}}""")), "test", renew = { it }) }
        assertEquals(BrowserException.Kind.Unavailable, (runCatching { team.browserNetwork(agentId = "chat1") }.exceptionOrNull() as? BrowserException)?.kind)
        for (id in listOf("", "-a", "Host", "a/b", "a..b", "a".repeat(129))) {
            assertEquals(id, BrowserException.Kind.Forbidden, (runCatching { BrowserNetwork.network(id) }.exceptionOrNull() as? BrowserException)?.kind)
        }
        assertEquals("/v0/networks/host/proxy", BrowserNetwork.network("host").path)
    }

    @Test fun happyCloudReachesTheWebThroughAnAgentsNetworkNeverAWorkspace() = runBlocking {
        // No workspace proxy: Happy Cloud has none, so asking one would fail the test.
        val client = AgentClient(
            Routing(
                mapOf(
                    "/v0/artifacts/art1" to """{"artifact":{"updatedSource":{"workspaceId":"artifactworkspace","agentId":"maker1"}}}""",
                    "/v0/artifacts/art2" to """{"artifact":{"source":{"botId":"bot1"}}}""",
                    "/v0/artifacts/art3" to """{"artifact":{"source":{"workspaceId":"artifactworkspace"}}}""",
                    "/v0/bots/bot1" to """{"bot":{"id":"bot1","agent":{"id":"botagent1"}}}""",
                    "/v0/agents/maker1" to """{"agent":{"id":"maker1","workspaceId":"makerworkspace","status":"idle"}}""",
                    "/v0/agents/maker1/proxy" to """{"networkId":"agent-maker1"}""",
                    "/v0/agents/botagent1" to """{"agent":{"id":"botagent1","workspaceId":"botworkspace","status":"idle"}}""",
                    "/v0/agents/botagent1/proxy" to """{"networkId":"agent-botagent1","kind":"container"}""",
                    "/v0/agents/chat1" to """{"agent":{"id":"chat1","workspaceId":"chatworkspace","status":"idle"}}""",
                ),
            ),
            "test",
            cloud = true,
        )
        assertEquals("/v0/networks/agent-maker1/proxy", client.browserNetwork(agentId = "chat1", artifactId = "art1").path)
        assertEquals("/v0/networks/agent-botagent1/proxy", client.browserNetwork(artifactId = "art2").path)
        // A server that names no network for the agent has nothing to open: never the workspace's.
        assertEquals(BrowserException.Kind.Unavailable, (runCatching { client.browserNetwork(agentId = "chat1") }.exceptionOrNull() as? BrowserException)?.kind)
        // Only a workspace, or nothing: no network on Happy Cloud.
        assertEquals(BrowserException.Kind.Unavailable, (runCatching { client.browserNetwork(artifactId = "art3") }.exceptionOrNull() as? BrowserException)?.kind)
        assertEquals(BrowserException.Kind.Unavailable, (runCatching { client.browserNetwork() }.exceptionOrNull() as? BrowserException)?.kind)
    }

    @Test fun connectGoesThroughAnAgentsNetwork() = runBlocking {
        val bytes = Bytes("HTTP/1.1 200 OK\r\n\r\n", "HTTP/1.1 200 OK\r\n\r\n")
        val client = AgentClient(Sockets(bytes), "native-token", cloud = true)
        BrowserTunnel.open(client, BrowserNetwork.network("agent-chat1"), BrowserPolicy.Authority.of("http://localhost:5173")!!).close()
        assertTrue(bytes.writes.first().decodeToString().startsWith("CONNECT /v0/networks/agent-chat1/proxy HTTP/1.1"))
    }

    @Test fun artifactBoundaryAndQueryArePreserved() {
        assertEquals("/v0/artifacts/art1/api/v1/kv/entry?key=a%2Fb", BrowserPolicy.artifactPath("/api/v1/kv/entry?key=a%2Fb", ArtifactSource.Catalog("art1"), 2))
        assertEquals("/v0/artifacts/art1/versions/2/files/nested/app.js", BrowserPolicy.artifactPath("/nested/app.js", ArtifactSource.Catalog("art1"), 2))
        for (target in listOf("//other/api/v1", "/api/../agents", "/api/%2e%2e/agents", "/api/%252e%252e/agents", "/api/a%2fb", "/api/a%5cb", "/api/a%00", "/api/a\r\nX:yes", "http://other/")) {
            throwsBrowser(BrowserException.Kind.Forbidden) { BrowserPolicy.artifactPath(target, ArtifactSource.Catalog("art1"), 2) }
        }
        throwsBrowser(BrowserException.Kind.Forbidden) { BrowserPolicy.artifactPath("/a.js", ArtifactSource.Catalog("../agents"), 2) }
    }

    @Test fun vaultArtifactsHaveOnlyTheirFiles() {
        val vault = "/v0/surfaces/vault/s1/files/e1"
        assertEquals("$vault/versions/3/artifact/index.html?x=1", BrowserPolicy.artifactPath("/index.html?x=1", ArtifactSource.Catalog("e1"), 3, vault))
        assertEquals("$vault/versions/3/artifact/api/v1/kv", BrowserPolicy.artifactPath("/api/v1/kv", ArtifactSource.Catalog("e1"), 3, vault))
        for (target in listOf("/", "//other/a.js", "/a/../../agents", "/%2e%2e/agents", "/a%00")) {
            throwsBrowser(BrowserException.Kind.Forbidden) { BrowserPolicy.artifactPath(target, ArtifactSource.Catalog("e1"), 3, vault) }
        }
    }

    @Test fun requestTranslationPreservesMethodsAndConditionsButReplacesCredentials() {
        val raw = "PUT /api/v1/kv/entry?key=a HTTP/1.1\r\nHost: page\r\nAuthorization: attacker\r\nProxy-Authorization: local\r\nX-Happy-Proxy-Route: attacker\r\n" +
            "If-Match: version1\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}"
        val (head, rest) = HttpHead.parse(raw.toByteArray())!!
        val translated = head.artifactRequest(ArtifactSource.Catalog("art1"), 3, "native-token")
        assertEquals("PUT /v0/artifacts/art1/api/v1/kv/entry?key=a HTTP/1.1", translated.line)
        assertEquals("Bearer native-token", translated.value("Authorization"))
        assertEquals("version1", translated.value("If-Match"))
        assertEquals("close", translated.value("Connection"))
        assertNull(translated.value("Proxy-Authorization"))
        assertNull(translated.value("X-Happy-Proxy-Route"))
        assertArrayEquals("{}".toByteArray(), rest)
        throwsBrowser(BrowserException.Kind.Malformed) { head("CONNECT x:80 HTTP/1.1\r\n\r\n").artifactRequest(ArtifactSource.Catalog("art1"), 3, "t") }
    }

    @Test fun responsePreservesErrorStatusAndDuplicateCookies() {
        val raw = "HTTP/1.1 409 Conflict\r\nSet-Cookie: a=1\r\nSet-Cookie: b=2\r\nETag: x\r\nRetry-After: 3\r\nTransfer-Encoding: chunked\r\n\r\n2\r\n{}\r\n0\r\n\r\n"
        val (head, rest) = HttpHead.parse(raw.toByteArray())!!
        val result = head.artifactResponse()
        assertEquals("HTTP/1.1 409 Conflict", result.line)
        assertEquals(2, result.fields.count { it.first == "Set-Cookie" })
        assertEquals("3", result.value("Retry-After"))
        assertEquals("chunked", result.value("Transfer-Encoding"))
        assertArrayEquals("2\r\n{}\r\n0\r\n\r\n".toByteArray(), rest)
    }

    @Test fun artifactSandboxAdjustmentPreservesOtherServerPolicies() {
        val sandboxed = head("HTTP/1.1 200 OK\r\nContent-Security-Policy: sandbox allow-scripts; default-src 'self'\r\n\r\n")
        assertEquals("sandbox allow-scripts allow-same-origin; default-src 'self'", sandboxed.artifactResponse().value("Content-Security-Policy"))
        // None: a sandbox that keeps the origin is added, so the page is isolated as iOS's is.
        assertTrue(head("HTTP/1.1 200 OK\r\n\r\n").artifactResponse().value("Content-Security-Policy")!!.startsWith("sandbox allow-scripts allow-same-origin"))
        assertEquals("Upgrade", head("HTTP/1.1 101 Switching Protocols\r\nConnection: upgrade\r\n\r\n").artifactResponse().value("Connection"))
    }

    @Test fun headsAreBoundedAndWellFormed() {
        assertNull(HttpHead.parse("GET / HTTP/1.1\r\nHost: a".toByteArray()))
        throwsBrowser(BrowserException.Kind.TooLarge) { HttpHead.parse(ByteArray(HttpHead.LIMIT + 1) { 'a'.code.toByte() }) }
        throwsBrowser(BrowserException.Kind.Malformed) { HttpHead.parse("GET / HTTP/1.1\r\nNo colon\r\n\r\n".toByteArray()) }
        throwsBrowser(BrowserException.Kind.Malformed) { HttpHead.parse("GET / HTTP/1.1\r\nBad Name: x\r\n\r\n".toByteArray()) }
    }

    @Test fun streamingForwardsEachChunkBeforeReadingAnother() = runBlocking {
        val source = Bytes("data: first\n\n", "data: update\n\n")
        val destination = Bytes()
        BrowserRelay.pipe(source, destination)
        assertEquals(listOf("data: first\n\n", "data: update\n\n"), destination.writes.map { it.decodeToString() })
    }

    @Test fun connectAuthenticatesOnlyOuterTunnelAndKeepsWorkspace() = runBlocking {
        val bytes = Bytes("HTTP/1.1 200 OK\r\n\r\n", "HTTP/1.1 200 OK\r\n\r\n")
        val client = AgentClient(Sockets(bytes), "native-token")
        val stream = BrowserTunnel.open(client, BrowserNetwork.workspace("runnerworkspace"), BrowserPolicy.Authority.of("http://localhost:5173")!!)
        stream.close()
        val written = bytes.writes.map { it.decodeToString() }
        assertTrue(written[0].startsWith("CONNECT /v0/workspaces/runnerworkspace/proxy"))
        assertTrue(written[0].contains("Authorization: Bearer native-token"))
        assertTrue(written[1].startsWith("CONNECT localhost:5173"))
        assertFalse(written[1].contains("native-token"))
    }

    @Test fun connectErrorClosesStream() = runBlocking {
        val bytes = Bytes("HTTP/1.1 403 Forbidden\r\n\r\n")
        val client = AgentClient(Sockets(bytes), "token")
        val error = runCatching { BrowserTunnel.open(client, BrowserNetwork.workspace("work1"), BrowserPolicy.Authority.of("http://localhost")!!) }.exceptionOrNull() as BrowserException
        assertEquals(BrowserException.Kind.Upstream, error.kind)
        assertEquals(403, error.status)
        assertTrue(bytes.closed)
    }

    @Test fun aLiveArtifactTunnelsThroughItsOwnProxyForHttpAndHttps() = runBlocking {
        for ((url, target) in listOf("http://127.0.0.1:4191/" to "127.0.0.1:4191", "https://preview.example.com/app" to "preview.example.com:443")) {
            val bytes = Bytes("HTTP/1.1 200 OK\r\n\r\n", "HTTP/1.1 200 OK\r\n\r\n")
            val client = AgentClient(Sockets(bytes), "native-token")
            BrowserTunnel.open(client, BrowserNetwork.artifact("art1"), BrowserPolicy.Authority.of(url)!!).close()
            val written = bytes.writes.map { it.decodeToString() }
            assertTrue(written[0].startsWith("CONNECT /v0/artifacts/art1/proxy HTTP/1.1\r\n"))
            assertTrue(written[0].contains("Authorization: Bearer native-token"))
            assertTrue(written[1].startsWith("CONNECT $target HTTP/1.1\r\n"))
            assertFalse(written[1].contains("native-token"))
        }
        throwsBrowser(BrowserException.Kind.Forbidden) { BrowserNetwork.artifact("../agents") }
    }

    @Test fun aLiveArtifactsProxyRefusingToOpenMeansItsComputerIsUnavailable() = runBlocking {
        val target = BrowserPolicy.Authority.of("http://localhost:4191")!!
        suspend fun refusal(network: BrowserNetwork, vararg answers: String) =
            runCatching { BrowserTunnel.open(AgentClient(Sockets(Bytes(*answers)), "token"), network, target) }.exceptionOrNull() as BrowserException
        // Its machine away for now is not an answer about the page: an artifact's page waits for it.
        refusal(BrowserNetwork.artifact("away1"), "HTTP/1.1 503 Service Unavailable\r\n\r\n").let {
            assertEquals(BrowserException.Kind.Upstream, it.kind)
            assertEquals(BrowserProblem.ServerNotResponding, BrowserFailure.of(BrowserUpstreamException(it)).let { f -> BrowserProxyRefusal(f.status, f.code).problem })
        }
        for (status in listOf(404, 501)) {
            assertEquals(BrowserException.Kind.LiveUnavailable, refusal(BrowserNetwork.artifact("gone1"), "HTTP/1.1 $status Refused\r\n\r\n").kind)
        }
        // The same refusal from a workspace's proxy is only its status.
        refusal(BrowserNetwork.workspace("work1"), "HTTP/1.1 404 Not Found\r\n\r\n").let {
            assertEquals(BrowserException.Kind.Upstream, it.kind)
            assertEquals(404, it.status)
        }
        // A destination refused inside the open tunnel (the daemon's policy, or no dev server) is not the computer's absence.
        refusal(BrowserNetwork.artifact("art1"), "HTTP/1.1 200 OK\r\n\r\n", "HTTP/1.1 403 Forbidden\r\n\r\n").let {
            assertEquals(BrowserException.Kind.Upstream, it.kind)
            assertEquals(403, it.status)
        }
        assertEquals(BrowserFailure(503, "Service Unavailable", "browser_proxy_live_unavailable"), BrowserFailure.of(BrowserUpstreamException(BrowserException(BrowserException.Kind.LiveUnavailable, 404))))
    }

    @Test fun aNetworkThatCarriesOnlyItsLoopbackSaysSo() = runBlocking {
        fun authority(url: String) = BrowserPolicy.Authority.of(url)!!
        val loopback = listOf("http://localhost:5173", "http://app.localhost:3000", "http://127.0.0.1:5173", "http://127.8.9.10", "http://[::1]:5173")
        val outside = listOf(
            "https://fonts.googleapis.com", "http://192.168.1.10:5173", "http://10.0.0.1", "http://localhost.example.com",
            "http://128.0.0.1", "http://127.0.0.256", "http://[::2]", "https://example.com:8443", "http://0.0.0.0:5173",
        )
        for (url in loopback) {
            assertTrue(url, BrowserDestinations.Loopback.tunnels(authority(url)))
            assertTrue(url, BrowserDestinations.All.tunnels(authority(url)))
        }
        for (url in outside) {
            assertFalse(url, BrowserDestinations.Loopback.tunnels(authority(url)))
            // Absent, as on a computer: the computer reaches everything.
            assertTrue(url, BrowserDestinations.All.tunnels(authority(url)))
        }
        assertEquals(BrowserDestinations.Loopback, BrowserDestinations.of("loopback"))
        assertEquals(BrowserDestinations.All, BrowserDestinations.of(null))
        assertEquals(BrowserDestinations.All, BrowserDestinations.of("anything"))

        // The lookup's marker reaches the page's network.
        fun cloud(answer: String) = AgentClient(
            Routing(
                mapOf(
                    "/v0/agents/chat1" to """{"agent":{"id":"chat1","workspaceId":"w1","status":"idle"}}""",
                    "/v0/agents/chat1/proxy" to answer,
                ),
            ),
            "test",
            cloud = true,
        )
        val network = cloud("""{"networkId":"c-chat1","kind":"runner","destinations":"loopback"}""").browserNetwork(agentId = "chat1")
        assertEquals("/v0/networks/c-chat1/proxy", network.path)
        assertEquals(BrowserDestinations.Loopback, network.destinations)
        assertEquals(BrowserDestinations.All, cloud("""{"networkId":"c-chat1"}""").browserNetwork(agentId = "chat1").destinations)

        // The nested CONNECT's refusal says which it is.
        val body = """{"error":"Destination not allowed","code":"destination_not_allowed"}"""
        val refusal = "HTTP/1.1 403 Forbidden\r\nContent-Type: application/json\r\nContent-Length: ${body.length}\r\n\r\n$body"
        val refused = runCatching {
            BrowserTunnel.open(AgentClient(Sockets(Bytes("HTTP/1.1 200 OK\r\n\r\n", refusal)), "token", cloud = true), BrowserNetwork.network("c-chat1"), authority("https://cdn.example.com"))
        }.exceptionOrNull() as BrowserException
        assertEquals(BrowserException.Kind.OutsideNetwork, refused.kind)
        assertEquals(BrowserFailure(403, "Upstream Refused", "browser_proxy_upstream_refused"), BrowserFailure.of(BrowserUpstreamException(refused)))
        assertEquals(BrowserFailure(403, "Upstream Refused", "browser_proxy_upstream_refused"), BrowserFailure.of(refused))

        // The phone never dials itself: only the computer's loopback is the page's.
        for (url in listOf("http://0.0.0.0:5173", "http://[::ffff:127.0.0.1]:5173")) {
            val error = runCatching { BrowserDirect.open(authority(url)) }.exceptionOrNull() as? BrowserException
            assertEquals(url, BrowserException.Kind.Forbidden, error?.kind)
            assertEquals(url, BrowserFailure(403, "Forbidden", "browser_proxy_forbidden"), BrowserFailure.of(BrowserUpstreamException(error!!)))
        }
    }

    @Test fun aStoppedComputesRefusalIsTheComputeGoneNotTheServer() = runBlocking {
        val target = BrowserPolicy.Authority.of("http://localhost:5173")!!
        fun refusal(status: Int, code: String): String {
            val body = """{"error":"x","code":"$code"}"""
            return "HTTP/1.1 $status Refused\r\nContent-Type: application/json\r\nContent-Length: ${body.length}\r\n\r\n$body"
        }
        suspend fun opening(vararg answers: String) =
            runCatching { BrowserTunnel.open(AgentClient(Sockets(Bytes(*answers)), "token", cloud = true), BrowserNetwork.network("c-chat1"), target) }.exceptionOrNull() as BrowserException
        // Happy Cloud answers the page's own CONNECT once the compute stopped,
        assertEquals(BrowserException.Kind.ComputeGone, opening("HTTP/1.1 200 OK\r\n\r\n", refusal(503, "compute_offline")).kind)
        // and the network's own after its grace, or with no compute at all.
        assertEquals(BrowserException.Kind.ComputeGone, opening(refusal(503, "draining")).kind)
        assertEquals(BrowserException.Kind.ComputeGone, opening(refusal(409, "no_compute")).kind)
        // A dev server that isn't running is still the server's answer.
        opening("HTTP/1.1 200 OK\r\n\r\n", refusal(502, "proxy_target_unavailable")).let {
            assertEquals(BrowserException.Kind.Upstream, it.kind)
            assertEquals(502, it.status)
        }
        // An agent with no compute names no network.
        val detached = AgentClient(
            Routing(
                mapOf(
                    "/v0/agents/chat1" to """{"agent":{"id":"chat1","workspaceId":"botworkspace","status":"idle"}}""",
                    "/v0/agents/chat1/proxy" to """{"error":"No compute","code":"no_compute"}""",
                ),
                statuses = mapOf("/v0/agents/chat1/proxy" to 409),
            ),
            "test",
            cloud = true,
        )
        assertEquals(BrowserException.Kind.ComputeGone, (runCatching { detached.browserNetwork(agentId = "chat1") }.exceptionOrNull() as? BrowserException)?.kind)
    }

    @Test fun anOpenTunnelClosedForItsComputeIsToldOnceBothSidesClose() = runBlocking {
        // The page's side waits, as a dev server's socket does.
        val local = object : TransportSocket {
            var closed = false
            override suspend fun read(maximumBytes: Int): ByteArray = kotlinx.coroutines.awaitCancellation()
            override suspend fun write(bytes: ByteArray) {}
            override fun close() {
                closed = true
            }
        }
        val remote = object : TransportSocket {
            var closed = false
            override suspend fun read(maximumBytes: Int): ByteArray = throw BrowserException(BrowserException.Kind.ComputeGone)
            override suspend fun write(bytes: ByteArray) {}
            override fun close() {
                closed = true
            }
        }
        val error = runCatching { BrowserRelay.duplex(local, remote) }.exceptionOrNull()
        assertEquals(BrowserException.Kind.ComputeGone, (error as? BrowserException)?.kind)
        assertTrue(local.closed)
        assertTrue(remote.closed)
        // Any other end is just an end.
        BrowserRelay.duplex(Bytes(), Bytes())
    }

    @Test fun chunkedRequestIsBoundedAndCannotSmuggleAnotherRequest() = runBlocking {
        val chunked = head("PUT /api/v1/kv/entry HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n")
        val stream = Bytes("2\r\n{}\r\n0\r\n\r\nGET /v0/config HTTP/1.1\r\n\r\n")
        val (request, body) = BrowserRelay.requestBody(chunked, ByteArray(0), stream)
        assertArrayEquals("{}".toByteArray(), body)
        assertEquals("2", request.value("Content-Length"))
        assertNull(request.value("Transfer-Encoding"))
        val bad = head("PUT /api/v1/kv/entry HTTP/1.1\r\nContent-Length: 1\r\nTransfer-Encoding: chunked\r\n\r\n")
        val error = runCatching { BrowserRelay.requestBody(bad, ByteArray(0), stream) }.exceptionOrNull()
        assertEquals(BrowserException.Kind.Malformed, (error as? BrowserException)?.kind)
    }

    @Test fun aResponseIsReadByItsLengthItsChunksOrToTheClose() = runBlocking {
        val (_, length, status) = BrowserRelay.response(Bytes("HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nhe", "llo", "extra"), 100)
        assertEquals(200, status)
        assertEquals("hello", length.decodeToString())
        val (_, chunks, _) = BrowserRelay.response(Bytes("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n3\r\none\r\n", "3\r\ntwo\r\n0\r\n\r\n"), 100)
        assertEquals("onetwo", chunks.decodeToString())
        val (_, closed, _) = BrowserRelay.response(Bytes("HTTP/1.1 200 OK\r\n\r\nstream"), 100)
        assertEquals("stream", closed.decodeToString())
        val tooLarge = runCatching { BrowserRelay.response(Bytes("HTTP/1.1 200 OK\r\nContent-Length: 500\r\n\r\n"), 100) }.exceptionOrNull()
        assertEquals(BrowserException.Kind.TooLarge, (tooLarge as? BrowserException)?.kind)
        val truncated = runCatching { BrowserRelay.response(Bytes("HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nhe"), 100) }.exceptionOrNull()
        assertEquals(BrowserException.Kind.Malformed, (truncated as? BrowserException)?.kind)
    }

    @Test fun thirdPartyFramesCannotBorrowArtifactApi() {
        val authority = BrowserPolicy.Authority.of("http://artifact.invalid")!!
        for (origin in listOf("https://attacker.example", "null", "http://artifact.invalid:1234")) {
            throwsBrowser(BrowserException.Kind.Forbidden) {
                BrowserPolicy.checkArtifactOrigin(head("POST /api/v1/debug/log HTTP/1.1\r\nOrigin: $origin\r\n\r\n"), authority)
            }
        }
        BrowserPolicy.checkArtifactOrigin(head("POST /api/v1/debug/log HTTP/1.1\r\nOrigin: http://artifact.invalid\r\nSec-Fetch-Site: same-origin\r\n\r\n"), authority)
        throwsBrowser(BrowserException.Kind.Forbidden) {
            BrowserPolicy.checkArtifactOrigin(head("GET /api/v1/x HTTP/1.1\r\nSec-Fetch-Site: cross-site\r\n\r\n"), authority)
        }
    }

    @Test fun failuresDistinguishLocalValidationFromUpstreamTransport() {
        val cases = listOf(
            BrowserException(BrowserException.Kind.Forbidden) to (403 to "forbidden"),
            BrowserException(BrowserException.Kind.Malformed) to (400 to "request_invalid"),
            BrowserException(BrowserException.Kind.TooLarge) to (413 to "request_too_large"),
            BrowserException(BrowserException.Kind.Unavailable) to (503 to "route_unavailable"),
            BrowserException(BrowserException.Kind.Timeout) to (408 to "request_timeout"),
            BrowserException(BrowserException.Kind.Upstream, 403) to (403 to "upstream_refused"),
        )
        for ((error, expected) in cases) {
            val failure = BrowserFailure.of(error)
            assertEquals(expected.first, failure.status)
            assertEquals("browser_proxy_" + expected.second, failure.code)
            assertTrue(failure.bytes.decodeToString().contains("X-Happy-Proxy-Error: " + failure.code))
        }
        assertEquals(504, BrowserFailure.of(BrowserUpstreamException(BrowserException(BrowserException.Kind.Timeout))).status)
        assertEquals(502, BrowserFailure.of(BrowserUpstreamException(java.io.IOException("closed"))).status)
        assertEquals("browser_proxy_upstream_response_invalid", BrowserFailure.of(BrowserUpstreamException(BrowserException(BrowserException.Kind.Malformed))).code)
        assertEquals(500, BrowserFailure.of(IllegalStateException()).status)
    }
}
