package com.slopus.happy.ui.connection

import android.content.Intent
import android.net.Uri
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.AppGraph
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

/** No way to any agent or server but [desktopCloud]: a connection kept on the phone asks nothing of the network. */
internal val offlineTransport = object : Transport {
    override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse =
        throw AgentConnectionException(AgentConnectionException.Reason.Unavailable)
    override suspend fun close() = Unit
}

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
    private val http = desktopCloud(asked, bearers, dropped = { failApprove && it.endsWith("/approve") }) { path ->
        """{"access":"$access"}""".takeIf { path == "/v0/server/access" }
    }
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
        await("Lab Mac")
        rule.mainClock.advanceTimeBy(DesktopSignInSpec.ARM_MILLIS)
    }

    /** The server is open and the first screen is gone, with nothing let go on the way. */
    private fun assertOpened() {
        val kept = connections.accounts.value.single()
        rule.waitUntil(15_000) { graph.openAgentId.value == kept.id }
        rule.waitUntil(15_000) { rule.onAllNodes(hasText("Sign-in approved")).fetchSemanticsNodes().isEmpty() }
        rule.onNodeWithText("Use Happy Cloud").assertDoesNotExist()
        rule.onNodeWithText("Scan QR code").assertDoesNotExist()
        assertEquals(0, revoked())
        assertEquals(1, asked.count { it.endsWith("/approve") })
    }

    /** Approved on a first run, then the system's Back: the person is signed in, so the server opens, not the first screen. */
    @Test fun systemBackAfterAFirstRunsApprovalOpensTheServer() {
        offerOnAFirstRun()
        rule.onNodeWithText("Approve").performClick()
        await("Sign-in approved")
        systemBack()
        assertOpened()
    }

    /** The bar's Back does the same. */
    @Test fun theBarsBackAfterAFirstRunsApprovalOpensTheServer() {
        offerOnAFirstRun()
        rule.onNodeWithText("Approve").performClick()
        await("Sign-in approved")
        rule.onNodeWithTag(HeaderTags.LEFT).performClick()
        assertOpened()
    }

    /** A server that keeps this member waiting: asked as Approve is pressed, nothing is kept on the phone and nothing approved. */
    @Test fun aMemberTheServerKeepsWaitingApprovesNothingAndIsNotKept() {
        offerOnAFirstRun()
        access = "waitlisted"
        rule.onNodeWithText("Approve").performClick()
        await("You need an active Happy Cloud membership")
        assertTrue(asked.none { it.endsWith("/approve") })
        assertTrue(asked.none { it == "/v0/authentication" })
        assertTrue(connections.accounts.value.isEmpty())
        // Its grant was approved under by nothing: let go.
        rule.waitUntil(15_000) { revoked() == 1 }
        // Nothing on the phone still: OK goes back where the code came in.
        rule.onNodeWithText("OK").performClick()
        await("Use Happy Cloud")
        assertNull(graph.openAgentId.value)
    }
    private val graph = AppGraph(
        ApplicationProvider.getApplicationContext(), "android/test", "http://127.0.0.1:9", SoftwareKeys(), databaseName = null,
        cloudHttp = http, agentTransport = { offlineTransport },
    )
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
        await("Lab Mac")
        rule.onNodeWithTag(DesktopSignInTags.COMPUTER).assertTextContains("Lab Mac")
        rule.onNodeWithTag(DesktopSignInTags.ACCOUNT).assertTextContains("Sam")
        rule.onNodeWithTag(DesktopSignInTags.SERVER).assertTextContains("@acme")
        assertDp("approval height", 50, rule.node(CloudTags.PRIMARY).bounds.height)
        assertDp("approval width", 280, rule.node(CloudTags.PRIMARY).bounds.width)
        assertEquals(1, asked.count { it.endsWith("/preview") })
        assertTrue(asked.none { it.endsWith("/approve") })
        // Asking about the code changes nothing on the phone: it is signed in to no server yet.
        assertTrue(connections.accounts.value.isEmpty())
        rule.mainClock.advanceTimeBy(DesktopSignInSpec.ARM_MILLIS)
        rule.onNodeWithText("Approve").performClick()
        await("Sign-in approved")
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

        // Nothing else on this phone: Continue opens the server, and leaving the screen lets go of nothing either.
        rule.onNodeWithText("Continue").performClick()
        rule.waitUntil(15_000) { graph.openAgentId.value == kept.id }
        rule.waitForIdle()
        rule.onNodeWithText("Sign-in approved").assertDoesNotExist()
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
        await("Lab Mac")
        failApprove = true
        rule.mainClock.advanceTimeBy(DesktopSignInSpec.ARM_MILLIS)
        rule.onNodeWithText("Approve").performClick()
        await("Could not reach the server")
        assertEquals(1, asked.count { it.endsWith("/approve") })
        assertEquals(tenantOrigin.value, connections.accounts.value.single().server)
        // Signed in all the same: Cancel opens the server, as Back would.
        rule.onNodeWithText("Cancel").performClick()
        assertOpened()
        assertEquals(1, connections.accounts.value.size)
    }

    @Test fun warmLinksCanReplaceAnOfferAndCancelWithoutApproval() {
        login()
        rule.setContent { HappyApp(graph) }
        await("Use Happy Cloud")
        open()
        await("@acme")
        rule.onNodeWithText("@acme", substring = true).performClick()
        await("Lab Mac")
        open(desktopLink + "=")
        await("This code is invalid")
        // The offer a newer code replaced was never approved: its grant, the phone's for that alone, is let go.
        rule.waitUntil(15_000) { revoked() == 1 }
        rule.onNodeWithText("OK").performClick()
        await("Use Happy Cloud")
        open()
        await("@acme")
        rule.onNodeWithText("@acme", substring = true).performClick()
        await("Lab Mac")
        rule.onNodeWithText("Cancel").performClick()
        await("Use Happy Cloud")
        rule.waitUntil(15_000) { revoked() == 2 }
        assertTrue(asked.none { it.endsWith("/approve") })
        // Nothing approved, nothing kept: the phone is signed in to no server.
        assertTrue(connections.accounts.value.isEmpty())
        assertTrue(asked.none { it == "/v0/authentication" })
    }
}
