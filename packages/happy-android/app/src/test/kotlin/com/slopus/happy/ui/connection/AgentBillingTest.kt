package com.slopus.happy.ui.connection

import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertHasNoClickAction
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
import com.slopus.happy.agent.BillingAccess
import com.slopus.happy.agent.BillingState
import com.slopus.happy.agent.LedgerEntry
import com.slopus.happy.agent.LedgerPage
import com.slopus.happy.agent.Money
import com.slopus.happy.agent.PaymentsAccount
import com.slopus.happy.agent.PaymentsBackend
import com.slopus.happy.agent.PaymentsSource
import com.slopus.happy.agent.ServerPermissions
import com.slopus.happy.agent.SubscriptionChange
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
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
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
    fun moneyIsReadInTheCurrencysOwnUnits() {
        assertEquals("$48.80", Money(4880, "usd").text(Locale.US))
        assertEquals("\u2212$1.20", Money(-120, "usd").signed(Locale.US))
        assertEquals("+$25.00", Money(2500, "usd").signed(Locale.US))
        // Yen has no minor unit.
        assertEquals("500", Money(500, "jpy").text(Locale.JAPAN).filter(Char::isDigit))
    }

    /** A backend in memory: what it was asked, in order. */
    private class FakeBackend(var account: PaymentsAccount, var refuse: Exception? = null) : PaymentsBackend {
        override suspend fun subscriptions() = null
        override suspend fun change(change: SubscriptionChange) = error("No subscriptions")
        val asked = mutableListOf<String>()
        var pages = mapOf<String?, LedgerPage>()
        override suspend fun account(): PaymentsAccount {
            asked += "account"
            refuse?.let { throw it }
            return account
        }
        override suspend fun ledger(before: String?, limit: Int, currency: String) =
            (pages[before] ?: LedgerPage(emptyList(), null)).also { asked += "ledger $before" }
    }

    private fun <T> withSource(backend: FakeBackend, block: suspend (PaymentsSource, MutableSharedFlow<AgentEvent>) -> T): T = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
        try {
            val access = BillingAccess("a", MutableStateFlow("a"), MutableStateFlow(ServerPermissions.Ungated))
            block(PaymentsSource(backend, events, scope, access), events)
        } finally {
            scope.cancel()
        }
    }

    private suspend fun PaymentsSource.ready() = withTimeout(5_000) { state.first { it is BillingState.Ready } as BillingState.Ready }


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
    fun showOlderAddsTheNextPage() {
        val backend = FakeBackend(account)
        backend.pages = mapOf(
            null to LedgerPage(listOf(entry("e1", LedgerEntry.Kind.Charge, -120, 4880)), "c1"),
            "c1" to LedgerPage(listOf(entry("e1", LedgerEntry.Kind.Charge, -120, 4880), entry("e0", LedgerEntry.Kind.TopUp, 5000, 5000)), null),
        )
        withSource(backend) { source, _ ->
            assertEquals("c1", source.ready().nextCursor)
            source.more()
            val done = withTimeout(5_000) { source.state.first { (it as? BillingState.Ready)?.nextCursor == null } as BillingState.Ready }
            assertEquals(listOf("e1", "e0"), done.ledger.map { it.id })
            assertFalse(done.loadingMore)
        }
    }

    private fun show(state: BillingState, actions: BillingActions = BillingActions()) = rule.setHappyContent {
        AgentBillingScreen(state, actions, names = mapOf("u1" to TeamUser("u1", "Olga Petrova")), locale = Locale.US)
    }

    private val ledger = listOf(
        entry("e1", LedgerEntry.Kind.Charge, -120, 4880, "Agent work on deploy", LedgerEntry.Actor(LedgerEntry.ActorKind.Agent, "a1")),
        entry("e2", LedgerEntry.Kind.TopUp, 2500, 5000, actor = LedgerEntry.Actor(LedgerEntry.ActorKind.User, "u1")),
    )

    @Test
    fun theCardsSayWhereThingsStandAndOfferNothingToBuy() {
        var more = 0
        show(BillingState.Ready(account, ledger, nextCursor = "c"), actions = BillingActions(onMore = { more++ }))
        rule.onNode(hasTestTag(AgentBillingTags.BALANCE) and hasAnyDescendant(hasText("$48.80")), useUnmergedTree = true).assertExists()
        rule.onNode(hasTestTag(AgentBillingTags.BALANCE) and hasAnyDescendant(hasText("$45.30 available · $3.50 held for work under way")), useUnmergedTree = true).assertExists()
        rule.onNode(hasTestTag(AgentBillingTags.PENDING) and hasAnyDescendant(hasText("$25.00 on its way from Stripe")), useUnmergedTree = true).assertExists()
        rule.onNode(hasTestTag(AgentBillingTags.CAP) and hasAnyDescendant(hasText("$12.00 of $200.00 spent this month")), useUnmergedTree = true).assertExists()
        rule.onNode(hasTestTag(AgentBillingTags.entry("e1")) and hasAnyDescendant(hasText("Agent work on deploy")) and hasAnyDescendant(hasText("\u2212$1.20")), useUnmergedTree = true).assertExists()
        rule.onNode(hasTestTag(AgentBillingTags.entry("e2")) and hasAnyDescendant(hasText("Top-up")) and hasAnyDescendant(hasText("Balance $50.00")), useUnmergedTree = true).assertExists()
        rule.onNode(hasTestTag(AgentBillingTags.entry("e2")) and hasAnyDescendant(hasText("Olga Petrova", substring = true)), useUnmergedTree = true).assertExists()
        // Read only: the cap row opens nothing, and no row buys or manages anything.
        rule.onNode(hasTestTag(AgentBillingTags.CAP), useUnmergedTree = true).assertHasNoClickAction()
        for (words in listOf("Add credit", "Add card", "Replace card", "Billing history", "Stripe test card")) {
            rule.onNode(hasText(words, substring = true), useUnmergedTree = true).assertDoesNotExist()
        }
        rule.node(AgentBillingTags.MORE).performScrollTo().performClick()
        assertEquals(1, more)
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
