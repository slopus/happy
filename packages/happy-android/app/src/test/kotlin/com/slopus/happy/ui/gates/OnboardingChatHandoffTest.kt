package com.slopus.happy.ui.gates

import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.performClick
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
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
import com.slopus.happy.ui.connection.OnboardingChatTags
import com.slopus.happy.ui.connection.offlineTransport
import com.slopus.happy.ui.connection.tenantOrigin
import com.slopus.happy.ui.conversation.ConversationRoute
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonObject
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.time.Duration
import java.util.concurrent.CopyOnWriteArrayList

/**
 * The end of Happy Cloud's onboarding chat, whole: the account signed in, its chat on screen (the phone signed in to
 * its server meanwhile, for the setup steps), Complete, the server opened, and the person's Chief of Staff in front
 * with its first prompt sent. Nothing typed or tapped after Complete. The real app, with only HTTP and the server's
 * transport answering as happy-cluster does: the chat's end finishes onboarding there and sends no first prompt.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class OnboardingChatHandoffTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val asked = CopyOnWriteArrayList<String>()
    private val tenant = FakeAgent((AgentClient.json.parseToJsonElement(CloudWire.BOOTSTRAP.replace("\"${Wire.USER}\"", "\"sam\"")) as JsonObject), name = "Acme")
    private val calls = CopyOnWriteArrayList<String>()
    /** The chat is over: Complete taken here, or on another device. */
    @Volatile private var over = false
    @Volatile private var started = false
    /** Complete answers 503. */
    @Volatile private var down = false

    private fun onboarding() = """{"finished":$over,"blocking":[],"gates":${if (over) "[]" else TEAMMATES},
        "steps":{"chiefOfStaff":{"agentId":"ab","canTalk":true,"started":$started}},
        "desktopHandoff":{"state":"${if (over) "complete" else "none"}","required":false,"desktop":true,"sessionBinding":"${"a".repeat(43)}"}}"""

    private val acme = object : Transport by tenant {
        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
            fun ok(text: String) = TransportResponse(200, mapOf("content-type" to "application/json"), text.toByteArray())
            calls += "$method $path"
            return when (path) {
                "/v0/onboarding" -> ok(onboarding())
                "/v0/onboarding/chief/start" -> {
                    started = true
                    ok("""{"agentId":"ab","messageId":"m1","started":true}""")
                }
                else -> tenant.request(method, path, credential, body, headers, category)
            }
        }
    }

    private fun server() = """{"id":"s1","name":"${if (over) "acme" else "tmp-1"}","url":"${tenantOrigin.value}/","onboarding_chat_open":${!over}}"""
    @Volatile private var desktop = false
    private fun chat() = """{"continue_on_desktop":$desktop,"status":"${if (over) "completed" else "completable"}","items":[
        {"id":"a1","role":"agent","text":"Bring your team.","created_at":"2026-12-21T00:00:00Z","offers_step":"teammates"},
        {"id":"u1","role":"user","text":"","created_at":"2026-12-21T00:00:01Z","reply_to":"a1","step":{"id":"teammates","outcome":"skipped"}},
        {"id":"a2","role":"agent","text":"You're all set.","created_at":"2026-12-21T00:00:02Z"}],
        "cursor":"${if (over) "c2" else "c1"}","awaiting":null,"input":{"kind":"none"},"server":${server()}}"""

    private val http = OkHttpClient.Builder().addInterceptor { chain ->
        val request = chain.request()
        val path = request.url.encodedPath
        asked += "${request.method} $path"
        val body = when (path) {
            "/token" -> """{"id_token":"${jwt("happy", tag = "id1")}","expires_in":300}"""
            "/v1/session" -> """{"access_token":"${jwt(HappyCloud.api!!.value, tag = "a1")}","refresh_token":"r1","expires_in":3600}"""
            "/v1/me" -> """{"account":{"id":"sam","name":"Sam","email":"sam@example.com"}}"""
            "/v1/servers" -> """{"account":{"id":"sam"},"servers":[${server()}],"onboarding_chat":true}"""
            "/v1/servers/s1/onboarding-chat" -> chat().also { if (over || request.url.queryParameter("wait") != "0") Thread.sleep(20) }
            "/v1/servers/s1/onboarding-chat/complete" -> if (down) "{}" else {
                over = true
                """{"server":${server()}}"""
            }
            "/v1/servers/s1/token" -> """{"access_token":"${jwt(tenantOrigin.value, tag = "sam")}","token_type":"Bearer","expires_in":3600,"refresh_token":"s-refresh"}"""
            "/v0/authentication" -> """{"authenticated":true,"userId":"sam"}"""
            "/v0/server/access" -> """{"access":"active"}"""
            // As the sign-in reads it: the same answer the server gives its open connection.
            "/v0/onboarding" -> onboarding()
            else -> "{}"
        }
        Response.Builder().request(request).protocol(Protocol.HTTP_1_1).code(if (down && path.endsWith("/complete")) 503 else 200).message("test")
            .header("Content-Type", "application/json").body(body.toResponseBody()).build()
    }.build()

    private val graph = AppGraph(
        ApplicationProvider.getApplicationContext(), "android/test", "http://127.0.0.1:9", SoftwareKeys(), databaseName = null,
        cloudHttp = http, agentTransport = { if (it.oauth == null) offlineTransport else acme },
    )
    private var nav: NavHostController? = null

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
    private val top get() = nav?.currentBackStackEntry
    private val inTheChief get() = top?.destination?.hasRoute<ConversationRoute>() == true

    private fun frames(what: String, limit: Int = 1500, each: () -> Unit = {}, done: () -> Boolean) {
        repeat(limit) {
            rule.waitForIdle()
            each()
            if (done()) return
            // A frame takes a frame's time, as on a phone. Any faster and the app's own limits, on this clock, run out
            // while the servers' answers are still on their way on the real one.
            val next = System.nanoTime() + 16_000_000
            rule.mainClock.advanceTimeByFrame()
            Thread.sleep(((next - System.nanoTime()) / 1_000_000).coerceAtLeast(1))
        }
        val flow = graph.openAgentId.value?.let { graph.agentSessions.running(it)?.onboarding?.flow?.value }
        error("$what: not reached. On ${top?.destination?.route}; open ${graph.openAgentId.value}; $flow; server ${calls.filter { "onboarding" in it }.distinct()}; api ${asked.distinct()}")
    }

    /** The account signed in and its chat, at its last message, on screen; the phone signed in to its server behind it. */
    private fun atTheChatsEnd() {
        graph.setForeground(true)
        repeat(8) { tenant.frames.trySend(Wire.hello("c$it")) }
        val account = graph.cloudAccount!!
        val page = account.browserUrl(CloudProvider.GitHub).toHttpUrl()
        graph.oauthCallback("happy://oauth/callback?code=c1&state=${page.queryParameter("state")}")
        runBlocking { withTimeout(5_000) { account.state.first { it == CloudAccountState.SignedIn } } }
        runBlocking { graph.land() }
        rule.mainClock.autoAdvance = false
        rule.setContent { HappyApp(graph, onNavigationReady = { nav = it }) }
        val row = com.slopus.happy.ui.connection.CloudTags.server("tmp-1")
        frames("the server with an open chat") { top?.destination?.hasRoute<com.slopus.happy.ui.start.ServersRoute>() == true && exists(row) }
        rule.mainClock.advanceTimeBy(1_000)
        rule.onNode(hasTestTag(row), useUnmergedTree = true).performClick()
        if (desktop) {
            frames("Continue setup on your computer", each = {
                assertFalse("the phone offered to complete computer setup", exists(OnboardingChatTags.COMPLETE))
            }) { exists(com.slopus.happy.ui.connection.SetupWaitTags.WAITING) }
            return
        }
        frames("the chat's Complete") { exists(OnboardingChatTags.COMPLETE) }
        frames("signed in to its server behind the chat") { "GET /v0/onboarding" in calls }
    }

    private fun theChiefOfStaffOpensAndStarts() {
        frames("the Chief of Staff's conversation", each = {
            assertFalse("Meet your Chief of Staff showed", exists(CloudOnboardingTags.screen(INTRO_PAGE)))
        }) { inTheChief }
        assertEquals("ab", top!!.toRoute<ConversationRoute>().agentId)
        assertEquals("its first prompt, sent once", 1, calls.count { it == "POST /v0/onboarding/chief/start" })
        frames("the cover gone") { !exists(CloudOnboardingTags.COVER) }
        assertEquals(true, inTheChief)
    }

    @Test
    fun completeOpensTheChiefOfStaffAndStartsIt() {
        atTheChatsEnd()
        // Faded in and at rest, as a person finds it.
        rule.mainClock.advanceTimeBy(3_000)
        rule.waitForIdle()
        rule.onNode(hasTestTag(OnboardingChatTags.COMPLETE)).performClick()
        frames("Complete taken") { asked.any { it.endsWith("onboarding-chat/complete") } }
        theChiefOfStaffOpensAndStarts()
    }

    /**
     * The account's only server, its Complete never taken: said after a while, and Back then leaves without signing
     * out. Opened again it is the same chat, whose Complete goes on as ever.
     */
    @Test
    fun aCompleteThatNeverGoesThroughCanBeLeftAndTakenUpAgain() {
        atTheChatsEnd()
        rule.mainClock.advanceTimeBy(3_000)
        rule.waitForIdle()
        down = true
        rule.onNode(hasTestTag(OnboardingChatTags.COMPLETE)).performClick()
        frames("Complete refused for now") { asked.any { it.endsWith("onboarding-chat/complete") } }
        assertFalse(exists(OnboardingChatTags.PROBLEM))
        fun back() = rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }
        back()
        rule.waitForIdle()
        assertEquals("still completing: Back does nothing", true, top?.destination?.hasRoute<com.slopus.happy.ui.connection.CloudSetupRoute>())
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(31))
        frames("Complete's failure") { exists(OnboardingChatTags.PROBLEM) }
        back()
        frames("the chat left") { exists("cloud.row.sam.s1") && !exists(OnboardingChatTags.COMPLETE) }
        assertEquals(CloudAccountState.SignedIn, graph.cloudAccount!!.state.value)

        down = false
        rule.onNode(hasTestTag(com.slopus.happy.ui.connection.CloudTags.server("tmp-1")), useUnmergedTree = true).performClick()
        frames("the same chat again") { exists(OnboardingChatTags.COMPLETE) }
        assertFalse(exists(OnboardingChatTags.PROBLEM))
        rule.mainClock.advanceTimeBy(3_000)
        rule.waitForIdle()
        rule.onNode(hasTestTag(OnboardingChatTags.COMPLETE)).performClick()
        theChiefOfStaffOpensAndStarts()
    }

    /** Completed on the person's computer while this phone shows the chat: it goes on here just the same. */
    @Test
    fun aChatCompletedOnAnotherDeviceOpensTheChiefOfStaffAndStartsIt() {
        atTheChatsEnd()
        over = true
        theChiefOfStaffOpensAndStarts()
        assertFalse(asked.any { it.endsWith("onboarding-chat/complete") })
    }

    @Test
    fun companionReadsUntilDesktopCompletesWithoutOfferingActions() {
        desktop = true
        atTheChatsEnd()
        assertFalse(exists(com.slopus.happy.ui.connection.SetupWaitTags.OPEN))
        over = true
        theChiefOfStaffOpensAndStarts()
        assertFalse(asked.any { it.startsWith("POST ") && "onboarding-chat" in it })
    }

    private companion object {
        const val TEAMMATES = """[{"id":"teammates","scope":"server","requirement":"optional","status":"open","blocking":false,"canComplete":true,"data":{}}]"""
    }
}
