package com.slopus.happy.ui.connection

import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasAnyDescendant
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.agent.BillingBusy
import com.slopus.happy.agent.BillingProblem
import com.slopus.happy.agent.BillingState
import com.slopus.happy.agent.LedgerEntry
import com.slopus.happy.agent.LedgerPage
import com.slopus.happy.agent.Money
import com.slopus.happy.agent.PaymentsAccount
import com.slopus.happy.agent.PaymentsBackend
import com.slopus.happy.agent.PaymentsSource
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.node
import com.slopus.happy.ui.settings.AboutInfo
import com.slopus.happy.ui.settings.SettingsFixtures
import com.slopus.happy.ui.settings.SettingsProfile
import com.slopus.happy.ui.setHappyContent
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.yield
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import java.util.Locale

/** Settings › Billing: desktop's Payments (HappyAgentPaymentsSettings) over happy-cluster's `/v0/payments`. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class AgentBillingTest {
    @get:Rule val rule = createComposeRule()

    private fun json(text: String) = Json.parseToJsonElement(text).jsonObject

    private val accountJson = """{
      "enabled": true, "mode": "test", "currency": "usd",
      "paymentMethod": {"type":"card","brand":"visa","last4":"4242","expMonth":4,"expYear":2030},
      "balance": {"minor":4880,"currency":"usd"}, "held": {"minor":350,"currency":"usd"},
      "available": {"minor":4530,"currency":"usd"}, "spentThisPeriod": {"minor":1200,"currency":"usd"},
      "period": {"startsAt": 1764547200000, "endsAt": 1767225600000},
      "cap": {"limit":{"minor":20000,"currency":"usd"},"period":"month","remaining":{"minor":18450,"currency":"usd"},"resetsAt":1767225600000},
      "standing": {"hasPaymentMethod":true,"paidUp":true,"hasCredit":true},
      "pendingTopUps": [{"id":"t1","amount":{"minor":2500,"currency":"usd"},"createdAt":1765000000000}, {"amount":{"minor":1}}],
      "updatedAt": 1765000000000
    }"""

    private val account get() = PaymentsAccount.parse(json(accountJson))

    private fun entry(id: String, kind: LedgerEntry.Kind?, minor: Long, after: Long, memo: String = "", actor: LedgerEntry.Actor? = null) =
        LedgerEntry(id, kind, Money(minor, "usd"), Money(after, "usd"), memo, actor, 1_765_000_000_000)

    @Test
    fun theAccountIsReadAsTheServerSendsIt() {
        val a = account
        assertTrue(a.enabled)
        assertTrue(a.testMode)
        assertEquals("4242", a.paymentMethod?.last4)
        assertEquals(4880L, a.balance.minor)
        assertEquals(20000L, a.cap?.limit?.minor)
        // A pending top-up without an id is left out.
        assertEquals(listOf("t1"), a.pendingTopUps.map { it.id })
        assertEquals(2500L, a.pending.minor)
        // No cap, no card, payments off: read as such.
        val off = PaymentsAccount.parse(json("""{"enabled":false,"currency":"eur","paymentMethod":null,"cap":null,"balance":{"minor":100}}"""))
        assertFalse(off.enabled)
        assertNull(off.cap)
        assertNull(off.paymentMethod)
        assertEquals(Money(100, "eur"), off.balance)
    }

    @Test
    fun moneyIsTypedAndReadInTheCurrencysOwnUnits() {
        assertEquals(2500L, Money.parse("25", "usd"))
        assertEquals(1250L, Money.parse("12.5", "usd"))
        assertEquals(100_000L, Money.parse("1,000", "usd"))
        assertNull(Money.parse("1.234", "usd"))
        assertNull(Money.parse("-5", "usd"))
        assertNull(Money.parse("abc", "usd"))
        // Yen has no minor unit.
        assertEquals(500L, Money.parse("500", "jpy"))
        assertNull(Money.parse("5.5", "jpy"))
        assertEquals("$48.80", Money(4880, "usd").text(Locale.US))
        assertEquals("$25", Money(2500, "usd").text(Locale.US, whole = true))
        assertEquals("\u2212$1.20", Money(-120, "usd").signed(Locale.US))
        assertEquals("+$25.00", Money(2500, "usd").signed(Locale.US))
        assertEquals("200", plainAmount(Money(20000, "usd")))
        assertEquals("12.5", plainAmount(Money(1250, "usd")))
    }

    /** A backend in memory: what it was asked, in order. */
    private class FakeBackend(var account: PaymentsAccount, var refuse: Exception? = null) : PaymentsBackend {
        val asked = mutableListOf<String>()
        val keys = mutableListOf<String>()
        var topUpRefusal: Exception? = null
        override suspend fun account(): PaymentsAccount {
            asked += "account"
            refuse?.let { throw it }
            return account
        }
        override suspend fun ledger(before: String?, limit: Int, currency: String) = LedgerPage(emptyList(), null).also { asked += "ledger" }
        override suspend fun setup() = "https://checkout.stripe.com/setup".also { asked += "setup" }
        override suspend fun topUp(amount: Money, idempotencyKey: String): String {
            asked += "topUp ${amount.minor}"
            keys += idempotencyKey
            topUpRefusal?.let { topUpRefusal = null; throw it }
            return "https://checkout.stripe.com/pay"
        }
        override suspend fun portal() = "https://billing.stripe.com/p".also { asked += "portal" }
        override suspend fun cap(limit: Money?): PaymentsAccount {
            asked += "cap ${limit?.minor}"
            return account
        }
        override suspend fun sync(): PaymentsAccount = account.also { asked += "sync" }
    }

    private fun <T> withSource(backend: FakeBackend, block: suspend (PaymentsSource, MutableSharedFlow<AgentEvent>) -> T): T = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
        try {
            block(PaymentsSource(backend, events, scope), events)
        } finally {
            scope.cancel()
        }
    }

    private suspend fun PaymentsSource.ready() = withTimeout(5_000) { state.first { it is BillingState.Ready } as BillingState.Ready }

    private suspend fun until(check: () -> Boolean) = withTimeout(5_000) { while (!check()) yield() }

    @Test
    fun aRefusalIsNothingToShowAndOtherFailuresSayTryAgain() {
        withSource(FakeBackend(account, AgentApiException(403, "forbidden", null))) { source, _ ->
            withTimeout(5_000) { source.state.first { it == BillingState.Refused } }
        }
        withSource(FakeBackend(account, IllegalStateException())) { source, _ ->
            withTimeout(5_000) { source.state.first { it == BillingState.Failed } }
        }
    }

    @Test
    fun paymentsUpdatedReadsAgain() {
        val backend = FakeBackend(account)
        withSource(backend) { source, events ->
            source.ready()
            backend.account = account.copy(balance = Money(9999, "usd"))
            events.emit(AgentEvent(null, PaymentsSource.EVENT, JsonObject(emptyMap())))
            withTimeout(5_000) { source.state.first { (it as? BillingState.Ready)?.account?.balance?.minor == 9999L } }
        }
    }

    @Test
    fun aTopUpKeepsItsKeyUntilStripeOpensAndNeedsNoCard() {
        val backend = FakeBackend(account.copy(paymentMethod = null))
        withSource(backend) { source, _ ->
            source.ready()
            val opened = mutableListOf<String>()
            backend.topUpRefusal = IllegalStateException()
            source.topUp(2500) { opened += it }
            until { source.problem.value != null && source.busy.value == null }
            source.dismissProblem()
            // Retried, the same attempt: the same key.
            source.topUp(2500) { opened += it }
            until { opened.isNotEmpty() && source.busy.value == null }
            assertEquals(listOf("https://checkout.stripe.com/pay"), opened)
            assertEquals(2, backend.keys.size)
            assertEquals(backend.keys[0], backend.keys[1])
            // The next top-up is a new attempt.
            source.topUp(2500) { opened += it }
            until { opened.size == 2 && source.busy.value == null }
            assertTrue(backend.keys[2] != backend.keys[1])
        }
    }

    @Test
    fun aTopUpOutsideTheServersBoundsIsNeverSent() {
        val backend = FakeBackend(account)
        withSource(backend) { source, _ ->
            source.ready()
            source.topUp(499) {}
            assertEquals(BillingProblem.BadAmount, source.problem.value)
            source.topUp(100_001) {}
            source.topUp(null) {}
            assertTrue(backend.asked.none { it.startsWith("topUp") })
        }
    }

    @Test
    fun paymentsUnavailableIsSaidInItsOwnWords() {
        assertEquals(BillingProblem.Unavailable, BillingProblem.of(AgentApiException(503, "payments_unavailable", "x")))
        assertEquals(BillingProblem.Forbidden, BillingProblem.of(AgentApiException(403, "forbidden", null)))
    }

    @Test
    fun theCapIsSavedAndEmptyRemovesIt() {
        val backend = FakeBackend(account)
        withSource(backend) { source, _ ->
            source.ready()
            assertTrue(source.saveCap("150"))
            until { source.busy.value == null && "cap 15000" in backend.asked }
            assertTrue(source.saveCap(" "))
            until { source.busy.value == null && "cap null" in backend.asked }
            assertFalse(source.saveCap("lots"))
            assertEquals(BillingProblem.BadAmount, source.problem.value)
        }
    }

    @Test
    fun syncAsksTheServerToReadStripeThenReads() {
        val backend = FakeBackend(account)
        withSource(backend) { source, _ ->
            source.ready()
            val reads = backend.asked.count { it == "account" }
            source.sync()
            until { backend.asked.count { it == "account" } > reads }
            assertTrue(backend.asked.indexOf("sync") in 0 until backend.asked.lastIndexOf("account"))
        }
    }

    private fun show(state: BillingState, busy: BillingBusy? = null, actions: BillingActions = BillingActions()) = rule.setHappyContent {
        AgentBillingScreen(state, busy, actions, names = mapOf("u1" to TeamUser("u1", "Olga Petrova")), locale = Locale.US)
    }

    private val ledger = listOf(
        entry("e1", LedgerEntry.Kind.Charge, -120, 4880, "Agent work on deploy", LedgerEntry.Actor(LedgerEntry.ActorKind.Agent, "a1")),
        entry("e2", LedgerEntry.Kind.TopUp, 2500, 5000, actor = LedgerEntry.Actor(LedgerEntry.ActorKind.User, "u1")),
    )

    @Test
    fun theCardsSayWhereThingsStand() {
        var topUp = 0L
        var portal = 0
        show(BillingState.Ready(account, ledger, nextCursor = "c"), actions = BillingActions(onTopUp = { topUp = it }, onPortal = { portal++ }))
        rule.onNode(hasTestTag(AgentBillingTags.TEST_MODE), useUnmergedTree = true).assertExists()
        rule.onNode(hasTestTag(AgentBillingTags.BALANCE) and hasAnyDescendant(hasText("$48.80")), useUnmergedTree = true).assertExists()
        rule.onNode(hasTestTag(AgentBillingTags.BALANCE) and hasAnyDescendant(hasText("$45.30 available · $3.50 held for work under way")), useUnmergedTree = true).assertExists()
        rule.onNode(hasTestTag(AgentBillingTags.PENDING) and hasAnyDescendant(hasText("$25.00 on its way from Stripe")), useUnmergedTree = true).assertExists()
        rule.onNode(hasTestTag(AgentBillingTags.METHOD) and hasAnyDescendant(hasText("Visa ending 4242")), useUnmergedTree = true).assertExists()
        rule.onNode(hasTestTag(AgentBillingTags.METHOD) and hasAnyDescendant(hasText("Expires 04/30")), useUnmergedTree = true).assertExists()
        rule.onNode(hasTestTag(AgentBillingTags.SETUP) and hasAnyDescendant(hasText("Replace card")), useUnmergedTree = true).assertExists()
        rule.onNode(hasTestTag(AgentBillingTags.CAP) and hasAnyDescendant(hasText("$12.00 of $200.00 spent this month")), useUnmergedTree = true).assertExists()
        rule.onNode(hasTestTag(AgentBillingTags.entry("e1")) and hasAnyDescendant(hasText("Agent work on deploy")) and hasAnyDescendant(hasText("\u2212$1.20")), useUnmergedTree = true).assertExists()
        rule.onNode(hasTestTag(AgentBillingTags.entry("e2")) and hasAnyDescendant(hasText("Top-up")) and hasAnyDescendant(hasText("Balance $50.00")), useUnmergedTree = true).assertExists()
        rule.onNode(hasTestTag(AgentBillingTags.entry("e2")) and hasAnyDescendant(hasText("Olga Petrova", substring = true)), useUnmergedTree = true).assertExists()
        rule.node(AgentBillingTags.MORE).assertExists()
        rule.node(AgentBillingTags.preset(2500)).performScrollTo().performClick()
        assertEquals(2500L, topUp)
        rule.node(AgentBillingTags.PORTAL).performScrollTo().performClick()
        assertEquals(1, portal)
    }

    /** The cap's meter: 6 high, 16 in from the card's sides, filled to what is spent and held ($15.50 of $200). */
    @Test
    fun theMeterIsSpentAndHeldOverTheCap() {
        show(BillingState.Ready(account, ledger, null))
        val meter = rule.node(AgentBillingTags.METER).performScrollTo().bounds
        val card = rule.onNode(hasTestTag(com.slopus.happy.ui.components.ItemGroupTags.CARD) and hasAnyDescendant(hasTestTag(AgentBillingTags.CAP)), useUnmergedTree = true).bounds
        // The tagged box is the meter with its padding: the card's width, 12 under the bar.
        assertDp("meter box", 18.dp, meter.bottom - meter.top)
        val fill = rule.node(AgentBillingTags.METER_FILL).bounds
        assertDp("bar height", 6.dp, fill.bottom - fill.top)
        assertDp("bar top", 0.dp, fill.top - meter.top)
        assertDp("bar start", 16.dp, fill.left - card.left)
        val track = (card.right - card.left) - 32.dp
        assertDp("fill", track * (1550f / 20000f), fill.right - fill.left)
    }

    @Test
    fun withoutACardCreditIsStillBoughtAndThePortalWaitsForSomething() {
        show(BillingState.Ready(account.copy(paymentMethod = null, pendingTopUps = emptyList()), emptyList(), null))
        rule.onNode(hasTestTag(AgentBillingTags.METHOD) and hasAnyDescendant(hasText("Nothing on file yet")), useUnmergedTree = true).assertExists()
        rule.onNode(hasTestTag(AgentBillingTags.SETUP) and hasAnyDescendant(hasText("Add card")), useUnmergedTree = true).assertExists()
        rule.node(AgentBillingTags.preset(1000)).assertExists()
        rule.node(AgentBillingTags.PORTAL).assertDoesNotExist()
        rule.node(AgentBillingTags.NOTHING_YET).assertExists()
    }

    @Test
    fun paymentsOffShowTheBalanceReadOnly() {
        show(BillingState.Ready(account.copy(enabled = false, mode = null), ledger, null))
        rule.node(AgentBillingTags.UNAVAILABLE).assertExists()
        rule.node(AgentBillingTags.BALANCE).assertExists()
        rule.node(AgentBillingTags.preset(2500)).assertDoesNotExist()
        rule.node(AgentBillingTags.SETUP).assertDoesNotExist()
        rule.node(AgentBillingTags.PORTAL).assertDoesNotExist()
        rule.node(AgentBillingTags.TEST_MODE).assertDoesNotExist()
        rule.node(AgentBillingTags.entry("e1")).assertExists()
    }

    @Test
    fun whileStripeIsAskedForNothingElseCanBe() {
        show(BillingState.Ready(account, ledger, null), busy = BillingBusy.Setup)
        rule.onNode(hasTestTag(AgentBillingTags.preset(2500)), useUnmergedTree = false).assertIsNotEnabled()
    }

    /** The row is in Server, last, and only where `GET /v0/payments` answered. */
    @Test
    fun billingIsListedOnlyWhereThePaymentsAnswer() {
        var opened = 0
        var billing by androidx.compose.runtime.mutableStateOf(true)
        rule.setHappyContent {
            AgentConnectionSettingsScreen(
                profile = SettingsProfile("agent-connection-1", "Studio", "Connected"),
                accounts = SettingsFixtures.accounts,
                actions = AgentSettingsActions(onAgents = {}, onUsage = {}, onMembers = {}, onBilling = if (billing) ({ opened++ }) else null),
                about = AboutInfo("1.8.0 (412)"),
            )
        }
        rule.onNode(hasTestTag(com.slopus.happy.ui.components.ItemGroupTags.CARD) and hasAnyDescendant(hasTestTag(CloudTags.MEMBERS)) and hasAnyDescendant(hasTestTag(AgentBillingTags.ROW)), useUnmergedTree = true).assertExists()
        rule.onNode(hasTestTag(AgentBillingTags.ROW) and hasAnyDescendant(hasText("Billing")), useUnmergedTree = true).assertExists()
        rule.node(AgentBillingTags.ROW).performScrollTo().performClick()
        assertEquals(1, opened)
        billing = false
        rule.onNode(hasTestTag(AgentBillingTags.ROW), useUnmergedTree = true).assertDoesNotExist()
    }
}
