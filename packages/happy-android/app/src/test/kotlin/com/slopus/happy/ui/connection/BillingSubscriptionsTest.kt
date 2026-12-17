package com.slopus.happy.ui.connection

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasAnyDescendant
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.navigation.NavHostController
import androidx.navigation.compose.rememberNavController
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.AppGraph
import com.slopus.happy.agent.FakeAgent
import com.slopus.happy.agent.BillingState
import com.slopus.happy.agent.Money
import com.slopus.happy.agent.PaymentsAccount
import com.slopus.happy.agent.ServerSubscription
import com.slopus.happy.agent.ServerSubscription.Action
import com.slopus.happy.agent.SubscriptionChange
import com.slopus.happy.agent.SubscriptionFeedback
import com.slopus.happy.agent.SubscriptionFixtures
import com.slopus.happy.agent.SubscriptionList
import com.slopus.happy.connection.AgentConnectionCredentials
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.NavMotion
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.RetainedNavHost
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.util.Locale

@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BillingSubscriptionsTest {
    @get:Rule val rule = createComposeRule()
    private val rows = SubscriptionFixtures.rows
    private val ready = BillingState.Ready(
        account = PaymentsAccount.parse(JsonObject(emptyMap())).copy(available = Money(83, "usd")),
        ledger = emptyList(), nextCursor = null, subscriptions = SubscriptionList.Available(rows),
    )
    private var state by mutableStateOf<BillingState>(ready)
    private var selected by mutableStateOf<String?>(null)
    private val changes = mutableListOf<SubscriptionChange>()
    private var refreshes = 0

    private fun show(row: ServerSubscription? = null, fontScale: Float = 1f) {
        selected = row?.id
        rule.setHappyContent {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, fontScale)) {
                AgentBillingScreen(
                    state, BillingActions(onSubscription = { selected = it }, onChange = changes::add, onRetry = { refreshes++ }),
                    locale = Locale.US, subscriptionId = selected,
                )
            }
        }
    }

    private fun text(value: String) = rule.onNodeWithText(value, substring = true, useUnmergedTree = true)
    private fun action(action: Action) = rule.node(SubscriptionTags.action(action))
    private fun open(action: Action) = action(action).performScrollTo().performClick()
    private fun confirm() = rule.node(SubscriptionTags.CONFIRM).performClick()
    private fun assertReadOnly() = Action.entries.forEach { action(it).assertDoesNotExist() }

    @OptIn(ExperimentalTestApi::class)
    @Test
    fun retainedNavigationReadsOnFocusAndAnAccountSwitchDropsTheConfirmation() {
        val backend = FakeAgent()
        val path = "/v0/payments/subscriptions"
        backend.resources["/v0/payments"] = JsonObject(emptyMap())
        backend.resources["/v0/payments/ledger?limit=50"] = JsonObject(emptyMap())
        backend.resources[path] = SubscriptionFixtures.get
        val graph = AppGraph(
            ApplicationProvider.getApplicationContext(), "android/test", "http://127.0.0.1:9", SoftwareKeys(), databaseName = null,
            agentTransport = { backend },
        )
        fun add(name: String) = runBlocking {
            graph.agentConnections.add(AgentConnectionCredentials("127.0.0.1", 9, name, "token"), name).id
        }
        val first = add("first")
        val other = add("other")
        runBlocking { graph.open(first).join() }
        lateinit var nav: NavHostController
        rule.setHappyContent {
            nav = rememberNavController()
            RetainedNavHost(nav, AgentBillingRoute(first), NavMotion.None) { agentSettingsPages(graph, nav) }
        }
        fun count() = backend.calls.count { it == "GET $path" }
        rule.waitUntilAtLeastOneExists(hasTestTag(SubscriptionTags.ROW), 10_000)
        val initialReads = count()
        text(rows.first().label).performScrollTo().performClick()
        rule.waitUntilAtLeastOneExists(hasTestTag(SubscriptionTags.IDENTITY), 10_000)
        rule.waitUntil(10_000) { count() > initialReads }
        val detailReads = count()
        rule.runOnIdle { nav.popBackStack() }
        rule.waitUntil(10_000) { count() > detailReads }
        text(rows.first().label).performScrollTo().performClick()
        rule.waitUntilAtLeastOneExists(hasTestTag(SubscriptionTags.IDENTITY), 10_000)
        open(Action.Cancel)
        rule.node(SubscriptionTags.CONFIRM).assertExists()
        runBlocking { graph.open(other).join() }
        rule.waitUntilAtLeastOneExists(hasTestTag(AgentBillingTags.REFUSED), 10_000)
        rule.node(SubscriptionTags.CONFIRM).assertDoesNotExist()
        rule.node(SubscriptionTags.IDENTITY).assertDoesNotExist()
        assertTrue(backend.calls.none { it.startsWith("PUT") })
    }

    @Test
    fun listGroupsAllSevenRowsWithAccessibleActionsAndPushesTheRightIdentity() {
        show()
        rule.onAllNodesWithTag(SubscriptionTags.ROW, useUnmergedTree = true).assertCountEquals(7)
        val needs = text("NEEDS ATTENTION").bounds
        val active = text("SUBSCRIPTIONS").bounds
        val expired = text("EXPIRED").bounds
        assertTrue(needs.top < active.top && active.top < expired.top)
        val row = rule.onNode(hasTestTag(SubscriptionTags.ROW) and hasText(rows.first().label))
        row.assertHasClickAction().assert(SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Button))
            .assert(hasText("Happy Phone number", substring = true)).assert(hasText("$2.50/month", substring = true))
            .assert(hasText("Grace period ends", substring = true))
        val card = row.performScrollTo().bounds
        assertDp("card left inset and hairline", 16.dp + 1.dp / 3, card.left)
        assertTrue(card.height >= 56.dp)
        row.performClick()
        rule.node(SubscriptionTags.IDENTITY).assert(hasAnyDescendant(hasText(rows.first().label)))
        text("Not enough credit").assertExists()
        text("Next attempt").assertExists()
        text("$0.83 available").assertExists()
        text(requireNotNull(rows.first().notice)).assertExists()
        text("Add card").assertDoesNotExist()
        rule.node(SubscriptionTags.REFRESH).performScrollTo().performClick()
        assertEquals(1, refreshes)
        open(Action.Retry)
        text("schedule another renewal attempt").assertExists()
        assertTrue(changes.isEmpty())
        confirm()
        assertEquals(listOf(SubscriptionChange(rows.first(), Action.Retry)), changes)
    }

    @Test
    fun approvalShowsBothPricesAndRequiresMonthlyConsentBeforeAnImmediateCharge() {
        val mail = rows[2]
        show(mail)
        text("Previously approved at $1.25/month").assertExists()
        text("$1.50/month").assertExists()
        text("Grace period ends").assertExists()
        open(Action.Enable)
        text("$1.50 each month").assertExists()
        text("Happy credits until you cancel in Billing").assertExists()
        text("base rental only").assertExists()
        text("The first charge may happen immediately").assertExists()
        rule.node(SubscriptionTags.DISMISS).performClick()
        assertTrue(changes.isEmpty())
        open(Action.Enable)
        confirm()
        assertEquals(listOf(SubscriptionChange(mail, Action.Enable)), changes)
    }

    @Test
    fun stoppingAtTermEndAndLosingAnInboxNowAreDistinctAndChangesInvalidateConfirmation() {
        val phone = rows[3]
        show(phone)
        text("Renews ").assertExists()
        open(Action.Cancel)
        text("Service ends on").assertExists()
        text("permanently lose this phone number").assertExists()
        text("immediately").assertDoesNotExist()
        state = ready.copy(subscriptions = SubscriptionList.Available(listOf(phone.copy(version = phone.version + 1))))
        rule.node(SubscriptionTags.CONFIRM).assertDoesNotExist()
        assertTrue(changes.isEmpty())
        state = ready
        selected = rows[2].id
        open(Action.Cancel)
        text("Canceling ends it immediately").assertExists()
        text("permanently lose this inbox and its email").assertExists()
        confirm()
        assertEquals(listOf(SubscriptionChange(rows[2], Action.Cancel)), changes)
    }

    @Test
    fun pendingFailuresUnknownAndExpiredRowsNeverOfferAnUnsafeAction() {
        val mail = rows[4]
        show(mail)
        text("Resume automatic renewal").assertExists()
        state = ready.copy(pending = SubscriptionChange(mail, Action.Enable))
        action(Action.Enable).assertIsNotEnabled()
        state = ready.copy(feedback = SubscriptionFeedback(mail.id, SubscriptionFeedback.Result.Changed))
        text("Review the latest details").assertExists()
        state = ready.copy(subscriptions = SubscriptionList.Available(listOf(mail.copy(status = ServerSubscription.Status.Unknown))))
        assertReadOnly()
        selected = rows.last().id
        state = ready
        text("Expired ").assertExists()
        text("Previously approved at $1.50/month").assertExists()
        text(requireNotNull(rows.last().notice)).assertExists()
        assertReadOnly()
        state = ready.copy(subscriptions = SubscriptionList.Failed)
        text("Couldn’t refresh subscriptions").assertExists()
        assertReadOnly()
        state = BillingState.Refused
        rule.node(AgentBillingTags.REFUSED).assertExists()
        text(rows.last().label).assertDoesNotExist()
        assertReadOnly()
    }

    @Test
    fun largeTypeWrapsAndTheDialogActionsRemainReachable() {
        val row = rows[5]
        show(row, fontScale = 2f)
        val button = action(Action.Enable).performScrollTo().assertIsDisplayed().bounds
        assertTrue(button.height > 56.dp)
        open(Action.Enable)
        text("$2.50 each month").performScrollTo().assertIsDisplayed()
        rule.node(SubscriptionTags.DISMISS).assertIsDisplayed()
        rule.node(SubscriptionTags.CONFIRM).assertIsDisplayed()
        confirm()
        assertEquals(listOf(SubscriptionChange(row, Action.Enable)), changes)
    }
}
