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
import com.slopus.happy.connection.KeepGate
import com.slopus.happy.connection.OAuthCredential
import com.slopus.happy.connection.OAuthGrant
import com.slopus.happy.connection.ServerAuthException
import com.slopus.happy.connection.ServerSignInState
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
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
    /** The account's email each keep was asked with. */
    val keptEmails = mutableListOf<String?>()

    /** What a keep answers at once; null: it waits for [answer] as any call does. */
    var keepAnswer: CloudResult? = Result.Ready

    /** Thrown by [enter] as it is asked, before any sign-in begins. */
    var enterThrows: Exception? = null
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

    /** The gate each keep and enter was given, in order. */
    val gates = mutableListOf<KeepGate>()

    override fun enter(server: CloudServer, pass: CloudPass, gate: KeepGate): CloudEntry {
        gates += gate
        log += "enter ${server.name}"
        enterThrows?.let { throw it }
        entered += server to pass
        return FakeEntry().also { entries += it }
    }

    override suspend fun keep(server: CloudServer, pass: CloudPass, owner: CloudMe?, gate: KeepGate): CloudAnswer {
        gates += gate
        kept += server to pass
        keptEmails += owner?.email
        keepAnswer?.let {
            log += "keep ${server.name}"
            return CloudAnswer(it)
        }
        return ask("keep ${server.name}")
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

    /** The sign-in each sign-out was for, as the flow said it. */
    val signOutsFor = mutableListOf<Long?>()

    override fun signOut(acting: Long?) {
        signOutsFor += acting
        signOut()
    }

    /** The account's sign-in now, and whose each sign-in is (its `sub`): none known, each its own. */
    var signIn: Long? = null
    val subjects = mutableMapOf<Long, String>()

    override fun signIn(): Long? = signIn

    override fun sameAccount(a: Long, b: Long): Boolean = a == b || subjects[a].let { it != null && it == subjects[b] }

    /** The oldest call of [what] nobody answered yet. */
    fun pending(what: String): Call = calls.first { it.what == what && !it.answer.isCompleted && !it.cancelled }

    /**
     * Answers the oldest call of [what] not answered yet, as the network
     * would; with none waited for, the oldest the driver cancelled (nobody
     * waits for it any more) takes the answer, as a request already on its
     * way would, and nobody hears it.
     */
    fun answer(what: String, result: CloudResult, reason: ServerAuthException.Reason? = null, cloud: CloudException.Reason? = null, sentence: String? = null, accepted: (() -> Unit)? = null) {
        val call = calls.firstOrNull { it.what == what && !it.answer.isCompleted && !it.cancelled } ?: calls.first { it.what == what && !it.answer.isCompleted }
        call.answer.complete(CloudAnswer(result, reason, cloud, sentence, accepted))
    }

    /**
     * Answers the oldest call of [what] the driver cancelled, as a request
     * already on its way would answer after all: nobody hears it. That it
     * was cancelled is the driver letting go of work nobody waits for.
     */
    fun lateAnswer(what: String, result: CloudResult) {
        calls.first { it.what == what && !it.answer.isCompleted && it.cancelled }.answer.complete(CloudAnswer(result))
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

    /** What the system held the process still for, on the clock that goes on meanwhile (the test's own time doesn't). */
    private var held = 0L

    private fun flow(limits: CloudFlowLimits = CloudFlowLimits(), test: suspend TestScope.() -> Unit) = runTest(UnconfinedTestDispatcher()) {
        driver = CloudFlowDriver(net, limits, backgroundScope, now = { testScheduler.currentTime + held })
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
        assertEquals(Screen.List(home(acme, waitlist = true), 4), screen)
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

        // Alex's list arrives now: it is nobody's, and was let go of as Alex left.
        net.lateAnswer("load", Result.Home(home(acme, waitlist = true)))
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
        net.lateAnswer("ask acme", Result.Expired)
        net.lateAnswer("load", Result.Expired)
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
        advanceTimeBy(400)
        // Asked for their name: the flow waits where it is, however long they take.
        entry.state.value = ServerSignInState.NeedsName("https://acme.example", suggested = "Alex")
        advanceTimeBy(600_000)
        assertTrue(screen is Screen.Entering)
        assertSame(entry, driver.entry.value)
        // Saving is the network's again, and counts on from where the clock stopped: 400 + 500 of its 1,000.
        entry.state.value = ServerSignInState.NeedsName("https://acme.example", saving = true)
        advanceTimeBy(500)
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
        driver = CloudFlowDriver(throwing, scope = backgroundScope, now = { testScheduler.currentTime })
        driver.open(account = true)
        assertEquals(Screen.LoadFailed, screen)
    }

    @Test
    fun anAnswerThatComesAtOnceIsTakenAfterTheStepThatAskedForIt() = flow {
        val instant = object : CloudFlowNetwork by net {
            override suspend fun load() = CloudAnswer(Result.Home(home(acme)))
            override suspend fun ask(server: CloudServer) = CloudAnswer(Result.Admitted(Access.Waitlisted, pass()))
        }
        driver = CloudFlowDriver(instant, scope = backgroundScope, now = { testScheduler.currentTime })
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

    // Model v2 and the review's findings, through the driver.

    /** Finding 2: "You're on the waitlist" only once the sign-in is stored; until then Connecting, and a save that failed is Try again. */
    @Test
    fun theWaitlistShowsOnlyOnceItsSignInIsKept() = flow {
        net.keepAnswer = null
        listed(home(waitlist = true))
        driver.submit("acme")
        net.answer("create acme reserve", Result.Created(acme))
        val pass = admitted(acme, Access.Waitlisted)
        // Saving: still Connecting, never the waitlist.
        assertEquals(Screen.Keeping(home(acme, waitlist = true), acme, 3), screen)
        assertSame(pass, net.kept.single().second)
        // Kept under the account the list was read as.
        assertEquals(listOf<String?>("alex@example.com"), net.keptEmails)
        net.answer("keep acme", Result.Failed)
        assertEquals(Screen.Failed(home(acme, waitlist = true), acme), screen)
        // Try again asks the server again and keeps again; it never creates twice.
        driver.send(Event.Retry)
        admitted(acme, Access.Waitlisted)
        assertTrue(screen is Screen.Keeping)
        net.answer("keep acme", Result.Ready)
        assertEquals(Screen.Reserved(home(acme, waitlist = true), acme, null), screen)
        assertEquals(1, net.log.count { it.startsWith("create") })
    }

    /** Finding 2: a keep that never answers fails at its limit, Try again; what it says later is nobody's. */
    @Test
    fun aKeepThatHangsFailsAtItsLimit() = flow(CloudFlowLimits(keep = 1_000)) {
        net.keepAnswer = null
        listed(home(acme))
        driver.tap("s1")
        admitted(acme, Access.Waitlisted)
        advanceTimeBy(1_001)
        assertEquals(Screen.Failed(home(acme), acme), screen)
        net.lateAnswer("keep acme", Result.Ready)
        assertEquals(Screen.Failed(home(acme), acme), screen)
    }

    /** Finding 11: a network call that ends in its own cancellation (not the driver's) answers, failed, and the flow moves on. */
    @Test
    fun aCallCancelledFromWithinAnswersFailed() = flow {
        driver.open(account = true)
        net.pending("load").answer.cancel()
        assertEquals(Screen.LoadFailed, screen)
        driver.send(Event.Retry)
        net.answer("load", Result.Home(home(acme)))
        driver.tap("s1")
        net.pending("ask acme").answer.cancel()
        assertEquals(Screen.Failed(home(acme), acme), screen)
        assertTrue(net.waiting().isEmpty())
    }

    /** Finding 11: an `enter` that throws as it is asked answers failed, once, instead of leaving Connecting for good. */
    @Test
    fun anEnterThatThrowsAsItBeginsAnswersFailed() = flow {
        net.enterThrows = IllegalStateException("no sign-in")
        listed(home(acme))
        driver.tap("s1")
        admitted(acme, Access.Active)
        assertEquals(Screen.Failed(home(acme), acme), screen)
        assertNull(driver.entry.value)
        assertTrue(net.opened.isEmpty())
    }

    /** Finding 11: `enter`'s limit is over the whole sign-in: steps that keep coming don't restart it; only the person's own time stops it. */
    @Test
    fun anEntersLimitIsTheWholeSignInsNotEachSteps() = flow(CloudFlowLimits(enter = 1_000)) {
        listed(home(acme))
        driver.tap("s1")
        admitted(acme, Access.Active)
        val entry = net.entries.single()
        advanceTimeBy(600)
        entry.state.value = ServerSignInState.Finishing("https://acme.example/checked")
        advanceTimeBy(300)
        assertTrue(screen is Screen.Entering)
        entry.state.value = ServerSignInState.Finishing("https://acme.example/again")
        advanceTimeBy(200)
        // 1,100 of the network's time in all: failed, though no step took longer than 600.
        assertEquals(Screen.Failed(home(acme), acme), screen)
        assertEquals(ServerAuthException.Reason.TimedOut, driver.notes.value.failure)
        assertTrue(entry.closed)
    }

    /**
     * Review round 2, finding 7: the time that passed, not the time a wait
     * asked for. The process held still by the system for 5 s during the
     * sign-in (no wait of its own ran on): the first look after it finds the
     * limit long past.
     */
    @Test
    fun anEntersLimitCountsTheTimeTheProcessWasHeldStill() = flow(CloudFlowLimits(enter = 1_000)) {
        listed(home(acme))
        driver.tap("s1")
        admitted(acme, Access.Active)
        val entry = net.entries.single()
        advanceTimeBy(300)
        assertTrue(screen is Screen.Entering)
        held += 5_000
        advanceTimeBy(101)
        assertEquals(Screen.Failed(home(acme), acme), screen)
        assertEquals(ServerAuthException.Reason.TimedOut, driver.notes.value.failure)
        assertTrue(entry.closed)
    }

    /**
     * Finding 7: the network's turns between the person's add up to the
     * last millisecond. Saves of the profile that fail fast (50 ms each,
     * the person a moment on the form between them) are 1,500 ms of the
     * network's time in all: past the limit, though no turn was long.
     */
    @Test
    fun shortTurnsOfTheNetworkAddUpToTheLimit() = flow(CloudFlowLimits(enter = 1_000)) {
        listed(home(acme))
        driver.tap("s1")
        admitted(acme, Access.Active)
        val entry = net.entries.single()
        entry.state.value = ServerSignInState.NeedsName("https://acme.example")
        repeat(30) {
            entry.state.value = ServerSignInState.NeedsName("https://acme.example", saving = true)
            advanceTimeBy(50)
            entry.state.value = ServerSignInState.NeedsName("https://acme.example", failed = true)
            advanceTimeBy(10)
        }
        assertEquals(Screen.Failed(home(acme), acme), screen)
        assertEquals(ServerAuthException.Reason.TimedOut, driver.notes.value.failure)
    }

    /**
     * Review round 2 (desktop's lesson): a write made for an answer looks
     * at its ticket and the cover right before it writes. The gate a keep
     * and an enter are given is open only while their answer is waited for
     * and the flow's page is on top; covered, it waits; left, it never
     * opens.
     */
    @Test
    fun aWriteForAnAnswerIsGatedByItsTicketAndTheCover() = flow {
        listed(home(acme))
        driver.tap("s1")
        admitted(acme, Access.Active)
        val gate = net.gates.single()
        assertTrue(gate.open())
        driver.cover(true)
        assertFalse(gate.open())
        val waiting = async { gate.await() }
        assertFalse(waiting.isCompleted)
        driver.cover(false)
        assertTrue(waiting.await())
        assertTrue(gate.open())
        // Covered again, then left: the wait ends, and nothing may be written.
        driver.cover(true)
        val left = async { gate.await() }
        driver.send(Event.Back)
        assertFalse(left.await())
        assertFalse(gate.open())
    }

    /** Work nobody waits for is let go: Back while connecting cancels the ask, which answers nobody. */
    @Test
    fun workNobodyWaitsForIsCancelled() = flow {
        listed(home(acme))
        driver.tap("s1")
        val ask = net.pending("ask acme")
        driver.send(Event.Back)
        assertTrue(ask.cancelled)
        net.lateAnswer("ask acme", Result.Admitted(Access.Active, pass()))
        assertTrue(net.entered.isEmpty())
    }

    /** Finding 4: covered, answers and ticks are held and given to the flow when its page is on top again, in order. */
    @Test
    fun answersAndTicksWaitWhileTheFlowIsCovered() = flow {
        driver.open(account = true)
        driver.cover(true)
        net.answer("load", Result.Home(home()))
        // Nothing moves under what the person is looking at.
        assertEquals(Screen.Loading(0), screen)
        driver.send(Event.Tick)
        driver.send(Event.Tick)
        driver.cover(false)
        // The empty list, then the tick (on the name form, nothing to read).
        assertEquals(Screen.Naming(home(), null), screen)
        assertEquals(listOf("load"), net.log)
    }

    /** Finding 4: a sign-in done under a cover opens nothing until the flow's page is on top again. */
    @Test
    fun aServerLetInUnderACoverOpensOnlyOnceUncovered() = flow {
        listed(home(acme))
        driver.tap("s1")
        admitted(acme, Access.Active)
        driver.cover(true)
        net.entries.single().done()
        assertTrue(screen is Screen.Entering)
        assertTrue(net.opened.isEmpty())
        driver.cover(false)
        assertEquals(Screen.Entered(acme), screen)
        assertEquals(listOf(acme), net.opened)
    }

    /** Finding 4: taken off screen while covered, what was held is dropped. */
    @Test
    fun whatWasHeldIsDroppedWhenTheFlowIsDismissed() = flow {
        listed(home(acme))
        driver.tap("s1")
        driver.cover(true)
        admitted(acme, Access.Active)
        driver.send(Event.Dismissed)
        driver.cover(false)
        assertEquals(Screen.Closed, screen)
        assertTrue(net.entered.isEmpty())
    }

    /** What an answer writes or reports runs once, as `step` takes it, and never for one nobody waits for (finding 8 and the audit). */
    @Test
    fun anAnswersWritesRunOnlyWhenTheFlowTakesIt() = flow {
        val written = mutableListOf<String>()
        driver.open(account = true)
        net.answer("load", Result.Home(home()), accepted = { written += "list" })
        assertEquals(listOf("list"), written)
        driver.submit("acme")
        // Left before it answered: made on the API, but nothing of it is written here or told.
        driver.send(Event.Back)
        net.lateAnswer("create acme create", Result.Created(acme))
        assertEquals(listOf("list"), written)
        driver.submit("acme")
        net.answer("create acme create", Result.Created(acme), accepted = { written += "created" })
        assertEquals(listOf("list", "created"), written)
        // Held under a cover: told once it is taken, not as it arrives.
        driver.cover(true)
        net.answer("ask acme", Result.Admitted(Access.Banned, pass()), accepted = { written += "asked" })
        assertEquals(listOf("list", "created"), written)
        driver.cover(false)
        assertEquals(listOf("list", "created", "asked"), written)
    }

    /**
     * Finding 8: `cloud_server_created` for a reserve and a plain Create
     * alike, as the flow takes the answer, and nothing for a create the
     * person left before it answered; a refusal is told as one.
     */
    @Test
    fun aServerMadeIsToldForBothFormsOnlyAsTheFlowTakesIt() = flow {
        val told = mutableListOf<String>()
        val made = mutableListOf<String>()
        val answers = ArrayDeque<CompletableDeferred<CloudServer>>()
        val creating = object : CloudFlowNetwork by net {
            override suspend fun create(name: String, form: Form, picture: (suspend () -> ByteArray?)?): CloudAnswer {
                val answer = CompletableDeferred<CloudServer>().also { answers += it }
                return cloudCreate({ answer.await() }, picture, told = { error, _ -> told += error?.reason?.name ?: "made" }) { server, _ -> made += server.name }
            }
        }
        driver = CloudFlowDriver(creating, scope = backgroundScope, now = { testScheduler.currentTime })
        // A reserve, made: told.
        driver.open(account = true)
        net.answer("load", Result.Home(home(waitlist = true)))
        driver.submit("acme")
        answers.removeFirst().complete(acme)
        assertEquals(listOf("made"), told)
        assertEquals(listOf("acme"), made)
        // Plain Create, left before it answered: made on the API, nothing told or written here.
        driver.send(Event.Back)
        net.answer("load", Result.Home(home(acme)))
        driver.send(Event.CreateTapped)
        driver.submit("beta")
        val left = answers.removeFirst()
        driver.send(Event.Back)
        left.complete(beta)
        assertEquals(listOf("made"), told)
        // Plain Create, refused: told as the person sees it refused.
        driver.submit("beta")
        answers.removeFirst().completeExceptionally(CloudException(CloudException.Reason.Taken))
        assertEquals(Screen.Naming(home(acme), Problem.Taken), screen)
        assertEquals(listOf("made", "Taken"), told)
        driver.submit("gamma")
        answers.removeFirst().complete(beta)
        assertEquals(listOf("made", "Taken", "made"), told)
        assertEquals(listOf("acme", "beta"), made)
    }

    /** Model v2: the name check finding the session over is `sessionEnded`, the welcome, signed out. */
    @Test
    fun theNameCheckFindingTheSessionOverIsTheWelcome() = flow {
        listed(home())
        driver.send(Event.SessionEnded)
        assertEquals(Screen.SignedOut, screen)
        assertEquals(1, net.signOuts)
    }

    /** Model v2: Use another account is taken while the list is still read, or couldn't be. */
    @Test
    fun anotherAccountWhileTheListIsRead() = flow {
        driver.open(account = true)
        driver.send(Event.AnotherAccount)
        assertEquals(Screen.SignedOut, screen)
        assertEquals(1, net.signOuts)
    }

    @Test
    fun aRowIsItsListsOwnServerAndAnUnknownOneIsNothing() = flow {
        listed(home(acme))
        driver.tap("nope")
        assertEquals(Screen.List(home(acme), null), screen)
        driver.tap("s1")
        assertEquals(Screen.Connecting(home(acme), acme, 1), screen)
    }

    /** Signed in as [signIn] ([sub]'s) with the list read as [home], the flow opened for it as its navigator opens it. */
    private fun listedAs(signIn: Long, sub: String, home: CloudHome) {
        net.signIn = signIn
        net.subjects[signIn] = sub
        driver.openedFor = signIn
        listed(home)
    }

    /**
     * The same account signing in again is not another account: an
     * invite over the server's page signs Alex in again while acme's ask
     * is out, and that ask is refused as the sign-in it was sent as. It is
     * asked again as the new sign-in, inside the same effect, and the
     * refusal never reaches the flow: nobody is signed out, the page stays.
     */
    @Test
    fun aRequestRefusedAsTheSameAccountSignsInAgainIsAskedAgain() = flow {
        listedAs(1, "alex", home(acme, beta))
        driver.tap("s1")
        driver.cover(true)
        net.signIn = 2
        net.subjects[2] = "alex"
        driver.signedIn(2, kept = false)
        driver.cover(false)
        net.answer("ask acme", Result.Expired)
        assertEquals(listOf("load", "ask acme", "ask acme"), net.log)
        assertTrue(screen is Screen.Connecting)
        admitted(acme, Access.Active)
        assertTrue(screen is Screen.Entering)
        assertEquals(0, net.signOuts)
    }

    /**
     * Found by the randomized test ([CloudFlowFuzzTest], seed 41): Alex
     * signs in again while acme's ask is out, a sheet comes over the page,
     * and the ask is refused as the old sign-in. Asked again, but only
     * once the page is on top: no request goes out under the sheet.
     */
    @Test
    fun aRequestAskedAgainAsTheSameAccountWaitsForTheCoverToGo() = flow {
        listedAs(1, "alex", home(acme, beta))
        driver.tap("s1")
        net.signIn = 2
        net.subjects[2] = "alex"
        driver.signedIn(2, kept = false)
        driver.cover(true)
        net.answer("ask acme", Result.Expired)
        assertEquals(listOf("load", "ask acme"), net.log)
        driver.cover(false)
        assertEquals(listOf("load", "ask acme", "ask acme"), net.log)
        admitted(acme, Access.Active)
        assertTrue(screen is Screen.Entering)
        assertEquals(0, net.signOuts)
    }

    /**
     * An `expired` already held from before the same account signed in
     * again: not given to the flow, its request asked again as the new
     * sign-in once the page is on top; a name check's `sessionEnded` held
     * from before is dropped. What else was held stays.
     */
    @Test
    fun anExpiredHeldFromBeforeTheSameAccountSignedInAgainIsAskedAgain() = flow {
        listedAs(1, "alex", home(acme, beta))
        driver.tap("s1")
        driver.cover(true)
        net.answer("ask acme", Result.Expired)
        driver.send(Event.SessionEnded)
        net.signIn = 2
        net.subjects[2] = "alex"
        driver.signedIn(2, kept = false)
        // Asked again only once the page is on top: nothing is sent under the invite.
        assertEquals(listOf("load", "ask acme"), net.log)
        driver.cover(false)
        assertEquals(listOf("load", "ask acme", "ask acme"), net.log)
        assertTrue(screen is Screen.Connecting)
        admitted(acme, Access.Active)
        assertTrue(screen is Screen.Entering)
        assertEquals(0, net.signOuts)
    }

    /** The same account again keeps what was held for it: a list read under the invite is the list once it goes. */
    @Test
    fun theSameAccountAgainKeepsWhatWasHeldForIt() = flow {
        listedAs(1, "alex", home(acme))
        driver.cover(true)
        driver.send(Event.Tick)
        driver.cover(false)
        driver.cover(true)
        net.answer("load", Result.Home(home(acme, beta)))
        net.signIn = 2
        net.subjects[2] = "alex"
        driver.signedIn(2, kept = false)
        driver.cover(false)
        assertEquals(Screen.List(home(acme, beta), null), screen)
        assertEquals(listOf("load", "load"), net.log)
    }

    /** Another account (another `sub`, or one not known) is the flow opened again for it, what was held dropped. */
    @Test
    fun anotherAccountsSignInOpensTheFlowAgainForIt() = flow {
        listedAs(1, "alex", home(acme))
        driver.tap("s1")
        driver.cover(true)
        net.answer("ask acme", Result.Admitted(Access.Active, pass()))
        net.signIn = 2
        net.subjects[2] = "blake"
        driver.signedIn(2, kept = false)
        assertTrue(screen is Screen.Loading)
        driver.cover(false)
        assertTrue(net.entered.isEmpty())
        assertEquals(listOf("load", "ask acme", "load"), net.log)
        assertEquals(2L, driver.openedFor)
    }

    /** The flow's sign-out says whose it is: the sign-in it was opened for, so another account's since isn't ended ([CloudSignIns]). */
    @Test
    fun theFlowsSignOutIsForTheSignInItWasOpenedFor() = flow {
        listedAs(1, "alex", home(acme))
        driver.send(Event.Back)
        assertEquals(listOf<Long?>(1), net.signOutsFor)
        // The network's rule: the sign-in there now is ended only when it is that account's.
        val same = { a: Long, b: Long -> a == b || (a in 1L..2L && b in 1L..2L) }
        assertTrue(CloudSignIns.mayEnd(acting = 1, now = 1, same))
        assertTrue(CloudSignIns.mayEnd(acting = 1, now = 2, same))
        assertFalse(CloudSignIns.mayEnd(acting = 1, now = 3, same))
        assertTrue(CloudSignIns.mayEnd(acting = null, now = 3, same))
    }

    /**
     * Desktop's review, checked here: a call that answered in time has
     * answered, however long a cover lasts. Acme's server let the keep
     * through at once, and its write waits for the page; a sheet stays up
     * twice the limit. Once it goes, the keep is written and the waitlist
     * shows: never a timeout for the time the page was covered.
     */
    @Test
    fun aKeepAnsweredInTimeWaitsOutALongCoverAndIsKept() = runTest(UnconfinedTestDispatcher()) {
        var written = false
        val let = CompletableDeferred<Unit>()
        val network = object : CloudFlowNetwork by net {
            override suspend fun keep(server: CloudServer, pass: CloudPass, owner: CloudMe?, gate: KeepGate): CloudAnswer {
                let.await()
                while (!gate.open()) if (!gate.await()) return CloudAnswer(Result.Failed)
                written = true
                return CloudAnswer(Result.Ready)
            }
        }
        driver = CloudFlowDriver(network, CloudFlowLimits(), backgroundScope, now = { testScheduler.currentTime })
        listed(home(acme, waitlist = true))
        driver.tap("s1")
        admitted(acme, Access.Waitlisted)
        assertTrue(screen is Screen.Keeping)
        // Let through at once, and a sheet over the page before the write.
        driver.cover(true)
        let.complete(Unit)
        advanceTimeBy(60_000)
        assertFalse(written)
        driver.cover(false)
        runCurrent()
        assertTrue(written)
        assertTrue("$screen", screen is Screen.Reserved)
    }

    /** The same for the device's sign-in: its network done, its write waiting out a cover longer than its limit, it is in. */
    @Test
    fun anEnterWhoseWriteWaitsOutALongCoverIsNoTimeout() = flow {
        listed(home(acme))
        driver.tap("s1")
        admitted(acme, Access.Active)
        driver.cover(true)
        val gate = net.gates.last()
        // Signed in; its connection written once the page is on top, as the real sign-in writes it.
        backgroundScope.launch {
            while (!gate.open()) if (!gate.await()) return@launch
            net.entries.single().done()
        }
        runCurrent()
        advanceTimeBy(60_000)
        assertTrue(net.opened.isEmpty())
        driver.cover(false)
        runCurrent()
        assertEquals(listOf(acme), net.opened)
    }

    /** One limit for one ticket: a call out under a cover is still out, and runs out its limit. */
    @Test
    fun aCallOutUnderACoverStillRunsOutItsLimit() = flow {
        listed(home(acme))
        driver.tap("s1")
        driver.cover(true)
        advanceTimeBy(31_000)
        driver.cover(false)
        assertTrue("$screen", screen is Screen.Failed)
        assertEquals(ServerAuthException.Reason.TimedOut, driver.notes.value.failure)
    }

    /** Asking again as the same account's new sign-in spends what is left of the ticket's limit, never a fresh one. */
    @Test
    fun askingAgainSpendsTheSameLimit() = flow {
        listedAs(1, "alex", home(acme))
        driver.tap("s1")
        advanceTimeBy(20_000)
        net.signIn = 2
        net.subjects[2] = "alex"
        driver.signedIn(2, kept = false)
        net.answer("ask acme", Result.Expired)
        assertEquals(listOf("load", "ask acme", "ask acme"), net.log)
        advanceTimeBy(11_000)
        assertTrue("$screen", screen is Screen.Failed)
    }

    /** The same for an `expired` held from before and asked again once the page is on top. */
    @Test
    fun anExpiredAskedAgainAfterACoverSpendsTheSameLimit() = flow {
        listedAs(1, "alex", home(acme))
        driver.tap("s1")
        advanceTimeBy(20_000)
        driver.cover(true)
        net.answer("ask acme", Result.Expired)
        net.signIn = 2
        net.subjects[2] = "alex"
        driver.signedIn(2, kept = false)
        advanceTimeBy(60_000)
        driver.cover(false)
        assertEquals(listOf("load", "ask acme", "ask acme"), net.log)
        advanceTimeBy(11_000)
        assertTrue("$screen", screen is Screen.Failed)
    }

    /**
     * Desktop's review: a create outstanding for Alex is never sent again
     * for a sign-in whose account isn't known to be Alex's. Refused as the
     * old sign-in after one whose `sub` the phone can't read landed, it is
     * another account's: the flow opens again for it, and the create isn't
     * sent again.
     */
    @Test
    fun aCreateIsNeverSentAgainForASignInWhoseAccountIsNotKnown() = flow {
        listedAs(1, "alex", home())
        driver.submit("acme")
        net.signIn = 2
        driver.signedIn(2, kept = false)
        net.answer("create acme create", Result.Expired)
        assertEquals(1, net.log.count { it.startsWith("create") })
        assertTrue(screen is Screen.Loading)
        assertEquals(0, net.signOuts)
    }

    /**
     * Desktop's review: Back on the old account's list after another
     * account signed in, before the flow heard of it. The flow's sign-out
     * is for the account it was opened for, which the network won't apply
     * to the one there now ([CloudSignIns.mayEnd]).
     */
    @Test
    fun aBackOnTheOldListBeforeTheNewSignInIsHeardSignsNobodyNewOut() = flow {
        listedAs(1, "alex", home(acme))
        net.signIn = 2
        net.subjects[2] = "blake"
        driver.send(Event.Back)
        assertEquals(listOf<Long?>(1), net.signOutsFor)
        assertFalse(CloudSignIns.mayEnd(net.signOutsFor.single(), net.signIn, net::sameAccount))
    }

    /**
     * Desktop's review: another account signed in (an invite's), and the
     * flow hasn't heard yet. Acme's let-in for Alex arrives meanwhile: it
     * is held, nothing is entered, and once the flow hears it is opened
     * again for Blake and the let-in is dropped.
     */
    @Test
    fun anAnswerForTheLastAccountWaitsUntilTheFlowHearsOfTheNextAndIsDropped() = flow {
        listedAs(1, "alex", home(acme))
        driver.tap("s1")
        net.signIn = 2
        net.subjects[2] = "blake"
        admitted(acme, Access.Active)
        assertTrue(screen is Screen.Connecting)
        assertTrue(net.entered.isEmpty())
        driver.signedIn(2, kept = false)
        assertTrue(screen is Screen.Loading)
        assertTrue(net.entered.isEmpty())
        // The same account signing in again lets what was held go on.
        net.answer("load", Result.Home(home(acme, account = CloudFlowFixtures.blake)))
        driver.tap("s1")
        net.signIn = 3
        net.subjects[3] = "blake"
        admitted(acme, Access.Active)
        assertTrue(screen is Screen.Entering)
    }

    /** The rule of a refusal after a sign-in: `expired` for the same account, `failed` for another's. */
    @Test
    fun aRefusalAfterAnotherAccountSignedInIsFailedNotExpired() {
        val same = { a: Long, b: Long -> a == b || setOf(a, b) == setOf(1L, 2L) }
        assertEquals(Result.Expired, CloudSignIns.refused(1, 1, same))
        assertEquals(Result.Expired, CloudSignIns.refused(1, null, same))
        assertEquals(Result.Expired, CloudSignIns.refused(1, 2, same))
        assertEquals(Result.Failed, CloudSignIns.refused(1, 3, same))
    }

    /**
     * Found by the randomized test ([CloudFlowFuzzTest], seed 4083): Casey's
     * list up, another account signs in and the flow hasn't heard yet; a
     * server tapped meanwhile is not asked as that account (its answer would
     * be theirs, and Casey signing in again would let it through). Nothing
     * is sent, and the flow, opened again for them as it hears, drops it.
     */
    @Test
    fun aRequestIsNeverSentAsAnAccountTheFlowIsNotFor() = flow {
        listedAs(1, "casey", home(acme))
        net.signIn = 2
        net.subjects[2] = "alex"
        driver.tap("s1")
        assertEquals(listOf("load"), net.log)
        assertTrue(screen is Screen.Connecting)
        // Casey again: the same account; what was held goes on, and the tap is a failure to try again, never Alex's answer.
        net.signIn = 3
        net.subjects[3] = "casey"
        driver.signedIn(3, kept = false)
        assertTrue("$screen", screen is Screen.Failed)
        assertEquals(listOf("load"), net.log)
    }

    /** Held for another account's sign-in, then that account signed out: what was held goes on, never left waiting. */
    @Test
    fun aHeldAnswerGoesOnOnceTheAccountThatHeldItSignsOut() = flow {
        listedAs(1, "alex", home(acme))
        driver.tap("s1")
        net.signIn = 2
        net.subjects[2] = "blake"
        admitted(acme, Access.Active)
        assertTrue(screen is Screen.Connecting)
        net.signIn = null
        driver.signedOut()
        assertTrue(screen is Screen.Entering)
    }

    /**
     * Found by the randomized test ([CloudFlowFuzzTest], seed 464): Casey's
     * list read under an invite that signs Casey out; the read is refused
     * (`expired`, held), and Casey signs in again before the flow has heard.
     * As the invite goes, that refusal is not the flow's: nobody is signed
     * out, and the list is asked again as Casey's new sign-in.
     */
    @Test
    fun anExpiredOfASessionTheSameAccountReplacedIsAskedAgainEvenBeforeTheFlowHears() = flow {
        net.signIn = 1
        net.subjects[1] = "casey"
        driver.openedFor = 1
        driver.open(account = true)
        driver.cover(true)
        net.signIn = null
        net.answer("load", Result.Expired)
        net.signIn = 2
        net.subjects[2] = "casey"
        driver.cover(false)
        assertEquals(listOf("load", "load"), net.log)
        assertTrue(screen is Screen.Loading)
        assertEquals(0, net.signOuts)
    }

    /**
     * Found by the randomized test (seed 7): a list for Alex held while
     * Blake's sign-in isn't heard yet, then Use another account takes the
     * flow to its welcome. What was held is let go there (nobody waits for
     * it, so it changes nothing), never left held for ever.
     */
    @Test
    fun whatWasHeldForAnotherAccountIsLetGoOnTheWelcome() = flow {
        listedAs(1, "alex", home(acme))
        driver.send(Event.Tick)
        net.signIn = 2
        net.subjects[2] = "blake"
        net.answer("load", Result.Home(home(acme, beta)))
        val taken = mutableListOf<CloudEvent>()
        driver.stepped = { event, _, _ -> taken += event }
        driver.send(Event.AnotherAccount)
        assertEquals(Screen.SignedOut, screen)
        assertTrue("$taken", taken.any { it is Event.Answer })
    }
}
