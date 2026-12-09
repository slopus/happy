package com.slopus.happy.ui.connection

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.browser.auth.AuthTabIntent
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.compose.currentStateAsState
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavController
import androidx.navigation.NavDestination
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavHostController
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.analytics.AnalyticsAccount
import com.slopus.happy.analytics.OnboardingStep
import com.slopus.happy.analytics.OnboardingStepShown
import com.slopus.happy.cloudflow.Event
import com.slopus.happy.cloudflow.Form
import com.slopus.happy.cloudflow.Problem
import com.slopus.happy.cloudflow.Screen
import com.slopus.happy.cloudflow.form
import com.slopus.happy.cloudflow.waits
import com.slopus.happy.connection.CloudAccount
import com.slopus.happy.connection.CloudAccountState
import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.CloudName
import com.slopus.happy.connection.CloudProvider
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.GoogleSignIn
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.ServerAccess
import com.slopus.happy.connection.ServerAuthException
import com.slopus.happy.connection.ServerSignInState
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.browser.openOutside
import com.slopus.happy.ui.components.PageBackHandler
import com.slopus.happy.connection.networkPath
import com.slopus.happy.ui.connect.LocalAddFlow
import com.slopus.happy.ui.settings.rememberLast
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable

/**
 * A server of the account's, over Your servers: naming one to make (the
 * flow's `naming` and `creating`: Reserve server handle, or Create your
 * server), then, as for one picked from the list, connecting to it and
 * what that comes to (`connecting`, `entering`, `keeping`, `failed`,
 * `reserved`, `banned`). Carries nothing: what it shows is the flow's screen
 * ([CloudFlowDriver.flow]), never the route's.
 */
@Serializable data object CloudServerRoute

/** The pages Happy Cloud's connect flow is drawn on. */
internal enum class CloudFlowPage {
    /** [CloudRoute]: the welcome, then Your servers, a server opening from its row spinning there. */
    Servers,

    /** [CloudServerRoute], over it. */
    Server,

    /** [CloudWaitlistRoute]: a kept waitlisted server's own page, no account's list under it. */
    Kept,
}

/**
 * The page [screen] is drawn on, the flow being on [on] now; null off
 * screen. All of it follows from the screen but one thing, which is how
 * it looks and not where it goes: a server opening from its row in the
 * list spins there (Steve's Your servers), and has [CloudFlowPage.Server]
 * only once there is something of its own to show: its waitlist, a ban, a
 * failure, or ([profile]) a new member's profile to make.
 */
internal fun cloudFlowPage(screen: CloudFlowScreen, on: CloudFlowPage?, profile: Boolean): CloudFlowPage? {
    fun server(home: CloudHome?, own: Boolean) = when {
        home == null -> CloudFlowPage.Kept
        on == CloudFlowPage.Servers && !own -> CloudFlowPage.Servers
        else -> CloudFlowPage.Server
    }
    return when (screen) {
        Screen.Closed, is Screen.Entered -> null
        Screen.SignedOut, is Screen.Loading, Screen.LoadFailed, is Screen.List -> CloudFlowPage.Servers
        is Screen.Naming, is Screen.Creating -> CloudFlowPage.Server
        is Screen.Connecting -> server(screen.home, own = false)
        is Screen.Entering -> server(screen.home, own = profile)
        // Still Connecting: the sign-in being saved.
        is Screen.Keeping -> server(screen.home, own = false)
        is Screen.Failed -> server(screen.home, own = true)
        is Screen.Reserved -> server(screen.home, own = true)
        is Screen.Banned -> server(screen.home, own = true)
    }
}

/** Drawn on Your servers' page: the welcome and the list, and a server opening from its row. */
private val CloudFlowScreen.onServers: Boolean
    get() = when (this) {
        Screen.SignedOut, is Screen.Loading, Screen.LoadFailed, is Screen.List -> true
        is Screen.Connecting -> home != null
        is Screen.Entering -> home != null
        is Screen.Keeping -> home != null
        else -> false
    }

/** The list under a server's screen or the name form; null with none (a kept server), or on no such screen. */
internal val CloudFlowScreen.home: CloudHome?
    get() = when (this) {
        is Screen.List -> home
        is Screen.Naming -> home
        is Screen.Creating -> home
        is Screen.Connecting -> home
        is Screen.Entering -> home
        is Screen.Keeping -> home
        is Screen.Failed -> home
        is Screen.Reserved -> home
        is Screen.Banned -> home
        else -> null
    }

/** The server a server's screen is of. */
internal val CloudFlowScreen.server: CloudServer?
    get() = when (this) {
        is Screen.Connecting -> server
        is Screen.Entering -> server
        is Screen.Keeping -> server
        is Screen.Failed -> server
        is Screen.Reserved -> server
        is Screen.Banned -> server
        is Screen.Entered -> server
        else -> null
    }

/**
 * Happy Cloud's connect flow at the app's root: its one driver, the
 * activity's, and the navigation that follows it. Null where the build
 * has no Happy Cloud, or nothing provides it (a screen drawn alone).
 */
internal class CloudFlowHost(val driver: CloudFlowDriver, val navigator: CloudFlowNavigator)

internal val LocalCloudFlow: ProvidableCompositionLocal<CloudFlowHost?> = compositionLocalOf { null }

/**
 * Where the flow's pages are on the back stack: the entry it came on
 * screen with ([root], its [destination]), the entry under that ([below]),
 * and the page its screen is drawn on ([page]). Kept by the driver, so a
 * navigator made for an activity made anew finds them again.
 */
internal data class CloudFlowPlace(val root: String, val destination: Int, val below: String?, val page: CloudFlowPage)

/**
 * Whether Back on [page], showing [screen], takes that page off: the
 * flow's back then shows the page under it (a server's page over the
 * list: the list, or the welcome; the welcome and a kept server's page:
 * what Happy Cloud was opened over). Elsewhere Back stays on the page
 * (the list signs out to the welcome on it; while creating, the name is
 * the person's again).
 */
internal fun cloudBackPops(screen: CloudFlowScreen, page: CloudFlowPage?): Boolean = when (page) {
    CloudFlowPage.Server -> screen !is Screen.Creating
    CloudFlowPage.Servers -> screen == Screen.SignedOut
    CloudFlowPage.Kept -> true
    null -> false
}

/**
 * Makes the back stack follow the flow, and tells the flow of the back
 * stack: the one place where Happy Cloud's pages are put on screen and
 * taken off it. A page never opens another, and this never takes off a
 * page that isn't the flow's.
 *
 * - The flow comes on screen as its first page does: [CloudRoute]
 *   ([shown], `opened`), or a kept server's ([shownKept], `openedKept`).
 *   Whoever wants Happy Cloud navigates there ([rememberCloudConnect]) and
 *   nothing more.
 * - From then on the page under the flow's screen is [cloudFlowPage]'s,
 *   and this puts it there ([follow]): [CloudServerRoute] over the list,
 *   or back down to it; never while something else is over the flow's
 *   page ([covered]), which the driver is told, so it holds what the
 *   network answers until the page is on top again.
 * - Back that takes a page off ([cloudBackPops]) is the NavHost's own pop,
 *   with its predictive animation: the flow's `back` is sent as the pop is
 *   made ([stackChanged]), and a gesture let go of sends nothing. Back
 *   that doesn't is the page's [back].
 * - [Effect.Close][com.slopus.happy.cloudflow.Effect.Close] and
 *   [Effect.Open][com.slopus.happy.cloudflow.Effect.Open] take the pages
 *   off ([CloudFlowDriver.takeLeave]).
 * - Pages that go some other way (an invite's sign-in step popped back to
 *   its Join screen, a link opened in their place, another account's
 *   stack) are the flow `dismissed` ([stackChanged]).
 * - Made anew with the activity, it takes up the flow where its pages are
 *   on the restored back stack ([attach]); `dismissed` only when they
 *   aren't there.
 */
internal class CloudFlowNavigator(
    private val driver: CloudFlowDriver,
    private val nav: NavHostController,
    /** Whether the account holds a live session ([CloudAccount.signedIn]): one that is over signs out as it is asked. */
    private val session: () -> Boolean,
    /** A sign-in begun for an invite landed, and went back to its Join screen: its label is read apart ([AppGraph.rememberCloudSignIn]). */
    private val inviteSignedIn: () -> Unit = {},
    /**
     * Something outside the flow is on its way over its page, not there yet:
     * a scan read and being routed, an invite link waiting to open. The
     * page counts as covered meanwhile, so the cover going and the next
     * screen coming are one move ([incomingChanged] when it changes).
     */
    private val incoming: () -> Boolean = { false },
    /** The account's sign-in now, by its number ([CloudAccount.signIn]); null signed out. */
    private val signInNow: () -> Long? = { null },
) {
    /** The back stack entry the flow came on screen with (its id), and its destination; as the driver kept them, until [attach] checks. */
    var root by mutableStateOf(driver.place?.root)
        private set
    private var rootDestination = driver.place?.destination ?: 0

    /** The entry under [root] as it came on screen: where Back from the flow's first page lands. */
    private var below = driver.place?.below

    /** The page the flow is on. */
    var placed by mutableStateOf(driver.place?.page)
        private set

    /** Something that isn't the flow's is over its page (a page on the stack, another activity): nothing of the flow's moves. */
    var covered by mutableStateOf(false)
        private set

    /** The activity is on screen. */
    private var visible = true

    /** This back stack has been looked at for the flow's pages ([attach]). */
    private var attached = false

    private fun save() {
        driver.place = root?.let { CloudFlowPlace(it, rootDestination, below, placed ?: CloudFlowPage.Servers) }
    }

    /**
     * The first look at this back stack, once the NavHost has put it there
     * (restored with an activity made anew): the flow's pages on it are the
     * flow's still, and it goes on on them; gone (another account's stack,
     * a process that ended), the flow is taken off screen.
     */
    private fun attach() {
        if (attached || nav.currentBackStackEntry == null) return
        attached = true
        if (root != null && driver.shown && holdsRoot()) return updateCover()
        root = null
        placed = null
        save()
        if (driver.shown) driver.send(Event.Dismissed)
        updateCover()
    }

    /** Whether the flow's own page is on top: its first page, or the server's page over it. */
    private fun onTop(): Boolean {
        val top = nav.currentBackStackEntry ?: return false
        return when (placed) {
            CloudFlowPage.Server -> top.destination.hasRoute<CloudServerRoute>()
            null -> false
            else -> top.id == root
        }
    }

    private fun updateCover() {
        covered = root != null && driver.shown && (!visible || incoming() || !onTop())
        driver.cover(covered)
    }

    /**
     * The activity came on screen, resumed, or went off it (another
     * activity over it: the scanner, a picker, the browser). Resumed, not
     * started: what such an activity hands back (a scan, a link) comes
     * between the two, and is on its way before the page counts as shown.
     */
    fun visibleChanged(visible: Boolean) {
        this.visible = visible
        if (attached) updateCover()
    }

    /** What is on its way over the flow's page ([incoming]) changed. */
    fun incomingChanged() {
        if (attached) updateCover()
    }

    /** [CloudRoute]'s page is on top: the flow comes on screen there, unless it is this page's already. */
    fun shown(entry: NavBackStackEntry) {
        attach()
        if (root == entry.id && driver.shown) return updateCover()
        root = entry.id
        rootDestination = entry.destination.id
        below = nav.previousBackStackEntry?.id
        placed = CloudFlowPage.Servers
        save()
        // A session that is over signs out here: the welcome, not a list that would refuse.
        val live = session()
        driver.openedFor = signInNow().takeIf { live }
        driver.open(live)
        updateCover()
    }

    /** A kept waitlisted server's page is on top: the flow comes on screen there, as [server]'s. */
    fun shownKept(entry: NavBackStackEntry, server: CloudServer) {
        attach()
        if (root == entry.id && driver.shown) return updateCover()
        root = entry.id
        rootDestination = entry.destination.id
        below = nav.previousBackStackEntry?.id
        placed = CloudFlowPage.Kept
        save()
        driver.openKept(server)
        updateCover()
    }

    /** [CloudServerRoute]'s page is on top with nothing of the flow's to show (restored after the process went): it goes. */
    fun shownServer(entry: NavBackStackEntry) {
        attach()
        if (driver.shown && placed == CloudFlowPage.Server) return updateCover()
        if (nav.currentBackStackEntry?.id == entry.id) nav.popBackStack()
    }

    /** Whether Back on the flow's page, now showing [screen], takes that page off (the NavHost's pop): else the page's [back]. */
    fun backPops(screen: CloudFlowScreen): Boolean =
        cloudBackPops(screen, placed) && (placed == CloudFlowPage.Server || below != null)

    /** The flow changed, or the sign-in under way came to a new member's [profile]: the page under its screen. */
    fun follow(flow: CloudFlow, profile: Boolean) {
        attach()
        // Nothing moves under what the person is looking at: once it is gone, this runs again.
        if (!attached || covered) return
        val want = cloudFlowPage(flow.screen, placed, profile)
        if (want == null) return leave()
        if (want == placed || root == null) return
        when (want) {
            CloudFlowPage.Server -> {
                // Before the stack changes: [stackChanged] hears of it inside the call.
                placed = want
                save()
                nav.navigate(CloudServerRoute) {
                    popUpTo(rootDestination)
                    launchSingleTop = true
                }
            }
            CloudFlowPage.Servers -> if (placed == CloudFlowPage.Kept) {
                // A kept server's sign-in over (its session ended): the welcome, in its page's place, comes on screen as Happy Cloud's.
                val destination = rootDestination
                root = null
                placed = null
                save()
                nav.navigate(CloudRoute) { popUpTo(destination) { inclusive = true } }
            } else {
                placed = want
                save()
                // Back down to the list, or the welcome: the server's page goes, and only it (nothing else is over it).
                nav.popBackStack(rootDestination, inclusive = false)
            }
            CloudFlowPage.Kept -> Unit
        }
    }

    /** Off screen by the flow's own doing (a close, a server opened): its pages go. Dismissed, they are gone already. */
    private fun leave() {
        when (driver.takeLeave()) {
            CloudLeave.Closed -> popPages()
            // The server opened is the one open already: its home, under everything.
            CloudLeave.Home -> {
                root = null
                placed = null
                save()
                if (!nav.popBackStack<HomeRoute>(inclusive = false)) popPages()
            }
            // The whole stack goes with the account that was open; the pages show what they last did until then.
            CloudLeave.Switching, null -> Unit
        }
    }

    private fun popPages() {
        val destination = rootDestination
        val held = holdsRoot()
        root = null
        placed = null
        save()
        if (held) nav.popBackStack(destination, inclusive = true)
    }

    private fun holdsRoot(): Boolean {
        val id = root ?: return false
        // Asked by the destination's id, which reads the stack itself (see CloudInviteHolder.destinationChanged).
        return try {
            nav.getBackStackEntry(rootDestination).id == id
        } catch (_: IllegalArgumentException) {
            false
        }
    }

    /** Whether the flow's first page is under [route]'s, so that popping back to it leaves the flow's pages up. */
    private fun holdsBelow(route: kotlin.reflect.KClass<*>): Boolean {
        val stack = nav.currentBackStack.value
        val at = stack.indexOfLast { it.id == root }
        val over = stack.indexOfLast { it.destination.hasRoute(route) }
        return at >= 0 && over > at
    }

    private fun holds(match: (NavDestination) -> Boolean): Boolean {
        val destination = nav.graph.firstOrNull(match) ?: return false
        return try {
            nav.getBackStackEntry(destination.id)
            true
        } catch (_: IllegalArgumentException) {
            false
        }
    }

    /**
     * The back stack changed: called inside the `navigate` or
     * `popBackStack` that changed it. The flow's top page popped by Back
     * (the NavHost's own pop, as a gesture commits) is the flow's `back`,
     * sent now, as the pop is made; the flow's pages gone from it by
     * anything else but [follow] is the flow taken off screen
     * (`dismissed`). Either way the driver is told whether its page is
     * covered.
     */
    fun stackChanged() {
        attach()
        if (!attached) return
        val id = root
        if (id == null || !driver.shown) return updateCover()
        val rootHeld = holdsRoot()
        if (rootHeld && (placed != CloudFlowPage.Server || holds { it.hasRoute<CloudServerRoute>() })) return updateCover()
        val screen = driver.flow.value.screen
        val top = nav.currentBackStackEntry?.id
        when {
            // The server's page alone popped, the flow's first page under it on top: its back, to the list or the welcome there.
            placed == CloudFlowPage.Server && rootHeld && top == id && cloudBackPops(screen, placed) -> {
                placed = CloudFlowPage.Servers
                save()
                driver.send(Event.Back)
            }
            // The flow's first page alone popped, what it was opened over on top: its back, which closes it.
            !rootHeld && placed != CloudFlowPage.Server && below != null && top == below && cloudBackPops(screen, placed) -> {
                root = null
                placed = null
                save()
                driver.send(Event.Back)
            }
            else -> {
                root = null
                placed = null
                save()
                driver.send(Event.Dismissed)
            }
        }
        updateCover()
    }

    /**
     * The account's sign-in landed. On the flow's welcome that is
     * `signedIn`; begun for an invite link, it goes back to the invite's
     * Join screen instead, which accepts it, and the welcome leaves with
     * its flow ([stackChanged]).
     */
    fun signedIn(signIn: Long) {
        attach()
        val screen = driver.flow.value.screen
        if (screen != Screen.SignedOut) {
            // Signed in under the flow (an invite's sign-in): the same account again keeps its pages; another account's is
            // the flow again for it on every page with a list under it, a server's included; only a kept server's own
            // page, which has no account under it, stays.
            driver.signedIn(signIn, kept = placed == CloudFlowPage.Kept)
            updateCover()
            return
        }
        if (holds { it.hasRoute<CloudInviteRoute>() }) {
            // The invite's own sign-in, over: its welcome goes as the invite's Join comes back, which no one pressed Back
            // for. The flow is taken off screen (`dismissed`), never sent `back`.
            if (root != null && !holdsBelow(CloudInviteRoute::class)) {
                root = null
                placed = null
                save()
                driver.send(Event.Dismissed)
            }
            if (nav.popBackStack<CloudInviteRoute>(inclusive = false)) return inviteSignedIn()
        }
        driver.openedFor = signIn
        driver.send(Event.SignedIn)
    }

    /** Back, on any of the flow's pages where it doesn't take the page off: the flow's to answer; over, with its pages still up, they go. */
    fun back() {
        attach()
        if (driver.shown) return driver.send(Event.Back)
        driver.takeLeave()
        if (root != null) popPages() else nav.popBackStack()
    }

    /**
     * The account's session is over, found by something that isn't the
     * flow's (the name form's own check as the person types): the flow's
     * `sessionEnded`.
     */
    fun sessionEnded() {
        if (driver.shown) driver.send(Event.SessionEnded)
    }
}

/**
 * The connect flow for this back stack ([nav]): the activity's driver,
 * which outlives every stack, and a navigator of [nav]'s own. Called once,
 * at the app's root, beside the NavHost.
 */
@Composable
internal fun rememberCloudFlow(graph: AppGraph, nav: NavHostController, add: com.slopus.happy.ui.connect.ConnectFlow? = null): CloudFlowHost? {
    val account = graph.cloudAccount ?: return null
    val network = graph.cloudFlowNetwork ?: return null
    val driver = viewModel<CloudFlowDriver> { CloudFlowDriver(network) }
    val (incoming, changes) = remember(add) { cloudIncoming(add) }
    return rememberCloudFlow(driver, nav, account.signIn, inviteSignedIn = graph::rememberCloudSignIn, signedIn = account::signedIn, incoming = incoming, incomingChanges = changes)
}

/**
 * What is on its way over the flow's page, and when that changes: a scan
 * from the scanner's opening until what it read is routed ([add]'s
 * `scanning`; a Cancel ends it at once), then an invite link it offered,
 * until the link's screen is up ([com.slopus.happy.ui.connect.DeepLinks]).
 */
internal fun cloudIncoming(add: com.slopus.happy.ui.connect.ConnectFlow?): Pair<() -> Boolean, kotlinx.coroutines.flow.Flow<Any?>> =
    { add?.scanning == true || com.slopus.happy.ui.connect.DeepLinks.pending.value is com.slopus.happy.ui.connect.DeepLink.CloudServerInvite } to
        kotlinx.coroutines.flow.merge(androidx.compose.runtime.snapshotFlow { add?.scanning }, com.slopus.happy.ui.connect.DeepLinks.pending)

/**
 * [driver]'s flow on [nav]: the back stack follows it, and it hears of the
 * back stack, of the activity coming on and off screen, of each of the
 * account's sign-ins ([signIn], by its number: one account's after
 * another's is a new one, with no sign-out seen between), and of what is
 * on its way over its page ([incoming], as [incomingChanges] says it
 * changed).
 */
@Composable
internal fun rememberCloudFlow(
    driver: CloudFlowDriver,
    nav: NavHostController,
    signIn: StateFlow<Long?>,
    inviteSignedIn: () -> Unit = {},
    incoming: () -> Boolean = { false },
    incomingChanges: kotlinx.coroutines.flow.Flow<Any?> = kotlinx.coroutines.flow.emptyFlow(),
    signedIn: () -> Boolean,
): CloudFlowHost {
    val host = remember(driver, nav) { CloudFlowHost(driver, CloudFlowNavigator(driver, nav, signedIn, inviteSignedIn, incoming, signInNow = { signIn.value })) }
    LaunchedEffect(host, incomingChanges) { incomingChanges.collect { host.navigator.incomingChanged() } }
    DisposableEffect(host) {
        val watch = NavController.OnDestinationChangedListener { _, _, _ -> host.navigator.stackChanged() }
        nav.addOnDestinationChangedListener(watch)
        onDispose { nav.removeOnDestinationChangedListener(watch) }
    }
    val lifecycle = androidx.lifecycle.compose.LocalLifecycleOwner.current.lifecycle
    DisposableEffect(host, lifecycle) {
        val watch = androidx.lifecycle.LifecycleEventObserver { _, _ -> host.navigator.visibleChanged(lifecycle.currentState.isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED)) }
        lifecycle.addObserver(watch)
        onDispose { lifecycle.removeObserver(watch) }
    }
    val flow by driver.flow.collectAsStateWithLifecycle()
    val entry by driver.entry.collectAsStateWithLifecycle()
    val profile = key(entry) { entry?.state?.collectAsStateWithLifecycle()?.value } is ServerSignInState.NeedsName
    LaunchedEffect(host, flow, profile, host.navigator.covered) { host.navigator.follow(flow, profile) }
    LaunchedEffect(host) { signIn.collect { if (it != null) host.navigator.signedIn(it) else driver.signedOut() } }
    return host
}

/**
 * [CloudRoute]: the flow's `signedOut` (the welcome, with the account's
 * sign-in, which is its own), `loading`, `loadFailed` and `list` (Your
 * servers), and a server opening from its row. It draws the flow's screen
 * and sends what is tapped; where that leads is the flow's.
 */
@Composable
internal fun CloudServersPage(graph: AppGraph, account: CloudAccount, nav: NavHostController, entry: NavBackStackEntry) {
    val cloud = LocalCloudFlow.current ?: return
    val driver = cloud.driver
    LifecycleResumeEffect(entry.id, cloud) {
        cloud.navigator.shown(entry)
        // Back on top, or the app back from the browser, where an invite link may have added a server: the list, read again.
        driver.send(Event.Tick)
        onPauseOrDispose {}
    }
    val flow by driver.flow.collectAsStateWithLifecycle()
    val notes by driver.notes.collectAsStateWithLifecycle()
    val state by account.state.collectAsStateWithLifecycle()
    // What this page last had to show: drawn on while it leaves, and while a server's page is over it.
    val screen = rememberLast(flow.screen.takeIf { cloud.navigator.root == entry.id && cloud.navigator.placed == CloudFlowPage.Servers && it.onServers })
    val context = LocalContext.current
    val dark = com.slopus.happy.ui.theme.HappyTheme.colors.dark
    // Back from the Auth Tab with the redirect; a cancel puts the welcome back as it was, every button ready again.
    val authTab = rememberLauncherForActivityResult(AuthTabIntent.AuthenticateUserResultContract()) { result ->
        if (result.resultCode == AuthTabIntent.RESULT_OK) result.resultUri?.let { graph.oauthCallback(it.toString()) }
        account.browserGivenUp()
    }
    val openBrowser = { provider: CloudProvider -> if (!openAuthTab(context, authTab, account.browserUrl(provider), dark)) account.browserGivenUp() }
    CloudBrowserReturn(account)
    // Google's own sheet; with no Google account or Play services here, Google's sign-in in the Auth Tab instead.
    val google = remember { GoogleSignIn() }
    val scope = rememberCoroutineScope()
    val signInWithGoogle = {
        scope.launch {
            if (!account.signInWithGoogle { nonce -> google.credential(context, nonce) }) openBrowser(CloudProvider.Google)
        }
        Unit
    }
    val accounts by graph.agentConnections.accounts.collectAsStateWithLifecycle()
    val remembered by graph.cloudLastSignIn.label.collectAsStateWithLifecycle()
    val welcome = screen == Screen.SignedOut
    val home = screen?.home
    // Signed out, the welcome; signed in, Your servers once there is a list (or why there isn't).
    CloudStepShown(
        graph,
        account,
        when {
            welcome -> OnboardingStep.SignIn
            screen == Screen.LoadFailed || home != null -> OnboardingStep.Servers
            else -> null
        },
    )
    // Back that takes the welcome off is the NavHost's pop, its gesture previewed ([CloudFlowNavigator.stackChanged]); any other is the flow's here.
    PageBackHandler(enabled = !cloud.navigator.backPops(flow.screen)) { cloud.navigator.back() }
    // Scan QR code: the app's one scanner (the Add flow's), so what is read goes where any scanner's would (ScanRoute):
    // an invite opens over this list, as the link from anywhere does, and a computer's or a server's code its own flow.
    val add = LocalAddFlow.current
    CloudScreen(
        state = when {
            // The frame before the flow is on screen here: the welcome or the list's spinner, as the account stands.
            screen == null -> state
            // The welcome draws the account's own sign-in as it goes; landed, it spins until the flow has the list to read.
            welcome -> state.takeUnless { it == CloudAccountState.SignedIn } ?: CloudAccountState.Finishing
            else -> CloudAccountState.SignedIn
        },
        servers = home?.servers,
        failure = if (screen == Screen.LoadFailed) notes.load ?: CloudException.Reason.Failed else null,
        here = accounts.filter { !it.signInRequired }.mapNotNull { it.server }.toSet(),
        // The one being connected to, from its row: the others wait.
        joins = screen?.server?.let { mapOf(it.id to CloudJoin.Joining) }.orEmpty(),
        image = account::image,
        onOpenBrowser = openBrowser,
        onSignInWithGoogle = signInWithGoogle,
        onEmail = { nav.navigate(CloudEmailRoute) { launchSingleTop = true } },
        signInWithPassword = account::signInWithPassword,
        onReload = { driver.send(Event.Retry) },
        onJoinServer = { driver.tap(it.id) },
        onOpenServer = { driver.tap(it.id) },
        onSignOut = { driver.send(Event.AnotherAccount) },
        onCreate = { driver.send(Event.CreateTapped) },
        onBack = { cloud.navigator.back() },
        remembered = remembered,
        onScan = { add?.scan() },
        // Who the list is of, as the list itself said.
        email = home?.account?.email,
    )
}

/** [CloudServerRoute]: the name form, then a server's own screens, of the flow's screen. */
@Composable
internal fun CloudServerPage(graph: AppGraph, account: CloudAccount, nav: NavHostController, entry: NavBackStackEntry) {
    val cloud = LocalCloudFlow.current ?: return
    LifecycleResumeEffect(entry.id, cloud) {
        cloud.navigator.shownServer(entry)
        onPauseOrDispose {}
    }
    val flow by cloud.driver.flow.collectAsStateWithLifecycle()
    // What this page last had to show: drawn on while it leaves.
    val screen = rememberLast(flow.screen.takeIf { it.home != null && it !is Screen.List && cloud.navigator.placed == CloudFlowPage.Server }) ?: return
    // Back that takes this page off is the NavHost's pop, its gesture previewed; while creating it is the flow's here.
    PageBackHandler(enabled = !cloud.navigator.backPops(flow.screen)) { cloud.navigator.back() }
    CloudServerScreen(graph, account, nav, cloud, screen, flow.next, closes = false)
}

/**
 * [CloudWaitlistRoute]: a waitlisted server kept on the phone, from the
 * account menu's row or a link, with no account's list under it (the
 * flow's `openedKept`): its waitlist, asked again at once, every 5 s
 * while shown and on coming back; let in, the device signs in with the
 * sign-in it kept and the server opens. Gone from the phone, it closes.
 */
@Composable
internal fun CloudKeptPage(graph: AppGraph, nav: NavHostController, route: CloudWaitlistRoute, entry: NavBackStackEntry) {
    val cloud = LocalCloudFlow.current
    val account = graph.cloudAccount
    val agents by graph.agentConnections.accounts.collectAsStateWithLifecycle()
    val connection = agents.firstOrNull { it.id == route.connectionId }
    // Kept as it leaves, so the page doesn't change look on its way out.
    val server = rememberLast(connection?.let(::keptCloudServer))
    LaunchedEffect(connection == null) { if (connection == null && nav.currentBackStackEntry?.id == entry.id) nav.popBackStack() }
    if (cloud == null || account == null || server == null) return
    LifecycleResumeEffect(entry.id, cloud, server) {
        if (connection != null) cloud.navigator.shownKept(entry, server)
        onPauseOrDispose {}
    }
    val flow by cloud.driver.flow.collectAsStateWithLifecycle()
    // Its waitlist from the first frame, before the flow has come on screen for it.
    val screen = rememberLast(flow.screen.takeIf { it.server == server && it.home == null && it !is Screen.Entered && cloud.navigator.root == entry.id && cloud.navigator.placed == CloudFlowPage.Kept })
        ?: Screen.Reserved(null, server, null)
    // Back closes this page: the NavHost's pop, its gesture previewed, unless nothing is under it.
    PageBackHandler(enabled = !cloud.navigator.backPops(flow.screen)) { cloud.navigator.back() }
    CloudServerScreen(graph, account, nav, cloud, screen, flow.next, closes = route.closes)
}

/**
 * One of the flow's screens over the list, or of a kept server, drawn:
 * what it looks like is this page's, where it goes the flow's. The
 * waitlist's page is one look from the form that reserves to the server
 * joined, and stays through the connecting between them and the let-in
 * after ([waitlist], [joined]); any other server connects on Connecting.
 */
@Composable
private fun CloudServerScreen(graph: AppGraph, account: CloudAccount, nav: NavHostController, cloud: CloudFlowHost, screen: CloudFlowScreen, ticket: Int, closes: Boolean) {
    val driver = cloud.driver
    val notes by driver.notes.collectAsStateWithLifecycle()
    val entry by driver.entry.collectAsStateWithLifecycle()
    val signIn = key(entry) { entry?.state?.collectAsStateWithLifecycle()?.value }
    val accounts by graph.agentConnections.accounts.collectAsStateWithLifecycle()
    val back = { cloud.navigator.back() }
    val server = screen.server
    val look = remember { CloudServerLook() }
    when (screen) {
        is Screen.Naming, is Screen.Creating -> {
            look.waitlist = screen.form == Form.Reserve
            look.joined = false
        }
        is Screen.Reserved -> {
            look.waitlist = true
            look.joined = true
        }
        is Screen.Connecting, is Screen.Keeping -> look.joined = false
        is Screen.Failed, is Screen.Banned -> {
            look.waitlist = false
            look.joined = false
        }
        else -> Unit
    }
    // The server's own connection: the one this page is of (a kept server's), or once it is kept on its waitlist; before, the account's with no ids.
    val kept = server?.connection?.let { id -> accounts.firstOrNull { it.id == id } }
        ?: server?.origin?.let { origin -> accounts.firstOrNull { it.server == origin && it.waitlisted } }
    // A kept server whose own sign-in ended (not the account's session: its ask says so, never expired): the page says so and
    // makes it again, as any kept server signed out is ([continueCloudWaitlist]), never its waitlist for ever.
    val ended = kept?.takeIf { server?.connection == it.id && it.sessionEnded && (screen is Screen.Reserved || screen is Screen.Failed) }
    val profile = (signIn as? ServerSignInState.NeedsName)?.takeIf { screen is Screen.Entering }
    val form = screen.form
    OnboardingStepShown(
        when {
            profile != null -> null
            form == Form.Create -> OnboardingStep.CreateServer
            form == Form.Reserve || screen is Screen.Reserved || (look.waitlist && server != null) -> OnboardingStep.Waitlist
            else -> null
        },
        surface = { graph.signInSurface() },
        account = { kept?.id?.let(graph::analyticsAccount) ?: AnalyticsAccount.HappyCloud(null, null, null) },
    )
    // Its sign-in ended, then made again (Try again's sign-in, the switcher's): the page asks again as it is on top, never left
    // failed over a waitlist that may let the member in now.
    var sawEnded by remember(server?.connection) { mutableStateOf(false) }
    if (ended != null) sawEnded = true
    val resumed = androidx.lifecycle.compose.LocalLifecycleOwner.current.lifecycle.currentStateAsState().value.isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED)
    val madeAgain = sawEnded && kept != null && !kept.sessionEnded && screen is Screen.Failed && resumed && !cloud.navigator.covered
    LaunchedEffect(madeAgain) {
        if (!madeAgain) return@LaunchedEffect
        sawEnded = false
        driver.send(Event.Retry)
    }
    // The waitlist, asked again at once, every 5 s while shown and on coming back.
    if (screen is Screen.Reserved) PollWhileShown { driver.send(Event.Tick) }
    when {
        profile != null -> CloudProfile(graph, entry, profile, back)
        form != null -> CloudNameForm(graph, account, nav, cloud, screen, form, notes, ticket)
        server == null -> Unit
        screen is Screen.Banned -> CloudAccessScreen(ServerAccess.Banned, onCheck = {}, onBack = back)
        ended != null -> CloudConnectingScreen(
            handle = "@${server.name}",
            failed = ServerAuthException.Reason.SignInRequired,
            inBrowser = false,
            onOpenBrowser = {},
            onRetry = { nav.continueCloudWaitlist(graph, ended) },
            onBack = back,
        )
        look.waitlist || screen is Screen.Reserved -> {
            val context = LocalContext.current
            CloudWaitlistScreen(
                waitlist = if (look.joined) CloudWaitlist.Joined else CloudWaitlist.Pending,
                // Who the list is of; a kept server has no list, and says the account it was kept with, or none: never the phone's last sign-in.
                email = if (screen.home != null) screen.home?.account?.email else kept?.cloudEmail,
                handle = server.name,
                availability = CloudName.Available,
                checkFailed = false,
                onHandle = {},
                joining = !look.joined,
                failed = false,
                onJoin = {},
                onCloseFailure = {},
                onOpen = { openOutside(context, it) },
                onBack = back,
                // The start screen's Pair my computer, over this page: its back comes back here.
                onPair = { nav.navigate(com.slopus.happy.ui.start.InstallDesktopRoute) },
                connected = rememberUsableConnection(graph),
                closes = closes,
            )
        }
        // Each wait its own Connecting: what the last one said is not this one's.
        else -> key(screen.waits) {
            CloudConnectingScreen(
                handle = "@${server.name}",
                failed = if (screen is Screen.Failed) notes.failure ?: ServerAuthException.Reason.Unreachable else null,
                inBrowser = false,
                onOpenBrowser = {},
                // Asked again, never creating twice.
                onRetry = { driver.send(Event.Retry) },
                onBack = back,
            )
        }
    }
}

/** How the server's page last looked, for the screens that say nothing of it themselves ([CloudServerScreen]). */
private class CloudServerLook {
    var waitlist = false
    var joined = false
}

/**
 * Create your profile, the step inside the device's sign-in
 * ([CloudEntry]): a new member's name and picture, saved before the
 * server is kept. The sign-in's own, not the flow's.
 */
@Composable
private fun CloudProfile(graph: AppGraph, entry: CloudEntry?, state: ServerSignInState.NeedsName, onBack: () -> Unit) {
    val context = LocalContext.current
    val unreadable = stringResource(R.string.settings_could_not_change_photo)
    val choosePhoto = rememberProfilePhotoPicker(
        onPicked = { entry?.choosePhoto(it) },
        onFailed = { android.widget.Toast.makeText(context, unreadable, android.widget.Toast.LENGTH_SHORT).show() },
    )
    CloudProfileScreen(
        server = graph.cloudOnboardingMarks.name(state.server) ?: HappyCloud.handle(state.server) ?: state.server,
        seed = HappyCloud.serverName(state.server) ?: state.server,
        suggested = state.suggested,
        photo = rememberPhoto(state.photo),
        saving = state.saving,
        failed = state.failed,
        onChoosePhoto = choosePhoto,
        onSubmit = { entry?.submitName(it) },
        onBack = onBack,
    )
}

/**
 * The name form (`naming`, `creating`): Create your server, or while
 * Happy Cloud keeps new servers on its waitlist Reserve server handle,
 * whichever the list just read says ([form]). The text typed, the check
 * of it once the person pauses, and the picture are the form's own; its
 * button is `submitted`, and what the name comes to (a server, taken, the
 * API's refusal, no answer) is the flow's screen, said here.
 */
@Composable
private fun CloudNameForm(graph: AppGraph, account: CloudAccount, nav: NavHostController, cloud: CloudFlowHost, screen: CloudFlowScreen, form: Form, notes: CloudFlowNotes, ticket: Int) {
    val driver = cloud.driver
    var name by rememberSaveable { mutableStateOf("") }
    var check by remember { mutableStateOf<CloudNameCheck?>(null) }
    // The name last judged: until typing pauses on it, neither its rules nor the check are said.
    var judged by remember { mutableStateOf("") }
    // The name last sent: taken, the check says so under the field until it is typed over.
    var sent by rememberSaveable { mutableStateOf<String?>(null) }
    // What the last answer said, put away by typing or its ✕; the next answer's is its own.
    var closed by remember(ticket) { mutableStateOf(false) }
    // A new server's own placeholder, as desktop's: not its name, which is still being typed.
    val seed = rememberSaveable { java.util.UUID.randomUUID().toString() }
    var picked by remember { mutableStateOf<ByteArray?>(null) }
    val choose = rememberProfilePhotoPicker(onPicked = { picked = it }, onFailed = {})
    val context = LocalContext.current
    val online = remember(context) { context.networkPath() }
    // Checked only while this page is the one on top (resumed): covered by an invite, a sign-in in the browser or anything
    // else, no check runs or is asked again, and none can speak for a sign-in begun meanwhile.
    val lifecycle = androidx.lifecycle.compose.LocalLifecycleOwner.current.lifecycle
    val onTop = lifecycle.currentStateAsState().value.isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED)
    val signedIn by account.signIn.collectAsStateWithLifecycle()
    LaunchedEffect(name, onTop, signedIn) {
        check = null
        // Judged once the person pauses typing, not per keystroke.
        if (name != judged) delay(CloudNames.CHECK_DELAY_MS)
        judged = name
        if (!onTop || !CloudNames.valid(name)) return@LaunchedEffect
        // Not answered, it says so and is asked again: by itself a few times, as the network comes back, or on the next edit.
        checkCloudName(name, signedIn, account::availability, account::signInMark, { account.signIn.value }, online, told = { check = it }) {
            // Only from its page on top: one covered since says nothing, and is asked again when it is back.
            if (lifecycle.currentState.isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED)) cloud.navigator.sessionEnded()
        }
    }
    val availability = (check as? CloudNameCheck.Answered)?.availability
    val checkFailed = check == CloudNameCheck.Failed
    val naming = screen as? Screen.Naming
    val problem = naming?.problem
    val taken = problem == Problem.Taken && name == sent
    val shown = if (taken) CloudName.Taken else availability
    val back = { cloud.navigator.back() }
    if (form == Form.Reserve) {
        CloudWaitlistScreen(
            waitlist = CloudWaitlist.Pending,
            // Who the list is of, as the list itself said.
            email = screen.home?.account?.email,
            handle = name,
            // Sent, the handle is no longer asked about.
            availability = if (naming == null) CloudName.Available else shown,
            typing = naming != null && name != judged,
            checkFailed = naming != null && checkFailed,
            onHandle = { typed ->
                if (naming != null) name = CloudNames.typed(typed)
                closed = true
            },
            joining = naming == null,
            failed = (problem == Problem.Refused || problem == Problem.Failed) && !closed,
            onJoin = {
                sent = name
                driver.submit(name) { placeholderJpeg(context, seed) }
            },
            onCloseFailure = { closed = true },
            onOpen = { openOutside(context, it) },
            onBack = back,
            onPair = { nav.navigate(com.slopus.happy.ui.start.InstallDesktopRoute) },
            // The service's own sentence for a join it refused (a second server while Happy Cloud has a waitlist).
            message = notes.refusal?.takeIf { notes.naming == CloudException.Reason.Limit },
            connected = rememberUsableConnection(graph),
        )
        return
    }
    val failure = when (problem.takeUnless { closed }) {
        null -> null
        Problem.Taken -> CloudException.Reason.Taken
        Problem.Refused -> notes.naming ?: CloudException.Reason.Invalid
        Problem.Failed -> notes.naming ?: CloudException.Reason.Failed
    }
    CloudCreateScreen(
        name = name,
        availability = shown,
        checkFailed = naming != null && checkFailed,
        typing = name != judged,
        busy = naming == null,
        failure = failure,
        onName = { typed ->
            if (naming != null) name = CloudNames.typed(typed)
            closed = true
        },
        onCreate = {
            sent = name
            val jpeg = picked
            driver.submit(name) { jpeg ?: placeholderJpeg(context, seed) }
        },
        onBack = back,
        first = screen.home?.servers?.isEmpty() == true,
        seed = seed,
        picture = rememberPhoto(picked),
        onChoosePicture = choose,
        failureMessage = notes.refusal?.takeIf { notes.naming == CloudException.Reason.Limit && failure != null },
    )
}

/** Whether the phone has a usable connection: a Happy CLI account, or an agent connection its server lets in. */
@Composable
internal fun rememberUsableConnection(graph: AppGraph): Boolean {
    val agents by graph.agentConnections.accounts.collectAsStateWithLifecycle()
    val registry by graph.accountStore.registry.collectAsStateWithLifecycle()
    return registry.entries.isNotEmpty() || agents.any { it.access == ServerAccess.Active }
}
