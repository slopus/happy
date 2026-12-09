package com.slopus.happy.ui.connection

import android.content.Context
import androidx.compose.material3.Text
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.assertIsDisplayed
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.toRoute
import androidx.navigationevent.NavigationEvent
import androidx.navigationevent.NavigationEventDispatcher
import androidx.navigationevent.NavigationEventInput
import androidx.navigationevent.compose.LocalNavigationEventDispatcherOwner
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.AppGraph
import com.slopus.happy.cloudflow.Access
import com.slopus.happy.cloudflow.Event
import com.slopus.happy.cloudflow.Result
import com.slopus.happy.cloudflow.Screen
import com.slopus.happy.connection.AgentConnection
import com.slopus.happy.connection.AgentConnections
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.ServerAccess
import com.slopus.happy.connection.ServerSignInState
import com.slopus.happy.testing.FakeHappyServer
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.RetainedNavHost
import com.slopus.happy.ui.RetainedPagesState
import com.slopus.happy.ui.rememberNavMotion
import com.slopus.happy.ui.page
import com.slopus.happy.ui.setHappyContent
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.serialization.json.Json
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/**
 * Back on Happy Cloud's pages, the app's own (CloudFlowPages.kt) in the
 * app's own host ([RetainedNavHost]): where Back takes a page off, it is
 * the host's pop, previewed as the gesture moves, and the flow's `back` is
 * sent as the pop is made; a gesture let go of sends nothing (the review's
 * tenth finding). Where Back stays on the page, the page answers it.
 *
 * And the old Create page's route, which an older build may have saved in
 * the back stack, restores (the review's ninth finding).
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class CloudFlowBackTest {
    @get:Rule val rule = createComposeRule()

    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val registry = context.getSharedPreferences(AgentConnections.REGISTRY_PREFS, Context.MODE_PRIVATE)
    private val base = checkNotNull(HappyCloud.base)
    private val acme = CloudServer(id = "s1", name = "acme", url = "https://acme.$base", role = "owner", displayName = "Acme")
    private val net = FakeCloudNetwork()
    private val driver = CloudFlowDriver(net)
    private val signIn = MutableStateFlow<Long?>(1)
    private var session = true
    private lateinit var server: FakeHappyServer
    private lateinit var graph: AppGraph
    private lateinit var nav: NavHostController
    private lateinit var events: NavigationEventDispatcher

    /** The host's own pages: whose gesture it previews ([RetainedPagesState.completeGesture], set as its Back handler takes a gesture's start). */
    private val retention = RetainedPagesState()
    private val screen get() = driver.flow.value.screen

    private class BackInput : NavigationEventInput() {
        fun start() = dispatchOnBackStarted(NavigationEvent(swipeEdge = NavigationEvent.EDGE_LEFT))
        fun progress(value: Float) = dispatchOnBackProgressed(NavigationEvent(swipeEdge = NavigationEvent.EDGE_LEFT, progress = value))
        fun complete() = dispatchOnBackCompleted()
        fun cancel() = dispatchOnBackCancelled()
    }

    private val input = BackInput()

    @Before
    fun start() {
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

    /** Home, and Happy Cloud's pages over it, in the app's own host with its own Back. */
    private fun app() {
        rule.setHappyContent {
            nav = rememberNavController()
            events = checkNotNull(LocalNavigationEventDispatcherOwner.current).navigationEventDispatcher
            val flow = rememberCloudFlow(driver, nav, signIn) { session }
            CompositionLocalProvider(LocalCloudFlow provides flow) {
                RetainedNavHost(nav, HomeRoute, rememberNavMotion(), retention = retention) {
                    page<HomeRoute> { Text("home") }
                    cloudRoutes(graph, nav)
                    page<CloudWaitlistRoute> { entry -> CloudKeptPage(graph, nav, entry.toRoute<CloudWaitlistRoute>(), entry) }
                    page<ServerSignInRoute> { Text("server sign-in") }
                }
            }
        }
        rule.waitForIdle()
        rule.runOnIdle { events.addInput(input) }
    }

    private fun act(block: () -> Unit) {
        rule.runOnIdle(block)
        rule.waitForIdle()
    }

    private fun stack() = nav.currentBackStack.value.mapNotNull { it.destination.route?.substringAfterLast('.')?.substringBefore('?')?.substringBefore('/') }

    private fun listed(vararg servers: CloudServer) {
        app()
        act { nav.navigate(CloudRoute) { launchSingleTop = true } }
        act { net.answer("load", Result.Home(CloudFlowFixtures.home(*servers))) }
    }

    /** Whether the host itself took the last gesture's start, and so previews it (its page under it drawn as it moves). */
    private var previewed = false

    /** A back gesture begun and moved halfway, then let go of. */
    private fun backLetGo() {
        act { input.start() }
        previewed = retention.completeGesture != null
        act { input.progress(.5f) }
        act { input.cancel() }
    }

    /** A back gesture made in full (or Back pressed). */
    private fun back() {
        act { input.start() }
        previewed = retention.completeGesture != null
        act { input.progress(.5f) }
        act { input.complete() }
    }

    @Test
    fun aGestureLetGoOfSendsNothingAndOneMadePopsTheServersPageAsTheFlowsBack() {
        listed(acme)
        act { driver.send(Event.CreateTapped) }
        assertEquals(listOf("HomeRoute", "CloudRoute", "CloudServerRoute"), stack())
        val before = driver.flow.value
        val asked = net.log.toList()
        backLetGo()
        // The host's gesture, previewed: no page handler took it.
        assertTrue(previewed)
        assertEquals(before, driver.flow.value)
        assertEquals(asked, net.log)
        assertEquals(listOf("HomeRoute", "CloudRoute", "CloudServerRoute"), stack())
        back()
        // The host's own pop, and the flow's back with it: the list, read again as it shows.
        assertEquals(listOf("HomeRoute", "CloudRoute"), stack())
        assertEquals(Screen.List(CloudFlowFixtures.home(acme), 1), screen)
        assertEquals(asked + "load", net.log)
        assertEquals(0, net.signOuts)
    }

    @Test
    fun whileCreatingBackIsTheFlowsAndTakesNoPageOff() {
        listed(acme)
        act { driver.send(Event.CreateTapped) }
        act { driver.submit("beta") }
        assertTrue(screen is Screen.Creating)
        back()
        // The page's own Back: nothing to preview, no page comes off.
        assertFalse(previewed)
        // The name is the person's again, on the same page.
        assertEquals(Screen.Naming(CloudFlowFixtures.home(acme), null), screen)
        assertEquals(listOf("HomeRoute", "CloudRoute", "CloudServerRoute"), stack())
    }

    @Test
    fun theWelcomesBackIsThePopThatClosesHappyCloud() {
        session = false
        signIn.value = null
        app()
        act { nav.navigate(CloudRoute) { launchSingleTop = true } }
        assertEquals(Screen.SignedOut, screen)
        backLetGo()
        assertTrue(previewed)
        assertEquals(Screen.SignedOut, screen)
        assertEquals(listOf("HomeRoute", "CloudRoute"), stack())
        back()
        assertEquals(listOf("HomeRoute"), stack())
        assertEquals(Screen.Closed, screen)
        assertEquals(0, net.signOuts)
    }

    @Test
    fun onYourServersBackSignsOutInPlace() {
        listed(acme)
        back()
        assertFalse(previewed)
        assertEquals(Screen.SignedOut, screen)
        assertEquals(1, net.signOuts)
        assertEquals(listOf("HomeRoute", "CloudRoute"), stack())
    }

    @Test
    fun aKeptServersPageClosesWithItsPop() {
        app()
        act { nav.navigate(CloudWaitlistRoute("kept", closes = true)) { launchSingleTop = true } }
        assertTrue(screen is Screen.Reserved)
        backLetGo()
        assertTrue(previewed)
        assertTrue(screen is Screen.Reserved)
        assertEquals(listOf("HomeRoute", "CloudWaitlistRoute"), stack())
        back()
        assertEquals(listOf("HomeRoute"), stack())
        assertEquals(Screen.Closed, screen)
    }

    /**
     * Review round 2, finding 3: a kept server whose own sign-in ended is
     * never left on "You're on the waitlist": its page says the sign-in
     * ended, and Try again signs in to it again, as any kept server signed
     * out does (`continueCloudWaitlist`).
     */
    @Test
    fun aKeptServerWhoseSignInEndedSaysSoAndSignsInAgain() {
        kotlinx.coroutines.runBlocking { graph.agentConnections.signedOut("kept") }
        assertTrue(graph.agentConnections.accounts.value.single().sessionEnded)
        app()
        act { nav.navigate(CloudWaitlistRoute("kept", closes = true)) { launchSingleTop = true } }
        // Its ask answers as the app's does for it: a sign-in to make again, never the account's session.
        act { net.answer("ask gamma", Result.Failed, reason = com.slopus.happy.connection.ServerAuthException.Reason.SignInRequired) }
        assertTrue(screen is Screen.Reserved)
        rule.onNodeWithText(context.getString(com.slopus.happy.R.string.team_server_error_sign_in_required)).assertIsDisplayed()
        assertEquals(0, rule.onAllNodesWithText(context.getString(com.slopus.happy.R.string.cloud_account_waitlist_joined_title)).fetchSemanticsNodes().size)
        act { rule.onNodeWithText(context.getString(com.slopus.happy.R.string.team_server_try_again)).performClick() }
        assertEquals(listOf("HomeRoute", "CloudWaitlistRoute", "ServerSignInRoute"), stack())
        assertEquals(0, net.signOuts)
    }

    /**
     * Desktop's review, checked here: a kept server's sign-in failed as its
     * own sign-in ended, then made again (Try again's sign-in, or the
     * switcher's). Back on top, its page asks the server again at once,
     * never left saying it failed over a waitlist that may let the member
     * in now.
     */
    @Test
    fun aKeptServerSignedInAgainAfterItFailedAsksAgain() {
        app()
        act { nav.navigate(CloudWaitlistRoute("kept", closes = true)) { launchSingleTop = true } }
        act { net.answer("ask gamma", Result.Admitted(Access.Active, CloudFlowFixtures.pass(kept = "kept"))) }
        assertTrue(screen is Screen.Entering)
        // Its sign-in found ended as it signed in.
        act {
            kotlinx.coroutines.runBlocking { graph.agentConnections.signedOut("kept") }
            net.entries.single().state.value = ServerSignInState.Failed(null, com.slopus.happy.connection.ServerAuthException.Reason.SignInRequired)
        }
        assertTrue(screen is Screen.Failed)
        rule.onNodeWithText(context.getString(com.slopus.happy.R.string.team_server_error_sign_in_required)).assertIsDisplayed()
        // Signed in again elsewhere: the same connection, live again.
        act {
            kotlinx.coroutines.runBlocking {
                val origin = com.slopus.happy.connection.AgentOrigin.parse("https://gamma.$base")
                graph.agentConnections.keepServer(
                    origin, com.slopus.happy.connection.OAuthCredential("happy-accounts", "happy", "https://gamma.$base/token", "refresh", "https://gamma.$base/"),
                    com.slopus.happy.connection.AccessToken("again", null), fallbackName = "gamma", replacing = "kept",
                    admission = ServerAccess.Waitlisted, continuing = "kept",
                )
            }
        }
        assertFalse(graph.agentConnections.accounts.value.single().sessionEnded)
        assertTrue("$screen", screen is Screen.Connecting)
        assertEquals(2, net.log.count { it == "ask gamma" })
        assertEquals(0, net.signOuts)
    }

    /** Finding 9: the old Create page's route, saved by an older build, is still a destination, and gives way to Happy Cloud's page. */
    @Test
    fun theOldCreatePageGivesWayToHappyCloudsPage() {
        app()
        act { nav.navigate(CloudCreateRoute(first = true, waitlist = true)) }
        assertEquals(listOf("HomeRoute", "CloudRoute"), stack())
        assertTrue(screen is Screen.Loading)
    }
}

/**
 * Finding 9 by restoration itself: a back stack saved by the build before
 * the model (Happy Cloud's page under its Create page) restored into this
 * build's graph, which must still know the old route, then lands on Happy
 * Cloud's page.
 */
@RunWith(AndroidJUnit4::class)
class CloudCreateRouteRestoreTest {
    @get:Rule val rule = createComposeRule()

    @Test
    fun aBackStackSavedWithTheOldCreatePageRestores() {
        val restoration = StateRestorationTester(rule)
        var old by mutableStateOf(true)
        lateinit var nav: NavHostController
        restoration.setContent {
            nav = rememberNavController()
            NavHost(nav, startDestination = HomeRoute) {
                composable<HomeRoute> { Text("home") }
                composable<CloudRoute> { Text("cloud") }
                // The older build's page, and this build's stand-in for it.
                if (old) composable<CloudCreateRoute> { Text("old create") } else cloudCreateRedirect(nav)
            }
        }
        rule.runOnIdle { nav.navigate(CloudRoute) }
        rule.runOnIdle { nav.navigate(CloudCreateRoute(first = true, waitlist = true)) }
        rule.onNodeWithText("old create").assertIsDisplayed()
        // Saved by the older build, restored by this one.
        old = false
        restoration.emulateSavedInstanceStateRestore()
        rule.waitForIdle()
        rule.onNodeWithText("cloud").assertIsDisplayed()
        val stack = nav.currentBackStack.value.mapNotNull { it.destination.route?.substringAfterLast('.')?.substringBefore('?')?.substringBefore('/') }
        assertEquals(listOf("HomeRoute", "CloudRoute"), stack)
    }

    private class BackInput : NavigationEventInput() {
        fun start() = dispatchOnBackStarted(NavigationEvent(swipeEdge = NavigationEvent.EDGE_LEFT))
        fun progress(value: Float) = dispatchOnBackProgressed(NavigationEvent(swipeEdge = NavigationEvent.EDGE_LEFT, progress = value))
        fun complete() = dispatchOnBackCompleted()
    }

    /**
     * Review round 2, finding 6: the older build's stack restored with its
     * Create page under another, in the app's own host, and a predictive
     * Back onto it. The preview composes Create while the page over it is
     * still current, and the gesture's commit keeps that composition: it
     * gives way as it resumes, on top, never left as a blank page.
     */
    @Test
    @Config(qualifiers = com.slopus.happy.ui.PHONE)
    fun theOldCreatePageUnderAnotherGivesWayWhenAPredictiveBackUncoversIt() {
        val restoration = StateRestorationTester(rule)
        var old by mutableStateOf(true)
        lateinit var nav: NavHostController
        lateinit var events: NavigationEventDispatcher
        val retention = RetainedPagesState()
        restoration.setContent {
            com.slopus.happy.ui.theme.HappyTheme(preference = com.slopus.happy.ui.theme.ThemePreference.Light) {
                nav = rememberNavController()
                events = checkNotNull(LocalNavigationEventDispatcherOwner.current).navigationEventDispatcher
                RetainedNavHost(nav, HomeRoute, rememberNavMotion(), retention = retention) {
                    page<HomeRoute> { Text("home") }
                    page<CloudRoute> { Text("cloud") }
                    page<CloudEmailRoute> { Text("email") }
                    // The older build's page, and this build's stand-in for it.
                    if (old) page<CloudCreateRoute> { Text("old create") } else cloudCreateRedirect(nav)
                }
            }
        }
        rule.runOnIdle { nav.navigate(CloudRoute) }
        rule.runOnIdle { nav.navigate(CloudCreateRoute(first = true, waitlist = true)) }
        rule.runOnIdle { nav.navigate(CloudEmailRoute) }
        rule.waitForIdle()
        rule.onNodeWithText("email").assertIsDisplayed()
        // Saved by the older build, restored by this one, Create under the email step.
        old = false
        restoration.emulateSavedInstanceStateRestore()
        rule.waitForIdle()
        fun stack() = nav.currentBackStack.value.mapNotNull { it.destination.route?.substringAfterLast('.')?.substringBefore('?')?.substringBefore('/') }
        assertEquals(listOf("HomeRoute", "CloudRoute", "CloudCreateRoute", "CloudEmailRoute"), stack())
        val input = BackInput()
        rule.runOnIdle { events.addInput(input) }
        rule.runOnIdle { input.start() }
        rule.waitForIdle()
        assertTrue("the host previews the gesture", retention.completeGesture != null)
        rule.runOnIdle { input.progress(.5f) }
        rule.waitForIdle()
        rule.runOnIdle { input.complete() }
        rule.waitForIdle()
        assertEquals(listOf("HomeRoute", "CloudRoute"), stack())
        rule.onNodeWithText("cloud").assertIsDisplayed()
    }
}
