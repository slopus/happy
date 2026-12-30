package com.slopus.happy.payments

import android.app.Activity
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.ClusterStoreSubscriptions
import com.slopus.happy.agent.Money
import com.slopus.happy.agent.string
import com.slopus.happy.connection.AgentConnection
import com.slopus.happy.connection.AgentConnectionException
import com.slopus.happy.connection.CloudMembership
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.ServerAccess
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.plus
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.shadows.ShadowLog

/**
 * The Play subscription's link to a Happy account ([StoreLink]), over a
 * store and Happy Cloud servers that are only this test's: when a purchase
 * is sent, to whom, how often, and what is said of it. No Play, network or
 * charge.
 */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(AndroidJUnit4::class)
class StoreLinkTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val preferences = context.getSharedPreferences("store-link-test", Context.MODE_PRIVATE)
    private val store = FakeStore()
    private val account = MutableStateFlow<LinkAccount?>(null)
    private val foreground = MutableStateFlow(true)
    private val cluster = Cluster()

    /** Happy Cloud as the phone asks it: every server's calls, and what the next ones answer. */
    private class Cluster {
        val calls = ArrayList<String>()
        val bodies = ArrayList<JsonObject>()
        var health = ON
        var offline = false
        val signedOut = HashSet<String>()
        /** The link route's status and body. */
        var link = 200 to linked("acme", server("acme"))
        var list = """{"subscriptions":[],"servers":[]}"""
        var put = 200 to linked("beta", server("acme"), server("beta"))
        var hold: CompletableDeferred<Unit>? = null
        val links get() = calls.filter { "/link" in it }

        fun client(id: String) = ClusterStoreSubscriptions(
            AgentClient(object : Transport {
                override suspend fun request(
                    method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory,
                ): TransportResponse {
                    calls += "$id $method $path"
                    if (offline) throw AgentConnectionException(AgentConnectionException.Reason.Unavailable)
                    if (id in signedOut) return answer(403, """{"code":"forbidden"}""")
                    body?.let { bodies += AgentClient.json.parseToJsonElement(it.decodeToString()).jsonObject }
                    return when ("$method $path") {
                        "GET /v0/health" -> answer(200, health)
                        "POST /v0/store-subscriptions/link" -> {
                            val now = link
                            hold?.await()
                            answer(now.first, now.second)
                        }
                        "GET /v0/store-subscriptions" -> answer(200, list)
                        "PUT /v0/store-subscriptions/s1" -> answer(put.first, put.second)
                        else -> error("$method $path")
                    }
                }

                override suspend fun close() {}
            }, "member", cloud = true),
        )

        private fun answer(status: Int, text: String) = TransportResponse(status, mapOf("content-type" to "application/json"), text.toByteArray())
    }

    @Before fun clear() {
        preferences.edit().clear().commit()
    }

    /** The app's current run; the next [link] is the one after it. */
    private var run: Job? = null

    private fun TestScope.link(store: SubscriptionStore? = this@StoreLinkTest.store): StoreLink {
        run?.cancel()
        val job = Job(backgroundScope.coroutineContext[Job]).also { run = it }
        return StoreLink(backgroundScope + job, store, account, foreground, { cluster.client(it) }, preferences).also { runCurrent() }
    }

    private fun held(token: String = TOKEN, purchased: Boolean = true) = StorePurchase(token, listOf("plus_plus_monthly"), purchased, acknowledged = true)

    private fun TestScope.returns() {
        foreground.value = false
        runCurrent()
        foreground.value = true
        runCurrent()
    }

    private fun signIn(vararg connections: String = arrayOf("a1"), key: String = "ann") {
        account.value = LinkAccount(key, connections.toList())
    }

    /** Exactly the contract's request, once, however often the app comes back or starts; renewals keep the token. */
    @Test
    fun oneServerIsSentThePurchaseOnceAndSaysItsCreditsOnlyThen() = runTest {
        store.owned += held()
        signIn()
        cluster.hold = CompletableDeferred()
        val link = link()
        assertEquals(listOf("a1 GET /v0/health", "a1 POST /v0/store-subscriptions/link"), cluster.calls)
        // Not confirmed yet: nothing is said.
        assertEquals(StoreLink.State.None, link.state.value)
        cluster.hold!!.complete(Unit)
        runCurrent()
        assertEquals(mapOf("provider" to "google", "purchaseToken" to TOKEN, "productId" to "plus_plus_monthly"), cluster.bodies.single().mapValues { (key, _) -> cluster.bodies.single().string(key) })
        val state = link.state.value as StoreLink.State.Linked
        assertEquals("Acme", state.server?.name)
        assertEquals(Money(2000, "usd"), state.subscription.credits)
        assertNull(link.choosing.value)
        repeat(3) { returns() }
        link()
        runCurrent()
        assertEquals(2, cluster.calls.size)
    }

    @Test
    fun withoutTheCapabilityNothingIsSentOrShownUntilItComes() = runTest {
        store.owned += held()
        signIn()
        for (off in listOf("{}", """{"capabilities":{}}""", """{"capabilities":{"storeSubscriptions":{"apple":true}}}""", """{"capabilities":{"storeSubscriptions":{"apple":true,"google":false}}}""", """{"capabilities":{"storeSubscriptions":{"google":"true"}}}""")) {
            cluster.health = off
            val link = link()
            returns()
            assertEquals(StoreLink.State.None, link.state.value)
            assertNull(link.choosing.value)
        }
        assertTrue(cluster.calls.all { it == "a1 GET /v0/health" })
        val before = cluster.calls.size
        // No timer of its own.
        advanceTimeBy(24 * 3_600_000L)
        runCurrent()
        assertEquals(before, cluster.calls.size)
        cluster.health = ON
        returns()
        assertEquals(1, cluster.links.size)
    }

    @Test
    fun signedOutOrInTheBackgroundNothingIsAskedAndSigningInSendsIt() = runTest {
        store.owned += held()
        val link = link()
        link.restored()
        link.look()
        runCurrent()
        foreground.value = false
        signIn()
        runCurrent()
        assertTrue(cluster.calls.isEmpty())
        foreground.value = true
        runCurrent()
        assertEquals(1, cluster.links.size)
    }

    /** A person on several servers: one of them is asked, the choice is the person's, and it can be changed. */
    @Test
    fun severalServersAreAskedAboutOnceThroughOneOfThem() = runTest {
        store.owned += held()
        signIn("a1", "b1")
        cluster.link = 200 to linked(null, server("acme"), server("beta"))
        val link = link()
        assertEquals(listOf("a1 POST /v0/store-subscriptions/link"), cluster.links)
        // It waits for a quiet screen.
        assertTrue(link.asks.value)
        assertNull(link.choosing.value)
        link.ask()
        runCurrent()
        assertFalse(link.asks.value)
        assertEquals(listOf("Acme", "Beta"), link.choosing.value!!.servers.map { it.name })
        assertNull((link.state.value as StoreLink.State.Linked).server)
        link.choose("beta")
        runCurrent()
        assertEquals("a1 PUT /v0/store-subscriptions/s1", cluster.calls.last())
        assertEquals("beta", cluster.bodies.last().string("serverId"))
        assertNull(link.choosing.value)
        assertEquals("Beta", (link.state.value as StoreLink.State.Linked).server?.name)
        val calls = cluster.calls.size
        returns()
        assertEquals(calls, cluster.calls.size)
        link.chooseServer()
        runCurrent()
        assertEquals("beta", link.choosing.value!!.subscription.serverId)
    }

    @Test
    fun thePickerOpensByItselfOnceForAnAccountAndPurchase() = runTest {
        store.owned += held()
        signIn("a1", "b1")
        cluster.link = 200 to linked(null, server("acme"), server("beta"))
        cluster.list = """{"subscriptions":[${subscription(null)}],"servers":[${server("acme")},${server("beta")}]}"""
        val link = link()
        link.ask()
        runCurrent()
        link.dismissChoice()
        runCurrent()
        val calls = cluster.calls.size
        returns()
        link.ask()
        runCurrent()
        assertFalse(link.asks.value)
        assertNull(link.choosing.value)
        // Another run asks and sends nothing by itself; Support Happy's page has it.
        val next = link()
        assertEquals(calls, cluster.calls.size)
        next.look()
        runCurrent()
        assertFalse(next.asks.value)
        assertTrue((next.state.value as StoreLink.State.Linked).subscription.needsServer)
        next.chooseServer()
        runCurrent()
        assertEquals(2, next.choosing.value!!.servers.size)
        assertEquals(1, cluster.links.size)
        // A new purchase is a new question.
        store.owned[0] = held("second-token")
        next.dismissChoice()
        returns()
        assertTrue(next.asks.value)
    }

    /** What the page says: a promise only while the subscription goes on, a question whatever its status. */
    @Test
    fun onlyASubscriptionThatGoesOnIsPromisedCredits() = runTest {
        signIn()
        val link = link()
        suspend fun says(status: String, server: String?): StoreLink.State {
            cluster.list = """{"subscriptions":[${subscription(server, status)}],"servers":[${server("acme")},${server("beta")}]}"""
            link.look()
            runCurrent()
            return link.state.value
        }
        for (status in listOf("active", "grace")) assertEquals("Acme", (says(status, "acme") as StoreLink.State.Linked).server?.name)
        for (status in listOf("non_renewing", "ended", "new_word")) assertEquals(StoreLink.State.None, says(status, "acme"))
        for (status in listOf("active", "grace", "non_renewing", "ended")) assertTrue((says(status, null) as StoreLink.State.Linked).subscription.needsServer)
        // Looking reads and never sends, even with a purchase that wasn't sent yet.
        store.owned += held()
        says("active", "acme")
        assertTrue(cluster.links.isEmpty())
    }

    /** Moving between one account's servers is no new moment to ask; signing in to one more is. */
    @Test
    fun oneAttemptForEachTrigger() = runTest {
        store.owned += held()
        cluster.link = 503 to """{"code":"store_unavailable"}"""
        signIn("a1", "b1")
        link()
        signIn("b1", "a1")
        runCurrent()
        signIn("b1")
        runCurrent()
        assertEquals(1, cluster.links.size)
        signIn("b1", "c1")
        runCurrent()
        assertEquals(2, cluster.links.size)
    }

    @Test
    fun aChoiceThatFailsStaysUpToTryAgain() = runTest {
        store.owned += held()
        signIn()
        cluster.link = 200 to linked(null, server("acme"), server("beta"))
        val link = link()
        link.ask()
        cluster.put = 503 to """{"code":"store_unavailable"}"""
        link.choose("beta")
        runCurrent()
        assertTrue(link.choosing.value!!.failed)
        assertFalse(link.choosing.value!!.saving)
        cluster.put = 200 to linked("beta", server("acme"), server("beta"))
        link.choose("beta")
        runCurrent()
        assertNull(link.choosing.value)
    }

    @Test
    fun refusalsAreKeptForThatPurchaseAndAccountAndANewPurchaseIsSent() = runTest {
        store.owned += held()
        signIn()
        cluster.link = 409 to """{"code":"linked_elsewhere"}"""
        val link = link()
        assertEquals(StoreLink.State.Elsewhere, link.state.value)
        assertNull(link.choosing.value)
        returns()
        assertEquals(1, cluster.links.size)
        // Still said once the page asks in a later run.
        val again = link()
        assertEquals(StoreLink.State.None, again.state.value)
        again.look()
        runCurrent()
        assertEquals(StoreLink.State.Elsewhere, again.state.value)
        assertEquals(1, cluster.links.size)
        // The other account may have it.
        cluster.link = 422 to """{"code":"not_eligible"}"""
        signIn("b1", key = "ben")
        runCurrent()
        again.look()
        runCurrent()
        val sent = cluster.links.size
        assertEquals(2, sent)
        assertEquals(StoreLink.State.None, again.state.value)
        returns()
        assertEquals(sent, cluster.links.size)
        cluster.link = 200 to linked("acme", server("acme"))
        store.owned[0] = held("second-token")
        returns()
        assertEquals("second-token", cluster.bodies.last().string("purchaseToken"))
        assertEquals(3, cluster.links.size)
        assertTrue(again.state.value is StoreLink.State.Linked)
    }

    @Test
    fun unavailableAndOfflineWaitForTheNextForegroundWithNothingShown() = runTest {
        store.owned += held()
        signIn("a1", "b1")
        cluster.link = 503 to """{"code":"store_unavailable"}"""
        val link = link()
        assertEquals(1, cluster.links.size)
        advanceTimeBy(24 * 3_600_000L)
        runCurrent()
        assertEquals(1, cluster.links.size)
        cluster.offline = true
        val before = cluster.calls.size
        returns()
        // One ask, not one for each server.
        assertEquals(before + 1, cluster.calls.size)
        assertEquals(StoreLink.State.None, link.state.value)
        assertNull(link.choosing.value)
        cluster.offline = false
        cluster.link = 200 to linked("acme", server("acme"))
        returns()
        assertEquals(2, cluster.links.size)
        assertTrue(link.state.value is StoreLink.State.Linked)
    }

    @Test
    fun aServerThatRefusesTheMemberLeavesItToTheNext() = runTest {
        store.owned += held()
        signIn("a1", "b1")
        cluster.signedOut += "a1"
        link()
        assertEquals(listOf("b1 POST /v0/store-subscriptions/link"), cluster.links)
    }

    /** The answer belongs to the account that asked, and the one open now is sent the purchase itself. */
    @Test
    fun anAccountSwitchDuringARequestKeepsEachAnswerWithItsAccount() = runTest {
        store.owned += held()
        signIn()
        val hold = CompletableDeferred<Unit>()
        cluster.hold = hold
        cluster.link = 200 to linked(null, server("acme"), server("beta"))
        val link = link()
        cluster.link = 409 to """{"code":"linked_elsewhere"}"""
        cluster.hold = null
        signIn("b1", key = "ben")
        runCurrent()
        hold.complete(Unit)
        runCurrent()
        assertEquals(listOf("a1 POST /v0/store-subscriptions/link", "b1 POST /v0/store-subscriptions/link"), cluster.links)
        assertEquals(StoreLink.State.Elsewhere, link.state.value)
        assertNull(link.choosing.value)
        signIn()
        runCurrent()
        assertTrue(link.state.value is StoreLink.State.Linked)
        assertTrue(link.asks.value)
        link.ask()
        runCurrent()
        assertEquals(2, link.choosing.value!!.servers.size)
        // A picker doesn't outlive a switch of account.
        signIn("b1", key = "ben")
        runCurrent()
        signIn()
        runCurrent()
        assertNull(link.choosing.value)
        assertEquals(2, cluster.links.size)
    }

    /** Signed out while health was asked: the token doesn't leave. */
    @Test
    fun aSwitchBeforeThePurchaseIsSentSendsNothingForTheOldAccount() = runTest {
        store.owned += held()
        signIn()
        val slow = object : SubscriptionStore by store {
            override suspend fun owned(): List<StorePurchase> = store.owned().also { account.value = null }
        }
        link(slow)
        assertTrue(cluster.links.isEmpty())
    }

    @Test
    fun aPendingPurchaseIsSentOnceItIsPaidFor() = runTest {
        store.owned += held(purchased = false)
        signIn()
        val link = link()
        store.emit(held(purchased = false))
        link.restored()
        runCurrent()
        assertTrue(cluster.calls.isEmpty())
        // Paid for: the store tells of it before its own list does.
        store.emit(held())
        runCurrent()
        assertEquals(1, cluster.links.size)
        store.owned[0] = held()
        returns()
        assertEquals(1, cluster.links.size)
    }

    @Test
    fun restoreAsksAgain() = runTest {
        signIn()
        val rc = FakeRevenueCat()
        val subscription = Subscription(backgroundScope, store, rc, context.getSharedPreferences("store-link-subscription-test", Context.MODE_PRIVATE))
        val link = link()
        val offers = Offers(backgroundScope, subscription, CallIntro(preferences), onRestored = link::restored)
        assertTrue(cluster.calls.isEmpty())
        store.owned += held()
        offers.restore()
        runCurrent()
        assertEquals(1, cluster.links.size)
    }

    /** The preview app has no store: a subscriber for voice, and nothing to link. */
    @Test
    fun thePreviewBuildAsksAndSendsNothing() = runTest {
        signIn()
        val link = link(store = null)
        link.restored()
        link.look()
        returns()
        assertTrue(cluster.calls.isEmpty())
        assertEquals(StoreLink.State.None, link.state.value)
    }

    /** Whatever becomes of linking, the purchase is posted, acknowledged and `pro` as ever; and linking does neither. */
    @Test
    fun aFailingLinkChangesNothingOfThePurchase() = runTest {
        val rc = FakeRevenueCat()
        val own = context.getSharedPreferences("store-link-subscription-test", Context.MODE_PRIVATE).also { it.edit().clear().putBoolean("migrated", true).commit() }
        val subscription = Subscription(backgroundScope, store, rc, own, now = { java.time.Instant.parse("2026-11-04T10:00:00Z").toEpochMilli() })
        subscription.refresh()
        signIn()
        cluster.link = 500 to "not json"
        link()
        assertTrue(subscription.buy(Robolectric.buildActivity(Activity::class.java).get()))
        store.emit(store.bought("t1"))
        runCurrent()
        assertEquals(1, cluster.links.size)
        assertEquals(listOf("t1"), store.acknowledged)
        assertTrue(subscription.hasPro())
        assertEquals(1, rc.calls.count { it.startsWith("post") })
    }

    /** The token is kept nowhere and said nowhere: only one hash of it and the account. */
    @Test
    fun theTokenIsNeitherKeptNorLogged() = runTest {
        store.owned += held()
        signIn(key = "deployment\nann-id")
        for (status in listOf(503, 422)) {
            cluster.link = status to """{"error":"no","code":"x"}"""
            link()
        }
        val kept = preferences.all
        assertEquals(1, kept.size)
        assertTrue(kept.keys.single().matches(Regex("[0-9a-f]{64}")))
        assertFalse(kept.toString().contains(TOKEN) || kept.toString().contains("ann-id"))
        assertTrue(ShadowLog.getLogs().none { log -> TOKEN in log.msg.orEmpty() || log.throwable?.stackTraceToString()?.contains(TOKEN) == true })
    }

    @Test
    fun onlyHappyCloudServersThatLetTheirMemberInAreAsked() {
        val base = "happy.test"
        fun connection(id: String, server: String?, who: String? = null) =
            AgentConnection(id = id, name = id, addedAt = 0, server = server, membership = who?.let { CloudMembership("d", it, id) }, userId = "u")
        fun of(open: String?, vararg all: AgentConnection) = LinkAccount.of(all.toList(), open, base)
        val acme = connection("acme", "https://acme.happy.test", "ann")
        val beta = connection("beta", "https://beta.happy.test", "ann")
        val bens = connection("bens", "https://bens.happy.test", "ben")
        val self = connection("self", "https://happy.example.com")
        val relay = connection("computer", null)
        assertNull(of(null))
        assertNull(of("self", self))
        assertNull(of("computer", relay, self))
        // The open server first; the self-hosted one never.
        assertEquals(listOf("beta", "acme"), of("beta", acme, self, beta, bens)?.connections)
        assertEquals(listOf("acme"), of("self", acme, self)?.connections)
        // Whose it would be isn't known.
        assertNull(of("self", acme, bens, self))
        assertEquals(of("acme", acme, beta)?.key, of("beta", acme, beta)?.key)
        assertNull(of("acme", acme.copy(signInRequired = true)))
        assertNull(of("acme", acme.copy(access = ServerAccess.Waitlisted)))
        assertEquals(listOf("beta"), of("acme", acme.copy(signInRequired = true), beta)?.connections)
        // The open one hasn't said whose it is: nobody else's takes its place.
        assertNull(of("new", connection("new", "https://new.happy.test").copy(userId = null), bens))
    }

    private companion object {
        const val TOKEN = "secret-play-token"
        const val ON = """{"capabilities":{"storeSubscriptions":{"apple":false,"google":true}}}"""
        fun server(id: String) = """{"id":"$id","name":"${id.replaceFirstChar(Char::uppercase)}","current":${id == "acme"}}"""
        fun subscription(server: String?, status: String = "active") =
            """{"id":"s1","provider":"google","status":"$status","serverId":${server?.let { "\"$it\"" }},"needsServer":${server == null},"paidThrough":1800000000000,"credits":{"minor":2000,"currency":"usd"}}"""
        fun linked(server: String?, vararg servers: String) = """{"subscription":${subscription(server)},"servers":[${servers.joinToString(",")}]}"""
    }
}
