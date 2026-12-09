package com.slopus.happy.ui.connection

import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.cloudflow.Access
import com.slopus.happy.cloudflow.Event
import com.slopus.happy.cloudflow.Result
import com.slopus.happy.cloudflow.Screen
import com.slopus.happy.connection.ServerSignInState
import com.slopus.happy.ui.HomeRoute
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The activity made anew under a live flow (a rotation, a theme or locale
 * change): the driver is the activity's ViewModel and outlives it, and the
 * new activity's navigator takes the flow up where its pages are on the
 * restored back stack, never `dismissed` (the review's third finding).
 * After the process ended, the flow is gone with it (the account's
 * session was in memory only): its restored pages go, and Happy Cloud
 * starts at its welcome.
 */
@RunWith(AndroidJUnit4::class)
class CloudFlowRecreationTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val acme = CloudFlowFixtures.acme
    private val net = FakeCloudNetwork()
    private val signIn = MutableStateFlow<Long?>(1)
    private var session = true
    private lateinit var nav: NavHostController
    private lateinit var driver: CloudFlowDriver
    private var setDraft: (String) -> Unit = {}

    private val screen get() = driver.flow.value.screen

    /** The app's root as HappyApp lays it out: the navigator made beside the NavHost, before it; pages that do what the app's do. */
    private fun ComponentActivity.show() = setContent {
        nav = rememberNavController()
        // The activity's own: kept across its recreation, as the app's `viewModel<CloudFlowDriver>`.
        val flowDriver = viewModel { CloudFlowDriver(net) }
        driver = flowDriver
        val flow = rememberCloudFlow(flowDriver, nav, signIn) { session }
        NavHost(nav, startDestination = HomeRoute) {
            composable<HomeRoute> { Text("home") }
            composable<CloudRoute> { entry ->
                LifecycleResumeEffect(entry.id) {
                    flow.navigator.shown(entry)
                    flowDriver.send(Event.Tick)
                    onPauseOrDispose {}
                }
                Text("cloud")
            }
            composable<CloudServerRoute> { entry ->
                LifecycleResumeEffect(entry.id) {
                    flow.navigator.shownServer(entry)
                    onPauseOrDispose {}
                }
                // What the person typed on the page (the name form's text, the profile's name): saved with the page.
                var draft by rememberSaveable { mutableStateOf("") }
                setDraft = { draft = it }
                Text("server:$draft")
            }
            composable<CloudInviteRoute> { Text("invite") }
        }
    }

    private fun start() {
        rule.activityRule.scenario.onActivity { it.show() }
        rule.waitForIdle()
    }

    private fun recreate() {
        rule.activityRule.scenario.recreate()
        rule.activityRule.scenario.onActivity { it.show() }
        rule.waitForIdle()
    }

    private fun act(block: () -> Unit) {
        rule.runOnIdle(block)
        rule.waitForIdle()
    }

    private fun stack() = nav.currentBackStack.value.mapNotNull { it.destination.route?.substringAfterLast('.')?.substringBefore('?')?.substringBefore('/') }

    /** A new member asked for their profile on the server's page, a name half typed. */
    private fun onTheProfile(): FakeEntry {
        start()
        act { nav.navigate(CloudRoute) { launchSingleTop = true } }
        act { net.answer("load", Result.Home(CloudFlowFixtures.home(acme))) }
        act { driver.tap("s1") }
        act { net.answer("ask acme", Result.Admitted(Access.Active, CloudFlowFixtures.pass())) }
        val entry = net.entries.single()
        act { entry.state.value = ServerSignInState.NeedsName("https://acme.example") }
        assertEquals(listOf("HomeRoute", "CloudRoute", "CloudServerRoute"), stack())
        act { setDraft("Alex") }
        rule.onNodeWithText("server:Alex").assertIsDisplayed()
        return entry
    }

    @Test
    fun aRecreatedActivityTakesUpTheFlowWhereItsPagesAre() {
        val entry = onTheProfile()
        val before = driver
        val flow = driver.flow.value
        recreate()
        // The same driver, its flow and its sign-in going on: nothing dismissed, cancelled or popped.
        assertSame(before, driver)
        assertEquals(flow, driver.flow.value)
        assertFalse(entry.closed)
        assertSame(entry, driver.entry.value)
        assertEquals(listOf("HomeRoute", "CloudRoute", "CloudServerRoute"), stack())
        rule.onNodeWithText("server:Alex").assertIsDisplayed()
        // And the flow still drives the pages: the profile saved, the server opens.
        act { entry.done() }
        assertEquals(Screen.Entered(acme), screen)
        assertEquals(listOf(acme), net.opened)
    }

    @Test
    fun aRecreatedActivityKeepsTheNameFormAndItsWaitlistWait() {
        start()
        act { nav.navigate(CloudRoute) { launchSingleTop = true } }
        act { net.answer("load", Result.Home(CloudFlowFixtures.home(waitlist = true))) }
        act { setDraft("acme") }
        act { driver.submit("acme") }
        act { net.answer("create acme reserve", Result.Created(acme)) }
        val asking = driver.flow.value
        assertTrue(asking.screen is Screen.Connecting)
        recreate()
        assertEquals(asking, driver.flow.value)
        rule.onNodeWithText("server:acme").assertIsDisplayed()
        // The ask under way is still the one waited for: its answer lands.
        act { net.answer("ask acme", Result.Admitted(Access.Waitlisted, CloudFlowFixtures.pass())) }
        assertTrue(screen is Screen.Reserved)
        assertEquals(listOf("HomeRoute", "CloudRoute", "CloudServerRoute"), stack())
    }

    @Test
    fun aRecreatedActivityUnderAnInviteStillHoldsWhatTheNetworkSays() {
        start()
        act { nav.navigate(CloudRoute) { launchSingleTop = true } }
        act { nav.navigate(CloudInviteRoute) }
        recreate()
        act { net.answer("load", Result.Home(CloudFlowFixtures.home())) }
        // Covered still: the empty list waits, and the invite stays on top.
        assertTrue(screen is Screen.Loading)
        assertEquals(listOf("HomeRoute", "CloudRoute", "CloudInviteRoute"), stack())
        act { nav.popBackStack() }
        assertTrue(screen is Screen.Naming)
        assertEquals(listOf("HomeRoute", "CloudRoute", "CloudServerRoute"), stack())
    }

    /**
     * The process ended: the driver, the flow and the account's session
     * (memory only) with it, and the back stack restored. The server's page
     * has no flow to draw and goes; Happy Cloud begins again at its welcome.
     */
    @Test
    fun afterTheProcessEndedNoPageIsLeftWithADeadFlow() {
        val entry = onTheProfile()
        val before = driver
        // What the process took with it: the ViewModels, and the session.
        rule.activityRule.scenario.onActivity { it.viewModelStore.clear() }
        session = false
        signIn.value = null
        assertTrue(entry.closed)
        recreate()
        assertNotSame(before, driver)
        assertEquals(listOf("HomeRoute", "CloudRoute"), stack())
        assertEquals(Screen.SignedOut, screen)
        rule.onNodeWithText("cloud").assertIsDisplayed()
        assertTrue(net.opened.isEmpty())
    }
}
