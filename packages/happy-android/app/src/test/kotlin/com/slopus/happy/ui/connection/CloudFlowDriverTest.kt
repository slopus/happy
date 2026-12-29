package com.slopus.happy.ui.connection

import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.cloudflow.Access
import com.slopus.happy.cloudflow.Event
import com.slopus.happy.cloudflow.Form
import com.slopus.happy.cloudflow.Home
import com.slopus.happy.cloudflow.Result
import com.slopus.happy.cloudflow.Screen
import com.slopus.happy.cloudflow.form
import com.slopus.happy.connection.AccessToken
import com.slopus.happy.connection.AgentConnection
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.OAuthCredential
import com.slopus.happy.connection.OAuthGrant
import com.slopus.happy.connection.ServerAuthException
import com.slopus.happy.connection.ServerSignInState
import com.slopus.happy.connection.SignInSteps
import com.slopus.happy.ui.HomeRoute
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** A network the tests answer by hand: each call waits for [answer]. */
private class FakeNetwork : CloudFlowNetwork {
    val log = mutableListOf<String>()
    private val waiting = mutableMapOf<String, CompletableDeferred<CloudAnswer>>()
    val entry = FakeSteps()

    fun answer(what: String, result: Result<CloudServer, CloudPass, Unit>) = checkNotNull(waiting.remove(what)) { "$what was not asked" }.complete(CloudAnswer(result))

    private suspend fun call(what: String): CloudAnswer {
        log += what
        return CompletableDeferred<CloudAnswer>().also { waiting[what] = it }.await()
    }

    override suspend fun load() = call("load")
    /** The idempotency key of each create, in order. */
    val keys = mutableListOf<String>()

    override suspend fun create(name: String, form: Form, picture: (suspend () -> ByteArray?)?, key: String): CloudAnswer {
        keys += key
        return call("create $name $form")
    }
    override suspend fun createChat(key: String): CloudAnswer {
        keys += key
        return call("createChat")
    }
    override suspend fun ask(server: CloudServer) = call("ask ${server.name}")
    override suspend fun keep(server: CloudServer, pass: CloudPass) = call("keep ${server.name}")
    override fun enter(server: CloudServer, pass: CloudPass): SignInSteps = entry.also { log += "enter ${server.name}" }
    override fun open(server: CloudServer) = true.also { log += "open ${server.name}" }
    override fun signOut() {
        log += "signOut"
    }
}

private class FakeSteps : SignInSteps {
    override val state = MutableStateFlow<ServerSignInState>(ServerSignInState.Finishing("https://acme.example"))
    override fun choosePhoto(jpeg: ByteArray) = Unit
    override fun submitName(name: String) {
        state.value = ServerSignInState.NeedsName("https://acme.example", saving = true)
    }
    override fun close() = Unit
    fun done() {
        state.value = ServerSignInState.Done(AgentConnection("connection", "Acme", addedAt = 1, server = "https://acme.example"))
    }
}

/** [CloudFlowDriver] on the connect flow's core paths, with a network answered by hand. */
@OptIn(ExperimentalCoroutinesApi::class)
class CloudFlowDriverTest {
    private val acme = CloudServer(id = "s1", name = "acme", url = "https://acme.example")
    private val pass = CloudPass(OAuthGrant(AccessToken("token", null), null), OAuthCredential("happy", "client"))
    private val net = FakeNetwork()

    private fun home(vararg servers: CloudServer, waitlist: Boolean = false) = Home(waitlist, servers.toList(), Unit)

    private fun TestScope.listed(home: Home<CloudServer, Unit>) = CloudFlowDriver(net, scope = backgroundScope).apply {
        send(Event.Opened(true))
        net.answer("load", Result.Home(home))
    }

    private val CloudFlowDriver.screen get() = flow.value.screen

    @Test
    fun aNewPersonGetsTheNameFormTheListSays() = runTest(UnconfinedTestDispatcher()) {
        assertEquals(Form.Reserve, listed(home(waitlist = true)).screen.form)
        assertEquals(Form.Create, listed(home(waitlist = false)).screen.form)
    }

    /** Each create the person asks for, the name form's or the chat's, gets a fresh idempotency key. */
    @Test
    fun eachCreateGetsItsOwnIdempotencyKey() = runTest(UnconfinedTestDispatcher()) {
        val driver = CloudFlowDriver(net, scope = backgroundScope).apply { send(Event.Opened(true)) }
        net.answer("load", Result.Home(Home(false, emptyList(), Unit, chat = true)))
        net.answer("createChat", Result.Rejected(com.slopus.happy.cloudflow.Problem.Refused))
        driver.send(Event.Submitted(NewServer("acme")))
        net.answer("create acme Create", Result.Rejected(com.slopus.happy.cloudflow.Problem.Taken))
        driver.send(Event.Submitted(NewServer("acme")))
        assertEquals(listOf("load", "createChat", "create acme Create", "create acme Create"), net.log)
        assertEquals(3, net.keys.size)
        assertEquals(3, net.keys.toSet().size)
        net.keys.forEach { assertEquals(36, it.length) }
    }

    @Test
    fun plusOpensTheSameForm() = runTest(UnconfinedTestDispatcher()) {
        val driver = listed(home(acme, waitlist = true))
        driver.send(Event.CreateTapped)
        assertEquals(Form.Reserve, driver.screen.form)
    }

    @Test
    fun aServerCreatedIsConnectedEnteredAndOpened() = runTest(UnconfinedTestDispatcher()) {
        val driver = listed(home())
        driver.send(Event.Submitted(NewServer("acme")))
        net.answer("create acme Create", Result.Created(acme))
        net.answer("ask acme", Result.Admitted(Access.Active, pass))
        net.entry.done()
        assertEquals(listOf("load", "create acme Create", "ask acme", "enter acme", "open acme"), net.log)
        assertEquals(Screen.Entered(acme), driver.screen)
    }

    /**
     * Create's form is what the page shows from the name sent until the
     * server opens, spinning, never a Connecting page; refused, the form
     * again; a server made but not reached is Connecting's Try again, and
     * stays so through the retry (iOS's 0e742d98e).
     */
    @Test
    fun createsFormSpinsUntilTheServerOpensAndAConnectThatFailedStaysOnConnecting() = runTest(UnconfinedTestDispatcher()) {
        val driver = listed(home())
        var held = false
        fun shows() = createFormShows(driver.screen, held).also { held = it }
        assertTrue("the form", shows())
        driver.send(Event.Submitted(NewServer("taken")))
        assertTrue("sent", shows())
        net.answer("create taken Create", Result.Rejected(com.slopus.happy.cloudflow.Problem.Taken))
        assertTrue("refused: the form again", driver.screen is Screen.Naming && shows())
        driver.send(Event.Submitted(NewServer("acme")))
        net.answer("create acme Create", Result.Created(acme))
        assertTrue("made, being asked", driver.screen is Screen.Connecting && shows())
        net.answer("ask acme", Result.Failed)
        assertTrue("not reached", driver.screen is Screen.Failed && !shows())
        driver.send(Event.Retry)
        assertTrue("asked again on Connecting", driver.screen is Screen.Connecting && !shows())
    }

    @Test
    fun createsFormSpinsThroughTheSignIn() = runTest(UnconfinedTestDispatcher()) {
        val driver = listed(home())
        var held = false
        fun shows() = createFormShows(driver.screen, held).also { held = it }
        shows()
        driver.send(Event.Submitted(NewServer("acme")))
        shows()
        net.answer("create acme Create", Result.Created(acme))
        shows()
        net.answer("ask acme", Result.Admitted(Access.Active, pass))
        assertTrue("signing in", driver.screen is Screen.Entering && shows())
        // A server's own row never spins on a form.
        val listedDriver = listed(home(acme))
        listedDriver.send(Event.ServerTapped(acme))
        assertTrue(listedDriver.screen is Screen.Connecting && !createFormShows(listedDriver.screen, held = false))
    }

    @Test
    fun waitlistedIsShownOnlyOnceSavedAndOpensWhenLetIn() = runTest(UnconfinedTestDispatcher()) {
        val driver = listed(home(acme))
        driver.send(Event.ServerTapped(acme))
        net.answer("ask acme", Result.Admitted(Access.Waitlisted, pass))
        assertTrue(driver.screen is Screen.Keeping)
        net.answer("keep acme", Result.Ready)
        assertTrue(driver.screen is Screen.Reserved)
        // Asked again while it shows: let in, it opens by itself.
        driver.send(Event.Tick)
        net.answer("ask acme", Result.Admitted(Access.Active, pass))
        net.entry.done()
        assertEquals(Screen.Entered(acme), driver.screen)
    }

    @Test
    fun aServerTappedIsEntered() = runTest(UnconfinedTestDispatcher()) {
        val driver = listed(home(acme))
        driver.send(Event.ServerTapped(acme))
        net.answer("ask acme", Result.Admitted(Access.Active, pass))
        assertEquals("enter acme", net.log.last())
        assertTrue(driver.screen is Screen.Entering)
    }

    @Test
    fun aLateAnswerForAPageLeftDoesNothing() = runTest(UnconfinedTestDispatcher()) {
        val driver = listed(home(acme))
        driver.send(Event.ServerTapped(acme))
        driver.send(Event.Back)
        net.answer("ask acme", Result.Admitted(Access.Active, pass))
        assertTrue(net.log.none { it.startsWith("enter") })
        assertTrue(driver.screen is Screen.List)
    }

    @Test
    fun aCallUnansweredInTimeFailsAndRetryAsksAgain() = runTest(UnconfinedTestDispatcher()) {
        val driver = CloudFlowDriver(net, limit = 1_000, scope = backgroundScope).apply { send(Event.Opened(true)) }
        net.answer("load", Result.Home(home(acme)))
        driver.send(Event.ServerTapped(acme))
        advanceTimeBy(1_001)
        assertTrue(driver.screen is Screen.Failed)
        assertEquals(ServerAuthException.Reason.TimedOut, driver.note.value?.reason)
        driver.send(Event.Retry)
        assertEquals(listOf("load", "ask acme", "ask acme"), net.log)
    }

    /**
     * The only server's chat completed, then nothing answers: each wait ends by itself on Connecting's Try again, whose
     * Back is Your servers, never the sign-in.
     */
    @Test
    fun aCompletedChatWhoseServerNeverAnswersFailsAndBackKeepsTheSignIn() = runTest(UnconfinedTestDispatcher()) {
        val chat = acme.copy(name = "tmp-1")
        val driver = CloudFlowDriver(net, limit = 1_000, scope = backgroundScope).apply { send(Event.Opened(true)) }
        net.answer("load", Result.Home(Home(false, listOf(chat), Unit, chat = true, chats = listOf(chat))))
        assertTrue(driver.screen is Screen.Chatting)
        driver.send(Event.ChatCompleted(acme))
        advanceTimeBy(1_001)
        assertTrue("never asked", driver.screen is Screen.Failed)
        driver.send(Event.Retry)
        net.answer("ask acme", Result.Admitted(Access.Active, pass))
        assertTrue(driver.screen is Screen.Entering)
        advanceTimeBy(1_001)
        assertTrue("never signed in", driver.screen is Screen.Failed)
        driver.send(Event.Back)
        assertTrue(driver.screen is Screen.List)
        assertTrue("signOut" !in net.log)
    }

    /** Leaving the only server's chat without a sign-out: closed, and opened again it is that chat. */
    @Test
    fun aChatLeftWithoutSigningOutOpensAgain() = runTest(UnconfinedTestDispatcher()) {
        val only = Home(false, listOf(acme), Unit, chat = true, chats = listOf(acme))
        val driver = listed(only)
        driver.send(Event.Dismissed)
        assertEquals(Screen.Closed, driver.screen)
        assertEquals(listOf("load"), net.log)
        driver.send(Event.Opened(true))
        net.answer("load", Result.Home(only))
        assertEquals(Screen.Chatting(only, acme), driver.screen)
    }

    @Test
    fun aNewMembersProfileIsNotTimed() = runTest(UnconfinedTestDispatcher()) {
        val driver = CloudFlowDriver(net, limit = 1_000, scope = backgroundScope).apply { send(Event.Opened(true)) }
        net.answer("load", Result.Home(home(acme)))
        driver.send(Event.ServerTapped(acme))
        net.answer("ask acme", Result.Admitted(Access.Active, pass))
        net.entry.state.value = ServerSignInState.NeedsName("https://acme.example")
        advanceTimeBy(5_000)
        assertTrue(driver.screen is Screen.Entering)
        driver.entry.value?.submitName("Ada")
        net.entry.done()
        assertEquals(Screen.Entered(acme), driver.screen)
    }

    @Test
    fun theListIsReadAgainOnReturn() = runTest(UnconfinedTestDispatcher()) {
        val driver = listed(home(acme))
        // What the page sends each time it is on top again.
        driver.send(Event.Tick)
        net.answer("load", Result.Home(home(acme, acme.copy(id = "s2", name = "beta"))))
        assertEquals(2, (driver.screen as Screen.List).home.servers.size)
    }
}

/** A back stack an earlier build saved with its name form page restores onto Happy Cloud's page. */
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
                if (old) composable<CloudCreateRoute> { Text("old create") } else retired<CloudCreateRoute>(nav)
            }
        }
        rule.runOnIdle { nav.navigate(CloudRoute) }
        rule.runOnIdle { nav.navigate(CloudCreateRoute(first = true, waitlist = true)) }
        old = false
        restoration.emulateSavedInstanceStateRestore()
        rule.waitForIdle()
        rule.onNodeWithText("cloud").assertIsDisplayed()
        assertEquals(listOf("HomeRoute", "CloudRoute"), nav.currentBackStack.value.mapNotNull { it.destination.route?.substringAfterLast('.')?.substringBefore('?')?.substringBefore('/') })
    }
}
