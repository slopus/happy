package com.slopus.happy.ui.gates

import android.content.Intent
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.AppGraph
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.CloudWire
import com.slopus.happy.agent.FakeAgent
import com.slopus.happy.agent.Wire
import com.slopus.happy.connection.AccessToken
import com.slopus.happy.connection.ChatAttachment
import com.slopus.happy.connection.ChatAvatar
import com.slopus.happy.connection.ChatImage
import com.slopus.happy.connection.ChatInput
import com.slopus.happy.connection.ChatItem
import com.slopus.happy.connection.ChatRole
import com.slopus.happy.connection.ChatStatus
import com.slopus.happy.connection.CloudAccount
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.OAuthCredential
import com.slopus.happy.connection.jwt
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.connection.CloudSetupSteps
import com.slopus.happy.ui.connection.OnboardingChatScreen
import com.slopus.happy.ui.connection.OnboardingChatState
import com.slopus.happy.ui.connection.SetupStepCardTags
import com.slopus.happy.ui.connection.offlineTransport
import com.slopus.happy.ui.connection.phoneCloud
import com.slopus.happy.ui.connection.rememberCloudSetupSteps
import com.slopus.happy.ui.connection.tenantOrigin
import com.slopus.happy.ui.setHappyContent
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * The onboarding chat's Add a card and Add credit (Kirill, 2026-12-20: "add card is not clickable"), from the card's
 * button to Stripe's page: the real step host and gate page and navigation, with only the server's transport
 * replaced. The other steps' cards take their taps too.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class OnboardingChatPaymentCardsTest {
    @get:Rule val rule = createComposeRule()
    private val token = jwt(tenantOrigin.value, tag = "sam")
    private val tenant = FakeAgent((AgentClient.json.parseToJsonElement(CloudWire.BOOTSTRAP.replace("\"${Wire.USER}\"", "\"sam\"")) as JsonObject), name = "Acme")
    private val graph = AppGraph(
        ApplicationProvider.getApplicationContext(), "android/test", "http://127.0.0.1:9", SoftwareKeys(), databaseName = null,
        cloudHttp = phoneCloud(java.util.concurrent.CopyOnWriteArrayList()), agentTransport = { if (it.oauth == null) offlineTransport else tenant },
    )
    private val server = CloudServer("acme", "Acme", tenantOrigin.value, role = "owner")
    private var nav: NavHostController? = null
    private var host: CloudSetupSteps? = null

    init {
        fun gate(id: String, data: String = "{}") =
            """{"id":"$id","scope":"server","requirement":"optional","status":"open","blocking":false,"canComplete":true,"data":$data}"""
        val gates = listOf(
            gate("paymentMethod"),
            gate("payment", """{"amounts":[1000,2500],"currency":"usd"}"""),
            gate("inference"),
            gate("teammates"),
        )
        tenant.resources["/v0/onboarding"] = json("""{"finished":false,"gates":[${gates.joinToString(",")}]}""")
        tenant.resources["/v0/payments/setup"] = json("""{"url":"https://checkout.stripe.com/c/setup"}""")
        tenant.resources["/v0/payments/top-ups"] = json("""{"url":"https://checkout.stripe.com/c/pay"}""")
        tenant.resources["/v0/payments/sync"] = json("{}")
        tenant.resources["/v0/invites"] = json("""{"invite":{"id":"i1","link":"https://happy.engineering/i/x"}}""")
    }

    private fun json(text: String) = AgentClient.json.parseToJsonElement(text) as JsonObject

    /** Sam's phone signed in to `acme`, as the chat's lazy sign-in ([CloudSetupSteps.wake]) leaves it. */
    private fun signIn(): String {
        graph.setForeground(true)
        tenant.frames.trySend(Wire.hello("c0"))
        return runBlocking {
            graph.agentConnections.addServer(
                tenantOrigin,
                OAuthCredential("happy-accounts", CloudAccount.CLIENT_ID, "${HappyCloud.api!!.value}/token", "kept-refresh", "${tenantOrigin.value}/", "sam"),
                AccessToken(token, System.currentTimeMillis() + 3_600_000),
                "Acme",
            )
        }.id
    }

    private fun offer(id: String, step: String, words: String) = ChatItem(id, ChatRole.Agent, words, null, "t", offersStep = step)

    private val chat = OnboardingChatState(
        items = listOf(
            // With the terms under its words, as the v2 chat attaches them: nothing of them lies over the card.
            offer("a1", "paymentMethod", "Add a card for the free credit.").copy(
                attachments = listOf(ChatAttachment.Link("https://happy.engineering/terms", "Terms of service"), ChatAttachment.Image(ChatImage(url = "https://happy.engineering/card.png", media = null, width = 1200, height = 800))),
            ),
            offer("a2", "payment", "Or add credit now."),
            offer("a3", "inference", "Bring your AI."),
            offer("a4", "teammates", "Invite your team."),
        ),
        status = ChatStatus.Waiting, input = ChatInput.Step("teammates"), awaiting = "a4", steady = true, avatar = ChatAvatar.Founder,
    )

    private fun show(join: suspend () -> String?) = rule.setHappyContent {
        val nav = rememberNavController().also { nav = it }
        NavHost(nav, startDestination = "chat") {
            composable("chat") {
                val steps = rememberCloudSetupSteps(graph, nav, server, join).also { host = it }
                OnboardingChatScreen(chat, onSend = {}, onPick = {}, onComplete = {}, onRetry = {}, onBack = {}, steps = steps)
            }
            chatGateRoutes(graph, nav)
        }
    }

    private fun primary(item: String) = rule.onNode(hasTestTag(SetupStepCardTags.PRIMARY) and hasAnyAncestorTagged(SetupStepCardTags.card(item)), useUnmergedTree = true)

    private fun hasAnyAncestorTagged(tag: String) = androidx.compose.ui.test.hasAnyAncestor(hasTestTag(tag))

    private fun until(what: String, check: () -> Boolean) = try {
        rule.waitUntil(10_000) { check() }
    } catch (e: Throwable) {
        throw AssertionError("$what: ${tenant.calls.filter { "/v0/onboarding" in it || "/v0/payments" in it }} on ${nav?.currentBackStackEntry?.destination?.route}", e)
    }

    private fun stripeOpened(): String? {
        val started = shadowOf(ApplicationProvider.getApplicationContext<android.app.Application>()).nextStartedActivity ?: return null
        return started.data?.toString()?.takeIf { started.action == Intent.ACTION_VIEW }
    }

    private fun onGate(id: String) = nav?.currentBackStackEntry?.destination?.route?.contains("ChatGateRoute") == true &&
        rule.onAllNodes(hasTestTag(ChatGateTags.page(id)), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    @Test
    fun addACardAndAddCreditOpenStripesPagesFromTheChat() {
        val id = signIn()
        show { id }
        until("the cards act once the phone is in") { host?.acts?.value == true }
        rule.waitForIdle()
        // Add a card: the walk's own card step over the chat, and its Add card opens Stripe's setup page.
        primary("a1").assertIsEnabled().performScrollTo().performClick()
        until("the card step opens") { onGate("paymentMethod") }
        until("its Add card shows") { rule.onAllNodes(hasText("Add card"), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithText("Add card", useUnmergedTree = true).performClick()
        until("Stripe's setup page is asked for") { "POST /v0/payments/setup" in tenant.calls }
        rule.waitForIdle()
        assertEquals("https://checkout.stripe.com/c/setup", stripeOpened())
        // Back to the chat: Add credit, its step, and its Add $10 opens Stripe's page for that amount.
        rule.runOnUiThread { nav!!.popBackStack() }
        until("back on the chat") { nav?.currentBackStackEntry?.destination?.route == "chat" }
        primary("a2").assertIsEnabled().performScrollTo().performClick()
        until("the credit step opens") { onGate("payment") }
        until("its Add shows") { rule.onAllNodes(hasText("Add $", substring = true), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithText("Add $", substring = true, useUnmergedTree = true).performClick()
        until("Stripe's top-up page is asked for") { "POST /v0/payments/top-ups" in tenant.calls }
        rule.waitForIdle()
        assertEquals("https://checkout.stripe.com/c/pay", stripeOpened())
    }

    @Test
    fun theOtherStepsCardsTakeTheirTapsToo() {
        val id = signIn()
        show { id }
        until("the cards act once the phone is in") { host?.acts?.value == true }
        rule.waitForIdle()
        // Teammates: an invite is made for the share sheet.
        primary("a4").assertIsEnabled().performScrollTo().performClick()
        until("an invite is asked for") { "POST /v0/invites" in tenant.calls }
        // The AI step: ChatGPT's sheet.
        primary("a3").assertIsEnabled().performScrollTo().performClick()
        rule.waitForIdle()
        assertNotNull("the AI step's tap opens its sheet", host?.sheet)
    }

    @Test
    fun beforeThePhoneIsInTheCardsSpinAndAFailedSignInSaysSoWithTryAgain() {
        val id = signIn()
        var tries = 0
        show {
            tries++
            if (tries == 1) throw IllegalStateException("not yet") else id
        }
        // The first sign-in failed: the card says it couldn't connect, and its button is Try again.
        until("the card says it couldn't connect") { rule.onAllNodes(hasText("Couldn't connect"), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        primary("a1").assertIsEnabled()
        rule.onAllNodes(hasText("Try again"), useUnmergedTree = true).fetchSemanticsNodes().let { assertTrue("Try again on every card", it.size >= 4) }
        primary("a1").performClick()
        until("Try again signs in at once") { host?.acts?.value == true }
        rule.waitForIdle()
        assertEquals(2, tries)
        primary("a1").assertIsEnabled()
        rule.onAllNodes(hasText("Add a card"), useUnmergedTree = true).fetchSemanticsNodes().let { assertTrue(it.isNotEmpty()) }
    }

    @Test
    fun whileTheSignInGoesTheCardsSpin() {
        val id = signIn()
        val wait = kotlinx.coroutines.CompletableDeferred<Unit>()
        show {
            wait.await()
            id
        }
        rule.waitForIdle()
        primary("a1").assertIsNotEnabled()
        rule.onAllNodes(hasText("Connecting", substring = true), useUnmergedTree = true).fetchSemanticsNodes().let { assertTrue(it.isNotEmpty()) }
        wait.complete(Unit)
        until("the cards act once the phone is in") { host?.acts?.value == true }
        rule.waitForIdle()
        primary("a1").assertIsEnabled()
    }
}
