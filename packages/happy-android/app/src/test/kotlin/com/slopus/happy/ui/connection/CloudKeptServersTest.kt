package com.slopus.happy.ui.connection

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.auth.ExpoSecureStore
import com.slopus.happy.auth.SecureStoreKeys
import com.slopus.happy.cloudflow.Access
import com.slopus.happy.cloudflow.Result
import com.slopus.happy.cloudflow.Screen
import com.slopus.happy.connection.AccessToken
import com.slopus.happy.connection.AgentConnection
import com.slopus.happy.connection.AgentConnections
import com.slopus.happy.connection.AgentOrigin
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.OAuthCredential
import com.slopus.happy.connection.OAuthGrant
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.ServerAccess
import com.slopus.happy.connection.ServerAuthClient
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.testing.SoftwareKeys
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.security.PrivateKey
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import javax.crypto.SecretKey

/** A well-formed instance id: the identity read keeps only those. */
private const val INSTANCE = "acmeinstance000000000000"

/**
 * A waitlisted server kept on the phone, through the real
 * [AgentConnections] and the flow's driver: asked by its connection's id
 * whatever was recorded of it meanwhile (the review's first finding), and
 * kept, stored where a restart finds it, before the flow says "You're on
 * the waitlist" (its second). The server's `GET /v0/server/access` and
 * the identity reads are faked; everything on the phone is real.
 */
@RunWith(AndroidJUnit4::class)
class CloudKeptServersTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val secretPrefs get() = context.getSharedPreferences(AgentConnections.SECRETS_PREFS, Context.MODE_PRIVATE)
    private val registryPrefs get() = context.getSharedPreferences(AgentConnections.REGISTRY_PREFS, Context.MODE_PRIVATE)
    private val base = checkNotNull(HappyCloud.base)
    private val address = "https://acme.$base"
    private val origin = AgentOrigin.parse(address)
    private val acme = CloudServer(id = "s1", name = "acme", url = address, role = "owner")
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private var now = 1_000_000L

    /** What the server says of the member: `GET /v0/server/access`. */
    @Volatile private var admission = "waitlisted"
    @Volatile private var accessAsked = 0
    private val http = OkHttpClient.Builder().addInterceptor { chain ->
        val request = chain.request()
        val (code, body) = when (request.url.encodedPath) {
            "/v0/server/access" -> {
                accessAsked++
                200 to """{"access":"$admission"}"""
            }
            else -> 404 to """{"error":"not_found","code":"not_found"}"""
        }
        Response.Builder().request(request).protocol(Protocol.HTTP_1_1).code(code).message("fake")
            .header("Content-Type", "application/json").body(body.toResponseBody("application/json".toMediaType())).build()
    }.build()
    private val auth = ServerAuthClient(http, now = { now })

    /** The server's identity reads ([AgentConnections.identify]); with [hold], they never answer. */
    private val daemon = object : Transport {
        @Volatile var hold = false
        val asked = CompletableDeferred<Unit>()

        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
            asked.complete(Unit)
            if (hold) awaitCancellation()
            return when (path) {
                "/v0/health" -> TransportResponse(200, mapOf("content-type" to "application/json"), """{"healthy":true,"ready":true,"version":{"protocol":33,"daemon":"1"},"capabilities":{},"instanceId":"$INSTANCE"}""".toByteArray())
                // A member may not read the node's configuration.
                "/v0/config" -> TransportResponse(403, mapOf("content-type" to "application/json"), """{"error":"forbidden","code":"forbidden"}""".toByteArray())
                else -> TransportResponse(200, mapOf("content-type" to "application/json"), "{}".toByteArray())
            }
        }

        override suspend fun close() {}
    }

    private fun connections(keys: SecureStoreKeys = SoftwareKeys()) = AgentConnections(
        ExpoSecureStore(secretPrefs, keys, keychainService = AgentConnections.KEYCHAIN_SERVICE),
        registryPrefs,
        makeTransport = { daemon },
        now = { now },
        serverAuth = auth,
    )

    private fun pass(token: String = "waitlisted-token") = CloudPass(
        OAuthGrant(AccessToken(token, now + 600_000), "refresh"),
        OAuthCredential("happy-accounts", "happy", "$address/token", "refresh", "$address/"),
    )

    /** The flow's network: the fake's, but for asking and keeping a kept server, which are the app's own ([CloudKeptServers]). */
    private class KeptNetwork(val fake: FakeCloudNetwork, val kept: CloudKeptServers, val origin: AgentOrigin) : CloudFlowNetwork by fake {
        override suspend fun ask(server: CloudServer): CloudAnswer = server.connection?.let { kept.ask(it) } ?: fake.ask(server)

        override suspend fun keep(server: CloudServer, pass: CloudPass, email: String?): CloudAnswer {
            fake.kept += server to pass
            kept.keep(origin, pass, email, replacing = null)
            return CloudAnswer(Result.Ready)
        }
    }

    @Before
    fun setUp() {
        secretPrefs.edit().clear().commit()
        registryPrefs.edit().clear().commit()
    }

    @After
    fun tearDown() {
        scope.cancel()
        secretPrefs.edit().clear().commit()
        registryPrefs.edit().clear().commit()
    }

    /** A driver on this thread's loop, apart from runBlocking's own job, so it can end without ending the test. */
    private fun CoroutineScope.driver(network: CloudFlowNetwork) =
        CloudFlowDriver(network, scope = CoroutineScope(coroutineContext + SupervisorJob()))

    private suspend fun CloudFlowDriver.until(what: String, test: (CloudFlowScreen) -> Boolean): CloudFlowScreen =
        withTimeout(10_000) { flow.first { test(it.screen) } }.screen.also { assertTrue("$what: $it", test(it)) }

    /** Your servers listing acme, its row tapped, and the server answering that it keeps the account waiting. */
    private suspend fun listedAndAsked(driver: CloudFlowDriver, net: FakeCloudNetwork) {
        driver.open(account = true)
        net.answer("load", Result.Home(CloudFlowFixtures.home(acme)))
        driver.until("the list") { it is Screen.List }
        driver.tap("s1")
        net.answer("ask acme", Result.Admitted(Access.Waitlisted, pass()))
        driver.until("keeping") { it !is Screen.Connecting }
    }

    /** Kept on its waitlist, as the flow's keep keeps it. */
    private suspend fun kept(connections: AgentConnections): AgentConnection {
        CloudKeptServers(connections, scope).keep(origin, pass(), "alex@example.com", replacing = null)
        return connections.accounts.value.single()
    }

    /**
     * The reviewer's scenario: the switcher's waitlist page open, and the
     * app's own resume check (MainActivity's `recheckWaitlisted`) records
     * the let-in first. The page's ask finds the connection by its id and
     * goes in, never "failed" forever because it is no longer waitlisted.
     */
    @Test
    fun aLetInRecordedFirstByTheAppsOwnCheckOpensTheKeptPagesServer() = runBlocking {
        val connections = connections()
        val connection = kept(connections)
        assertTrue(connection.waitlisted)
        val server = checkNotNull(keptCloudServer(connection))
        assertEquals(connection.id, server.connection)

        admission = "active"
        // MainActivity's resume check, first.
        connections.recheckWaitlisted()
        assertEquals(ServerAccess.Active, connections.accounts.value.single().access)

        val net = FakeCloudNetwork()
        val driver = driver(KeptNetwork(net, CloudKeptServers(connections, scope), origin))
        driver.openKept(server)
        driver.until("let in") { it is Screen.Entering }
        val (entered, pass) = net.entered.single()
        assertEquals(server, entered)
        // The sign-in kept there, and that it kept its member waiting until now: their let-in is a join (finding 7).
        assertEquals(connection.id, pass.kept)
        assertTrue(pass.waited)
        assertTrue(keptWaiting(connections.accounts.value.single()))
        driver.onCleared()
    }

    /** The same race the other way round: the page's ask and the app's check at once, any order; then polls that find it let in. */
    @Test
    fun aCompetingCheckWhileThePageAsksNeverStrandsIt() = runBlocking {
        val connections = connections()
        val connection = kept(connections)
        val server = checkNotNull(keptCloudServer(connection))
        val net = FakeCloudNetwork()
        val driver = driver(KeptNetwork(net, CloudKeptServers(connections, scope), origin))
        driver.openKept(server)
        driver.until("still waiting") { it is Screen.Reserved && it.asking == null }

        // Let in while the page is up: the app's check and the page's tick race.
        admission = "active"
        val check = scope.launch { connections.recheckWaitlisted() }
        driver.send(com.slopus.happy.cloudflow.Event.Tick)
        check.join()
        driver.until("let in") { it is Screen.Entering }
        assertEquals(connection.id, net.entered.single().second.kept)
        driver.onCleared()
    }

    /** Banned in the background (a push, the app's check): the page's next ask says so, never the waitlist left up. */
    @Test
    fun aBanRecordedInTheBackgroundIsThePagesBan() = runBlocking {
        val connections = connections()
        val connection = kept(connections)
        val net = FakeCloudNetwork()
        val driver = driver(KeptNetwork(net, CloudKeptServers(connections, scope), origin))
        driver.openKept(checkNotNull(keptCloudServer(connection)))
        driver.until("waiting") { it is Screen.Reserved && it.asking == null }
        admission = "banned"
        connections.recheckWaitlisted()
        driver.send(com.slopus.happy.cloudflow.Event.Tick)
        driver.until("banned") { it is Screen.Banned }
        driver.onCleared()
    }

    /** A kept sign-in that ended answers expired, so the person is taken to the sign-in: never "failed" that Try again can't mend. */
    @Test
    fun anEndedKeptSignInIsExpired() = runBlocking {
        val connections = connections()
        val connection = kept(connections)
        connections.signedOut(connection.id)
        assertTrue(connections.accounts.value.single().sessionEnded)
        val answer = CloudKeptServers(connections, scope).ask(connection.id)
        assertEquals(Result.Expired, answer.result)

        val net = FakeCloudNetwork()
        val driver = driver(KeptNetwork(net, CloudKeptServers(connections, scope), origin))
        driver.openKept(checkNotNull(keptCloudServer(connection)))
        driver.until("the sign-in") { it == Screen.SignedOut }
        driver.onCleared()
    }

    /**
     * Finding 2: the keep is stored before the server is asked who it is,
     * so a server that never answers that (or a process that ends while it
     * is asked) loses nothing: a restart finds it, waitlisted, with the
     * account's email kept beside it.
     */
    @Test
    fun aKeepIsStoredBeforeTheServerIsAskedWhoItIs() = runBlocking {
        daemon.hold = true
        // One device: the restart reads with the keys the first process wrote with.
        val keys = SoftwareKeys()
        val connections = connections(keys)
        val net = FakeCloudNetwork()
        val driver = driver(KeptNetwork(net, CloudKeptServers(connections, scope), origin))
        listedAndAsked(driver, net)
        driver.until("on the waitlist") { it is Screen.Reserved }
        // The identity read is still out (it never answers): the sign-in was stored without it.
        withTimeout(5_000) { daemon.asked.await() }
        // The process ends now; the next one finds the server kept.
        driver.onCleared()
        val restarted = connections(keys).accounts.value.single()
        assertEquals(address, restarted.server)
        assertTrue(restarted.waitlisted)
        assertEquals("alex@example.com", restarted.cloudEmail)
        assertNotNull(connections(keys).credentials(restarted.id)?.oauth)
    }

    /** Who the server is, once it answers, is kept on the connection after the fact. */
    @Test
    fun whoTheServerIsFollowsTheKeep() = runBlocking {
        val connections = connections()
        val saved = CloudKeptServers(connections, this).keep(origin, pass(), null, replacing = null)
        withTimeout(5_000) { connections.accounts.first { it.single().instanceId == INSTANCE } }
        assertEquals(saved.account.id, connections.accounts.value.single().id)
    }

    /** Finding 2: a write that fails is Try again, never the waitlist, and nothing is kept. */
    @Test
    fun aKeepThatCannotBeWrittenIsTryAgain() = runBlocking {
        val broken = object : SecureStoreKeys by SoftwareKeys() {
            override fun secretKey(alias: String): SecretKey? = null
            override fun createSecretKey(alias: String): SecretKey = throw java.security.KeyStoreException("no keystore")
            override fun privateKey(alias: String): PrivateKey? = null
        }
        val connections = connections(broken)
        val net = FakeCloudNetwork()
        val driver = driver(KeptNetwork(net, CloudKeptServers(connections, scope), origin))
        listedAndAsked(driver, net)
        driver.until("try again") { it is Screen.Failed }
        assertTrue(connections.accounts.value.isEmpty())
        assertTrue(connections().accounts.value.isEmpty())
        driver.onCleared()
    }

    /**
     * Finding 2: the process ending while the sign-in is being written. The
     * flow is still Connecting then (never "You're on the waitlist" over a
     * sign-in that may not be there), and a restart finds nothing half-kept.
     */
    @Test
    fun theProcessEndingBeforeTheWriteNeverShowedTheWaitlist() = runBlocking {
        val writing = CountDownLatch(1)
        val release = CountDownLatch(1)
        val slow = object : SecureStoreKeys by SoftwareKeys() {
            private val keys = SoftwareKeys()
            override fun secretKey(alias: String): SecretKey? = keys.secretKey(alias)
            override fun createSecretKey(alias: String): SecretKey {
                writing.countDown()
                release.await(10, TimeUnit.SECONDS)
                return keys.createSecretKey(alias)
            }
            override fun privateKey(alias: String): PrivateKey? = null
        }
        val connections = connections(slow)
        val net = FakeCloudNetwork()
        val driver = driver(KeptNetwork(net, CloudKeptServers(connections, scope), origin))
        listedAndAsked(driver, net)
        kotlinx.coroutines.withContext(Dispatchers.IO) { assertTrue(writing.await(10, TimeUnit.SECONDS)) }
        // Mid-write: Connecting, the sign-in being saved.
        assertTrue(driver.flow.value.screen is Screen.Keeping)
        // The process ends here: the next one starts from what is on disk, which holds nothing of it.
        driver.onCleared()
        assertTrue(AgentConnections.read(registryPrefs).isEmpty())
        assertNull(secretPrefs.all.keys.firstOrNull { it.contains("agent-connection-") })
        // (This process goes on: the write it was in finishes, as it would have had it lived, before the next test.)
        release.countDown()
        kotlinx.coroutines.withTimeoutOrNull(5_000) { connections.accounts.first { it.isNotEmpty() } }
        Unit
    }

    /** The kept page's email is the one kept with its connection; a connection kept with none says none. */
    @Test
    fun aKeptConnectionKeepsTheEmailItWasKeptWith() = runBlocking {
        val connections = connections()
        kept(connections)
        assertEquals("alex@example.com", connections.accounts.value.single().cloudEmail)
        // Kept again (a let-in that needs saving again) with no email said: the one it had stays.
        CloudKeptServers(connections, scope).keep(origin, pass("again"), null, replacing = connections.accounts.value.single().id)
        assertEquals("alex@example.com", connections.accounts.value.single().cloudEmail)
        assertFalse(connections.accounts.value.single().cloudEmail == null)
    }
}
