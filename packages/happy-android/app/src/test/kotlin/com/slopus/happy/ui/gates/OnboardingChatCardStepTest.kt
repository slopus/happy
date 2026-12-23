package com.slopus.happy.ui.gates

import android.app.Application
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.navigation.NavHostController
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.AppGraph
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.CloudWire
import com.slopus.happy.agent.FakeAgent
import com.slopus.happy.agent.Wire
import com.slopus.happy.connection.CloudAccountState
import com.slopus.happy.connection.CloudProvider
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.connection.jwt
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.HappyApp
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.browser.StripePage
import com.slopus.happy.ui.connection.CloudRoute
import com.slopus.happy.ui.connection.SetupStepCardTags
import com.slopus.happy.ui.connection.offlineTransport
import com.slopus.happy.ui.connection.tenantOrigin
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonObject
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.util.concurrent.CopyOnWriteArrayList

/**
 * Add a card in Happy Cloud's onboarding chat, whole: Stripe's page opened from the card holds nothing. It can be
 * opened again, or the step skipped, at any time, and only the server's word that a card is on file turns the card
 * done (Kirill, 2026-12-22). GitHub's sign-in goes the same way, from the chat's card and from the step's own screen:
 * its page is asked to come back to the app, and only the server says it is connected. The real app, with only HTTP
 * and the server's transport answering as happy-cluster does.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class OnboardingChatCardStepTest {
    @get:Rule val rule = createAndroidComposeRule<androidx.activity.ComponentActivity>()
    private val asked = CopyOnWriteArrayList<String>()
    private val calls = CopyOnWriteArrayList<String>()
    private val tenant = FakeAgent((AgentClient.json.parseToJsonElement(CloudWire.BOOTSTRAP.replace("\"${Wire.USER}\"", "\"sam\"")) as JsonObject), name = "Acme")

    /** The server has a card on file. */
    @Volatile private var onFile = false

    /** The step is GitHub's sign-in instead, and whether the server has it connected. */
    private var github = false
    @Volatile private var linked = false
    private val connects = CopyOnWriteArrayList<String>()

    private val setups get() = calls.count { it == "POST /v0/payments/setup" }

    private val acme = object : Transport by tenant {
        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
            fun ok(text: String) = TransportResponse(200, mapOf("content-type" to "application/json"), text.toByteArray())
            calls += "$method $path"
            return when (path) {
                "/v0/health" -> ok("""{"ready":true,"version":{"protocol":30,"daemon":"1.0"},"capabilities":{"pluginConnectMobile":true}}""")
                "/v0/onboarding" -> if (github) ok(
                    """{"finished":false,"blocking":[],"gates":[{"id":"plugins","scope":"server","requirement":"optional",
                        "status":"${if (linked) "done" else "open"}","blocking":false,"canComplete":true,
                        "data":{"required":[],"plugins":[{"id":"github","name":"GitHub","required":false,"active":$linked}]}}]}""",
                ) else ok(
                    """{"finished":false,"blocking":[],"gates":[{"id":"paymentMethod","scope":"server","requirement":"optional",
                        "status":"${if (onFile) "done" else "open"}","blocking":false,"canComplete":true,"data":{"hasPaymentMethod":$onFile}}]}""",
                )
                "/v0/payments/setup" -> ok("""{"url":"https://checkout.stripe.com/c/$setups"}""")
                "/v0/payments/sync" -> ok("{}")
                "/v0/plugins" -> ok("""{"plugins":[{"id":"github","name":"GitHub","auth":{"required":true,"methods":[{"id":"install","label":"Install","type":"oauth"}]}}]}""")
                "/v0/plugins/installations" -> ok("""{"canManage":true,"installations":[{"id":"i1","plugin":"github","pluginName":"GitHub","ordinal":1,"status":"${if (linked) "active" else "not_configured"}","available":true}]}""")
                "/v0/plugins/installations/i1/connect" -> {
                    connects += String(body!!)
                    ok("""{"authorizeUrl":"https://github.com/apps/happy/installations/new?state=s"}""")
                }
                else -> tenant.request(method, path, credential, body, headers, category)
            }
        }
    }

    private val server = """{"id":"s1","name":"tmp-1","url":"${tenantOrigin.value}/","onboarding_chat_open":true}"""
    private val chat get() = if (github) """{"status":"waiting","items":[
        {"id":"a1","role":"agent","text":"Connect GitHub.","created_at":"2026-12-21T00:00:00Z","offers_step":"plugins","offers_focus":"github"}],
        "cursor":"c1","awaiting":"a1","input":{"kind":"step","step":"plugins","focus":"github"},"server":$server}""" else """{"status":"waiting","items":[
        {"id":"a1","role":"agent","text":"Add a card.","created_at":"2026-12-21T00:00:00Z","offers_step":"paymentMethod"}],
        "cursor":"c1","awaiting":"a1","input":{"kind":"step","step":"paymentMethod"},"server":$server}"""

    private val http = OkHttpClient.Builder().addInterceptor { chain ->
        val request = chain.request()
        val path = request.url.encodedPath
        asked += "${request.method} $path"
        val body = when {
            path == "/token" -> """{"id_token":"${jwt("happy", tag = "id1")}","expires_in":300}"""
            path == "/v1/session" -> """{"access_token":"${jwt(HappyCloud.api!!.value, tag = "a1")}","refresh_token":"r1","expires_in":3600}"""
            path == "/v1/me" -> """{"account":{"id":"sam","name":"Sam","email":"sam@example.com"}}"""
            path == "/v1/servers" -> """{"servers":[$server],"onboarding_chat":true}"""
            path.startsWith("/v1/servers/s1/onboarding-chat") -> chat.also { if (request.url.queryParameter("wait") != "0") Thread.sleep(20) }
            path == "/v1/servers/s1/token" -> """{"access_token":"${jwt(tenantOrigin.value, tag = "sam")}","token_type":"Bearer","expires_in":3600,"refresh_token":"s-refresh"}"""
            path == "/v0/authentication" -> """{"authenticated":true,"userId":"sam"}"""
            path == "/v0/server/access" -> """{"access":"active"}"""
            else -> "{}"
        }
        Response.Builder().request(request).protocol(Protocol.HTTP_1_1).code(200).message("test")
            .header("Content-Type", "application/json").body(body.toResponseBody()).build()
    }.build()

    private val graph = AppGraph(
        ApplicationProvider.getApplicationContext(), "android/test", "http://127.0.0.1:9", SoftwareKeys(), databaseName = null,
        cloudHttp = http, agentTransport = { if (it.oauth == null) offlineTransport else acme },
    )
    private var nav: NavHostController? = null

    @After fun leaveStripe() = StripePage.back()

    private fun ready(tag: String, text: String) = rule.onAllNodes(hasTestTag(tag) and androidx.compose.ui.test.isEnabled(), useUnmergedTree = false)
        .fetchSemanticsNodes().isNotEmpty() && rule.onAllNodes(hasText(text)).fetchSemanticsNodes().isNotEmpty()

    /** Frames until [done]; the test's clock moves far less than the two minutes the card once held. */
    private fun frames(what: String, limit: Int = 1500, done: () -> Boolean) {
        repeat(limit) {
            rule.waitForIdle()
            if (done()) return
            rule.mainClock.advanceTimeByFrame()
            Thread.sleep(2)
        }
        error("$what: not reached. Server ${calls.distinct()}; api ${asked.distinct()}")
    }

    private fun atTheCard(primary: String = "Add a card") {
        graph.setForeground(true)
        repeat(8) { tenant.frames.trySend(Wire.hello("c$it")) }
        val account = graph.cloudAccount!!
        val page = account.browserUrl(CloudProvider.GitHub).toHttpUrl()
        graph.oauthCallback("happy://oauth/callback?code=c1&state=${page.queryParameter("state")}")
        runBlocking { withTimeout(5_000) { account.state.first { it == CloudAccountState.SignedIn } } }
        rule.mainClock.autoAdvance = false
        rule.setContent { HappyApp(graph, onNavigationReady = { nav = it }) }
        rule.waitForIdle()
        rule.runOnUiThread { nav!!.navigate(CloudRoute) }
        frames("the card's Add a card") { "GET /v0/onboarding" in calls && ready(SetupStepCardTags.PRIMARY, primary) }
        rule.mainClock.advanceTimeBy(3_000)
        rule.waitForIdle()
    }

    private fun openStripe(time: Int) {
        rule.onNode(hasTestTag(SetupStepCardTags.PRIMARY)).performScrollTo().performClick()
        frames("Stripe's page opened, time $time") { setups == time && StripePage.showing.value }
        assertEquals("https://checkout.stripe.com/c/$time", nextPage())
        frames("the card the person's again") { ready(SetupStepCardTags.PRIMARY, "Add a card") && ready(SetupStepCardTags.SECONDARY, "Skip") }
    }

    /** The page the app opened last. */
    private fun nextPage(): String? {
        val app = shadowOf(ApplicationProvider.getApplicationContext<Application>())
        return generateSequence { app.nextStartedActivity }.mapNotNull { it.dataString }.lastOrNull()
    }

    @Test
    fun stripeOpensAgainAndTheStepCanStillBeSkipped() {
        atTheCard()
        openStripe(1)
        // Closed with no card: nothing to wait out, a page of its own each time.
        rule.runOnIdle { StripePage.back() }
        openStripe(2)
        rule.runOnIdle { StripePage.back() }
        rule.onNode(hasTestTag(SetupStepCardTags.PRIMARY)).assertIsEnabled()
        rule.onNode(hasTestTag(SetupStepCardTags.SECONDARY)).performScrollTo().performClick()
        frames("the step skipped") { asked.any { it.startsWith("POST /v1/servers/s1/onboarding-chat") } }
    }

    @Test
    fun onlyACardOnFileTurnsTheCardDone() {
        atTheCard()
        openStripe(1)
        rule.runOnIdle { StripePage.back() }
        assertTrue(rule.onAllNodes(hasTestTag(SetupStepCardTags.RESULT), useUnmergedTree = true).fetchSemanticsNodes().isEmpty())
        // Linked meanwhile, on this phone or anywhere: the server's word alone changes the card.
        onFile = true
        tenant.frames.trySend(Wire.frame("c9", "onboarding.updated", JsonObject(emptyMap())))
        frames("the card done") { rule.onAllNodes(hasTestTag(SetupStepCardTags.RESULT), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
    }

    private val done get() = rule.onAllNodes(hasTestTag(SetupStepCardTags.RESULT), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    @Test
    fun gitHubsPageIsAskedToComeBackAndOnlyTheServerTurnsTheCardDone() {
        github = true
        atTheCard("Connect GitHub")
        rule.onNode(hasTestTag(SetupStepCardTags.PRIMARY)).performScrollTo().performClick()
        var page: String? = null
        frames("GitHub's page opened") { page = nextPage() ?: page; page != null }
        assertEquals("https://github.com/apps/happy/installations/new?state=s", page)
        assertEquals(listOf("""{"method":"install","finish":"mobile"}"""), connects)
        // Back with nothing connected, whatever the link says.
        val reads = calls.count { it == "GET /v0/onboarding" }
        rule.mainClock.advanceTimeBy(1_000)
        assertTrue(!done)
        // Connected: the link that closes GitHub's page says nothing; the gates read again as the page resumes do.
        linked = true
        behindAndBack()
        frames("the card done") { done }
        assertTrue(calls.count { it == "GET /v0/onboarding" } > reads)
    }

    @Test
    fun theStepsOwnScreenConnectsGitHubTheSameWay() {
        github = true
        atTheCard("Connect GitHub")
        rule.runOnUiThread { nav!!.navigate(CloudOnboardingRoute(graph.agentConnections.accounts.value.single().id)) }
        val connect = hasTestTag(OnboardingStepTags.plugin("github"))
        frames("the step's GitHub card") { rule.onAllNodes(connect and androidx.compose.ui.test.isEnabled()).fetchSemanticsNodes().isNotEmpty() && "GET /v0/plugins/installations" in calls }
        rule.mainClock.advanceTimeBy(1_000)
        rule.onNode(connect).performScrollTo().performClick()
        frames("GitHub's page opened") { nextPage() != null }
        assertEquals(listOf("""{"method":"install","finish":"mobile"}"""), connects)
        linked = true
        behindAndBack()
        frames("GitHub connected") { rule.onAllNodes(hasTestTag(OnboardingStepTags.GITHUB_CONNECTED), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
    }

    /** The app behind the browser, then in front again, as the return link brings it. */
    private fun behindAndBack() {
        rule.activityRule.scenario.moveToState(androidx.lifecycle.Lifecycle.State.CREATED)
        rule.activityRule.scenario.moveToState(androidx.lifecycle.Lifecycle.State.RESUMED)
    }
}
