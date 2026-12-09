package com.slopus.happy.ui.connection

import androidx.compose.material3.Text
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.cloudflow.Access
import com.slopus.happy.cloudflow.Event
import com.slopus.happy.cloudflow.Result
import com.slopus.happy.cloudflow.Screen
import com.slopus.happy.connection.CloudMe
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.ServerSignInState
import com.slopus.happy.ui.HomeRoute
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The back stack follows Happy Cloud's connect flow, and nothing else
 * moves its pages ([CloudFlowNavigator]): the flow comes on screen with
 * its first page, the page under its screen is put there as the screen
 * changes, and pages taken off by anything else are the flow dismissed.
 * The real driver and navigator, a network answered by hand, and pages
 * that do what the app's do as they come on top.
 *
 * It stands where the routing helpers' test stood (an account with no
 * server, a session over while creating): those helpers are gone, and the
 * same journeys are the flow's now.
 */
@RunWith(AndroidJUnit4::class)
class CloudFlowNavigationTest {
    @get:Rule
    val rule = createComposeRule()

    private val acme = CloudFlowFixtures.acme
    private val beta = CloudFlowFixtures.beta
    private val kept = CloudServer(id = "", name = "acme", url = "https://acme.example")
    private val net = FakeCloudNetwork()
    private val driver = CloudFlowDriver(net)

    /** The account's sign-in, by its number, and whether it holds a live session. */
    private val signIn = MutableStateFlow<Long?>(null)
    private var session = false

    private lateinit var nav: NavHostController
    private lateinit var host: CloudFlowHost
    private val screen get() = driver.flow.value.screen

    @After
    fun over() = driver.onCleared()

    /** Where Happy Cloud was opened from (Home), and the app's pages that matter here, each telling the navigator it is on top as the app's do. */
    private fun app() {
        rule.setContent {
            nav = rememberNavController()
            val flow = rememberCloudFlow(driver, nav, signIn) { session }
            host = flow
            NavHost(nav, startDestination = HomeRoute) {
                composable<HomeRoute> { Text("home") }
                composable<CloudRoute> { entry ->
                    LifecycleResumeEffect(entry.id) {
                        flow.navigator.shown(entry)
                        driver.send(Event.Tick)
                        onPauseOrDispose {}
                    }
                    Text("cloud")
                }
                composable<CloudServerRoute> { entry ->
                    LifecycleResumeEffect(entry.id) {
                        flow.navigator.shownServer(entry)
                        onPauseOrDispose {}
                    }
                    Text("server")
                }
                composable<CloudWaitlistRoute> { entry ->
                    LifecycleResumeEffect(entry.id) {
                        flow.navigator.shownKept(entry, kept)
                        onPauseOrDispose {}
                    }
                    Text("kept")
                }
                composable<CloudInviteRoute> { Text("invite") }
                composable<CloudEmailRoute> { Text("email") }
            }
        }
        rule.waitForIdle()
    }

    private fun stack() = nav.currentBackStack.value.mapNotNull { it.destination.route?.substringAfterLast('.')?.substringBefore('?')?.substringBefore('/') }

    private fun act(block: () -> Unit) {
        rule.runOnIdle(block)
        rule.waitForIdle()
    }

    /** Happy Cloud opened as the app opens it: its page, and nothing more. */
    private fun openCloud(signedIn: Boolean = true) {
        session = signedIn
        if (signedIn) signIn.value = 1
        app()
        act { nav.navigate(CloudRoute) { launchSingleTop = true } }
    }

    private fun listed(vararg servers: CloudServer, waitlist: Boolean = false) {
        openCloud()
        act { net.answer("load", Result.Home(CloudFlowFixtures.home(*servers, waitlist = waitlist))) }
    }

    @Test
    fun happyCloudComesOnScreenWithItsPageAndTheListIsRead() {
        openCloud()
        assertEquals(listOf("HomeRoute", "CloudRoute"), stack())
        assertEquals(Screen.Loading(0), screen)
        assertEquals(listOf("load"), net.log)
    }

    @Test
    fun signedOutItIsTheWelcomeAndTheSignInLandingReadsTheList() {
        openCloud(signedIn = false)
        assertEquals(Screen.SignedOut, screen)
        assertTrue(net.log.isEmpty())
        session = true
        act { signIn.value = 1 }
        assertEquals(Screen.Loading(0), screen)
        assertEquals(listOf("HomeRoute", "CloudRoute"), stack())
        // The welcome's back, had it been pressed instead, leaves Happy Cloud.
        act { net.answer("load", Result.Expired) }
        assertEquals(Screen.SignedOut, screen)
        act { host.navigator.back() }
        assertEquals(listOf("HomeRoute"), stack())
        assertEquals(Screen.Closed, screen)
    }

    /** An account with no server (Steve): never an empty list, the name form over its page; back is the welcome, signed out, then out. */
    @Test
    fun noServerIsTheNameFormAndBackFromItIsTheWelcomeThenOut() {
        listed()
        assertTrue(screen is Screen.Naming)
        assertEquals(listOf("HomeRoute", "CloudRoute", "CloudServerRoute"), stack())
        act { host.navigator.back() }
        assertEquals(Screen.SignedOut, screen)
        assertEquals(1, net.signOuts)
        assertEquals(listOf("HomeRoute", "CloudRoute"), stack())
        act { host.navigator.back() }
        assertEquals(listOf("HomeRoute"), stack())
    }

    @Test
    fun thePlusPressedTwiceIsOneFormAndBackIsTheList() {
        listed(beta)
        assertEquals(listOf("HomeRoute", "CloudRoute"), stack())
        act {
            driver.send(Event.CreateTapped)
            driver.send(Event.CreateTapped)
        }
        act { driver.send(Event.CreateTapped) }
        assertEquals(listOf("HomeRoute", "CloudRoute", "CloudServerRoute"), stack())
        act { host.navigator.back() }
        assertTrue(screen is Screen.List)
        assertEquals(listOf("HomeRoute", "CloudRoute"), stack())
        assertEquals(0, net.signOuts)
    }

    @Test
    fun aNameSentConnectsAndJoinsItsWaitlistOnTheFormsOwnPage() {
        listed(waitlist = true)
        val page = nav.currentBackStackEntry?.id
        act { driver.submit("acme") }
        act { net.answer("create acme reserve", Result.Created(acme)) }
        assertTrue(screen is Screen.Connecting)
        act { net.answer("ask acme", Result.Admitted(Access.Waitlisted, CloudFlowFixtures.pass())) }
        assertTrue(screen is Screen.Reserved)
        // One page from the form to the server joined: nothing slid in between.
        assertEquals(page, nav.currentBackStackEntry?.id)
        assertEquals(listOf("HomeRoute", "CloudRoute", "CloudServerRoute"), stack())
        // Back from the first server reserved is Your servers, which lists it.
        act { host.navigator.back() }
        assertEquals(listOf("HomeRoute", "CloudRoute"), stack())
        assertTrue(screen is Screen.List)
        assertEquals(0, net.signOuts)
    }

    @Test
    fun aServerOpensFromItsRowAndHasAPageOnlyOnceThereIsSomethingOfItsOwnToShow() {
        listed(acme, beta)
        act { driver.tap("s1") }
        assertTrue(screen is Screen.Connecting)
        // Its row spins: the list's page stays.
        assertEquals(listOf("HomeRoute", "CloudRoute"), stack())
        act { net.answer("ask acme", Result.Admitted(Access.Active, CloudFlowFixtures.pass())) }
        assertTrue(screen is Screen.Entering)
        assertEquals(listOf("HomeRoute", "CloudRoute"), stack())
        // A new member is asked for their profile: that is a page.
        act { net.entries.single().state.value = ServerSignInState.NeedsName("https://acme.example") }
        assertEquals(listOf("HomeRoute", "CloudRoute", "CloudServerRoute"), stack())
        // In: the server opens in place of what was open, and the app's whole stack goes with that, not page by page.
        act { net.entries.single().done() }
        assertEquals(Screen.Entered(acme), screen)
        assertEquals(listOf(acme), net.opened)
        assertEquals(listOf("HomeRoute", "CloudRoute", "CloudServerRoute"), stack())
        // Should it not have (an account that couldn't be opened), back still leaves.
        act { host.navigator.back() }
        assertEquals(listOf("HomeRoute"), stack())
    }

    @Test
    fun aServerThatWasOpenAlreadyGoesToItsHome() {
        net.switches = false
        listed(acme)
        act { driver.tap("s1") }
        act { net.answer("ask acme", Result.Admitted(Access.Active, CloudFlowFixtures.pass())) }
        act { net.entries.single().done() }
        assertEquals(listOf("HomeRoute"), stack())
    }

    @Test
    fun aFailureAWaitlistAndABanAreTheServersOwnPageAndBackIsTheList() {
        listed(acme, beta)
        act { driver.tap("s1") }
        act { net.answer("ask acme", Result.Failed) }
        assertTrue(screen is Screen.Failed)
        assertEquals(listOf("HomeRoute", "CloudRoute", "CloudServerRoute"), stack())
        // Tried again where it is.
        act { driver.send(Event.Retry) }
        assertTrue(screen is Screen.Connecting)
        assertEquals(listOf("HomeRoute", "CloudRoute", "CloudServerRoute"), stack())
        act { net.answer("ask acme", Result.Admitted(Access.Waitlisted, CloudFlowFixtures.pass())) }
        assertTrue(screen is Screen.Reserved)
        assertEquals(listOf("HomeRoute", "CloudRoute", "CloudServerRoute"), stack())
        act { host.navigator.back() }
        assertEquals(listOf("HomeRoute", "CloudRoute"), stack())
        act { net.answer("load", Result.Home(CloudFlowFixtures.home(acme, beta))) }
        act { driver.tap("s2") }
        act { net.answer("ask beta", Result.Admitted(Access.Banned, CloudFlowFixtures.pass())) }
        assertTrue(screen is Screen.Banned)
        assertEquals(listOf("HomeRoute", "CloudRoute", "CloudServerRoute"), stack())
        act { host.navigator.back() }
        assertEquals(listOf("HomeRoute", "CloudRoute"), stack())
        assertEquals(0, net.signOuts)
    }

    /** The session over while creating: Happy Cloud's welcome, the form gone. */
    @Test
    fun aSessionOverOnAServersPageIsTheWelcome() {
        listed()
        act { driver.submit("acme") }
        act { net.answer("create acme create", Result.Expired) }
        assertEquals(Screen.SignedOut, screen)
        assertEquals(listOf("HomeRoute", "CloudRoute"), stack())
        // And found by the form's own check instead: the same.
        session = true
        act { signIn.value = 2 }
        act { net.answer("load", Result.Home(CloudFlowFixtures.home())) }
        assertEquals(listOf("HomeRoute", "CloudRoute", "CloudServerRoute"), stack())
        session = false
        act { host.navigator.sessionEnded() }
        assertEquals(Screen.SignedOut, screen)
        assertEquals(listOf("HomeRoute", "CloudRoute"), stack())
    }

    @Test
    fun aKeptServersPageIsTheFlowAsThatServerAndItsBackClosesIt() {
        app()
        act { nav.navigate(CloudWaitlistRoute("connection", closes = true)) }
        assertEquals(Screen.Reserved<CloudServer, CloudMe?>(null, kept, 0), screen)
        assertEquals(listOf("ask acme"), net.log)
        assertEquals(listOf("HomeRoute", "CloudWaitlistRoute"), stack())
        act { net.answer("ask acme", Result.Admitted(Access.Waitlisted, CloudFlowFixtures.pass(kept = "connection"))) }
        assertEquals(listOf("HomeRoute", "CloudWaitlistRoute"), stack())
        act { host.navigator.back() }
        assertEquals(listOf("HomeRoute"), stack())
        assertEquals(Screen.Closed, screen)
        assertTrue(net.kept.isEmpty())
    }

    @Test
    fun aKeptServerLetInSignsInOnItsPageAndOpens() {
        net.switches = false
        app()
        act { nav.navigate(CloudWaitlistRoute("connection", closes = true)) }
        act { net.answer("ask acme", Result.Admitted(Access.Active, CloudFlowFixtures.pass(kept = "connection"))) }
        assertEquals(Screen.Entering<CloudServer, CloudMe?>(null, kept, 1), screen)
        assertEquals(listOf("HomeRoute", "CloudWaitlistRoute"), stack())
        act { net.entries.single().done() }
        assertEquals(listOf(kept), net.opened)
        assertEquals(listOf("HomeRoute"), stack())
    }

    /** Signed in over an invite link: back to its Join screen, which accepts it; the welcome leaves with its flow, and no list is read. */
    @Test
    fun aSignInBegunForAnInviteGoesBackToItsScreenAndTheFlowIsDismissed() {
        app()
        act { nav.navigate(CloudInviteRoute) }
        act { nav.navigate(CloudRoute) { launchSingleTop = true } }
        assertEquals(Screen.SignedOut, screen)
        assertEquals(listOf("HomeRoute", "CloudInviteRoute", "CloudRoute"), stack())
        session = true
        act { signIn.value = 1 }
        assertEquals(listOf("HomeRoute", "CloudInviteRoute"), stack())
        assertEquals(Screen.Closed, screen)
        assertTrue(net.log.isEmpty())
    }

    @Test
    fun pagesTakenOffByAnythingElseAreTheFlowDismissedAndItsLateAnswersNothing() {
        listed(acme)
        act { driver.tap("s1") }
        act { nav.popBackStack<HomeRoute>(inclusive = false) }
        assertEquals(Screen.Closed, screen)
        act { net.answer("ask acme", Result.Admitted(Access.Active, CloudFlowFixtures.pass())) }
        assertTrue(net.entered.isEmpty() && net.opened.isEmpty())
        assertEquals(listOf("HomeRoute"), stack())
        // Opened again, it is new.
        act { nav.navigate(CloudRoute) { launchSingleTop = true } }
        assertTrue(screen is Screen.Loading)
        assertEquals(listOf("HomeRoute", "CloudRoute"), stack())
    }

    @Test
    fun theServersPageTakenOffAloneIsTheFlowDismissedAndTheListReadAnew() {
        listed()
        assertEquals(listOf("HomeRoute", "CloudRoute", "CloudServerRoute"), stack())
        act { nav.popBackStack() }
        // The list's page is on top with no flow: it comes on screen again there.
        assertEquals(listOf("HomeRoute", "CloudRoute"), stack())
        assertTrue(screen is Screen.Loading)
        assertEquals(listOf("load", "load"), net.log)
    }

    /** `happy://cloud/servers`: always a page of its own, new, so the list is read now. */
    @Test
    fun happyCloudOpenedAgainOverItselfStartsOver() {
        listed(beta)
        act { driver.send(Event.CreateTapped) }
        act { nav.navigate(CloudRoute) { popUpTo<CloudRoute> { inclusive = true } } }
        assertEquals(listOf("HomeRoute", "CloudRoute"), stack())
        assertTrue(screen is Screen.Loading)
        assertEquals(listOf("load", "load"), net.log)
    }

    @Test
    fun aPageOpenedOverTheFlowsIsLeftAloneWhileTheListIsReadAgain() {
        listed(beta)
        act { nav.navigate(CloudEmailRoute) }
        act { driver.send(Event.Tick) }
        act { net.answer("load", Result.Home(CloudFlowFixtures.home(acme, beta))) }
        assertEquals(listOf("HomeRoute", "CloudRoute", "CloudEmailRoute"), stack())
        // Back on top, the list is read again (an invite accepted meanwhile may have added a server).
        act { nav.popBackStack() }
        assertEquals(Screen.List(CloudFlowFixtures.home(acme, beta), 2), screen)
        assertFalse(net.waiting().isEmpty())
    }
}
