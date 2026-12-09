package com.slopus.happy.ui.connection

import android.os.SystemClock
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.ActivityResultLauncher
import androidx.browser.auth.AuthTabIntent
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavController
import androidx.navigation.NavDestination
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.toRoute
import com.slopus.happy.analytics.AnalyticsAccount
import com.slopus.happy.analytics.AnalyticsReasons
import com.slopus.happy.analytics.CloudJoinVia
import com.slopus.happy.analytics.OnboardingStep
import com.slopus.happy.analytics.OnboardingStepShown
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.PolicyDocument
import com.slopus.happy.connection.CloudAccount
import com.slopus.happy.connection.CloudAccountState
import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.CloudInviteLink
import com.slopus.happy.connection.CloudMe
import com.slopus.happy.connection.CloudInviteService
import com.slopus.happy.connection.inviteImage
import com.slopus.happy.connection.CloudName
import com.slopus.happy.connection.CloudProvider
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.GoogleSignIn
import com.slopus.happy.connection.EmailSignIn
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.ServerSignInFlow
import com.slopus.happy.connection.ServerSignInState
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.browser.openOutside
import com.slopus.happy.ui.connect.LocalAddFlow
import com.slopus.happy.ui.page
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.Serializable

/** Happy Cloud: the account's sign-in, then its servers. */
@Serializable data object CloudRoute

/**
 * Create your server, over Your servers; [first] when the account has none
 * yet, which comes in its place: back then goes where the sign-in began.
 */
/**
 * Create your server; the account's [first] when it has none. [waitlist]:
 * Happy Cloud's waitlist page in its place, picked from
 * [CloudAccount.serverWaitlist] before it shows, the same way from either.
 */
@Serializable data class CloudCreateRoute(val first: Boolean = false, val waitlist: Boolean = false)

/** An invite link's Join screen; its token waits in [CloudInvites], never in the route. */
@Serializable data object CloudInviteRoute

/** Continue with email: the address, then [CloudEmailCodeRoute] for the code mailed to it. */
@Serializable data object CloudEmailRoute

@Serializable data class CloudEmailCodeRoute(val email: String)

/**
 * Happy Cloud's way in, provided at the app's root: the first screen's
 * Start on Happy Cloud (the first screen is also the account menu's
 * Connect); null where the build has no Happy Cloud.
 */
val LocalCloudConnect: ProvidableCompositionLocal<(() -> Unit)?> = compositionLocalOf { null }

/**
 * Connecting to Happy Cloud: full screen, on the first screen's gradient.
 * Signed out, or the account's session over, it opens on a welcome whose Continue
 * starts the account's sign-in; signed in, on the account's servers.
 */
@Composable
fun rememberCloudConnect(graph: AppGraph, nav: NavHostController): (() -> Unit)? {
    val account = graph.cloudAccount ?: return null
    return remember(account, nav) {
        {
            // A session that is over signs out here: the + opens on the sign-in, not a picker that would refuse.
            account.signedIn()
            nav.navigate(CloudRoute) { launchSingleTop = true }
        }
    }
}

/**
 * `happy://cloud/servers` ([com.slopus.happy.ui.connect.DeepLink.CloudServers]):
 * Happy Cloud as the account menu's Connect opens it
 * ([rememberCloudConnect]). Signed in, the
 * account's servers; signed out, or with a session that is over, its
 * sign-in. Always a screen of its own, new: one already on the stack goes,
 * with whatever was opened over it, so the list is loaded now and has the
 * server just joined elsewhere. An invite's screen on the stack goes too,
 * and its consent with it ([CloudInviteHolder]): the person came for the
 * servers, and the sign-in step would otherwise hand them back to it.
 */
fun NavController.openCloudServers(account: CloudAccount) {
    account.signedIn()
    popBackStack<CloudInviteRoute>(inclusive = true)
    navigate(CloudRoute) { popUpTo<CloudRoute> { inclusive = true } }
}

/** Links open only a kept connection; a new one is chosen from Your servers. */
internal fun NavHostController.openNamedCloudServer(graph: AppGraph, name: String) {
    val origin = HappyCloud.base?.let { HappyCloud.serverOf(it, name)?.value }
    val existing = origin?.let { HappyCloud.connection(graph.agentConnections.accounts.value, it, graph.openAgentId.value) }
    when {
        existing == null -> graph.cloudAccount?.let { openCloudServers(it) }
        // The joined page immediately asks. If let in, it goes into onboarding without a tap.
        existing.waitlisted -> navigate(CloudWaitlistRoute(existing.id, closes = true)) { launchSingleTop = true }
        existing.waitlistNotice || existing.needsKeptCloudProfile ->
            continueCloudWaitlist(graph, existing)
        graph.openAgentId.value == existing.id -> popBackStack<HomeRoute>(inclusive = false)
        else -> graph.switchTo(existing.id)
    }
}

fun NavGraphBuilder.cloudRoutes(graph: AppGraph, nav: NavHostController) {
    val account = graph.cloudAccount ?: return
    page<CloudRoute> { Cloud(graph, account, nav) }
    page<CloudCreateRoute> { entry ->
        val route = entry.toRoute<CloudCreateRoute>()
        // The waitlist page tells its own ([CloudReserve]).
        if (!route.waitlist) CloudStepShown(graph, account, OnboardingStep.CreateServer)
        CloudCreate(graph, account, nav, route.first, route.waitlist)
    }
    page<CloudInviteRoute> { entry -> CloudInviteEntry(graph, account, nav, entry) }
    page<CloudEmailRoute> {
        CloudStepShown(graph, account, OnboardingStep.Email)
        CloudEmailStart(account, nav, graph.cloudLastSignIn.label.value?.email)
    }
    page<CloudEmailCodeRoute> { entry ->
        CloudStepShown(graph, account, OnboardingStep.EmailCode)
        CloudEmailCode(account, nav, entry.toRoute<CloudEmailCodeRoute>().email)
    }
    page<CloudMembersRoute> { entry -> CloudMembers(graph, nav, entry.toRoute<CloudMembersRoute>().connectionId) }
    page<CloudTeamsRoute> { entry -> CloudTeams(graph, nav, entry.toRoute<CloudTeamsRoute>().connectionId, entry) }
    page<CloudTeamRoute> { entry ->
        val route = entry.toRoute<CloudTeamRoute>()
        CloudTeam(graph, nav, route.connectionId, route.teamId, entry)
    }
    page<MemberProfileRoute> { entry -> MemberProfileEntry(graph, nav, entry.toRoute<MemberProfileRoute>()) }
    page<CloudInstructionsRoute> { entry -> CloudInstructions(graph, nav, entry.toRoute<CloudInstructionsRoute>().connectionId) }
    page<PolicyDocumentRoute> { entry ->
        val route = entry.toRoute<PolicyDocumentRoute>()
        PolicyDocument.of(route.document)?.let { PolicyDocumentPage(graph, nav, route.connectionId, it) }
    }
    cloudProviderRoutes(graph, nav)
    cloudComputeRoutes(graph, nav)
    cloudMetadataRoutes(graph, nav)
    cloudPushSettingsRoutes(graph, nav)
}

/**
 * Opens [server] from the account's list, or one just created: the
 * connection to it the phone has, else signs in to it with a token from
 * the account, no browser. An invite's server never comes this way: it is
 * added as the account that accepted it ([joinCloudServer]).
 */
fun NavHostController.openCloudServer(graph: AppGraph, server: CloudServer, created: Boolean = false) {
    val origin = server.origin ?: return
    val existing = HappyCloud.connection(graph.agentConnections.accounts.value, origin, graph.openAgentId.value)
    when {
        existing == null -> {
            // One just created was told by its `cloud_server_created`, not as a join.
            graph.startServerSignIn(origin, cloudId = server.id, cloudTitle = server.title, joinedVia = CloudJoinVia.SignIn.takeUnless { created })
            openServerSignIn()
        }
        existing.waitlistNotice || existing.needsKeptCloudProfile ->
            continueCloudWaitlist(graph, existing)
        existing.signInRequired -> {
            graph.startServerSignIn(origin, replacing = existing.id, cloudId = server.id, cloudTitle = server.title)
            openServerSignIn()
        }
        // Kept on the phone while it keeps its member waiting: its waitlist page.
        existing.waitlisted -> navigate(CloudWaitlistRoute(existing.id)) { launchSingleTop = true }
        // Already open: opening it changes nothing, so back to its home.
        graph.openAgentId.value == existing.id -> popBackStack(HomeRoute, inclusive = false)
        else -> graph.switchTo(existing.id)
    }
}

/**
 * The sign-in to a server from Happy Cloud, over the list; over where the
 * sign-in began when the first server's Create came in the list's place.
 */
internal fun NavController.openServerSignIn() {
    navigate(ServerSignInRoute) {
        if (cloudListed()) popUpTo(CloudRoute) else popUpTo<CloudCreateRoute> { inclusive = true }
        launchSingleTop = true
    }
}

/**
 * No server yet: Create your server in the list's place, never an empty
 * list (Steve), so its back goes where the sign-in began. Once: the list's
 * page, still drawn while it leaves, finds itself gone from the stack.
 */
internal fun NavController.createFirstServer(waitlist: Boolean = false) {
    if (!cloudListed()) return
    navigate(CloudCreateRoute(first = true, waitlist = waitlist)) { popUpTo<CloudRoute> { inclusive = true } }
}

private fun NavController.cloudListed(): Boolean = try {
    getBackStackEntry<CloudRoute>()
    true
} catch (_: IllegalArgumentException) {
    false
}

/**
 * `onboarding_step_viewed` for a Happy Cloud page, as the account's own
 * (no server): its sign-in's steps are a sign-in again after its session
 * ended, the rest where they began.
 */
@Composable
private fun CloudStepShown(graph: AppGraph, account: CloudAccount, step: OnboardingStep?) {
    val signingIn = step == OnboardingStep.SignIn || step == OnboardingStep.Email || step == OnboardingStep.EmailCode
    OnboardingStepShown(step, surface = { graph.signInSurface(again = signingIn && account.signsInAgain) }, account = { AnalyticsAccount.HappyCloud(null, null, null) })
}

@Composable
private fun Cloud(graph: AppGraph, account: CloudAccount, nav: NavHostController) {
    val state by account.state.collectAsStateWithLifecycle()
    val picker = viewModel { CloudServers(account) }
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
    LaunchedEffect(state) {
        if (state != CloudAccountState.SignedIn) return@LaunchedEffect
        // Signed in over an invite link: back to its Join screen, which accepts it if this sign-in was begun for it.
        if (nav.popBackStack<CloudInviteRoute>(inclusive = false)) return@LaunchedEffect
        // Who signed in, for "Signed in as", alongside the servers.
        picker.readAccount()
        picker.load()
        // Back from the browser, where an invite link may have added a server.
        serversOnReturn(graph.isForeground, account::servers).collect(picker::show)
    }
    // The waitlist or plain Create, picked as the list's + picks it ([CloudServers.waitlist]) before either shows.
    val none = state == CloudAccountState.SignedIn && picker.servers?.isEmpty() == true
    LaunchedEffect(none) { if (none) nav.createFirstServer(waitlist = picker.waitlist()) }
    var creating by remember { mutableStateOf<Job?>(null) }
    // Signed out, the welcome; signed in, Your servers once there is a list (or why there isn't): none is Create in its place.
    CloudStepShown(
        graph,
        account,
        when {
            state != CloudAccountState.SignedIn -> OnboardingStep.SignIn
            picker.failure != null || picker.servers?.isNotEmpty() == true -> OnboardingStep.Servers
            else -> null
        },
    )
    // A join from the list signs in here, without leaving it; what needs the person (a name, a failure) goes to the sign-in screen.
    val flow by graph.serverSignIn.collectAsStateWithLifecycle()
    val signIn = key(flow) { flow?.state?.collectAsStateWithLifecycle()?.value }
    LaunchedEffect(signIn) {
        val server = picker.joining ?: return@LaunchedEffect
        when (signIn) {
            is ServerSignInState.Done -> {
                val replacing = flow?.replacing
                flow?.let(graph::endServerSignIn)
                // New to the phone: a join, which ends where the server lands it.
                if (picker.opening != server && replacing == null) signIn.account.server?.let(com.slopus.happy.ui.gates.CloudOnboardingJoins::add)
                // Either way, one tap: into the server, as this account.
                picker.gaveUp(server)
                if (graph.openAgentId.value == signIn.account.id) nav.popBackStack(HomeRoute, inclusive = false) else graph.open(signIn.account.id)
            }
            is ServerSignInState.NeedsName, is ServerSignInState.Failed, is ServerSignInState.Ready, is ServerSignInState.InBrowser, is ServerSignInState.Restricted -> {
                picker.gaveUp(server)
                nav.navigate(ServerSignInRoute) { launchSingleTop = true }
            }
            is ServerSignInState.Checking, is ServerSignInState.Finishing, null -> Unit
        }
    }
    val signOut = {
        if (picker.joining == null) {
            picker.forget()
            account.signOut()
        }
    }
    // Back leaves the account for the welcome while signed in, then leaves Happy Cloud.
    BackHandler(enabled = state == CloudAccountState.SignedIn) { signOut() }
    // Scan QR code: the app's one scanner (the Add flow's), so what is read goes where any scanner's would (ScanRoute):
    // an invite opens over this list, as the link from anywhere does, and a computer's or a server's code its own flow.
    val add = LocalAddFlow.current
    CloudScreen(
        onScan = { add?.scan() },
        email = picker.email,
        remembered = remembered,
        onOpenServer = { server ->
            val origin = server.origin
            when {
                origin == null || picker.joining != null -> Unit
                else -> {
                    // Never a sign-in kept from before: a new one, as this account, in the old one's place.
                    val existing = HappyCloud.connection(accounts, origin, graph.openAgentId.value)
                    picker.open(server.id)
                    graph.startServerSignIn(origin, replacing = existing?.id, cloudId = server.id, cloudTitle = server.title)
                }
            }
        },
        state = state,
        // Empty only on the way to Create your server: the spinner until it shows.
        servers = picker.servers?.takeIf { it.isNotEmpty() },
        failure = picker.failure,
        here = accounts.filter { !it.signInRequired }.mapNotNull { it.server }.toSet(),
        joins = picker.joins,
        image = account::image,
        onOpenBrowser = openBrowser,
        onSignInWithGoogle = signInWithGoogle,
        onEmail = { nav.navigate(CloudEmailRoute) { launchSingleTop = true } },
        signInWithPassword = account::signInWithPassword,
        onReload = picker::load,
        onJoinServer = { server ->
            val origin = server.origin
            if (origin != null && picker.joining == null) {
                val existing = HappyCloud.connection(accounts, origin, graph.openAgentId.value)
                picker.join(server.id)
                graph.startServerSignIn(origin, replacing = existing?.takeIf { it.signInRequired }?.id, cloudId = server.id, cloudTitle = server.title)
            }
        },
        onSignOut = signOut,
        // The same screen an account with no server gets, by the same flag.
        onCreate = {
            if (picker.joining == null && creating?.isActive != true) creating = scope.launch {
                val waitlist = picker.waitlist()
                if (account.state.value == CloudAccountState.SignedIn) nav.navigate(CloudCreateRoute(waitlist = waitlist)) { launchSingleTop = true }
            }
        },
        onBack = { nav.popBackStack() },
    )
}

/**
 * The account's servers each time the app comes back to the foreground, not
 * the foreground it is in now: an invite is a link, accepted in the browser,
 * which adds its server there. One that fails to load is skipped.
 */
internal fun serversOnReturn(foreground: StateFlow<Boolean>, servers: suspend () -> List<CloudServer>): Flow<List<CloudServer>> =
    foreground.drop(1).filter { it }.mapNotNull {
        try {
            servers()
        } catch (_: CloudException) {
            null
        }
    }

/**
 * Whether Create is the waitlist's: [flag] once [read] (this showing's
 * `GET /v1/me`) has answered or failed, waited for at most [millis].
 * Slower is false: plain creation never blocks anyone.
 */
internal suspend fun waitlistWithin(read: Job?, flag: StateFlow<Boolean>, millis: Long = WAITLIST_READ_MILLIS): Boolean =
    withTimeoutOrNull(millis) {
        read?.join()
        flag.value
    } ?: false

/** How long Create waits for `GET /v1/me` before it is plain Create. */
internal const val WAITLIST_READ_MILLIS = 3_000L

/** The account's servers, loaded each time the list shows or the app comes back, and those joined from it. */
private class CloudServers(private val account: CloudAccount) : ViewModel() {
    var servers by mutableStateOf<List<CloudServer>?>(null)
        private set
    var failure by mutableStateOf<CloudException.Reason?>(null)
        private set
    val joins = mutableStateMapOf<String, CloudJoin>()
    /** The server being joined now, by id: one sign-in at a time. */
    val joining: String? get() = joins.entries.firstOrNull { it.value == CloudJoin.Joining }?.key
    /** The server being opened (signed in to again), by id, rather than joined. */
    var opening by mutableStateOf<String?>(null)
        private set
    /** Who is signed in (`GET /v1/me`): "Signed in as" its email. */
    var me by mutableStateOf<CloudMe?>(null)
        private set
    val email: String? get() = me?.email
    /** This showing's [readAccount], in flight or done. */
    private var accountRead: Job? = null

    /** Reads who signed in; null where that can't be read. */
    fun readAccount() {
        accountRead = viewModelScope.launch {
            me = try {
                account.me()
            } catch (_: CloudException) {
                null
            }
        }
    }

    /** Whether Create is the waitlist's, the same for no server and the list's +: this showing's read, never a stale one. */
    suspend fun waitlist(): Boolean = waitlistWithin(accountRead, account.serverWaitlist)

    fun load() {
        failure = null
        // Not the last account's list while this one's comes: an empty one would lead to Bootstrap.
        servers = null
        viewModelScope.launch {
            try {
                servers = account.servers()
            } catch (e: CloudException) {
                failure = e.reason
            }
        }
    }

    /** Loaded again on the app's return: the list stays as it is meanwhile. */
    fun show(servers: List<CloudServer>) {
        failure = null
        this.servers = servers
    }

    fun clear() {
        servers = null
    }

    fun join(id: String) {
        joins[id] = CloudJoin.Joining
    }

    fun open(id: String) {
        opening = id
        joins[id] = CloudJoin.Joining
    }

    fun gaveUp(id: String) {
        joins.remove(id)
        if (opening == id) opening = null
    }

    /** Signing out: the next account's joins are its own. */
    fun forget() {
        joins.clear()
        opening = null
        me = null
        accountRead = null
    }
}

/**
 * Create your server: the name asked once the person pauses, then Create,
 * which makes it, marks it created here with its picture (the one picked,
 * else its placeholder's still) for once its creator's profile is saved
 * ([com.slopus.happy.onboarding.CloudOnboardingMarks]), and signs in to it
 * as a join does: its onboarding then walks the creator through, ending in
 * the Chief of Staff.
 */
@Composable
private fun CloudCreate(graph: AppGraph, account: CloudAccount, nav: NavHostController, first: Boolean, waitlist: Boolean) {
    // While Happy Cloud keeps new servers on its waitlist: reserved there. Plain Create's server that comes back
    // waitlisted anyway is the same page, joined, in its sign-in ([openCloudServer], `ServerSignIn`).
    if (waitlist) return CloudReserve(graph, account, nav)
    var name by remember { mutableStateOf("") }
    var availability by remember { mutableStateOf<CloudName?>(null) }
    var busy by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<CloudException.Reason?>(null) }
    var failureMessage by remember { mutableStateOf<String?>(null) }
    // A new server's own placeholder, as desktop's: not its name, which is still being typed.
    val seed = rememberSaveable { java.util.UUID.randomUUID().toString() }
    var picked by remember { mutableStateOf<ByteArray?>(null) }
    val choose = rememberProfilePhotoPicker(onPicked = { picked = it }, onFailed = {})
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    // The name last judged: until typing pauses on it, neither its rules nor the check are said.
    var judged by remember { mutableStateOf("") }
    LaunchedEffect(name) {
        availability = null
        // Judged once the person pauses typing, not per keystroke.
        delay(CloudNames.CHECK_DELAY_MS)
        judged = name
        if (!CloudNames.valid(name)) return@LaunchedEffect
        availability = try {
            account.availability(name)
        } catch (e: CloudException) {
            if (e.reason == CloudException.Reason.SignInRequired) nav.backToCloud()
            null
        }
    }
    CloudCreateScreen(
        name = name,
        availability = availability,
        typing = name != judged,
        busy = busy,
        failure = failure,
        onName = { typed -> name = CloudNames.typed(typed); failure = null },
        onCreate = {
            busy = true
            scope.launch {
                try {
                    val server = AnalyticsReasons.creatingCloudServer { account.create(name) }
                    server.origin?.let { origin ->
                        graph.cloudOnboardingMarks.create(origin, picked ?: placeholderJpeg(context, seed))
                        // New to the phone, as a join is: its walk ends in a landing.
                        com.slopus.happy.ui.gates.CloudOnboardingJoins.add(origin)
                    }
                    nav.openCloudServer(graph, server, created = true)
                } catch (e: CancellationException) {
                    throw e
                } catch (e: CloudException) {
                    if (e.reason == CloudException.Reason.SignInRequired) nav.backToCloud()
                    failure = e.reason
                    failureMessage = e.error?.takeIf { e.reason == CloudException.Reason.Limit }
                    if (e.reason == CloudException.Reason.Taken) availability = CloudName.Taken
                } finally {
                    busy = false
                }
            }
        },
        onBack = { nav.popBackStack() },
        first = first,
        seed = seed,
        picture = rememberPhoto(picked),
        onChoosePicture = choose,
        failureMessage = failureMessage,
    )
}

/**
 * The waitlist in the first server's Create's place: Reserve and join
 * creates the server with the handle (`POST /v1/servers`), as Create does,
 * and signs in to it as [openCloudServer] would, but here, on this page
 * ([CloudReserveSignIn]): it spins, then turns joined in place once the
 * server answers with its waitlist, asked again while shown
 * ([PollWhileShown]). Joined, Pair my computer opens the start screen's
 * ([InstallDesktopRoute]) over it, whose back comes back here, still
 * signed in and still asking. Let in, the server opens; a name to give,
 * a ban or a failure goes on in the sign-in screen
 * ([openServerSignIn]), which takes the sign-in over. A create refused
 * because the account already has a server says the service's own
 * sentence over the top.
 */
@Composable
private fun CloudReserve(graph: AppGraph, account: CloudAccount, nav: NavHostController) {
    var handle by rememberSaveable { mutableStateOf("") }
    var availability by remember { mutableStateOf<CloudName?>(null) }
    var checkFailed by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }
    val label by graph.cloudLastSignIn.label.collectAsStateWithLifecycle()
    val seed = rememberSaveable { java.util.UUID.randomUUID().toString() }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val signIn = viewModel { CloudReserveSignIn(graph) }
    val flow = signIn.flow
    // The account's until the server keeps it on its waitlist; then that server's connection.
    OnboardingStepShown(
        OnboardingStep.Waitlist,
        surface = { graph.signInSurface() },
        account = { signIn.flow?.keptWaitlistId?.let(graph::analyticsAccount) ?: AnalyticsAccount.HappyCloud(null, null, null) },
    )
    val state = key(flow) { flow?.state?.collectAsStateWithLifecycle()?.value }
    // On the waitlist: joined, and kept so through the let-in that follows, until the server opens.
    if ((state as? ServerSignInState.Restricted)?.access == com.slopus.happy.connection.ServerAccess.Waitlisted) signIn.joined = true
    val joined = signIn.joined
    LaunchedEffect(state) {
        when (state) {
            null, is ServerSignInState.Checking, is ServerSignInState.Finishing -> Unit
            is ServerSignInState.Restricted -> if (state.access != com.slopus.happy.connection.ServerAccess.Waitlisted) signIn.handOff(nav)
            // Let in, already a member: its home, where its onboarding takes over.
            is ServerSignInState.Done -> {
                state.account.server?.let(com.slopus.happy.ui.gates.CloudOnboardingJoins::add)
                graph.open(state.account.id)
            }
            // A name to give, a ban or a failure: the sign-in screen's.
            else -> signIn.handOff(nav)
        }
    }
    if (state is ServerSignInState.Restricted) PollWhileShown { flow?.recheck() }
    // The name last judged: until typing pauses on it, neither its rules nor the check are said.
    var judged by remember { mutableStateOf("") }
    LaunchedEffect(handle) {
        availability = null
        checkFailed = false
        // Judged once the person pauses typing, not per keystroke.
        delay(CloudNames.CHECK_DELAY_MS)
        judged = handle
        if (!CloudNames.valid(handle)) return@LaunchedEffect
        availability = try {
            account.availability(handle)
        } catch (e: CloudException) {
            if (e.reason == CloudException.Reason.SignInRequired) nav.backToCloud() else checkFailed = true
            null
        }
    }
    // Reserved: the handle is the server's now, whoever runs its sign-in.
    val reserving = signIn.started
    CloudWaitlistScreen(
        waitlist = if (joined) CloudWaitlist.Joined else CloudWaitlist.Pending,
        email = label?.email,
        handle = handle,
        // Reserved, the handle is no longer asked about.
        availability = if (reserving) CloudName.Available else availability,
        typing = !reserving && handle != judged,
        checkFailed = !reserving && checkFailed,
        onHandle = { typed -> if (!reserving) handle = CloudNames.typed(typed); failed = false },
        joining = busy || (reserving && !joined),
        failed = failed,
        onJoin = join@{
            if (busy || reserving) return@join
            busy = true
            failed = false
            scope.launch {
                try {
                    val server = account.create(handle)
                    server.origin?.let { origin ->
                        graph.cloudOnboardingMarks.create(origin, placeholderJpeg(context, seed))
                        com.slopus.happy.ui.gates.CloudOnboardingJoins.add(origin)
                        CloudWaitlistReservations.add(origin)
                        signIn.start(origin, server)
                    }
                } catch (e: CancellationException) {
                    throw e
                } catch (e: CloudException) {
                    when (e.reason) {
                        CloudException.Reason.SignInRequired -> nav.backToCloud()
                        // Taken meanwhile: the check says so, under the field.
                        CloudException.Reason.Taken -> availability = CloudName.Taken
                        else -> {
                            message = e.error?.takeIf { e.reason == CloudException.Reason.Limit }
                            failed = true
                        }
                    }
                } finally {
                    busy = false
                }
            }
        },
        onCloseFailure = { failed = false },
        onOpen = { openOutside(context, it) },
        onBack = { nav.popBackStack() },
        // The start screen's Pair my computer, over this page: its back comes back here.
        onPair = { nav.navigate(com.slopus.happy.ui.start.InstallDesktopRoute) },
        message = message,
        connected = rememberUsableConnection(graph),
    )
}

/** Whether the phone has a usable connection: a Happy CLI account, or an agent connection its server lets in. */
@Composable
internal fun rememberUsableConnection(graph: AppGraph): Boolean {
    val agents by graph.agentConnections.accounts.collectAsStateWithLifecycle()
    val registry by graph.accountStore.registry.collectAsStateWithLifecycle()
    return registry.entries.isNotEmpty() || agents.any { it.access == com.slopus.happy.connection.ServerAccess.Active }
}

/**
 * The sign-in to the server just reserved, run on the waitlist page itself
 * and kept by its back stack entry: popping the page ends it, unless the
 * sign-in screen took it over first ([handOff]).
 */
private class CloudReserveSignIn(private val graph: AppGraph) : ViewModel() {
    var flow by mutableStateOf<ServerSignInFlow?>(null)
        private set

    /** The server is reserved and its sign-in begun. */
    var started by mutableStateOf(false)
        private set

    /** The server answered with its waitlist: joined, through the let-in that follows. */
    var joined by mutableStateOf(false)

    /** Signs in to [server], just created at [origin], as [openCloudServer] does a server new to the phone. */
    fun start(origin: String, server: CloudServer) {
        graph.startServerSignIn(origin, cloudId = server.id, cloudTitle = server.title)
        flow = graph.serverSignIn.value
        started = true
    }

    /** The sign-in goes on in its own screen, which ends it from there. */
    fun handOff(nav: NavHostController) {
        if (flow == null) return
        flow = null
        nav.openServerSignIn()
    }

    override fun onCleared() {
        flow?.let(graph::endServerSignIn)
    }
}

/**
 * Servers reserved on the waitlist page since the app started, by origin:
 * their sign-in shows that page ([CloudWaitlistScreen]) rather than its
 * own, joined while the server keeps its creator on its waitlist.
 */
object CloudWaitlistReservations {
    private val servers = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()

    fun add(server: String) {
        servers += server
    }

    operator fun contains(server: String?): Boolean = server != null && server in servers
}

/**
 * The account's session over while creating: back to Happy Cloud, whose
 * welcome signs in again; the list, or in the first server's Create's
 * place when that came instead of it.
 */
internal fun NavController.backToCloud() {
    if (!popBackStack(CloudRoute, inclusive = false)) navigate(CloudRoute) { popUpTo<CloudCreateRoute> { inclusive = true } }
}

/** [seed]'s placeholder as a still JPEG, the picture a server made without one is given. */
private suspend fun placeholderJpeg(context: android.content.Context, seed: String): ByteArray? {
    val pixels = com.slopus.happy.ui.components.avatar.AvatarPlaceholderImages.MAX_PIXELS
    val image = com.slopus.happy.ui.components.avatar.AvatarPlaceholderImages.load(context, com.slopus.happy.ui.components.avatar.AvatarPlaceholder.index(seed), pixels) ?: return null
    return kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Default) {
        java.io.ByteArrayOutputStream().also { image.asAndroidBitmap().compress(android.graphics.Bitmap.CompressFormat.JPEG, 85, it) }.toByteArray()
    }
}

/**
 * The open invite's flow, kept by the invite screen's back stack entry
 * across the sign-in step it may open; a newer link's replaces it.
 *
 * It is told of the back stack as it changes ([destinationChanged], from
 * the app's root: [CloudInviteWatch]), since the screen itself is not on
 * top while its sign-in step is, and acts there and then, before any
 * animation (contract v2 §2):
 * - a newer link waiting ([CloudInvites]) takes the screen, and the old
 *   flow ends with whatever it was doing;
 * - the entry gone from the stack (Back, joined, anything that pops it)
 *   ends the flow: nothing of it runs on, and no consent stands;
 * - the top no longer one of the sign-in step's screens ([signInStep])
 *   tells the flow the step was left ([CloudInviteFlow.signInStepLeft]).
 *
 * It keeps no hold of the navigation itself, which is the activity's and
 * is made anew with it: only which entry is its own.
 */
internal class CloudInviteHolder(private val service: CloudInviteService) : ViewModel() {
    var flow by mutableStateOf<CloudInviteFlow?>(null)
        private set
    private var scope: CoroutineScope? = null
    /** This screen's back stack entry and its destination, by id: both outlive the activity. */
    private var entryId: String? = null
    private var destinationId = 0

    /** Whether the flow has ended ([close]) with no newer link's in its place. */
    val closed: Boolean get() = scope == null

    /** [entry] is this screen's: from here on the back stack's changes are its to hear ([CloudInvites.screen]). */
    fun attach(entry: NavBackStackEntry) {
        entryId = entry.id
        destinationId = entry.destination.id
        CloudInvites.screen = this
    }

    /** [nav]'s back stack changed and [destination] is on top: called inside the `navigate` or `popBackStack` that changed it. */
    fun destinationChanged(nav: NavController, destination: NavDestination) {
        val id = entryId ?: return
        // Asked by the destination's id, which reads the stack itself; the lookup by route type reads `currentBackStack`, which a listener sees a step behind.
        val held = try {
            nav.getBackStackEntry(destinationId).id == id
        } catch (_: IllegalArgumentException) {
            false
        }
        if (!held) return close()
        take()
        if (!destination.signInStep) flow?.signInStepLeft()
    }

    /** The link waiting for this screen, if any, becomes the one it shows. */
    fun take() {
        CloudInvites.take()?.let(::open)
    }

    fun open(invite: CloudInviteLink) {
        close()
        val next = CoroutineScope(viewModelScope.coroutineContext + Job(viewModelScope.coroutineContext[Job]))
        scope = next
        flow = CloudInviteFlow(invite, service, next)
    }

    /** Ends the flow where it is: its calls are dropped unanswered and its consent with them. What it showed stays, for the screen to leave with. */
    fun close() {
        flow?.close()
        scope?.cancel()
        scope = null
    }

    override fun onCleared() {
        if (CloudInvites.screen === this) CloudInvites.screen = null
        close()
    }
}

/**
 * Tells the invite screen of [nav]'s back stack as it changes
 * ([CloudInviteHolder.destinationChanged]), from the app's root, where
 * [nav] is made: a listener there is on the navigation from its first
 * moment, again each time the activity is made anew, whatever is on top.
 * An invite's consent ends with the screen that carried it, not when
 * something is next drawn (contract v2 §2).
 */
@Composable
fun CloudInviteWatch(nav: NavController) {
    DisposableEffect(nav) {
        val watch = NavController.OnDestinationChangedListener { controller, destination, _ -> CloudInvites.screen?.destinationChanged(controller, destination) }
        nav.addOnDestinationChangedListener(watch)
        onDispose { nav.removeOnDestinationChangedListener(watch) }
    }
}

/** The screens of the account's sign-in step: its welcome and providers, and Continue with email's two. */
private val NavDestination.signInStep: Boolean
    get() = hasRoute<CloudRoute>() || hasRoute<CloudEmailRoute>() || hasRoute<CloudEmailCodeRoute>()

/**
 * Adds and opens the server an invite was just accepted for, as the
 * account that accepted it ([signIn]) and nobody else (contract v2 §1):
 * always with a server token of that account's own, through the sign-in
 * that tells people apart ([com.slopus.happy.connection.AgentConnections.addServer]).
 * A connection already on the phone is reused only when it is that
 * member's on that server; one for the same server that is another
 * member's, or signed out, is neither opened in its place nor replaced.
 * A failure there is the server sign-in's to try again, never the accept.
 */
internal fun NavHostController.joinCloudServer(graph: AppGraph, server: CloudServer, signIn: Long) {
    val origin = server.origin ?: return
    graph.startServerSignIn(origin, cloudId = server.id, cloudSignIn = signIn, cloudTitle = server.title, joinedVia = CloudJoinVia.InviteLink)
    navigate(ServerSignInRoute) { popUpTo(CloudRoute); launchSingleTop = true }
}

/**
 * The invite screen's holder, [entry]'s own: it takes the link waiting for
 * the screen ([CloudInvites]), now and whenever a newer one comes, and
 * hears of the back stack from here on ([CloudInviteHolder.attach]). With
 * no link to show (restored after the process went, and the token with it)
 * the screen leaves.
 */
@Composable
internal fun rememberCloudInviteHolder(service: CloudInviteService, nav: NavController, entry: NavBackStackEntry): CloudInviteHolder {
    val holder = viewModel { CloudInviteHolder(service) }
    val incoming by CloudInvites.pending.collectAsStateWithLifecycle()
    DisposableEffect(holder, entry.id) {
        holder.attach(entry)
        onDispose {}
    }
    LaunchedEffect(incoming) {
        holder.take()
        if (holder.flow == null) nav.popBackStack()
    }
    return holder
}

@Composable
private fun CloudInviteEntry(graph: AppGraph, account: CloudAccount, nav: NavHostController, entry: NavBackStackEntry) {
    val holder = rememberCloudInviteHolder(account, nav, entry)
    // A session that is over signs out here, so Join asks for the sign-in rather than failing.
    LaunchedEffect(Unit) { account.signedIn() }
    val flow = holder.flow ?: return
    val state by account.state.collectAsStateWithLifecycle()
    val step = flow.step
    LaunchedEffect(step) {
        val joined = step as? CloudInviteStep.Joined ?: return@LaunchedEffect
        nav.popBackStack<CloudInviteRoute>(inclusive = true)
        nav.joinCloudServer(graph, joined.server, joined.signIn)
    }
    val signIn = { nav.navigate(CloudRoute) { launchSingleTop = true } }
    CloudInviteScreen(
        step = step,
        signedIn = state == CloudAccountState.SignedIn,
        image = { url -> inviteImage(url) ?: account.image(url) },
        onJoin = { flow.join(signIn) },
        onRetry = flow::load,
        onOtherAccount = {
            account.signOut()
            flow.signInAgain(signIn)
        },
        onBack = { nav.popBackStack() },
        failureClosed = flow.failureClosed,
        onCloseFailure = flow::closeFailure,
    )
}

/**
 * Continue with email's first step: Send code mails one to the address and
 * opens its code step. A 429 holds Send code for its `Retry-After`.
 */
@Composable
private fun CloudEmailStart(account: CloudAccount, nav: NavHostController, remembered: String? = null) {
    // The last sign-in's email, filled in; Forget on the welcome drops it.
    var email by rememberSaveable { mutableStateOf(remembered.orEmpty()) }
    var busy by remember { mutableStateOf(false) }
    var outcome by remember { mutableStateOf<EmailSignIn?>(null) }
    var waitUntil by rememberSaveable { mutableLongStateOf(0L) }
    val wait = secondsUntil(waitUntil)
    val scope = rememberCoroutineScope()
    CloudEmailScreen(
        email = email,
        busy = busy,
        outcome = outcome,
        wait = wait,
        onEmail = { email = it; outcome = null },
        onSend = {
            val address = email.trim()
            busy = true
            outcome = null
            scope.launch {
                try {
                    when (val answer = account.startEmail(address)) {
                        EmailSignIn.Sent -> nav.navigate(CloudEmailCodeRoute(address)) { launchSingleTop = true }
                        else -> {
                            if (answer is EmailSignIn.RateLimited) waitUntil = SystemClock.elapsedRealtime() + answer.seconds * 1000
                            outcome = answer
                        }
                    }
                } finally {
                    busy = false
                }
            }
        },
        onBack = { nav.popBackStack() },
        onDismiss = { outcome = null },
    )
}

/**
 * Continue with email's code step, for [email]: the code is checked as its
 * sixth digit comes, typed or arriving whole in the field (the keyboard's
 * clipboard suggestion, Paste, autofill: [CloudEmail.entered]), and the
 * account is signed in as with a password, back to Happy Cloud's servers;
 * a wrong code is cleared. The clipboard is never read here. Resend waits
 * a minute after each code, and a 429 holds Verify and Resend for its
 * `Retry-After`. What an answer says is over the top of the screen until
 * it is closed, or the person types or presses again.
 */
@Composable
private fun CloudEmailCode(account: CloudAccount, nav: NavHostController, email: String) {
    var code by rememberSaveable { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var outcome by remember { mutableStateOf<EmailSignIn?>(null) }
    // The first code was sent on the way here.
    var resendUntil by rememberSaveable { mutableLongStateOf(SystemClock.elapsedRealtime() + CloudEmail.RESEND_SECONDS * 1000) }
    var waitUntil by rememberSaveable { mutableLongStateOf(0L) }
    val wait = secondsUntil(waitUntil)
    val resendWait = secondsUntil(resendUntil)
    val scope = rememberCoroutineScope()
    fun ask(call: suspend () -> EmailSignIn) {
        busy = true
        outcome = null
        scope.launch {
            try {
                when (val answer = call()) {
                    EmailSignIn.SignedIn -> nav.popBackStack(CloudRoute, inclusive = false)
                    else -> {
                        when (answer) {
                            is EmailSignIn.RateLimited -> waitUntil = SystemClock.elapsedRealtime() + answer.seconds * 1000
                            EmailSignIn.Sent -> resendUntil = SystemClock.elapsedRealtime() + CloudEmail.RESEND_SECONDS * 1000
                            // Cleared for the next try, the keyboard still up.
                            EmailSignIn.InvalidCode -> code = ""
                            else -> Unit
                        }
                        outcome = answer
                    }
                }
            } finally {
                busy = false
            }
        }
    }
    val verify = { if (!busy && wait <= 0 && code.length == CloudEmail.CODE_LENGTH) ask { account.verifyEmail(email, code) } }
    CloudEmailCodeScreen(
        email = email,
        code = code,
        busy = busy,
        outcome = outcome,
        wait = wait,
        resendWait = resendWait,
        onCode = onCode@{ entered ->
            if (busy) return@onCode
            // A sixth digit, or another whole code arriving over the one there.
            val complete = entered.length == CloudEmail.CODE_LENGTH && entered != code
            code = entered
            // Typing again puts away what the last try said.
            outcome = null
            // The sixth digit, typed or arriving with the rest, checks it: nothing more to press.
            if (complete) verify()
        },
        onVerify = verify,
        onResend = { ask { account.startEmail(email) } },
        onChangeEmail = { nav.popBackStack() },
        onBack = { nav.popBackStack() },
        onDismiss = { outcome = null },
    )
}

/** Whole seconds left until [until] (elapsed realtime), counting down each second; 0 once it is past. */
@Composable
private fun secondsUntil(until: Long): Long {
    fun left() = ((until - SystemClock.elapsedRealtime() + 999) / 1000).coerceAtLeast(0)
    var seconds by remember(until) { mutableLongStateOf(left()) }
    LaunchedEffect(until) {
        while (seconds > 0) {
            // To the next whole second left.
            delay((until - SystemClock.elapsedRealtime()).mod(1000L).takeIf { it > 0 } ?: 1000L)
            seconds = left()
        }
    }
    return seconds
}

/**
 * Back in the app with the account's browser sign-in still out: given up
 * ([CloudAccount.browserGivenUp]), so the welcome's spinner clears. A
 * closed Custom Tab says nothing, but its redirect (MainActivity's new
 * intent) and the Auth Tab's result both come before the resume: still in
 * the browser on resume is a tab closed, or the app back, with no answer.
 */
@Composable
internal fun CloudBrowserReturn(account: CloudAccount) {
    LifecycleResumeEffect(account) {
        account.browserGivenUp()
        onPauseOrDispose {}
    }
}

/** Server names as typed: lower case, only what a name may hold, at most 32. */
internal object CloudNames {
    private val rule = Regex("^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$")

    fun typed(text: String): String = text.lowercase().filter { it in 'a'..'z' || it in '0'..'9' || it == '-' }.take(32)

    /** 3 to 32 of them, not starting or ending with a dash: the accounts service's rule. */
    fun valid(name: String): Boolean = rule.matches(name)

    /** How long typing pauses before a name is judged: its rules and whether it is free, as desktop's. */
    const val CHECK_DELAY_MS = 800L
}

/**
 * The account's sign-in in the app, never the external browser: an Auth Tab,
 * ephemeral (no cookie of the browser's comes in, so after Back signs out
 * the next sign-in can pick another GitHub account), which hands the
 * `happy://` redirect straight back to [launcher]. A browser without Auth
 * Tab opens it as a Custom Tab, whose redirect comes through MainActivity as
 * any sign-in's does. False when no browser here could open it.
 */
internal fun openAuthTab(context: android.content.Context, launcher: ActivityResultLauncher<android.content.Intent>, url: String, dark: Boolean): Boolean {
    val intent = AuthTabIntent.Builder()
        .setEphemeralBrowsingEnabled(true)
        .setColorScheme(if (dark) CustomTabsIntent.COLOR_SCHEME_DARK else CustomTabsIntent.COLOR_SCHEME_LIGHT)
        .build()
    return try {
        intent.launch(launcher, android.net.Uri.parse(url), ServerSignInFlow.REDIRECT_SCHEME)
        true
    } catch (_: android.content.ActivityNotFoundException) {
        android.widget.Toast.makeText(context, R.string.team_server_no_browser, android.widget.Toast.LENGTH_LONG).show()
        false
    }
}
