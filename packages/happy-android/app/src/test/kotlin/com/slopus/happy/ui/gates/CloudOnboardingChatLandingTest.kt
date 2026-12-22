package com.slopus.happy.ui.gates

import android.graphics.Bitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onRoot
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
import com.slopus.happy.connection.AccessToken
import com.slopus.happy.connection.CloudAccount
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.OAuthCredential
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.connection.jwt
import com.slopus.happy.onboarding.Event
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.HappyApp
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.connection.AgentHomeTags
import com.slopus.happy.ui.connection.offlineTransport
import com.slopus.happy.ui.connection.phoneCloud
import com.slopus.happy.ui.connection.tenantOrigin
import com.slopus.happy.ui.conversation.ConversationRoute
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * A server opened from its onboarding chat's Complete (Kirill, 2026-12-19: "literally flickers to chief of staff
 * screen"; iOS OnboardingPresenter.chatted): the chat's gradient over home from the first frame, through the
 * gates' reads, the completion and the Chief of Staff's first prompt, until its conversation is under it. Never
 * home, never Meet your Chief of Staff, unless the prompt fails to go; and never longer than 10 s. The real
 * navigation stack and services, with only the server's transport replaced. Frames are written to
 * HAPPY_SHOTS_DIR when it is set.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CloudOnboardingChatLandingTest {
    @get:Rule val rule = createComposeRule()
    private val token = jwt(tenantOrigin.value, tag = "sam")
    private val tenant = FakeAgent((AgentClient.json.parseToJsonElement(CloudWire.BOOTSTRAP.replace("\"${Wire.USER}\"", "\"sam\"")) as JsonObject), name = "Acme")

    /** Lets `GET /v0/onboarding` answer; until then it waits. */
    private val answers = CompletableDeferred<Unit>()
    /** Lets the Chief of Staff's first prompt go, with this status; until then it waits. */
    private val starts = CompletableDeferred<Int>()
    /** The Chief of Staff's first prompt was asked for. */
    @Volatile private var starting = false
    /** What `POST /v0/onboarding/complete` was sent. */
    @Volatile private var completed: String? = null
    private val acme = object : Transport by tenant {
        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
            when (path) {
                "/v0/onboarding" -> answers.await()
                "/v0/onboarding/complete" -> completed = body?.decodeToString().orEmpty()
                "/v0/onboarding/chief/start" -> {
                    starting = true
                    val status = starts.await()
                    if (status != 200) return TransportResponse(status, body = "{\"error\":\"Unavailable.\",\"code\":\"unavailable\"}".toByteArray())
                }
            }
            return tenant.request(method, path, credential, body, headers, category)
        }
    }
    private val graph = AppGraph(
        ApplicationProvider.getApplicationContext(), "android/test", "http://127.0.0.1:9", SoftwareKeys(), databaseName = null,
        cloudHttp = phoneCloud(java.util.concurrent.CopyOnWriteArrayList()), agentTransport = { if (it.oauth == null) offlineTransport else acme },
    )
    private var nav: NavHostController? = null

    init {
        // Finished by the chat, its Chief of Staff's first prompt still owed; the completion answers as an older
        // server's would, the Chief of Staff not started (`chiefStarted: false`).
        tenant.resources["/v0/onboarding"] = AgentClient.json.parseToJsonElement(
            """{"finished":true,"gates":[],"steps":{"chiefOfStaff":{"agentId":"ab","canTalk":true,"started":false}}}""",
        ) as JsonObject
        tenant.resources["/v0/onboarding/complete"] = AgentClient.json.parseToJsonElement(
            """{"completed":true,"landOn":"chief","landingAgentId":"ab","chiefStarted":false}""",
        ) as JsonObject
        tenant.resources["/v0/onboarding/chief/start"] = AgentClient.json.parseToJsonElement("""{"agentId":"ab"}""") as JsonObject
    }

    /** Sam's server `acme`, just signed in to from its chat's Complete and opening: what the connect flow's open does. */
    private fun openedFromTheChat() {
        graph.setForeground(true)
        tenant.frames.trySend(Wire.hello("c0"))
        val kept = runBlocking {
            graph.agentConnections.addServer(
                tenantOrigin,
                OAuthCredential("happy-accounts", CloudAccount.CLIENT_ID, "${HappyCloud.api!!.value}/token", "kept-refresh", "${tenantOrigin.value}/", "sam"),
                AccessToken(token, System.currentTimeMillis() + 3_600_000),
                "Acme",
            )
        }
        graph.agentSessions.session(kept.id)!!.onboarding!!.send(Event.Opened(joined = true, chatted = true))
        runBlocking { graph.openSignedIn(kept.id).await() }
    }

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
    private fun onTop(check: (androidx.navigation.NavDestination) -> Boolean) = nav?.currentBackStackEntry?.destination?.let(check) == true
    private val inTheChief get() = onTop { it.hasRoute<ConversationRoute>() }
    private val onTheWalk get() = onTop { it.hasRoute<CloudOnboardingRoute>() }

    /** Frame by frame until [done], at most [limit] of them; each frame first passes [each]. */
    private fun frames(limit: Int = 900, each: () -> Unit = {}, done: () -> Boolean) {
        repeat(limit) {
            rule.waitForIdle()
            each()
            if (done()) return
            rule.mainClock.advanceTimeByFrame()
            Thread.sleep(2)
        }
        error("not reached in $limit frames: ${tenant.calls.filter { "onboarding" in it }} ${graph.agentSessions.running(graph.openAgentId.value ?: "")?.onboarding?.flow?.value} on ${nav?.currentBackStackEntry?.destination?.route}")
    }

    private val shots = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)?.also { it.mkdirs() }

    private fun shot(name: String) {
        val dir = shots ?: return
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun launch() {
        rule.mainClock.autoAdvance = false
        rule.setContent { HappyApp(graph, onNavigationReady = { nav = it }) }
        rule.waitForIdle()
    }

    /** Neither home nor the intro, on any frame: the gradient, or the Chief of Staff's conversation under it. */
    private val underTheChat = {
        assertTrue("home showed before the Chief of Staff", exists(CloudOnboardingTags.COVER) || inTheChief)
        assertFalse("Meet your Chief of Staff showed", onTheWalk || exists(CloudOnboardingTags.screen(INTRO_PAGE)))
    }

    @Test
    fun theChatsGradientHoldsUntilTheChiefOfStaffIsUnderIt() {
        openedFromTheChat()
        launch()
        assertTrue("the first frame is the gradient", exists(CloudOnboardingTags.COVER))
        shot("chat-landing-1-first-frame")
        // Past the 6 s a launch into a walk waits for the server: from the chat it still holds.
        repeat(7) {
            rule.mainClock.advanceTimeBy(1_000)
            rule.waitForIdle()
            underTheChat()
        }
        answers.complete(Unit)
        // Read, completed, and the first prompt on its way: still the gradient.
        frames(each = underTheChat) { starting }
        shot("chat-landing-2-starting")
        assertFalse("asked for no intro: the chat was it", completed.orEmpty().contains("chiefIntro"))
        starts.complete(200)
        frames(each = underTheChat) { inTheChief }
        shot("chat-landing-3-landing")
        frames(each = underTheChat) { !exists(CloudOnboardingTags.COVER) }
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertTrue(inTheChief)
        shot("chat-landing-4-chief")
    }

    /**
     * What happy-cluster answers once the chat's Complete was taken (`finish_from_chat`, then `onboarding_handoff::status`):
     * the finish recorded for every sign-in, `desktopHandoff` complete, the first prompt left to the client.
     */
    private fun finishedByTheServer() {
        tenant.resources["/v0/onboarding"] = AgentClient.json.parseToJsonElement(
            """{"finished":true,"blocking":[],"gates":[],"steps":{"chiefOfStaff":{"agentId":"ab","canTalk":true,"started":false}},
            "desktopHandoff":{"state":"complete","required":false,"desktop":false,"sessionBinding":"${"a".repeat(43)}"}}""",
        ) as JsonObject
    }

    /** Reported 2026-12-21: "after onboarding chat completed on android, chief of staff bot did not open / start conversation automatically". */
    @Test
    fun aFinishTheServerRecordedOpensAndStartsTheChiefOfStaff() {
        finishedByTheServer()
        answers.complete(Unit)
        starts.complete(200)
        openedFromTheChat()
        launch()
        frames(each = underTheChat) { inTheChief }
        assertTrue("its first prompt was sent", starting)
        assertEquals("ab", nav!!.currentBackStackEntry!!.toRoute<ConversationRoute>().agentId)
        assertNull("the server's finish isn't completed again", completed)
        frames(each = underTheChat) { !exists(CloudOnboardingTags.COVER) }
        assertTrue(inTheChief)
        assertEquals(1, tenant.calls.count { "chief/start" in it })
    }

    /** The first prompt didn't go: Meet your Chief of Staff, with its Start, comes in under the gradient; never home. */
    @Test
    fun aFirstPromptThatFailsShowsTheIntro() {
        openedFromTheChat()
        launch()
        answers.complete(Unit)
        val coveredOrIntro = { assertTrue("home showed before the intro", exists(CloudOnboardingTags.COVER) || onTheWalk) }
        frames(each = coveredOrIntro) { starting }
        starts.complete(503)
        frames(each = coveredOrIntro) { exists(CloudOnboardingTags.screen(INTRO_PAGE)) && !exists(CloudOnboardingTags.COVER) }
        assertFalse(inTheChief)
    }

    /** A server that never answers: the gradient goes after 10 s, onto home. */
    @Test
    fun aServerThatNeverAnswersGivesWayAfterTenSeconds() {
        openedFromTheChat()
        launch()
        rule.mainClock.advanceTimeBy(CHAT_COVER_LIMIT_MILLIS - 300)
        rule.waitForIdle()
        assertTrue("held for the server", exists(CloudOnboardingTags.COVER))
        rule.mainClock.advanceTimeBy(600)
        frames(limit = 60) { !exists(CloudOnboardingTags.COVER) }
        assertTrue(exists(AgentHomeTags.BAR))
    }
}
