package com.slopus.happy.ui.connection

import android.content.Context
import android.graphics.Bitmap
import androidx.compose.material3.Text
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.toRoute
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.cloudflow.Access
import com.slopus.happy.cloudflow.Problem
import com.slopus.happy.cloudflow.Result
import com.slopus.happy.cloudflow.Screen
import com.slopus.happy.connection.AgentConnection
import com.slopus.happy.connection.AgentConnections
import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.ServerAccess
import com.slopus.happy.connection.ServerAuthException
import com.slopus.happy.connection.ServerSignInState
import com.slopus.happy.testing.FakeHappyServer
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.components.HeaderTags
import com.slopus.happy.ui.node
import com.slopus.happy.ui.page
import com.slopus.happy.ui.setHappyContent
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.serialization.json.Json
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * The app's own pages of Happy Cloud's connect flow (CloudFlowPages.kt),
 * every screen of the flow drawn by them and what is tapped on them sent
 * to the flow: the real driver, navigator and composables, in the app's
 * own routes, with a network answered by hand. Each screen is saved as it
 * shows when `HAPPY_SHOTS_DIR` is set.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CloudFlowPagesShots {
    @get:Rule val rule = createComposeRule()

    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val registry = context.getSharedPreferences(AgentConnections.REGISTRY_PREFS, Context.MODE_PRIVATE)
    private val base = checkNotNull(HappyCloud.base)
    private val acme = CloudServer(id = "s1", name = "acme", url = "https://acme.$base", role = "owner", displayName = "Acme")
    private val beta = CloudServer(id = "s2", name = "beta", url = "https://beta.$base", role = "member", displayName = "Beta")
    private val net = FakeCloudNetwork()
    private val driver = CloudFlowDriver(net)
    private val signIn = MutableStateFlow<Long?>(1)
    private lateinit var server: FakeHappyServer
    private lateinit var graph: AppGraph
    private lateinit var nav: NavHostController
    private val screen get() = driver.flow.value.screen

    private fun text(id: Int, vararg args: Any) = context.getString(id, *args)

    private fun home(vararg servers: CloudServer, waitlist: Boolean = false) = CloudFlowFixtures.home(*servers, waitlist = waitlist)

    @Before
    fun start() {
        // A server kept on the phone while it keeps its member waiting: the account menu's row.
        registry.edit().putString("accounts", Json.encodeToString(listOf(AgentConnection("kept", "Gamma", addedAt = 1, server = "https://gamma.$base", access = ServerAccess.Waitlisted)))).commit()
        server = FakeHappyServer().start()
        graph = AppGraph(context, clientId = "android/test", defaultServerUrl = server.url, secureStoreKeys = SoftwareKeys(), databaseName = null)
    }

    @After
    fun over() {
        driver.onCleared()
        graph.close()
        server.close()
        registry.edit().clear().commit()
    }

    /** Home, and Happy Cloud's own pages over it as the app registers them. */
    private fun app() {
        rule.setHappyContent {
            nav = rememberNavController()
            val flow = rememberCloudFlow(driver, nav, signIn) { true }
            CompositionLocalProvider(LocalCloudFlow provides flow) {
                NavHost(nav, startDestination = HomeRoute) {
                    composable<HomeRoute> { Text("home") }
                    cloudRoutes(graph, nav)
                    page<CloudWaitlistRoute> { entry -> CloudKeptPage(graph, nav, entry.toRoute<CloudWaitlistRoute>(), entry) }
                    composable<com.slopus.happy.ui.start.InstallDesktopRoute> { Text("pair") }
                }
            }
        }
        rule.waitForIdle()
    }

    private fun act(block: () -> Unit) {
        rule.runOnIdle(block)
        rule.waitForIdle()
    }

    private fun stack() = nav.currentBackStack.value.mapNotNull { it.destination.route?.substringAfterLast('.')?.substringBefore('?')?.substringBefore('/') }

    private fun save(name: String) {
        val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File) ?: return
        dir.mkdirs()
        // Twice: Robolectric's first capture after a change misses the layers that changed (a row just dimmed, a picture just loaded).
        rule.onRoot().captureToImage()
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test
    fun yourServersIsTheFlowsListAndItsTapsAreTheFlowsEvents() {
        app()
        act { nav.navigate(CloudRoute) { launchSingleTop = true } }
        // Signed in: the list being read.
        assertEquals(Screen.Loading(0), screen)
        rule.node(CloudTags.TITLE).assertIsDisplayed()
        save("02-loading")

        act { net.answer("load", Result.Failed, cloud = CloudException.Reason.Unreachable) }
        rule.onNodeWithText(text(R.string.team_server_try_again)).assertIsDisplayed()
        save("03-load-failed")
        rule.node(CloudTags.PRIMARY).performClick()
        rule.waitForIdle()
        assertEquals(Screen.Loading(1), screen)

        act { net.answer("load", Result.Home(home(acme, beta))) }
        rule.onNodeWithText("Acme").assertIsDisplayed()
        rule.onNodeWithText("@beta").assertIsDisplayed()
        save("04-your-servers")

        // A row is one tap: the server is asked, its row spinning, the list's page still up.
        rule.node(CloudTags.server("acme")).performClick()
        rule.waitForIdle()
        assertEquals(Screen.Connecting(home(acme, beta), acme, 2), screen)
        assertEquals(listOf("HomeRoute", "CloudRoute"), stack())
        rule.mainClock.advanceTimeBy(CloudServersSpec.SPINNER_DELAY + 100)
        // The other rows wait, dimmed, and so do +, ⋮ and Scan QR code.
        rule.node(CloudTags.server("beta")).assertIsDisplayed()
        rule.node(CloudTags.CREATE).assertIsNotEnabled()
        // Settled: the other rows fade to their dimmed look over a moment.
        rule.mainClock.advanceTimeBy(2_000)
        rule.waitForIdle()
        save("05-row-connecting")

        // Not reached: its own page, to try again.
        act { net.answer("ask acme", Result.Failed, ServerAuthException.Reason.Unreachable) }
        assertEquals(listOf("HomeRoute", "CloudRoute", "CloudServerRoute"), stack())
        rule.onNodeWithText(text(R.string.team_server_failed)).assertIsDisplayed()
        save("06-connecting-failed")
        rule.onNodeWithText(text(R.string.team_server_try_again)).performClick()
        rule.waitForIdle()
        assertEquals(Screen.Connecting(home(acme, beta), acme, 3), screen)
        rule.onNodeWithText(text(R.string.cloud_connecting, "@acme")).assertIsDisplayed()
        save("07-connecting")

        // Let in, and new there: Create your profile, the sign-in's own step.
        act { net.answer("ask acme", Result.Admitted(Access.Active, CloudFlowFixtures.pass())) }
        act { net.entries.single().state.value = ServerSignInState.NeedsName(acme.url, suggested = "Ada") }
        rule.onNodeWithText(text(R.string.cloud_profile_title)).assertIsDisplayed()
        save("08-profile")

        // Back works while the device signs in: Your servers, read again; that sign-in is over.
        rule.node(HeaderTags.LEFT).performClick()
        rule.waitForIdle()
        assertTrue(screen is Screen.List)
        assertTrue(net.entries.single().closed)
        assertEquals(listOf("HomeRoute", "CloudRoute"), stack())
        act { net.answer("load", Result.Home(home(acme, beta))) }

        // Banned.
        rule.node(CloudTags.server("beta")).performClick()
        rule.waitForIdle()
        act { net.answer("ask beta", Result.Admitted(Access.Banned, CloudFlowFixtures.pass())) }
        rule.node(ServerAccessTags.BANNED).assertIsDisplayed()
        save("09-banned")
        rule.node(HeaderTags.LEFT).performClick()
        rule.waitForIdle()
        assertTrue(screen is Screen.List)
        act { net.answer("load", Result.Home(home(acme, beta))) }

        // The +: the form the list says, at once, and once.
        rule.node(CloudTags.CREATE).performClick()
        rule.waitForIdle()
        assertEquals(Screen.Naming(home(acme, beta), null), screen)
        assertEquals(listOf("HomeRoute", "CloudRoute", "CloudServerRoute"), stack())
        rule.onNodeWithText(text(R.string.cloud_create)).assertIsDisplayed()
        save("10-create-your-server")
        // Sent: the form waits, and a name the API refuses is said on it.
        act { driver.submit("acme") }
        assertTrue(screen is Screen.Creating)
        save("11-creating")
        act { net.answer("create acme create", Result.Rejected(Problem.Taken), cloud = CloudException.Reason.Taken) }
        assertEquals(Screen.Naming(home(acme, beta), Problem.Taken), screen)
        save("12-name-taken")
        // Back from the form of an account with servers is their list, signed in.
        rule.node(HeaderTags.LEFT).performClick()
        rule.waitForIdle()
        assertTrue(screen is Screen.List)
        assertEquals(0, net.signOuts)

        // Use another account, and back on the welcome, out of Happy Cloud.
        act { driver.send(com.slopus.happy.cloudflow.Event.AnotherAccount) }
        assertEquals(Screen.SignedOut, screen)
        assertEquals(1, net.signOuts)
        save("01-welcome")
        rule.node(HeaderTags.LEFT).performClick()
        rule.waitForIdle()
        assertEquals(listOf("HomeRoute"), stack())
        assertEquals(Screen.Closed, screen)
    }

    @Test
    fun theFirstServerOnTheWaitlistIsReservedAndJoinedOnOnePage() {
        app()
        act { nav.navigate(CloudRoute) { launchSingleTop = true } }
        act { net.answer("load", Result.Home(home(waitlist = true))) }
        // No server and the waitlist on: Reserve server handle over the list's page.
        assertEquals(listOf("HomeRoute", "CloudRoute", "CloudServerRoute"), stack())
        rule.onNodeWithText(text(R.string.cloud_account_waitlist_title)).assertIsDisplayed()
        // Where he will write: the list's own account.
        rule.node(CloudWaitlistTags.HANDLE).assertIsDisplayed()
        save("13-reserve-handle")

        act { driver.submit("acme") }
        save("14-reserving")
        act { net.answer("create acme reserve", Result.Created(acme)) }
        assertTrue(screen is Screen.Connecting)
        // Still the waitlist's page while the server is asked: no Connecting slid in between.
        rule.onNodeWithText(text(R.string.cloud_account_waitlist_title)).assertIsDisplayed()
        act { net.answer("ask acme", Result.Admitted(Access.Waitlisted, CloudFlowFixtures.pass())) }
        assertTrue(screen is Screen.Reserved)
        rule.onNodeWithText(text(R.string.cloud_account_waitlist_joined_title)).assertIsDisplayed()
        assertEquals(acme, net.kept.single().first)
        save("15-joined-waitlist")

        // Shown, it asks again at once and every 5 s; a tick while asking asks nothing more.
        assertEquals(listOf("ask acme"), net.waiting())
        act { net.answer("ask acme", Result.Admitted(Access.Waitlisted, CloudFlowFixtures.pass())) }
        rule.mainClock.advanceTimeBy(ServerAccessSpec.POLL_MILLIS + 100)
        rule.waitForIdle()
        assertEquals(listOf("ask acme"), net.waiting())

        // Let in: joined still as the device signs in, then the server opens.
        act { net.answer("ask acme", Result.Admitted(Access.Active, CloudFlowFixtures.pass("let in"))) }
        assertTrue(screen is Screen.Entering)
        rule.onNodeWithText(text(R.string.cloud_account_waitlist_joined_title)).assertIsDisplayed()
        act { net.entries.single().done() }
        assertEquals(listOf(acme), net.opened)
    }

    @Test
    fun backFromTheFirstReservedServerIsYourServersWhichListsIt() {
        app()
        act { nav.navigate(CloudRoute) { launchSingleTop = true } }
        act { net.answer("load", Result.Home(home(waitlist = true))) }
        act { driver.submit("acme") }
        act { net.answer("create acme reserve", Result.Created(acme)) }
        act { net.answer("ask acme", Result.Admitted(Access.Waitlisted, CloudFlowFixtures.pass())) }
        rule.node(CloudWaitlistTags.CLOSE).performClick()
        rule.waitForIdle()
        assertEquals(listOf("HomeRoute", "CloudRoute"), stack())
        rule.node(CloudTags.TITLE).assertIsDisplayed()
        rule.onNodeWithText("Acme").assertIsDisplayed()
        assertEquals(0, net.signOuts)
        save("16-your-servers-after-reserving")
    }

    @Test
    fun aKeptWaitlistedServersPageOverHomeIsTheFlowsAndItsCloseLeaves() {
        app()
        val kept = CloudServer(id = "", name = "gamma", url = "https://gamma.$base", connection = "kept")
        act { nav.navigate(CloudWaitlistRoute("kept", closes = true)) { launchSingleTop = true } }
        assertEquals(Screen.Reserved<CloudServer, com.slopus.happy.connection.CloudMe?>(null, kept, 0), screen)
        assertEquals(listOf("ask gamma"), net.log)
        rule.onNodeWithText(text(R.string.cloud_account_waitlist_joined_title)).assertIsDisplayed()
        save("17-kept-waitlist-over-home")
        rule.node(CloudWaitlistTags.CLOSE).performClick()
        rule.waitForIdle()
        assertEquals(listOf("HomeRoute"), stack())
        assertEquals(Screen.Closed, screen)
        // Its late answer opens nothing.
        act { net.answer("ask gamma", Result.Admitted(Access.Active, CloudFlowFixtures.pass(kept = "kept"))) }
        assertTrue(net.entered.isEmpty() && net.opened.isEmpty())
    }
    /**
     * Finding 6: a kept server's own waitlist page says the email it was
     * kept with, never the phone's last sign-in, which may be another
     * account's; kept with none, it says none.
     */
    @Test
    fun aKeptServersPageSaysTheEmailItWasKeptWith() {
        fun shown(email: String) = email.replace(".", "\u2060.\u2060").replace("@", "\u2060@\u2060")
        kotlinx.coroutines.runBlocking { graph.agentConnections.update("kept") { it.copy(cloudEmail = "alex@example.com") } }
        // Someone else signed in on this phone since.
        graph.cloudLastSignIn.remember("blake@example.com", com.slopus.happy.connection.CloudLastSignIn.Method.Email)
        app()
        act { nav.navigate(CloudWaitlistRoute("kept", closes = true)) { launchSingleTop = true } }
        rule.onNodeWithText(shown("alex@example.com"), substring = true).assertIsDisplayed()
        rule.onNodeWithText(shown("blake@example.com"), substring = true).assertDoesNotExist()
        rule.node(CloudWaitlistTags.CLOSE).performClick()
        rule.waitForIdle()
        kotlinx.coroutines.runBlocking { graph.agentConnections.update("kept") { it.copy(cloudEmail = null) } }
        act { nav.navigate(CloudWaitlistRoute("kept", closes = true)) { launchSingleTop = true } }
        rule.onNodeWithText(shown("blake@example.com"), substring = true).assertDoesNotExist()
        rule.onNodeWithText(text(R.string.cloud_account_waitlist_body_no_email), substring = true).assertIsDisplayed()
    }
}
