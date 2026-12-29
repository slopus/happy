package com.slopus.happy.ui.connect

import android.content.Intent
import android.net.Uri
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
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.AppGraph
import com.slopus.happy.WelcomeAssignment
import com.slopus.happy.analytics.WelcomeVariant
import com.slopus.happy.auth.AuthState
import com.slopus.happy.auth.TERMINAL_URL_PREFIX
import com.slopus.happy.connection.PairingLink
import com.slopus.happy.connection.PairingStart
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
import com.slopus.happy.ui.openServerSetup
import com.slopus.happy.ui.components.PromptTags
import com.slopus.happy.ui.connection.phoneLink
import com.slopus.happy.ui.connection.offlineTransport
import com.slopus.happy.ui.connection.phoneCloud
import com.slopus.happy.ui.home.AccountMenuTags
import com.slopus.happy.ui.home.HomeTags
import kotlinx.coroutines.runBlocking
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
 * First launch, Add and the scanner on the computer screen, with a setup
 * chosen (Pair my computer) and without (the intro's Continue), plus Enter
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
        var next: ScanResult? = null
        var lastRequest: ScanRequest? = null
        override suspend fun scan(request: ScanRequest): ScanResult {
            lastRequest = request
            return next?.also { next = null } ?: ScanResult.Scanned(codes.removeFirst())
        }
    }

    private val camera = Camera()
    private val cloudAsked = CopyOnWriteArrayList<String>()
    private lateinit var server: FakeHappyServer
    private lateinit var graph: AppGraph

    @Before fun setUp() {
        server = FakeHappyServer().start()
        graph = graph(WelcomeVariant.ComputerFirst)
    }

    private fun graph(welcome: WelcomeVariant) = AppGraph(
        ApplicationProvider.getApplicationContext(), "android/test", server.url, SoftwareKeys(), databaseName = null,
        cloudHttp = phoneCloud(cloudAsked), agentTransport = { offlineTransport },
        welcome = WelcomeAssignment.fixed(welcome),
    )

    @After fun tearDown() {
        DeepLinks.pending.value?.let(DeepLinks::consume)
        server.close()
    }

    private lateinit var nav: NavHostController

    private fun launch() {
        rule.setContent { CompositionLocalProvider(LocalQrScanner provides camera) { HappyApp(graph, onNavigationReady = { nav = it }) } }
    }

    private fun open() {
        launch()
        rule.openServerSetup()
        // Pair my computer: the desktop instructions and their Scan QR code.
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
    @Test fun happyCliCodesGoToTheRelay() {
        open()
        scan("happy:///account?abc")
        await("This code asks for a Happy CLI account. Add one on this phone first.")
        rule.onNodeWithText("OK").performClick()
        assertTrue(nothingOfTheRelay)

        val terminal = Sodium.boxKeypair()
        server.addTerminalRequest(terminal.publicKey, supportsV2 = false)
        scan(TERMINAL_URL_PREFIX + encodeBase64(terminal.publicKey, Base64Variant.Url))
        await("link a terminal to Happy CLI")
        assertTrue(nothingOfTheRelay)
        rule.onNodeWithText("Continue").performClick()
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
        await("sign in on this phone")
        rule.onNodeWithText("Cancel").performClick()
        rule.onNodeWithTag(InstallDesktopTags.SCAN).assertExists()
        assertTrue(nothingOfCloud)
        scan(phoneLink)
        await("sign in on this phone")
        rule.onNodeWithText("Continue").performClick()
        await("Confirm on your computer")
        rule.onNodeWithText("Cancel").performClick()
        rule.waitUntilAtLeastOneExists(hasTestTag(InstallDesktopTags.SCAN), 5_000)
        paste(phoneLink)
        await("sign in on this phone")
        rule.onNodeWithText("Continue").performClick()
        await("Confirm on your computer")
        rule.onNodeWithText("Cancel").performClick()
        rule.waitUntilAtLeastOneExists(hasTestTag(InstallDesktopTags.SCAN), 5_000)
        scan("$phoneLink=")
        await("This code is invalid")
        assertTrue(nothingOfTheRelay)
        assertNull(graph.agentPairing.value)
    }

    private fun welcomeScan(result: ScanResult) {
        camera.next = result
        rule.onNodeWithTag(StartTags.SCAN).performClick()
        assertEquals(ScanRequest(ways = listOf(ScannerWay.EnterLink, ScannerWay.Help)), camera.lastRequest)
        rule.onNodeWithText("Switch setup?").assertDoesNotExist()
    }

    /** The intro's Continue: the computer screen with no setup chosen. */
    private fun openNeutral() {
        launch()
        rule.waitUntilAtLeastOneExists(hasTestTag(StartTags.CONTINUE), 5_000)
        rule.onNodeWithTag(StartTags.CONTINUE).performClick()
        rule.waitUntilAtLeastOneExists(hasTestTag(InstallDesktopTags.SCAN), 5_000)
    }

    /** Nothing was chosen before the computer screen, so no code is a switch: scanned or pasted, each opens its own page at once. */
    @Test fun afterTheIntroTheComputerScreenTakesAnyCodeWithoutASwitch() {
        openNeutral()
        for (read in listOf<(String) -> Unit>(::scan, ::paste)) {
            read(phoneLink)
            await("Confirm on your computer")
            rule.onNodeWithText("Switch setup?").assertDoesNotExist()
            rule.onNodeWithText("Cancel").performClick()
            rule.waitUntilAtLeastOneExists(hasTestTag(InstallDesktopTags.SCAN), 5_000)
        }
        assertEquals(listOf(ScannerWay.EnterLink, ScannerWay.Help), camera.lastRequest?.ways)
        assertTrue(nothingOfTheRelay)
        assertNull(graph.agentPairing.value)
    }

    @Test fun afterTheIntroTheComputerScreenPairsAnAgent() {
        openNeutral()
        scan(direct())
        assertPairing()
    }

    /** Nor does a Happy CLI code there make or share an account before its own approval. */
    @Test fun afterTheIntroATerminalStillWaitsForConsent() {
        openNeutral()
        val url = TERMINAL_URL_PREFIX + encodeBase64(Sodium.boxKeypair().publicKey, Base64Variant.Url)
        for ((read, start) in listOf<Pair<(String) -> Unit, PairingStart>>(::scan to PairingStart.Scan, ::paste to PairingStart.PasteLink)) {
            read(url)
            await("New Happy CLI account")
            rule.onNodeWithText("Switch setup?").assertDoesNotExist()
            assertEquals(start, nav.currentBackStackEntry!!.toRoute<TerminalRoute>().start)
            assertTrue(nothingOfTheRelay)
            rule.onNodeWithTag(TerminalScreenTags.REJECT).performClick()
            rule.waitUntilAtLeastOneExists(hasTestTag(InstallDesktopTags.SCAN), 5_000)
        }
        assertTrue(nothingOfTheRelay)
    }

    private fun offer(url: String) = assertTrue(DeepLinks.offer(Intent(Intent.ACTION_VIEW, Uri.parse(url))))

    @Test fun serverSetupIsOnePushAndRetainsItsScanner() {
        launch()
        rule.openServerSetup()
        rule.onNodeWithTag(StartTags.CONTINUE).assertDoesNotExist()
        rule.onNodeWithTag(StartTags.TOGGLE_CLOUD).performClick()
        camera.next = ScanResult.Cancelled
        rule.onNodeWithTag(StartTags.SCAN).performClick()
        assertEquals(listOf(ScannerWay.EnterLink, ScannerWay.Restore, ScannerWay.Server, ScannerWay.Help), camera.lastRequest?.ways)
        rule.onNodeWithContentDescription("Back").performClick()
        rule.waitUntilAtLeastOneExists(hasTestTag(StartTags.SCAN), 5_000)
        rule.onNodeWithTag(StartTags.TOGGLE).assertDoesNotExist()
        welcomeScan(ScanResult.Cancelled)
        rule.onNodeWithTag(StartTags.SCAN).assertExists()
    }

    @Test fun aScannedTerminalWaitsForConsentAndRejectIsFinal() = scannedTerminal()

    /** Its Scan QR code is the intro's: no setup chosen, no switch, and no account asked for. */
    @Test fun aTerminalScannedOverTheLoginWaitsForConsentToo() {
        graph = graph(WelcomeVariant.LoginFirst)
        scannedTerminal()
    }

    private fun scannedTerminal() {
        launch()
        rule.waitUntilAtLeastOneExists(hasTestTag(StartTags.SCAN), 5_000)
        val terminal = Sodium.boxKeypair()
        val url = TERMINAL_URL_PREFIX + encodeBase64(terminal.publicKey, Base64Variant.Url)
        server.addTerminalRequest(terminal.publicKey, supportsV2 = false)
        welcomeScan(ScanResult.Scanned(url))
        await("New Happy CLI account")
        assertEquals(PairingStart.Scan, nav.currentBackStackEntry!!.toRoute<TerminalRoute>().start)
        rule.onNodeWithTag(TerminalScreenTags.REJECT).performClick()
        rule.waitUntilAtLeastOneExists(hasTestTag(StartTags.SCAN), 5_000)
        assertTrue(nothingOfTheRelay)
        welcomeScan(ScanResult.Chose(ScannerWay.EnterLink))
        rule.onNodeWithTag(PromptTags.INPUT).performTextInput(url)
        rule.onNodeWithTag(PromptTags.CONFIRM).performClick()
        await("New Happy CLI account")
        assertEquals(PairingStart.PasteLink, nav.currentBackStackEntry!!.toRoute<TerminalRoute>().start)
        rule.onNodeWithTag(TerminalScreenTags.REJECT).performClick()
        rule.waitUntilAtLeastOneExists(hasTestTag(StartTags.SCAN), 5_000)
        assertTrue(nothingOfTheRelay)
        // The no-camera fallback has the very same approval policy.
        welcomeScan(ScanResult.Failed(ScanFailure.NoCamera))
        rule.onNodeWithTag(PromptTags.INPUT).performTextInput(url)
        rule.onNodeWithTag(PromptTags.CONFIRM).performClick()
        await("New Happy CLI account")
        assertEquals(PairingStart.PasteLink, nav.currentBackStackEntry!!.toRoute<TerminalRoute>().start)
        assertTrue(nothingOfTheRelay)
        rule.onNodeWithTag(TerminalScreenTags.ACCEPT).performClick()
        rule.waitUntilAtLeastOneExists(hasTestTag(HomeTags.LINK), 15_000)
        assertEquals(1, server.requestsTo("/v1/auth").size)
        val account = graph.auth.state.value as AuthState.SignedIn
        val response = synchronized(server) { server.terminalRequests.getValue(encodeBase64(terminal.publicKey)).response!! }
        assertArrayEquals(account.credentials.secretBytes(), decryptBox(decodeBase64(response), terminal.secretKey))
    }

    @Test fun addNeverGrantsTheOpenAccountToTheScannedTerminal() {
        runBlocking { graph.auth.createAccount() }
        val before = graph.auth.state.value as AuthState.SignedIn
        launch()
        rule.waitUntilAtLeastOneExists(hasTestTag(AccountMenuTags.BUTTON), 10_000)
        rule.onNodeWithTag(AccountMenuTags.BUTTON).performClick()
        rule.onNodeWithTag(AccountMenuTags.ADD).performClick()
        rule.waitUntilAtLeastOneExists(hasTestTag(StartTags.SCAN), 5_000)
        rule.onNodeWithTag(StartTags.CLOSE).assertExists()
        val terminal = Sodium.boxKeypair()
        server.addTerminalRequest(terminal.publicKey, supportsV2 = false)
        welcomeScan(ScanResult.Scanned(TERMINAL_URL_PREFIX + encodeBase64(terminal.publicKey, Base64Variant.Url)))
        await("New Happy CLI account")
        assertEquals(before, graph.auth.state.value)
        assertEquals(1, graph.accountStore.registry.value.entries.size)
        rule.onNodeWithTag(TerminalScreenTags.ACCEPT).performClick()
        // AuthRepository publishes the new active credentials after the registry write returns.
        rule.waitUntil(15_000) { graph.auth.state.value != before }
        assertEquals(2, graph.accountStore.registry.value.entries.size)
        val after = graph.auth.state.value as AuthState.SignedIn
        assertTrue(!before.credentials.secretBytes().contentEquals(after.credentials.secretBytes()))
        val response = synchronized(server) { server.terminalRequests.getValue(encodeBase64(terminal.publicKey)).response!! }
        assertArrayEquals(after.credentials.secretBytes(), decryptBox(decodeBase64(response), terminal.secretKey))
    }

    @Test fun aTerminalIntentOnColdStartNeedsOneApproval() {
        val terminal = Sodium.boxKeypair()
        offer(TERMINAL_URL_PREFIX + encodeBase64(terminal.publicKey, Base64Variant.Url))
        launch()
        await("New Happy CLI account")
        assertEquals(PairingStart.OpenedLink, nav.currentBackStackEntry!!.toRoute<TerminalRoute>().start)
        rule.onNodeWithTag(TerminalScreenTags.REJECT).performClick()
        rule.waitUntilAtLeastOneExists(hasTestTag(StartTags.SCAN), 5_000)
        assertTrue(nothingOfTheRelay)
        assertNull(DeepLinks.pending.value)
    }

    @Test fun aMalformedTerminalOrUnrelatedCodeCannotStartSignIn() {
        launch()
        welcomeScan(ScanResult.Scanned("happy://terminal?abc"))
        await("Invalid authentication URL")
        rule.onNodeWithText("OK").performClick()
        welcomeScan(ScanResult.Scanned("https://example.com/"))
        await("isn't a Happy code")
        rule.onNodeWithText("OK").performClick()
        offer("happy://terminal?abc")
        await("Invalid Connection Link")
        rule.onNodeWithTag(TerminalScreenTags.ACCEPT).assertDoesNotExist()
        assertTrue(nothingOfTheRelay && nothingOfCloud)
    }

    @Test fun theWelcomeScannerPairsAnAgent() {
        launch()
        welcomeScan(ScanResult.Scanned(direct()))
        assertPairing()
    }

    @Test fun aColdAgentLinkPairsAnAgent() {
        offer(direct().replace(PairingLink.PREFIX, PairingLink.WEB_PREFIX))
        launch()
        assertPairing()
    }

    private val invitation = "https://join.happy.engineering/#AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde"

    private fun assertInvitePreview() {
        await("Sign in to join")
        assertEquals(1, cloudAsked.count { it == "/v1/invites/preview" })
        assertTrue("/v1/invites/accept" !in cloudAsked && nothingOfCloud && nothingOfTheRelay)
    }

    @Test fun scanningAnEmailInvitationPreviewsIt() {
        launch()
        welcomeScan(ScanResult.Scanned(invitation))
        assertInvitePreview()
    }

    @Test fun aColdEmailInvitationPreviewsIt() {
        offer(invitation)
        launch()
        assertInvitePreview()
    }

    @Test fun aWarmEmailInvitationDismissesTheMenuAndPreviewsIt() {
        launch()
        rule.onNodeWithTag(StartTags.MORE).performClick()
        offer(invitation)
        assertInvitePreview()
        rule.onNodeWithTag(StartTags.MENU).assertDoesNotExist()
    }
}
