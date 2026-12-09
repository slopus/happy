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
import com.slopus.happy.connection.CloudMe
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.KeepGate
import com.slopus.happy.connection.KeepWithdrawnException
import com.slopus.happy.connection.ServerSignInFlow
import com.slopus.happy.connection.ServerSignInState
import com.slopus.happy.connection.OAuthCredential
import com.slopus.happy.connection.OAuthGrant
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.ServerAccess
import com.slopus.happy.connection.ServerAuthClient
import com.slopus.happy.connection.ServerAuthException
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.testing.SoftwareKeys
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.yield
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
    @Volatile private var refusesRefresh = false
    private val http = OkHttpClient.Builder().addInterceptor { chain ->
        val request = chain.request()
        val (code, body) = when (request.url.encodedPath) {
            "/v0/authentication" -> 200 to """{"authenticated":true,"userId":"member-alex","methods":[]}"""
            "/token" -> if (refusesRefresh) 400 to """{"error":"invalid_grant"}""" else 200 to """{"access_token":"fresh","token_type":"Bearer","expires_in":3600}"""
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

        override suspend fun keep(server: CloudServer, pass: CloudPass, owner: CloudMe?, gate: KeepGate): CloudAnswer {
            fake.kept += server to pass
            kept.keep(origin, pass, owner, replacing = null, gate = gate)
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
        CloudKeptServers(connections, scope).keep(origin, pass(), CloudFlowFixtures.alex, replacing = null)
        return connections.accounts.value.single { it.cloudUser == CloudFlowFixtures.alex.id }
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

    /**
     * Found on iOS, checked here: the flow's ask of a kept waitlist row
     * finds it let in while something covers the page, and the flow is
     * closed before it is uncovered. That held, then dropped, answer
     * changes nothing kept: the row is still waitlisted, nothing opens.
     * The app's own check on resume still lets the person in, with
     * nothing for them to do; and an answer the flow takes keeps it.
     */
    @Test
    fun aKeptServersLetInHeldThenDroppedKeepsNothing() = runBlocking {
        val connections = connections()
        val connection = kept(connections)
        val server = checkNotNull(keptCloudServer(connection))
        val asked = Channel<Unit>(Channel.UNLIMITED)
        val net = FakeCloudNetwork()
        val network = object : CloudFlowNetwork by KeptNetwork(net, CloudKeptServers(connections, scope), origin) {
            override suspend fun ask(server: CloudServer): CloudAnswer =
                CloudKeptServers(connections, scope).ask(checkNotNull(server.connection)).also { asked.send(Unit) }
        }
        val driver = driver(network)
        admission = "active"
        // Asked, and an invite over the page before the server answers.
        driver.openKept(server)
        driver.cover(true)
        withTimeout(10_000) { asked.receive() }
        yield()
        assertTrue("held: nothing kept of it", connections.accounts.value.single().waitlisted)
        driver.send(com.slopus.happy.cloudflow.Event.Dismissed)
        driver.cover(false)
        yield()
        assertTrue("dropped: nothing kept of it", connections.accounts.value.single().waitlisted)
        assertTrue(net.entered.isEmpty())

        // Taken: kept as the flow goes on with it.
        driver.openKept(server)
        driver.until("let in") { it is Screen.Entering }
        withTimeout(10_000) { connections.accounts.first { it.single().access == ServerAccess.Active } }
        driver.onCleared()
    }

    /** The same dropped answer, and the app's own check on resume: the person is let in with nothing to do. */
    @Test
    fun aDroppedLetInStillLetsThePersonInByTheAppsOwnCheck() = runBlocking {
        val connections = connections()
        val connection = kept(connections)
        val asked = Channel<Unit>(Channel.UNLIMITED)
        val network = object : CloudFlowNetwork by KeptNetwork(FakeCloudNetwork(), CloudKeptServers(connections, scope), origin) {
            override suspend fun ask(server: CloudServer): CloudAnswer =
                CloudKeptServers(connections, scope).ask(checkNotNull(server.connection)).also { asked.send(Unit) }
        }
        val driver = driver(network)
        admission = "active"
        driver.openKept(checkNotNull(keptCloudServer(connection)))
        driver.cover(true)
        withTimeout(10_000) { asked.receive() }
        driver.send(com.slopus.happy.cloudflow.Event.Dismissed)
        driver.cover(false)
        assertTrue(connections.accounts.value.single().waitlisted)
        connections.recheckWaitlisted()
        val now = connections.accounts.value.single()
        assertEquals(ServerAccess.Active, now.access)
        assertTrue("its join is still to come", keptWaiting(now))
        driver.onCleared()
    }

    /**
     * Desktop's review, checked here: the server's own link followed while
     * the flow failed on it takes the flow off screen (`dismissed`), and
     * that takes nothing with it: the server's kept sign-in is there, whole,
     * for the link to open. The flow's dismissal removes no connection on
     * Android; nothing is queued to remove one later.
     */
    @Test
    fun aServersLinkFollowedOverItsFailedFlowKeepsItsSavedSignIn() = runBlocking {
        val connections = connections()
        val connection = kept(connections)
        admission = "active"
        val net = FakeCloudNetwork()
        val driver = driver(KeptNetwork(net, CloudKeptServers(connections, scope), origin))
        driver.openKept(checkNotNull(keptCloudServer(connection)))
        driver.until("let in") { it is Screen.Entering }
        net.entries.single().state.value = ServerSignInState.Failed(address, ServerAuthException.Reason.Unreachable)
        driver.until("failed") { it is Screen.Failed }
        // The link: the flow's pages go, the server opens.
        driver.send(com.slopus.happy.cloudflow.Event.Dismissed)
        yield()
        assertEquals(connection.id, connections.accounts.value.single().id)
        assertFalse(connections.accounts.value.single().sessionEnded)
        assertNotNull(connections.serverGrant(connection.id))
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

    /**
     * Review round 2, finding 3, the reviewer's scenario: a server Alex
     * kept, whose own sign-in has ended, opened from its waitlist row
     * (whoever is signed in to Happy Cloud). That is not the account's
     * session ending: its ask is failed, a sign-in required, never expired,
     * so nobody is signed out and the page stays the server's, which shows
     * it signed out ([CloudFlowBackTest]). Nothing is asked of the server.
     */
    @Test
    fun aKeptServerWhoseSignInEndedIsFailedAndSignsNobodyOut() = runBlocking {
        val connections = connections()
        val connection = kept(connections)
        connections.signedOut(connection.id)
        assertTrue(connections.accounts.value.single().sessionEnded)
        val answer = CloudKeptServers(connections, scope).ask(connection.id)
        assertEquals(Result.Failed, answer.result)
        assertEquals(ServerAuthException.Reason.SignInRequired, answer.reason)

        val net = FakeCloudNetwork()
        val driver = driver(KeptNetwork(net, CloudKeptServers(connections, scope), origin))
        driver.openKept(checkNotNull(keptCloudServer(connection)))
        driver.until("asked") { it is Screen.Reserved && it.asking == null }
        driver.send(com.slopus.happy.cloudflow.Event.Tick)
        driver.until("asked again") { it is Screen.Reserved && it.asking == null }
        assertEquals(0, net.signOuts)
        assertEquals(0, accessAsked)
        driver.onCleared()
    }

    /** Finding 3: its sign-in found ended by this very ask (its refresh refused): failed too, never expired. */
    @Test
    fun aKeptSignInRefusedAsItIsAskedIsFailedNotExpired() = runBlocking {
        val connections = connections()
        val connection = kept(connections)
        // Its access token past, and the refresh it needs refused.
        now += 3_600_000
        refusesRefresh = true
        val answer = CloudKeptServers(connections, scope).ask(connection.id)
        assertEquals(Result.Failed, answer.result)
        assertEquals(ServerAuthException.Reason.SignInRequired, answer.reason)
        assertTrue(connections.accounts.value.single().sessionEnded)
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

    /** The kept page's email is the one kept with its connection: kept again by the same account, it stays. */
    @Test
    fun aKeptConnectionKeepsTheEmailItWasKeptWith() = runBlocking {
        val connections = connections()
        val first = kept(connections)
        assertEquals("alex@example.com", first.cloudEmail)
        // Kept again by the same account (its id; the list said no email this time): the same connection, its email still.
        CloudKeptServers(connections, scope).keep(origin, pass("again"), CloudFlowFixtures.alex.copy(email = null), replacing = first.id)
        assertEquals(first.id, connections.accounts.value.single().id)
        assertEquals("alex@example.com", connections.accounts.value.single().cloudEmail)
        assertEquals("refresh", connections.credentials(first.id)?.oauth?.refreshToken)
    }

    /**
     * Review round 2, finding 5: Alex is kept on acme's waitlist; Blake
     * joins the same waitlisted server through an invite, whose keep says
     * no account. Blake can't be told from Alex, so Blake's sign-in is kept
     * beside Alex's, never over it (nobody loses a sign-in), and carries no
     * email: never Alex's.
     */
    @Test
    fun anotherMembersWaitlistKeepIsKeptBesideAndNeverShowsTheirEmail() = runBlocking {
        val connections = connections()
        val alex = kept(connections)
        // ServerSignInFlow.keepWaitlisted, an invite's: no account said, nothing it replaces.
        val blakes = OAuthCredential("happy-accounts", "happy", "$address/token", "refresh-blake", "$address/")
        val blake = connections.keepServer(origin, blakes, AccessToken("blake-token", now + 600_000), fallbackName = "acme", admission = ServerAccess.Waitlisted)
        assertTrue(blake.added)
        assertTrue(blake.account.id != alex.id)
        assertNull(blake.account.cloudEmail)
        assertEquals(2, connections.accounts.value.size)
        // Alex's connection whole: their email, their sign-in.
        val stillAlex = connections.accounts.value.single { it.id == alex.id }
        assertEquals("alex@example.com", stillAlex.cloudEmail)
        assertEquals("refresh", connections.credentials(alex.id)?.oauth?.refreshToken)
        assertEquals("refresh-blake", connections.credentials(blake.account.id)?.oauth?.refreshToken)
        // Through the flow too, as Blake, asked to replace what is on that server: beside it, nothing of Alex's dropped.
        val viaFlow = CloudKeptServers(connections, scope).keep(origin, pass("blake-again"), CloudFlowFixtures.blake, replacing = alex.id)
        assertTrue(viaFlow.account.id != alex.id)
        assertEquals("blake@example.com", viaFlow.account.cloudEmail)
        assertEquals("alex@example.com", connections.accounts.value.single { it.id == alex.id }.cloudEmail)
        assertEquals("refresh", connections.credentials(alex.id)?.oauth?.refreshToken)
        // And after a restart, as stored.
        val restarted = connections().accounts.value
        assertEquals("alex@example.com", restarted.single { it.id == alex.id }.cloudEmail)
    }

    /** Finding 5: the member's own let-in, with the sign-in kept there, takes that connection over and keeps its email, whoever else waits. */
    @Test
    fun aLetInWithTheKeptSignInTakesItsOwnConnectionOver() = runBlocking {
        val connections = connections()
        // Someone else's waitlist kept first, then Alex's.
        connections.keepServer(origin, OAuthCredential("happy-accounts", "happy", "$address/token", "refresh-other", "$address/"), AccessToken("other", now + 600_000), fallbackName = "acme", admission = ServerAccess.Waitlisted)
        val alex = kept(connections)
        val member = OAuthCredential("happy-accounts", "happy", "$address/token", "refresh-in", "$address/", userId = "member-alex")
        val inside = connections.keepServer(origin, member, AccessToken("in-token", now + 600_000), fallbackName = "acme", continuing = alex.id)
        assertEquals(alex.id, inside.account.id)
        assertEquals("member-alex", inside.account.userId)
        assertEquals("alex@example.com", inside.account.cloudEmail)
        assertEquals(2, connections.accounts.value.size)
    }

    /**
     * A write made for the flow's answer looks at its gate right before it
     * writes, after every wait: covered at that last look, nothing is
     * written until the page is on top again; nobody waiting any more,
     * nothing is written at all.
     */
    @Test
    fun aKeepWritesOnlyOnceItsGateIsOpenAtTheLastLook() = runBlocking {
        val connections = connections()
        val open = CompletableDeferred<Boolean>()
        var looks = 0
        val gate = object : KeepGate {
            // Covered again between its wait and the write, the first time.
            override fun open() = ++looks > 1

            override suspend fun await() = open.await()
        }
        val keeping = scope.async { CloudKeptServers(connections, scope).keep(origin, pass(), CloudFlowFixtures.alex, replacing = null, gate = gate) }
        kotlinx.coroutines.delay(200)
        assertTrue(connections.accounts.value.isEmpty())
        open.complete(true)
        val kept = withTimeout(5_000) { keeping.await() }
        assertEquals(2, looks)
        assertEquals(kept.account.id, connections.accounts.value.single().id)

        val nobody = object : KeepGate {
            override fun open() = false

            override suspend fun await() = false
        }
        try {
            CloudKeptServers(connections, scope).keep(AgentOrigin.parse("https://beta.$base"), pass(), CloudFlowFixtures.alex, replacing = null, gate = nobody)
            org.junit.Assert.fail()
        } catch (_: KeepWithdrawnException) {
        }
        assertEquals(1, connections.accounts.value.size)
        assertEquals(1, connections(keys = SoftwareKeys()).accounts.value.size)
    }

    /**
     * Finding 3, the whole way: a kept waitlisted server whose sign-in
     * ended, signed in to again as its page offers (`continueCloudWaitlist`:
     * a sign-in replacing that connection). It is the same connection,
     * signed in, on its waitlist; let in, the same connection again, now
     * the member's.
     */
    @Test
    fun aKeptServerSignedInAgainIsItsOwnConnectionOnItsWaitlistThenIn() = runBlocking {
        val connections = connections()
        val connection = kept(connections)
        connections.signedOut(connection.id)
        assertTrue(connections.accounts.value.single().sessionEnded)
        // As continueCloudWaitlist starts it, the token from the account (no browser).
        val flow = ServerSignInFlow(scope, connections, auth, replacing = connection.id)
        flow.startWith(address) { OAuthGrant(AccessToken("again-token", now + 600_000), "refresh-again") to OAuthCredential("happy-accounts", "happy", "$address/token", "refresh-again", "$address/") }
        val waiting = withTimeout(10_000) { flow.state.first { it is ServerSignInState.Restricted || it is ServerSignInState.Failed } }
        assertTrue("$waiting", waiting is ServerSignInState.Restricted)
        val again = connections.accounts.value.single()
        assertEquals(connection.id, again.id)
        assertFalse(again.sessionEnded)
        assertTrue(again.waitlisted)
        assertEquals("refresh-again", connections.credentials(again.id)?.oauth?.refreshToken)
        // Its page now: the waitlist again, asked with that sign-in.
        assertEquals(Access.Waitlisted, (CloudKeptServers(connections, scope).ask(again.id).result as Result.Admitted).access)
        // Let in: the same connection, its member's.
        admission = "active"
        flow.recheck()
        val done = withTimeout(10_000) { flow.state.first { it is ServerSignInState.Done || it is ServerSignInState.Failed } }
        assertTrue("$done", done is ServerSignInState.Done)
        val inside = connections.accounts.value.single()
        assertEquals(connection.id, inside.id)
        assertEquals("member-alex", inside.userId)
        assertEquals(ServerAccess.Active, inside.access)
        // Signed in again by whichever account is signed in now, which can't be told to be Alex's: no email of Alex's kept with it.
        assertNull(inside.cloudEmail)
        flow.close()
    }
}
