package com.slopus.happy.ui.connection

import android.content.Intent
import android.net.Uri
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.AppGraph
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.CloudWire
import com.slopus.happy.agent.FakeAgent
import com.slopus.happy.agent.Wire
import com.slopus.happy.connection.AgentConnectionCredentials
import com.slopus.happy.ui.gates.CloudOnboardingTags
import kotlinx.serialization.json.JsonObject
import org.junit.Before
import com.slopus.happy.connection.AgentConnectionException
import com.slopus.happy.connection.CloudAccount
import com.slopus.happy.connection.DesktopTenants
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.ServerAccess
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.connection.EmailSignIn
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.desktopLink
import com.slopus.happy.connection.desktopPreview
import com.slopus.happy.connection.jwt
import com.slopus.happy.connection.tenantId
import com.slopus.happy.connection.tenantOrigin
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.HappyApp
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.components.HeaderTags
import com.slopus.happy.ui.connect.DeepLinks
import com.slopus.happy.ui.node
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Happy Cloud's accounts service and the tenant `acme`, in memory: every
 * path asked is added to [asked], and the bearer each was asked under is
 * kept in [bearers]. The tenant's token carries a refresh token, as the
 * service's does: what a connection on the phone is kept by. A path
 * [dropped] is asked and never answered; [answer] says something else
 * for one.
 */
internal fun desktopCloud(
    asked: MutableList<String>,
    bearers: MutableMap<String, String> = mutableMapOf(),
    dropped: (String) -> Boolean = { false },
    answer: (String) -> String? = { null },
): OkHttpClient = OkHttpClient.Builder().addInterceptor { chain ->
    val request = chain.request()
    val path = request.url.encodedPath
    asked += path
    request.header("Authorization")?.let { bearers[path] = it.removePrefix("Bearer ") }
    if (dropped(path)) throw java.io.IOException("dropped")
    val body = answer(path) ?: when (path) {
        "/v2/auth/email/verify" -> """{"id_token":"${jwt(CloudAccount.CLIENT_ID)}"}"""
        "/v1/session" -> """{"access_token":"${jwt(HappyCloud.api!!.value)}","expires_in":3600}"""
        "/v1/me" -> """{"account":{"id":"1","email":"sam@example.test"}}"""
        "/v1/servers" -> """{"servers":[{"id":"$tenantId","name":"acme","url":"${tenantOrigin.value}"},{"id":"2","name":"team","url":"https://team.happy-clusters.com"}]}"""
        "/v1/servers/$tenantId/token" -> """{"access_token":"${jwt(tenantOrigin.value)}","expires_in":3600,"refresh_token":"tenant-refresh"}"""
        // The tenant itself: who the grant is, and that it lets them in.
        "/v0/authentication" -> """{"authenticated":true,"userId":"sam"}"""
        "/v0/server/access" -> """{"access":"active"}"""
        "/v0/desktop-signin/preview" -> desktopPreview(System.currentTimeMillis() + 120_000)
        "/v0/desktop-signin/approve" -> """{"approved":true}"""
        else -> "{}"
    }
    Response.Builder().request(request).protocol(Protocol.HTTP_1_1).code(200).message("test").body(body.toResponseBody()).build()
}.build()

/** The real navigation stack and auth services, with only the HTTP boundary replaced. */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class DesktopFlowTest {
    @get:Rule val rule = createComposeRule()
    private val asked = CopyOnWriteArrayList<String>()
    private val bearers = java.util.concurrent.ConcurrentHashMap<String, String>()
    @Volatile private var failApprove = false
    @Volatile private var access = "active"
    /** The preview as a computer from before four emoji would have it answered. */
    @Volatile private var noEmoji = false
    /** Run as the approval is answered, on its way back to the phone. */
    @Volatile private var onApprove: (() -> Unit)? = null
    private val http = desktopCloud(asked, bearers, dropped = { failApprove && it.endsWith("/approve") }) { path ->
        if (path.endsWith("/approve")) onApprove?.invoke()
        if (noEmoji && path.endsWith("/preview")) return@desktopCloud desktopPreview(System.currentTimeMillis() + 120_000).substringBefore(",\"emoji\"") + "}"
        """{"access":"$access"}""".takeIf { path == "/v0/server/access" }
    }
    /** The server `acme` itself, as the phone's connection reaches it: its member is Sam, and its onboarding is what [says] made it. */
    private val tenant = FakeAgent((AgentClient.json.parseToJsonElement(CloudWire.BOOTSTRAP.replace("\"${Wire.USER}\"", "\"sam\"")) as JsonObject), name = "Acme")
    /** A computer paired with the phone before any of this. */
    private val mac = FakeAgent(name = "Mac")

    private fun gate(id: String, status: String) =
        """{"id":"$id","scope":"member","requirement":"optional","status":"$status","blocking":false,"canComplete":true,"data":{}}"""

    /** What the server says of Sam's onboarding: unfinished with the profile still open, or finished. */
    private fun says(finished: Boolean) {
        tenant.resources["/v0/onboarding"] = AgentClient.json.parseToJsonElement(
            """{"finished":$finished,"gates":[${gate("profile", if (finished) "done" else "open")}]}""",
        ) as JsonObject
    }

    /** Everything the phone did to the server's onboarding but read it. */
    private fun changed() = tenant.calls.filter { it.contains("/v0/onboarding") && it != "GET /v0/onboarding" }
    private val waiting get() = rule.onAllNodes(hasTestTag(SetupWaitTags.WAITING), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
    private var dispatcher: androidx.activity.OnBackPressedDispatcher? = null
    private fun show() = rule.setContent {
        dispatcher = androidx.activity.compose.LocalOnBackPressedDispatcherOwner.current?.onBackPressedDispatcher
        HappyApp(graph)
    }
    private fun systemBack() = rule.runOnUiThread { dispatcher!!.onBackPressed() }

    /** A phone with nothing on it: the link, Happy Cloud's sign-in, the server, and the offer, Approve ready. */
    private fun offerOnAFirstRun() {
        open()
        show()
        await("Continue with email")
        login()
        await("@acme")
        rule.onNodeWithText("@acme", substring = true).performClick()
        awaitEmoji()
        rule.mainClock.advanceTimeBy(DesktopSignInSpec.ARM_MILLIS)
    }

    /** They match, pressed. */
    private fun approve() = rule.onNodeWithText("They match").performClick()

    /** The comparison: the computer's four emoji, They match and They don't match. */
    private fun awaitEmoji() = rule.waitUntilAtLeastOneExists(hasTestTag(DesktopSignInTags.EMOJI), 15_000)

    /** Back on the first screen. */
    private fun awaitStart() = rule.waitUntilAtLeastOneExists(hasTestTag(com.slopus.happy.ui.start.StartTags.SCAN), 15_000)

    /** The server is open and the first screen is gone, with nothing let go on the way. */
    private fun assertOpened() {
        // Asked of the screen each time, so the main thread runs what the approval left it meanwhile.
        rule.waitUntil(15_000) { rule.onAllNodes(isRoot()).fetchSemanticsNodes().isNotEmpty() && connections.accounts.value.any { it.server == tenantOrigin.value } }
        val kept = connections.accounts.value.single { it.server == tenantOrigin.value }
        rule.waitUntil(15_000) { rule.onAllNodes(isRoot()).fetchSemanticsNodes().isNotEmpty() && graph.openAgentId.value == kept.id }
        rule.waitUntil(15_000) { rule.onAllNodes(hasText("Sign-in approved")).fetchSemanticsNodes().isEmpty() }
        rule.onNodeWithText("Use Happy Cloud").assertDoesNotExist()
        rule.onNodeWithText("Scan QR code").assertDoesNotExist()
        assertEquals(0, revoked())
        assertEquals(1, asked.count { it.endsWith("/approve") })
    }

    /**
     * Approved on a phone with nothing on it: no page says so and nothing
     * more is pressed. The server opens, and since its setup goes on at the
     * computer its home says to continue there, with the way on to the
     * phone's own. When the computer finishes it, home opens by itself, and
     * the phone has completed and skipped nothing.
     */
    @Test fun approvingOpensTheServerWaitingForTheComputerThenItsHome() {
        offerOnAFirstRun()
        approve()
        await("Continue setup on your computer")
        assertOpened()
        rule.onNodeWithText("Happy will open here when setup is complete.", substring = true).assertExists()
        rule.onNodeWithText("Continue on this phone").assertExists()
        rule.onNodeWithText("Open anyway").assertDoesNotExist()
        rule.onNodeWithText("Done").assertDoesNotExist()
        // The phone's own steps are not shown meanwhile.
        rule.onNodeWithTag(CloudOnboardingTags.screen("profile")).assertDoesNotExist()
        val kept = connections.accounts.value.single()
        assertTrue(kept.awaitsSetup)

        // Finished on the computer, and the server says so as it happens.
        says(finished = true)
        runBlocking { tenant.frames.send(Wire.frame("c1", "onboarding.updated", JsonObject(emptyMap()))) }
        rule.waitUntil(15_000) { !connections.accounts.value.single().awaitsSetup }
        rule.waitUntil(15_000) { !waiting }
        rule.onNodeWithTag(CloudOnboardingTags.screen("profile")).assertDoesNotExist()
        assertEquals(kept.id, graph.openAgentId.value)
        assertEquals(emptyList<String>(), changed())
    }

    /** A server whose onboarding is already finished opens its home: nothing waits. */
    @Test fun approvingForAFinishedServerOpensItsHome() {
        says(finished = true)
        offerOnAFirstRun()
        approve()
        assertOpened()
        rule.waitUntil(15_000) { !connections.accounts.value.single().awaitsSetup }
        rule.waitForIdle()
        assertTrue(!waiting)
        rule.onNodeWithText("Continue setup on your computer").assertDoesNotExist()
        assertEquals(emptyList<String>(), changed())
    }

    /** Setup abandoned on the computer: Continue on this phone ends the wait, and the phone's own onboarding takes over. */
    @Test fun continueOnThisPhoneStartsThePhonesOwnOnboarding() {
        offerOnAFirstRun()
        approve()
        await("Continue on this phone")
        rule.onNodeWithText("Continue on this phone").performClick()
        rule.waitUntil(15_000) { !connections.accounts.value.single().awaitsSetup }
        rule.waitUntilAtLeastOneExists(hasTestTag(CloudOnboardingTags.screen("profile")), 15_000)
        assertTrue(!waiting)
        assertEquals(emptyList<String>(), changed())
    }

    /** The wait is the approved server's own: with a computer already paired and open, that server opens over it and waits; the computer's home is as it was. */
    @Test fun withAnotherAccountOnThePhoneTheApprovedServerOpensAndWaits() {
        val paired = runBlocking {
            connections.add(AgentConnectionCredentials("addr", 24781, "dv1", "token"), "Mac").id.also { graph.open(it).join() }
        }
        rule.waitUntil(15_000) { graph.openAgentId.value == paired }
        open()
        show()
        await("Continue with email")
        login()
        await("@acme")
        rule.onNodeWithText("@acme", substring = true).performClick()
        awaitEmoji()
        rule.mainClock.advanceTimeBy(DesktopSignInSpec.ARM_MILLIS)
        approve()
        await("Continue setup on your computer")
        val kept = connections.accounts.value.single { it.server == tenantOrigin.value }
        assertEquals(kept.id, graph.openAgentId.value)
        assertTrue(kept.awaitsSetup)
        rule.onNodeWithText("Continue on this phone").assertExists()
        // The computer paired before is still here, and not waiting for anything.
        assertTrue(connections.accounts.value.single { it.id == paired }.let { !it.awaitsSetup })
        assertEquals(1, asked.count { it.endsWith("/approve") })
        assertEquals(emptyList<String>(), changed())
    }

    /**
     * The approved server doesn't open: what any server that doesn't says,
     * never "Sign-in approved" with a Done. Try again opens it and sends
     * nothing more of the code; once it opens, it waits for the computer
     * as it would have.
     */
    @Test fun aServerThatDoesNotOpenIsTriedAgainWithoutApprovingAgain() {
        offerOnAFirstRun()
        // Kept waiting by its server just as the approval lands: the phone never opens one that is.
        onApprove = { setAccess(ServerAccess.Waitlisted) }
        approve()
        await("Try again")
        rule.onNodeWithText("Couldn't sign in").assertExists()
        rule.onNodeWithText("@acme didn't answer in time", substring = true).assertExists()
        rule.onNodeWithText("Back to Your servers").assertExists()
        rule.onNodeWithText("Sign-in approved").assertDoesNotExist()
        rule.onNodeWithText("Done").assertDoesNotExist()
        rule.onNodeWithText("They match").assertDoesNotExist()
        assertNull(graph.openAgentId.value)

        // Still not opening: tried, and said again.
        rule.onNodeWithText("Try again").performClick()
        await("Try again")
        assertNull(graph.openAgentId.value)

        setAccess(ServerAccess.Active)
        rule.onNodeWithText("Try again").performClick()
        await("Continue setup on your computer")
        assertOpened()
        assertEquals(1, asked.count { it.endsWith("/preview") })
        assertEquals(emptyList<String>(), changed())
    }

    /** The way out of one that doesn't open: Your servers, by its button. Nothing is approved again or let go. */
    private fun leavesForYourServers(leave: () -> Unit) {
        offerOnAFirstRun()
        onApprove = { setAccess(ServerAccess.Waitlisted) }
        approve()
        await("Try again")
        leave()
        await("Your servers")
        rule.onNodeWithText("Try again").assertDoesNotExist()
        rule.onNodeWithText("Couldn't sign in").assertDoesNotExist()
        assertEquals(1, asked.count { it.endsWith("/approve") })
        assertEquals(0, revoked())
        assertEquals(1, connections.accounts.value.size)
    }

    @Test fun aServerThatDoesNotOpenCanBeLeftForYourServers() = leavesForYourServers { rule.onNodeWithText("Back to Your servers").performClick() }

    /** The system's Back is that way out too, and the bar's. */
    @Test fun systemBackLeavesAServerThatDoesNotOpen() = leavesForYourServers { systemBack() }

    @Test fun theBarsBackLeavesAServerThatDoesNotOpen() = leavesForYourServers { rule.onNodeWithTag(HeaderTags.LEFT).performClick() }

    private fun setAccess(access: ServerAccess) = runBlocking {
        val id = connections.accounts.value.single { it.server == tenantOrigin.value }.id
        connections.update(id) { it.copy(access = access) }
    }

    /** A server that keeps this member waiting: asked as Approve is pressed, nothing is kept on the phone and nothing approved. */
    @Test fun aMemberTheServerKeepsWaitingApprovesNothingAndIsNotKept() {
        offerOnAFirstRun()
        access = "waitlisted"
        rule.onNodeWithText("They match").performClick()
        await("You need an active Happy Cloud membership")
        assertTrue(asked.none { it.endsWith("/approve") })
        assertTrue(asked.none { it == "/v0/authentication" })
        assertTrue(connections.accounts.value.isEmpty())
        // Its grant was approved under by nothing: let go.
        rule.waitUntil(15_000) { revoked() == 1 }
        // Nothing on the phone still: OK goes back where the code came in.
        rule.onNodeWithText("OK").performClick()
        awaitStart()
        assertNull(graph.openAgentId.value)
    }
    private val graph = AppGraph(
        ApplicationProvider.getApplicationContext(), "android/test", "http://127.0.0.1:9", SoftwareKeys(), databaseName = null,
        cloudHttp = http, agentTransport = { if (it.oauth != null) tenant else mac },
    )

    @Before fun setUp() {
        says(finished = false)
        // MainActivity's onStart: the app is in front, so the server opened is reached.
        graph.setForeground(true)
        tenant.frames.trySend(Wire.hello("c0"))
        mac.frames.trySend(Wire.hello("c0"))
    }

    private val connections get() = graph.agentConnections
    private fun revoked() = asked.count { it == "/revoke" }
    private fun open(link: String = desktopLink) = assertTrue(DeepLinks.offer(Intent(Intent.ACTION_VIEW, Uri.parse(link))))
    private fun await(text: String) = rule.waitUntilAtLeastOneExists(hasText(text, substring = true), 15_000)
    private fun login() = runBlocking { assertEquals(EmailSignIn.SignedIn, graph.cloudAccount!!.verifyEmail("sam@example.test", "123456")) }

    @After fun clear() { DeepLinks.pending.value?.let(DeepLinks::consume) }

    @Test fun coldLinkReturnsFromLoginToTheChosenTenantAndRequiresApproval() {
        open()
        rule.setContent { HappyApp(graph) }
        await("Continue with email")
        login()
        await("@acme")
        assertTrue(asked.none { it.contains("desktop-signin") })
        rule.onNodeWithText("@acme", substring = true).performClick()
        awaitEmoji()
        rule.onNodeWithText("Sign this computer in to @acme.").assertExists()
        for (glyph in listOf("🦊", "🌵", "🚲", "🍋")) rule.onNodeWithText(glyph).assertExists()
        rule.onNodeWithText("They don't match").assertExists()
        rule.onNodeWithTag(CloudTags.PRIMARY).assertDoesNotExist()
        assertEquals(1, asked.count { it.endsWith("/preview") })
        assertTrue(asked.none { it.endsWith("/approve") })
        // Asking about the code changes nothing on the phone: it is signed in to no server yet.
        assertTrue(connections.accounts.value.isEmpty())
        rule.mainClock.advanceTimeBy(DesktopSignInSpec.ARM_MILLIS)
        approve()
        // No page says it was approved: the server it was approved for is the next thing seen.
        await("Continue setup on your computer")
        rule.onNodeWithText("Sign-in approved").assertDoesNotExist()
        assertEquals(1, asked.count { it.endsWith("/approve") })

        // The phone is signed in to the server chosen, as that member, and Approve went under that connection's own grant.
        val kept = connections.accounts.value.single()
        assertEquals(tenantOrigin.value, kept.server)
        assertEquals("sam", kept.userId)
        assertEquals(ServerAccess.Active, kept.access)
        val grant = runBlocking { connections.serverGrant(kept.id)!! }
        assertEquals("tenant-refresh", grant.second.refreshToken)
        assertEquals(grant.first.access.value, bearers.getValue("/v0/desktop-signin/approve"))
        assertEquals(1, asked.count { it == "/v0/authentication" })

        // The computer collects its sign-in seconds later, and the server looks at that grant again: it is still the
        // phone's, through the app's own check of the server in between, and nothing has revoked it.
        rule.mainClock.advanceTimeBy(5_000)
        assertEquals(ServerAccess.Active, runBlocking { connections.recheckAccess(kept.id) })
        val later = runBlocking { DesktopTenants(graph.cloudAccount!!, connections, graph.serverAuth).saved().single().open() }
        assertTrue(later.current())
        assertEquals(kept.id, later.connection)
        assertEquals(0, revoked())

        // Open by itself, with nothing pressed, and nothing let go as the approval's screen went.
        assertEquals(kept.id, graph.openAgentId.value)
        assertEquals(1, asked.count { it.endsWith("/approve") })
        assertEquals(0, revoked())
        assertEquals(listOf(kept.id), connections.accounts.value.map { it.id })
    }

    /** Approve was sent and no answer came: the server may have approved, so the phone stays signed in to it and nothing is revoked. */
    @Test fun anApprovalWithNoAnswerKeepsThePhoneSignedIn() {
        open()
        show()
        await("Continue with email")
        login()
        await("@acme")
        rule.onNodeWithText("@acme", substring = true).performClick()
        awaitEmoji()
        failApprove = true
        rule.mainClock.advanceTimeBy(DesktopSignInSpec.ARM_MILLIS)
        rule.onNodeWithText("They match").performClick()
        await("Could not reach the server")
        assertEquals(1, asked.count { it.endsWith("/approve") })
        assertEquals(tenantOrigin.value, connections.accounts.value.single().server)
        // Signed in all the same: Cancel opens the server, as Back would. Nothing says the computer was signed in, so
        // nothing waits for it: the phone's own onboarding, as any sign-in's.
        rule.onNodeWithText("Cancel").performClick()
        assertOpened()
        assertEquals(1, connections.accounts.value.size)
        assertTrue(!connections.accounts.value.single().awaitsSetup)
    }

    /** They don't match: nothing is approved, and the grant the offer was asked with is let go. */
    @Test fun theyDontMatchApprovesNothing() {
        login()
        rule.setContent { HappyApp(graph) }
        awaitStart()
        open()
        await("@acme")
        rule.onNodeWithText("@acme", substring = true).performClick()
        awaitEmoji()
        rule.mainClock.advanceTimeBy(DesktopSignInSpec.ARM_MILLIS)
        rule.onNodeWithText("They don't match").performClick()
        awaitStart()
        rule.waitUntil(15_000) { revoked() == 1 }
        assertTrue(asked.none { it.endsWith("/approve") })
        assertTrue(connections.accounts.value.isEmpty())
    }

    /** A computer too old to show four emoji has nothing to compare: refused before anything could be approved. */
    @Test fun aPreviewWithoutEmojiCanNotBeApproved() {
        noEmoji = true
        login()
        rule.setContent { HappyApp(graph) }
        awaitStart()
        open()
        await("@acme")
        rule.onNodeWithText("@acme", substring = true).performClick()
        await("This code is invalid")
        rule.onNodeWithText("They match").assertDoesNotExist()
        assertTrue(asked.none { it.endsWith("/approve") })
        assertTrue(connections.accounts.value.isEmpty())
    }

    @Test fun warmLinksCanReplaceAnOfferAndCancelWithoutApproval() {
        login()
        rule.setContent { HappyApp(graph) }
        awaitStart()
        open()
        await("@acme")
        rule.onNodeWithText("@acme", substring = true).performClick()
        awaitEmoji()
        open(desktopLink + "=")
        await("This code is invalid")
        // The offer a newer code replaced was never approved: its grant, the phone's for that alone, is let go.
        rule.waitUntil(15_000) { revoked() == 1 }
        rule.onNodeWithText("OK").performClick()
        awaitStart()
        open()
        await("@acme")
        rule.onNodeWithText("@acme", substring = true).performClick()
        awaitEmoji()
        rule.onNodeWithText("They don't match").performClick()
        awaitStart()
        rule.waitUntil(15_000) { revoked() == 2 }
        assertTrue(asked.none { it.endsWith("/approve") })
        // Nothing approved, nothing kept: the phone is signed in to no server.
        assertTrue(connections.accounts.value.isEmpty())
        assertTrue(asked.none { it == "/v0/authentication" })
    }
}
