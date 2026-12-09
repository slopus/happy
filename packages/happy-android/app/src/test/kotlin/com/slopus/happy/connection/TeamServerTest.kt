package com.slopus.happy.connection

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentSessions
import com.slopus.happy.analytics.AnalyticsEvent
import com.slopus.happy.analytics.SignInError
import com.slopus.happy.analytics.SignInMethod
import com.slopus.happy.auth.ExpoSecureStore
import com.slopus.happy.auth.SecureStoreKeys
import com.slopus.happy.testing.SoftwareKeys
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import java.io.File
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.assertNull
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/**
 * A team server behind an SSO edge, kept as an agent connection: its
 * refresh token Keystore-encrypted, its access token refreshed before it
 * expires and after a 401, and the edge's refusals read as "sign in again".
 */
@RunWith(AndroidJUnit4::class)
class TeamServerTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val keys = SoftwareKeys()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val certificate = HeldCertificate.Builder().commonName("localhost").addSubjectAlternativeName("localhost").build()
    private val sso = MockWebServer().apply {
        useHttps(HandshakeCertificates.Builder().heldCertificate(certificate).build().sslSocketFactory())
        protocols = listOf(Protocol.HTTP_1_1)
        start()
    }
    private val roots = HandshakeCertificates.Builder().addTrustedCertificate(certificate.certificate).build()
    private val http = OkHttpClient.Builder().sslSocketFactory(roots.sslSocketFactory(), roots.trustManager).build()
    private var now = 1_000_000L
    private val auth = ServerAuthClient(http, now = { now })
    private val daemon = Daemon()
    private val origin = AgentOrigin.parse("https://happy.acme.example")
    private val secretPrefs get() = context.getSharedPreferences(AgentConnections.SECRETS_PREFS, Context.MODE_PRIVATE)
    private val registryPrefs get() = context.getSharedPreferences(AgentConnections.REGISTRY_PREFS, Context.MODE_PRIVATE)

    private fun connections(keys: SecureStoreKeys = this.keys) = AgentConnections(
        secrets = ExpoSecureStore(secretPrefs, keys, keychainService = AgentConnections.KEYCHAIN_SERVICE),
        registry = registryPrefs,
        makeTransport = { daemon },
        now = { now },
        serverAuth = auth,
    )

    private val refreshUrl get() = "https://localhost:${sso.port}/oauth/token"
    private fun json(body: String, code: Int = 200) = MockResponse.Builder().code(code).addHeader("Content-Type", "application/json").body(body).build()

    /** The daemon behind the edge: accepts [valid] tokens; [edge] answers in its place when set. */
    private class Daemon : Transport {
        val valid = mutableSetOf<String>()
        var edge: TransportResponse? = null
        /** Tokens of a member without a profile: everything but health, profile and discovery is a 401. */
        val noProfile = mutableSetOf<String>()
        /** Tokens of a member without a profile on a cluster after 7333447: a 403 `profile_required` instead of the 401. */
        val noProfile403 = mutableSetOf<String>()
        val calls = mutableListOf<Pair<String, String>>()
        /** Set: every request waits on it, after saying so in [held]. */
        @Volatile var hold: CompletableDeferred<Unit>? = null
        val held = CompletableDeferred<Unit>()

        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
            calls += path to credential
            hold?.let { gate ->
                held.complete(Unit)
                gate.await()
            }
            edge?.let { return it }
            if (path == "/v0/authentication") {
                val ok = credential in valid
                val user = if (ok && credential !in noProfile) "\"u1\"" else "null"
                return TransportResponse(200, mapOf("content-type" to "application/json"), "{\"authenticated\":$ok,\"userId\":$user,\"methods\":[]}".toByteArray())
            }
            if (credential !in valid) return happy(401, "unauthorized")
            if (credential in noProfile && path !in setOf("/v0/health", "/v0/profile")) return happy(401, "unauthorized")
            if (credential in noProfile403 && path !in setOf("/v0/health", "/v0/profile")) return happy(403, "profile_required")
            return when (path) {
                "/v0/health" -> TransportResponse(200, mapOf("content-type" to "application/json"), """{"healthy":true,"ready":true,"version":{"protocol":33,"daemon":"1"},"capabilities":{"webSocketTunnels":true}}""".toByteArray())
                // A member may not read the node's configuration.
                "/v0/config" -> happy(403, "forbidden")
                "/v0/forbidden" -> happy(403, "forbidden")
                else -> TransportResponse(200, mapOf("content-type" to "application/json"), "{}".toByteArray())
            }
        }

        override suspend fun close() {}

        fun happy(status: Int, code: String) = TransportResponse(status, mapOf("content-type" to "application/json"), """{"error":"$code","code":"$code"}""".toByteArray())
    }

    @Before
    fun setUp() {
        secretPrefs.edit().clear().commit()
        registryPrefs.edit().clear().commit()
    }

    @After
    fun tearDown() {
        scope.cancel()
        sso.close()
    }

    private suspend fun signedIn(connections: AgentConnections, expiresIn: Long = 300_000): AgentConnection {
        daemon.valid += "access-1"
        val credential = OAuthCredential("jwt", "happy", refreshUrl, "refresh-1", "https://happy.acme.example", userId = "u1")
        return connections.addServer(origin, credential, AccessToken("access-1", now + expiresIn), fallbackName = "happy.acme.example")
    }

    /** [id]'s client; with [tellsAccount], its refusals sign the account out as a session's do. */
    private fun client(connections: AgentConnections, id: String, tellsAccount: Boolean = false) = AgentClient.lazy {
        val credentials = connections.credentials(id)!!
        AgentClient.Link(daemon, connections.bearer(id, credentials), renew = { stale -> connections.renew(id, stale) }, signedOut = if (tellsAccount) { profile -> connections.signedOut(id, profile) } else null)
    }

    @Test
    fun aServerIsKeptWithItsRefreshTokenEncrypted() = runBlocking {
        val connections = connections()
        val account = signedIn(connections)
        assertEquals("https://happy.acme.example", account.server)
        assertEquals("happy.acme.example", account.name)
        val credentials = connections()
            .credentials(account.id)!!
        assertEquals("https://happy.acme.example", credentials.publicUrl)
        assertEquals("", credentials.deviceToken)
        assertEquals("refresh-1", credentials.oauth?.refreshToken)
        assertFalse((secretPrefs.all.values + registryPrefs.all.values).joinToString().contains("refresh-1"))
        // The access token is in memory only.
        assertFalse((secretPrefs.all.values + registryPrefs.all.values).joinToString().contains("access-1"))
        assertEquals("access-1", connections.bearer(account.id, credentials))
        // The same member signing in again renews the same connection.
        assertEquals(account.id, signedIn(connections).id)
        assertEquals(1, connections.accounts.value.size)
    }

    @Test
    fun anExpiringTokenIsRefreshedAndTheRotationKept() = runBlocking {
        val connections = connections()
        val account = signedIn(connections, expiresIn = 30_000)
        val access2 = jwt("https://happy.acme.example", tag = "access-2")
        sso.enqueue(json("""{"access_token":"$access2","token_type":"Bearer","expires_in":600,"refresh_token":"refresh-2"}"""))
        daemon.valid += access2
        // Within a minute of expiry: refreshed before it is sent.
        assertEquals(access2, connections.bearer(account.id, connections.credentials(account.id)!!))
        assertEquals("refresh-2", connections().credentials(account.id)?.oauth?.refreshToken)
        assertEquals("/oauth/token", sso.takeRequest().target)
        // Fresh now: no second refresh.
        assertEquals(access2, connections.bearer(account.id, connections.credentials(account.id)!!))
        assertEquals(1, sso.requestCount)
    }

    @Test
    fun a401IsRetriedOnceWithARenewedToken() = runBlocking {
        val connections = connections()
        val account = signedIn(connections)
        // The IdP revoked access-1 early: the daemon refuses it.
        daemon.valid.clear()
        val access2 = jwt("https://happy.acme.example", tag = "access-2")
        daemon.valid += access2
        sso.enqueue(json("""{"access_token":"$access2","token_type":"Bearer","expires_in":600}"""))
        val client = client(connections, account.id)
        assertEquals(200, client.send("GET", "/v0/projects").status)
        assertEquals(listOf("/v0/projects" to "access-1", "/v0/authentication" to "access-1", "/v0/projects" to access2), daemon.calls.filter { it.first == "/v0/projects" || it.first == "/v0/authentication" })
        // A refusal from the daemon itself is an ordinary error, not a sign-in.
        try { client.send("GET", "/v0/forbidden"); fail() } catch (e: AgentApiException) { assertEquals("forbidden", e.code) }
    }

    @Test
    fun aDaemon401WithAValidTokenIsTheProfileGate() = runBlocking {
        val connections = connections()
        val account = signedIn(connections)
        daemon.noProfile += "access-1"
        val client = client(connections, account.id)
        try { client.send("GET", "/v0/projects"); fail() } catch (e: AgentConnectionException) { assertEquals(AgentConnectionException.Reason.ProfileRequired, e.reason) }
        // Asked, not refreshed.
        assertEquals(0, sso.requestCount)
        assertEquals("access-1", daemon.calls.last { it.first == "/v0/authentication" }.second)
    }

    @Test
    fun theDaemons403ProfileRequiredIsTheProfileGate() = runBlocking {
        val connections = connections()
        val account = signedIn(connections)
        daemon.noProfile403 += "access-1"
        val client = client(connections, account.id, tellsAccount = true)
        try { client.send("GET", "/v0/projects"); fail() } catch (e: AgentConnectionException) { assertEquals(AgentConnectionException.Reason.ProfileRequired, e.reason) }
        // No refresh and no sign-in: a name is owed, and the credentials stay.
        assertEquals(0, sso.requestCount)
        val owed = connections.accounts.value.single()
        assertTrue(owed.signInRequired && owed.profileRequired)
        assertFalse(owed.sessionEnded)
        assertTrue(connections.credentials(account.id) != null)
        // The node's name and picture, read the same way, say so too.
        try { AgentIdentity.refresh(client.requester, "x", oauth = true); fail() } catch (e: AgentConnectionException) { assertEquals(AgentConnectionException.Reason.ProfileRequired, e.reason) }
        // Any other 403 of the daemon's stays an ordinary refusal.
        daemon.noProfile403.clear()
        try { client.send("GET", "/v0/forbidden"); fail() } catch (e: AgentApiException) { assertEquals("forbidden", e.code) }
    }

    @Test
    fun theEdgeAndAFailedRefreshMeanSignInAgain() = runBlocking {
        val connections = connections()
        val account = signedIn(connections)
        val client = client(connections, account.id)
        for (edge in listOf(
            TransportResponse(302, mapOf("location" to "https://idp.example/login")),
            // The edge's own 401: no refresh, no discovery check.
            TransportResponse(401, mapOf("content-type" to "text/html"), "<html>login</html>".toByteArray()),
            TransportResponse(403, mapOf("content-type" to "text/html"), "<html>denied</html>".toByteArray()),
        )) {
            daemon.edge = edge
            try { client.send("GET", "/v0/projects"); fail() } catch (e: AgentConnectionException) { assertEquals(AgentConnectionException.Reason.SignInRequired, e.reason) }
        }
        assertEquals(0, sso.requestCount)
        assertTrue(daemon.calls.none { it.first == "/v0/authentication" })
        // A 401 the refresh can't fix: the connection is flagged for the person.
        daemon.edge = null
        daemon.valid.clear()
        sso.enqueue(json("""{"error":"invalid_grant"}""", 400))
        try { client.send("GET", "/v0/projects"); fail() } catch (e: AgentConnectionException) { assertEquals(AgentConnectionException.Reason.SignInRequired, e.reason) }
        assertTrue(withTimeout(5_000) { connections.accounts.first { list -> list.any { it.signInRequired } } }.isNotEmpty())
    }

    private fun member(user: String, refresh: String) = OAuthCredential("jwt", "happy", refreshUrl, refresh, "https://happy.acme.example", userId = user)

    @Test
    fun anotherMemberSigningInGetsAConnectionOfTheirOwn(): Unit = runBlocking {
        val connections = connections()
        daemon.valid += setOf("access-a", "access-a2", "access-b")
        val a = connections.addServer(origin, member("u-a", "refresh-a"), AccessToken("access-a", now + 300_000), fallbackName = "happy.acme.example")
        assertEquals("u-a", a.userId)
        // The same member again: the same connection, renewed in place.
        val again = connections.addServer(origin, member("u-a", "refresh-a2"), AccessToken("access-a2", now + 300_000), fallbackName = "happy.acme.example", replacing = a.id)
        assertEquals(a.id, again.id)
        connections.signedOut(a.id)
        // Someone else signs in again on it: a new connection, and the first one is wiped.
        val b = connections.addServer(origin, member("u-b", "refresh-b"), AccessToken("access-b", now + 300_000), fallbackName = "happy.acme.example", replacing = a.id)
        assertTrue(b.id != a.id)
        assertEquals(listOf(b.id), connections.accounts.value.map { it.id })
        assertEquals(null, connections.credentials(a.id))
        assertEquals("refresh-b", connections.credentials(b.id)?.oauth?.refreshToken)
        assertFalse(connections.accounts.value.single().signInRequired)
        // Not replacing, by origin alone: still only the same member's.
        val c = connections.addServer(origin, member("u-c", "refresh-c"), AccessToken("access-b", now + 300_000), fallbackName = "happy.acme.example")
        assertTrue(c.id != b.id)
        assertEquals(setOf(b.id, c.id), connections.accounts.value.map { it.id }.toSet())
    }

    /** Only a connection new to this phone is added (a Happy Cloud server's `cloud_server_joined`); the same member's again is kept, not added. */
    @Test
    fun keepingAServerSaysWhetherItAddedAConnection(): Unit = runBlocking {
        val connections = connections()
        daemon.valid += setOf("access-a", "access-a2")
        val first = connections.keepServer(origin, member("u-a", "refresh-a"), AccessToken("access-a", now + 300_000), fallbackName = "happy.acme.example")
        assertTrue(first.added)
        // Signed in again without saying which it replaces: the one it had, not added.
        val again = connections.keepServer(origin, member("u-a", "refresh-a2"), AccessToken("access-a2", now + 300_000), fallbackName = "happy.acme.example")
        assertFalse(again.added)
        assertEquals(first.account.id, again.account.id)
    }

    @Test
    fun theReplacedMembersCachesAreWipedEvenWhenItWasntOpen(): Unit = runBlocking {
        val connections = connections()
        daemon.valid += setOf("access-a", "access-b")
        val a = connections.addServer(origin, member("u-a", "refresh-a"), AccessToken("access-a", now + 300_000), fallbackName = "happy.acme.example")
        val dir = kotlin.io.path.createTempDirectory("agent-connections").toFile()
        val catalog = File(dir, "${a.id}.json").apply { writeText("{}") }
        val chat = File(dir, "${a.id}.chats.json").apply { writeText("{}") }
        // Left by a connection forgotten while the app wasn't running.
        val orphan = File(dir, "agent-connection-gone.json").apply { writeText("{}") }
        AgentSessions(connections, scope, dir, openId = MutableStateFlow(null), foreground = MutableStateFlow(false), makeTransport = { daemon })
        withTimeout(5_000) { while (orphan.exists()) delay(10) }
        assertTrue(catalog.exists() && chat.exists())
        connections.addServer(origin, member("u-b", "refresh-b"), AccessToken("access-b", now + 300_000), fallbackName = "happy.acme.example", replacing = a.id)
        withTimeout(5_000) { while (catalog.exists() || chat.exists()) delay(10) }
        dir.deleteRecursively()
    }

    /** At launch, the sessions picked (Happy Cloud's from an earlier build, C9) end as a refused refresh's would; the rest stand. */
    @Test
    fun theSessionsALaunchPicksEndAndNoOthers(): Unit = runBlocking {
        val connections = connections()
        val beta = AgentOrigin.parse("https://beta.acme.example")
        val old = connections.addServer(origin, member("u-a", "refresh-old"), AccessToken("access-a", now + 300_000), fallbackName = "happy.acme.example")
        val kept = connections.addServer(beta, OAuthCredential("jwt", "happy", "https://api.acme.example/token", "refresh-new", "https://beta.acme.example/", userId = "u-b"), AccessToken("access-b", now + 300_000), fallbackName = "beta.acme.example")
        connections.endSessions { connection, credential -> connection.server == origin.value && credential.refreshUrl != "https://api.acme.example/token" }
        assertTrue(connections.accounts.value.single { it.id == old.id }.sessionEnded)
        assertEquals(null, connections.credentials(old.id))
        assertFalse(connections.accounts.value.single { it.id == kept.id }.signInRequired)
        assertEquals("refresh-new", connections.credentials(kept.id)?.oauth?.refreshToken)
        // Nothing was asked of any token endpoint.
        assertEquals(0, sso.requestCount)
    }

    @Test
    fun aSessionEndingLeavesOnlyItsSignInAndNothingOfItsServer(): Unit = runBlocking {
        val connections = connections()
        daemon.valid += setOf("access-a", "access-b")
        val a = connections.addServer(origin, member("u-a", "refresh-a"), AccessToken("access-a", now + 300_000), fallbackName = "happy.acme.example")
        val other = AgentOrigin.parse("https://happy.other.example")
        val b = connections.addServer(other, member("u-b", "refresh-b"), AccessToken("access-b", now + 300_000), fallbackName = "happy.other.example")
        val dir = kotlin.io.path.createTempDirectory("agent-connections").toFile()
        val staged = kotlin.io.path.createTempDirectory("conversation-media").toFile()
        // A's catalog, a kept conversation, its outbox and its downloaded files; B's catalog and outbox.
        val aFiles = listOf("${a.id}.json", "${a.id}.chats.json", "${a.id}.intents.json").map { File(dir, it).apply { writeText("{}") } } +
            File(dir, "${a.id}.media").apply { mkdirs(); File(this, "photo.jpg").writeText("x") }
        val bFiles = listOf("${b.id}.json", "${b.id}.intents.json").map { File(dir, it).apply { writeText("{}") } }
        val opened = File(staged, "vault-1-1").apply { mkdirs(); File(this, "report.pdf").writeText("x") }
        val sessions = AgentSessions(connections, scope, dir, stagedFiles = staged, openId = MutableStateFlow(a.id), foreground = MutableStateFlow(false), makeTransport = { daemon })
        val session = sessions.session(a.id)!!
        delay(200)
        assertTrue(aFiles.all { it.exists() })

        connections.signedOut(a.id)
        withTimeout(5_000) { while (aFiles.any { it.exists() } || opened.exists()) delay(10) }
        // A keeps its entry, for its Sign in, and nothing else: no credentials, no token, no session.
        val ended = connections.accounts.value.single { it.id == a.id }
        assertTrue(ended.sessionEnded)
        assertEquals(null, connections.credentials(a.id))
        assertEquals(null, sessions.session(a.id))
        // B, another server, is untouched.
        assertTrue(bFiles.all { it.exists() })
        assertEquals("refresh-b", connections.credentials(b.id)?.oauth?.refreshToken)
        assertFalse(connections.accounts.value.single { it.id == b.id }.signInRequired)
        assertEquals("access-b", connections.bearer(b.id, connections.credentials(b.id)!!))

        // Signed in again: a new session, from nothing.
        connections.addServer(origin, member("u-a", "refresh-a2"), AccessToken("access-a", now + 300_000), fallbackName = "happy.acme.example", replacing = a.id)
        assertFalse(connections.accounts.value.single { it.id == a.id }.sessionEnded)
        assertTrue(sessions.session(a.id) !== session)
        dir.deleteRecursively()
        staged.deleteRecursively()
    }

    @Test
    fun aNameOwedIsNotAnEndedSession(): Unit = runBlocking {
        val connections = connections()
        daemon.valid += setOf("access-a")
        val a = connections.addServer(origin, member("u-a", "refresh-a"), AccessToken("access-a", now + 300_000), fallbackName = "happy.acme.example")
        connections.signedOut(a.id, profileRequired = true)
        val owed = connections.accounts.value.single()
        assertTrue(owed.signInRequired && owed.profileRequired)
        assertFalse(owed.sessionEnded)
        assertEquals("refresh-a", connections.credentials(a.id)?.oauth?.refreshToken)
        assertEquals("refresh-a", connections().credentials(a.id)?.oauth?.refreshToken)
    }

    @Test
    fun aSessionEndedUnderAnOlderBuildHasItsCredentialsForgottenOnStart(): Unit = runBlocking {
        val connections = connections()
        daemon.valid += setOf("access-a")
        val a = connections.addServer(origin, member("u-a", "refresh-a"), AccessToken("access-a", now + 300_000), fallbackName = "happy.acme.example")
        // Signed out as builds before did: flagged, the credentials kept.
        connections.update(a.id) { it.copy(signInRequired = true) }
        assertEquals("refresh-a", connections.credentials(a.id)?.oauth?.refreshToken)
        val started = connections()
        assertTrue(started.accounts.value.single().sessionEnded)
        assertEquals(null, started.credentials(a.id))
    }

    @Test
    fun aRefreshOfAnOlderGrantIsDroppedWhenASignInLandsFirst(): Unit = runBlocking {
        val connections = connections()
        daemon.valid += setOf("access-a", "access-b")
        val a = connections.addServer(origin, member("u-a", "refresh-a"), AccessToken("access-a", now), fallbackName = "happy.acme.example")
        // A's refresh is slow; the person signs in again (as B) before it answers.
        sso.enqueue(json("""{"access_token":"${jwt("https://happy.acme.example", tag = "late")}","token_type":"Bearer","expires_in":600,"refresh_token":"refresh-late"}""").newBuilder().headersDelay(1, java.util.concurrent.TimeUnit.SECONDS).build())
        val late = scope.async { connections.bearer(a.id, connections.credentials(a.id)!!) }
        withTimeout(5_000) { while (sso.requestCount == 0) delay(10) }
        val b = connections.addServer(origin, member("u-a", "refresh-b"), AccessToken("access-b", now + 300_000), fallbackName = "happy.acme.example", replacing = a.id)
        assertEquals(a.id, b.id)
        // The late answer is dropped: B's grant stands, kept and in use.
        assertEquals("access-b", late.await())
        assertEquals("refresh-b", connections.credentials(b.id)?.oauth?.refreshToken)
        assertEquals("access-b", connections.bearer(b.id, connections.credentials(b.id)!!))
    }

    @Test
    fun anOlderGrantsRefusedRefreshDoesntSignOutTheNewOne(): Unit = runBlocking {
        val connections = connections()
        daemon.valid += setOf("access-a", "access-b")
        val a = connections.addServer(origin, member("u-a", "refresh-a"), AccessToken("access-a", now), fallbackName = "happy.acme.example")
        sso.enqueue(json("""{"error":"invalid_grant"}""", 400).newBuilder().headersDelay(1, java.util.concurrent.TimeUnit.SECONDS).build())
        val late = scope.async { connections.bearer(a.id, connections.credentials(a.id)!!) }
        withTimeout(5_000) { while (sso.requestCount == 0) delay(10) }
        connections.addServer(origin, member("u-a", "refresh-b"), AccessToken("access-b", now + 300_000), fallbackName = "happy.acme.example", replacing = a.id)
        // Not an auth failure: the request goes on with the new sign-in's token.
        assertEquals("access-b", late.await())
        assertFalse(connections.accounts.value.single().signInRequired)
        assertEquals("refresh-b", connections.credentials(a.id)?.oauth?.refreshToken)
    }

    /** [keys] whose Keystore refuses while [failing]: a save that can't be made. */
    private class FlakyKeys(private val inner: SoftwareKeys) : SecureStoreKeys by inner {
        @Volatile var failing = false
        override fun secretKey(alias: String): javax.crypto.SecretKey? = if (failing) throw java.security.GeneralSecurityException("Keystore unavailable") else inner.secretKey(alias)
    }

    /** A's connection, whole: its entry, its credential and its cache. */
    private suspend fun assertIntact(connections: AgentConnections, a: AgentConnection, cache: File) {
        assertEquals(listOf(a.id), connections.accounts.value.map { it.id })
        assertEquals("u-a", connections.accounts.value.single().userId)
        assertEquals("refresh-a", connections.credentials(a.id)?.oauth?.refreshToken)
        assertTrue(cache.exists())
    }

    @Test
    fun anotherMemberCancelledWhileTheServerIsAskedLeavesTheFirstWhole(): Unit = runBlocking {
        val connections = connections()
        daemon.valid += setOf("access-a", "access-b")
        val a = connections.addServer(origin, member("u-a", "refresh-a"), AccessToken("access-a", now + 300_000), fallbackName = "happy.acme.example")
        val dir = kotlin.io.path.createTempDirectory("agent-connections").toFile()
        val cache = File(dir, "${a.id}.json").apply { writeText("{}") }
        AgentSessions(connections, scope, dir, openId = MutableStateFlow(null), foreground = MutableStateFlow(false), makeTransport = { daemon })
        daemon.hold = CompletableDeferred()
        val b = scope.async { connections.addServer(origin, member("u-b", "refresh-b"), AccessToken("access-b", now + 300_000), fallbackName = "happy.acme.example", replacing = a.id) }
        withTimeout(5_000) { daemon.held.await() }
        // The person backs out of the sign-in while the server is asked who it is.
        b.cancel()
        daemon.hold = null
        delay(200)
        assertTrue(b.isCancelled)
        assertIntact(connections, a, cache)
        assertIntact(connections(), a, cache)
        dir.deleteRecursively()
    }

    @Test
    fun anotherMembersCredentialThatCantBeSavedLeavesTheFirstWhole(): Unit = runBlocking {
        val flaky = FlakyKeys(keys)
        val connections = connections(flaky)
        daemon.valid += setOf("access-a", "access-b")
        val a = connections.addServer(origin, member("u-a", "refresh-a"), AccessToken("access-a", now + 300_000), fallbackName = "happy.acme.example")
        val dir = kotlin.io.path.createTempDirectory("agent-connections").toFile()
        val cache = File(dir, "${a.id}.json").apply { writeText("{}") }
        AgentSessions(connections, scope, dir, openId = MutableStateFlow(null), foreground = MutableStateFlow(false), makeTransport = { daemon })
        flaky.failing = true
        try {
            connections.addServer(origin, member("u-b", "refresh-b"), AccessToken("access-b", now + 300_000), fallbackName = "happy.acme.example", replacing = a.id)
            fail()
        } catch (_: java.security.GeneralSecurityException) {
        }
        flaky.failing = false
        delay(200)
        assertIntact(connections, a, cache)
        assertIntact(connections(flaky), a, cache)
        // And the access token in use is still A's.
        assertEquals("access-a", connections.bearer(a.id, connections.credentials(a.id)!!))
        dir.deleteRecursively()
    }

    @Test
    fun anOlderGrantsRefusedRefreshDoesntSignOutALiveSession(): Unit = runBlocking {
        val connections = connections()
        daemon.valid += setOf("access-a", "access-b")
        // Signed in, its access token expired: the session's first request refreshes it, slowly.
        val a = connections.addServer(origin, member("u-a", "refresh-a"), AccessToken("access-a", now), fallbackName = "happy.acme.example")
        sso.enqueue(json("""{"error":"invalid_grant"}""", 400).newBuilder().headersDelay(1, java.util.concurrent.TimeUnit.SECONDS).build())
        val sessions = AgentSessions(connections, scope, null, openId = MutableStateFlow(a.id), foreground = MutableStateFlow(true), identityRefreshMillis = 60_000, makeTransport = { daemon })
        val session = sessions.session(a.id)!!
        withTimeout(5_000) { while (sso.requestCount == 0) delay(10) }
        // The same member signs in again before the refusal comes back.
        connections.addServer(origin, member("u-a", "refresh-b"), AccessToken("access-b", now + 300_000), fallbackName = "happy.acme.example", replacing = a.id)
        // The session and identity refresh go on with the new token; nothing signs the new sign-in out.
        withTimeout(10_000) { while (daemon.calls.none { it.second == "access-b" && it.first != "/v0/authentication" }) delay(20) }
        delay(1_500)
        assertFalse(connections.accounts.value.single().signInRequired)
        assertEquals(1, sso.requestCount)
        assertEquals("refresh-b", connections.credentials(a.id)?.oauth?.refreshToken)
        assertTrue(session.status.value != com.slopus.happy.agent.AgentLinkStatus.Revoked)
    }

    @Test
    fun aRefusalUnderAnOlderSignInDoesntSignOutTheNewOne(): Unit = runBlocking {
        val connections = connections()
        daemon.valid += setOf("access-a", "access-b")
        val a = connections.addServer(origin, member("u-a", "refresh-a"), AccessToken("access-a", now + 300_000), fallbackName = "happy.acme.example")
        val before = connections.grant(a.id)
        connections.addServer(origin, member("u-a", "refresh-b"), AccessToken("access-b", now + 300_000), fallbackName = "happy.acme.example", replacing = a.id)
        // A request made under the first sign-in met the edge's 302 after the second landed.
        connections.signedOut(a.id, grant = before)
        assertFalse(connections.accounts.value.single().signInRequired)
        connections.signedOut(a.id, grant = connections.grant(a.id))
        assertTrue(connections.accounts.value.single().signInRequired)
    }

    @Test
    fun aSignInLandingWhileMissingCredentialsAreCheckedStands(): Unit = runBlocking {
        val connections = connections()
        daemon.valid += setOf("access-a", "access-b")
        val a = connections.addServer(origin, member("u-a", "refresh-a"), AccessToken("access-a", now + 300_000), fallbackName = "happy.acme.example")
        keys.delete(ExpoSecureStore(secretPrefs, keys, keychainService = AgentConnections.KEYCHAIN_SERVICE).aesAlias(usesKeystoreSuffix = true))
        // The key is gone when the link reads; the person signs in again before it acts on that.
        val credentials = connections.linkCredentials(a.id, afterRead = {
            connections.addServer(origin, member("u-a", "refresh-b"), AccessToken("access-b", now + 300_000), fallbackName = "happy.acme.example", replacing = a.id)
        })
        assertEquals("refresh-b", credentials?.oauth?.refreshToken)
        assertFalse(connections.accounts.value.single().signInRequired)
    }

    @Test
    fun aServerWhoseKeystoreKeyIsGoneIsSignedOut(): Unit = runBlocking {
        val connections = connections()
        val account = signedIn(connections)
        // Restored or moved to another phone: the preferences came, the Keystore key didn't.
        keys.delete(ExpoSecureStore(secretPrefs, keys, keychainService = AgentConnections.KEYCHAIN_SERVICE).aesAlias(usesKeystoreSuffix = true))
        val again = connections()
        try { again.linkCredentials(account.id); fail() } catch (e: AgentConnectionException) { assertEquals(AgentConnectionException.Reason.SignInRequired, e.reason) }
        val listed = again.accounts.value.single()
        assertTrue(listed.signInRequired)
        assertFalse(listed.revoked)
        assertEquals(null, again.credentials(account.id))
    }

    @Test
    fun identityReadsHealthsTunnelCapabilityWithoutTheConfig() = runBlocking {
        val connections = connections()
        val account = signedIn(connections)
        val info = AgentIdentity.refresh(client(connections, account.id).requester, "fallback", oauth = true)
        assertEquals("fallback", info.name)
        assertTrue(info.webSocketTunnels)
    }

    @Test
    fun aSignInRunsDiscoveryBrowserCallbackAndProfile() = runBlocking {
        val connections = connections()
        // The daemon's origin is this mock (discovery and profile), and so is the SSO.
        val server = "https://localhost:${sso.port}"
        val flow = ServerSignInFlow(scope, connections, auth, expectedInstance = INSTANCE)
        sso.enqueue(discovery(server))
        flow.start(server)
        val ready = withTimeout(5_000) { flow.state.first { it is ServerSignInState.Ready } } as ServerSignInState.Ready
        assertEquals("Acme SSO", ready.method.name)
        val url = flow.browserUrl()!!.toHttpUrl()
        val state = url.queryParameter("state")!!
        // A stale page's callback is ignored, and so is a malformed one any app could send; this one's is taken.
        flow.callback("happy://oauth/callback?code=old&state=stale")
        assertTrue(flow.state.value is ServerSignInState.InBrowser)
        listOf("happy://oauth/callback?state=%", "happy://oauth/callback?state=%zz&code=x", "happy://oauth/callback?%E0%A4%A=1&state=$state").forEach {
            flow.callback(it)
            assertTrue(it, flow.state.value is ServerSignInState.InBrowser)
        }
        assertEquals(null, ServerAuthClient.query("happy://oauth/callback?state=%"))
        val access1 = jwt(server, tag = "access-1")
        val access2 = jwt(server, tag = "access-2")
        sso.enqueue(json("""{"access_token":"$access1","token_type":"Bearer","expires_in":600,"refresh_token":"refresh-1"}"""))
        sso.enqueue(json("""{"authenticated":true,"userId":null,"methods":[]}"""))
        // The code's installation, checked before the name.
        sso.enqueue(health(INSTANCE))
        // What the server suggests: the name to start from, and the email saved with it.
        sso.enqueue(json("""{"profile":{"userId":null,"name":" Steve K ","email":"steve@acme.example"}}"""))
        daemon.valid += access1
        flow.callback("happy://oauth/callback?code=c1&state=$state")
        val asking = withTimeout(5_000) { flow.state.first { it is ServerSignInState.NeedsName } } as ServerSignInState.NeedsName
        assertEquals("Steve K", asking.suggested)
        // The access token expired while the name was typed: refreshed (rotating) once, and saved.
        sso.enqueue(json("""{"error":"Unauthorized","code":"unauthorized"}""", 401))
        sso.enqueue(json("""{"access_token":"$access2","token_type":"Bearer","expires_in":600,"refresh_token":"refresh-2"}"""))
        sso.enqueue(json("""{"profile":{}}"""))
        sso.enqueue(json("""{"authenticated":true,"userId":"u1","methods":[]}"""))
        flow.submitName("Steve")
        val done = withTimeout(5_000) { flow.state.first { it is ServerSignInState.Done } } as ServerSignInState.Done
        assertEquals(server, done.account.server)
        assertEquals("refresh-2", connections.credentials(done.account.id)?.oauth?.refreshToken)
        // A new member: who they are is asked once the name is saved, and kept with the credential.
        assertEquals("u1", done.account.userId)
        assertEquals("u1", connections.credentials(done.account.id)?.oauth?.userId)
        val requests = (0 until sso.requestCount).map { sso.takeRequest() }
        val patches = requests.filter { it.method == "PATCH" }
        assertEquals(listOf("Bearer $access1", "Bearer $access2"), patches.map { it.headers["Authorization"] })
        assertEquals("""{"name":"Steve","email":"steve@acme.example"}""", patches.last().body?.utf8())
        assertEquals(listOf("Bearer $access1"), requests.filter { it.target == "/v0/health" }.map { it.headers["Authorization"] })
    }

    @Test
    fun aSignInWithATokenFromElsewhereSkipsTheBrowser() = runBlocking {
        val connections = connections()
        val server = "https://localhost:${sso.port}"
        val flow = ServerSignInFlow(scope, connections, auth)
        val access = jwt(server, tag = "cloud-1")
        sso.enqueue(json("""{"access":"active"}"""))
        sso.enqueue(json("""{"authenticated":true,"userId":"u-cloud","methods":[]}"""))
        daemon.valid += access
        flow.startWith(server) { origin ->
            assertEquals(server, origin.value)
            OAuthGrant(AccessToken(access, now + 600_000), "cloud-refresh") to
                OAuthCredential("happy-accounts", "happy", "https://auth.example/token", "cloud-refresh", "$server/")
        }
        val done = withTimeout(5_000) { flow.state.first { it is ServerSignInState.Done || it is ServerSignInState.Failed } }
        assertTrue(done.toString(), done is ServerSignInState.Done)
        done as ServerSignInState.Done
        assertEquals("u-cloud", done.account.userId)
        val kept = connections.credentials(done.account.id)?.oauth
        assertEquals("https://auth.example/token", kept?.refreshUrl)
        assertEquals("cloud-refresh", kept?.refreshToken)
        // Only whether the server lets the member in, and its check: no discovery, no token endpoint.
        assertEquals(listOf("GET /v0/server/access", "GET /v0/authentication"), (0 until sso.requestCount).map { sso.takeRequest().let { r -> "${r.method} ${r.target}" } })
    }

    /**
     * Two people, one server, one phone (invite contract v2 §1). A's
     * connection to the server is on the phone when B accepts an invite to
     * it. The server is added the way an accepted invite adds it
     * (`joinCloudServer`): with a token of the accepting account's own,
     * the member read from that token, and nothing named to replace. B gets
     * a connection of their own; A's is not the one that opens, and is left
     * exactly as it was, signed in or signed out. Only the same member on
     * the same server is the same connection.
     */
    @Test
    fun twoPeopleOnOneServerEachGetTheirOwnConnection() = runBlocking {
        val connections = connections()
        val server = "https://localhost:${sso.port}"
        val here = AgentOrigin.parse(server)
        fun credential(refresh: String, user: String? = null) = OAuthCredential("happy-accounts", "happy", "https://auth.example/token", refresh, "$server/", userId = user)
        /** An invite just accepted by the account whose server token is [access], which the server says is [user]'s. */
        suspend fun join(access: String, refresh: String, user: String): AgentConnection {
            daemon.valid += access
            val flow = ServerSignInFlow(scope, connections, auth)
            sso.enqueue(json("""{"access":"active"}"""))
            sso.enqueue(json("""{"authenticated":true,"userId":"$user","methods":[]}"""))
            flow.startWith(server) { OAuthGrant(AccessToken(access, now + 600_000), refresh) to credential(refresh) }
            val done = withTimeout(5_000) { flow.state.first { it is ServerSignInState.Done || it is ServerSignInState.Failed } }
            assertTrue(done.toString(), done is ServerSignInState.Done)
            return (done as ServerSignInState.Done).account
        }
        suspend fun kept(id: String) = connections.credentials(id)?.oauth?.refreshToken

        val accessA = jwt(server, tag = "a")
        daemon.valid += accessA
        val a = connections.addServer(here, credential("refresh-a", user = "u-a"), AccessToken(accessA, now + 600_000), fallbackName = "acme")

        // B joins: a connection of B's own beside A's, which is as it was.
        val b = join(jwt(server, tag = "b"), "refresh-b", "u-b")
        assertTrue("B is not opened as A", b.id != a.id)
        assertEquals("u-b", b.userId)
        assertEquals(server, b.server)
        assertEquals(setOf(a.id, b.id), connections.accounts.value.map { it.id }.toSet())
        assertEquals("u-a", connections.accounts.value.first { it.id == a.id }.userId)
        assertEquals("refresh-a", kept(a.id))
        assertEquals("refresh-b", kept(b.id))
        assertFalse(connections.accounts.value.any { it.signInRequired })

        // A's signed out, and someone else joins: A's is neither opened, signed in as them, nor wiped.
        connections.signedOut(a.id)
        val c = join(jwt(server, tag = "c"), "refresh-c", "u-c")
        assertEquals(setOf(a.id, b.id, c.id), connections.accounts.value.map { it.id }.toSet())
        assertEquals("u-c", c.userId)
        val left = connections.accounts.value.first { it.id == a.id }
        assertTrue("A's stays signed out", left.signInRequired)
        assertEquals("u-a", left.userId)

        // The same member on the same server is the one connection reused: B joining again renews B's in place.
        val again = join(jwt(server, tag = "b2"), "refresh-b2", "u-b")
        assertEquals(b.id, again.id)
        assertEquals("refresh-b2", kept(b.id))
        assertEquals(setOf(a.id, b.id, c.id), connections.accounts.value.map { it.id }.toSet())
        // And A, signed out, joining again as A gets A's own back, signed in.
        val back = join(jwt(server, tag = "a2"), "refresh-a2", "u-a")
        assertEquals(a.id, back.id)
        assertFalse(connections.accounts.value.first { it.id == a.id }.signInRequired)
        assertEquals(3, connections.accounts.value.size)
    }

    @Test
    fun aTokenThatCannotBeHadFailsAndRetriesTheSameWay() = runBlocking {
        val connections = connections()
        val server = "https://localhost:${sso.port}"
        val flow = ServerSignInFlow(scope, connections, auth)
        var asked = 0
        flow.startWith(server) {
            asked++
            throw ServerAuthException(ServerAuthException.Reason.Denied)
        }
        val failed = withTimeout(5_000) { flow.state.first { it is ServerSignInState.Failed } } as ServerSignInState.Failed
        assertEquals(ServerAuthException.Reason.Denied, failed.reason)
        flow.retry()
        withTimeout(5_000) { while (asked < 2) delay(10) }
        assertEquals(0, sso.requestCount)
    }

    /** A Happy Cloud server's token, as the account gives it ([ServerSignInFlow.startWith]), refreshed at this mock. */
    private fun cloudToken(server: String, tag: String) = OAuthGrant(AccessToken(jwt(server, tag = tag).also { daemon.valid += it }, now + 600_000), "cloud-refresh") to
        OAuthCredential("happy-accounts", "happy", refreshUrl, "cloud-refresh", "$server/")

    private fun requests() = (0 until sso.requestCount).map { sso.takeRequest().let { r -> "${r.method} ${r.target}" } }

    @Test
    fun aWaitlistedCloudServerIsAskedAgainAndEnteredOnceItLetsTheMemberIn() = runBlocking {
        val connections = connections()
        val server = "https://localhost:${sso.port}"
        val flow = ServerSignInFlow(scope, connections, auth)
        sso.enqueue(json("""{"access":"waitlisted"}"""))
        flow.startWith(server) { cloudToken(server, "cloud-1") }
        val waiting = withTimeout(5_000) { flow.state.first { it is ServerSignInState.Restricted || it is ServerSignInState.Failed } }
        assertEquals(ServerSignInState.Restricted(server, ServerAccess.Waitlisted), waiting)
        assertEquals(server, waiting.server)
        // Nothing kept, and nothing else asked, while it waits.
        assertEquals(emptyList<AgentConnection>(), connections.accounts.value)
        // Still waiting: as it was.
        sso.enqueue(json("""{"access":"waitlisted"}"""))
        flow.recheck()
        withTimeout(5_000) { while (sso.requestCount < 2) delay(10) }
        delay(100)
        assertEquals(waiting, flow.state.value)
        // Not reached: still waiting, not failed.
        sso.enqueue(json("""{"error":"x","code":"x"}""", code = 500))
        flow.recheck()
        withTimeout(5_000) { while (sso.requestCount < 3) delay(10) }
        delay(100)
        assertEquals(waiting, flow.state.value)
        // Let in: on, as a sign-in that was let in at once.
        sso.enqueue(json("""{"access":"active"}"""))
        sso.enqueue(json("""{"authenticated":true,"userId":"u-cloud","methods":[]}"""))
        flow.recheck()
        val done = withTimeout(5_000) { flow.state.first { it is ServerSignInState.Done || it is ServerSignInState.Failed } }
        assertTrue(done.toString(), done is ServerSignInState.Done)
        assertEquals(ServerAccess.Active, (done as ServerSignInState.Done).account.access)
        assertEquals(List(4) { "GET /v0/server/access" } + "GET /v0/authentication", requests())
    }

    @Test
    fun aCloudServersAccessDecidesTheSignIn() = runBlocking {
        val server = "https://localhost:${sso.port}"
        suspend fun signIn(vararg answers: mockwebserver3.MockResponse): ServerSignInState {
            val flow = ServerSignInFlow(scope, connections(), auth)
            answers.forEach(sso::enqueue)
            flow.startWith(server) { cloudToken(server, "cloud-${sso.requestCount}") }
            return withTimeout(5_000) { flow.state.first { it is ServerSignInState.Restricted || it is ServerSignInState.Failed || it is ServerSignInState.Done } }
        }
        val member = json("""{"authenticated":true,"userId":"u-cloud","methods":[]}""")
        assertEquals(ServerSignInState.Restricted(server, ServerAccess.Banned), signIn(json("""{"access":"banned"}""")))
        // A state this app doesn't know waits, as a waitlist does.
        assertEquals(ServerSignInState.Restricted(server, ServerAccess.Waitlisted), signIn(json("""{"access":"paused"}""")))
        // A server from before the route lets everyone in.
        assertTrue(signIn(json("""{"error":"not_found","code":"not_found"}""", code = 404), member) is ServerSignInState.Done)
        // Not a member: refused.
        assertEquals(ServerSignInState.Failed(server, ServerAuthException.Reason.Denied), signIn(json("""{"error":"forbidden","code":"forbidden"}""", code = 403)))
        // An expired token: refreshed once, and asked again with the new one.
        val access2 = jwt(server, tag = "cloud-2").also { daemon.valid += it }
        val renewed = signIn(
            json("""{"error":"unauthorized","code":"unauthorized"}""", code = 401),
            json("""{"access_token":"$access2","token_type":"Bearer","expires_in":600,"refresh_token":"cloud-refresh-2"}"""),
            json("""{"access":"active"}"""),
            member,
        )
        assertTrue(renewed.toString(), renewed is ServerSignInState.Done)
        val asked = (0 until sso.requestCount).map { sso.takeRequest() }.takeLast(4)
        assertEquals(listOf("/v0/server/access", "/oauth/token", "/v0/server/access", "/v0/authentication"), asked.map { it.target })
        assertEquals("Bearer $access2", asked[2].headers["Authorization"])
    }

    @Test
    fun aServersWaitlistOrBanRefusalIsShownAndNeverSignsOut() = runBlocking {
        val connections = connections()
        val account = signedIn(connections)
        val client = AgentClient.lazy {
            val credentials = connections.credentials(account.id)!!
            AgentClient.Link(
                daemon,
                connections.bearer(account.id, credentials),
                renew = { stale -> connections.renew(account.id, stale) },
                signedOut = { profile -> connections.signedOut(account.id, profile) },
                accessRefused = { access -> connections.update(account.id) { it.copy(access = access) } },
            )
        }
        for ((code, access, reason) in listOf(
            Triple("server_waitlisted", ServerAccess.Waitlisted, AgentConnectionException.Reason.ServerWaitlisted),
            Triple("server_banned", ServerAccess.Banned, AgentConnectionException.Reason.ServerBanned),
        )) {
            daemon.edge = daemon.happy(403, code)
            try { client.send("GET", "/v0/projects"); fail() } catch (e: AgentConnectionException) { assertEquals(reason, e.reason) }
            try { AgentIdentity.refresh(client.requester, "x", oauth = true); fail() } catch (e: AgentConnectionException) { assertEquals(reason, e.reason) }
            val refused = connections.accounts.value.single()
            assertEquals(access, refused.access)
            // Still signed in, its credentials kept, nothing refreshed.
            assertFalse(refused.signInRequired)
            assertTrue(connections.credentials(account.id) != null)
            assertEquals(0, sso.requestCount)
        }
        // Any other 403 of the daemon's stays an ordinary refusal.
        daemon.edge = null
        try { client.send("GET", "/v0/forbidden"); fail() } catch (e: AgentApiException) { assertEquals("forbidden", e.code) }
    }

    @Test
    fun aRefusedConnectionAsksAgainAndIsLetBackIn() = runBlocking {
        val server = "https://localhost:${sso.port}"
        val connections = connections()
        val access1 = jwt(server, tag = "access-1").also { daemon.valid += it }
        val account = connections.addServer(AgentOrigin.parse(server), OAuthCredential("happy-accounts", "happy", refreshUrl, "refresh-1", "$server/", userId = "u1"), AccessToken(access1, now + 600_000), fallbackName = "acme")
        connections.update(account.id) { it.copy(access = ServerAccess.Waitlisted) }
        sso.enqueue(json("""{"access":"waitlisted"}"""))
        assertEquals(ServerAccess.Waitlisted, connections.recheckAccess(account.id))
        // Not reached: nothing changes.
        sso.enqueue(json("""{"error":"x","code":"x"}""", code = 502))
        assertEquals(null, connections.recheckAccess(account.id))
        assertEquals(ServerAccess.Waitlisted, connections.accounts.value.single().access)
        sso.enqueue(json("""{"access":"active"}"""))
        assertEquals(ServerAccess.Active, connections.recheckAccess(account.id))
        assertEquals(ServerAccess.Active, connections.accounts.value.single().access)
        val asked = (0 until sso.requestCount).map { sso.takeRequest() }
        assertTrue(asked.all { it.target == "/v0/server/access" && it.headers["Authorization"] == "Bearer $access1" })
    }

    @Test
    fun startupChecksKeptWaitlistedServersAndDoesNotReplayDismissedAdmission() = runBlocking {
        val base = checkNotNull(HappyCloud.base)
        val server = "https://acme.$base"
        var admission = "waitlisted"
        val access = jwt(server, "https://offline.$base", tag = "after-restart")
        val calls = java.util.Collections.synchronizedList(mutableListOf<Pair<String, String>>())
        val fake = OkHttpClient.Builder().addInterceptor { chain ->
            val request = chain.request()
            calls += request.url.host to request.url.encodedPath
            val (code, body) = when (request.url.encodedPath) {
                "/token" -> 200 to """{"access_token":"$access","token_type":"Bearer","expires_in":600,"refresh_token":"rotated"}"""
                "/v0/server/access" -> if (request.url.host == "offline.$base") 503 to "{}"
                    else 200 to """{"access":"$admission"}"""
                "/v0/authentication" -> 200 to """{"authenticated":true,"userId":null,"methods":[]}"""
                "/v0/profile" -> 200 to """{"profile":{"name":"Alex","email":"alex@example.com"}}"""
                else -> error("Unexpected request: ${request.url.encodedPath}")
            }
            Response.Builder().request(request).protocol(Protocol.HTTP_1_1).code(code).message("fake")
                .header("Content-Type", "application/json").body(body.toResponseBody("application/json".toMediaType())).build()
        }.build()
        val cloudAuth = ServerAuthClient(fake, now = { now })
        fun registry() = AgentConnections(
            ExpoSecureStore(secretPrefs, keys, keychainService = AgentConnections.KEYCHAIN_SERVICE), registryPrefs,
            makeTransport = { daemon }, now = { now }, serverAuth = cloudAuth,
        )
        val before = registry()
        suspend fun keep(at: String, state: ServerAccess) = before.keepServer(
            AgentOrigin.parse(at), OAuthCredential("happy-accounts", "happy", "$server/token", "saved", "$at/"),
            AccessToken("old", now + 600_000), "Acme", admission = state,
        ).account
        val kept = keep(server, ServerAccess.Waitlisted)
        val offline = keep("https://offline.$base", ServerAccess.Waitlisted)
        keep("https://already.$base", ServerAccess.Active)

        // The fake operator lets Acme in while the app isn't running. A fresh registry
        // has the same waitlist entries but no access token, just the saved refresh token.
        admission = "active"
        val restarted = registry()
        assertTrue(restarted.accounts.value.first { it.id == kept.id }.waitlisted)
        assertTrue(calls.isEmpty())
        restarted.recheckWaitlisted()
        assertTrue(calls.contains("acme.$base" to "/v0/server/access"))
        assertTrue(calls.contains("offline.$base" to "/v0/server/access"))
        assertTrue(calls.none { it.first == "already.$base" })
        val admitted = registry().accounts.value.first { it.id == kept.id }
        assertEquals(ServerAccess.Active, admitted.access)
        assertTrue(admitted.waitlistNotice)
        assertTrue(restarted.accounts.value.first { it.id == offline.id }.waitlisted)
        assertEquals("rotated", restarted.credentials(kept.id)?.oauth?.refreshToken)

        val flow = ServerSignInFlow(scope, restarted, cloudAuth, replacing = kept.id)
        flow.resumeKept(server, kept.id)
        val next = withTimeout(5_000) { flow.state.first { it is ServerSignInState.NeedsName || it is ServerSignInState.Failed } }
        assertEquals(ServerSignInState.NeedsName(server, suggested = "Alex"), next)

        restarted.dismissWaitlistNotice(kept.id)
        val reopened = registry()
        reopened.recheckWaitlisted()
        assertFalse(reopened.accounts.value.first { it.id == kept.id }.waitlistNotice)
    }

    private fun discovery(server: String) =
        json("""{"authenticated":false,"userId":null,"methods":[{"type":"oauth","id":"jwt","name":"Acme SSO","authorizationUrl":"$server/authorize","tokenUrl":"$server/token","refreshUrl":"$server/token","clientId":"happy","resource":"https://happy.acme.example"}]}""")

    private fun health(instanceId: String?) =
        json("""{"healthy":true,"ready":true,"version":{"protocol":33,"daemon":"1"}${instanceId?.let { ",\"instanceId\":\"$it\"" }.orEmpty()}}""")

    /** A sign-in to this mock for [INSTANCE], through discovery and the browser, the code exchanged and checked as [userId]'s. */
    private suspend fun throughBrowser(flow: ServerSignInFlow, userId: String?, vararg then: MockResponse) {
        val server = "https://localhost:${sso.port}"
        sso.enqueue(discovery(server))
        flow.start(server)
        withTimeout(5_000) { flow.state.first { it is ServerSignInState.Ready } }
        val state = flow.browserUrl()!!.toHttpUrl().queryParameter("state")!!
        val access1 = jwt(server, tag = "access-1")
        sso.enqueue(json("""{"access_token":"$access1","token_type":"Bearer","expires_in":600,"refresh_token":"refresh-1"}"""))
        sso.enqueue(json("""{"authenticated":true,"userId":${userId?.let { "\"$it\"" } ?: "null"},"methods":[]}"""))
        then.forEach(sso::enqueue)
        daemon.valid += access1
        flow.callback("happy://oauth/callback?code=c1&state=$state")
    }

    @Test
    fun anotherInstallationAtTheCodesAddressIsNotKept() = runBlocking {
        val connections = connections()
        val flow = ServerSignInFlow(scope, connections, auth, expectedInstance = INSTANCE)
        throughBrowser(flow, "u1", health("z9y8x7w6v5u4t3s2r1q0p9o8"))
        val failed = withTimeout(5_000) { flow.state.first { it is ServerSignInState.Failed } } as ServerSignInState.Failed
        assertEquals(ServerAuthException.Reason.WrongServer, failed.reason)
        assertEquals(emptyList<AgentConnection>(), connections.accounts.value)
    }

    @Test
    fun aHealthWithoutAnInstanceCantBeVerified() = runBlocking {
        val connections = connections()
        val flow = ServerSignInFlow(scope, connections, auth, expectedInstance = INSTANCE)
        throughBrowser(flow, "u1", health(null))
        val failed = withTimeout(5_000) { flow.state.first { it is ServerSignInState.Failed } } as ServerSignInState.Failed
        assertEquals(ServerAuthException.Reason.WrongServer, failed.reason)
        assertEquals(emptyList<AgentConnection>(), connections.accounts.value)
    }

    @Test
    fun aMembersServerIsKeptWhenItIsTheCodesInstallation() = runBlocking {
        val connections = connections()
        val flow = ServerSignInFlow(scope, connections, auth, expectedInstance = INSTANCE)
        throughBrowser(flow, "u1", health(INSTANCE))
        val done = withTimeout(5_000) { flow.state.first { it is ServerSignInState.Done } } as ServerSignInState.Done
        assertEquals("https://localhost:${sso.port}", done.account.server)
    }

    @Test
    fun closingASignInRecordsHowItEndedOnce() = runBlocking {
        val recorded = mutableListOf<AnalyticsEvent>()
        val done = ServerSignInFlow(scope, connections(), auth, expectedInstance = INSTANCE, record = { event, _ -> recorded += event })
        throughBrowser(done, "u1", health(INSTANCE))
        withTimeout(5_000) { done.state.first { it is ServerSignInState.Done } }
        done.close()
        done.close()
        val wrong = ServerSignInFlow(scope, connections(), auth, expectedInstance = INSTANCE, record = { event, _ -> recorded += event })
        throughBrowser(wrong, "u1", health("z9y8x7w6v5u4t3s2r1q0p9o8"))
        withTimeout(5_000) { wrong.state.first { it is ServerSignInState.Failed } }
        wrong.close()
        val left = ServerSignInFlow(scope, connections(), auth, record = { event, _ -> recorded += event })
        left.close()
        assertEquals(
            listOf(
                AnalyticsEvent.SignInCompleted(com.slopus.happy.analytics.SignedInWith.TeamServer, isNewAccount = false, com.slopus.happy.analytics.OnboardingSurface.AddAccount),
                // Kept for one release beside it.
                AnalyticsEvent.TeamServerSignedIn,
                AnalyticsEvent.SignInFailed(SignInMethod.TeamServer, SignInError.WrongServer),
                // Left: nothing.
            ),
            recorded,
        )
    }

    @Test
    fun aNewMembersHealthBehindTheProfileGateIsCheckedAfterTheName() = runBlocking {
        val connections = connections()
        val flow = ServerSignInFlow(scope, connections, auth, expectedInstance = INSTANCE)
        throughBrowser(flow, null, json("""{"error":"Unauthorized","code":"unauthorized"}""", 401), json("""{"profile":{}}"""))
        withTimeout(5_000) { flow.state.first { it is ServerSignInState.NeedsName } }
        sso.enqueue(json("""{"profile":{}}"""))
        sso.enqueue(health("z9y8x7w6v5u4t3s2r1q0p9o8"))
        flow.submitName("Steve")
        val failed = withTimeout(5_000) { flow.state.first { it is ServerSignInState.Failed } } as ServerSignInState.Failed
        assertEquals(ServerAuthException.Reason.WrongServer, failed.reason)
        assertEquals(emptyList<AgentConnection>(), connections.accounts.value)
    }

    @Test
    fun aNewMembersPhotoGoesUpAfterTheirNameRefreshedOnce() = runBlocking {
        val connections = connections()
        val server = "https://localhost:${sso.port}"
        val flow = ServerSignInFlow(scope, connections, auth)
        // No name to suggest: the field starts empty, and no email is sent.
        throughBrowser(flow, null, json("""{"profile":{"userId":null,"name":null,"email":null}}"""))
        val asking = withTimeout(5_000) { flow.state.first { it is ServerSignInState.NeedsName } } as ServerSignInState.NeedsName
        assertEquals(null, asking.suggested)
        val jpeg = byteArrayOf(-1, -40, -1, 1, 2, 3)
        flow.choosePhoto(jpeg)
        assertTrue((flow.state.value as ServerSignInState.NeedsName).photo.contentEquals(jpeg))
        val access2 = jwt(server, tag = "access-2")
        sso.enqueue(json("""{"profile":{}}"""))
        // The photo's token expired: refreshed once, and the photo sent again with the new one.
        sso.enqueue(json("""{"error":"Unauthorized","code":"unauthorized"}""", 401))
        sso.enqueue(json("""{"access_token":"$access2","token_type":"Bearer","expires_in":600,"refresh_token":"refresh-2"}"""))
        sso.enqueue(json("""{"profile":{"photo":{"thumbhash":"abc"}}}"""))
        sso.enqueue(json("""{"authenticated":true,"userId":"u1","methods":[]}"""))
        daemon.valid += access2
        flow.submitName("  Ada  ")
        assertTrue((flow.state.value as ServerSignInState.NeedsName).saving)
        val done = withTimeout(5_000) { flow.state.first { it is ServerSignInState.Done || it is ServerSignInState.Failed } }
        assertTrue(done.toString(), done is ServerSignInState.Done && !done.photoFailed)
        val requests = (0 until sso.requestCount).map { sso.takeRequest() }
        val profile = requests.filter { it.target.startsWith("/v0/profile") && it.method != "GET" }
        assertEquals(listOf("PATCH /v0/profile", "PUT /v0/profile/photo", "PUT /v0/profile/photo"), profile.map { "${it.method} ${it.target}" })
        assertEquals("""{"name":"Ada"}""", profile[0].body?.utf8())
        assertEquals("image/jpeg", profile[1].headers["Content-Type"])
        assertTrue(profile[2].body?.toByteArray()?.contentEquals(jpeg) == true)
        assertEquals("Bearer $access2", profile[2].headers["Authorization"])
    }

    @Test
    fun aPhotoThatWontGoUpStillLands() = runBlocking {
        val connections = connections()
        val flow = ServerSignInFlow(scope, connections, auth)
        throughBrowser(flow, null, json("""{"profile":{"name":"Ada"}}"""))
        withTimeout(5_000) { flow.state.first { it is ServerSignInState.NeedsName } }
        flow.choosePhoto(byteArrayOf(1, 2, 3))
        sso.enqueue(json("""{"profile":{}}"""))
        sso.enqueue(json("""{"error":"Too large","code":"payload_too_large"}""", 413))
        sso.enqueue(json("""{"authenticated":true,"userId":"u1","methods":[]}"""))
        flow.submitName("Ada")
        val done = withTimeout(5_000) { flow.state.first { it is ServerSignInState.Done || it is ServerSignInState.Failed } }
        assertTrue(done.toString(), done is ServerSignInState.Done && done.photoFailed)
        assertEquals(1, connections.accounts.value.size)
    }

    @Test
    fun aNameThatWontSaveKeepsThePhotoAndSendsNoPhoto() = runBlocking {
        val connections = connections()
        val flow = ServerSignInFlow(scope, connections, auth)
        throughBrowser(flow, null, json("""{"profile":{"name":"Ada"}}"""))
        withTimeout(5_000) { flow.state.first { it is ServerSignInState.NeedsName } }
        val jpeg = byteArrayOf(1, 2, 3)
        flow.choosePhoto(jpeg)
        sso.enqueue(json("""{"error":"Bad","code":"invalid_request"}""", 400))
        flow.submitName("Ada")
        val failed = withTimeout(5_000) { flow.state.first { it is ServerSignInState.NeedsName && it.failed } } as ServerSignInState.NeedsName
        assertTrue(failed.photo.contentEquals(jpeg))
        assertEquals("Ada", failed.suggested)
        assertFalse(failed.saving)
        val requests = (0 until sso.requestCount).map { sso.takeRequest() }
        assertEquals(0, requests.count { it.target == "/v0/profile/photo" })
        assertEquals(emptyList<AgentConnection>(), connections.accounts.value)
    }

    @Test
    fun aMethodWhoseTokenEndpointIsElsewhereIsRefusedBeforeTheBrowser(): Unit = runBlocking {
        val server = "https://localhost:${sso.port}"
        val flow = ServerSignInFlow(scope, connections(), auth, expectedInstance = INSTANCE)
        sso.enqueue(json("""{"authenticated":false,"userId":null,"methods":[{"type":"oauth","id":"jwt","name":"Acme SSO","authorizationUrl":"https://sso.acme.example/authorize","tokenUrl":"$server/token","clientId":"happy"}]}"""))
        flow.start(server)
        val failed = withTimeout(5_000) { flow.state.first { it is ServerSignInState.Failed } } as ServerSignInState.Failed
        assertEquals(ServerAuthException.Reason.CrossOrigin, failed.reason)
        assertEquals(null, flow.browserUrl())
    }

    @Test
    fun aTokenForAnotherServerIsNeitherKeptNorSent(): Unit = runBlocking {
        val connections = connections()
        val server = "https://localhost:${sso.port}"
        val flow = ServerSignInFlow(scope, connections, auth, expectedInstance = INSTANCE)
        sso.enqueue(discovery(server))
        flow.start(server)
        withTimeout(5_000) { flow.state.first { it is ServerSignInState.Ready } }
        val state = flow.browserUrl()!!.toHttpUrl().queryParameter("state")!!
        sso.enqueue(json("""{"access_token":"${jwt("https://happy.other.example/", tag = "stolen")}","token_type":"Bearer","expires_in":600,"refresh_token":"refresh-1"}"""))
        flow.callback("happy://oauth/callback?code=c1&state=$state")
        val failed = withTimeout(5_000) { flow.state.first { it is ServerSignInState.Failed } } as ServerSignInState.Failed
        assertEquals(ServerAuthException.Reason.WrongAudience, failed.reason)
        assertEquals(emptyList<AgentConnection>(), connections.accounts.value)
        // Only discovery and the exchange: the token went nowhere.
        assertEquals(2, sso.requestCount)
    }

    @Test
    fun aRefreshedTokenForAnotherServerSignsOut(): Unit = runBlocking {
        val connections = connections()
        val account = signedIn(connections, expiresIn = 30_000)
        sso.enqueue(json("""{"access_token":"${jwt("https://happy.acme.example/other/", tag = "x")}","token_type":"Bearer","expires_in":600}"""))
        try { connections.bearer(account.id, connections.credentials(account.id)!!); fail() } catch (e: AgentConnectionException) { assertEquals(AgentConnectionException.Reason.SignInRequired, e.reason) }
        assertTrue(connections.accounts.value.single().signInRequired)
    }

    private companion object {
        const val INSTANCE = "k3x9q2m7p0a4b8c1d5e6f7g2"
    }

    /**
     * The registry as the phone has it, but for what [commit] makes of each
     * commit: given the real one, it answers false for a write that didn't
     * go to disk, or holds the thread still where a process would end.
     */
    private class Registry(private val inner: android.content.SharedPreferences) : android.content.SharedPreferences by inner {
        @Volatile var commit: (() -> Boolean) -> Boolean = { it() }

        override fun edit(): android.content.SharedPreferences.Editor = Edit(inner.edit())

        private inner class Edit(private val edit: android.content.SharedPreferences.Editor) : android.content.SharedPreferences.Editor by edit {
            override fun putString(key: String?, value: String?) = apply { edit.putString(key, value) }

            override fun remove(key: String?) = apply { edit.remove(key) }

            override fun commit(): Boolean = commit { edit.commit() }
        }
    }

    private fun connections(registry: android.content.SharedPreferences) = AgentConnections(
        secrets = ExpoSecureStore(secretPrefs, keys, keychainService = AgentConnections.KEYCHAIN_SERVICE),
        registry = registry,
        makeTransport = { daemon },
        now = { now },
        serverAuth = auth,
    )

    /** Every credential item in the secure store, by name. */
    private fun items() = secretPrefs.all.keys.filter { it.startsWith("${AgentConnections.KEYCHAIN_SERVICE}-") }.toSet()

    /**
     * Review round 2, finding 4: the same member signed in again on their
     * connection, and the registry's commit fails after the new credential
     * was written. The flow says it failed and keeps the old entry: so the
     * old entry must still work with the old credential, now and after a
     * restart, and no request goes out with the new grant.
     */
    @Test
    fun aRegistryWriteThatFailsLeavesTheOldEntryWithItsOldCredential(): Unit = runBlocking {
        val registry = Registry(registryPrefs)
        val connections = connections(registry)
        daemon.valid += setOf("access-a", "access-a2")
        val a = connections.addServer(origin, member("u-a", "refresh-a"), AccessToken("access-a", now + 300_000), fallbackName = "happy.acme.example")
        val before = items()
        registry.commit = { false }
        try {
            connections.addServer(origin, member("u-a", "refresh-a2"), AccessToken("access-a2", now + 300_000), fallbackName = "happy.acme.example", replacing = a.id)
            fail()
        } catch (_: java.io.IOException) {
        }
        registry.commit = { it() }
        assertEquals(listOf(a.id), connections.accounts.value.map { it.id })
        assertEquals("refresh-a", connections.credentials(a.id)?.oauth?.refreshToken)
        assertEquals("access-a", connections.bearer(a.id, connections.credentials(a.id)!!))
        // Nothing of the new sign-in left behind.
        assertEquals(before, items())
        val restarted = connections()
        assertEquals(a, restarted.accounts.value.single())
        assertEquals("refresh-a", restarted.credentials(a.id)?.oauth?.refreshToken)
    }

    /**
     * Finding 4: the process ending between the two writes, either side of
     * the registry's commit. A restart finds one entry and its own
     * credential: the old ones before the commit, the new ones after it,
     * and nothing of the other left over.
     */
    @Test
    fun aProcessEndingBetweenTheWritesLeavesOneWholeConnection(): Unit = runBlocking {
        daemon.valid += setOf("access-a", "access-a2", "access-a3")
        val registry = Registry(registryPrefs)
        val connections = connections(registry)
        val a = connections.addServer(origin, member("u-a", "refresh-a"), AccessToken("access-a", now + 300_000), fallbackName = "happy.acme.example")

        // Ends after the new credential is written, before the entry is committed: the commit never happens.
        val ending = java.util.concurrent.CountDownLatch(1)
        val never = java.util.concurrent.CountDownLatch(1)
        registry.commit = { ending.countDown(); never.await(); false }
        val first = scope.async { connections.addServer(origin, member("u-a", "refresh-a2"), AccessToken("access-a2", now + 300_000), fallbackName = "happy.acme.example", replacing = a.id) }
        kotlinx.coroutines.withContext(Dispatchers.IO) { assertTrue(ending.await(10, java.util.concurrent.TimeUnit.SECONDS)) }
        connections(registryPrefs).let { restarted ->
            assertEquals(listOf(a.id), restarted.accounts.value.map { it.id })
            assertEquals("refresh-a", restarted.credentials(a.id)?.oauth?.refreshToken)
            // The new sign-in's item, staged for an entry never committed, is gone at the start.
            assertEquals(1, items().size)
        }
        first.cancel()
        never.countDown()

        // Ends right after the entry is committed, before the old credential is let go.
        val committed = java.util.concurrent.CountDownLatch(1)
        val hold = java.util.concurrent.CountDownLatch(1)
        registry.commit = { write -> write().also { committed.countDown(); hold.await() } }
        val second = connections(registry)
        val again = scope.async { second.addServer(origin, member("u-a", "refresh-a3"), AccessToken("access-a3", now + 300_000), fallbackName = "happy.acme.example", replacing = a.id) }
        kotlinx.coroutines.withContext(Dispatchers.IO) { assertTrue(committed.await(10, java.util.concurrent.TimeUnit.SECONDS)) }
        connections(registryPrefs).let { restarted ->
            assertEquals(listOf(a.id), restarted.accounts.value.map { it.id })
            assertEquals("u-a", restarted.accounts.value.single().userId)
            assertEquals("refresh-a3", restarted.credentials(a.id)?.oauth?.refreshToken)
            assertEquals(1, items().size)
        }
        hold.countDown()
        withTimeout(5_000) { again.await() }
    }

    /** Finding 4: a connection an earlier version wrote (its credential under its id, no item named) still reads, and moves to an item of its own when signed in again. */
    @Test
    fun aConnectionWrittenByAnEarlierVersionStillReads(): Unit = runBlocking {
        daemon.valid += setOf("access-a", "access-a2")
        val id = "agent-connection-old"
        val store = ExpoSecureStore(secretPrefs, keys, keychainService = AgentConnections.KEYCHAIN_SERVICE)
        val credentials = AgentConnectionCredentials(address = origin.host, port = origin.port, deviceId = "", deviceToken = "", publicUrl = origin.value, tailcatAvailable = false, oauth = member("u-a", "refresh-old"))
        store.setItem(id, kotlinx.serialization.json.Json.encodeToString(AgentConnectionCredentials.serializer(), credentials))
        registryPrefs.edit().putString("accounts", """[{"id":"$id","name":"Acme","addedAt":1,"server":"${origin.value}","userId":"u-a"}]""").commit()
        val connections = connections()
        assertEquals("refresh-old", connections.credentials(id)?.oauth?.refreshToken)
        assertEquals("refresh-old", AgentConnections.read(store, connections.accounts.value.single())?.oauth?.refreshToken)
        connections.addServer(origin, member("u-a", "refresh-a2"), AccessToken("access-a2", now + 300_000), fallbackName = "happy.acme.example", replacing = id)
        assertEquals(id, connections.accounts.value.single().id)
        assertEquals("refresh-a2", connections().credentials(id)?.oauth?.refreshToken)
        // The old item, which nothing points at now, is gone.
        assertEquals(1, items().size)
        assertNull(store.getItem(id))
    }
}
