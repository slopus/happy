package com.slopus.happy.ui.gates

import android.graphics.Bitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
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
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.HappyApp
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.connection.AgentDrawerTags
import com.slopus.happy.ui.connection.AgentHomeTags
import com.slopus.happy.ui.conversation.ConversationComposerTags
import com.slopus.happy.ui.conversation.ConversationScreenTags
import com.slopus.happy.ui.tablet.MainPanelKey
import com.slopus.happy.ui.tablet.MainPanelTags
import com.slopus.happy.ui.connection.offlineTransport
import com.slopus.happy.ui.connection.phoneCloud
import com.slopus.happy.ui.connection.tenantOrigin
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * A cold launch into a Happy Cloud server whose onboarding was under way
 * (iOS's HostedOnboardingLaunchTests, Steve 2026-12-15): the grain
 * gradient from the first frame, then the step, never home in between;
 * finished elsewhere it goes straight home and the mark goes; a server
 * that never answers gives way to home after 6 s. The real navigation
 * stack and services, with only the server's transport replaced and its
 * onboarding held until the test lets it answer. Frames are written to
 * HAPPY_SHOTS_DIR when it is set.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CloudOnboardingLaunchTest {
    @get:Rule val rule = createComposeRule()
    private val token = jwt(tenantOrigin.value, tag = "sam")
    private val tenant = FakeAgent((AgentClient.json.parseToJsonElement(CloudWire.BOOTSTRAP.replace("\"${Wire.USER}\"", "\"sam\"")) as JsonObject), name = "Acme")

    /** Lets `GET /v0/onboarding` answer; until then it waits. */
    private val answers = CompletableDeferred<Unit>()
    private val acme = object : Transport by tenant {
        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
            if (path == "/v0/onboarding") answers.await()
            return tenant.request(method, path, credential, body, headers, category)
        }
    }
    private val graph = AppGraph(
        ApplicationProvider.getApplicationContext(), "android/test", "http://127.0.0.1:9", SoftwareKeys(), databaseName = null,
        cloudHttp = phoneCloud(java.util.concurrent.CopyOnWriteArrayList()), agentTransport = { if (it.oauth == null) offlineTransport else acme },
    )

    private fun onboarding(json: String) {
        tenant.resources["/v0/onboarding"] = AgentClient.json.parseToJsonElement(json) as JsonObject
    }

    /** A modern server's answer (it knows handoffs, so nothing of it is kept on the phone): Create your profile, then the AI step. */
    private val walk = """{"finished":false,"desktopHandoff":{"state":"none","required":false,"handoffId":"h","pairRedeemed":false,"sessionBinding":"${"x".repeat(43)}"},
        "gates":[{"id":"profile","scope":"member","requirement":"required","status":"open","blocking":false,"canComplete":true,"data":{}},
                 {"id":"inference","scope":"server","requirement":"optional","status":"open","blocking":false,"canComplete":true,"data":{"connected":[]}}]}"""
    private val finished = """{"finished":true,"desktopHandoff":{"state":"none","required":false,"handoffId":"h","pairRedeemed":false,"sessionBinding":"${"x".repeat(43)}"},"gates":[]}"""

    /** Sam's server `acme`, signed in on this phone and open, its walk [underWay] when the app last ran. */
    private fun signedIn(underWay: Boolean): String {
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
        runBlocking { graph.openSignedIn(kept.id).await() }
        if (underWay) graph.cloudOnboardingMarks.keepWalking(kept.onboardingKey, true)
        return kept.onboardingKey
    }

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    /** Frame by frame until [done], at most [limit] of them; each frame first passes [each]. */
    private fun frames(limit: Int = 600, each: () -> Unit = {}, done: () -> Boolean) {
        repeat(limit) {
            rule.waitForIdle()
            each()
            if (done()) return
            rule.mainClock.advanceTimeByFrame()
            Thread.sleep(2)
        }
        error("not reached in $limit frames")
    }

    private val shots = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)?.also { it.mkdirs() }

    private fun shot(name: String) {
        val dir = shots ?: return
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun launch() {
        rule.mainClock.autoAdvance = false
        rule.setContent { HappyApp(graph) }
        rule.waitForIdle()
    }

    @Test
    fun theGradientCoversHomeFromTheFirstFrameUntilTheStepIsOverIt() {
        val key = signedIn(underWay = true)
        onboarding(walk)
        launch()
        assertTrue("the first frame is the gradient", exists(CloudOnboardingTags.COVER))
        shot("launch-1-first-frame")
        rule.mainClock.advanceTimeBy(500)
        rule.waitForIdle()
        assertTrue("still the gradient while the server hasn't answered", exists(CloudOnboardingTags.COVER))
        shot("launch-2-waiting")
        answers.complete(Unit)
        // Never home alone: the gradient stays until the step is on screen under it.
        val coveredOrStep = { assertTrue("home showed before the step", exists(CloudOnboardingTags.COVER) || exists(CloudOnboardingTags.screen("profile"))) }
        frames(each = coveredOrStep) { exists(CloudOnboardingTags.screen("profile")) }
        rule.mainClock.advanceTimeBy(200)
        rule.waitForIdle()
        shot("launch-3-arriving")
        frames(each = coveredOrStep) { !exists(CloudOnboardingTags.COVER) }
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        rule.assertNoOnboardingExit()
        shot("launch-4-step")
        assertTrue("the walk is still under way", graph.cloudOnboardingMarks.walking(key))
    }

    /** The phone's only account (Kirill, 2026-12-15): no header over its walk, so no account button and no ☰, its own clear bar instead. */
    @Test
    fun theOnlyAccountsWalkHasNoHeader() {
        signedIn(underWay = true)
        onboarding(walk)
        answers.complete(Unit)
        rule.setContent { HappyApp(graph) }
        rule.waitUntil(15_000) { exists(CloudOnboardingTags.screen("profile")) && !exists(CloudOnboardingTags.COVER) }
        assertFalse(exists(CloudOnboardingTags.ACCOUNT_BAR))
        assertFalse(rule.onAllNodes(hasTestTag(com.slopus.happy.ui.tablet.MainPanelTags.DRAWER) and com.slopus.happy.ui.isOnActivePage, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty())
        assertTrue(exists(com.slopus.happy.ui.components.HeaderTags.BAR))
    }

    /** Beside another account the walk's ☰ opens the drawer with Logout alone; Logout, confirmed, signs this phone out of the server. */
    @Test
    fun theWalksMenuHoldsLogoutWhichSignsOutOfTheServer() {
        val other = runBlocking { graph.agentConnections.addServer(com.slopus.happy.connection.AgentOrigin.parse("https://orchard.happy-clusters.com"), OAuthCredential("happy-accounts", CloudAccount.CLIENT_ID, "${HappyCloud.api!!.value}/token", "other-refresh", "https://orchard.happy-clusters.com/", "sam"), AccessToken("other", System.currentTimeMillis() + 3_600_000), "Orchard") }
        signedIn(underWay = true)
        onboarding(walk)
        answers.complete(Unit)
        rule.setContent { HappyApp(graph) }
        rule.waitUntil(15_000) { exists(CloudOnboardingTags.screen("profile")) && !exists(CloudOnboardingTags.COVER) }
        assertTrue(exists(CloudOnboardingTags.ACCOUNT_BAR))
        rule.onNode(hasTestTag(com.slopus.happy.ui.tablet.MainPanelTags.DRAWER) and com.slopus.happy.ui.isOnActivePage, useUnmergedTree = true).performClick()
        rule.waitUntil(5_000) { exists(com.slopus.happy.ui.connection.AgentDrawerTags.LOGOUT) }
        assertFalse(exists(com.slopus.happy.ui.connection.AgentDrawerTags.SETTINGS))
        assertFalse(exists(com.slopus.happy.ui.connection.AgentDrawerTags.item(com.slopus.happy.ui.connection.AgentDrawerItems.HOME)))
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        shot("drawer-open")
        rule.onNode(hasTestTag(com.slopus.happy.ui.connection.AgentDrawerTags.LOGOUT), useUnmergedTree = true).performClick()
        rule.onNodeWithText("Disconnect").performClick()
        rule.waitUntil(15_000) { graph.agentConnections.accounts.value.map { it.id } == listOf(other.id) }
    }

    @Test
    fun finishedElsewhereGoesStraightHomeAndForgetsTheWalk() {
        val key = signedIn(underWay = true)
        onboarding(finished)
        launch()
        assertTrue(exists(CloudOnboardingTags.COVER))
        answers.complete(Unit)
        frames { !exists(CloudOnboardingTags.COVER) }
        assertTrue(exists(AgentHomeTags.BAR))
        assertFalse(exists(CloudOnboardingTags.screen("profile")))
        assertFalse(graph.cloudOnboardingMarks.walking(key))
    }

    @Test
    fun aServerThatNeverAnswersGivesWayToHomeAfterSixSeconds() {
        signedIn(underWay = true)
        onboarding(walk)
        launch()
        rule.mainClock.advanceTimeBy(5_800)
        rule.waitForIdle()
        assertTrue("held for the server", exists(CloudOnboardingTags.COVER))
        rule.mainClock.advanceTimeBy(600)
        frames(limit = 60) { !exists(CloudOnboardingTags.COVER) }
        assertTrue(exists(AgentHomeTags.BAR))
    }

    @Test
    fun theCreatorReopensTheReadOnlyInterviewFromTheDrawer() {
        signedIn(underWay = false)
        onboarding(finished.replace("\"finished\":true", "\"finished\":true,\"interview\":{\"completed\":true}"))
        tenant.resources["/v0/onboarding/interview"] = AgentClient.json.parseToJsonElement(
            """{"items":[{"id":"q","role":"agent","text":"What would you like to build?","created_at":"2026-03-01T12:00:00Z"},
                {"id":"a","role":"user","text":"A garden planner","created_at":"2026-03-01T12:01:00Z"}]}""",
        ) as JsonObject
        answers.complete(Unit)
        launch()
        frames { exists(MainPanelTags.DRAWER) }
        rule.onNodeWithTag(MainPanelTags.DRAWER, useUnmergedTree = true).performClick()
        val team = AgentDrawerTags.item(MainPanelKey.INTERVIEW)
        frames { exists(team) }
        rule.mainClock.advanceTimeBy(700)
        shot("android-drawer")
        rule.onNodeWithTag(team, useUnmergedTree = true).performClick()
        frames { exists(ConversationScreenTags.LIST) }
        rule.mainClock.advanceTimeBy(700)
        rule.waitForIdle()
        assertFalse(exists(ConversationComposerTags.INPUT))
        assertFalse(exists("onboarding-chat-complete"))
        shot("android-history-workspace")
    }

    /** Nothing under way here (a finished server, or one walked elsewhere): home from the first frame, no gradient. */
    @Test
    fun withoutAWalkUnderWayHomeShowsAtOnce() {
        signedIn(underWay = false)
        onboarding(finished)
        launch()
        assertFalse(exists(CloudOnboardingTags.COVER))
        assertTrue(rule.onAllNodes(isRoot()).fetchSemanticsNodes().isNotEmpty())
        answers.complete(Unit)
    }
}
