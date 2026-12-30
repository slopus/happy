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
import androidx.compose.ui.test.performTextReplacement
import androidx.navigation.NavDestination.Companion.hasRoute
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
import com.slopus.happy.crypto.SecretKeyBackup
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
import com.slopus.happy.ui.home.AccountMenuTags
import com.slopus.happy.ui.home.HomeTags
import kotlinx.coroutines.runBlocking
import com.slopus.happy.ui.onboarding.RestoreTags
import com.slopus.happy.ui.start.InstallDesktopTags
import com.slopus.happy.ui.start.StartTags
import com.slopus.happy.ui.start.pages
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
 * The scanner and Enter link manually from every screen before anybody
 * signs in: either first screen's ⋮, the computer's Scan QR code and its ⋮,
 * and Add's. In the whole app with nothing on the phone, reading each code
 * Happy shows: a Happy CLI terminal's and account's (the relay), an agent's
 * `happy://direct?` and the same bundle on `link.happy.page`, a computer's
 * phone sign-in and an invite. Each ends in its own flow and in no other,
 * with no setup to switch. Only the camera and the two HTTP services are
 * stood in for.
 */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ScannerPathsTest {
    @get:Rule val rule = createComposeRule()

    private class Camera : QrScanner {
        var next: ScanResult? = null
        var lastRequest: ScanRequest? = null
        override suspend fun scan(request: ScanRequest): ScanResult {
            lastRequest = request
            return checkNotNull(next).also { next = null }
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

    /** Where the scanner and Enter link manually are, signed out. */
    private enum class From(val variant: WelcomeVariant, val screen: String) {
        FirstA(WelcomeVariant.ComputerFirst, StartTags.CONTENT),
        FirstB(WelcomeVariant.LoginFirst, StartTags.CONTENT),
        Computer(WelcomeVariant.ComputerFirst, InstallDesktopTags.SCAN),
    }
    private var from = From.Computer

    private fun back() = rule.waitUntilAtLeastOneExists(hasTestTag(from.screen), 5_000)

    private fun open(from: From = From.Computer) {
        this.from = from
        if (from.variant != graph.welcome.variant) graph = graph(from.variant)
        launch()
        rule.waitUntilAtLeastOneExists(hasTestTag(StartTags.CONTENT), 5_000)
        if (from == From.Computer) rule.onNodeWithTag(StartTags.CONTINUE).performClick()
        back()
    }

    private fun scan(code: String) = scan(ScanResult.Scanned(code))

    private fun scan(result: ScanResult) {
        camera.next = result
        if (from == From.Computer) rule.onNodeWithTag(InstallDesktopTags.SCAN).performClick() else {
            rule.onNodeWithTag(StartTags.MORE).performClick()
            rule.onNodeWithTag(StartTags.SCAN).performClick()
        }
        rule.waitForIdle()
        assertEquals(ScanRequest(ways = listOf(ScannerWay.EnterLink, ScannerWay.Help)), camera.lastRequest)
        rule.onNodeWithText("Switch setup?").assertDoesNotExist()
    }

    private fun paste(link: String) {
        rule.onNodeWithContentDescription("More").performClick()
        rule.onNodeWithText("Enter link manually").performClick()
        type(link)
    }

    private fun type(link: String) {
        rule.onNodeWithTag(PromptTags.INPUT).performTextInput(link)
        rule.onNodeWithTag(PromptTags.CONFIRM).performClick()
        rule.waitForIdle()
        rule.onNodeWithText("Switch setup?").assertDoesNotExist()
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

    /** An account's code needs a phone that has one, and makes nothing. */
    @Test fun aHappyCliAccountsCodeSaysWhatItNeeds() {
        open()
        scan("happy:///account?abc")
        await("This code asks for a Happy CLI account. Add one on this phone first.")
        rule.onNodeWithText("OK").performClick()
        assertTrue(nothingOfTheRelay)
    }

    private fun pairs(from: From) {
        open(from)
        scan(direct())
        assertPairing()
    }

    @Test fun aSelfHostedCodeScannedOnTheComputerPairs() = pairs(From.Computer)
    @Test fun aSelfHostedCodeScannedOnTheSlidesPairs() = pairs(From.FirstA)
    @Test fun aSelfHostedCodeScannedOnTheLoginPairs() = pairs(From.FirstB)

    @Test fun aScannedLinkPageDirectCodePairsAsTheRawOne() {
        open()
        scan(direct().replace(PairingLink.PREFIX, PairingLink.WEB_PREFIX))
        assertPairing()
    }

    private fun pairsPasted(from: From) {
        open(from)
        paste(direct().replace(PairingLink.PREFIX, PairingLink.WEB_PREFIX))
        assertPairing()
    }

    @Test fun aSelfHostedLinkPastedOnTheComputerPairs() = pairsPasted(From.Computer)
    @Test fun aSelfHostedLinkPastedOnTheSlidesPairs() = pairsPasted(From.FirstA)
    @Test fun aSelfHostedLinkPastedOnTheLoginPairs() = pairsPasted(From.FirstB)

    /** Happy Desktop's code, scanned and pasted: its confirmation at once, nothing of the relay or a pairing, and Cancel comes back. */
    private fun desktopsCode(from: From) {
        open(from)
        for (read in listOf<(String) -> Unit>(::scan, ::paste)) {
            read(phoneLink)
            await("Confirm on your computer")
            assertEquals(1, nav.pages.count { it.destination.hasRoute<com.slopus.happy.ui.connection.PhoneSignInRoute>() })
            rule.onNodeWithText("Cancel").performClick()
            back()
        }
        scan("$phoneLink=")
        await("This code is invalid")
        assertTrue(nothingOfTheRelay)
        assertNull(graph.agentPairing.value)
    }

    @Test fun desktopsCodeOnTheComputerOpensItsConfirmation() = desktopsCode(From.Computer)
    @Test fun desktopsCodeOnTheSlidesOpensItsConfirmation() = desktopsCode(From.FirstA)
    @Test fun desktopsCodeOnTheLoginOpensItsConfirmation() = desktopsCode(From.FirstB)

    private fun offer(url: String) = assertTrue(DeepLinks.offer(Intent(Intent.ACTION_VIEW, Uri.parse(url))))

    /** A Happy CLI terminal's: nothing is made or shared before its own approval, Reject is final, and Accept opens the CLI's home. */
    private fun terminal(from: From) {
        open(from)
        val terminal = Sodium.boxKeypair()
        val url = TERMINAL_URL_PREFIX + encodeBase64(terminal.publicKey, Base64Variant.Url)
        server.addTerminalRequest(terminal.publicKey, supportsV2 = false)
        val asks = { start: PairingStart ->
            await("New Happy CLI account")
            assertEquals(start, nav.currentBackStackEntry!!.toRoute<TerminalRoute>().start)
            assertTrue(nothingOfTheRelay)
        }
        val reject = {
            rule.onNodeWithTag(TerminalScreenTags.REJECT).performClick()
            back()
            assertTrue(nothingOfTheRelay)
        }
        scan(url)
        asks(PairingStart.Scan)
        reject()
        paste(url)
        asks(PairingStart.PasteLink)
        reject()
        scan(ScanResult.Chose(ScannerWay.EnterLink))
        type(url)
        asks(PairingStart.PasteLink)
        reject()
        // The no-camera fallback has the very same approval policy.
        scan(ScanResult.Failed(ScanFailure.NoCamera))
        type(url)
        asks(PairingStart.PasteLink)
        rule.onNodeWithTag(TerminalScreenTags.ACCEPT).performClick()
        rule.waitUntilAtLeastOneExists(hasTestTag(HomeTags.LINK), 15_000)
        assertEquals(1, server.requestsTo("/v1/auth").size)
        val account = graph.auth.state.value as AuthState.SignedIn
        val response = synchronized(server) { server.terminalRequests.getValue(encodeBase64(terminal.publicKey)).response!! }
        assertArrayEquals(account.credentials.secretBytes(), decryptBox(decodeBase64(response), terminal.secretKey))
        assertNull(graph.agentPairing.value)
        assertTrue(nothingOfCloud)
        // With that relay account open, the system camera's phone sign-in link still opens its confirmation.
        offer(phoneLink)
        await("Confirm on your computer")
    }

    @Test fun aTerminalOnTheComputerWaitsForConsent() = terminal(From.Computer)
    @Test fun aTerminalOnTheSlidesWaitsForConsent() = terminal(From.FirstA)
    @Test fun aTerminalOnTheLoginWaitsForConsent() = terminal(From.FirstB)

    /** Restore Happy CLI account, unchanged: this phone's code for another one, or the secret key, and then the CLI's home. */
    private fun restores(from: From) {
        open(from)
        rule.onNodeWithContentDescription("More").performClick()
        rule.onNodeWithTag(StartTags.RESTORE).performClick()
        rule.waitUntilAtLeastOneExists(hasTestTag(RestoreTags.QR_CODE), 5_000)
        rule.onNodeWithText("Use a secret key instead").performClick()
        rule.onNodeWithTag(RestoreTags.KEY_INPUT).performTextReplacement(SecretKeyBackup.format(encodeBase64(server.secret, Base64Variant.Url)))
        rule.onNodeWithText("Restore").performClick()
        rule.waitUntilAtLeastOneExists(hasTestTag(HomeTags.LINK), 15_000)
        assertArrayEquals(server.secret, (graph.auth.state.value as AuthState.SignedIn).credentials.secretBytes())
        assertTrue(nothingOfCloud)
    }

    @Test fun theComputerRestoresAHappyCliAccount() = restores(From.Computer)
    @Test fun theSlidesRestoreAHappyCliAccount() = restores(From.FirstA)
    @Test fun theLoginRestoresAHappyCliAccount() = restores(From.FirstB)

    private fun addGrantsNothing(variant: WelcomeVariant, from: From) {
        graph = graph(variant)
        runBlocking { graph.auth.createAccount() }
        val before = graph.auth.state.value as AuthState.SignedIn
        this.from = from
        launch()
        rule.waitUntilAtLeastOneExists(hasTestTag(AccountMenuTags.BUTTON), 10_000)
        rule.onNodeWithTag(AccountMenuTags.BUTTON).performClick()
        rule.onNodeWithTag(AccountMenuTags.ADD).performClick()
        back()
        rule.onNodeWithTag(StartTags.CLOSE).assertExists()
        val terminal = Sodium.boxKeypair()
        server.addTerminalRequest(terminal.publicKey, supportsV2 = false)
        scan(TERMINAL_URL_PREFIX + encodeBase64(terminal.publicKey, Base64Variant.Url))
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

    @Test fun addNeverGrantsTheOpenAccountToTheScannedTerminal() = addGrantsNothing(WelcomeVariant.ComputerFirst, From.Computer)
    @Test fun norDoesAddOnTheLogin() = addGrantsNothing(WelcomeVariant.LoginFirst, From.FirstB)

    @Test fun aTerminalIntentOnColdStartNeedsOneApproval() {
        val terminal = Sodium.boxKeypair()
        offer(TERMINAL_URL_PREFIX + encodeBase64(terminal.publicKey, Base64Variant.Url))
        launch()
        await("New Happy CLI account")
        assertEquals(PairingStart.OpenedLink, nav.currentBackStackEntry!!.toRoute<TerminalRoute>().start)
        rule.onNodeWithTag(TerminalScreenTags.REJECT).performClick()
        rule.waitUntilAtLeastOneExists(hasTestTag(StartTags.CONTENT), 5_000)
        assertTrue(nothingOfTheRelay)
        assertNull(DeepLinks.pending.value)
    }

    @Test fun aMalformedTerminalOrUnrelatedCodeCannotStartSignIn() {
        open(From.FirstA)
        scan("happy://terminal?abc")
        await("Invalid authentication URL")
        rule.onNodeWithText("OK").performClick()
        scan("https://example.com/")
        await("isn't a Happy code")
        rule.onNodeWithText("OK").performClick()
        offer("happy://terminal?abc")
        await("Invalid Connection Link")
        rule.onNodeWithTag(TerminalScreenTags.ACCEPT).assertDoesNotExist()
        assertTrue(nothingOfTheRelay && nothingOfCloud)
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

    private fun previews(from: From) {
        open(from)
        scan(invitation)
        assertInvitePreview()
    }

    @Test fun anInvitationScannedOnTheComputerPreviewsIt() = previews(From.Computer)
    @Test fun anInvitationScannedOnTheSlidesPreviewsIt() = previews(From.FirstA)
    @Test fun anInvitationScannedOnTheLoginPreviewsIt() = previews(From.FirstB)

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
