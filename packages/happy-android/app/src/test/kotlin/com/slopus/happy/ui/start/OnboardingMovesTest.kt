package com.slopus.happy.ui.start

import android.view.inputmethod.InputMethodManager
import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.LocalViewModelStoreOwner
import androidx.navigation.NavController
import androidx.navigation.NavDestination
import androidx.navigation.NavGraph
import androidx.navigation.NavHostController
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.AppGraph
import com.slopus.happy.WelcomeAssignment
import com.slopus.happy.analytics.WelcomeVariant
import com.slopus.happy.auth.AuthState
import com.slopus.happy.auth.TERMINAL_URL_PREFIX
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.jwt
import com.slopus.happy.connection.pairingCode
import com.slopus.happy.testing.FakeHappyServer
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.HappyApp
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.connect.DeepLink
import com.slopus.happy.ui.connect.DeepLinks
import com.slopus.happy.ui.connect.LocalQrScanner
import com.slopus.happy.ui.connect.QrScanner
import com.slopus.happy.ui.connect.ScanResult
import com.slopus.happy.ui.connect.TerminalScreenTags
import com.slopus.happy.ui.connect.parseDeepLink
import com.slopus.happy.ui.components.HeaderTags
import com.slopus.happy.ui.connection.CloudTags
import com.slopus.happy.ui.connection.OnboardingChatTags
import com.slopus.happy.ui.connection.offlineTransport
import com.slopus.happy.ui.home.AccountMenuTags
import com.slopus.happy.ui.home.HomeTags
import com.slopus.happy.ui.node
import com.slopus.happy.ui.stackProcess
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import kotlin.concurrent.thread
import kotlinx.coroutines.CompletableDeferred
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
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowToast

/**
 * Every way through the screens before a server opens, in the actual
 * application with the native sign-in and CloudAccount: what each reads
 * before it moves, that it then moves exactly once, and what is under it.
 * Only Cloud HTTP and the relay are fakes.
 */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class OnboardingMovesTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val server = FakeHappyServer().start()
    private val asked = CopyOnWriteArrayList<String>()
    private lateinit var graph: AppGraph
    private val sameProcess = stackProcess
    private lateinit var nav: NavHostController
    private val account get() = checkNotNull(graph.cloudAccount)

    /** Every change of the back stack, by what it put on top. */
    private val moves = CopyOnWriteArrayList<String>()
    private val watched = mutableSetOf<NavHostController>()

    // The accounts' servers, by the account's id, as the service has them now.
    @Volatile private var servers = mapOf("user" to TWO, "second" to TWO)
    @Volatile private var failing = emptySet<String>()
    @Volatile private var ended = emptySet<String>()
    @Volatile private var member = "user"
    @Volatile private var chatOffered = true
    @Volatile private var chatCreate: () -> Pair<Int, String> = { servers = servers + (creates.last() to listOf(CHAT)); 200 to """{"server":$CHAT}""" }
    private val creates = CopyOnWriteArrayList<String>()
    private val tokenOwners = CopyOnWriteArrayList<String>()

    /** No list is answered until this is down. */
    @Volatile private var listing = CountDownLatch(0)
    @Volatile private var holding = setOf("user", "second")
    private val listed = CopyOnWriteArrayList<String>()

    /** Nor the setup chat's items until this is. */
    @Volatile private var chatReads = CountDownLatch(0)

    @After fun tearDown() {
        listing.countDown()
        chatReads.countDown()
        DeepLinks.pending.value?.let(DeepLinks::consume)
        stackProcess = sameProcess
        server.close()
    }

    private fun answer(request: okhttp3.Request): Pair<Int, String> {
        val path = request.url.encodedPath
        val owner = if (request.header("Authorization") == "Bearer ${token("second")}") "second" else "user"
        return when (path) {
            "/v2/auth/email/start" -> 202 to "{}"
            "/v2/auth/email/verify" -> 200 to """{"id_token":"${jwt("happy", tag = "id")}","expires_in":300}"""
            "/token" -> 200 to """{"access_token":"${token(member)}","refresh_token":"test2","expires_in":3600}"""
            "/v1/session" -> 200 to """{"access_token":"${token(member)}","refresh_token":"test","expires_in":3600}"""
            "/v1/me" -> 200 to if (owner == "second") """{"account":{"id":"second","email":"sam@example.org","username":"sam"}}"""
                else """{"account":{"id":"user","email":"ada@example.org","username":"ada"}}"""
            "/v1/servers" -> when {
                request.method == "POST" -> {
                    creates += owner
                    val sent = okio.Buffer().also { request.body!!.writeTo(it) }.readUtf8()
                    if ("\"onboarding_chat\":true" in sent) chatCreate() else 422 to "{}"
                }
                else -> {
                    if (owner in holding) listing.await()
                    listed += owner
                    when (owner) {
                        in ended -> 401 to "{}"
                        in failing -> 503 to "{}"
                        else -> 200 to """{"account":{"id":"$owner"},"servers":[${servers.getValue(owner).joinToString().replace("OWNER", owner)}],"onboarding_chat":$chatOffered}"""
                    }
                }
            }
            "/v1/servers/shared/token" -> { tokenOwners += owner; 503 to "{}" }
            "/v1/servers/chat/onboarding-chat" -> {
                if (request.url.queryParameter("wait") != "0") Thread.sleep(50)
                chatReads.await()
                200 to """{"status":"waiting","items":[{"id":"a1","role":"agent","text":"What are you building?","created_at":"2026-12-21T00:00:00Z"}],
                    "cursor":"c1","awaiting":"a1","input":{"kind":"text"},"server":$CHAT}"""
            }
            "/v1/invites/preview" -> 200 to """{"server":{"name":"acme","displayName":"Acme","image":null},"inviter":null,"roleName":"Member","expiresAt":"2030-12-05T10:00:00Z"}"""
            else -> 404 to "{}"
        }
    }

    private fun token(tag: String) = jwt("${HappyCloud.api!!.value}/", tag = tag)

    /** The app as it launches, with [accounts] signed in: MainActivity's splash stays while [AppGraph.land] reads. */
    private fun launch(variant: WelcomeVariant, vararg accounts: String, cli: Boolean = false, slowly: Boolean = false, restoration: StateRestorationTester? = null, reading: () -> Unit = {}, landed: () -> Unit = {}) {
        val http = OkHttpClient.Builder().addInterceptor { chain ->
            val request = chain.request()
            asked += request.url.encodedPath
            val (code, body) = answer(request)
            Response.Builder().request(request).protocol(Protocol.HTTP_1_1).code(code).message("test").body(body.toResponseBody()).build()
        }.build()
        graph = AppGraph(ApplicationProvider.getApplicationContext(), "android/test", server.url, SoftwareKeys(), databaseName = null,
            cloudHttp = http, agentTransport = { offlineTransport }, welcome = WelcomeAssignment.fixed(variant))
        for (id in accounts) signInElsewhere(id)
        if (accounts.isNotEmpty()) account.leavePicker()
        if (cli) runBlocking { graph.auth.createAccount() } else {
            if (slowly) hold().let { latch -> thread { Thread.sleep(400); latch.countDown() } }
            reading()
            runBlocking { graph.landAtLaunch() }
            landed()
        }
        val app: @androidx.compose.runtime.Composable () -> Unit = {
            val models = remember { models } ?: checkNotNull(LocalViewModelStoreOwner.current)
            CompositionLocalProvider(LocalQrScanner provides scanner, LocalViewModelStoreOwner provides models) {
                HappyApp(graph, onNavigationReady = { if (watched.add(it)) { nav = it; it.addOnDestinationChangedListener(watch) } })
            }
        }
        restoration?.setContent(app) ?: rule.setContent(app)
        rule.waitForIdle()
    }

    /** Another process's view models ([comesBack]); the activity's own until then. */
    private var models: ViewModelStoreOwner? = null

    /** The camera, open until it is closed with nothing read. */
    private val camera = CompletableDeferred<Unit>()
    @Volatile private var scans = false
    private val scanner = QrScanner { scans = true; camera.await(); ScanResult.Cancelled }

    private val watch = NavController.OnDestinationChangedListener { _, destination, _ -> moves += destination.name }
    private val NavDestination.name get() = route.orEmpty().substringAfterLast('.').substringBefore('/').substringBefore('?')
    private val stack get() = nav.pages.map { it.destination.name }

    /** [id]'s session, as another way than this screen's buttons brings it: the browser's redirect, Google's sheet. */
    private fun signInElsewhere(id: String = "user") = runBlocking {
        member = id
        account.leavePicker()
        assertEquals(com.slopus.happy.connection.EmailSignIn.SignedIn, account.verifyEmail(if (id == "second") "sam@example.org" else "ada@example.org", "123456"))
    }

    /** Lists wait from here on. */
    private fun hold() = CountDownLatch(1).also { listing = it }

    /** What [act] leads to is [to], as the whole stack is then, in one change of it, and nothing more once every answer is in. */
    private fun once(vararg to: String, act: () -> Unit) {
        rule.waitForIdle()
        moves.clear()
        act()
        rule.waitUntil(15_000) { rule.mainClock.advanceTimeByFrame(); moves.isNotEmpty() }
        settled()
        assertEquals("every change", listOf(to.last()), moves.toList())
        assertEquals("the whole stack", to.toList(), stack)
    }

    /** Time for an answer that would wrongly move something. */
    private fun settled() = repeat(10) {
        rule.waitForIdle()
        Thread.sleep(20)
    }

    private fun waitFor(tag: String) = rule.waitUntilAtLeastOneExists(hasTestTag(tag), 15_000)
    // Merged, the pages covered by the one on top are not there.
    private fun has(tag: String, unmerged: Boolean = false) = rule.onAllNodes(hasTestTag(tag), useUnmergedTree = unmerged).fetchSemanticsNodes().isNotEmpty()
    private fun says(text: String) = rule.onAllNodes(hasText(text, substring = true)).fetchSemanticsNodes().isNotEmpty()
    private fun click(tag: String) { rule.node(tag).performClick() }
    private fun back() = rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }

    /** From the sign-in's Continue with email up to its code's last digit. */
    private fun email(typed: String = "123456") {
        click(CloudTags.EMAIL_SIGN_IN)
        waitFor(CloudTags.EMAIL)
        rule.node(CloudTags.EMAIL).performTextInput("ada@example.org")
        rule.node(CloudTags.EMAIL).performImeAction()
        waitFor(CloudTags.EMAIL_CODE)
        rule.node(CloudTags.EMAIL_CODE).performTextInput(typed)
    }

    private fun toComputer() {
        once(START, COMPUTER) { click(StartTags.CONTINUE) }
        waitFor(InstallDesktopTags.SCAN)
    }

    private fun toSignIn() {
        toComputer()
        once(START, COMPUTER, SIGN_IN) { click(InstallDesktopTags.SECOND) }
        waitFor(CloudTags.EMAIL_SIGN_IN)
    }

    private fun yourServers() {
        rule.node(CloudTags.TITLE).assertIsDisplayed()
        rule.onNodeWithText("Your servers").assertIsDisplayed()
        rule.onNodeWithText("Create from computer").assertIsDisplayed()
        rule.onNodeWithText("Create from this phone").assertIsDisplayed()
        assertFalse(has(CloudTags.EMAIL_SIGN_IN))
        assertTrue(creates.isEmpty())
    }

    private fun filled() {
        yourServers()
        rule.node("cloud.row.user.shared").assertIsDisplayed()
        rule.node("cloud.row.user.private-user").assertIsDisplayed()
    }

    private fun computer(second: String = "Continue on mobile") {
        rule.node(InstallDesktopTags.SCAN).assertIsDisplayed()
        rule.onNodeWithText("Open Happy on your computer").assertIsDisplayed()
        rule.onNodeWithText(second).assertIsDisplayed()
        assertTrue(creates.isEmpty())
    }

    // The first screens.

    @Test fun computerFirstsContinueOpensTheComputerAndAsksForNothing() {
        launch(WelcomeVariant.ComputerFirst)
        assertEquals(listOf(START), moves.toList())
        assertFalse(has(CloudTags.EMAIL_SIGN_IN))
        toComputer()
        computer(second = "Sign in")
        assertTrue(asked.isEmpty())
        once(START) { back() }
        rule.node(StartTags.CONTINUE).assertIsDisplayed()
    }

    @Test fun loginFirstHasEveryWayAndNoContinue() {
        launch(WelcomeVariant.LoginFirst)
        assertEquals(listOf(START), moves.toList())
        for (tag in listOf(CloudTags.GOOGLE, CloudTags.PRIMARY, CloudTags.SECONDARY, CloudTags.EMAIL_SIGN_IN, StartGalleryTags.dot(3))) rule.node(tag).assertIsDisplayed()
        assertFalse(has(StartTags.CONTINUE))
        assertFalse(has(StartTags.SCAN))
        assertTrue(asked.isEmpty())
    }

    /** The same four on both first screens' ⋮; the computer's leaves Scan to its button; the sign-in has Get help alone. */
    private fun menu(tag: String, vararg items: String) {
        click(tag)
        waitFor(StartTags.MENU)
        val all = listOf(StartTags.SCAN, StartTags.ENTER_LINK, StartTags.RESTORE, StartTags.ADD_ACCOUNT, StartTags.signOut(0), StartTags.GET_HELP)
        assertEquals(items.toList(), all.filter { has(it) })
        click(StartTags.GET_HELP)
        rule.onNodeWithText("Cancel").performClick()
        rule.waitForIdle()
    }

    @Test fun eachScreensMenuHoldsWhatItHasNoButtonFor() {
        val first = arrayOf(StartTags.SCAN, StartTags.ENTER_LINK, StartTags.RESTORE, StartTags.GET_HELP)
        launch(WelcomeVariant.ComputerFirst)
        menu(StartTags.MORE, *first)
        toComputer()
        menu(InstallDesktopTags.MORE, StartTags.ENTER_LINK, StartTags.RESTORE, StartTags.GET_HELP)
    }

    @Test fun loginFirstsMenuIsTheSameFour() {
        launch(WelcomeVariant.LoginFirst)
        menu(StartTags.MORE, StartTags.SCAN, StartTags.ENTER_LINK, StartTags.RESTORE, StartTags.GET_HELP)
    }

    @Test fun signedInTheComputersMenuSignsOutOnlyAsTheRoot() {
        servers = mapOf("user" to emptyList())
        launch(WelcomeVariant.ComputerFirst, "user")
        computer()
        menu(InstallDesktopTags.MORE, StartTags.ENTER_LINK, StartTags.RESTORE, StartTags.signOut(0), StartTags.GET_HELP)
    }

    @Test fun overYourServersTheComputerHasBackAndNoAccounts() {
        launch(WelcomeVariant.ComputerFirst, "user")
        menu(CloudTags.MENU, StartTags.ENTER_LINK, StartTags.ADD_ACCOUNT, StartTags.GET_HELP)
        once(SERVERS, COMPUTER) { click(CloudTags.PRIMARY) }
        computer()
        menu(InstallDesktopTags.MORE, StartTags.ENTER_LINK, StartTags.RESTORE, StartTags.GET_HELP)
        once(SERVERS) { back() }
        filled()
    }

    // The end of a sign-in: read, then one move to where it leads, with nothing under it.

    /** While the lists are read the sign-in stays as it is, its way spinning; then one move. */
    private fun slowly(signIn: () -> Unit, to: String, spins: () -> Unit, under: String? = null) {
        val latch = hold()
        rule.waitForIdle()
        moves.clear()
        signIn()
        rule.waitUntil(10_000) { rule.waitForIdle(); "/v1/servers" in asked }
        settled()
        val before = moves.toList()
        spins()
        // Back leaves nothing half done, whichever of them it is.
        leaves()
        assertEquals(before, moves.toList())
        once(*listOfNotNull(under, to).toTypedArray()) { latch.countDown() }
    }

    /** System Back, and the page's arrow and Close where it has them. */
    private fun leaves() {
        back()
        settled()
        for (tag in listOf(HeaderTags.LEFT, StartTags.CLOSE)) if (has(tag)) {
            click(tag)
            settled()
        }
    }

    private val ways = { assertTrue(has(CloudTags.BUSY, unmerged = true)); assertFalse(has(CloudTags.LAST_USED, unmerged = true)); rule.node(CloudTags.EMAIL_SIGN_IN).assertIsDisplayed(); Unit }
    private val verify = { rule.node(CloudTags.EMAIL_CODE).assertIsDisplayed(); Unit }

    @Test fun aSignInWithServers() {
        launch(WelcomeVariant.ComputerFirst)
        toSignIn()
        once(SERVERS) { signInElsewhere() }
        filled()
    }

    @Test fun aSignInWithServersSlowly() {
        launch(WelcomeVariant.ComputerFirst)
        toSignIn()
        slowly({ signInElsewhere() }, SERVERS, ways)
        filled()
    }

    @Test fun aSignInWithNoServers() {
        servers = mapOf("user" to emptyList())
        launch(WelcomeVariant.ComputerFirst)
        toSignIn()
        once(COMPUTER) { signInElsewhere() }
        computer()
    }

    @Test fun aSignInWithNoServersSlowly() {
        servers = mapOf("user" to emptyList())
        launch(WelcomeVariant.ComputerFirst)
        toSignIn()
        slowly({ signInElsewhere() }, COMPUTER, ways)
        computer()
    }

    @Test fun aSignInOnLoginFirstWithServers() {
        launch(WelcomeVariant.LoginFirst)
        once(SERVERS) { signInElsewhere() }
        filled()
    }

    @Test fun aSignInOnLoginFirstWithServersSlowly() {
        launch(WelcomeVariant.LoginFirst)
        slowly({ signInElsewhere() }, SERVERS, ways)
        filled()
    }

    @Test fun aSignInOnLoginFirstWithNoServers() {
        servers = mapOf("user" to emptyList())
        launch(WelcomeVariant.LoginFirst)
        once(COMPUTER) { signInElsewhere() }
        computer()
    }

    @Test fun aSignInOnLoginFirstWithNoServersSlowly() {
        servers = mapOf("user" to emptyList())
        launch(WelcomeVariant.LoginFirst)
        slowly({ signInElsewhere() }, COMPUTER, ways)
        computer()
    }

    /** The email's pages go with the sign-in's in the one move, Verify spinning and the code there until it. */
    private fun byEmail(variant: WelcomeVariant, to: String, slowly: Boolean) {
        launch(variant)
        if (variant == WelcomeVariant.ComputerFirst) toSignIn()
        email(typed = "12345")
        if (slowly) slowly({ rule.node(CloudTags.EMAIL_CODE).performTextInput("6") }, to, verify)
        else once(to) { rule.node(CloudTags.EMAIL_CODE).performTextInput("6") }
        if (to == SERVERS) filled() else computer()
        assertEquals(1, asked.count { it == "/v1/session" })
    }

    @Test fun anEmailSignInWithServers() = byEmail(WelcomeVariant.ComputerFirst, SERVERS, slowly = false)
    @Test fun anEmailSignInWithServersSlowly() = byEmail(WelcomeVariant.ComputerFirst, SERVERS, slowly = true)
    @Test fun anEmailSignInOnLoginFirstWithNoServers() {
        servers = mapOf("user" to emptyList())
        byEmail(WelcomeVariant.LoginFirst, COMPUTER, slowly = false)
    }
    @Test fun anEmailSignInOnLoginFirstWithNoServersSlowly() {
        servers = mapOf("user" to emptyList())
        byEmail(WelcomeVariant.LoginFirst, COMPUTER, slowly = true)
    }

    /** The keyboard stays while the code is checked and the lists are read, and is put away as the page starts to leave, not after it. */
    @Test fun theKeyboardGoesWithTheCodesPage() {
        launch(WelcomeVariant.LoginFirst)
        email(typed = "12345")
        val keyboard = shadowOf(rule.activity.getSystemService(InputMethodManager::class.java))
        val latch = hold()
        rule.node(CloudTags.EMAIL_CODE).performTextInput("6")
        rule.waitUntil(10_000) { rule.waitForIdle(); "/v1/servers" in asked }
        settled()
        assertTrue(keyboard.isSoftInputVisible)
        rule.mainClock.autoAdvance = false
        moves.clear()
        latch.countDown()
        rule.waitUntil(15_000) { rule.mainClock.advanceTimeByFrame(); moves.isNotEmpty() }
        repeat(5) { rule.mainClock.advanceTimeByFrame(); rule.waitForIdle() }
        assertTrue("still leaving", nav.visibleEntries.value.size > 1)
        assertFalse(keyboard.isSoftInputVisible)
        rule.mainClock.autoAdvance = true
        settled()
        filled()
    }

    @Test fun leavingTheEmailReturnsToTheLogin() {
        launch(WelcomeVariant.LoginFirst)
        once(START, EMAIL) { click(CloudTags.EMAIL_SIGN_IN) }
        once(START) { back() }
        rule.node(CloudTags.EMAIL_SIGN_IN).assertIsDisplayed()
        assertFalse(runBlocking { account.signedIn() })
        assertTrue(asked.isEmpty())
    }

    /** What couldn't be read may hold a server, and trying again answers on its card, moving nothing. */
    @Test fun unreadableServersAreYourServersWithTryAgain() {
        failing = setOf("user")
        launch(WelcomeVariant.LoginFirst)
        once(SERVERS) { signInElsewhere() }
        yourServers()
        waitFor("cloud.retry.user")
        moves.clear()
        failing = emptySet()
        click("cloud.retry.user")
        waitFor("cloud.row.user.shared")
        settled()
        filled()
        assertEquals(emptyList<String>(), moves.toList())
    }

    // A launch with somebody signed in: the first screen drawn is the last.

    private fun relaunched(to: String) {
        settled()
        assertEquals(listOf(to), moves.toList())
        assertEquals(listOf(to), stack)
        assertEquals("no sign-in again", 1, asked.count { it == "/v1/session" })
        if (to == SERVERS) filled() else computer()
    }

    @Test fun aRelaunchWithServers() { launch(WelcomeVariant.ComputerFirst, "user"); relaunched(SERVERS) }
    @Test fun aRelaunchWithServersSlowly() { launch(WelcomeVariant.LoginFirst, "user", slowly = true); relaunched(SERVERS) }
    @Test fun aRelaunchWithNoServers() { servers = mapOf("user" to emptyList()); launch(WelcomeVariant.LoginFirst, "user"); relaunched(COMPUTER) }
    @Test fun aRelaunchWithNoServersSlowly() { servers = mapOf("user" to emptyList()); launch(WelcomeVariant.ComputerFirst, "user", slowly = true); relaunched(COMPUTER) }

    /** Slower than the splash waits: Your servers says so, asks again at once, and stays whatever the answer. */
    @Test fun aLateAnswerFillsTheCardAndMovesNothing() {
        servers = mapOf("user" to emptyList())
        // Held through the launch's own three seconds, and until its reason shows.
        val latch = hold()
        launch(WelcomeVariant.ComputerFirst, "user")
        assertEquals(listOf(SERVERS), moves.toList())
        waitFor("cloud.retry.user")
        latch.countDown()
        waitFor("cloud.empty.user")
        settled()
        yourServers()
        rule.onNodeWithText("No servers yet").assertIsDisplayed()
        rule.onNodeWithText("Open any server your account is on.").assertDoesNotExist()
        assertEquals(listOf(SERVERS), moves.toList())
    }

    @Test fun oneAccountWithAServerOrUnreadIsYourServersAndAllEmptyIsTheComputer() {
        servers = mapOf("user" to TWO, "second" to emptyList())
        launch(WelcomeVariant.ComputerFirst, "user", "second")
        filled()
        rule.node("cloud.empty.second").assertExists()
        assertNull(account.selected)
        assertEquals(listOf(SERVERS), stack)
    }

    @Test fun everyAccountEmptyIsTheComputer() {
        servers = mapOf("user" to emptyList(), "second" to emptyList())
        launch(WelcomeVariant.ComputerFirst, "user", "second")
        computer()
        assertEquals(listOf(COMPUTER), stack)
        click(InstallDesktopTags.MORE)
        rule.onNodeWithText("@ada").assertExists()
        rule.onNodeWithText("@sam").assertExists()
    }

    @Test fun anEmptyAccountBesideAnUnreadOneIsYourServers() {
        servers = mapOf("user" to emptyList(), "second" to emptyList())
        failing = setOf("second")
        launch(WelcomeVariant.ComputerFirst, "user", "second")
        assertEquals(listOf(SERVERS), stack)
        rule.node("cloud.empty.user").assertExists()
        waitFor("cloud.retry.second")
    }

    // Making a server: only ever by a tap, and straight to the chat.

    private fun chat(vararg under: String, act: () -> Unit) {
        rule.waitForIdle()
        moves.clear()
        act()
        val between = mutableSetOf<String>()
        rule.waitUntil(15_000) {
            between += listOf(CloudTags.NAME, CloudTags.EMAIL_SIGN_IN, StartTags.CONTINUE).filter { has(it) }
            says("What are you building?")
        }
        settled()
        assertEquals("seen on the way", emptySet<String>(), between)
        assertTrue(has(OnboardingChatTags.LIST))
        assertEquals(listOf(SETUP), moves.toList())
        assertEquals(under.toList() + SETUP, stack)
    }

    @Test fun continueOnMobileReadsThenOpensTheChatAndBackIsYourServers() {
        servers = mapOf("user" to emptyList())
        launch(WelcomeVariant.ComputerFirst, "user")
        val latch = hold()
        chat(COMPUTER) {
            click(InstallDesktopTags.SECOND)
            settled()
            assertTrue("nothing moves or is made while it reads", moves.isEmpty() && creates.isEmpty())
            rule.node(InstallDesktopTags.SECOND).assertIsNotEnabled()
            rule.node(InstallDesktopTags.SCAN).assertIsNotEnabled()
            latch.countDown()
        }
        assertEquals(listOf("user"), creates.toList())
        back()
        waitFor("cloud.row.user.chat")
        settled()
        rule.onNodeWithText("Your servers").assertIsDisplayed()
        assertEquals("one change back", 1, moves.size - 1)
        assertEquals(1, stack.size)
        // Unfinished, it goes on with nothing more made; Back never signs out.
        assertTrue(runBlocking { account.signedIn() })
        rule.onNode(hasTestTag("cloud.row.user.chat"), useUnmergedTree = true).assertExists()
        click(CloudTags.server("tmp-1"))
        rule.waitUntil(15_000) { says("What are you building?") }
        assertEquals(1, creates.size)
    }

    /** Your servers is then the computer's own page still, and that screen opens over it like any other. */
    @Test fun createFromComputerAfterAnUnfinishedSetup() {
        servers = mapOf("user" to emptyList())
        launch(WelcomeVariant.ComputerFirst, "user")
        chat(COMPUTER) { click(InstallDesktopTags.SECOND) }
        once(COMPUTER) { back() }
        waitFor("cloud.row.user.chat")
        // Twice before anything is drawn.
        val tap = checkNotNull(rule.node(CloudTags.PRIMARY).fetchSemanticsNode().config[SemanticsActions.OnClick].action)
        once(COMPUTER, COMPUTER) { rule.runOnUiThread { tap(); tap() } }
        rule.node(InstallDesktopTags.SCAN).assertIsDisplayed()
        rule.onNodeWithText("Continue on mobile").assertIsDisplayed()
        once(COMPUTER) { click(HeaderTags.LEFT) }
        rule.onNodeWithText("Your servers").assertIsDisplayed()
        rule.node("cloud.row.user.chat").assertIsDisplayed()
        assertEquals(1, creates.size)
    }

    /** The page the agent is about to speak on is the chat itself: the server made, its dots go on where they are, and only Back comes. */
    @Test fun theChatIsOnePageWhileItsServerIsMade() {
        servers = mapOf("user" to emptyList())
        launch(WelcomeVariant.ComputerFirst, "user")
        val made = CountDownLatch(1)
        val create = chatCreate
        chatCreate = { made.await(); create() }
        chatReads = CountDownLatch(1)
        click(InstallDesktopTags.SECOND)
        waitFor(OnboardingChatTags.TYPING)
        settled()
        fun dots() = rule.onNode(hasTestTag(OnboardingChatTags.TYPING), useUnmergedTree = true).fetchSemanticsNode().let { it.id to it.boundsInRoot }
        assertFalse(has(HeaderTags.LEFT))
        val before = dots()
        made.countDown()
        waitFor(HeaderTags.LEFT)
        settled()
        assertEquals(before, dots())
        chatReads.countDown()
        rule.waitUntil(15_000) { says("What are you building?") }
    }

    /** Happy Desktop made one meanwhile. */
    @Test fun continueOnMobileWithAServerSinceOpensYourServersAndMakesNone() {
        servers = mapOf("user" to emptyList())
        launch(WelcomeVariant.ComputerFirst, "user")
        servers = mapOf("user" to TWO)
        once(SERVERS) { click(InstallDesktopTags.SECOND) }
        filled()
    }

    @Test fun continueOnMobileThatCantReadStaysAndSaysWhy() {
        servers = mapOf("user" to emptyList())
        launch(WelcomeVariant.ComputerFirst, "user")
        failing = setOf("user")
        moves.clear()
        click(InstallDesktopTags.SECOND)
        waitFor(com.slopus.happy.ui.components.ToastTags.TOAST)
        settled()
        computer()
        assertTrue(moves.isEmpty())
        failing = emptySet()
        chat(COMPUTER) { click(InstallDesktopTags.SECOND) }
    }

    @Test fun createHereOpensTheChatOverYourServers() {
        launch(WelcomeVariant.ComputerFirst, "user")
        chat(SERVERS) { click(CloudTags.SECONDARY) }
        assertEquals(listOf("user"), creates.toList())
        back()
        waitFor("cloud.row.user.chat")
        assertEquals(listOf(SERVERS), stack)
    }

    @Test fun createHereAsksWhichAccountWithSeveral() {
        launch(WelcomeVariant.ComputerFirst, "user", "second")
        click(CloudTags.SECONDARY)
        waitFor(StartTags.account(1))
        assertTrue(creates.isEmpty())
        chat(SERVERS) { click(StartTags.account(if (account.profiles.value.first().me.id == "second") 0 else 1)) }
        assertEquals(listOf("second"), creates.toList())
    }

    @Test fun createHereWithNoListReadsItFirst() {
        failing = setOf("user")
        launch(WelcomeVariant.ComputerFirst, "user")
        waitFor("cloud.retry.user")
        moves.clear()
        click(CloudTags.SECONDARY)
        waitFor(com.slopus.happy.ui.components.ToastTags.TOAST)
        settled()
        assertTrue(moves.isEmpty() && creates.isEmpty())
        failing = emptySet()
        chat(SERVERS) { click(CloudTags.SECONDARY) }
    }

    /** The chat off, refused or out of reach: the name form, and Back from it with nothing made is the screen it came from. */
    private fun nameForm(tries: Int) {
        servers = mapOf("user" to emptyList())
        launch(WelcomeVariant.ComputerFirst, "user")
        moves.clear()
        click(InstallDesktopTags.SECOND)
        waitFor(CloudTags.NAME)
        settled()
        assertEquals(tries, creates.size)
        assertEquals(listOf(COMPUTER, SETUP), stack)
        creates.clear()
        once(COMPUTER) { back() }
        computer()
    }

    @Test fun theNameFormIsForAnAccountTheChatIsOffFor() { chatOffered = false; nameForm(tries = 0) }
    @Test fun theNameFormIsForAChatTheServiceRefuses() { chatCreate = { 409 to """{"error":"unavailable"}""" }; nameForm(tries = 1) }
    @Test fun theNameFormIsForAChatThatCantBeReached() { chatCreate = { 503 to "{}" }; nameForm(tries = 1) }

    @Test fun aRowOpensAsItsOwnAccount() {
        launch(WelcomeVariant.ComputerFirst, "user", "second")
        rule.onNode(hasContentDescription("@sam, Studio, @studio")).performScrollTo().performClick()
        rule.waitUntil(10_000) { rule.waitForIdle(); tokenOwners.isNotEmpty() }
        assertEquals(listOf("second"), tokenOwners.toList())
        assertEquals(listOf(SERVERS, SETUP), stack)
    }

    /** While every list is empty the first server may come from Happy Desktop: it shows by itself, on the same screen. */
    @Test fun anEmptyListIsReadAgainAndFillsInPlace() {
        servers = mapOf("user" to emptyList(), "second" to emptyList())
        failing = setOf("user")
        launch(WelcomeVariant.ComputerFirst, "user")
        waitFor("cloud.retry.user")
        failing = emptySet()
        click("cloud.retry.user")
        waitFor("cloud.empty.user")
        moves.clear()
        servers = mapOf("user" to TWO)
        rule.waitUntil(15_000) { rule.mainClock.advanceTimeBy(500); has("cloud.row.user.shared", unmerged = true) }
        settled()
        filled()
        assertTrue(moves.isEmpty())
    }

    // Signing out.

    private fun signOutOnCard(id: String) {
        click("cloud.account.menu.$id")
        rule.onNodeWithText("Sign out").performClick()
        rule.onNodeWithText("This removes this account’s servers", substring = true).assertIsDisplayed()
        rule.onNodeWithText("Sign out").performClick()
    }

    private fun lastSignOut(variant: WelcomeVariant) {
        launch(variant, "user")
        once(START) { signOutOnCard("user") }
        rule.node(if (variant == WelcomeVariant.LoginFirst) CloudTags.EMAIL_SIGN_IN else StartTags.CONTINUE).assertIsDisplayed()
    }

    @Test fun theLastSignOutIsTheFirstScreen() = lastSignOut(WelcomeVariant.ComputerFirst)
    @Test fun theLastSignOutIsLoginFirsts() = lastSignOut(WelcomeVariant.LoginFirst)

    @Test fun theComputersOwnSignOutIsTheFirstScreenToo() {
        servers = mapOf("user" to emptyList())
        launch(WelcomeVariant.LoginFirst, "user")
        once(START) {
            click(InstallDesktopTags.MORE)
            click(StartTags.signOut(0))
            rule.onNodeWithText("Sign out").performClick()
        }
        rule.node(CloudTags.EMAIL_SIGN_IN).assertIsDisplayed()
    }

    @Test fun aSignOutThatLeavesServersStays() {
        launch(WelcomeVariant.ComputerFirst, "user", "second")
        moves.clear()
        signOutOnCard("second")
        rule.waitUntilDoesNotExist(hasTestTag("cloud.section.second"), 10_000)
        settled()
        filled()
        assertTrue(moves.isEmpty())
    }

    @Test fun aSignOutThatLeavesOnlyEmptyAccountsIsTheComputer() {
        servers = mapOf("user" to TWO, "second" to emptyList())
        launch(WelcomeVariant.ComputerFirst, "user", "second")
        once(COMPUTER) { signOutOnCard("user") }
        computer()
    }

    // Add, from what is open, and one more account.

    private fun add(variant: WelcomeVariant, vararg accounts: String) {
        launch(variant, *accounts, cli = true)
        waitFor(AccountMenuTags.BUTTON)
        click(AccountMenuTags.BUTTON)
        waitFor(AccountMenuTags.ADD)
    }

    private fun closes() {
        val before = graph.auth.state.value
        once(HOME) { click(StartTags.CLOSE) }
        assertEquals(before, graph.auth.state.value)
    }

    @Test fun addSignedOutIsTheComputerWithClose() {
        add(WelcomeVariant.ComputerFirst)
        once(HOME, COMPUTER) { click(AccountMenuTags.ADD) }
        computer(second = "Sign in")
        closes()
    }

    @Test fun addSignedOutOnLoginFirstIsItWithClose() {
        add(WelcomeVariant.LoginFirst)
        once(HOME, ADD) { click(AccountMenuTags.ADD) }
        rule.node(CloudTags.EMAIL_SIGN_IN).assertIsDisplayed()
        closes()
    }

    @Test fun addWithServersIsYourServersReadFirst() {
        add(WelcomeVariant.ComputerFirst, "user")
        val latch = hold()
        once(HOME, SERVERS) {
            asked.clear()
            click(AccountMenuTags.ADD)
            rule.waitUntil(2_000) { "/v1/servers" in asked }
            rule.waitForIdle()
            assertTrue("home stays while they are read", moves.isEmpty())
            latch.countDown()
        }
        filled()
        closes()
    }

    @Test fun addWithNoServersIsTheComputer() {
        servers = mapOf("user" to emptyList())
        add(WelcomeVariant.ComputerFirst, "user")
        once(HOME, COMPUTER) { click(AccountMenuTags.ADD) }
        computer()
        closes()
    }

    @Test fun aSignInFromAddKeepsWhatIsOpenUnderIt() {
        add(WelcomeVariant.LoginFirst)
        once(HOME, ADD) { click(AccountMenuTags.ADD) }
        once(HOME, SERVERS) { signInElsewhere() }
        filled()
        closes()
    }

    @Test fun aSlowSignInFromAddIsNotClosed() {
        add(WelcomeVariant.LoginFirst)
        once(HOME, ADD) { click(AccountMenuTags.ADD) }
        assertTrue(has(StartTags.CLOSE))
        slowly({ signInElsewhere() }, SERVERS, ways, under = HOME)
        filled()
    }

    /** What [button] asked for is still read: nothing on the page leaves it, and then it opens. */
    private fun spinsOn(button: String, leaves: String, vararg under: String) {
        val latch = hold()
        chat(*under) {
            click(button)
            settled()
            assertTrue(has(leaves))
            leaves()
            assertTrue(moves.isEmpty())
            assertEquals(under.toList(), stack)
            latch.countDown()
        }
    }

    @Test fun theComputersArrowWaitsWithItsButton() {
        launch(WelcomeVariant.ComputerFirst, "user")
        once(SERVERS, COMPUTER) { click(CloudTags.PRIMARY) }
        spinsOn(InstallDesktopTags.SECOND, HeaderTags.LEFT, SERVERS, COMPUTER)
    }

    @Test fun theComputersCloseWaitsWithItsButton() {
        servers = mapOf("user" to emptyList())
        add(WelcomeVariant.ComputerFirst, "user")
        once(HOME, COMPUTER) { click(AccountMenuTags.ADD) }
        spinsOn(InstallDesktopTags.SECOND, StartTags.CLOSE, HOME, COMPUTER)
    }

    @Test fun yourServersCloseWaitsWithItsButton() {
        failing = setOf("user")
        add(WelcomeVariant.ComputerFirst, "user")
        once(HOME, SERVERS) { click(AccountMenuTags.ADD) }
        waitFor("cloud.retry.user")
        failing = emptySet()
        spinsOn(CloudTags.SECONDARY, StartTags.CLOSE, HOME, SERVERS)
    }

    @Test fun addAccountIsTheSignInOverYourServersThenTheRule() {
        servers = mapOf("user" to TWO, "second" to emptyList())
        launch(WelcomeVariant.ComputerFirst, "user")
        once(SERVERS, SIGN_IN) {
            click(CloudTags.MENU)
            click(StartTags.ADD_ACCOUNT)
        }
        rule.node(CloudTags.GOOGLE).assertIsDisplayed()
        once(SERVERS) { back() }
        once(SERVERS, SIGN_IN) {
            click(CloudTags.MENU)
            click(StartTags.ADD_ACCOUNT)
        }
        once(SERVERS) { signInElsewhere("second") }
        filled()
        rule.node("cloud.section.second").assertExists()
        assertNull(nav.previousBackStackEntry?.takeIf { it.destination !is NavGraph })
    }

    // Links.

    private fun open(link: String) = DeepLinks.offer(checkNotNull(parseDeepLink(link)))

    @Test fun theServersLinkSignedInFollowsTheRule() {
        servers = mapOf("user" to emptyList())
        launch(WelcomeVariant.ComputerFirst, "user")
        servers = mapOf("user" to TWO)
        once(SERVERS) { DeepLinks.offer(DeepLink.CloudServers) }
        filled()
    }

    @Test fun theServersLinkSignedOutIsTheSignInOverTheSlides() {
        launch(WelcomeVariant.ComputerFirst)
        once(START, SIGN_IN) { DeepLinks.offer(DeepLink.CloudServers) }
        once(SERVERS) { signInElsewhere() }
        filled()
    }

    @Test fun theServersLinkOnLoginFirstIsTheLoginItself() {
        launch(WelcomeVariant.LoginFirst)
        moves.clear()
        DeepLinks.offer(DeepLink.CloudServers)
        settled()
        assertEquals(listOf(START), stack)
        assertTrue(moves.isEmpty())
    }

    /** The launch read the lists for the very place the link asks for: an answer that differs a moment later moves nothing. */
    private fun atLaunch(link: String) {
        servers = mapOf("user" to emptyList())
        failing = setOf("user")
        open(link)
        launch(WelcomeVariant.ComputerFirst, "user") { failing = emptySet() }
        assertNull(DeepLinks.pending.value)
        rule.waitUntil(10_000) { rule.waitForIdle(); says("No servers yet") }
        settled()
        assertEquals(listOf(SERVERS), stack)
        assertEquals("every change", listOf(SERVERS), moves.toList())
    }

    @Test fun theServersLinkAtLaunchIsWhatTheLaunchDecided() = atLaunch("happy://cloud/servers")
    @Test fun aLinkToAServerNotHereAtLaunchIsToo() = atLaunch("happy://cloud/servers/studio")

    /** Ada's list has said there is none, and Sam's is still read, as Ada gets a server and [link] asks for it. */
    private fun linkWhileReading(link: String) {
        listed.clear()
        holding = setOf("second")
        val latch = hold()
        thread {
            while ("user" !in listed) Thread.sleep(5)
            servers = mapOf("user" to TWO, "second" to emptyList())
            open(link)
            latch.countDown()
        }
    }

    private fun readAgain(vararg every: String) {
        settled()
        assertEquals(listOf(SERVERS), stack)
        assertEquals("every change", every.toList(), moves.toList())
        filled()
        assertNull(DeepLinks.pending.value)
        assertEquals("read again once", 2, listed.count { it == "user" })
    }

    private fun duringLaunch(link: String) {
        servers = mapOf("user" to emptyList(), "second" to emptyList())
        launch(WelcomeVariant.ComputerFirst, "user", "second", reading = { linkWhileReading(link) })
        readAgain(SERVERS)
    }

    @Test fun aServersLinkWhileTheLaunchReadsIsReadFor() = duringLaunch("happy://cloud/servers")
    @Test fun aLinkToANewServerWhileTheLaunchReadsIsToo() = duringLaunch("happy://cloud/servers/studio")

    @Test fun aServersLinkWhileTheOpenAccountsPlaceIsReadIsReadFor() {
        servers = mapOf("user" to emptyList(), "second" to emptyList())
        launch(WelcomeVariant.ComputerFirst, "user", "second", cli = true)
        waitFor(AccountMenuTags.BUTTON)
        moves.clear()
        linkWhileReading("happy://cloud/servers")
        runBlocking { graph.auth.logout() }
        rule.waitUntil(10_000) { rule.waitForIdle(); moves.isNotEmpty() }
        readAgain(SERVERS)
    }

    @Test fun theServersLinkAtLaunchSignedOutIsStillTheSignIn() {
        DeepLinks.offer(DeepLink.CloudServers)
        launch(WelcomeVariant.ComputerFirst)
        rule.waitUntil(10_000) { rule.waitForIdle(); stack == listOf(START, SIGN_IN) }
        settled()
        assertEquals(listOf(START, SIGN_IN), moves.toList())
    }

    /**
     * The servers link reads from [from]'s page; before its answer, which
     * would lead to the computer's screen, [newer] opens something. The
     * answer moves nothing then, nor once Back is on that page again.
     */
    private fun overtaken(newer: () -> Unit, then: List<String>, backTo: List<String> = listOf(SERVERS)) {
        launch(WelcomeVariant.ComputerFirst, "user")
        servers = mapOf("user" to emptyList())
        val latch = hold()
        asked.clear()
        DeepLinks.offer(DeepLink.CloudServers)
        rule.waitUntil(5_000) { rule.waitForIdle(); "/v1/servers" in asked }
        newer()
        rule.waitUntil(5_000) { rule.waitForIdle(); stack == then }
        latch.countDown()
        settled()
        assertEquals(then, stack)
        if (then != backTo) back()
        rule.waitUntil(5_000) { rule.waitForIdle(); stack == backTo }
        settled()
        assertEquals("on the page it was read from again", backTo, stack)
    }

    @Test fun aSlowServersLinkLeavesTheInviteOpenedSince() = overtaken({ open(INVITATION) }, listOf(SERVERS, INVITE))
    @Test fun aSlowServersLinkLeavesTheComputerOpenedSince() = overtaken({ click(CloudTags.PRIMARY) }, listOf(SERVERS, COMPUTER))
    @Test fun aSlowServersLinkLeavesTheSignInOpenedSince() = overtaken({ click(CloudTags.MENU); click(StartTags.ADD_ACCOUNT) }, listOf(SERVERS, SIGN_IN))
    @Test fun aSlowServersLinkLeavesTheSetupChatOpenedSince() = overtaken({ click(CloudTags.SECONDARY) }, listOf(SERVERS, SETUP))

    /** A newer link that opens no page of its own here is newer all the same. */
    @Test fun aSlowServersLinkGivesWayToAnyNewerLink() = overtaken({ open("happy://session/s1") }, listOf(SERVERS))

    /** Nor is a menu: the answer never takes the screen from under it. */
    @Test fun aSlowServersLinkLeavesTheMenuOpenedSince() {
        launch(WelcomeVariant.ComputerFirst, "user")
        servers = mapOf("user" to emptyList())
        val latch = hold()
        asked.clear()
        DeepLinks.offer(DeepLink.CloudServers)
        rule.waitUntil(5_000) { rule.waitForIdle(); "/v1/servers" in asked }
        moves.clear()
        click(CloudTags.MENU)
        waitFor(StartTags.ADD_ACCOUNT)
        latch.countDown()
        settled()
        rule.node(StartTags.ADD_ACCOUNT).assertIsDisplayed()
        assertTrue(moves.isEmpty())
        assertEquals(listOf(SERVERS), stack)
    }

    /**
     * The open account is signed out, and what comes in its place is still
     * read: its home stays meanwhile, and [act] on it moves nothing there.
     */
    private fun closing(act: () -> Unit, vararg to: String) {
        launch(WelcomeVariant.ComputerFirst, "user", cli = true)
        waitFor(AccountMenuTags.BUTTON)
        val latch = hold()
        runBlocking { graph.auth.logout() }
        rule.waitUntil(5_000) { rule.waitForIdle(); graph.closes.value }
        moves.clear()
        act()
        settled()
        assertEquals("home stays", listOf(HOME), stack)
        assertTrue(moves.isEmpty())
        latch.countDown()
        rule.waitUntil(10_000) { rule.waitForIdle(); stack == to.toList() }
        settled()
        assertEquals("every change", to.toList(), moves.toList())
        assertNull(DeepLinks.pending.value)
    }

    @Test fun anInviteWhileTheOpenAccountClosesOpensOverTheNewRoot() = closing({ open(INVITATION) }, SERVERS, INVITE)
    @Test fun aServersLinkWhileTheOpenAccountClosesIsTheNewRoot() = closing({ DeepLinks.offer(DeepLink.CloudServers) }, SERVERS)
    @Test fun addWhileTheOpenAccountClosesDoesNothing() = closing({
        click(AccountMenuTags.BUTTON)
        waitFor(AccountMenuTags.ADD)
        click(AccountMenuTags.ADD)
    }, SERVERS)

    /** The scanner is no page of the stack. */
    @Test fun aSlowServersLinkLeavesTheScannerOpenedSince() {
        launch(WelcomeVariant.ComputerFirst, "user")
        once(SERVERS, COMPUTER) { click(CloudTags.PRIMARY) }
        val latch = hold()
        asked.clear()
        DeepLinks.offer(DeepLink.CloudServers)
        rule.waitUntil(5_000) { rule.waitForIdle(); "/v1/servers" in asked }
        moves.clear()
        click(InstallDesktopTags.SCAN)
        rule.waitUntil(5_000) { rule.waitForIdle(); scans }
        latch.countDown()
        settled()
        camera.complete(Unit)
        settled()
        assertTrue(moves.isEmpty())
        assertEquals(listOf(SERVERS, COMPUTER), stack)
    }

    /** No account is asked for first: a link goes straight to its own confirmation. */
    @Test fun aColdTerminalWaitsOnlyForItsOwnApproval() {
        open(TERMINAL_URL_PREFIX + "AQ" + "A".repeat(41))
        launch(WelcomeVariant.LoginFirst)
        waitFor(TerminalScreenTags.REJECT)
        assertNull(DeepLinks.pending.value)
        assertTrue(server.requestsTo("/v1/auth").isEmpty())
        click(TerminalScreenTags.REJECT)
        waitFor(CloudTags.EMAIL_SIGN_IN)
    }

    @Test fun aLinkOverTheSignInPairsAtOnce() {
        launch(WelcomeVariant.ComputerFirst)
        toSignIn()
        open(pairingCode(n = "Lab Mac", e = System.currentTimeMillis() + 300_000))
        rule.waitUntil(10_000) { rule.waitForIdle(); graph.agentPairing.value?.state?.value?.agentName == "Lab Mac" }
        assertNull(DeepLinks.pending.value)
        assertFalse(runBlocking { account.signedIn() })
    }

    /** The newer link takes the invite's place, and its consent goes with it: the sign-in that follows joins nothing. */
    @Test fun theServersLinkLeavesAnInviteAndItsConsent() {
        launch(WelcomeVariant.ComputerFirst)
        open(INVITATION)
        rule.waitUntil(10_000) { rule.waitForIdle(); says("Sign in to join") }
        once(START, INVITE, SIGN_IN) { rule.onNodeWithText("Sign in to join").performClick() }
        once(START, SIGN_IN) { DeepLinks.offer(DeepLink.CloudServers) }
        once(SERVERS) { signInElsewhere() }
        filled()
        assertFalse("/v1/invites/accept" in asked)
    }

    /** It joins only by a tap, and its sign-in goes on to it, not to the rule. */
    @Test fun anInvitesSignInGoesBackToTheInvite() {
        launch(WelcomeVariant.LoginFirst)
        open(INVITATION)
        rule.waitUntil(10_000) { rule.waitForIdle(); "/v1/invites/preview" in asked && says("Sign in to join") }
        assertFalse("/v1/invites/accept" in asked)
        once(START, INVITE, SIGN_IN) { rule.onNodeWithText("Sign in to join").performClick() }
        rule.waitForIdle()
        moves.clear()
        signInElsewhere()
        rule.waitUntil(10_000) { rule.waitForIdle(); "/v1/invites/accept" in asked }
        settled()
        assertEquals(listOf(INVITE), moves.toList())
        assertEquals(listOf(START, INVITE), stack)
    }

    // The debug and preview builds' switch.

    @Test fun theTestSwitchShowsEitherFirstScreenAtOnceAndKeepsIt() {
        launch(WelcomeVariant.ComputerFirst)
        toComputer()
        once(START) {
            click(InstallDesktopTags.MORE)
            click(StartTags.test(WelcomeVariant.LoginFirst))
        }
        rule.node(CloudTags.EMAIL_SIGN_IN).assertIsDisplayed()
        assertEquals(WelcomeVariant.LoginFirst, graph.welcome.firstScreen)
        once(SERVERS) { signInElsewhere() }
        // Signed in, it shows what a new phone sees, and goes on by itself only once somebody signs in on it.
        once(START) {
            click(CloudTags.MENU)
            click(StartTags.test(WelcomeVariant.LoginFirst))
        }
        settled()
        assertEquals(listOf(START), stack)
        rule.node(CloudTags.EMAIL_SIGN_IN).assertIsDisplayed()
        once(START) {
            click(StartTags.MORE)
            click(StartTags.test(WelcomeVariant.ComputerFirst))
        }
        rule.node(StartTags.CONTINUE).assertIsDisplayed()
        assertEquals(WelcomeVariant.ComputerFirst, graph.welcome.firstScreen)
    }

    // A rotation: the same stack, nothing walked again, nothing made twice.

    private fun rotates(restoration: StateRestorationTester, expected: List<String>) {
        settled()
        assertEquals(expected, stack)
        val made = creates.size
        moves.clear()
        restoration.emulateSavedInstanceStateRestore()
        settled()
        assertEquals("the stack is the one it had", expected, stack)
        // The new navigation says where it is, once.
        assertEquals(listOf(expected.last()), moves.toList())
        assertEquals(made, creates.size)
    }

    @Test fun aRotationKeepsTheComputerAndItsBack() {
        val restoration = StateRestorationTester(rule)
        launch(WelcomeVariant.ComputerFirst, "user", restoration = restoration)
        once(SERVERS, COMPUTER) { click(CloudTags.PRIMARY) }
        rotates(restoration, listOf(SERVERS, COMPUTER))
        once(SERVERS) { back() }
        filled()
    }

    @Test fun aRotationInTheChatMakesNoSecondServer() {
        servers = mapOf("user" to emptyList())
        val restoration = StateRestorationTester(rule)
        launch(WelcomeVariant.ComputerFirst, "user", restoration = restoration)
        chat(COMPUTER) { click(InstallDesktopTags.SECOND) }
        rotates(restoration, listOf(COMPUTER, SETUP))
        rule.waitUntil(15_000) { says("What are you building?") }
        assertEquals(listOf("user"), creates.toList())
        back()
        waitFor("cloud.row.user.chat")
    }

    /** Turned while the lists are read, it still moves once. */
    @Test fun aRotationAtTheEndOfASignIn() {
        val restoration = StateRestorationTester(rule)
        launch(WelcomeVariant.LoginFirst, restoration = restoration)
        val latch = hold()
        signInElsewhere()
        rule.waitUntil(10_000) { rule.waitForIdle(); "/v1/servers" in asked }
        rotates(restoration, listOf(START))
        once(SERVERS) { latch.countDown() }
        filled()
    }

    /** What was read before a rotation is no reason to begin somewhere else after it. */
    @Test fun aRotationAfterTheStandingChangedKeepsItsScreen() {
        val restoration = StateRestorationTester(rule)
        launch(WelcomeVariant.ComputerFirst, restoration = restoration)
        toSignIn()
        once(SERVERS) { signInElsewhere() }
        rotates(restoration, listOf(SERVERS))
        filled()
        assertEquals(AuthState.SignedOut, graph.auth.state.value)
        assertFalse(has(HomeTags.LINK))
    }

    // The process gone and the app come back: MainActivity reads where the phone stands again before anything shows.

    private fun comesBack(restoration: StateRestorationTester, vararg to: String) {
        settled()
        val made = creates.size
        runBlocking { graph.land() }
        moves.clear()
        // Another each time it is asked: what saved the stack is not what restores it.
        stackProcess = { java.util.UUID.randomUUID().toString() }
        models = object : ViewModelStoreOwner { override val viewModelStore = ViewModelStore() }
        restoration.emulateSavedInstanceStateRestore()
        settled()
        assertEquals("the whole stack", to.toList(), stack)
        assertEquals("one arrival", listOf(to.last()), moves.toList())
        assertEquals("nothing is made again", made, creates.size)
    }

    @Test fun aNewProcessKeepsTheComputerAndItsBack() {
        val restoration = StateRestorationTester(rule)
        launch(WelcomeVariant.ComputerFirst, "user", restoration = restoration)
        once(SERVERS, COMPUTER) { click(CloudTags.PRIMARY) }
        comesBack(restoration, SERVERS, COMPUTER)
        once(SERVERS) { back() }
        filled()
    }

    /** Its code is spent: the page it comes back to goes on to where the sign-in leads, and asks for no other. */
    @Test fun aNewProcessAtTheEndOfAnEmailSignInGoesOn() {
        val restoration = StateRestorationTester(rule)
        launch(WelcomeVariant.LoginFirst, cli = true, restoration = restoration)
        waitFor(AccountMenuTags.BUTTON)
        click(AccountMenuTags.BUTTON)
        waitFor(AccountMenuTags.ADD)
        once(HOME, ADD) { click(AccountMenuTags.ADD) }
        email(typed = "12345")
        val latch = hold()
        rule.node(CloudTags.EMAIL_CODE).performTextInput("6")
        rule.waitUntil(10_000) { rule.waitForIdle(); "/v1/servers" in asked }
        comesBack(restoration, HOME, ADD, EMAIL, CODE)
        once(HOME, SERVERS) { latch.countDown() }
        filled()
        assertEquals(1, asked.count { it == "/v2/auth/email/verify" })
    }

    /** The setup was in memory: Your servers has the server it made, and nothing makes another. */
    @Test fun aNewProcessInTheChatIsYourServersWithItsServer() {
        servers = mapOf("user" to emptyList())
        val restoration = StateRestorationTester(rule)
        launch(WelcomeVariant.ComputerFirst, "user", restoration = restoration)
        chat(COMPUTER) { click(InstallDesktopTags.SECOND) }
        comesBack(restoration, SERVERS)
        waitFor("cloud.row.user.chat")
        assertEquals(listOf("user"), creates.toList())
    }

    /** Signed in in the browser, say, while the process was gone. */
    @Test fun aNewProcessSignedInMeanwhileNeverShowsTheFirstScreenAgain() {
        servers = mapOf("user" to emptyList())
        val restoration = StateRestorationTester(rule)
        launch(WelcomeVariant.ComputerFirst, restoration = restoration)
        toComputer()
        signInElsewhere()
        account.leavePicker()
        comesBack(restoration, COMPUTER)
        computer()
    }

    @Test fun aSessionThatEndsInTheSetupSaysSoWhereItLeads() {
        launch(WelcomeVariant.ComputerFirst, "user")
        chatCreate = { ended = setOf("user"); 401 to "{}" }
        moves.clear()
        click(CloudTags.SECONDARY)
        rule.waitUntil(15_000) { rule.waitForIdle(); moves.size == 2 }
        settled()
        assertEquals(listOf(SETUP, SERVERS), moves.toList())
        assertEquals(listOf(SERVERS), stack)
        assertTrue(ShadowToast.getTextOfLatestToast().startsWith("Your Happy Cloud sign-in has ended"))
        waitFor("cloud.signIn.user")
    }

    private companion object {
        const val INVITATION = "https://join.happy.engineering/#AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde"
        const val START = "StartRoute"
        const val COMPUTER = "ComputerRoute"
        const val SERVERS = "ServersRoute"
        const val SIGN_IN = "CloudRoute"
        const val SETUP = "CloudSetupRoute"
        const val INVITE = "CloudInviteRoute"
        const val EMAIL = "CloudEmailRoute"
        const val CODE = "CloudEmailCodeRoute"
        const val ADD = "ConnectRoute"
        const val HOME = "HomeRoute"
        val TWO = listOf(
            """{"id":"shared","name":"studio","displayName":"Studio","url":"https://studio.happy-clusters.com"}""",
            """{"id":"private-OWNER","name":"private-OWNER","private":true,"url":"https://private-OWNER.happy-clusters.com"}""",
        )
        const val CHAT = """{"id":"chat","name":"tmp-1","url":"https://tmp-1.happy-clusters.com","onboarding_chat_open":true}"""
    }
}
