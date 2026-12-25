package com.slopus.happy.ui.gates

import android.content.Context
import android.graphics.Bitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavHostController
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.AppGraph
import com.slopus.happy.agent.FakePayments
import com.slopus.happy.connection.AccessToken
import com.slopus.happy.connection.CloudAccount
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.OAuthCredential
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.connection.jwt
import com.slopus.happy.share.ShareTeam
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.HappyApp
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.browser.StripePage
import com.slopus.happy.ui.connection.offlineTransport
import com.slopus.happy.ui.connection.phoneCloud
import com.slopus.happy.ui.connection.tenantOrigin
import com.slopus.happy.ui.conversation.ConversationRoute
import com.slopus.happy.ui.conversation.ConversationRowTags
import com.slopus.happy.ui.conversation.openConversation
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList

/**
 * A task out of Happy credits, through the whole app: the failed turn's card, Add credit, Stripe's page paid, and the
 * conversation again with Retry its button. Its server's onboarding is finished, with no `payment` gate. The real
 * navigation and services, with only the server's transport in memory.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AddCreditFlowTest {
    @get:Rule val rule = createComposeRule()
    private val payments = FakePayments(card = false)
    private val retried = CopyOnWriteArrayList<String>()
    @Volatile private var granted = """"content.write","payments.manage""""
    private val team = ShareTeam().apply {
        history["launch"] = """{"id":"r1","status":"failed","messages":[
            {"id":"u1","role":"user","createdAt":900,"content":[{"type":"text","text":"Plan the launch."}],"metadata":{},"status":"accepted","delivery":"queue","mode":{"providerId":"codex","modelId":"openai/gpt-6.2-sol","effort":"medium","serviceTier":null,"permissionMode":"auto"},"runId":null},
            {"id":"f1","role":"service","createdAt":1000,"content":[{"type":"text","text":"The team's Happy credits have run out. Add credit in Billing, then retry."}],"metadata":{},
             "failure":{"kind":"usage_limit","creditsSpent":true,"resetsAt":null,"message":"The team's Happy credits have run out. Add credit in Billing, then retry.",
             "provider":{"id":"happy-inference","type":"happy","vendorName":"Happy Inference","label":"Happy Inference"},"fallbackProviders":[]}}]}"""
    }
    private val server = object : Transport by team {
        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
            fun ok(text: String) = TransportResponse(200, mapOf("content-type" to "application/json"), text.toByteArray())
            return when {
                payments.answers(path) -> payments.request(method, path, credential, body, headers, category)
                path == "/v0/permissions" -> ok("""{"owner":false,"granted":[$granted],"teams":["members"],"permissions":[{"id":"content.write"},{"id":"payments.manage"}]}""")
                path.endsWith("/messages/f1/retry") -> ok("{}").also { retried += path }
                else -> team.request(method, path, credential, body, headers, category)
            }
        }
    }
    private val graph = AppGraph(
        ApplicationProvider.getApplicationContext<Context>(), "android/test", "http://127.0.0.1:9", SoftwareKeys(), databaseName = null,
        cloudHttp = phoneCloud(CopyOnWriteArrayList()), agentTransport = { if (it.oauth == null) offlineTransport else server },
    )
    private var nav: NavHostController? = null

    @After fun leaveStripe() = StripePage.back()

    private fun waitFor(what: String, check: () -> Boolean) = try {
        rule.waitUntil(20_000) { rule.waitForIdle(); check() }
    } catch (e: Throwable) {
        throw AssertionError("$what; at ${nav?.currentBackStackEntry?.destination?.route}; payments ${payments.calls}", e)
    }

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
    private fun shows(text: String) = rule.onAllNodes(hasText(text)).fetchSemanticsNodes().isNotEmpty()

    private fun shot(name: String) {
        val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)?.also { it.mkdirs() } ?: return
        repeat(20) { rule.waitForIdle(); Thread.sleep(40) }
        File(dir, "$name.png").outputStream().use { rule.onAllNodes(isRoot()).onFirst().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun openTheTask() {
        val connection = runBlocking {
            graph.agentConnections.addServer(
                tenantOrigin, OAuthCredential("happy-accounts", CloudAccount.CLIENT_ID, "${HappyCloud.api!!.value}/token", "kept-refresh", "${tenantOrigin.value}/", "sam"),
                AccessToken(jwt(tenantOrigin.value, tag = "sam"), System.currentTimeMillis() + 3_600_000), "Acme",
            ).id.also { assertTrue(graph.openSignedIn(it).await()) }
        }
        graph.setForeground(true)
        rule.setContent { HappyApp(graph, onNavigationReady = { nav = it }) }
        waitFor("home") { nav?.currentBackStackEntry?.destination?.hasRoute<HomeRoute>() == true }
        rule.runOnUiThread { nav!!.openConversation(connection, "launch") }
        waitFor("the failure card") { exists(ConversationRowTags.FAILURE) }
    }

    @Test fun creditIsAddedAndTheConversationIsBackWithRetry() {
        openTheTask()
        waitFor("Add credit") { exists(ConversationRowTags.FAILURE_ADD_CREDIT) }
        shot("chat-owner")
        rule.onNodeWithTag(ConversationRowTags.FAILURE_ADD_CREDIT).performClick()
        waitFor("the amounts") { nav!!.currentBackStackEntry!!.destination.hasRoute<TopUpRoute>() && shows("Add $10") }
        rule.onNodeWithText("Add $10").performClick()
        waitFor("Stripe's page") { StripePage.showing.value }
        assertTrue("no promotion read", payments.calls.none { "promotions" in it })
        // Paid there: the page over the app closes by itself once the server has it, or Stripe sends the person back.
        payments.pay()
        waitFor("the conversation again") { nav!!.currentBackStackEntry!!.destination.hasRoute<ConversationRoute>() && shows("Credit was added. Retry to keep going.") }
        assertTrue(!exists(ConversationRowTags.FAILURE_ADD_CREDIT))
        shot("chat-credit-added")
        rule.onNodeWithTag(ConversationRowTags.FAILURE_RETRY).performClick()
        waitFor("the retry") { retried.isNotEmpty() }
    }

    @Test fun aMemberWithoutThePermissionIsToldWhomToAsk() {
        granted = """"content.write""""
        openTheTask()
        waitFor("whom to ask") { shows("Your team’s Happy credits have run out. Ask a server owner to add credit.") }
        assertTrue(!exists(ConversationRowTags.FAILURE_ADD_CREDIT))
        assertTrue(exists(ConversationRowTags.FAILURE_RETRY))
        assertTrue("nothing asked of payments", payments.calls.isEmpty())
        shot("chat-member")
    }

    private val cap = "The team has reached its monthly spending cap. An owner can raise it in Happy Desktop."
    private val spent = "Your team’s Happy credits have run out. Add credit to keep going."

    private fun theCapIsSaid() {
        openTheTask()
        waitFor("the cap") { shows(cap) }
        assertTrue(!shows(spent))
        assertTrue(!exists(ConversationRowTags.FAILURE_ADD_CREDIT))
        assertTrue(exists(ConversationRowTags.FAILURE_RETRY))
    }

    /** The account read, then the card settled on what it said. */
    private fun creditIsOffered() {
        openTheTask()
        waitFor("the account read") { payments.count("GET /v0/payments") > 0 && exists(ConversationRowTags.FAILURE_ADD_CREDIT) }
        repeat(10) { rule.waitForIdle(); Thread.sleep(30) }
        assertTrue(shows(spent))
        assertTrue(!shows(cap))
        assertTrue(exists(ConversationRowTags.FAILURE_ADD_CREDIT))
    }

    @Test fun aReachedCapWithCreditLeftOffersNoCredit() {
        payments.available = 1240
        payments.capLeft = 0
        theCapIsSaid()
        shot("chat-capped")
        rule.onNodeWithTag(ConversationRowTags.FAILURE_RETRY).performClick()
        waitFor("the retry") { retried.isNotEmpty() }
    }

    /** Paying would leave the team blocked by its cap still. */
    @Test fun creditAndCapBothExhaustedSaysTheCap() {
        payments.available = 0
        payments.capLeft = 0
        theCapIsSaid()
    }

    @Test fun aCapWithRoomLeftOffersCredit() {
        payments.capLeft = 1
        creditIsOffered()
    }

    @Test fun noCapOffersCredit() = creditIsOffered()

    @Test fun anAccountThatCannotBeReadOffersCreditAsBefore() {
        payments.capLeft = 0
        payments.refusal = 500 to "internal"
        creditIsOffered()
    }
}
