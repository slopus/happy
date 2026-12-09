package com.slopus.happy.ui.connection

import androidx.activity.compose.BackHandler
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
 * what that comes to (`connecting`, `entering`, `failed`, `reserved`,
 * `banned`). Carries nothing: what it shows is the flow's screen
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
 * Makes the back stack follow the flow, and tells the flow of the back
 * stack: the one place where Happy Cloud's pages are put on screen and
 * taken off it. A page never opens another.
 *
 * - The flow comes on screen as its first page does: [CloudRoute]
 *   ([shown], `opened`), or a kept server's ([shownKept], `openedKept`).
 *   Whoever wants Happy Cloud navigates there ([rememberCloudConnect]) and
 *   nothing more.
 * - From then on the page under the flow's screen is [cloudFlowPage]'s,
 *   and this puts it there ([follow]): [CloudServerRoute] over the list,
 *   or back down to it.
 * - [Effect.Close][com.slopus.happy.cloudflow.Effect.Close] and
 *   [Effect.Open][com.slopus.happy.cloudflow.Effect.Open] take the pages
 *   off ([CloudFlowDriver.takeLeave]).
 * - Pages that go some other way (an invite's sign-in step popped back to
 *   its Join screen, a link opened in their place, another account's
 *   stack) are the flow `dismissed` ([stackChanged]).
 */
internal class CloudFlowNavigator(
    private val driver: CloudFlowDriver,
    private val nav: NavHostController,
    /** Whether the account holds a live session ([CloudAccount.signedIn]): one that is over signs out as it is asked. */
    private val session: () -> Boolean,
) {
    /** The back stack entry the flow came on screen with (its id), and its destination. */
    var root by mutableStateOf<String?>(null)
        private set
    private var rootDestination = 0

    /** The page the flow is on. */
    var placed by mutableStateOf<CloudFlowPage?>(null)
        private set

    init {
        // A flow left on screen by a stack that is gone (another account's took its place): off screen.
        if (driver.shown) driver.send(Event.Dismissed)
    }

    /** [CloudRoute]'s page is on top: the flow comes on screen there, unless it is this page's already. */
    fun shown(entry: NavBackStackEntry) {
        if (root == entry.id && driver.shown) return
        root = entry.id
        rootDestination = entry.destination.id
        placed = CloudFlowPage.Servers
        // A session that is over signs out here: the welcome, not a list that would refuse.
        driver.open(session())
    }

    /** A kept waitlisted server's page is on top: the flow comes on screen there, as [server]'s. */
    fun shownKept(entry: NavBackStackEntry, server: CloudServer) {
        if (root == entry.id && driver.shown) return
        root = entry.id
        rootDestination = entry.destination.id
        placed = CloudFlowPage.Kept
        driver.openKept(server)
    }

    /** [CloudServerRoute]'s page is on top with nothing of the flow's to show (restored after the process went): it goes. */
    fun shownServer(entry: NavBackStackEntry) {
        if (driver.shown && placed == CloudFlowPage.Server) return
        if (nav.currentBackStackEntry?.id == entry.id) nav.popBackStack()
    }

    /** The flow changed, or the sign-in under way came to a new member's [profile]: the page under its screen. */
    fun follow(flow: CloudFlow, profile: Boolean) {
        val want = cloudFlowPage(flow.screen, placed, profile)
        if (want == null) return leave()
        if (want == placed || root == null) return
        // Before the stack changes: [stackChanged] hears of it inside the call.
        placed = want
        when (want) {
            CloudFlowPage.Server -> nav.navigate(CloudServerRoute) {
                popUpTo(rootDestination)
                launchSingleTop = true
            }
            // Back down to the list, or the welcome: the server's page goes, with whatever was opened over it.
            CloudFlowPage.Servers -> nav.popBackStack(rootDestination, inclusive = false)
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
     * `popBackStack` that changed it. The flow's pages gone from it by
     * anything but [follow] is the flow taken off screen (`dismissed`).
     */
    fun stackChanged() {
        if (root == null || !driver.shown) return
        if (holdsRoot() && (placed != CloudFlowPage.Server || holds { it.hasRoute<CloudServerRoute>() })) return
        root = null
        placed = null
        driver.send(Event.Dismissed)
    }

    /**
     * The account's sign-in landed. On the flow's welcome that is
     * `signedIn`; begun for an invite link, it goes back to the invite's
     * Join screen instead, which accepts it, and the welcome leaves with
     * its flow ([stackChanged]).
     */
    fun signedIn() {
        if (driver.flow.value.screen != Screen.SignedOut) return
        if (holds { it.hasRoute<CloudInviteRoute>() } && nav.popBackStack<CloudInviteRoute>(inclusive = false)) return
        driver.send(Event.SignedIn)
    }

    /** Back, on any of the flow's pages: the flow's to answer; over, with its pages still up, they go. */
    fun back() {
        if (driver.shown) return driver.send(Event.Back)
        driver.takeLeave()
        if (root != null) popPages() else nav.popBackStack()
    }

    /**
     * The account's session is over, found by something that isn't the
     * flow's (the name form's own check as the person types): the flow
     * begins again where it is, at its welcome.
     */
    fun sessionEnded() {
        if (driver.shown) driver.open(session())
    }
}

/**
 * The connect flow for this back stack ([nav]): the activity's driver,
 * which outlives every stack, and a navigator of [nav]'s own. Called once,
 * at the app's root, beside the NavHost.
 */
@Composable
internal fun rememberCloudFlow(graph: AppGraph, nav: NavHostController): CloudFlowHost? {
    val account = graph.cloudAccount ?: return null
    val network = graph.cloudFlowNetwork ?: return null
    val driver = viewModel<CloudFlowDriver> { CloudFlowDriver(network) }
    return rememberCloudFlow(driver, nav, account.signIn, account::signedIn)
}

/**
 * [driver]'s flow on [nav]: the back stack follows it, and it hears of the
 * back stack and of each of the account's sign-ins ([signIn], by its
 * number: one account's after another's is a new one, with no sign-out
 * seen between).
 */
@Composable
internal fun rememberCloudFlow(driver: CloudFlowDriver, nav: NavHostController, signIn: StateFlow<Long?>, signedIn: () -> Boolean): CloudFlowHost {
    val host = remember(driver, nav) { CloudFlowHost(driver, CloudFlowNavigator(driver, nav, signedIn)) }
    DisposableEffect(host) {
        val watch = NavController.OnDestinationChangedListener { _, _, _ -> host.navigator.stackChanged() }
        nav.addOnDestinationChangedListener(watch)
        onDispose { nav.removeOnDestinationChangedListener(watch) }
    }
    val flow by driver.flow.collectAsStateWithLifecycle()
    val entry by driver.entry.collectAsStateWithLifecycle()
    val profile = key(entry) { entry?.state?.collectAsStateWithLifecycle()?.value } is ServerSignInState.NeedsName
    LaunchedEffect(host, flow, profile) { host.navigator.follow(flow, profile) }
    LaunchedEffect(host) { signIn.collect { if (it != null) host.navigator.signedIn() } }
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
    BackHandler { cloud.navigator.back() }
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
    BackHandler { cloud.navigator.back() }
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
    BackHandler { cloud.navigator.back() }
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
        is Screen.Connecting -> look.joined = false
        is Screen.Failed, is Screen.Banned -> {
            look.waitlist = false
            look.joined = false
        }
        else -> Unit
    }
    // The server's own connection once it is kept on its waitlist; before, the account's with no ids.
    val kept = server?.origin?.let { origin -> accounts.firstOrNull { it.server == origin && it.waitlisted } }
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
    // The waitlist, asked again at once, every 5 s while shown and on coming back.
    if (screen is Screen.Reserved) PollWhileShown { driver.send(Event.Tick) }
    when {
        profile != null -> CloudProfile(graph, entry, profile, back)
        form != null -> CloudNameForm(graph, account, nav, cloud, screen, form, notes, ticket)
        server == null -> Unit
        screen is Screen.Banned -> CloudAccessScreen(ServerAccess.Banned, onCheck = {}, onBack = back)
        look.waitlist || screen is Screen.Reserved -> {
            val label by graph.cloudLastSignIn.label.collectAsStateWithLifecycle()
            val context = LocalContext.current
            CloudWaitlistScreen(
                waitlist = if (look.joined) CloudWaitlist.Joined else CloudWaitlist.Pending,
                // Who the list is of; a kept server has no list, and says the phone's last sign-in.
                email = if (screen.home != null) screen.home?.account?.email else label?.email,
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
                onRetry = {
                    // A kept server whose own session ended has no account's list to ask through: its sign-in, as any server's.
                    val ended = accounts.firstOrNull { it.server == server.origin && it.sessionEnded }.takeIf { screen.home == null }
                    val address = ended?.server
                    if (ended != null && address != null) nav.signInToServerAgain(graph, address, replacing = ended.id) else driver.send(Event.Retry)
                },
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
    var availability by remember { mutableStateOf<CloudName?>(null) }
    var checkFailed by remember { mutableStateOf(false) }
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
    LaunchedEffect(name) {
        availability = null
        checkFailed = false
        // Judged once the person pauses typing, not per keystroke.
        delay(CloudNames.CHECK_DELAY_MS)
        judged = name
        if (!CloudNames.valid(name)) return@LaunchedEffect
        availability = try {
            account.availability(name)
        } catch (e: CloudException) {
            if (e.reason == CloudException.Reason.SignInRequired) cloud.navigator.sessionEnded() else checkFailed = true
            null
        }
    }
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
