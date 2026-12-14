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

/** A computer asking this phone to sign it in to Happy Cloud (`#1/signin?`). */
internal val desktopSignInLink = "https://link.happy.page/#1/signin?${CanonicalBase64Url.encode(ByteArray(32))}.${CanonicalBase64Url.encode(ByteArray(32) { 1 })}"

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
    claim: () -> Pair<Int, String> = { 200 to """{"emoji":["🐶","🍕","🚀","🌵"],"expiresAt":${System.currentTimeMillis() + 120_000}}""" },
    redeem: () -> Pair<Int, String> = { 202 to """{"state":"claimed"}""" },
    confirm: () -> Pair<Int, String> = { 200 to """{"approved":true}""" },
): OkHttpClient = OkHttpClient.Builder().addInterceptor { chain ->
    val request = chain.request()
    val path = request.url.encodedPath
    asked += path
    request.body?.let { body -> okio.Buffer().also(body::writeTo).readUtf8().let { bodies += it } }
    val (code, body) = when (path) {
        "/v1/phone-pairing/claim" -> claim()
        "/v1/phone-pairing/redeem" -> redeem()
        "/v1/phone-pairing/confirm" -> confirm()
        "/v1/phone-pairing/cancel" -> 204 to ""
        "/v0/authentication" -> 200 to """{"authenticated":true,"userId":"sam"}"""
        "/v0/server/access" -> 200 to """{"access":"active"}"""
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
    private val http = phoneCloud(asked, bodies, redeem = {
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
        rule.waitUntilAtLeastOneExists(hasTestTag(StartTags.SCAN), 5_000)
        offer()
        assertConfirm()
        assertOpens()
    }

    /** A fresh install's first screen has Scan QR code, which reads the same code. */
    @Test fun theFirstScreensScannerReadsTheCode() {
        show()
        camera.codes += phoneLink
        rule.onNodeWithTag(StartTags.SCAN).performClick()
        assertConfirm()
        assertOpens()
    }

    /** Cancel lets the computer know, and leaves nothing on the phone. */
    @Test fun cancelTellsTheComputerAndKeepsNothing() {
        offer()
        show()
        assertConfirm()
        rule.onNodeWithText("Cancel").performClick()
        rule.waitUntil(15_000) { count("cancel") == 1 }
        rule.waitUntilAtLeastOneExists(hasTestTag(StartTags.SCAN), 15_000)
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

    /** The same member's server already here: it opens as it is, and the new session is let go, nothing else replaced. */
    @Test fun theSameServerAlreadyHereOpensAsItIs() {
        val existing = runBlocking {
            connections.addServer(
                tenantOrigin,
                OAuthCredential("happy-accounts", CloudAccount.CLIENT_ID, "${HappyCloud.api!!.value}/token", "kept-refresh", "${tenantOrigin.value}/", "sam"),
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
        assertEquals("kept-refresh", runBlocking { connections.credentials(existing.id)?.oauth?.refreshToken })
    }

    private fun assertConfirm2() {
        await("Confirm on your computer")
        rule.waitUntilAtLeastOneExists(hasTestTag(PhoneSignInTags.EMOJI), 15_000)
    }

    /** A computer's sign-in for this phone to approve opens its own screen; signed out, Happy Cloud's sign-in first. Nothing is asked of the server meanwhile. */
    @Test fun theDesktopSignInCodeAsksForHappyCloudFirst() {
        assertTrue(com.slopus.happy.ui.connect.parseDeepLink(desktopSignInLink) is com.slopus.happy.ui.connect.DeepLink.DesktopSignIn)
        show()
        camera.codes += desktopSignInLink
        rule.onNodeWithTag(StartTags.SCAN).performClick()
        await("Continue with email")
        assertTrue(asked.none { it.contains("phone-pairing") || it.contains("desktop-signin") })
    }

    /** Signed in by a computer: the server needs no Setup desktop app, and none is offered on it later. */
    @Test fun aPhoneSignedInByAComputerIsNeverOfferedSetupDesktop() {
        offer()
        show()
        assertConfirm()
        assertOpens()
        val marks = graph.cloudOnboardingMarks
        rule.waitUntil(15_000) { marks.desktopOffers.value.isEmpty() }
        marks.offerDesktop(tenantOrigin.value)
        assertTrue(marks.desktopOffers.value.isEmpty())
        rule.onNodeWithText("Setup desktop app").assertDoesNotExist()
    }

    private val phoneConfirms = { 200 to """{"emoji":["🐶","🍕","🚀","🌵"],"expiresAt":${System.currentTimeMillis() + 120_000},"confirmation":"phone"}""" }

    private fun graphWith(http: OkHttpClient) = AppGraph(
        ApplicationProvider.getApplicationContext(), "android/test", "http://127.0.0.1:9", SoftwareKeys(), databaseName = null,
        cloudHttp = http, agentTransport = { if (it.oauth != null) tenant else offlineTransport },
    ).also { it.setForeground(true) }

    private fun showWith(graph: AppGraph) = rule.setContent { CompositionLocalProvider(LocalQrScanner provides camera) { HappyApp(graph) } }

    /**
     * A code the phone confirms: "Do the emoji match?" with They match and
     * They don't match, nothing confirmed or redeemed before They match;
     * then the confirmation, with the code and the secret, and the server
     * opens as ever.
     */
    @Test fun thePhoneConfirmsTheEmojiWhenTheCodeSaysSo() {
        val graph = graphWith(phoneCloud(asked, bodies, claim = phoneConfirms, redeem = {
            if (approved) 200 to """{"access_token":"$token","token_type":"Bearer","expires_in":3600,"refresh_token":"phone-refresh","accountLabel":"Sam","serverId":"1","serverName":"acme"}"""
            else 202 to """{"state":"claimed"}"""
        }))
        offer()
        showWith(graph)
        await("Do the emoji match?")
        rule.onNodeWithText("🐶").assertExists()
        rule.onNodeWithTag(PhoneSignInTags.MISMATCH).assertExists()
        rule.onNodeWithText("Cancel").assertDoesNotExist()
        rule.waitForIdle()
        assertEquals(0, count("confirm"))
        assertEquals(0, count("redeem"))
        approved = true
        rule.onNodeWithTag(PhoneSignInTags.MATCH).performClick()
        // Asked of the screen each time, so the main thread runs what the confirmation left it meanwhile.
        rule.waitUntil(15_000) { rule.onAllNodes(isRoot()).fetchSemanticsNodes().isNotEmpty() && count("confirm") == 1 && count("redeem") >= 1 }
        // Confirmed before anything was redeemed.
        assertTrue(asked.indexOfFirst { it.endsWith("/confirm") } < asked.indexOfFirst { it.endsWith("/redeem") })
        val confirm = AgentClient.json.parseToJsonElement(bodies.last { it.contains("\"phoneSecret\"") }) as JsonObject
        assertEquals(setOf("code", "phoneSecret"), confirm.keys)
        rule.waitUntil(15_000) { rule.onAllNodes(isRoot()).fetchSemanticsNodes().isNotEmpty() && graph.agentConnections.accounts.value.any { it.server == tenantOrigin.value } }
        assertEquals(0, count("cancel"))
    }

    /** They don't match: the computer is told the claim is let go, and nothing is confirmed or kept. */
    @Test fun theyDontMatchCancelsAndConfirmsNothing() {
        val graph = graphWith(phoneCloud(asked, bodies, claim = phoneConfirms))
        offer()
        showWith(graph)
        await("Do the emoji match?")
        rule.onNodeWithTag(PhoneSignInTags.MISMATCH).performClick()
        rule.waitUntil(15_000) { count("cancel") == 1 }
        assertEquals(0, count("confirm"))
        assertEquals(0, count("redeem"))
        assertTrue(graph.agentConnections.accounts.value.isEmpty())
    }

    /** Who confirms is a value this phone doesn't know: nothing is confirmed, and the code is said to be invalid. */
    @Test fun anUnknownConfirmationFailsClosed() {
        val graph = graphWith(phoneCloud(asked, bodies, claim = { 200 to """{"emoji":["🐶","🍕","🚀","🌵"],"expiresAt":${System.currentTimeMillis() + 120_000},"confirmation":"either"}""" }))
        offer()
        showWith(graph)
        await("This code is invalid")
        assertEquals(0, count("confirm"))
        assertEquals(0, count("redeem"))
        rule.onNodeWithText("They match").assertDoesNotExist()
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
