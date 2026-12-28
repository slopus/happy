package com.slopus.happy.ui.start

import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.AppGraph
import com.slopus.happy.WelcomeAssignment
import com.slopus.happy.analytics.WelcomeVariant
import com.slopus.happy.auth.AuthState
import com.slopus.happy.auth.TERMINAL_URL_PREFIX
import com.slopus.happy.connection.CloudAccountState
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.jwt
import com.slopus.happy.connection.pairingCode
import com.slopus.happy.testing.FakeHappyServer
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.HappyApp
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.connect.DeepLinks
import com.slopus.happy.ui.connect.TerminalScreenTags
import com.slopus.happy.ui.connect.parseDeepLink
import com.slopus.happy.ui.connection.CloudTags
import com.slopus.happy.ui.connection.offlineTransport
import com.slopus.happy.ui.home.AccountMenuTags
import com.slopus.happy.ui.node
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.runBlocking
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
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Actual application, native sign-in UI and CloudAccount. Only Cloud HTTP and the relay are fakes. */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AuthWelcomeTest {
    @get:Rule val rule = createAndroidComposeRule<androidx.activity.ComponentActivity>()
    private val server = FakeHappyServer().start()
    private val asked = CopyOnWriteArrayList<String>()
    private lateinit var graph: AppGraph
    private val account get() = checkNotNull(graph.cloudAccount)
    private val skip = "Continue without an account"
    private val terminal = TERMINAL_URL_PREFIX + "AQ" + "A".repeat(41)

    @After fun tearDown() {
        DeepLinks.pending.value?.let(DeepLinks::consume)
        server.close()
    }

    private val tokenOwners = CopyOnWriteArrayList<String>()
    @Volatile private var failSecond = false
    @Volatile private var emptyChat = false
    @Volatile private var emptySecond = false
    private val creates = CopyOnWriteArrayList<String>()
    @Volatile private var member = "user"

    private fun launch(variant: WelcomeVariant, existing: Boolean = false, adding: Boolean = false, two: Boolean = false) {
        val http = OkHttpClient.Builder().addInterceptor { chain ->
            val request = chain.request()
            val path = request.url.encodedPath
            asked += path
            val owner = if (request.header("Authorization") == "Bearer ${jwt("${HappyCloud.api!!.value}/", tag = "second")}") "second" else "user"
            val (code, body) = when (path) {
                "/v2/auth/email/start" -> 202 to "{}"
                "/v2/auth/email/verify" -> 200 to """{"id_token":"${jwt("happy", tag = "id")}","expires_in":300}"""
                "/v1/session" -> 200 to """{"access_token":"${jwt("${HappyCloud.api!!.value}/", tag = member)}","refresh_token":"test","expires_in":3600}"""
                "/v1/me" -> 200 to if (owner == "second") """{"account":{"id":"second","email":"sam@example.org","username":"sam"}}"""
                    else """{"account":{"id":"user","email":"ada@example.org","username":"ada"}}"""
                "/v1/servers" -> if (request.method == "POST") {
                    creates += owner
                    422 to "{}"
                } else if (emptyChat || emptySecond && owner == "second") 200 to """{"account":{"id":"$owner"},"servers":[],"onboarding_chat":true}"""
                else if (owner == "second" && failSecond) 503 to "{}" else 200 to """{"account":{"id":"$owner"},"servers":[
                    {"id":"shared","name":"studio","displayName":"Studio","url":"https://studio.happy-clusters.com"},
                    {"id":"private-$owner","name":"private-$owner","private":true,"url":"https://private-$owner.happy-clusters.com"}]}"""
                "/v1/servers/shared/token" -> { tokenOwners += owner; 503 to "{}" }
                "/v1/invites/preview" -> 200 to """{"server":{"name":"acme","displayName":"Acme","image":null},"inviter":null,"roleName":"Member","expiresAt":"2030-12-05T10:00:00Z"}"""
                else -> 404 to "{}"
            }
            Response.Builder().request(request).protocol(Protocol.HTTP_1_1).code(code).message("test").body(body.toResponseBody()).build()
        }.build()
        graph = AppGraph(ApplicationProvider.getApplicationContext(), "android/test", server.url, SoftwareKeys(), databaseName = null,
            cloudHttp = http, agentTransport = { offlineTransport }, welcome = WelcomeAssignment.fixed(variant))
        if (existing) runBlocking { account.verifyEmail("ada@example.org", "123456") }
        if (two) runBlocking {
            account.leavePicker()
            member = "second"
            account.verifyEmail("sam@example.org", "123456")
            account.leavePicker()
        }
        if (adding) runBlocking { graph.auth.createAccount() }
        rule.setContent { HappyApp(graph) }
        if (adding) {
            waitFor(AccountMenuTags.BUTTON)
            rule.node(AccountMenuTags.BUTTON).performClick()
            rule.node(AccountMenuTags.ADD).performClick()
        }
    }

    private fun waitFor(tag: String) = rule.waitUntilAtLeastOneExists(hasTestTag(tag), 15_000)

    private fun swipeThroughStandardGallery(variant: WelcomeVariant) {
        launch(variant)
        waitFor(CloudTags.EMAIL_SIGN_IN)
        val controls = listOf(CloudTags.GOOGLE, CloudTags.PRIMARY, CloudTags.SECONDARY, CloudTags.EMAIL_SIGN_IN) +
            if (variant == WelcomeVariant.AuthFirst) listOf(CloudTags.SKIP_ACCOUNT) else emptyList()
        val bounds = controls.associateWith { rule.node(it).assertIsDisplayed().bounds }
        val dots = rule.node(StartGalleryTags.DOTS).bounds
        rule.node(StartGalleryTags.dot(4)).assertDoesNotExist()
        assertEquals(4, StartSlides.size)
        StartSlides.forEachIndexed { page, slide ->
            if (page > 0) rule.node(StartGalleryTags.PAGER).performTouchInput { swipeLeft() }
            rule.node(StartGalleryTags.dot(page)).assertIsSelected()
            rule.node(StartGalleryTags.art(page)).assertIsDisplayed()
            rule.node(StartGalleryTags.title(page)).assertTextEquals(graph.string(slide.title))
            rule.node(StartGalleryTags.body(page)).assertTextEquals(graph.string(slide.body))
            assertEquals(dots, rule.node(StartGalleryTags.DOTS).bounds)
            bounds.forEach { (tag, at) -> assertEquals(at, rule.node(tag).assertIsDisplayed().bounds) }
        }
        rule.mainClock.autoAdvance = false
        rule.mainClock.advanceTimeBy(StartGallerySpec.ADVANCE_MILLIS + 1_000)
        rule.node(StartGalleryTags.dot(0)).assertIsSelected()
        rule.mainClock.autoAdvance = true
    }

    @Test @Config(qualifiers = "w360dp-h640dp-xhdpi")
    fun compactWelcomeKeepsVisibleSkipUnderTheStandardSlides() = swipeThroughStandardGallery(WelcomeVariant.AuthFirst)

    @Test fun menuWelcomeKeepsTheStandardSlides() = swipeThroughStandardGallery(WelcomeVariant.AuthMenu)

    @Test fun requiredWelcomeKeepsTheStandardSlides() = swipeThroughStandardGallery(WelcomeVariant.AuthRequired)

    private fun signIn() {
        waitFor(CloudTags.EMAIL_SIGN_IN)
        rule.node(StartGalleryTags.GALLERY).assertIsDisplayed()
        rule.node(CloudTags.SLIDES).assertDoesNotExist()
        rule.onNodeWithText("Happy Cloud", substring = true).assertDoesNotExist()
        rule.node(CloudTags.EMAIL_SIGN_IN).performClick()
        waitFor(CloudTags.EMAIL)
        rule.onNodeWithText("email you a code to continue", substring = true).assertExists()
        rule.onNodeWithText("Happy Cloud", substring = true).assertDoesNotExist()
        rule.node(CloudTags.EMAIL).performTextInput("ada@example.org")
        rule.node(CloudTags.EMAIL).performImeAction()
        waitFor(CloudTags.EMAIL_CODE)
        rule.onNodeWithText("Happy Cloud", substring = true).assertDoesNotExist()
        rule.node(CloudTags.EMAIL_CODE).performTextInput("123456")
        rule.waitUntil(10_000) { account.state.value == CloudAccountState.SignedIn }
    }

    private fun qr() {
        waitFor(StartTags.SCAN)
        rule.node(StartTags.SCAN_HINT).assertIsDisplayed()
        rule.node(CloudTags.EMAIL_SIGN_IN).assertDoesNotExist()
        assertFalse(asked.any { it.startsWith("/v1/servers") })
        assertNull(graph.agentPairing.value)
    }

    @Test fun visibleSkipMakesNoAccountAndKeepsTheScannerClosed() {
        launch(WelcomeVariant.AuthFirst)
        waitFor(CloudTags.SKIP_ACCOUNT)
        rule.onNodeWithText(skip).performClick()
        qr()
        assertFalse(account.signedIn())
        assertTrue(asked.isEmpty())
        assertEquals(AuthState.SignedOut, graph.auth.state.value)
    }

    @Test fun menuOnlySkipAppearsOnceInTheMenu() {
        launch(WelcomeVariant.AuthMenu)
        waitFor(CloudTags.EMAIL_SIGN_IN)
        rule.onNodeWithText(skip).assertDoesNotExist()
        rule.node(CloudTags.MENU).performClick()
        rule.onNodeWithText(skip).performClick()
        qr()
        assertFalse(account.signedIn())
    }

    @Test fun requiredHasOnlyHelpAndCanCloseAddWithoutChangingAccount() {
        launch(WelcomeVariant.AuthRequired, adding = true)
        val before = graph.auth.state.value
        waitFor(CloudTags.EMAIL_SIGN_IN)
        rule.node(CloudTags.MENU).performClick()
        rule.onNodeWithText(skip).assertDoesNotExist()
        rule.onNodeWithText("Get help").assertIsDisplayed()
        rule.onNodeWithTag(StartTags.CLOSE).performClick()
        waitFor(AccountMenuTags.BUTTON)
        assertEquals(before, graph.auth.state.value)
        assertFalse(account.signedIn())
    }

    @Test fun closingRequiredAddDiscardsItsPendingTerminal() {
        launch(WelcomeVariant.AuthRequired, adding = true)
        waitFor(CloudTags.EMAIL_SIGN_IN)
        val before = graph.auth.state.value
        DeepLinks.offer(checkNotNull(parseDeepLink(terminal)))
        rule.waitForIdle()
        assertNotNull(DeepLinks.pending.value)
        rule.node(TerminalScreenTags.ACCEPT).assertDoesNotExist()
        rule.node(StartTags.CLOSE).performClick()
        waitFor(AccountMenuTags.BUTTON)
        rule.waitUntil(10_000) { DeepLinks.pending.value == null }
        rule.node(TerminalScreenTags.ACCEPT).assertDoesNotExist()
        assertEquals(before, graph.auth.state.value)
    }

    @Test fun onlyTheOptionalAssignmentThatRecordedASkipCanRestoreIt() {
        for (variant in WelcomeVariant.entries) {
            for (previous in WelcomeVariant.entries) {
                val optional = variant == WelcomeVariant.AuthFirst || variant == WelcomeVariant.AuthMenu
                assertEquals(optional && previous == variant, canSkipWelcome(variant, previous))
            }
            val direct = variant == WelcomeVariant.Classic || variant == WelcomeVariant.QrFirst
            assertEquals(if (direct) variant else null, variant.welcomeExposure())
        }
    }

    private fun servers() {
        waitFor("cloud.row.user.shared")
        rule.node("cloud.row.user.private-user").assertIsDisplayed()
        rule.onNodeWithText("Your servers").assertIsDisplayed()
        rule.onNodeWithText("Scan QR code").assertIsDisplayed()
        rule.node(CloudTags.ADD_ACCOUNT).assertIsDisplayed()
        rule.node(CloudTags.EMAIL_SIGN_IN).assertDoesNotExist()
        assertTrue(tokenOwners.isEmpty())
    }

    @Test fun theBarsMenuSetsUpAServerOnceThereAreServers() {
        launch(WelcomeVariant.AuthFirst, existing = true)
        servers()
        rule.node(CloudTags.MENU).performClick()
        rule.onNodeWithText("Get help").assertIsDisplayed()
        rule.onNodeWithText("Add account").assertIsDisplayed()
        rule.onNodeWithText("Set up a server").performClick()
        waitFor(StartTags.TOGGLE)
    }

    @Test fun emailVerificationShowsAvailableServersImmediately() {
        launch(WelcomeVariant.AuthFirst)
        signIn()
        servers()
        assertTrue(account.signedIn())
        assertEquals(1, asked.count { it == "/v1/session" })
    }

    @Test fun aValidSessionNeedsNoSecondSignIn() {
        launch(WelcomeVariant.AuthRequired, existing = true)
        servers()
        assertTrue(account.signedIn())
        assertEquals(1, asked.count { it == "/v1/session" })
    }

    @Test fun splashHasBothMembershipsAndTapsUseTheRowOwner() {
        launch(WelcomeVariant.QrFirst, existing = true, two = true)
        servers()
        waitFor("cloud.row.second.shared")
        rule.node("cloud.row.second.private-second").assertIsDisplayed()
        assertNull(account.selected)
        System.getenv("HAPPY_SHOTS_DIR")?.let { directory ->
            val file = File(File(directory).apply { mkdirs() }, "android-grouped.png")
            val image = rule.onRoot().captureToImage().asAndroidBitmap()
            file.outputStream().use { image.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }
        }
        rule.onNode(hasTestTag(CloudTags.server("studio")) and hasAnyAncestor(hasTestTag("cloud.row.second.shared")), useUnmergedTree = true).performClick()
        rule.waitForIdle()
        assertEquals("second", account.selected?.id)
        rule.waitUntil(10_000) { rule.onRoot().fetchSemanticsNode(); tokenOwners.isNotEmpty() }
        assertEquals(listOf("second"), tokenOwners.toList())
    }

    @Test fun addKeepsTheGoodAccountUsableAndRetriesOnlyTheFailedOne() {
        failSecond = true
        launch(WelcomeVariant.Classic, existing = true, two = true, adding = true)
        servers()
        waitFor("cloud.retry.second")
        val before = asked.count { it == "/v1/servers" }
        failSecond = false
        rule.node("cloud.retry.second").performClick()
        waitFor("cloud.row.second.shared")
        assertEquals(before + 1, asked.count { it == "/v1/servers" })
        assertNull(account.selected)
    }

    private fun emptyDirectory(adding: Boolean) {
        emptyChat = true
        launch(if (adding) WelcomeVariant.Classic else WelcomeVariant.AuthFirst, existing = true, two = true, adding = adding)
        rule.waitUntilAtLeastOneExists(hasText("No servers yet"), 15_000)
        rule.onNodeWithText("No servers yet").assertIsDisplayed() // Exactly one of each, shared by all empty accounts.
        rule.onNodeWithText("Open Happy Desktop and scan the QR code it shows.").assertIsDisplayed()
        rule.onNodeWithText("Scan QR code").assertIsDisplayed()
        rule.node(CloudTags.ADD_ACCOUNT).assertDoesNotExist()
        rule.node("cloud.create.user").assertDoesNotExist()
        rule.node("cloud.create.second").assertDoesNotExist()
        rule.node(CloudTags.NAME).assertDoesNotExist()
        assertEquals(emptyList<String>(), creates.toList())
        assertNull(account.selected)
        if (!adding) System.getenv("HAPPY_SHOTS_DIR")?.let { directory ->
            val file = File(File(directory).apply { mkdirs() }, "android-empty.png")
            val image = rule.onRoot().captureToImage().asAndroidBitmap()
            file.outputStream().use { image.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }
        }
        if (adding) {
            rule.node(CloudTags.MENU).performClick()
            rule.onNodeWithText("Get help").assertIsDisplayed()
            rule.onNodeWithText("Set up a server").assertDoesNotExist()
            rule.onNodeWithText("Add account").assertDoesNotExist()
        } else {
            rule.node("cloud.account.menu.second").performClick()
            rule.onNodeWithText("Sign out").assertIsDisplayed()
        }
    }

    @Test fun emptySplashOnlyOffersScanningDesktop() = emptyDirectory(adding = false)
    @Test fun emptyAddOnlyOffersScanningDesktop() = emptyDirectory(adding = true)

    @Test fun emptyGroupsCannotCreateAlongsideAWorkingAccount() {
        emptySecond = true
        launch(WelcomeVariant.AuthMenu, existing = true, two = true)
        servers()
        waitFor("cloud.empty.second")
        rule.node("cloud.create.second").assertDoesNotExist()
        rule.node("cloud.create.user").assertIsDisplayed()
        assertTrue(creates.isEmpty())
    }

    @Test fun addingAnotherAccountKeepsTheNormalProviders() {
        launch(WelcomeVariant.AuthMenu, existing = true)
        servers()
        rule.node(CloudTags.ADD_ACCOUNT).performClick()
        waitFor(CloudTags.EMAIL_SIGN_IN)
        rule.node(CloudTags.GOOGLE).assertIsDisplayed()
    }

    @Test fun requiredDefersColdTerminalUntilEmailSignInThenWaitsForApproval() {
        DeepLinks.offer(checkNotNull(parseDeepLink(terminal)))
        launch(WelcomeVariant.AuthRequired)
        waitFor(CloudTags.EMAIL_SIGN_IN)
        assertNotNull(DeepLinks.pending.value)
        rule.node(TerminalScreenTags.ACCEPT).assertDoesNotExist()
        signIn()
        waitFor(TerminalScreenTags.REJECT)
        assertNull(DeepLinks.pending.value)
        assertTrue(server.requestsTo("/v1/auth").isEmpty())
        rule.node(TerminalScreenTags.REJECT).performClick()
        servers()
    }

    @Test fun requiredDefersWarmAgentLinkUntilSignIn() {
        launch(WelcomeVariant.AuthRequired)
        waitFor(CloudTags.EMAIL_SIGN_IN)
        DeepLinks.offer(checkNotNull(parseDeepLink(pairingCode(n = "Lab Mac", e = System.currentTimeMillis() + 300_000))))
        rule.waitForIdle()
        assertNull(graph.agentPairing.value)
        assertNotNull(DeepLinks.pending.value)
        signIn()
        rule.waitUntil(10_000) { graph.agentPairing.value?.state?.value?.agentName == "Lab Mac" }
        assertNull(DeepLinks.pending.value)
    }

    @Test fun newerInviteSupersedesHeldTerminalAndKeepsConsent() {
        DeepLinks.offer(checkNotNull(parseDeepLink(terminal)))
        launch(WelcomeVariant.AuthRequired)
        waitFor(CloudTags.EMAIL_SIGN_IN)
        DeepLinks.offer(checkNotNull(parseDeepLink("https://join.happy.engineering/#AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde")))
        rule.waitUntil(10_000) { "/v1/invites/preview" in asked }
        assertFalse("/v1/invites/accept" in asked)
        assertNull(DeepLinks.pending.value)
        assertTrue(server.requestsTo("/v1/auth").isEmpty())
    }
}
