package com.slopus.happy.agent

import com.slopus.happy.agent.ServerSubscription.Action
import com.slopus.happy.agent.ServerSubscription.Status
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** The shared mobile contract, with fictional identities. */
internal object SubscriptionFixtures {
    private val fixture = File("../../happy-ios/Tests/HappyCoreTests/Fixtures/subscriptions.json")
    private val body = AgentClient.json.parseToJsonElement(fixture.readText()).jsonObject
    val get = body.getValue("get").jsonObject
    val put = body.getValue("put").jsonArray
    val entries = get.getValue("subscriptions").jsonArray.map { it.jsonObject }
    val rows = ServerSubscription.list(get)
}

@OptIn(ExperimentalCoroutinesApi::class)
class ServerSubscriptionsTest {
    private val fixture = SubscriptionFixtures
    private val grants = ServerPermissions(gated = true, granted = setOf(Permission.PAYMENTS_MANAGE))
    private val permissions = MutableStateFlow(grants)
    private val openId = MutableStateFlow<String?>("a")
    private val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
    private val access = BillingAccess("a", openId, permissions)
    private val url = "/v0/payments/subscriptions"
    private val puts = mutableListOf<Pair<String, JsonObject>>()
    private var reads = 0
    private var get = fixture.get
    private var getStatus = 200
    private var putStatus = 200
    private var hold: CompletableDeferred<Unit>? = null
    private val backend = ClusterPayments(AgentClient(object : Transport {
        override suspend fun request(
            method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory,
        ): TransportResponse {
            assertEquals("member", credential)
            fun response(text: String, status: Int = 200) = TransportResponse(status, body = text.toByteArray())
            return when ("$method $path") {
                "GET /v0/payments" -> response("""{"enabled":false,"balance":{"minor":5600}}""")
                "GET /v0/payments/ledger?limit=50" -> response("""{"entries":[]}""")
                "GET $url" -> {
                    reads++
                    response(get.toString(), getStatus)
                }
                else -> {
                    check(method == "PUT" && path.startsWith("$url/"))
                    puts.add(path to AgentClient.json.parseToJsonElement(requireNotNull(body).decodeToString()).jsonObject)
                    hold?.await()
                    val row = fixture.entries.firstOrNull { path == "$url/" + it.string("id") }
                    response("""{"subscription":$row}""", putStatus)
                }
            }
        }

        override suspend fun close() {}
    }, "member"))

    private fun TestScope.source() = PaymentsSource(backend, events, backgroundScope, access).also { runCurrent() }
    private val PaymentsSource.ready get() = state.value as BillingState.Ready
    private val retry = SubscriptionChange(fixture.rows.first(), Action.Retry)

    @Test
    fun sharedContractReadsAllGenerationsAndSendsEachExactBodyEvenWithoutStripe() = runTest {
        val source = source()
        assertFalse(source.ready.account.enabled)
        val rows = (source.ready.subscriptions as SubscriptionList.Available).rows
        assertEquals(listOf(Status.Grace, Status.Grace, Status.NeedsConsent, Status.Active, Status.NonRenewing, Status.NonRenewing, Status.Ended), rows.map { it.status })
        assertEquals(2_643_812_789_101L, rows.first().version)
        assertEquals(1_797_509_700_000L, rows.first().nextAttemptAt)
        assertTrue(rows[2].inGrace)
        assertEquals(Money(125, "usd"), rows[2].authorizedPrice)
        assertEquals(1_797_151_500_000L, rows.last().endedAt)
        assertNull(rows.last().price)
        val actions = listOf(Action.Retry, Action.Cancel, Action.Enable, Action.Cancel, Action.Enable)
        actions.forEachIndexed { index, action ->
            val expected = fixture.put[index].jsonObject
            val row = rows.single { it.id == expected.string("id") }
            source.change(SubscriptionChange(row, action))
            runCurrent()
            assertEquals("$url/${row.id}" to expected.getValue("body"), puts.single { it.first.endsWith("/" + row.id) })
            assertNull(source.ready.pending)
        }
        assertEquals(5, puts.size)
        assertEquals(6, reads)
    }

    @Test
    fun serverFlagsAndExactValuesGuardConsentAndUnknownChangesAreReadOnly() {
        val mail = fixture.entries[2]
        fun row(key: String, value: Any?) = ServerSubscription.parse(mail.with(key, value))
        assertTrue(row("reason", "new_reason").allows(Action.Enable))
        assertFalse(row("canEnable", "true").allows(Action.Enable))
        assertFalse(row("canEnable", false).allows(Action.Enable))
        assertFalse(row("termsVersion", 0).allows(Action.Enable))
        assertFalse(row("price", null).allows(Action.Enable))
        assertTrue(row("price", null).allows(Action.Cancel))
        val money = mail.getValue("price").jsonObject
        for (invalid in listOf(money.with("minor", "150"), money.with("minor", -1), money.with("currency", "???"))) {
            assertFalse(row("price", invalid).allows(Action.Enable))
        }
        for (unknown in listOf(row("kind", "future"), row("period", "week"), row("status", "future"), row("status", "ended"))) {
            assertTrue(Action.entries.none(unknown::allows))
            assertThrows(IllegalArgumentException::class.java) { SubscriptionChange(unknown, Action.Cancel).body() }
        }
        assertThrows(IllegalArgumentException::class.java) { row("version", "12") }
        assertThrows(IllegalArgumentException::class.java) { row("graceEndsAt", "bad date") }
        assertThrows(IllegalArgumentException::class.java) { row("id", "..") }
    }

    @Test
    fun anOpaqueIdIsOneEncodedSegmentAndNeverTheLabel() = runTest {
        val row = retry.subscription.copy(id = "a/b ?#%+")
        runCatching { backend.change(SubscriptionChange(row, Action.Retry)) }
        assertEquals("$url/a%2Fb%20%3F%23%25%2B", puts.single().first)
    }

    @Test
    fun unsupportedDenialAndMalformedResponsesAreDifferentAndRecoverOnRefresh() = runTest {
        val source = source()
        for (status in listOf(404, 405)) {
            getStatus = status
            source.refresh()
            runCurrent()
            assertEquals(SubscriptionList.Unsupported, source.ready.subscriptions)
        }
        getStatus = 403
        source.refresh()
        runCurrent()
        assertEquals(BillingState.Refused, source.state.value)
        getStatus = 200
        get = fixture.get.with("subscriptions", JsonArray(listOf(fixture.entries.first(), fixture.entries.first())))
        source.refresh()
        runCurrent()
        assertEquals(SubscriptionList.Failed, source.ready.subscriptions)
        assertEquals(Money(5600, "usd"), source.ready.account.balance)
        get = fixture.get
        events.emit(AgentEvent(null, AgentEvent.HELLO, JsonObject(emptyMap())))
        runCurrent()
        assertEquals(retry.subscription, source.ready.subscription(retry.subscription.id))
    }

    @Test
    fun staleQuoteChangedGraceBoundaryAndConflictsRequireFreshConfirmation() = runTest {
        val source = source()
        val active = fixture.rows[3]
        val oldChange = SubscriptionChange(active, Action.Cancel)
        val changed = fixture.entries[3].with("version", active.version + 1).with("graceEndsAt", active.paidThrough!! + 10_000)
        get = fixture.get.with("subscriptions", JsonArray(listOf(changed)))
        events.emit(AgentEvent(null, PaymentsSource.EVENT, JsonObject(emptyMap())))
        runCurrent()
        source.change(oldChange)
        val fresh = requireNotNull(source.ready.subscription(active.id))
        assertTrue(fresh.inGrace)
        source.change(SubscriptionChange(fresh.copy(price = Money(999, "usd")), Action.Cancel))
        runCurrent()
        assertTrue(puts.isEmpty())
        for (status in listOf(409, 404, 400, 500)) {
            putStatus = status
            val count = reads
            source.change(SubscriptionChange(fresh, Action.Cancel))
            runCurrent()
            assertEquals(count + 1, reads)
            assertEquals(if (status == 409 || status == 404) SubscriptionFeedback.Result.Changed else SubscriptionFeedback.Result.Failed, source.ready.feedback?.result)
            source.refresh()
            runCurrent()
        }
        assertEquals(4, puts.size)
        putStatus = 403
        source.change(SubscriptionChange(fresh, Action.Cancel))
        runCurrent()
        assertEquals(BillingState.Refused, source.state.value)
    }

    @Test
    fun oneChangeAtATimeAndUpdatesDuringItOnlyReadAgain() = runTest {
        val source = source()
        hold = CompletableDeferred()
        source.change(retry)
        source.change(retry)
        runCurrent()
        assertEquals(retry, source.ready.pending)
        events.emit(AgentEvent(null, PaymentsSource.EVENT, JsonObject(emptyMap())))
        runCurrent()
        hold!!.complete(Unit)
        runCurrent()
        assertEquals(1, puts.size)
        assertEquals(3, reads)
        assertEquals(SubscriptionFeedback.Result.RetryRequested, source.ready.feedback?.result)
        assertFalse(source.ready.busy)
        val renewed = fixture.entries[3].with("id", retry.subscription.id)
        get = fixture.get.with("subscriptions", JsonArray(listOf(renewed)))
        events.emit(AgentEvent(null, PaymentsSource.EVENT, JsonObject(emptyMap())))
        runCurrent()
        assertNull(source.ready.feedback)
        assertEquals(Status.Active, source.ready.subscription(retry.subscription.id)?.status)
    }

    @Test
    fun switchingOrLosingPermissionCancelsPendingWorkAndHidesThePage() = runTest {
        permissions.value = ServerPermissions.Unknown.copy(owner = true)
        val source = source()
        assertEquals(0, reads)
        assertEquals(BillingState.Refused, source.state.value)
        permissions.value = grants
        runCurrent()
        source.change(retry)
        openId.value = "b"
        runCurrent()
        assertTrue(puts.isEmpty())
        assertEquals(BillingState.Refused, source.state.value)
        openId.value = "a"
        runCurrent()
        hold = CompletableDeferred()
        source.change(retry)
        runCurrent()
        permissions.value = ServerPermissions.Unknown
        runCurrent()
        hold!!.complete(Unit)
        runCurrent()
        assertEquals(BillingState.Refused, source.state.value)
        source.change(retry)
        permissions.value = grants
        runCurrent()
        assertFalse(source.ready.busy)
        assertEquals(1, puts.size)
    }
}
