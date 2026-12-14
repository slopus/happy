package com.slopus.happy.ui.connection

import android.content.Intent
import android.net.Uri
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.v2.createComposeRule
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
import com.slopus.happy.connection.FakeComputer
import com.slopus.happy.connection.FakeSignInServers
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.OAuthCredential
import com.slopus.happy.connection.jwt
import com.slopus.happy.onboarding.ComputerStepMark
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.HappyApp
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.connect.DeepLinks
import com.slopus.happy.ui.connect.LocalQrScanner
import com.slopus.happy.ui.connect.QrScanner
import com.slopus.happy.ui.connect.ScanRequest
import com.slopus.happy.ui.connect.ScanResult
import com.slopus.happy.ui.gates.CloudOnboardingTags
import com.slopus.happy.ui.gates.OnboardingStepTags
import com.slopus.happy.ui.start.StartTags
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * This phone signing a computer in: the computer's code from the system,
 * any scanner, or onboarding's Continue on your computer; the computer's
 * name, platform and four emoji with They match and They don't match; the
 * grant asked of the cluster with the open server's token and given to the
 * computer through the relay. The real navigation stack and services, with
 * only HTTP and the server's transport replaced.
 */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ComputerFlowTest {
    @get:Rule val rule = createComposeRule()
    private val computer = FakeComputer()
    private val servers = FakeSignInServers(FakeSignInServers.happy(computer))
    private val token = jwt(tenantOrigin.value, tag = "sam")
    private val tenant = FakeAgent((AgentClient.json.parseToJsonElement(CloudWire.BOOTSTRAP.replace("\"${Wire.USER}\"", "\"sam\"")) as JsonObject), name = "Acme")
    private val graph = AppGraph(
        ApplicationProvider.getApplicationContext(), "android/test", "http://127.0.0.1:9", SoftwareKeys(), databaseName = null,
        cloudHttp = servers.http, agentTransport = { if (it.oauth != null) tenant else offlineTransport },
    )
    private val connections get() = graph.agentConnections

    private class Camera : QrScanner {
        val codes = ArrayDeque<String>()
        override suspend fun scan(request: ScanRequest): ScanResult = codes.removeFirstOrNull()?.let(ScanResult::Scanned) ?: ScanResult.Cancelled
    }
    private val camera = Camera()

    @After fun clear() { DeepLinks.pending.value?.let(DeepLinks::consume) }

    private fun onboarding(json: String) {
        tenant.resources["/v0/onboarding"] = AgentClient.json.parseToJsonElement(json) as JsonObject
    }

    /** Sam's server `acme`, signed in on this phone and open. */
    private fun signedIn(): String {
        graph.setForeground(true)
        tenant.frames.trySend(Wire.hello("c0"))
        val kept = runBlocking {
            connections.addServer(
                tenantOrigin,
                OAuthCredential("happy-accounts", CloudAccount.CLIENT_ID, "${HappyCloud.api!!.value}/token", "kept-refresh", "${tenantOrigin.value}/", "sam"),
                AccessToken(token, System.currentTimeMillis() + 3_600_000),
                "Acme",
            )
        }
        runBlocking { graph.openSignedIn(kept.id).await() }
        return kept.id
    }

    private fun offer() = assertTrue(DeepLinks.offer(Intent(Intent.ACTION_VIEW, Uri.parse(computer.link))))
    private fun show() = rule.setContent { CompositionLocalProvider(LocalQrScanner provides camera) { HappyApp(graph) } }
    private fun await(text: String) = rule.waitUntilAtLeastOneExists(hasText(text, substring = true), 15_000)
    private fun awaitTag(tag: String) = rule.waitUntilAtLeastOneExists(hasTestTag(tag), 15_000)
    private fun count(path: String) = servers.paths().count { it == path }

    /** Waits for [done], letting the main thread run between looks: the screens' work resumes there. */
    private fun settle(done: () -> Boolean) = rule.waitUntil(15_000) { rule.onAllNodes(isRoot()).fetchSemanticsNodes().isNotEmpty() && done() }

    /** The computer's name, platform and four emoji, the server it joins, and the two equal answers. */
    private fun assertCompare() {
        awaitTag(ComputerSignInTags.EMOJI)
        await("Sign in your computer")
        rule.onNodeWithText("Ada's MacBook").assertExists()
        rule.onNodeWithText("macOS").assertExists()
        for (glyph in computer.emoji) rule.onAllNodes(hasText(glyph)).fetchSemanticsNodes().isNotEmpty().let(::assertTrue)
        rule.onNodeWithTag(ComputerSignInTags.MATCH).assertExists()
        rule.onNodeWithTag(ComputerSignInTags.MISMATCH).assertExists()
        assertEquals(1, count(FakeSignInServers.CLAIM))
        assertEquals(0, count(FakeSignInServers.GRANTS))
    }

    /** The grant was asked with the open server's token and given to the computer with the claim's secret. */
    private fun assertDelivered() {
        settle { count(FakeSignInServers.RESULT) == 1 }
        assertEquals("Bearer $token", servers.asked.single { it.path == FakeSignInServers.GRANTS }.auth)
        val claimHash = servers.body(FakeSignInServers.CLAIM)["claimHash"]!!.jsonPrimitive.content
        val secret = servers.body(FakeSignInServers.RESULT)["claimSecret"]!!.jsonPrimitive.content
        assertEquals(com.slopus.happy.connection.hex256(secret), claimHash)
        assertEquals(FakeSignInServers.SEALED, servers.body(FakeSignInServers.RESULT)["result"]!!.jsonPrimitive.content)
        assertEquals(0, count(FakeSignInServers.CANCEL))
        assertTrue(servers.asked.single { it.path == FakeSignInServers.GRANTS }.device?.isNotBlank() == true)
        assertTrue(servers.asked.filter { it.path != FakeSignInServers.GRANTS }.all { it.device == null && it.onboarding == null })
    }

    @Test fun theOpenServerSignsTheComputerIn() {
        onboarding("""{"finished":true,"gates":[]}""")
        signedIn()
        show()
        offer()
        assertCompare()
        await("@acme")
        rule.onNodeWithTag(ComputerSignInTags.MATCH).performClick()
        await("Finish on your computer")
        assertDelivered()
        assertEquals(null, servers.asked.single { it.path == FakeSignInServers.GRANTS }.onboarding)
        rule.onNodeWithTag(ComputerSignInTags.DONE).performClick()
        settle { rule.onAllNodes(hasTestTag(ComputerSignInTags.DONE)).fetchSemanticsNodes().isEmpty() }
        assertEquals(0, count(FakeSignInServers.CANCEL))
    }

    @Test fun theyDontMatchCancelsAndGrantsNothing() {
        onboarding("""{"finished":true,"gates":[]}""")
        signedIn()
        show()
        offer()
        assertCompare()
        rule.onNodeWithTag(ComputerSignInTags.MISMATCH).performClick()
        settle { count(FakeSignInServers.CANCEL) == 1 }
        assertEquals(computer.id, servers.body(FakeSignInServers.CANCEL)["id"]!!.jsonPrimitive.content)
        settle { rule.onAllNodes(hasTestTag(ComputerSignInTags.EMOJI)).fetchSemanticsNodes().isEmpty() }
        assertEquals(0, count(FakeSignInServers.GRANTS))
        assertEquals(0, count(FakeSignInServers.RESULT))
    }

    /** Nothing signed in to sign the computer in to: said at once, and the code isn't claimed. */
    @Test fun noServerSaysSo() {
        show()
        rule.waitUntilAtLeastOneExists(hasTestTag(StartTags.SCAN), 15_000)
        camera.codes += computer.link
        rule.onNodeWithTag(StartTags.SCAN).performClick()
        await("Sign in to a Happy Cloud server on this phone first")
        assertTrue(servers.asked.isEmpty())
    }

    /** A phone signed in by another device can't sign others in: said in those words, and the computer is let go. */
    @Test fun anIneligiblePhoneSaysWhy() {
        onboarding("""{"finished":true,"gates":[]}""")
        servers.answer = { path, auth ->
            if (path == FakeSignInServers.GRANTS) Triple(403, """{"code":"ineligible","error":"x"}""", null) else FakeSignInServers.happy(computer)(path, auth)
        }
        signedIn()
        show()
        offer()
        assertCompare()
        rule.onNodeWithTag(ComputerSignInTags.MATCH).performClick()
        await("This phone was signed in from another device, so it can't sign in other devices.")
        settle { count(FakeSignInServers.CANCEL) == 1 }
        assertEquals(0, count(FakeSignInServers.RESULT))
    }

    private fun ai(status: String, finished: Boolean = false, connected: String = "") = onboarding(
        """{"finished":$finished,"gates":[{"id":"inference","scope":"server","requirement":"optional","status":"$status","blocking":false,"canComplete":true,"data":{"connected":[$connected]}}]}""",
    )
    private val waiting get() = rule.onAllNodes(hasTestTag(SetupWaitTags.WAITING), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    /** Once [tag] shows and the walk's cover over home has gone: until then it takes every touch. */
    private fun ready(tag: String, id: String) {
        awaitTag(tag)
        val session = graph.agentSessions.session(id)!!
        rule.waitUntil(15_000) { session.onboarding?.flow?.value?.covered == false }
    }

    private val step = CloudOnboardingTags.screen(com.slopus.happy.onboarding.OnboardingGate.CONTINUE_ON_COMPUTER)
    private fun scan() = rule.onNodeWithText("Scan QR code").performClick()

    private fun tap(tag: String, id: String) {
        ready(tag, id)
        rule.onNodeWithTag(tag).performClick()
    }

    /**
     * No AI linked: the AI step's Set up AI on your computer is the next
     * step, Continue on your computer, which can't be skipped; signing the
     * computer in leaves home waiting while AI is set up there, and home
     * opens once the server says onboarding is finished. Nothing completed
     * or skipped on the server meanwhile.
     */
    @Test fun withNoAiTheComputerIsTheWayOn() {
        ai(status = "open")
        val id = signedIn()
        show()
        tap(OnboardingStepTags.ON_COMPUTER, id)
        awaitTag(step)
        await("Continue on your computer")
        await("happy.engineering")
        await("Tap Scan QR code.")
        rule.onNodeWithText("Skip for now").assertDoesNotExist()
        // Another code says what to scan.
        camera.codes += "https://example.com"
        scan()
        await("This isn't a sign-in code.")
        camera.codes += computer.link
        scan()
        assertCompare()
        rule.onNodeWithTag(ComputerSignInTags.MATCH).performClick()
        assertDelivered()
        // No Finish page: home waits while AI is set up on the computer.
        await("Continue setup on your computer")
        rule.onNodeWithText("Finish on your computer").assertDoesNotExist()
        assertTrue(connections.accounts.value.single().awaitsSetup)
        assertEquals(ComputerStepMark.SignedIn, graph.cloudOnboardingMarks.computerStep(connections.accounts.value.single().onboardingKey))
        ai(status = "done", finished = true, connected = "\"openai\"")
        runBlocking { tenant.frames.send(Wire.frame("c1", "onboarding.updated", JsonObject(emptyMap()))) }
        settle { !connections.accounts.value.single().awaitsSetup }
        settle { !waiting }
        assertEquals(emptyList<String>(), tenant.calls.filter { it.contains("/v0/onboarding") && it != "GET /v0/onboarding" })
    }

    /** AI linked: Continue on your computer may be skipped, and after the computer is signed in the walk goes on by itself. */
    @Test fun withAiTheStepMayBeSkippedAndTheWalkGoesOn() {
        ai(status = "done", connected = "\"openai\"")
        val id = signedIn()
        show()
        ready(step, id)
        await("Skip for now")
        camera.codes += computer.link
        scan()
        assertCompare()
        rule.onNodeWithTag(ComputerSignInTags.MATCH).performClick()
        assertDelivered()
        // The walk's last step was this one: it completes, and nothing asks to finish on the computer here.
        settle { tenant.calls.contains("POST /v0/onboarding/complete") }
        settle { rule.onAllNodes(hasTestTag(step)).fetchSemanticsNodes().isEmpty() }
        rule.onNodeWithText("Finish on your computer").assertDoesNotExist()
        assertFalse(connections.accounts.value.single().awaitsSetup)
        assertEquals(ComputerStepMark.SignedIn, graph.cloudOnboardingMarks.computerStep(connections.accounts.value.single().onboardingKey))
    }

    @Test fun skipForNowIsKeptOnThisPhone() {
        ai(status = "done", connected = "\"openai\"")
        val id = signedIn()
        show()
        ready(step, id)
        rule.onNodeWithText("Skip for now").performClick()
        settle { graph.cloudOnboardingMarks.computerStep(connections.accounts.value.single().onboardingKey) == ComputerStepMark.Skipped }
        settle { tenant.calls.contains("POST /v0/onboarding/complete") }
        assertTrue(servers.asked.isEmpty())
        assertTrue(rule.onAllNodes(isRoot()).fetchSemanticsNodes().isNotEmpty())
    }

    private fun handoff(state: String, required: Boolean, finished: Boolean = false) {
        val status = if (required) "open" else "done"
        onboarding("""{"finished":$finished,"desktopHandoff":{"state":"$state","required":$required,"handoffId":"session-handoff"},
            "gates":[{"id":"inference","scope":"server","requirement":"required","status":"$status","blocking":$required,
                "canComplete":true,"data":{"connected":["openai"]}}]}""")
    }

    private fun approve(mode: String, id: String) {
        val happy = FakeSignInServers.happy(computer)
        servers.answer = { path, auth ->
            if (path != FakeSignInServers.GRANTS) happy(path, auth) else {
                if (mode == "inference") handoff("pending", true) else handoff("none", false, finished = true)
                Triple(200, """{"sealed":"${FakeSignInServers.SEALED}","onboarding":"$mode","handoffId":"session-handoff","expiresAt":${System.currentTimeMillis() + 60_000}}""", null)
            }
        }
        ready(step, id)
        camera.codes += computer.link
        scan()
        assertCompare()
        rule.onNodeWithTag(ComputerSignInTags.MATCH).performClick()
        assertDelivered()
    }

    @Test fun aBlockingProviderWaitsThroughFinishedForDesktopCompletion() {
        graph.cloudOnboardingMarks.computerSignedIn(tenantOrigin.value)
        handoff("none", true)
        val id = signedIn()
        show()
        tap(OnboardingStepTags.ON_COMPUTER, id)
        approve("inference", id)
        assertEquals("inference", servers.asked.single { it.path == FakeSignInServers.GRANTS }.onboarding)
        await("Continue setup on your computer")
        handoff("waiting", false, finished = true)
        tenant.frames.trySend(Wire.frame("c1", "onboarding.updated", JsonObject(emptyMap())))
        settle { graph.agentSessions.session(id)?.onboarding?.answered?.value?.finished == true }
        assertTrue(connections.accounts.value.single().awaitsSetup)
        handoff("complete", false, finished = true)
        tenant.frames.trySend(Wire.frame("c2", "onboarding.updated", JsonObject(emptyMap())))
        settle { !connections.accounts.value.single().awaitsSetup }
        settle { !waiting }
        assertTrue(tenant.calls.none { it.startsWith("POST /v0/onboarding") })
        assertEquals(null, graph.cloudOnboardingMarks.computerStep(connections.accounts.value.single().onboardingKey))
        assertEquals(null, graph.cloudOnboardingMarks.onboarding(connections.accounts.value.single().onboardingKey))
    }

    @Test fun optionalPairingCompletesHereEvenIfTheLastGateJustFinished() {
        handoff("none", false)
        val id = signedIn()
        show()
        approve("pair", id)
        assertEquals("pair", servers.asked.single { it.path == FakeSignInServers.GRANTS }.onboarding)
        settle { tenant.calls.contains("POST /v0/onboarding/complete") }
        handoff("complete", false, finished = true)
        tenant.frames.trySend(Wire.frame("c1", "onboarding.updated", JsonObject(emptyMap())))
        settle { rule.onAllNodes(hasTestTag(step)).fetchSemanticsNodes().isEmpty() }
        assertFalse(connections.accounts.value.single().awaitsSetup)
        assertEquals(1, tenant.calls.count { it == "POST /v0/onboarding/complete" })
        assertEquals(null, graph.cloudOnboardingMarks.computerStep(connections.accounts.value.single().onboardingKey))
    }

    @Test fun inferenceSatisfiedDuringTheGrantTurnsItIntoAPair() {
        handoff("none", true)
        val id = signedIn()
        show()
        tap(OnboardingStepTags.ON_COMPUTER, id)
        approve("pair", id)
        assertEquals("inference", servers.asked.single { it.path == FakeSignInServers.GRANTS }.onboarding)
        settle { tenant.calls.contains("POST /v0/onboarding/complete") }
        assertFalse(connections.accounts.value.single().awaitsSetup)
    }

    @Test fun aFreshLoginToTheSameAccountInvalidatesTheEmojisAlreadyOnScreen() {
        handoff("none", false)
        val id = signedIn()
        show()
        ready(step, id)
        camera.codes += computer.link
        scan()
        assertCompare()
        val grant = connections.grant(id)
        assertEquals(id, signedIn())
        assertTrue(connections.grant(id) > grant)
        rule.onNodeWithTag(ComputerSignInTags.MATCH).performClick()
        settle { count(FakeSignInServers.CANCEL) == 1 }
        assertEquals(0, count(FakeSignInServers.GRANTS))
        assertEquals(0, count(FakeSignInServers.RESULT))
        assertFalse(connections.accounts.value.single().awaitsSetup)
        assertTrue(tenant.calls.none { it.startsWith("POST /v0/onboarding") })
    }

    private fun failedDelivery(status: Int) {
        handoff("none", true)
        val id = signedIn()
        val happy = FakeSignInServers.happy(computer)
        servers.answer = { path, auth ->
            when (path) {
                FakeSignInServers.GRANTS -> {
                    handoff("pending", true)
                    Triple(200, """{"sealed":"${FakeSignInServers.SEALED}","onboarding":"inference","handoffId":"session-handoff","expiresAt":${System.currentTimeMillis() + 60_000}}""", null)
                }
                FakeSignInServers.RESULT -> Triple(status, "{}", null)
                else -> happy(path, auth)
            }
        }
        show()
        tap(OnboardingStepTags.ON_COMPUTER, id)
        ready(step, id)
        camera.codes += computer.link
        scan()
        assertCompare()
        rule.onNodeWithTag(ComputerSignInTags.MATCH).performClick()
        settle { count(FakeSignInServers.RESULT) == 1 }
    }

    @Test fun aDefinitiveRelayRefusalCancelsTheExactPendingGrant() {
        failedDelivery(410)
        settle { tenant.calls.contains("POST /v0/onboarding/desktop/cancel") }
        assertEquals(1, tenant.calls.count { it == "POST /v0/onboarding/desktop/cancel" })
        assertTrue(tenant.calls.none { it == "POST /v0/onboarding/complete" })
    }

    @Test fun anAmbiguousDeliveryDoesNotCancelAnAlreadyRedeemedGrant() {
        failedDelivery(500)
        handoff("waiting", false, finished = true)
        tenant.frames.trySend(Wire.hello("c5", gap = true))
        settle { connections.accounts.value.single().awaitsSetup }
        assertTrue(tenant.calls.none { it.startsWith("POST /v0/onboarding") })
    }
}
