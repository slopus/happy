package com.slopus.happy.ui.connect

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.AppGraph
import com.slopus.happy.auth.AuthState
import com.slopus.happy.auth.TERMINAL_URL_PREFIX
import com.slopus.happy.connection.PairingLink
import com.slopus.happy.connection.pairingCode
import com.slopus.happy.crypto.Base64Variant
import com.slopus.happy.crypto.Sodium
import com.slopus.happy.crypto.decodeBase64
import com.slopus.happy.crypto.decryptBox
import com.slopus.happy.crypto.encodeBase64
import com.slopus.happy.testing.FakeHappyServer
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.HappyApp
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.components.PromptTags
import com.slopus.happy.ui.connection.phoneLink
import com.slopus.happy.ui.connection.offlineTransport
import com.slopus.happy.ui.connection.phoneCloud
import com.slopus.happy.ui.home.HomeTags
import com.slopus.happy.ui.start.InstallDesktopTags
import com.slopus.happy.ui.start.StartTags
import java.util.concurrent.CopyOnWriteArrayList
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The first run's own scanner (Continue, then Scan QR code) and its Enter
 * link manually, in the whole app with nothing on the phone, reading each
 * code Happy shows: a Happy CLI terminal's and account's (the relay), an
 * agent's `happy://direct?` and the same bundle on `link.happy.page`, and
 * a computer's phone sign-in. Each ends in its own flow and in no
 * other. Only the camera and the two HTTP services are stood in for.
 */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ScannerPathsTest {
    @get:Rule val rule = createComposeRule()

    private class Camera : QrScanner {
        val codes = ArrayDeque<String>()
        val requests = CopyOnWriteArrayList<ScanRequest>()
        override suspend fun scan(request: ScanRequest): ScanResult {
            requests += request
            return codes.removeFirstOrNull()?.let(ScanResult::Scanned) ?: ScanResult.Cancelled
        }
    }

    private val camera = Camera()
    private val cloudAsked = CopyOnWriteArrayList<String>()
    private lateinit var server: FakeHappyServer
    private lateinit var graph: AppGraph

    @Before fun setUp() {
        server = FakeHappyServer().start()
        graph = AppGraph(
            ApplicationProvider.getApplicationContext(), "android/test", server.url, SoftwareKeys(), databaseName = null,
            cloudHttp = phoneCloud(cloudAsked), agentTransport = { offlineTransport },
        )
    }

    @After fun tearDown() {
        DeepLinks.pending.value?.let(DeepLinks::consume)
        server.close()
    }

    private fun open() {
        rule.setContent { CompositionLocalProvider(LocalQrScanner provides camera) { HappyApp(graph) } }
        // Pair self hosted agent: the desktop instructions and their Scan QR code.
        rule.onNodeWithTag(StartTags.CONNECT).performClick()
        rule.waitUntilAtLeastOneExists(hasTestTag(InstallDesktopTags.SCAN), 5_000)
    }

    private fun scan(code: String) {
        camera.codes += code
        rule.onNodeWithTag(InstallDesktopTags.SCAN).performClick()
    }

    private fun paste(link: String) {
        rule.onNodeWithContentDescription("More").performClick()
        rule.onNodeWithText("Enter link manually").performClick()
        rule.onNodeWithTag(PromptTags.INPUT).performTextInput(link)
        rule.onNodeWithTag(PromptTags.CONFIRM).performClick()
    }

    private fun await(text: String) = rule.waitUntilAtLeastOneExists(hasText(text, substring = true), 15_000)
    private val nothingOfTheRelay get() = server.requestsTo("/v1/auth").isEmpty() && graph.auth.state.value == AuthState.SignedOut
    private val nothingOfCloud get() = cloudAsked.none { it.contains("phone-pairing") }

    /** A pairing code good for five minutes from now: the bundle's own name comes back only from the pairing's verifier. */
    private fun direct() = pairingCode(n = "Lab Mac", e = System.currentTimeMillis() + 300_000)
    private fun assertPairing() {
        rule.waitUntil(15_000) { graph.agentPairing.value?.state?.value != null }
        assertEquals("Lab Mac", graph.agentPairing.value?.state?.value?.agentName)
        // The pairing screen, whether it is still linking or has already given up on a computer nobody runs here.
        rule.waitUntilAtLeastOneExists(hasText("Link your computer") or hasText("Couldn't connect"), 15_000)
        assertTrue(nothingOfTheRelay)
        assertTrue(nothingOfCloud)
    }

    /** Legacy, the relay: an account's code needs a phone that has one; a terminal's makes the account that approves it. */
    /** Both onboarding Scan QR codes, the first screen's and the guide's, say where the desktop app shows its code. */
    @Test fun theOnboardingScannersSayWhereTheCodeIs() {
        rule.setContent { CompositionLocalProvider(LocalQrScanner provides camera) { HappyApp(graph) } }
        rule.onNodeWithTag(StartTags.SCAN).performClick()
        rule.waitUntil(5_000) { camera.requests.size == 1 }
        rule.onNodeWithTag(StartTags.CONNECT).performClick()
        rule.waitUntilAtLeastOneExists(hasTestTag(InstallDesktopTags.SCAN), 5_000)
        rule.onNodeWithTag(InstallDesktopTags.SCAN).performClick()
        rule.waitUntil(5_000) { camera.requests.size == 2 }
        assertTrue(camera.requests.all { it.explains })
    }

    @Test fun happyCliCodesGoToTheRelay() {
        open()
        scan("happy:///account?abc")
        await("This code asks for a Happy CLI account. Add one on this phone first.")
        rule.onNodeWithText("OK").performClick()
        assertTrue(nothingOfTheRelay)

        val terminal = Sodium.boxKeypair()
        server.addTerminalRequest(terminal.publicKey, supportsV2 = false)
        scan(TERMINAL_URL_PREFIX + encodeBase64(terminal.publicKey, Base64Variant.Url))
        val key = encodeBase64(terminal.publicKey)
        rule.waitUntil(15_000) { synchronized(server) { server.terminalRequests.getValue(key).response != null } }
        rule.waitUntilAtLeastOneExists(hasTestTag(HomeTags.LINK), 15_000)
        val account = graph.auth.state.value as AuthState.SignedIn
        val response = synchronized(server) { server.terminalRequests.getValue(key).response!! }
        assertArrayEquals(account.credentials.secretBytes(), decryptBox(decodeBase64(response), terminal.secretKey))
        assertNull(graph.agentPairing.value)
        assertTrue(nothingOfCloud)

        // With that relay account open, the system camera's phone sign-in link still opens its confirmation.
        assertTrue(DeepLinks.offer(android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(phoneLink))))
        await("Confirm on your computer")
    }

    @Test fun aScannedDirectCodePairs() {
        open()
        scan(direct())
        assertPairing()
    }

    @Test fun aScannedLinkPageDirectCodePairsAsTheRawOne() {
        open()
        scan(direct().replace(PairingLink.PREFIX, PairingLink.WEB_PREFIX))
        assertPairing()
    }

    @Test fun aPastedLinkPageDirectCodePairsToo() {
        open()
        paste(direct().replace(PairingLink.PREFIX, PairingLink.WEB_PREFIX))
        assertPairing()
    }

    /** A computer's phone sign-in code, scanned or pasted: its confirmation, and nothing of the relay or a pairing. */
    @Test fun aPhoneSignInCodeScannedOrPastedOpensItsConfirmation() {
        open()
        scan(phoneLink)
        await("Confirm on your computer")
        rule.onNodeWithText("Cancel").performClick()
        rule.waitUntilAtLeastOneExists(hasTestTag(InstallDesktopTags.SCAN), 5_000)
        paste(phoneLink)
        await("Confirm on your computer")
        rule.onNodeWithText("Cancel").performClick()
        rule.waitUntilAtLeastOneExists(hasTestTag(InstallDesktopTags.SCAN), 5_000)
        scan("$phoneLink=")
        await("This code is invalid")
        assertTrue(nothingOfTheRelay)
        assertNull(graph.agentPairing.value)
    }
}
