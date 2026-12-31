package com.slopus.happy.ui.connection

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.Density
import androidx.navigation.compose.rememberNavController
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.CloudCapabilities
import com.slopus.happy.agent.CloudDestination
import com.slopus.happy.agent.CloudProviders
import com.slopus.happy.connection.AgentOrigin
import com.slopus.happy.connection.HttpsTransport
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.Protocol
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowLog
import java.io.File

/**
 * A key goes to the server as the vendor whose tab is picked, never as
 * another's: from Add's sheet through the key page, by the app's own client
 * over TLS to a server on this computer. And the four tabs, whole on a small phone.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CloudApiKeyVendorTest {
    @get:Rule val rule = createComposeRule()

    private val families = listOf(
        ProviderFamily.Kind.ChatGpt to "openai",
        ProviderFamily.Kind.Claude to "anthropic",
        ProviderFamily.Kind.Grok to "grok",
        ProviderFamily.Kind.Gemini to "gemini",
    )

    /** Runs [body] with a client of a TLS server on this computer that takes every key. */
    private fun served(body: (MockWebServer, AgentClient) -> Unit) {
        val certificate = HeldCertificate.Builder().commonName("localhost").addSubjectAlternativeName("localhost").build()
        val roots = HandshakeCertificates.Builder().addTrustedCertificate(certificate.certificate).build()
        MockWebServer().use { server ->
            server.useHttps(HandshakeCertificates.Builder().heldCertificate(certificate).build().sslSocketFactory())
            server.protocols = listOf(Protocol.HTTP_1_1)
            server.start()
            val transport = HttpsTransport(AgentOrigin.parse("https://localhost:${server.port}"), roots.sslSocketFactory())
            try {
                body(server, AgentClient(transport, "fixture-token", cloud = true))
            } finally {
                runBlocking { transport.close() }
            }
        }
    }

    /** Types [secret] and adds it; the request the server got, as "METHOD path body". */
    private fun add(server: MockWebServer, secret: String): String {
        server.enqueue(MockResponse.Builder().code(201).addHeader("Content-Type", "application/json").body("{}").build())
        rule.node(CloudProvidersTags.FIELD).performTextInput(secret)
        rule.node(CloudProvidersTags.SUBMIT).performClick()
        rule.waitUntil(20_000) { rule.onAllNodesWithTag(CloudProvidersTags.DONE).fetchSemanticsNodes().isNotEmpty() }
        val request = server.takeRequest()
        return "${request.method} ${request.target} ${request.body!!.utf8()}"
    }

    private fun expected(connection: String, vendor: String, secret: String) =
        """POST /v0/cloud/providers/$connection/credentials {"vendor":"$vendor","kind":"api_key","secret":"$secret"}"""

    @Test
    fun aKeyAddedFromTheChooserGoesAsItsOwnVendor() = served { server, client ->
        val allowed = listOf(CloudDestination.Private, CloudDestination.Team)
        var turn by mutableStateOf(0)
        var picked by mutableStateOf<CloudProviderFlow?>(null)
        rule.setHappyContent {
            key(turn) {
                val flow = picked
                if (flow is CloudProviderFlow.ApiKey) {
                    CloudApiKeyFlow(client, allowed, if (turn % 2 == 0) CloudDestination.Private else CloudDestination.Team, flow.vendor, rememberNavController())
                } else {
                    var open by androidx.compose.runtime.remember { mutableStateOf<ProviderFamily.Kind?>(null) }
                    val offered = ProviderFamily.offered(CloudCapabilities(apiKeys = true, claudeSetupToken = true, codexSignIn = true), custom = true)
                    CloudAddChooserPage(offered, offered.firstOrNull { it.kind == open }, onOpen = { open = it }, onPick = { picked = it })
                }
            }
        }
        val got = mutableListOf<String>()
        for ((family, vendor) in families) {
            // To the person's own account, then to the team's.
            for (connection in listOf("private", vendor)) {
                rule.node(CloudProvidersTags.family(family)).performClick()
                if (picked == null) rule.node(CloudProvidersTags.way(CloudProviderFlow.ApiKey(vendor))).performClick()
                rule.waitForIdle()
                rule.node("cloudProviders.vendor.$vendor").assertIsSelected()
                val secret = "fake-key-for-$vendor"
                val request = add(server, secret)
                assertEquals(expected(connection, vendor, secret), request)
                got += request
                rule.runOnIdle { picked = null; turn++ }
                rule.waitForIdle()
            }
        }
        assertTrue("a key was logged", ShadowLog.getLogs().none { "fake-key-for" in it.msg.orEmpty() || "fake-key-for" in it.throwable?.toString().orEmpty() })
        System.getenv("HAPPY_SHOTS_DIR")?.let { File(it).mkdirs(); File(it, "captured-requests.txt").writeText(got.joinToString("\n", postfix = "\n")) }
    }

    @Test
    fun aKeyGoesAsTheTabPickedOnThePage() = served { server, client ->
        var turn by mutableStateOf(0)
        rule.setHappyContent { key(turn) { CloudApiKeyFlow(client, listOf(CloudDestination.Private), null, null, rememberNavController()) } }
        for (vendor in API_KEY_VENDORS.reversed()) {
            rule.node("cloudProviders.vendor.$vendor").performClick().assertIsSelected()
            assertEquals(expected("private", vendor, "fake-key"), add(server, "fake-key"))
            rule.runOnIdle { turn++ }
            rule.waitForIdle()
        }
    }

    @Test
    fun aSetupTokenStillGoesAsClaudes() = served { server, client ->
        rule.setHappyContent { CloudClaudeFlow(client, listOf(CloudDestination.Private), null, rememberNavController()) }
        for (vendor in API_KEY_VENDORS) rule.node("cloudProviders.vendor.$vendor").assertDoesNotExist()
        rule.node(CloudProvidersTags.GET_KEY).assertDoesNotExist()
        assertEquals("""POST /v0/cloud/providers/private/credentials {"vendor":"claude-code","kind":"oauth_token","secret":"fake-token"}""", add(server, "fake-token"))
    }

    @Test
    fun aVendorThePageHasNoTabForIsNeverSentAsAnother() = served { server, client ->
        rule.setHappyContent { CloudApiKeyFlow(client, listOf(CloudDestination.Private), null, "mistral", rememberNavController()) }
        for (vendor in API_KEY_VENDORS) rule.node("cloudProviders.vendor.$vendor").assertIsNotSelected()
        rule.node(CloudProvidersTags.FIELD).performTextInput("fake-key")
        rule.node(CloudProvidersTags.SUBMIT).assertIsNotEnabled().performClick()
        rule.waitForIdle()
        assertEquals(0, server.requestCount)
        rule.node("cloudProviders.vendor.gemini").performClick()
        rule.node(CloudProvidersTags.SUBMIT).assertIsEnabled()
    }

    @Test
    fun everyKeyTheChooserOffersHasItsTabAndName() {
        val offered = ProviderFamily.offered(CloudCapabilities(apiKeys = true, claudeSetupToken = true, codexSignIn = true), custom = true)
            .flatMap { it.ways }.filterIsInstance<CloudProviderFlow.ApiKey>().map { it.vendor }
        assertEquals(API_KEY_VENDORS, offered)
        assertEquals(listOf("OpenAI", "Anthropic", "Grok", "Google Gemini"), API_KEY_VENDORS.map(::vendorName))
        // No keys on this server: no Gemini, as no other key.
        assertTrue(ProviderFamily.offered(CloudCapabilities(apiKeys = false, claudeSetupToken = true, codexSignIn = true), custom = true).none { it.kind == ProviderFamily.Kind.Gemini })
        assertEquals(CloudProviders.OPENAI, apiKeyVendor(null))
        assertEquals(null, apiKeyVendor("mistral"))
    }

    /** Every tab inside the card, none over another, each as wide as its name needs, in [rows] rows. */
    private fun tabsFit(rows: Int, width: Int, fontScale: Float = 1f) {
        rule.setHappyContent {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, fontScale)) {
                CloudSecretScreen(
                    title = "Add API key", field = "API key", hint = null, done = "", allowed = listOf(CloudDestination.Private), destination = CloudDestination.Private, onDestination = {},
                    vendors = API_KEY_VENDORS, vendor = CloudProviders.GEMINI, onVendor = {}, phase = SecretPhase.Editing, onSubmit = {}, onRetry = {}, onBack = {},
                )
            }
        }
        val tabs = API_KEY_VENDORS.map { rule.node("cloudProviders.vendor.$it").assertIsDisplayed().bounds }
        assertEquals("rows", rows, tabs.map { it.top }.distinct().size)
        for ((index, tab) in tabs.withIndex()) {
            assertTrue("tab $index in the card", tab.left.value >= 36f && tab.right.value <= width - 36f)
            for (other in tabs.drop(index + 1)) {
                assertTrue("tabs apart", tab.right <= other.left + com.slopus.happy.ui.TOLERANCE || tab.bottom <= other.top + com.slopus.happy.ui.TOLERANCE)
            }
        }
        // One line each: a cut or wrapped name would make its row taller or its words end early.
        for (vendor in API_KEY_VENDORS) {
            val layouts = mutableListOf<androidx.compose.ui.text.TextLayoutResult>()
            rule.onNode(androidx.compose.ui.test.hasText(vendorName(vendor)) and androidx.compose.ui.test.hasAnyAncestor(androidx.compose.ui.test.hasTestTag("cloudProviders.vendor.$vendor")), useUnmergedTree = true)
                .fetchSemanticsNode().config[androidx.compose.ui.semantics.SemanticsActions.GetTextLayoutResult].action!!(layouts)
            val text = layouts.single()
            assertEquals("$vendor on one line", 1, text.lineCount)
            // Not hasVisualOverflow: it holds the words' box to the whole tab's width, so it is true of any centred label.
            val drawn = text.getLineRight(0) - text.getLineLeft(0)
            val seen = "$vendor: words $drawn in ${text.size}, line ${text.getLineBottom(0)} high, paragraph ${text.multiParagraph.width}, overflow width ${text.didOverflowWidth} height ${text.didOverflowHeight}"
            assertTrue(seen, drawn <= text.size.width + 1f && text.getLineBottom(0) <= text.size.height + 1f)
            assertEquals("$vendor's last letter", vendorName(vendor).length, text.getLineEnd(0, visibleEnd = true))
        }
        if (rows == 2) assertDp("two even columns", tabs[1].left, tabs[3].left)
        // In large text the link may be further down the page.
        rule.node(CloudProvidersTags.GET_KEY).assertExists()
    }

    @Test fun theTabsFitAPhone() = tabsFit(rows = 1, width = 411)
    @Test @Config(qualifiers = "w360dp-h640dp-xhdpi") fun theTabsFitASmallPhone() = tabsFit(rows = 2, width = 360)
    @Test @Config(qualifiers = "w320dp-h568dp-xhdpi") fun theTabsFitTheSmallestPhone() = tabsFit(rows = 2, width = 320)
    @Test @Config(qualifiers = "w360dp-h640dp-xhdpi") fun theTabsFitASmallPhoneInLargeText() = tabsFit(rows = 4, width = 360, fontScale = 2f)
    @Test @Config(qualifiers = "w750dp-h832dp-xhdpi") fun theTabsAreOneRowWhereThereIsRoom() = tabsFit(rows = 1, width = 750)
}
