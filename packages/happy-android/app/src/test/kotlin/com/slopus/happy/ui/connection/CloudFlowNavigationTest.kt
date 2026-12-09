package com.slopus.happy.ui.connection

import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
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
import com.slopus.happy.ui.connect.ConnectFlow
import com.slopus.happy.ui.connect.ConnectKind
import com.slopus.happy.ui.connect.DeepLinkEffect
import com.slopus.happy.ui.connect.DeepLinks
import com.slopus.happy.ui.connect.QrScanner
import com.slopus.happy.ui.connect.ScanResult
import kotlinx.coroutines.cancel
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

    /** Something on its way over the flow's page (a scan being routed, an invite link not opened yet), as the app's root says. */
    private var incoming by androidx.compose.runtime.mutableStateOf(false)

    private lateinit var nav: NavHostController
    private lateinit var host: CloudFlowHost
    private val screen get() = driver.flow.value.screen

    /** Every event the flow took, as it took it. */
    private val events = mutableListOf<Event<*, *, *, *>>()

    /** The app's Add flow, whose scanner Happy Cloud's Scan an invite opens; with it, what is on its way over the flow is the app's own ([cloudIncoming]) and links open as the app opens them. */
    private var add: ConnectFlow? = null

    init {
        driver.stepped = { event, _, _ -> events += event }
    }

    @After
    fun over() {
        driver.onCleared()
        DeepLinks.pending.value?.let(DeepLinks::consume)
        CloudInvites.take()
    }

    /** Where Happy Cloud was opened from (Home), and the app's pages that matter here, each telling the navigator it is on top as the app's do. */
    private fun app() {
        rule.setContent {
            nav = rememberNavController()
            val scans = add
            val (comes, changes) = androidx.compose.runtime.remember(scans) {
                if (scans != null) cloudIncoming(scans) else ({ incoming } to androidx.compose.runtime.snapshotFlow { incoming })
            }
            val flow = rememberCloudFlow(driver, nav, signIn, incoming = comes, incomingChanges = changes) { session }
            host = flow
            if (scans != null) DeepLinkEffect(nav, signedIn = true, cloudInvites = true)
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
                composable<ServerSignInRoute> { Text("server sign-in") }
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

    /** The server's page alone popped, as the NavHost's Back does: the flow's back, sent as the pop is made, and its page under it stays. */
    @Test
    fun theServersPagePoppedAloneIsTheFlowsBack() {
        listed()
        assertEquals(listOf("HomeRoute", "CloudRoute", "CloudServerRoute"), stack())
        act { nav.popBackStack() }
        // An account with no server: Back from its name form is the welcome, signed out.
        assertEquals(listOf("HomeRoute", "CloudRoute"), stack())
        assertEquals(Screen.SignedOut, screen)
        assertEquals(listOf("load", "signOut"), net.log)
    }

    /** The flow's pages taken off with more than their own top (a link popping to home): dismissed, never read as Back. */
    @Test
    fun theFlowsPagesPoppedWithOthersAreDismissed() {
        listed(beta)
        act { driver.send(Event.CreateTapped) }
        act { nav.popBackStack<HomeRoute>(inclusive = false) }
        assertEquals(listOf("HomeRoute"), stack())
        assertEquals(Screen.Closed, screen)
        assertEquals(0, net.signOuts)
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
    fun aPageOpenedOverTheFlowsIsLeftAloneAndTheListIsReadAgainOnceItIsGone() {
        listed(beta)
        act { nav.navigate(CloudEmailRoute) }
        // Covered: a tick waits for the flow's page to be on top again, and nothing is asked meanwhile.
        act { driver.send(Event.Tick) }
        assertEquals(listOf("load"), net.log)
        assertEquals(listOf("HomeRoute", "CloudRoute", "CloudEmailRoute"), stack())
        // Back on top, the list is read again (an invite accepted meanwhile may have added a server).
        act { nav.popBackStack() }
        assertEquals(Screen.List(CloudFlowFixtures.home(beta), 1), screen)
        act { net.answer("load", Result.Home(CloudFlowFixtures.home(acme, beta))) }
        assertEquals(Screen.List(CloudFlowFixtures.home(acme, beta), null), screen)
        assertTrue(net.waiting().isEmpty())
    }
    /**
     * Finding 4, the reviewer's scenario: an invite pushed over Your servers
     * while its list is read, and the list comes back empty. The name form
     * would have taken the invite's place; it waits until the invite is gone.
     */
    @Test
    fun anInviteOverALoadingListThatComesBackEmptyStaysOnTop() {
        openCloud()
        assertEquals(Screen.Loading(0), screen)
        // As DeepLinkEffect opens one.
        act { nav.navigate(CloudInviteRoute) { launchSingleTop = true } }
        act { net.answer("load", Result.Home(CloudFlowFixtures.home())) }
        assertEquals(listOf("HomeRoute", "CloudRoute", "CloudInviteRoute"), stack())
        assertEquals(Screen.Loading(0), screen)
        // The invite closed: the flow takes the list now, and the form comes over its page.
        act { nav.popBackStack() }
        assertEquals(Screen.Naming(CloudFlowFixtures.home(), null), screen)
        assertEquals(listOf("HomeRoute", "CloudRoute", "CloudServerRoute"), stack())
    }

    /** Finding 4: a server let in under an invite opens nothing (no account switched under it) until the invite is gone. */
    @Test
    fun aServerLetInUnderAnInviteOpensOnlyOnceTheInviteIsGone() {
        net.switches = false
        listed(acme)
        act { driver.tap("s1") }
        act { net.answer("ask acme", Result.Admitted(Access.Active, CloudFlowFixtures.pass())) }
        act { nav.navigate(CloudInviteRoute) { launchSingleTop = true } }
        act { net.entries.single().done() }
        assertTrue(net.opened.isEmpty())
        assertEquals(listOf("HomeRoute", "CloudRoute", "CloudInviteRoute"), stack())
        act { nav.popBackStack() }
        assertEquals(listOf(acme), net.opened)
        assertEquals(listOf("HomeRoute"), stack())
    }

    /** Finding 4: the flow's pages taken off while an invite covers them drop what was held for them. */
    @Test
    fun whatWasHeldUnderAnInviteIsDroppedWhenTheFlowsPagesGo() {
        openCloud()
        act { nav.navigate(CloudInviteRoute) { launchSingleTop = true } }
        act { net.answer("load", Result.Home(CloudFlowFixtures.home())) }
        // Happy Cloud opened anew in its place, the invite with it, in one change of the stack.
        act { nav.navigate(CloudRoute) { popUpTo<HomeRoute>() } }
        // A page of its own, new: its own list, the old answer nobody's.
        assertEquals(listOf("HomeRoute", "CloudRoute"), stack())
        assertEquals(Screen.Loading(1), screen)
    }

    /** The navigator never takes off a page that isn't the flow's: Back from a server's page over which something else opened waits for it. */
    @Test
    fun theFlowsPagesMoveOnlyWhenNothingElseIsOverThem() {
        listed(acme)
        act { driver.send(Event.CreateTapped) }
        act { nav.navigate(CloudEmailRoute) }
        // Something sends the flow back from under the page (the flow's own Back is never reachable here, but an answer might be).
        act { driver.send(Event.Back) }
        assertTrue(screen is Screen.List)
        assertEquals(listOf("HomeRoute", "CloudRoute", "CloudServerRoute", "CloudEmailRoute"), stack())
        act { nav.popBackStack() }
        assertEquals(listOf("HomeRoute", "CloudRoute"), stack())
    }

    /**
     * Review round 2, finding 1: entering acme, an invite opened over it,
     * acme's sign-in done under the invite (held), then the invite accepted
     * for another server. Its sign-in takes the invite's place in one move:
     * acme's page is never on top in between, so nothing held is let go,
     * nothing opens or switches over the new sign-in, and it is still there.
     */
    @Test
    fun anAcceptedInviteIsItsServersSignInAndNothingHeldUnderItOpens() {
        listed(acme, beta)
        act { driver.tap("s1") }
        act { net.answer("ask acme", Result.Admitted(Access.Active, CloudFlowFixtures.pass())) }
        act { nav.navigate(CloudInviteRoute) { launchSingleTop = true } }
        act { net.entries.single().done() }
        assertTrue(net.opened.isEmpty())
        // Accepted: as CloudInviteEntry's Joined does.
        act { nav.replaceInviteWithSignIn() }
        assertTrue(net.opened.isEmpty())
        assertEquals(listOf("HomeRoute", "CloudRoute", "ServerSignInRoute"), stack())
        assertTrue(screen is Screen.Entering)
        // Back from that sign-in: acme's page is on top again, and only now does what was held go on.
        act { nav.popBackStack() }
        assertEquals(listOf(acme), net.opened)
    }

    /**
     * Found on iOS, checked here: an invite accepted after its own sign-in
     * as another account, all the way to entering its server. Acme's
     * answer for Alex is held under the invite; Use another account signs
     * Alex out (the invite's doing) and its sign-in's welcome comes up over
     * the invite; Blake signs in and that welcome goes as the invite's Join
     * comes back. No page anyone pressed Back on is the flow's `back`, so
     * nobody is signed out by the flow; nothing of Alex's opens; accepted,
     * the server's sign-in takes the invite's place and enters it.
     */
    @Test
    fun anInviteAcceptedAsAnotherAccountEntersItsServerAndNoBackIsSentThatNobodyPressed() {
        listed(acme, beta)
        act { driver.tap("s1") }
        act { nav.navigate(CloudInviteRoute) { launchSingleTop = true } }
        act { net.answer("ask acme", Result.Admitted(Access.Active, CloudFlowFixtures.pass())) }
        // The invite's email isn't Alex's: Use another account, which signs Alex out and opens the sign-in over the invite.
        act {
            session = false
            signIn.value = null
        }
        act { nav.navigate(CloudRoute) { launchSingleTop = true } }
        assertEquals(Screen.SignedOut, screen)
        assertEquals(listOf("HomeRoute", "CloudRoute", "CloudInviteRoute", "CloudRoute"), stack())
        // Blake signs in: the welcome goes, the invite's Join comes back.
        act {
            session = true
            signIn.value = 2
        }
        assertEquals(listOf("HomeRoute", "CloudRoute", "CloudInviteRoute"), stack())
        // Accepted: the server's sign-in in the invite's place, then in, the app's stack its home.
        act { nav.replaceInviteWithSignIn() }
        assertEquals(listOf("HomeRoute", "CloudRoute", "ServerSignInRoute"), stack())
        act { nav.navigate(HomeRoute) { popUpTo(nav.graph.id) { inclusive = true } } }
        assertEquals(listOf("HomeRoute"), stack())
        assertTrue("no back nobody pressed: $events", events.none { it is Event.Back })
        assertEquals(0, net.signOuts)
        assertTrue(net.entered.isEmpty())
        assertTrue(net.opened.isEmpty())
        assertFalse(driver.shown)
    }

    /**
     * Found on iOS, checked here with the app's own pieces: its Add flow's
     * scanner and the app's link handling. Scan is opened while the list
     * is being read; the list answers under the scanner; the scanner's
     * activity goes away before what it read is routed. The flow's page is
     * covered all along, from the scanner's opening until the invite it
     * read is up, so the held list is never let go and nothing moves; the
     * invite opens over the flow's page. A Cancel lets it go at once.
     */
    @Test
    fun aScansCoverLastsFromTheScannerOpeningUntilWhatItReadIsUp() {
        val scope = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Main.immediate + kotlinx.coroutines.SupervisorJob())
        val read = kotlinx.coroutines.CompletableDeferred<ScanResult>()
        val flow = ConnectFlow(ConnectKind.Terminal, scope).apply { scanner = QrScanner { read.await() } }
        add = flow
        session = true
        signIn.value = 1
        app()
        act { nav.navigate(CloudRoute) { launchSingleTop = true } }
        assertTrue(screen is Screen.Loading)
        // Scan an invite: the scanner's activity over the app, the list answering under it.
        act {
            flow.scan()
            host.navigator.visibleChanged(false)
        }
        act { net.answer("load", Result.Home(CloudFlowFixtures.home(acme, beta))) }
        assertTrue(screen is Screen.Loading)
        // The scanner gone, the app resumed, what it read not routed yet: still covered.
        act { host.navigator.visibleChanged(true) }
        assertTrue(host.navigator.covered)
        assertTrue(screen is Screen.Loading)
        act { read.complete(ScanResult.Scanned("happy://cloud/join#AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde")) }
        assertEquals(listOf("HomeRoute", "CloudRoute", "CloudInviteRoute"), stack())
        assertTrue(screen is Screen.Loading)
        assertTrue(host.navigator.covered)
        // Back from the invite: the list, as it was read.
        act { nav.popBackStack() }
        assertTrue(screen is Screen.List)

        // Cancelled: the page is on top again at once, and what came meanwhile is taken.
        act { driver.send(Event.Tick) }
        val cancel = kotlinx.coroutines.CompletableDeferred<ScanResult>()
        flow.scanner = QrScanner { cancel.await() }
        act {
            flow.scan()
            host.navigator.visibleChanged(false)
        }
        act { host.navigator.visibleChanged(true) }
        act { net.answer("load", Result.Home(CloudFlowFixtures.home(acme))) }
        assertEquals(2, (screen as Screen.List).home.servers.size)
        act { cancel.complete(ScanResult.Cancelled) }
        assertFalse(host.navigator.covered)
        assertEquals(listOf(acme), (screen as Screen.List).home.servers)
        assertEquals(0, net.signOuts)
        scope.cancel()
    }

    /**
     * Finding 1, the scanner: back from its activity, the scan read is
     * still being routed (an invite link on its way) when the app resumes.
     * The flow's page counts as covered until what the scan opens is up, so
     * a sign-in done meanwhile opens nothing under the invite.
     */
    @Test
    fun aScanBeingRoutedKeepsTheFlowCoveredUntilWhatItOpensIsUp() {
        listed(acme, beta)
        act { driver.tap("s1") }
        act { net.answer("ask acme", Result.Admitted(Access.Active, CloudFlowFixtures.pass())) }
        // Scan QR code: the scanner's activity over the app.
        act {
            incoming = true
            host.navigator.visibleChanged(false)
        }
        act { net.entries.single().done() }
        // Back with a code, the app resumed: the code is still being routed.
        act { host.navigator.visibleChanged(true) }
        assertTrue(net.opened.isEmpty())
        // It was an invite: its screen comes up as the scan ends, in one move from where the person looks.
        act {
            nav.navigate(CloudInviteRoute) { launchSingleTop = true }
            incoming = false
        }
        assertTrue(net.opened.isEmpty())
        assertEquals(listOf("HomeRoute", "CloudRoute", "CloudInviteRoute"), stack())
        act { nav.popBackStack() }
        assertEquals(listOf(acme), net.opened)
    }

    /**
     * Desktop's lesson, on Android: an invite signs another account in
     * while the flow, under it, holds an answer for the last account's
     * server. What was held is dropped and the flow is opened again for the
     * account there now, its list read, its server's page included; acme is
     * never entered as the new account.
     */
    @Test
    fun anotherAccountSignedInUnderACoverReloadsTheFlowAndDropsWhatWasHeld() {
        listed(acme, beta)
        act { driver.tap("s2") }
        act { net.answer("ask beta", Result.Failed) }
        // Beta's own page (Try again), then an invite over it.
        assertEquals(listOf("HomeRoute", "CloudRoute", "CloudServerRoute"), stack())
        act { driver.send(Event.Retry) }
        act { nav.navigate(CloudInviteRoute) { launchSingleTop = true } }
        act { net.answer("ask beta", Result.Admitted(Access.Active, CloudFlowFixtures.pass())) }
        assertTrue(net.entered.isEmpty())
        // The invite signed Blake in.
        act { signIn.value = 2 }
        assertTrue(screen is Screen.Loading)
        // Its list is asked for once the page is on top again, not under the invite.
        assertEquals(listOf("load", "ask beta", "ask beta"), net.log)
        act { nav.popBackStack() }
        assertEquals(listOf("load", "ask beta", "ask beta", "load"), net.log)
        assertTrue(net.entered.isEmpty())
        // The list's page, read for Blake.
        assertEquals(listOf("HomeRoute", "CloudRoute"), stack())
        act { net.answer("load", Result.Home(CloudFlowFixtures.home(beta, account = CloudFlowFixtures.blake))) }
        assertTrue(screen is Screen.List)
        assertEquals(0, net.signOuts)
    }

    /** Only a kept server's own page, with no account under it, stays as it was when another account signs in. */
    @Test
    fun aKeptServersPageStaysWhenAnotherAccountSignsIn() {
        signIn.value = 1
        session = true
        app()
        act { nav.navigate(CloudWaitlistRoute("connection", closes = true)) }
        val before = driver.flow.value
        act { signIn.value = 2 }
        assertEquals(before, driver.flow.value)
        assertEquals(listOf("ask acme"), net.log)
    }
}
