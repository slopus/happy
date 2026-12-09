package com.slopus.happy.ui.connection

import com.slopus.happy.cloudflow.Access
import com.slopus.happy.cloudflow.Event
import com.slopus.happy.cloudflow.Form
import com.slopus.happy.cloudflow.Home
import com.slopus.happy.cloudflow.Problem
import com.slopus.happy.cloudflow.Result
import com.slopus.happy.cloudflow.Screen
import com.slopus.happy.cloudflow.form
import com.slopus.happy.connection.AccessToken
import com.slopus.happy.connection.AgentConnection
import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.CloudMe
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.OAuthCredential
import com.slopus.happy.connection.OAuthGrant
import com.slopus.happy.connection.ServerAuthException
import com.slopus.happy.connection.ServerSignInState
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A network the tests answer by hand, in any order and as late as they
 * like: every call is kept ([calls]) and waits for its answer.
 */
internal class FakeCloudNetwork : CloudFlowNetwork {
    class Call(val what: String) {
        val answer = CompletableDeferred<CloudAnswer>()
        var cancelled = false
    }

    /** Everything asked of the network, in order, as words. */
    val log = mutableListOf<String>()
    val calls = mutableListOf<Call>()
    val entries = mutableListOf<FakeEntry>()
    val kept = mutableListOf<Pair<CloudServer, CloudPass>>()
    val entered = mutableListOf<Pair<CloudServer, CloudPass>>()
    val opened = mutableListOf<CloudServer>()
    var signOuts = 0

    /** What [open] says: false when the server is the one open already. */
    var switches = true

    private suspend fun ask(what: String): CloudAnswer {
        log += what
        val call = Call(what).also { calls += it }
        try {
            return call.answer.await()
        } catch (e: kotlinx.coroutines.CancellationException) {
            call.cancelled = true
            throw e
        }
    }

    override suspend fun load() = ask("load")

    override suspend fun create(name: String, form: Form, picture: (suspend () -> ByteArray?)?) = ask("create $name ${form.name.lowercase()}")

    override suspend fun ask(server: CloudServer) = ask("ask ${server.name}")

    override fun enter(server: CloudServer, pass: CloudPass): CloudEntry {
        log += "enter ${server.name}"
        entered += server to pass
        return FakeEntry().also { entries += it }
    }

    override fun keep(server: CloudServer, pass: CloudPass) {
        log += "keep ${server.name}"
        kept += server to pass
    }

    override fun open(server: CloudServer): Boolean {
        log += "open ${server.name}"
        opened += server
        return switches
    }

    override fun signOut() {
        log += "signOut"
        signOuts++
    }

    /** The oldest call of [what] nobody answered yet. */
    fun pending(what: String): Call = calls.first { it.what == what && !it.answer.isCompleted && !it.cancelled }

    fun answer(what: String, result: CloudResult, reason: ServerAuthException.Reason? = null, cloud: CloudException.Reason? = null, sentence: String? = null) {
        pending(what).answer.complete(CloudAnswer(result, reason, cloud, sentence))
    }

    fun waiting(): List<String> = calls.filter { !it.answer.isCompleted && !it.cancelled }.map { it.what }
}

internal class FakeEntry : CloudEntry {
    override val state = MutableStateFlow<ServerSignInState>(ServerSignInState.Finishing("https://acme.example"))
    var closed = false
    val names = mutableListOf<String>()

    override fun choosePhoto(jpeg: ByteArray) = Unit

    override fun submitName(name: String) {
        names += name
    }

    override fun close() {
        closed = true
    }

    fun done() {
        state.value = ServerSignInState.Done(AgentConnection("connection", "Acme", addedAt = 1, server = "https://acme.example"))
    }
}

internal object CloudFlowFixtures {
    val acme = CloudServer(id = "s1", name = "acme", url = "https://acme.example", role = "owner")
    val beta = CloudServer(id = "s2", name = "beta", url = "https://beta.example", role = "member")
    val alex = CloudMe("u1", "Alex", "alex@example.com")
    val blake = CloudMe("u2", "Blake", "blake@example.com")

    fun home(vararg servers: CloudServer, waitlist: Boolean = false, account: CloudMe? = alex): CloudHome = Home(waitlist, servers.toList(), account)

    fun pass(token: String = "token", kept: String? = null) = CloudPass(OAuthGrant(AccessToken(token, null), null), OAuthCredential("happy", "client"), kept)
}

/**
 * [CloudFlowDriver] against a network answered by hand: the ways the flow
 * went wrong before it had a model, each one played through the driver
 * with its real effects, and what the model asks of the code around it
 * (`packages/happy-cloud-flow/README.md`): every effect with a ticket
 * answered once and in time, nothing saved or opened but by `keep` and
 * `open`, the pass of the answer that let the account in the one they are
 * run with, and nothing late moving anything.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class CloudFlowDriverTest {
    private val acme = CloudFlowFixtures.acme
    private val beta = CloudFlowFixtures.beta
    private fun home(vararg servers: CloudServer, waitlist: Boolean = false, account: CloudMe? = CloudFlowFixtures.alex) = CloudFlowFixtures.home(*servers, waitlist = waitlist, account = account)
    private fun pass(token: String = "token", kept: String? = null) = CloudFlowFixtures.pass(token, kept)

    private val net = FakeCloudNetwork()
    private lateinit var driver: CloudFlowDriver
    private val screen get() = driver.flow.value.screen

    private fun flow(limits: CloudFlowLimits = CloudFlowLimits(), test: suspend TestScope.() -> Unit) = runTest(UnconfinedTestDispatcher()) {
        driver = CloudFlowDriver(net, limits, backgroundScope)
        test()
    }

    /** Signed in, the list read as [home]. */
    private fun listed(home: CloudHome) {
        driver.open(account = true)
        net.answer("load", Result.Home(home))
    }

    private fun admitted(server: CloudServer, access: Access, pass: CloudPass = pass()): CloudPass {
        net.answer("ask ${server.name}", Result.Admitted(access, pass))
        return pass
    }

    @Test
    fun theFirstServerIsNamedMadeConnectedAndOpened() = flow {
        driver.open(account = true)
        assertTrue(screen is Screen.Loading)
        assertEquals(listOf("load"), net.log)
        net.answer("load", Result.Home(home()))
        // No server: never an empty list, the name form, plain Create since the list said no waitlist.
        assertEquals(Screen.Naming(home(), null), screen)
        assertEquals(Form.Create, screen.form)

        driver.submit("acme")
        assertEquals(Screen.Creating(home(), "acme", 1), screen)
        net.answer("create acme create", Result.Created(acme))
        // Made: in the list at once, and asked whether it lets the account in.
        assertEquals(Screen.Connecting(home(acme), acme, 2), screen)

        val pass = admitted(acme, Access.Active)
        assertTrue(screen is Screen.Entering)
        // The device signs in with the pass of that answer: no second token.
        assertSame(pass, net.entered.single().second)
        assertEquals(listOf("load", "create acme create", "ask acme", "enter acme"), net.log)
        assertSame(net.entries.single(), driver.entry.value)

        net.entries.single().done()
        assertEquals(Screen.Entered(acme), screen)
        assertEquals(listOf(acme), net.opened)
        assertEquals(CloudLeave.Switching, driver.takeLeave())
        assertNull("taken once", driver.takeLeave())
        // Never saved waitlisted, and the sign-in ended with its answer.
        assertTrue(net.kept.isEmpty())
        assertTrue(net.entries.single().closed)
        assertNull(driver.entry.value)
        assertEquals(0, net.signOuts)
    }

    @Test
    fun theFirstServerOnTheWaitlistIsReservedKeptAskedAgainAndLetIn() = flow {
        listed(home(waitlist = true))
        // The same form's place, the waitlist's: the list said so.
        assertEquals(Form.Reserve, screen.form)
        driver.submit("acme")
        net.answer("create acme reserve", Result.Created(acme))
        val first = admitted(acme, Access.Waitlisted)
        // On its waitlist: saved on the device, with the pass of that answer, by this step alone.
        assertEquals(Screen.Reserved(home(acme, waitlist = true), acme, null), screen)
        assertSame(first, net.kept.single().second)
        assertEquals(acme, net.kept.single().first)

        // Asked again as its timer says; a tick while it is being asked asks nothing more.
        driver.send(Event.Tick)
        driver.send(Event.Tick)
        assertEquals(listOf("ask acme"), net.waiting())
        admitted(acme, Access.Waitlisted, pass("again"))
        assertEquals(Screen.Reserved(home(acme, waitlist = true), acme, null), screen)
        // Still waiting: nothing kept twice, nothing entered.
        assertEquals(1, net.kept.size)
        assertTrue(net.entered.isEmpty())

        driver.send(Event.Tick)
        val let = admitted(acme, Access.Active, pass("let in"))
        assertTrue(screen is Screen.Entering)
        assertSame(let, net.entered.single().second)
        net.entries.single().done()
        assertEquals(Screen.Entered(acme), screen)
        assertEquals(listOf(acme), net.opened)
    }

    @Test
    fun backFromTheFirstReservedServerIsYourServersWithItListedNotTheSignIn() = flow {
        listed(home(waitlist = true))
        driver.submit("acme")
        net.answer("create acme reserve", Result.Created(acme))
        admitted(acme, Access.Waitlisted)
        driver.send(Event.Back)
        // The list, which has the server just reserved, read again as it shows; the account stays signed in.
        assertEquals(Screen.List(home(acme, waitlist = true), 3), screen)
        assertEquals(0, net.signOuts)
        assertEquals(listOf("load"), net.waiting())
        assertNull(driver.takeLeave())
    }

    @Test
    fun thePlusOpensTheFormTheListSaysAtOnceAndOnce() = flow {
        listed(home(beta))
        driver.send(Event.CreateTapped)
        // No read waited for, nothing asked: the list on screen already says which form.
        assertEquals(Screen.Naming(home(beta), null), screen)
        assertEquals(Form.Create, screen.form)
        assertEquals(listOf("load"), net.log)
        // Pressed twice: the form is up, and stays as it is.
        val once = driver.flow.value
        driver.send(Event.CreateTapped)
        assertEquals(once, driver.flow.value)
        // Back to the list, read again.
        driver.send(Event.Back)
        assertEquals(Screen.List(home(beta), 1), screen)
        net.answer("load", Result.Home(home(beta, waitlist = true)))
        // The waitlist now on: the same + is the waitlist's form, by the list just read.
        driver.send(Event.CreateTapped)
        assertEquals(Form.Reserve, screen.form)
        assertEquals(0, net.signOuts)
    }

    @Test
    fun thePlusDoesNothingUntilThereIsAList() = flow {
        driver.open(account = true)
        driver.send(Event.CreateTapped)
        assertEquals(Screen.Loading(0), screen)
        // Nor while a server is being joined from the list.
        net.answer("load", Result.Home(home(beta)))
        driver.tap("s2")
        val connecting = driver.flow.value
        driver.send(Event.CreateTapped)
        assertEquals(connecting, driver.flow.value)
        // And a second row tapped meanwhile is not a second sign-in.
        driver.tap("s2")
        assertEquals(connecting, driver.flow.value)
        assertEquals(listOf("load", "ask beta"), net.log)
    }

    @Test
    fun aPlainCreateThatComesBackWaitlistedIsKeptAskedAgainAndLetIn() = flow {
        listed(home())
        assertEquals(Form.Create, screen.form)
        driver.submit("acme")
        net.answer("create acme create", Result.Created(acme))
        // The list said no waitlist; the server says otherwise, and it is the server's word that counts.
        val first = admitted(acme, Access.Waitlisted)
        assertEquals(Screen.Reserved(home(acme), acme, null), screen)
        assertSame(first, net.kept.single().second)
        driver.send(Event.Tick)
        admitted(acme, Access.Waitlisted)
        driver.send(Event.Tick)
        // Not reached this time: asked again on the next tick, nothing else.
        net.answer("ask acme", Result.Failed, ServerAuthException.Reason.Unreachable)
        assertEquals(Screen.Reserved(home(acme), acme, null), screen)
        driver.send(Event.Tick)
        val let = admitted(acme, Access.Active, pass("let in"))
        assertSame(let, net.entered.single().second)
        net.entries.single().done()
        assertEquals(listOf(acme), net.opened)
        assertEquals(1, net.kept.size)
    }

    @Test
    fun aServerMadeButNotConnectedIsTriedAgainAndBackIsTheListWithIt() = flow {
        listed(home())
        driver.submit("acme")
        net.answer("create acme create", Result.Created(acme))
        net.answer("ask acme", Result.Failed, ServerAuthException.Reason.Unreachable)
        assertEquals(Screen.Failed(home(acme), acme), screen)
        assertEquals(ServerAuthException.Reason.Unreachable, driver.notes.value.failure)

        driver.send(Event.Retry)
        assertEquals(Screen.Connecting(home(acme), acme, 3), screen)
        assertNull("what the last try said is not this one's", driver.notes.value.failure)
        net.answer("ask acme", Result.Failed, ServerAuthException.Reason.TimedOut)
        assertEquals(Screen.Failed(home(acme), acme), screen)
        assertEquals(ServerAuthException.Reason.TimedOut, driver.notes.value.failure)

        // The server exists: Back is the list with it, never the sign-in, and never the form to make it again.
        driver.send(Event.Back)
        assertEquals(Screen.List(home(acme), 4), screen)
        assertEquals(0, net.signOuts)
        assertEquals(listOf("load", "create acme create", "ask acme", "ask acme", "load"), net.log)
        // The list read again agrees, and the server is opened from it.
        net.answer("load", Result.Home(home(acme)))
        driver.tap("s1")
        admitted(acme, Access.Active)
        net.entries.single().done()
        assertEquals(listOf(acme), net.opened)
    }

    @Test
    fun theDeviceNotSignedInIsFailedAndTriedAgainFromTheServer() = flow {
        listed(home(acme))
        driver.tap("s1")
        admitted(acme, Access.Active)
        val first = net.entries.single()
        first.state.value = ServerSignInState.Failed("https://acme.example", ServerAuthException.Reason.Rejected)
        assertEquals(Screen.Failed(home(acme), acme), screen)
        assertEquals(ServerAuthException.Reason.Rejected, driver.notes.value.failure)
        assertTrue(first.closed)
        assertTrue(net.opened.isEmpty())
        // Try again asks the server again: a new pass, a new sign-in.
        driver.send(Event.Retry)
        val again = admitted(acme, Access.Active, pass("again"))
        assertSame(again, net.entered.last().second)
        net.entries.last().done()
        assertEquals(listOf(acme), net.opened)
    }

    @Test
    fun aLateListAnswerLeavesTheOpenFormAsItIs() = flow {
        listed(home(beta))
        // The list is being read again (the app came back) as + is pressed.
        driver.send(Event.Tick)
        assertEquals(Screen.List(home(beta), 1), screen)
        driver.send(Event.CreateTapped)
        val form = driver.flow.value
        assertEquals(Screen.Naming(home(beta), null), screen)
        // The read answers late, with the waitlist on and another list: the form up is not replaced, nor its kind changed.
        net.answer("load", Result.Home(home(waitlist = true)))
        assertEquals(form, driver.flow.value)
        assertEquals(Form.Create, screen.form)
        // And a failed one says nothing either.
        driver.send(Event.Back)
        driver.send(Event.CreateTapped)
        net.answer("load", Result.Failed, cloud = CloudException.Reason.Unreachable)
        assertEquals(Screen.Naming(home(beta), null), screen)
        assertEquals(CloudFlowNotes(), driver.notes.value)
    }

    @Test
    fun theLastAccountsAnswersArrivingAfterTheNextSignInChangeNothing() = flow {
        // Alex's list is on its way when they go back to the welcome and Blake signs in.
        driver.open(account = true)
        driver.send(Event.Back)
        assertEquals(Screen.SignedOut, screen)
        assertEquals(1, net.signOuts)
        driver.send(Event.SignedIn)
        assertEquals(Screen.Loading(1), screen)
        assertEquals(listOf("load", "signOut", "load"), net.log)

        // Alex's list arrives now: it is nobody's.
        net.answer("load", Result.Home(home(acme, waitlist = true)))
        assertEquals(Screen.Loading(1), screen)
        // Blake's: no server, no waitlist, their own email.
        net.answer("load", Result.Home(home(account = CloudFlowFixtures.blake)))
        assertEquals(Screen.Naming(home(account = CloudFlowFixtures.blake), null), screen)
        assertEquals(Form.Create, screen.form)
        assertEquals("blake@example.com", screen.home?.account?.email)
        assertEquals(1, net.signOuts)
    }

    @Test
    fun theLastAccountsSessionEndingLateDoesNotSignTheNextOneOut() = flow {
        listed(home(acme))
        driver.tap("s1")
        // Use another account while the server is asked... which the list alone offers: back first.
        driver.send(Event.Back)
        driver.send(Event.AnotherAccount)
        assertEquals(Screen.SignedOut, screen)
        driver.send(Event.SignedIn)
        assertEquals(1, net.signOuts)
        // The old account's requests answer that its session is over: Blake stays signed in, their list still on its way.
        net.answer("ask acme", Result.Expired)
        net.answer("load", Result.Expired)
        assertTrue(screen is Screen.Loading)
        assertEquals(1, net.signOuts)
        net.answer("load", Result.Home(home(beta, account = CloudFlowFixtures.blake)))
        assertEquals(Screen.List(home(beta, account = CloudFlowFixtures.blake), null), screen)
    }

    @Test
    fun backWhileConnectingLeavesAndTheLateAnswerSavesAndOpensNothing() = flow {
        listed(home(acme, beta))
        driver.tap("s1")
        assertEquals(Screen.Connecting(home(acme, beta), acme, 1), screen)
        // Back works while connecting: the list, read again.
        driver.send(Event.Back)
        assertEquals(Screen.List(home(acme, beta), 2), screen)
        // The server answers now that the account is on its waitlist: nothing is kept, and nothing moves.
        admitted(acme, Access.Waitlisted)
        assertEquals(Screen.List(home(acme, beta), 2), screen)
        assertTrue(net.kept.isEmpty())

        // Another server tapped, left, and its late answer lets the account in: no sign-in, nothing opened.
        net.answer("load", Result.Home(home(acme, beta)))
        driver.tap("s2")
        driver.send(Event.Back)
        admitted(beta, Access.Active)
        assertTrue(net.entered.isEmpty())
        assertTrue(net.opened.isEmpty())
        assertTrue(screen is Screen.List)
    }

    @Test
    fun backWhileTheDeviceSignsInEndsThatSignInAndItsLateEndOpensNothing() = flow {
        listed(home(acme))
        driver.tap("s1")
        admitted(acme, Access.Active)
        val entry = net.entries.single()
        driver.send(Event.Back)
        assertEquals(Screen.List(home(acme), 3), screen)
        // Ended where it was: closed, and no longer the one on screen.
        assertTrue(entry.closed)
        assertNull(driver.entry.value)
        // Whatever it comes to now is nobody's.
        entry.done()
        assertTrue(net.opened.isEmpty())
        assertEquals(Screen.List(home(acme), 3), screen)
        assertNull(driver.takeLeave())
    }

    @Test
    fun backWhileCreatingGivesTheNameBackAndTheLateServerIsNotConnectedTo() = flow {
        listed(home())
        driver.submit("acme")
        driver.send(Event.Back)
        // The name is the person's again, on the same form.
        assertEquals(Screen.Naming(home(), null), screen)
        net.answer("create acme create", Result.Created(acme))
        assertEquals(Screen.Naming(home(), null), screen)
        assertEquals(listOf("load", "create acme create"), net.log)
        // Sent again, the API answers the server this account already made: connected to as one just made.
        driver.submit("acme")
        net.answer("create acme create", Result.Created(acme))
        assertEquals(Screen.Connecting(home(acme), acme, 3), screen)
    }

    @Test
    fun aSessionThatEndedIsTheWelcomeFromAnyWait() = flow {
        // Reading the list.
        driver.open(account = true)
        net.answer("load", Result.Expired)
        assertEquals(Screen.SignedOut, screen)
        assertEquals(1, net.signOuts)

        // Reading it again, on Your servers.
        driver.send(Event.SignedIn)
        net.answer("load", Result.Home(home(acme)))
        driver.send(Event.Tick)
        net.answer("load", Result.Expired)
        assertEquals(Screen.SignedOut, screen)
        assertEquals(2, net.signOuts)

        // Making a server.
        driver.send(Event.SignedIn)
        net.answer("load", Result.Home(home(acme)))
        driver.send(Event.CreateTapped)
        driver.submit("beta")
        net.answer("create beta create", Result.Expired)
        assertEquals(Screen.SignedOut, screen)
        assertEquals(3, net.signOuts)

        // Asking a server for the account.
        driver.send(Event.SignedIn)
        net.answer("load", Result.Home(home(acme)))
        driver.tap("s1")
        net.answer("ask acme", Result.Expired)
        assertEquals(Screen.SignedOut, screen)
        assertEquals(4, net.signOuts)
        assertTrue(net.kept.isEmpty() && net.entered.isEmpty() && net.opened.isEmpty())
        assertNull(driver.takeLeave())
    }

    @Test
    fun aKeptWaitlistedServerOpenedFromTheSwitcherIsAskedLetInAndOpened() = flow {
        val kept = CloudServer(id = "", name = "acme", url = "https://acme.example")
        driver.openKept(kept)
        // Its own screen, no account's list under it, asked at once.
        assertEquals(Screen.Reserved<CloudServer, CloudMe?>(null, kept, 0), screen)
        assertEquals(listOf("ask acme"), net.log)
        admitted(kept, Access.Waitlisted, pass(kept = "connection"))
        assertEquals(Screen.Reserved<CloudServer, CloudMe?>(null, kept, null), screen)
        // It is kept already: asking again saves nothing.
        assertTrue(net.kept.isEmpty())

        driver.send(Event.Tick)
        val let = admitted(kept, Access.Active, pass(kept = "connection"))
        assertEquals(Screen.Entering<CloudServer, CloudMe?>(null, kept, 2), screen)
        // The sign-in the phone kept is the one the device signs in with.
        assertSame(let, net.entered.single().second)
        assertEquals("connection", net.entered.single().second.kept)
        net.switches = false
        net.entries.single().done()
        assertEquals(listOf(kept), net.opened)
        assertEquals(CloudLeave.Home, driver.takeLeave())
        // No account was read or signed out for it.
        assertFalse("load" in net.log)
        assertEquals(0, net.signOuts)
    }

    @Test
    fun backFromAKeptServerClosesItsPageAndItsLateAnswerDoesNothing() = flow {
        val kept = CloudServer(id = "", name = "acme", url = "https://acme.example")
        driver.openKept(kept)
        driver.send(Event.Back)
        assertEquals(Screen.Closed, screen)
        assertEquals(CloudLeave.Closed, driver.takeLeave())
        admitted(kept, Access.Active)
        assertEquals(Screen.Closed, screen)
        assertTrue(net.entered.isEmpty() && net.opened.isEmpty())
        assertEquals(0, net.signOuts)
    }

    @Test
    fun aBanIsItsOwnScreenFromTheListAndFromAKeptServer() = flow {
        listed(home(acme, beta))
        driver.tap("s2")
        admitted(beta, Access.Banned)
        assertEquals(Screen.Banned(home(acme, beta), beta), screen)
        // Nothing kept, nothing signed in to, and no asking again.
        driver.send(Event.Tick)
        driver.send(Event.Retry)
        assertEquals(listOf("load", "ask beta"), net.log)
        driver.send(Event.Back)
        assertEquals(Screen.List(home(acme, beta), 2), screen)

        // A kept server that banned its member meanwhile.
        val kept = CloudServer(id = "", name = "acme", url = "https://acme.example")
        driver.openKept(kept)
        admitted(kept, Access.Banned, pass(kept = "connection"))
        assertEquals(Screen.Banned<CloudServer, CloudMe?>(null, kept), screen)
        driver.send(Event.Back)
        assertEquals(Screen.Closed, screen)
        assertEquals(CloudLeave.Closed, driver.takeLeave())
        assertTrue(net.kept.isEmpty() && net.entered.isEmpty() && net.opened.isEmpty())
    }

    @Test
    fun aNameNotTakenOnIsSaidOnTheFormWhichKeepsItsKind() = flow {
        listed(home(waitlist = true))
        driver.submit("acme")
        net.answer("create acme reserve", Result.Rejected(Problem.Taken), cloud = CloudException.Reason.Taken)
        assertEquals(Screen.Naming(home(waitlist = true), Problem.Taken), screen)
        assertEquals(CloudException.Reason.Taken, driver.notes.value.naming)

        driver.submit("acme2")
        // The API's own refusal, in its own words.
        net.answer("create acme2 reserve", Result.Rejected(Problem.Refused), cloud = CloudException.Reason.Limit, sentence = "One server per account for now.")
        assertEquals(Problem.Refused, (screen as Screen.Naming).problem)
        assertEquals("One server per account for now.", driver.notes.value.refusal)
        assertEquals(CloudException.Reason.Limit, driver.notes.value.naming)

        driver.submit("acme3")
        assertEquals(CloudFlowNotes(), driver.notes.value)
        net.answer("create acme3 reserve", Result.Failed, cloud = CloudException.Reason.Unreachable)
        assertEquals(Problem.Failed, (screen as Screen.Naming).problem)
        assertNull(driver.notes.value.refusal)
        assertEquals(Form.Reserve, screen.form)
        // Only the form sends a name.
        driver.send(Event.Back)
        assertEquals(Screen.SignedOut, screen)
        driver.submit("late")
        assertEquals(3, net.log.count { it.startsWith("create") })
    }

    @Test
    fun aListThatCouldNotBeReadSaysWhyAndIsTriedAgain() = flow {
        driver.open(account = true)
        net.answer("load", Result.Failed, cloud = CloudException.Reason.Unreachable)
        assertEquals(Screen.LoadFailed, screen)
        assertEquals(CloudException.Reason.Unreachable, driver.notes.value.load)
        driver.send(Event.Retry)
        assertEquals(Screen.Loading(1), screen)
        assertNull(driver.notes.value.load)
        net.answer("load", Result.Home(home(acme)))
        assertEquals(Screen.List(home(acme), null), screen)
        // Read again and not answered: the list stays as it was.
        driver.send(Event.Tick)
        net.answer("load", Result.Failed, cloud = CloudException.Reason.Unreachable)
        assertEquals(Screen.List(home(acme), null), screen)
    }

    @Test
    fun aNewMembersProfileIsTheSignInsOwnStepAndTakesItsTime() = flow(CloudFlowLimits(enter = 1_000)) {
        listed(home(acme))
        driver.tap("s1")
        admitted(acme, Access.Active)
        val entry = net.entries.single()
        advanceTimeBy(900)
        // Asked for their name: the flow waits where it is, however long they take.
        entry.state.value = ServerSignInState.NeedsName("https://acme.example", suggested = "Alex")
        advanceTimeBy(600_000)
        assertTrue(screen is Screen.Entering)
        assertSame(entry, driver.entry.value)
        // Saving is the network's again, and has its limit.
        entry.state.value = ServerSignInState.NeedsName("https://acme.example", saving = true)
        advanceTimeBy(900)
        assertTrue(screen is Screen.Entering)
        entry.done()
        assertEquals(Screen.Entered(acme), screen)
        assertEquals(listOf(acme), net.opened)
    }

    @Test
    fun everyWaitHasItsLimitAndWhatAnswersPastItIsDropped() = flow(CloudFlowLimits(load = 1_000, create = 2_000, ask = 3_000, enter = 4_000)) {
        driver.open(account = true)
        advanceTimeBy(999)
        assertEquals(Screen.Loading(0), screen)
        advanceTimeBy(2)
        // A list not read in time has failed, as one that said so.
        assertEquals(Screen.LoadFailed, screen)
        assertEquals(CloudException.Reason.Unreachable, driver.notes.value.load)
        assertTrue("let go of", net.calls.single().cancelled)
        driver.send(Event.Retry)
        net.answer("load", Result.Home(home()))

        driver.submit("acme")
        advanceTimeBy(2_001)
        assertEquals(Screen.Naming(home(), Problem.Failed), screen)
        driver.submit("acme")
        net.answer("create acme create", Result.Created(acme))

        advanceTimeBy(3_001)
        assertEquals(Screen.Failed(home(acme), acme), screen)
        assertEquals(ServerAuthException.Reason.TimedOut, driver.notes.value.failure)
        driver.send(Event.Retry)
        admitted(acme, Access.Active)

        val entry = net.entries.single()
        advanceTimeBy(4_001)
        assertEquals(Screen.Failed(home(acme), acme), screen)
        assertEquals(ServerAuthException.Reason.TimedOut, driver.notes.value.failure)
        assertTrue(entry.closed)
        // Done after all, too late: nothing opens.
        val before = driver.flow.value
        entry.done()
        assertEquals(before, driver.flow.value)
        assertTrue(net.opened.isEmpty())
        // Nothing is left waiting on the network.
        assertTrue(net.waiting().toString(), net.waiting().isEmpty())
    }

    @Test
    fun anAnswerInTimeIsTakenOnceAndItsLimitThenSaysNothing() = flow(CloudFlowLimits(load = 1_000)) {
        driver.open(account = true)
        advanceTimeBy(500)
        net.answer("load", Result.Home(home(acme)))
        val listed = driver.flow.value
        advanceTimeBy(10_000)
        assertEquals(listed, driver.flow.value)
        assertEquals(CloudFlowNotes(), driver.notes.value)
    }

    @Test
    fun aNetworkThatThrowsHasFailedNotStalled() = flow {
        val throwing = object : CloudFlowNetwork by net {
            override suspend fun load(): CloudAnswer = throw java.io.IOException("offline")
        }
        driver = CloudFlowDriver(throwing, scope = backgroundScope)
        driver.open(account = true)
        assertEquals(Screen.LoadFailed, screen)
    }

    @Test
    fun anAnswerThatComesAtOnceIsTakenAfterTheStepThatAskedForIt() = flow {
        val instant = object : CloudFlowNetwork by net {
            override suspend fun load() = CloudAnswer(Result.Home(home(acme)))
            override suspend fun ask(server: CloudServer) = CloudAnswer(Result.Admitted(Access.Waitlisted, pass()))
        }
        driver = CloudFlowDriver(instant, scope = backgroundScope)
        driver.open(account = true)
        assertEquals(Screen.List(home(acme), null), screen)
        driver.tap("s1")
        assertEquals(Screen.Reserved(home(acme), acme, null), screen)
        assertEquals(1, net.kept.size)
    }

    @Test
    fun takenOffScreenNothingOfItsWaitsMovesAnything() = flow {
        listed(home(acme))
        driver.tap("s1")
        // Another flow in its place (an invite, another account's stack): no choice was made.
        driver.send(Event.Dismissed)
        assertEquals(Screen.Closed, screen)
        assertNull(driver.takeLeave())
        admitted(acme, Access.Active)
        assertEquals(Screen.Closed, screen)
        assertTrue(net.entered.isEmpty() && net.kept.isEmpty() && net.opened.isEmpty())
        assertEquals(0, net.signOuts)

        // On screen again it is new: read again, the old answers still nobody's.
        driver.open(account = true)
        assertEquals(Screen.Loading(2), screen)
    }

    @Test
    fun comingOnScreenAgainWhileShownStartsOver() = flow {
        listed(home(acme))
        driver.open(account = false)
        assertEquals(Screen.SignedOut, screen)
        // The welcome's back leaves Happy Cloud, signing nobody out.
        driver.send(Event.Back)
        assertEquals(Screen.Closed, screen)
        assertEquals(CloudLeave.Closed, driver.takeLeave())
        assertEquals(0, net.signOuts)
    }

    @Test
    fun aDriverThatIsOverAnswersNobody() = flow {
        listed(home(acme))
        driver.tap("s1")
        admitted(acme, Access.Active)
        val entry = net.entries.single()
        driver.send(Event.Tick)
        val before = driver.flow.value
        driver.onCleared()
        assertTrue(entry.closed)
        // Its effects went with its scope: what they would have said is said to nobody.
        entry.done()
        assertEquals(before, driver.flow.value)
        assertTrue(net.opened.isEmpty())
    }

    @Test
    fun aRowIsItsListsOwnServerAndAnUnknownOneIsNothing() = flow {
        listed(home(acme))
        driver.tap("nope")
        assertEquals(Screen.List(home(acme), null), screen)
        driver.tap("s1")
        assertEquals(Screen.Connecting(home(acme), acme, 1), screen)
    }
}
