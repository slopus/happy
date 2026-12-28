package com.slopus.happy.ui.start

import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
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
    @Volatile private var failFirst = false
    @Volatile private var failSecond = false
    @Volatile private var emptyChat = false
    @Volatile private var emptySecond = false
    private val creates = CopyOnWriteArrayList<String>()
    /** An account with no servers, whose list says whether a new one gets the onboarding chat; null: the accounts above. */
    @Volatile private var chatOffered: Boolean? = null
    @Volatile private var chatOpen = false
    @Volatile private var chatCreate: () -> Pair<Int, String> = { chatOpen = true; 200 to """{"server":$chatServer}""" }
    /** The list isn't answered until this is down. */
    private var listing = java.util.concurrent.CountDownLatch(0)
    private val chatServer = """{"id":"chat","name":"tmp-1","url":"https://tmp-1.happy-clusters.com","onboarding_chat_open":true}"""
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
                    val sent = okio.Buffer().also { request.body!!.writeTo(it) }.readUtf8()
                    if ("\"onboarding_chat\":true" in sent) chatCreate() else 422 to "{}"
                } else if (chatOffered != null) {
                    listing.await()
                    200 to """{"account":{"id":"$owner"},"servers":[${if (chatOpen) chatServer else ""}],"onboarding_chat":$chatOffered}"""
                } else if (emptyChat || emptySecond && owner == "second") 200 to """{"account":{"id":"$owner"},"servers":[],"onboarding_chat":true}"""
                else if (failFirst || owner == "second" && failSecond) 503 to "{}" else 200 to """{"account":{"id":"$owner"},"servers":[
                    {"id":"shared","name":"studio","displayName":"Studio","url":"https://studio.happy-clusters.com"},
                    {"id":"private-$owner","name":"private-$owner","private":true,"url":"https://private-$owner.happy-clusters.com"}]}"""
                "/v1/servers/shared/token" -> { tokenOwners += owner; 503 to "{}" }
                "/v1/servers/chat/onboarding-chat" -> {
                    if (request.url.queryParameter("wait") != "0") Thread.sleep(50)
                    200 to """{"status":"waiting","items":[{"id":"a1","role":"agent","text":"What are you building?","created_at":"2026-12-21T00:00:00Z"}],
                        "cursor":"c1","awaiting":"a1","input":{"kind":"text"},"server":$chatServer}"""
                }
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

    /** The intro of both new welcomes, and its Continue. */
    private fun intro() {
        waitFor(StartTags.CONTINUE)
        rule.node(StartTags.SCAN).assertIsDisplayed()
        rule.node(StartTags.TOGGLE).assertDoesNotExist()
        rule.node(CloudTags.EMAIL_SIGN_IN).assertDoesNotExist()
    }

    private fun next(tag: String) {
        intro()
        rule.node(StartTags.CONTINUE).performClick()
        waitFor(tag)
    }

    private fun email(introduced: Boolean = true) {
        rule.node(CloudTags.EMAIL_SIGN_IN).performClick()
        waitFor(CloudTags.EMAIL)
        if (introduced) {
            rule.onNodeWithText("email you a code to continue", substring = true).assertExists()
            rule.onNodeWithText("Happy Cloud", substring = true).assertDoesNotExist()
        }
        rule.node(CloudTags.EMAIL).performTextInput("ada@example.org")
        rule.node(CloudTags.EMAIL).performImeAction()
        waitFor(CloudTags.EMAIL_CODE)
        if (introduced) rule.onNodeWithText("Happy Cloud", substring = true).assertDoesNotExist()
        rule.node(CloudTags.EMAIL_CODE).performTextInput("123456")
        rule.waitUntil(10_000) { account.state.value == CloudAccountState.SignedIn }
    }

    /** From the intro through the sign-in after it. */
    private fun signIn() {
        next(CloudTags.EMAIL_SIGN_IN)
        email()
    }

    private fun computer() {
        waitFor(InstallDesktopTags.SCAN)
        rule.waitUntilDoesNotExist(hasTestTag(CloudTags.EMAIL_SIGN_IN), 5_000)
        rule.node(StartTags.CONTINUE).assertDoesNotExist()
        assertNull(graph.agentPairing.value)
        assertTrue(creates.isEmpty())
    }

    private fun back() = rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }

    @Test fun continueOnComputerFirstOpensTheComputerScreenAndAsksForNothing() {
        launch(WelcomeVariant.ComputerFirst)
        next(InstallDesktopTags.SCAN)
        computer()
        assertTrue(asked.isEmpty())
        back()
        intro()
    }

    @Test fun theAccountStepIsStillAndOptional() {
        launch(WelcomeVariant.AccountFirstThenComputer)
        next(CloudTags.EMAIL_SIGN_IN)
        rule.onNodeWithText("Create your account").assertIsDisplayed()
        rule.onNodeWithText("Next, you’ll link your computer.", substring = true).assertIsDisplayed()
        for (provider in listOf(CloudTags.GOOGLE, CloudTags.PRIMARY, CloudTags.SECONDARY, CloudTags.EMAIL_SIGN_IN)) rule.node(provider).assertIsDisplayed()
        // The slides were seen on the intro: one page here, with no dots and nothing to swipe to.
        rule.node(StartGalleryTags.dot(0)).assertDoesNotExist()
        rule.node(StartGalleryTags.art(1)).assertDoesNotExist()
        rule.node(CloudTags.SLIDES).assertDoesNotExist()
        rule.node(StartTags.SCAN).assertDoesNotExist()
        rule.onNodeWithText("Happy Cloud", substring = true).assertDoesNotExist()
        rule.onNodeWithText(skip).performClick()
        computer()
        assertFalse(account.signedIn())
        assertTrue(asked.isEmpty())
        assertEquals(AuthState.SignedOut, graph.auth.state.value)
        back()
        waitFor(CloudTags.SKIP_ACCOUNT)
        back()
        intro()
    }

    @Test fun aNewAccountGoesToTheComputerAndBackToTheIntro() {
        emptyChat = true
        launch(WelcomeVariant.AccountFirstThenComputer)
        signIn()
        computer()
        assertTrue(account.signedIn())
        back()
        // Neither the sign-in nor Your servers, which would have nothing to show.
        intro()
        // Signed in already, Continue asks for nothing again.
        next(InstallDesktopTags.SCAN)
        computer()
        assertEquals(1, asked.count { it == "/v1/session" })
    }

    @Test fun anAccountWithServersGoesToThemAndBackToTheIntro() {
        launch(WelcomeVariant.AccountFirstThenComputer)
        signIn()
        servers()
        assertTrue(creates.isEmpty())
        back()
        intro()
    }

    /** login-first: the four ways under the slides, and no Continue. */
    private fun login() {
        waitFor(CloudTags.EMAIL_SIGN_IN)
        for (tag in listOf(CloudTags.GOOGLE, CloudTags.PRIMARY, CloudTags.SECONDARY, CloudTags.EMAIL_SIGN_IN, StartTags.OR, StartTags.SCAN)) rule.node(tag).assertIsDisplayed()
        rule.node(StartGalleryTags.dot(3)).assertIsDisplayed()
        for (tag in listOf(StartTags.CONTINUE, StartTags.TOGGLE, CloudTags.SKIP_ACCOUNT, CloudTags.SLIDES)) rule.node(tag).assertDoesNotExist()
        rule.onNodeWithText("Happy Cloud", substring = true).assertDoesNotExist()
    }

    @Test fun aNewAccountOnLoginFirstGoesToTheComputerAndBackToContinue() {
        emptyChat = true
        launch(WelcomeVariant.LoginFirst)
        login()
        email()
        computer()
        back()
        // Never asked to sign in again, nor sent on again.
        intro()
        rule.waitForIdle()
        intro()
        next(InstallDesktopTags.SCAN)
        computer()
        rule.node(InstallDesktopTags.ON_PHONE).assertIsDisplayed()
        assertEquals(1, asked.count { it == "/v1/session" })
    }

    @Test fun anAccountWithServersOnLoginFirstGoesToThemAndBackToContinue() {
        launch(WelcomeVariant.LoginFirst)
        login()
        email()
        servers()
        assertTrue(creates.isEmpty())
        back()
        intro()
        rule.waitForIdle()
        intro()
    }

    @Test fun unreadableServersOnLoginFirstOpenTheListWithItsRetry() {
        failFirst = true
        launch(WelcomeVariant.LoginFirst)
        login()
        email()
        waitFor("cloud.retry.user")
        failFirst = false
        rule.node("cloud.retry.user").performClick()
        servers()
    }

    @Test fun leavingTheEmailReturnsToTheLogin() {
        launch(WelcomeVariant.LoginFirst)
        login()
        rule.node(CloudTags.EMAIL_SIGN_IN).performClick()
        waitFor(CloudTags.EMAIL)
        back()
        login()
        assertFalse(account.signedIn())
        assertTrue(asked.isEmpty())
    }

    @Test fun aSavedAccountOnLoginFirstOpensItsServers() {
        launch(WelcomeVariant.LoginFirst, existing = true)
        servers()
        assertEquals(1, asked.count { it == "/v1/session" })
    }

    /** A code opened at once stands over the first screen: with an account here already, that one has Continue. */
    @Test fun aSavedAccountUnderALinkIsNotAskedToSignIn() {
        DeepLinks.offer(checkNotNull(parseDeepLink(terminal)))
        launch(WelcomeVariant.LoginFirst, existing = true)
        waitFor(TerminalScreenTags.REJECT)
        rule.node(CloudTags.EMAIL_SIGN_IN).assertDoesNotExist()
    }

    @Test fun addOnLoginFirstClosesAndLeavesTheAccount() {
        launch(WelcomeVariant.LoginFirst, adding = true)
        val before = graph.auth.state.value
        login()
        rule.onNodeWithTag(StartTags.CLOSE).performClick()
        waitFor(AccountMenuTags.BUTTON)
        assertEquals(before, graph.auth.state.value)
        assertFalse(account.signedIn())
    }

    /** With no way in pressed on it, an account that arrives another way makes its servers the root, as at launch: never a sign-in again. */
    @Test fun anAccountSignedInElsewhereReplacesTheLoginWithItsServers() {
        launch(WelcomeVariant.LoginFirst)
        login()
        runBlocking { account.verifyEmail("ada@example.org", "123456") }
        servers()
    }

    @Test fun unreadableServersOpenTheListWithItsRetry() {
        failFirst = true
        launch(WelcomeVariant.AccountFirstThenComputer)
        signIn()
        waitFor("cloud.retry.user")
        failFirst = false
        rule.node("cloud.retry.user").performClick()
        servers()
    }

    /** Can't access a computer?, signed out: one still page of Happy Cloud's sign-in, then the onboarding that makes a server. */
    @Test fun aPhoneAloneSignsInAndSetsUpAServer() {
        emptyChat = true
        launch(WelcomeVariant.ComputerFirst)
        next(InstallDesktopTags.SCAN)
        rule.node(InstallDesktopTags.ON_PHONE).performClick()
        waitFor(CloudTags.EMAIL_SIGN_IN)
        rule.node(CloudTags.SLIDES).assertIsDisplayed()
        rule.node(StartGalleryTags.dot(0)).assertDoesNotExist()
        rule.node(CloudTags.SKIP_ACCOUNT).assertDoesNotExist()
        assertTrue(creates.isEmpty())
        email(introduced = false)
        rule.waitUntil(15_000) { rule.onRoot().fetchSemanticsNode(); creates.isNotEmpty() }
        assertEquals(listOf("user"), creates.toList())
    }

    @Test fun aPhoneAloneAlreadySignedInSetsUpAServerAtOnce() {
        emptyChat = true
        launch(WelcomeVariant.AccountFirstThenComputer)
        signIn()
        computer()
        rule.node(InstallDesktopTags.ON_PHONE).performClick()
        rule.waitUntil(15_000) { rule.onRoot().fetchSemanticsNode(); creates.isNotEmpty() }
        rule.node(CloudTags.EMAIL_SIGN_IN).assertDoesNotExist()
        assertEquals(1, asked.count { it == "/v1/session" })
    }

    // Merged, the pages covered by the one on top are not there.
    private fun has(tag: String, unmerged: Boolean = false) = rule.onAllNodes(hasTestTag(tag), useUnmergedTree = unmerged).fetchSemanticsNodes().isNotEmpty()

    /** Can't access a computer?, up to its sign-in where there is one. */
    private fun phoneAlone() {
        next(InstallDesktopTags.SCAN)
        rule.node(InstallDesktopTags.ON_PHONE).performClick()
    }

    /** The onboarding chat, its agent's first words on screen, and no page but [via] on the way there. */
    private fun chat(via: String? = null) {
        val between = mutableSetOf<String>()
        rule.waitUntil(15_000) {
            between += listOf(CloudTags.TITLE, CloudTags.NAME, "cloud.empty.user", StartTags.CONTINUE, CloudTags.EMAIL_SIGN_IN).filter { it != via && has(it) }
            rule.onAllNodes(hasText("What are you building?", substring = true)).fetchSemanticsNodes().isNotEmpty()
        }
        assertEquals("between", emptySet<String>(), between)
        assertTrue(has(com.slopus.happy.ui.connection.OnboardingChatTags.LIST))
        for (tag in listOf(CloudTags.EMAIL_SIGN_IN, InstallDesktopTags.SCAN, CloudTags.NAME)) assertFalse(tag, has(tag))
    }

    @Test fun aPhoneAloneGoesFromTheSignInStraightToTheChat() {
        chatOffered = true
        listing = java.util.concurrent.CountDownLatch(1)
        launch(WelcomeVariant.ComputerFirst)
        phoneAlone()
        waitFor(CloudTags.EMAIL_SIGN_IN)
        email(introduced = false)
        // The sign-in stays, its way spinning, while the account is read.
        rule.waitUntil(10_000) { "/v1/servers" in asked && !has(CloudTags.EMAIL_CODE) && has(CloudTags.EMAIL_SIGN_IN) }
        rule.waitUntilDoesNotExist(hasTestTag(CloudTags.TITLE), 5_000)
        rule.node(CloudTags.SLIDES).assertIsDisplayed()
        assertTrue(has(CloudTags.BUSY, unmerged = true))
        assertTrue(creates.isEmpty())
        listing.countDown()
        chat(via = CloudTags.EMAIL_SIGN_IN)
        assertEquals(listOf("user"), creates.toList())
    }

    @Test fun aPhoneAloneSignedInAlreadyGoesStraightToTheChat() {
        chatOffered = true
        launch(WelcomeVariant.AccountFirstThenComputer)
        signIn()
        computer()
        rule.node(InstallDesktopTags.ON_PHONE).performClick()
        rule.waitUntilDoesNotExist(hasTestTag(InstallDesktopTags.SCAN), 5_000)
        chat()
        assertEquals(listOf("user"), creates.toList())
        assertEquals(1, asked.count { it == "/v1/session" })
    }

    @Test fun aChatLeftOpenGoesOnWithNothingMade() {
        chatOffered = true
        launch(WelcomeVariant.AccountFirstThenComputer)
        signIn()
        computer()
        chatOpen = true
        rule.node(InstallDesktopTags.ON_PHONE).performClick()
        rule.waitUntilDoesNotExist(hasTestTag(InstallDesktopTags.SCAN), 5_000)
        chat()
        assertTrue(creates.isEmpty())
    }

    private fun nameForm(tries: Int) {
        launch(WelcomeVariant.ComputerFirst)
        phoneAlone()
        waitFor(CloudTags.EMAIL_SIGN_IN)
        email(introduced = false)
        waitFor(CloudTags.NAME)
        assertFalse(has(com.slopus.happy.ui.connection.OnboardingChatTags.LIST))
        assertEquals(tries, creates.size)
    }

    @Test fun theNameFormIsForAnAccountTheChatIsOffFor() {
        chatOffered = false
        nameForm(tries = 0)
    }

    @Test fun theNameFormIsForAChatTheServiceRefuses() {
        chatOffered = true
        chatCreate = { 409 to """{"error":"unavailable"}""" }
        nameForm(tries = 1)
    }

    /** No answer is no refusal: it says so, and Try again opens the chat. */
    @Test fun aChatThatCantBeReachedIsTriedAgainAndNeverTheNameForm() {
        chatOffered = true
        val open = chatCreate
        chatCreate = { 503 to "{}" }
        launch(WelcomeVariant.ComputerFirst)
        phoneAlone()
        waitFor(CloudTags.EMAIL_SIGN_IN)
        email(introduced = false)
        rule.waitUntilAtLeastOneExists(hasText("Retry"), 15_000)
        rule.node(CloudTags.NAME).assertDoesNotExist()
        assertEquals(1, creates.size)
        chatCreate = open
        rule.onNodeWithText("Retry").performClick()
        rule.waitUntilDoesNotExist(hasText("Retry"), 5_000)
        rule.waitUntilAtLeastOneExists(hasText("What are you building?", substring = true), 15_000)
        rule.node(CloudTags.NAME).assertDoesNotExist()
        assertEquals(2, creates.size)
        assertEquals(1, asked.count { it == "/v1/session" })
    }

    @Test fun thePhoneSetupOpensTheServersOfAnAccountThatHasSome() {
        launch(WelcomeVariant.ComputerFirst)
        next(InstallDesktopTags.SCAN)
        rule.node(InstallDesktopTags.ON_PHONE).performClick()
        waitFor(CloudTags.EMAIL_SIGN_IN)
        email(introduced = false)
        servers()
        assertTrue(creates.isEmpty())
        back()
        computer()
    }

    @Test fun addKeepsItsCloseAndLeavesTheAccount() {
        launch(WelcomeVariant.AccountFirstThenComputer, adding = true)
        val before = graph.auth.state.value
        intro()
        rule.onNodeWithTag(StartTags.CLOSE).performClick()
        waitFor(AccountMenuTags.BUTTON)
        assertEquals(before, graph.auth.state.value)
        assertFalse(account.signedIn())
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
        launch(WelcomeVariant.AccountFirstThenComputer, existing = true)
        servers()
        rule.node(CloudTags.MENU).performClick()
        rule.onNodeWithText("Get help").assertIsDisplayed()
        rule.onNodeWithText("Add account").assertIsDisplayed()
        rule.onNodeWithText("Set up a server").performClick()
        waitFor(StartTags.TOGGLE)
    }

    @Test fun aValidSessionOpensItsServersWithNoSecondSignIn() {
        launch(WelcomeVariant.AccountFirstThenComputer, existing = true)
        servers()
        assertTrue(account.signedIn())
        assertEquals(1, asked.count { it == "/v1/session" })
    }

    @Test fun splashHasBothMembershipsAndTapsUseTheRowOwner() {
        launch(WelcomeVariant.ComputerFirst, existing = true, two = true)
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
        launch(WelcomeVariant.Toggle, existing = true, two = true, adding = true)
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
        launch(if (adding) WelcomeVariant.Toggle else WelcomeVariant.AccountFirstThenComputer, existing = true, two = true, adding = adding)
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
        launch(WelcomeVariant.AccountFirstThenComputer, existing = true, two = true)
        servers()
        waitFor("cloud.empty.second")
        rule.node("cloud.create.second").assertDoesNotExist()
        rule.node("cloud.create.user").assertIsDisplayed()
        assertTrue(creates.isEmpty())
    }

    @Test fun addingAnotherAccountKeepsTheNormalProviders() {
        launch(WelcomeVariant.AccountFirstThenComputer, existing = true)
        servers()
        rule.node(CloudTags.ADD_ACCOUNT).performClick()
        waitFor(CloudTags.EMAIL_SIGN_IN)
        rule.node(CloudTags.GOOGLE).assertIsDisplayed()
    }

    /** No account is asked for first: a link goes straight to its own confirmation. */
    @Test fun aColdTerminalWaitsOnlyForItsOwnApproval() {
        DeepLinks.offer(checkNotNull(parseDeepLink(terminal)))
        launch(WelcomeVariant.AccountFirstThenComputer)
        waitFor(TerminalScreenTags.REJECT)
        assertNull(DeepLinks.pending.value)
        assertTrue(server.requestsTo("/v1/auth").isEmpty())
        rule.node(TerminalScreenTags.REJECT).performClick()
        intro()
    }

    @Test fun aLinkOverTheAccountStepPairsAtOnce() {
        launch(WelcomeVariant.AccountFirstThenComputer)
        next(CloudTags.EMAIL_SIGN_IN)
        DeepLinks.offer(checkNotNull(parseDeepLink(pairingCode(n = "Lab Mac", e = System.currentTimeMillis() + 300_000))))
        rule.waitUntil(10_000) { graph.agentPairing.value?.state?.value?.agentName == "Lab Mac" }
        assertNull(DeepLinks.pending.value)
        assertFalse(account.signedIn())
    }

    @Test fun anInviteOverTheAccountStepKeepsItsConsent() {
        launch(WelcomeVariant.AccountFirstThenComputer)
        next(CloudTags.EMAIL_SIGN_IN)
        DeepLinks.offer(checkNotNull(parseDeepLink("https://join.happy.engineering/#AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde")))
        rule.waitUntil(10_000) { "/v1/invites/preview" in asked }
        assertFalse("/v1/invites/accept" in asked)
        assertNull(DeepLinks.pending.value)
        assertTrue(server.requestsTo("/v1/auth").isEmpty())
    }
}
