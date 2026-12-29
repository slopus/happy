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
import com.slopus.happy.connection.AgentConnectionException
import com.slopus.happy.connection.AgentOrigin
import com.slopus.happy.connection.AccessToken
import com.slopus.happy.connection.CloudAccount
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.OAuthCredential
import com.slopus.happy.connection.PhoneCode
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.connection.jwt
import com.slopus.happy.crypto.CanonicalBase64Url
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.HappyApp
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.connect.DeepLinks
import com.slopus.happy.ui.connect.LocalQrScanner
import com.slopus.happy.ui.connect.QrScanner
import com.slopus.happy.ui.connect.ScanRequest
import com.slopus.happy.ui.connect.ScanResult
import com.slopus.happy.ui.gates.CloudOnboardingTags
import com.slopus.happy.ui.start.StartTags
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

internal val tenantOrigin = AgentOrigin.parse("https://acme.happy-clusters.com")

/** A code as a computer shows it: 32 bytes, canonical unpadded base64url. */
internal val phoneLink = "${PhoneCode.PREFIX}${CanonicalBase64Url.encode(ByteArray(32) { it.toByte() })}"

/** The computer's retired sign-in for a phone to approve. */
internal val retiredLink = "https://link.happy.page/#1/signin?${CanonicalBase64Url.encode(ByteArray(32))}.${CanonicalBase64Url.encode(ByteArray(32) { 1 })}"

/** No way to any agent or server but the HTTP fakes: a connection kept on the phone asks nothing of the network. */
internal val offlineTransport = object : Transport {
    override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse =
        throw AgentConnectionException(AgentConnectionException.Reason.Unavailable)
    override suspend fun close() = Unit
}

/**
 * Happy Cloud's API and the server `acme`, in memory, for a computer
 * signing this phone in: every path asked goes in [asked] and every body
 * in [bodies]. [redeem] answers each redeem (status and body); the claim
 * answers four emoji good for two minutes.
 */
internal fun phoneCloud(
    asked: MutableList<String>,
    bodies: MutableList<String> = CopyOnWriteArrayList(),
    access: () -> Pair<Int, String> = { 200 to """{"access":"active"}""" },
    claim: () -> Pair<Int, String> = { 200 to """{"emoji":["🐶","🍕","🚀","🌵"],"expiresAt":${System.currentTimeMillis() + 120_000}}""" },
    redeem: () -> Pair<Int, String> = { 202 to """{"state":"claimed"}""" },
): OkHttpClient = OkHttpClient.Builder().addInterceptor { chain ->
    val request = chain.request()
    val path = request.url.encodedPath
    asked += path
    request.body?.let { body -> okio.Buffer().also(body::writeTo).readUtf8().let { bodies += it } }
    val (code, body) = when (path) {
        "/v1/invites/preview" -> 200 to """{"server":{"name":"acme","displayName":"Acme","image":null},"inviter":null,"roleName":"Member","expiresAt":"2030-12-05T10:00:00Z"}"""
        "/v2/auth/email/verify" -> 200 to """{"id_token":"${jwt("happy", tag = "id")}","expires_in":300}"""
        "/v1/session" -> 200 to """{"access_token":"${jwt(HappyCloud.api!!.value, tag = "sam")}","refresh_token":"account-refresh","expires_in":3600}"""
        "/v1/me" -> 200 to """{"account":{"id":"sam","email":"sam@example.org"}}"""
        "/v1/servers" -> 200 to """{"account":{"id":"sam"},"servers":[],"server_waitlist":true,"onboarding_chat":true}"""
        "/v1/phone-pairing/claim" -> claim()
        "/v1/phone-pairing/redeem" -> redeem()
        "/v1/phone-pairing/cancel" -> 204 to ""
        "/v0/authentication" -> 200 to """{"authenticated":true,"userId":"sam"}"""
        "/v0/server/access" -> access()
        else -> 200 to "{}"
    }
    Response.Builder().request(request).protocol(Protocol.HTTP_1_1).code(code).message("test").body(body.toResponseBody()).build()
}.build()

/**
 * A computer signed in to Happy Cloud and set up shows a code; the phone
 * claims it, shows the computer's four emoji with Cancel alone, and once
 * the computer confirms, the same account's server opens here with no
 * sign-in, profile, onboarding or Done. The real navigation stack and
 * services, with only HTTP and the server's transport replaced.
 */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PhoneFlowTest {
    @get:Rule val rule = createComposeRule()
    private val asked = CopyOnWriteArrayList<String>()
    private val bodies = CopyOnWriteArrayList<String>()
    @Volatile private var approved = false
    @Volatile private var over: String? = null
    private val token = jwt(tenantOrigin.value, tag = "sam")
    @Volatile private var unavailable = false
    private val http = phoneCloud(asked, bodies, access = {
        if (unavailable) 503 to "{}" else 200 to """{"access":"active"}"""
    }, claim = {
        if (unavailable) 503 to "{}" else 200 to """{"emoji":["🐶","🍕","🚀","🌵"],"expiresAt":${System.currentTimeMillis() + 120_000}}"""
    }, redeem = {
        when {
            over != null -> 410 to """{"code":"$over","error":"$over"}"""
            approved -> 200 to """{"access_token":"$token","token_type":"Bearer","expires_in":3600,"refresh_token":"phone-refresh","accountLabel":"Sam","serverId":"1","serverName":"acme"}"""
            else -> 202 to """{"state":"claimed"}"""
        }
    })
    /** The server `acme` itself, its member Sam, its onboarding finished: the computer set it up. */
    private val tenant = FakeAgent((AgentClient.json.parseToJsonElement(CloudWire.BOOTSTRAP.replace("\"${Wire.USER}\"", "\"sam\"")) as JsonObject), name = "Acme")
    private val graph = AppGraph(
        ApplicationProvider.getApplicationContext(), "android/test", "http://127.0.0.1:9", SoftwareKeys(), databaseName = null,
        cloudHttp = http, agentTransport = { if (it.oauth != null) tenant else offlineTransport },
    )
    private val connections get() = graph.agentConnections

    private class Camera : QrScanner {
        val codes = ArrayDeque<String>()
        override suspend fun scan(request: ScanRequest): ScanResult = ScanResult.Scanned(codes.removeFirst())
    }
    private val camera = Camera()

    @Before fun setUp() {
        tenant.resources["/v0/onboarding"] = AgentClient.json.parseToJsonElement("""{"finished":true,"gates":[]}""") as JsonObject
        graph.setForeground(true)
        tenant.frames.trySend(Wire.hello("c0"))
    }

    @After fun clear() { DeepLinks.pending.value?.let(DeepLinks::consume) }

    private fun offer(link: String = phoneLink) = assertTrue(DeepLinks.offer(Intent(Intent.ACTION_VIEW, Uri.parse(link))))
    private fun show() = rule.setContent { CompositionLocalProvider(LocalQrScanner provides camera) { HappyApp(graph) } }
    private fun await(text: String) = rule.waitUntilAtLeastOneExists(hasText(text, substring = true), 15_000)
    private fun count(path: String) = asked.count { it == "/v1/phone-pairing/$path" }

    /** The emoji and the words, Cancel alone: no Approve, no Done. */
    private fun assertConfirm() {
        await("Confirm on your computer")
        rule.waitUntilAtLeastOneExists(hasTestTag(PhoneSignInTags.EMOJI), 15_000)
        rule.onNodeWithText("🐶").assertExists()
        rule.onNodeWithText("Cancel").assertExists()
        rule.onNodeWithTag(CloudTags.PRIMARY).assertDoesNotExist()
        rule.onNodeWithText("Approve").assertDoesNotExist()
        rule.onNodeWithText("Done").assertDoesNotExist()
        assertEquals(1, count("claim"))
        assertTrue(connections.accounts.value.isEmpty())
    }

    /** Confirmed on the computer: the server opens by itself, signed in as Sam, nothing else asked of the person. */
    private fun assertOpens() {
        approved = true
        rule.waitUntil(15_000) { rule.onAllNodes(isRoot()).fetchSemanticsNodes().isNotEmpty() && connections.accounts.value.any { it.server == tenantOrigin.value } }
        val kept = connections.accounts.value.single { it.server == tenantOrigin.value }
        rule.waitUntil(15_000) { rule.onAllNodes(isRoot()).fetchSemanticsNodes().isNotEmpty() && graph.openAgentId.value == kept.id }
        assertEquals("sam", kept.userId)
        assertFalse(kept.awaitsSetup)
        rule.waitUntil(15_000) { rule.onAllNodes(hasTestTag(PhoneSignInTags.EMOJI)).fetchSemanticsNodes().isEmpty() }
        rule.onNodeWithText("Continue with email").assertDoesNotExist()
        rule.onNodeWithTag(CloudOnboardingTags.screen("profile")).assertDoesNotExist()
        rule.onNodeWithText("Done").assertDoesNotExist()
        val credential = runBlocking { connections.credentials(kept.id)?.oauth }!!
        assertEquals("phone-refresh", credential.refreshToken)
        assertEquals(CloudAccount.CLIENT_ID, credential.clientId)
        assertEquals("${tenantOrigin.value}/", credential.resource)
        assertEquals("${HappyCloud.api!!.value}/token", credential.refreshUrl)
        assertEquals(0, asked.count { it == "/revoke" })
        assertEquals(0, count("cancel"))
    }

    /** Cold: the camera's link launched the app with nothing on it. */
    @Test fun aColdLinkOpensTheConfirmationThenTheServer() {
        offer()
        show()
        assertConfirm()
        assertOpens()
        // The claim sent the secret's hash, and only the redeem the secret, whose hash it is.
        val claim = AgentClient.json.parseToJsonElement(bodies.first { it.contains("phoneSecretHash") }) as JsonObject
        val redeem = AgentClient.json.parseToJsonElement(bodies.first { it.contains("\"phoneSecret\"") }) as JsonObject
        val secret = (redeem["phoneSecret"] as kotlinx.serialization.json.JsonPrimitive).content
        val hash = java.security.MessageDigest.getInstance("SHA-256").digest(secret.toByteArray()).joinToString("") { "%02x".format(it) }
        assertEquals(hash, (claim["phoneSecretHash"] as kotlinx.serialization.json.JsonPrimitive).content)
        assertFalse(bodies.first { it.contains("phoneSecretHash") }.contains(secret))
    }

    /** Warm: the app was on its first screen when the link came. */
    @Test fun aWarmLinkOpensTheConfirmationThenTheServer() {
        show()
        rule.waitUntilAtLeastOneExists(hasTestTag(StartTags.CONTENT), 5_000)
        offer()
        assertConfirm()
        assertOpens()
    }

    /** A fresh install's first screen has Scan QR code in its ⋮, which reads the same code. */
    @Test fun theFirstScreensScannerReadsTheCode() {
        show()
        camera.codes += phoneLink
        rule.onNodeWithTag(StartTags.MORE).performClick()
        rule.onNodeWithTag(StartTags.SCAN).performClick()
        assertConfirm()
        assertOpens()
    }

    /** Signed in with no server, the computer's screen scans too: what opens is that server alone, of no account here. */
    @Test fun desktopSignsInAPhoneWhoseAccountHasNoServer() {
        val account = checkNotNull(graph.cloudAccount)
        kotlinx.coroutines.runBlocking { account.verifyEmail("sam@example.org", "123456"); graph.land() }
        show()
        await("Continue on mobile")
        assertTrue(connections.accounts.value.isEmpty())
        camera.codes += phoneLink
        rule.onNodeWithText("Scan QR code").performClick()
        assertConfirm()
        assertOpens()
        assertNull(connections.accounts.value.single().membership)
    }

    @Test fun afterRedemptionAnUnavailableServerNeedsANewCode() {
        offer()
        show()
        assertConfirm()
        unavailable = true
        approved = true
        await("Get a new QR code on your computer")
        rule.onNodeWithText("Try again").assertDoesNotExist()
        rule.onNodeWithText("OK").performClick()
        rule.waitUntilAtLeastOneExists(hasTestTag(StartTags.CONTENT), 15_000)
        assertTrue(connections.accounts.value.isEmpty())
        assertEquals(1, count("claim"))
        assertEquals(0, count("cancel"))
    }

    @Test fun beforeRedemptionTryAgainUsesTheSameClaim() {
        unavailable = true
        offer()
        show()
        await("Try again")
        unavailable = false
        rule.onNodeWithText("Try again").performClick()
        rule.waitUntilAtLeastOneExists(hasTestTag(PhoneSignInTags.EMOJI), 15_000)
        assertEquals(2, count("claim"))
        assertEquals(1, bodies.filter { it.contains("phoneSecretHash") }.distinct().size)
    }

    /** Cancel lets the computer know, and leaves nothing on the phone. */
    @Test fun cancelTellsTheComputerAndKeepsNothing() {
        offer()
        show()
        assertConfirm()
        rule.onNodeWithText("Cancel").performClick()
        rule.waitUntil(15_000) { count("cancel") == 1 }
        rule.waitUntilAtLeastOneExists(hasTestTag(StartTags.CONTENT), 15_000)
        assertTrue(connections.accounts.value.isEmpty())
    }

    /** Over or cancelled on the computer: said, with OK, and nothing kept. */
    @Test fun aCodeThatIsOverSaysSo() {
        offer()
        show()
        assertConfirm()
        over = "expired"
        await("This code has expired or was already used.")
        rule.onNodeWithText("OK").assertExists()
        assertTrue(connections.accounts.value.isEmpty())
    }

    /** The same member's server already here, held through an account: it opens as it is, and the new session is let go, nothing else replaced. */
    @Test fun theSameServerAlreadyHereOpensAsItIs() {
        val existing = runBlocking {
            connections.addServer(
                tenantOrigin,
                OAuthCredential("happy-accounts", CloudAccount.CLIENT_ID, "${HappyCloud.api!!.value}/token", "kept-refresh", "${tenantOrigin.value}/", "sam", membership = com.slopus.happy.connection.CloudMembership("cloud", "sam", "1")),
                AccessToken(jwt(tenantOrigin.value, tag = "kept"), System.currentTimeMillis() + 3_600_000),
                "Acme",
            )
        }
        show()
        offer()
        assertConfirm2()
        approved = true
        rule.waitUntil(15_000) { rule.onAllNodes(isRoot()).fetchSemanticsNodes().isNotEmpty() && graph.openAgentId.value == existing.id }
        rule.waitUntil(15_000) { asked.count { it == "/revoke" } == 1 }
        assertEquals(listOf(existing.id), connections.accounts.value.map { it.id })
        assertEquals(existing.membership, connections.accounts.value.single().membership)
        assertEquals("kept-refresh", runBlocking { connections.credentials(existing.id)?.oauth?.refreshToken })
    }

    private fun assertConfirm2() {
        await("Confirm on your computer")
        rule.waitUntilAtLeastOneExists(hasTestTag(PhoneSignInTags.EMOJI), 15_000)
    }

    /** The phone no longer approves a computer's sign-in: the old code says so, and its link opens nothing. */
    @Test fun theRetiredSignInCodeIsRefused() {
        assertNull(com.slopus.happy.ui.connect.parseDeepLink(retiredLink))
        assertFalse(DeepLinks.offer(Intent(Intent.ACTION_VIEW, Uri.parse(retiredLink))))
        show()
        camera.codes += retiredLink
        rule.onNodeWithTag(StartTags.MORE).performClick()
        rule.onNodeWithTag(StartTags.SCAN).performClick()
        await("This code is from an older version of Happy.")
        assertTrue(asked.none { it.contains("phone-pairing") || it.contains("desktop-signin") })
    }

    private fun ai(finished: Boolean) {
        val status = if (finished) "done" else "open"
        tenant.resources["/v0/onboarding"] = AgentClient.json.parseToJsonElement(
            """{"finished":$finished,"gates":[{"id":"inference","scope":"server","requirement":"optional","status":"$status","blocking":false,"canComplete":true,"data":{}}]}""",
        ) as JsonObject
    }
    private fun changed() = tenant.calls.filter { it.contains("/v0/onboarding") && it != "GET /v0/onboarding" }
    private val waiting get() = rule.onAllNodes(hasTestTag(SetupWaitTags.WAITING), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    /**
     * The AI step on the phone has no way to the computer (iOS's, Steve
     * 2026-12-14): its one action is Skip, with no Set up AI on your
     * computer under it. Nothing completed or skipped on the server.
     */
    @Test fun theAiStepHasNoWayToTheComputer() {
        ai(finished = false)
        offer()
        show()
        assertConfirm2()
        approved = true
        rule.waitUntilAtLeastOneExists(hasTestTag(CloudOnboardingTags.screen("inference")), 15_000)
        await("Skip")
        rule.onNodeWithText("Set up AI on your computer").assertDoesNotExist()
        rule.onNodeWithText("Skip for now").assertDoesNotExist()
        assertFalse(connections.accounts.value.single().awaitsSetup)
        assertFalse(waiting)
        assertEquals(emptyList<String>(), changed())
    }

    @Test fun theCodeIsReadExactly() {
        assertNotNull(PhoneCode.parse("https://link.happy.page/#1/phone?q2X8yR0pLkV3m9TfWc1nZb7Ha4Ue6sJdGo5iBtNwPxE"))
        assertNull(PhoneCode.parse(phoneLink + "A"))
        assertNull(PhoneCode.parse(phoneLink.dropLast(1)))
        assertNull(PhoneCode.parse(phoneLink.replace("link.happy.page", "link.happy.page.evil.net")))
        assertFalse(PhoneCode.parse(phoneLink).toString().contains(phoneLink.substringAfter('?')))
        // The contract's vector: the hash of the secret's text.
        assertEquals("0f007385b6f9d4b7eeb2748605afe1a984a0a3bfa3f014d09e2a784ce9e5cd1a", com.slopus.happy.connection.PhoneSecret.of("A".repeat(43)).hash)
    }
}
