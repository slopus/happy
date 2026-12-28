package com.slopus.happy.ui.connection

import com.slopus.happy.connection.nameFromEmail
import com.slopus.happy.connection.newIdempotencyKey

import android.os.SystemClock
import androidx.activity.result.ActivityResultLauncher
import androidx.browser.auth.AuthTabIntent
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.compose.currentStateAsState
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
import com.slopus.happy.analytics.Analytics
import com.slopus.happy.analytics.AnalyticsAccount
import com.slopus.happy.analytics.CloudJoinVia
import com.slopus.happy.analytics.OnboardingStep
import com.slopus.happy.analytics.OnboardingStepShown
import com.slopus.happy.analytics.metric
import com.slopus.happy.AppGraph
import com.slopus.happy.ui.start.InstallDesktopNeutralRoute
import com.slopus.happy.ui.start.WelcomeSignInRoute
import com.slopus.happy.ui.start.welcomeScan
import com.slopus.happy.R
import com.slopus.happy.agent.PolicyDocument
import com.slopus.happy.connection.CloudAccount
import com.slopus.happy.connection.CloudAccountState
import com.slopus.happy.connection.CloudInviteLink
import com.slopus.happy.connection.CloudLastSignIn
import com.slopus.happy.connection.CloudInviteService
import com.slopus.happy.connection.inviteImage
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.CloudOnboardingChat
import com.slopus.happy.connection.OnboardingChatApi
import com.slopus.happy.connection.OnboardingChatException
import com.slopus.happy.connection.EmailSignIn
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.ServerSignInFlow
import com.slopus.happy.connection.SignInSteps
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.page
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.compose.runtime.key
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import com.slopus.happy.cloudflow.Event
import com.slopus.happy.cloudflow.Form
import com.slopus.happy.cloudflow.Problem
import com.slopus.happy.cloudflow.Screen
import com.slopus.happy.cloudflow.form
import com.slopus.happy.cloudflow.onlyChats
import com.slopus.happy.cloudflow.waits
import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.CloudName
import com.slopus.happy.connection.CloudProvider
import com.slopus.happy.connection.GoogleSignIn
import com.slopus.happy.connection.ServerAccess
import com.slopus.happy.connection.ServerAuthException
import com.slopus.happy.connection.ServerSignInState
import com.slopus.happy.ui.browser.openOutside
import com.slopus.happy.ui.settings.rememberLast
import com.slopus.happy.analytics.AnalyticsReasons
import com.slopus.happy.cloudflow.Access
import com.slopus.happy.cloudflow.Effect
import com.slopus.happy.cloudflow.Flow
import com.slopus.happy.cloudflow.Home
import com.slopus.happy.cloudflow.Result
import com.slopus.happy.onboarding.Event as OnboardingEvent
import com.slopus.happy.onboarding.Screen as OnboardingScreen
import com.slopus.happy.cloudflow.Ticket
import com.slopus.happy.cloudflow.step
import com.slopus.happy.connection.OAuthCredential
import com.slopus.happy.connection.OAuthGrant
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull

/** Happy Cloud: the account's sign-in, then its servers, all of it its connect flow's screen ([CloudFlowPage]). */
@Serializable data object CloudRoute

/**
 * Can't access a computer? on the computer screen: Happy set up on this
 * phone alone ([CloudSetup]). The one route by which an account with no
 * servers makes one here; Your servers ([CloudRoute]) never does.
 */
@Serializable data object CloudSetupRoute

/** An invite link's Join screen; its token waits in [CloudInvites], never in the route. */
@Serializable data object CloudInviteRoute

/** Continue with email: the address, then [CloudEmailCodeRoute] for the code mailed to it. */
@Serializable data object CloudEmailRoute

@Serializable data class CloudEmailCodeRoute(val email: String, val fromWelcome: Boolean = false)

/** An earlier build's name form page, kept so its saved back stacks restore: it gives way to [CloudRoute]. Never change it. */
@Serializable data class CloudCreateRoute(val first: Boolean = false, val waitlist: Boolean = false)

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
        { nav.navigate(CloudRoute) { launchSingleTop = true } }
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
    page<CloudRoute> {
        val consent = rememberSaveable {
            val previous = nav.previousBackStackEntry?.destination
            previous?.hasRoute<CloudInviteRoute>() == true || previous?.hasRoute<ServerSignInRoute>() == true &&
                graph.serverSignIn.value?.state?.value is ServerSignInState.AccountRequired
        }
        CloudFlowPage(graph, account, nav, onBack = { nav.popBackStack() }, consent = consent)
    }
    page<CloudSetupRoute> { CloudFlowPage(graph, account, nav, onBack = { nav.popBackStack() }, setup = true) }
    page<WelcomeSignInRoute> { WelcomeSignIn(graph, account, nav) }
    cloudCreateRedirect(nav)
    page<PhoneSignInRoute> { entry -> PhoneSignInEntry(graph, nav, entry) }
    page<ComputerSignInRoute> { entry -> ComputerSignInEntry(graph, nav, entry) }
    page<CloudInviteRoute> { entry -> CloudInviteEntry(graph, account, nav, entry) }
    page<CloudEmailRoute> {
        CloudStepShown(graph, account, OnboardingStep.Email)
        val fromWelcome = rememberSaveable {
            val from = nav.previousBackStackEntry?.destination
            from?.hasRoute<com.slopus.happy.ui.StartRoute>() == true || from?.hasRoute<ConnectRoute>() == true ||
                from?.hasRoute<WelcomeSignInRoute>() == true
        }
        CloudEmailStart(account, nav, graph.cloudLastSignIn.label.value?.email, fromWelcome)
    }
    page<CloudEmailCodeRoute> { entry ->
        CloudStepShown(graph, account, OnboardingStep.EmailCode)
        val code = entry.toRoute<CloudEmailCodeRoute>()
        CloudEmailCode(account, nav, code.email, code.fromWelcome)
    }
    page<CloudMembersRoute> { entry -> com.slopus.happy.ui.shares.SettingsPageShare("members") { CloudMembers(graph, nav, entry.toRoute<CloudMembersRoute>().connectionId) } }
    page<CloudTeamsRoute> { entry -> CloudTeams(graph, nav, entry.toRoute<CloudTeamsRoute>().connectionId, entry) }
    page<CloudTeamRoute> { entry ->
        val route = entry.toRoute<CloudTeamRoute>()
        CloudTeam(graph, nav, route.connectionId, route.teamId, entry)
    }
    page<MemberProfileRoute> { entry -> MemberProfileEntry(graph, nav, entry.toRoute<MemberProfileRoute>()) }
    page<CloudInstructionsRoute> { entry -> com.slopus.happy.ui.shares.SettingsPageShare("instructions") { CloudInstructions(graph, nav, entry.toRoute<CloudInstructionsRoute>().connectionId) } }
    page<PolicyDocumentRoute> { entry ->
        val route = entry.toRoute<PolicyDocumentRoute>()
        PolicyDocument.of(route.document)?.let { PolicyDocumentPage(graph, nav, route.connectionId, it) }
    }
    cloudProviderRoutes(graph, nav)
    cloudComputeRoutes(graph, nav)
    cloudMetadataRoutes(graph, nav)
    cloudPushSettingsRoutes(graph, nav)
}

/** [CloudCreateRoute] gives way to [CloudRoute] each time it resumes on top. */
internal fun NavGraphBuilder.cloudCreateRedirect(nav: NavController) = page<CloudCreateRoute> { entry ->
    LifecycleResumeEffect(entry.id) {
        if (nav.currentBackStackEntry?.id == entry.id) nav.navigate(CloudRoute) { popUpTo(entry.destination.id) { inclusive = true }; launchSingleTop = true }
        onPauseOrDispose {}
    }
}

/**
 * `onboarding_step_viewed` for a Happy Cloud page, as the account's own
 * (no server): its sign-in's steps are a sign-in again after its session
 * ended, the rest where they began.
 */
@Composable
internal fun CloudStepShown(graph: AppGraph, account: CloudAccount, step: OnboardingStep?) {
    val signingIn = step == OnboardingStep.SignIn || step == OnboardingStep.Email || step == OnboardingStep.EmailCode
    OnboardingStepShown(step, surface = { graph.signInSurface(again = signingIn && account.signsInAgain) }, account = { AnalyticsAccount.HappyCloud(null, null, null) })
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
    graph.startServerSignIn(origin, cloudId = server.id, cloudSignIn = signIn, cloudTitle = server.shownTitle(graph.string(R.string.cloud_server_private_title)), joinedVia = CloudJoinVia.InviteLink)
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
    val signIn = { account.leavePicker(); nav.navigate(CloudRoute) { launchSingleTop = true } }
    OnboardingStepShown(OnboardingStep.Invite, surface = { graph.signInSurface() }, account = { AnalyticsAccount.HappyCloud(null, null, null) })
    CloudInviteScreen(
        step = step,
        signedIn = state == CloudAccountState.SignedIn,
        image = { url -> inviteImage(url) ?: account.image(url) },
        onJoin = { flow.join(signIn) },
        onRetry = flow::load,
        onOtherAccount = {
            account.leavePicker()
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
private fun CloudEmailStart(account: CloudAccount, nav: NavHostController, remembered: String?, fromWelcome: Boolean) {
    // The last sign-in's email, filled in; Forget on the welcome drops it.
    var email by rememberSaveable { mutableStateOf(remembered.orEmpty()) }
    var busy by remember { mutableStateOf(false) }
    var outcome by remember { mutableStateOf<EmailSignIn?>(null) }
    var waitUntil by rememberSaveable { mutableLongStateOf(0L) }
    val wait = secondsUntil(waitUntil)
    val scope = rememberCoroutineScope()
    CloudEmailScreen(
        fromWelcome = fromWelcome,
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
                        EmailSignIn.Sent -> nav.navigate(CloudEmailCodeRoute(address, fromWelcome)) { launchSingleTop = true }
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

/** Send code starts the first attempt. Leaving the code step ends it, even on system Back. */
private class EmailAttempt(private val account: CloudAccount) : ViewModel() {
    private var waiting = true

    suspend fun verify(email: String, code: String): EmailSignIn {
        val retry = !waiting
        waiting = false
        return try {
            account.verifyEmail(email, code, retry)
        } catch (e: CancellationException) {
            account.cancelEmail()
            throw e
        }
    }

    override fun onCleared() {
        if (waiting) account.cancelEmail()
    }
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
private fun CloudEmailCode(account: CloudAccount, nav: NavHostController, email: String, fromWelcome: Boolean) {
    val attempt = viewModel { EmailAttempt(account) }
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
                    // Return to whichever page started email (Cloud's servers, an invite's sign-in or the assigned root).
                    EmailSignIn.SignedIn -> nav.popBackStack(CloudEmailRoute, inclusive = true)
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
    val verify = { if (!busy && wait <= 0 && code.length == CloudEmail.CODE_LENGTH) ask { attempt.verify(email, code) } }
    CloudEmailCodeScreen(
        fromWelcome = fromWelcome,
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
        onResend = { ask { account.startEmail(email, resend = true) } },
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

// The connect flow (com.slopus.happy.cloudflow) as this app holds it: a pass is a server's grant from the answer that let the account in.
typealias CloudPass = Pair<OAuthGrant, OAuthCredential>
typealias CloudHome = Home<CloudServer, Unit>
typealias CloudFlowScreen = Screen<CloudServer, NewServer, Unit>

/** A name as typed on the name form, and the picture the server it makes is given. */
data class NewServer(val name: String, val picture: (suspend () -> ByteArray?)? = null)

/**
 * An answer as the flow reads it ([result]), and what the screen may say of it: why connecting failed ([reason]), why the API
 * refused ([cloud], [sentence]); [quiet] for a refusal with nothing to say (the onboarding chat off: the name form simply comes).
 */
class CloudAnswer(
    val result: Result<CloudServer, CloudPass, Unit>,
    val reason: ServerAuthException.Reason? = null,
    val cloud: CloudException.Reason? = null,
    val sentence: String? = null,
    val quiet: Boolean = false,
)

/** The flow's effects, each one call; [open] is false when the server is the one open already. */
interface CloudFlowNetwork {
    suspend fun load(): CloudAnswer
    /** [key] is this create's idempotency key, made as it started ([CloudFlowDriver]) and sent on every retry of it. */
    suspend fun create(name: String, form: Form, picture: (suspend () -> ByteArray?)?, key: String): CloudAnswer

    /** A temporary server for the onboarding chat ([Effect.CreateChat]) under [key], as [create]'s; without the chat, refused quietly, so the name form comes. */
    suspend fun createChat(key: String): CloudAnswer = CloudAnswer(Result.Rejected(Problem.Refused), quiet = true)
    suspend fun ask(server: CloudServer): CloudAnswer
    fun enter(server: CloudServer, pass: CloudPass): SignInSteps
    suspend fun keep(server: CloudServer, pass: CloudPass): CloudAnswer
    fun open(server: CloudServer): Boolean
    fun signOut()
}

/** On screen: neither closed nor over. */
val Screen<*, *, *>.shown: Boolean get() = this !is Screen.Closed && this !is Screen.Entered

/**
 * Holds the [flow], gives [step] every tap and answer ([send]) and runs its effects; each ticketed one is answered
 * once, within [limit], after the step that asked ([step] drops an answer nobody waits for). Outlives a rotation.
 */
class CloudFlowDriver(
    internal val network: CloudFlowNetwork,
    private val limit: Long = 30_000,
    private val scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.Main),
    home: CloudHome? = null,
    /** The onboarding chat couldn't be started for now (offline, no answer): told instead of showing the name form, which is for a service that has no chat. */
    private val onChatUnreached: (() -> Unit)? = null,
) : ViewModel() {
    private val grouped = home != null
    val flow = MutableStateFlow<Flow<CloudServer, NewServer, Unit>>(home?.let { Flow(Screen.List(it, null), 0) } ?: Flow.start)

    /** The answer that last moved the screen, while that screen stays: what it may say. */
    val note = MutableStateFlow<CloudAnswer?>(null)

    /** The device's sign-in under way ([Effect.Enter]). */
    val entry = MutableStateFlow<SignInSteps?>(null)
    private var entering: Job? = null

    /** [Effect.Open] found the server open already: its home is under the flow's page. */
    var openedHere = false
        private set

    /** One event, a tap or an answer ([answer]): the only way the flow changes. */
    fun send(event: Event<CloudServer, NewServer, CloudPass, Unit>, answer: CloudAnswer? = null) {
        val before = flow.value
        val (after, effects) = step(before, event)
        if (onChatUnreached != null && before.screen is Screen.CreatingChat && after.screen is Screen.Naming && answer?.cloud == CloudException.Reason.Unreachable) return onChatUnreached()
        // At the boundary of a grouped action the directory owns every reload. Letting the single-account
        // load run here could create a chat just because the last server disappeared while going Back.
        if (grouped && (after.screen is Screen.List || after.screen == Screen.SignedOut)) {
            flow.value = step(after, Event.Dismissed).first
            endEntry()
            return
        }
        if (answer != null && before.screen.waits == (event as Event.Answer).t) note.value = answer else if (after.screen != before.screen) note.value = null
        flow.value = after
        effects.forEach(::perform)
        // Left before the device was in, or in: its sign-in ends.
        if (after.screen !is Screen.Entering) endEntry()
    }

    private fun perform(effect: Effect<CloudServer, NewServer, CloudPass>) {
        when (effect) {
            is Effect.Load -> ticketed(effect.t) { network.load() }
            // A create the person asked for starts here: its idempotency key, the same for every retry within it.
            is Effect.Create -> (flow.value.screen.form ?: Form.Create).let { form ->
                val key = newIdempotencyKey()
                ticketed(effect.t) { network.create(effect.name.name, form, effect.name.picture, key) }
            }
            is Effect.CreateChat -> newIdempotencyKey().let { key -> ticketed(effect.t) { network.createChat(key) } }
            is Effect.Ask -> ticketed(effect.t) { network.ask(effect.server) }
            is Effect.Keep -> ticketed(effect.t) { network.keep(effect.server, effect.pass) }
            is Effect.Enter -> enter(effect.t, network.enter(effect.server, effect.pass))
            is Effect.Open -> openedHere = !network.open(effect.server)
            Effect.SignOut -> network.signOut()
            Effect.Close -> Unit
        }
    }

    private fun ticketed(t: Ticket, work: suspend () -> CloudAnswer) {
        scope.launch {
            val asked = async {
                runCatching { work() }.getOrElse { if (it is CancellationException) throw it else CloudAnswer(Result.Failed, ServerAuthException.Reason.Unreachable, CloudException.Reason.Unreachable) }
            }
            val answer = withTimeoutOrNull(limit) { asked.await() } ?: CloudAnswer(Result.Failed, ServerAuthException.Reason.TimedOut, CloudException.Reason.Unreachable)
            asked.cancel()
            send(Event.Answer(t, answer.result), answer)
        }
    }

    /** [sign]'s end, or [Result.Failed] after [limit]; a new member's own time on their profile isn't counted. */
    private fun enter(t: Ticket, sign: SignInSteps) {
        entry.value = sign
        entering = scope.launch {
            val ended = { it: ServerSignInState -> it is ServerSignInState.Done || it is ServerSignInState.Failed }
            var end = withTimeoutOrNull(limit) { sign.state.first { ended(it) || it is ServerSignInState.NeedsName } }
            if (end is ServerSignInState.NeedsName) end = sign.state.first(ended)
            val answer = when (end) {
                is ServerSignInState.Done -> CloudAnswer(Result.Ready)
                is ServerSignInState.Failed -> CloudAnswer(Result.Failed, end.reason)
                else -> CloudAnswer(Result.Failed, ServerAuthException.Reason.TimedOut)
            }
            send(Event.Answer(t, answer.result), answer)
        }
    }

    private fun endEntry() {
        entering?.cancel()
        entry.value?.close()
        entry.value = null
    }

    public override fun onCleared() {
        endEntry()
        scope.cancel()
    }
}

/** The connect flow's effects against Happy Cloud and its servers. */
internal class AppCloudFlowNetwork(
    private val graph: AppGraph,
    private val account: CloudAccount,
    private val context: android.content.Context,
    val signIn: Long,
    val owner: com.slopus.happy.connection.CloudProfile,
) : CloudFlowNetwork {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    /** The app's switcher, from the page on screen now ([CloudFlowPage]): the server opens dissolving in from this page. */
    var switcher: com.slopus.happy.ui.AccountSwitcher? = null

    /** Servers made here: `cloud_server_created` told them, so their sign-in is no join. */
    private val made = mutableSetOf<String>()

    /** The last sign-in [enter] began, and whether it is the server's join, for [open]. */
    private var entered: Pair<ServerSignInFlow, Boolean>? = null

    /** Connections signed in to while their server's chat went on ([joinForChat]): Complete's sign-in is still their join. */
    private val chatJoined = mutableSetOf<String>()

    /** Servers, by origin, whose onboarding chat was just completed on screen here: they open from the chat ([com.slopus.happy.onboarding.OnboardingFlow.chatted]). */
    private val chatted = mutableSetOf<String>()

    /**
     * Signs this phone in to [server] while its onboarding chat goes on, so the chat's setup steps can be done
     * there ([CloudSetupSteps]): the sign-in Complete makes, kept without opening the server. Answers its
     * connection, or null where there is none yet: the server isn't letting the person in, or asks for a
     * profile, which Complete's own sign-in then asks.
     */
    suspend fun joinForChat(server: CloudServer): String? {
        val address = server.origin ?: server.url
        fun here() = graph.agentConnections.accounts.value.firstOrNull { it.server == address && it.membership == owner.membership(server.id) }?.takeIf { !it.waitlisted && !it.signInRequired }
        here()?.let { return it.id }
        val admitted = ask(server).result as? Result.Admitted ?: return null
        if (admitted.access != Access.Active) return null
        graph.cloudOnboardingMarks.keepTitle(address, server.shownTitle(graph.string(R.string.cloud_server_private_title)))
        val flow = ServerSignInFlow(
            scope, graph.agentConnections, graph.serverAuth, keepOnboarding = graph.cloudOnboardingMarks::keepOnboarding,
            surface = graph.signInSurface(), joinedVia = CloudJoinVia.SignIn.takeUnless { address in made },
        )
        flow.startWith(address) { admitted.pass }
        suspend fun ended() = withTimeoutOrNull(30_000) {
            flow.state.first { it is ServerSignInState.Done || it is ServerSignInState.Failed || it is ServerSignInState.NeedsName && !it.saving }
        }
        var end = ended()
        // A new member with no name on this server (an email-only account has none): never a stop. The profile is saved
        // with the name the account has, else one made from the email, and the person can change it in Settings.
        (end as? ServerSignInState.NeedsName)?.takeIf { !it.failed }?.let { asking ->
            val name = asking.suggested?.trim()?.takeIf { it.isNotEmpty() }
                ?: nameFromEmail(asking.email ?: owner.me.email)
            if (name != null) {
                flow.submitName(name)
                end = ended()
            }
        }
        val done = end as? ServerSignInState.Done
        if (done == null) {
            flow.close()
            return null
        }
        chatJoined += done.account.id
        return done.account.id
    }

    private val expired = CloudAnswer(Result.Expired, ServerAuthException.Reason.SignInRequired, CloudException.Reason.SignInRequired)

    private val chatCalls = CloudOnboardingChat(account, graph.onboardingContext::header, signIn)

    /** The onboarding chat's calls; the server its Complete names was made here, so its sign-in is no join. */
    val chat: OnboardingChatApi = object : OnboardingChatApi by chatCalls {
        override suspend fun complete(server: String): CloudServer = chatCalls.complete(server).also { named -> named.origin?.let { made += it } }
    }

    /** The chat on screen is over, by its Complete here or on another device: [named] opens from it. */
    fun chatOver(named: CloudServer) {
        named.origin?.let { chatted += it }
    }

    override suspend fun createChat(key: String): CloudAnswer = try {
        CloudAnswer(Result.Created(chat.create(key)))
    } catch (e: OnboardingChatException) {
        // The chat off: the name form, with nothing to say.
        CloudAnswer(Result.Rejected(Problem.Refused), quiet = e.reason == OnboardingChatException.Reason.Unavailable)
    } catch (e: CloudException) {
        when (e.reason) {
            CloudException.Reason.SignInRequired -> expired
            CloudException.Reason.Limit -> CloudAnswer(Result.Rejected(Problem.Refused), cloud = e.reason, sentence = e.error)
            else -> CloudAnswer(Result.Failed, cloud = e.reason)
        }
    }

    override suspend fun load(): CloudAnswer = try {
        CloudAnswer(Result.Home(account.home(owner)))
    } catch (e: CloudException) {
        if (e.reason == CloudException.Reason.SignInRequired) expired else CloudAnswer(Result.Failed, cloud = e.reason)
    }

    override suspend fun create(name: String, form: Form, picture: (suspend () -> ByteArray?)?, key: String): CloudAnswer = try {
        // Reserved on the waitlist, it is told once it lets its creator in; made outright, now.
        val server = if (form == Form.Create) AnalyticsReasons.creatingCloudServer { account.create(name, key, signIn) } else account.create(name, key, signIn)
        server.origin?.let { origin ->
            made += origin
            // Its picture, for once its creator's profile is saved.
            graph.cloudOnboardingMarks.create(origin, picture?.invoke())
        }
        CloudAnswer(Result.Created(server))
    } catch (e: CloudException) {
        when (e.reason) {
            CloudException.Reason.SignInRequired -> expired
            CloudException.Reason.Taken -> CloudAnswer(Result.Rejected(Problem.Taken), cloud = e.reason)
            // The API's own refusal, in its own words where it said any.
            CloudException.Reason.Limit, CloudException.Reason.Invalid -> CloudAnswer(Result.Rejected(Problem.Refused), cloud = e.reason, sentence = e.error)
            else -> CloudAnswer(Result.Failed, cloud = e.reason)
        }
    }

    override suspend fun ask(server: CloudServer): CloudAnswer = try {
        val origin = HappyCloud.originOf(server.origin ?: server.url) ?: throw ServerAuthException(ServerAuthException.Reason.InvalidAddress)
        val pass = account.serverToken(origin, server.id, signIn)
        val access = graph.serverAuth.access(origin, pass.first.access.value)
        CloudAnswer(Result.Admitted(if (access == ServerAccess.Active) Access.Active else if (access == ServerAccess.Waitlisted) Access.Waitlisted else Access.Banned, pass))
    } catch (e: ServerAuthException) {
        if (e.reason == ServerAuthException.Reason.SignInRequired) expired else CloudAnswer(Result.Failed, e.reason)
    }

    override suspend fun keep(server: CloudServer, pass: CloudPass): CloudAnswer {
        val origin = HappyCloud.originOf(server.origin ?: server.url) ?: return CloudAnswer(Result.Failed, ServerAuthException.Reason.InvalidAddress)
        graph.cloudOnboardingMarks.keepTitle(origin.value, server.shownTitle(graph.string(R.string.cloud_server_private_title)))
        // Nothing replaced: a waitlisted sign-in already here is taken over, anyone else's stays.
        graph.agentConnections.keepServer(origin, pass.second, pass.first.access, HappyCloud.handle(origin.value) ?: origin.host, admission = ServerAccess.Waitlisted)
        return CloudAnswer(Result.Ready)
    }

    override fun enter(server: CloudServer, pass: CloudPass): SignInSteps {
        val address = server.origin ?: server.url
        val existing = graph.agentConnections.accounts.value.firstOrNull { it.server == address && it.membership == owner.membership(server.id) }
        // Kept on its waitlist here: this sign-in takes that connection over, and is the server's join.
        val waited = existing?.takeIf { it.waitlisted }
        graph.cloudOnboardingMarks.keepTitle(address, server.shownTitle(graph.string(R.string.cloud_server_private_title)))
        val flow = ServerSignInFlow(
            scope, graph.agentConnections, graph.serverAuth, waited?.id, waited?.instanceId, keepOnboarding = graph.cloudOnboardingMarks::keepOnboarding,
            surface = graph.signInSurface(), joinedVia = CloudJoinVia.SignIn.takeUnless { address in made },
        )
        // Signed in to while it chatted: this sign-in is still the server's join.
        entered = flow to (existing == null || waited != null || chatJoined.remove(existing.id))
        flow.startWith(address) { pass }
        return flow
    }

    override fun open(server: CloudServer): Boolean {
        val (flow, joined) = entered ?: return false
        val done = flow.state.value as? ServerSignInState.Done ?: return false
        entered = null
        // From the chat: home under the chat's gradient from its first frame until the Chief of Staff is there.
        val fromChat = chatted.remove(server.origin ?: server.url)
        if (joined || done.profiled || fromChat) graph.agentSessions.session(done.account.id)?.onboarding?.send(OnboardingEvent.Opened(joined, done.profiled, chatted = fromChat))
        // The server kept: a picture that didn't go up is said, and can be added later.
        if (done.photoFailed) android.widget.Toast.makeText(context, R.string.cloud_profile_photo_failed, android.widget.Toast.LENGTH_LONG).show()
        val id = done.account.id
        if (graph.openAgentId.value == id) return false
        val switcher = switcher ?: run { graph.open(id); return true }
        // Held on this page until the first step is in place, or nothing is left to walk, or the server has landed the
        // person in their Chief of Staff: never home, never the cover, never a slide between.
        switcher.fromCloud(id) { graph.agentSessions.session(id)?.onboarding?.flow?.first { !it.covered && it.screen !is OnboardingScreen.Landing } }
        return true
    }

    override fun signOut() {
        // A session that ended on its own is signed out already, and says so on the welcome.
        if (account.signIn.value == signIn) account.leavePicker()
    }
}

/** The list under [this] screen, and the server it is of; null where it has none. */
private fun CloudFlowScreen.parts(): Pair<CloudHome?, CloudServer?> = when (this) {
    is Screen.List -> home to null
    is Screen.Naming -> home to null
    is Screen.Creating -> home to null
    is Screen.CreatingChat -> home to null
    is Screen.Chatting -> home to server
    is Screen.Connecting -> home to server
    is Screen.Entering -> home to server
    is Screen.Keeping -> home to server
    is Screen.Failed -> home to server
    is Screen.Reserved -> home to server
    is Screen.Banned -> home to server
    else -> null to null
}

/**
 * Whether Create your server's form is what the page shows for [screen],
 * [held] saying whether it was for the one before (iOS's 0e742d98e): from
 * the name sent until the server is open it stays, spinning, never a
 * Connecting page. A connect that failed gives way to Connecting's Try
 * again for good, since the field again could make a second server.
 */
internal fun createFormShows(screen: CloudFlowScreen, held: Boolean): Boolean = when (screen) {
    is Screen.Naming, is Screen.Creating -> screen.form == Form.Create
    is Screen.Connecting -> held && screen.home?.waitlist != true
    is Screen.Keeping -> held && screen.home?.waitlist != true
    is Screen.Entering -> held && screen.home?.waitlist != true
    else -> false
}

/** One action at a time, retained across rotation and scoped to the page that owns the directory. */
private class DirectoryAction : ViewModel(), androidx.lifecycle.ViewModelStoreOwner {
    // The setup host and chat retain an API scoped to one sign-in. Release both on return to the list.
    override val viewModelStore = androidx.lifecycle.ViewModelStore()
    var driver by mutableStateOf<CloudFlowDriver?>(null)
        private set

    /** [CloudSetup] couldn't read the account or start its chat: why, until Try again. */
    var failed by mutableStateOf<CloudException.Reason?>(null)

    fun start(network: AppCloudFlowNetwork, home: CloudHome, server: CloudServer?, onChatUnreached: (() -> Unit)? = null) {
        if (driver != null) return
        driver = CloudFlowDriver(network, home = home, onChatUnreached = onChatUnreached).also {
            it.send(if (server == null) Event.CreateTapped else Event.ServerTapped(server))
        }
    }

    fun finish() {
        viewModelStore.clear()
        driver?.onCleared()
        driver = null
    }

    override fun onCleared() = finish()
}

/**
 * The same directory on splash, Add server and Cloud. Pending consent uses
 * the account picker alone, and [setup] ([CloudSetupRoute]) sets up a server
 * for the account rather than list them.
 */
@Composable
internal fun CloudFlowPage(
    graph: AppGraph,
    account: CloudAccount,
    nav: NavHostController,
    onBack: (() -> Unit)?,
    consent: Boolean = false,
    setup: Boolean = false,
) {
    val ready by account.ready.collectAsStateWithLifecycle()
    val locked by account.locked.collectAsStateWithLifecycle()
    if (!ready || locked) {
        val scope = rememberCoroutineScope()
        CloudFrame(
            title = stringResource(if (locked) R.string.account_unlock_failed_title else R.string.cloud_accounts),
            onBack = onBack,
            body = if (locked) stringResource(R.string.account_unlock_failed_body) else null,
            primary = if (locked) CloudAction(stringResource(R.string.common_retry), { scope.launch { account.restore() } }) else null,
            // Where the directory's title is, which comes next.
            pinActions = !locked,
            raised = !locked,
        ) { if (!ready) Spinner() }
        return
    }
    val action = viewModel { DirectoryAction() }
    val driver = action.driver
    val signIn by account.signIn.collectAsStateWithLifecycle()
    if (driver == null) {
        if (setup) CloudSetup(graph, account, nav, action, onBack)
        else DirectoryPage(graph, account, nav, action, onBack, onChosen = if (consent) ({ nav.popBackStack() }) else null)
        return
    }
    androidx.compose.runtime.CompositionLocalProvider(androidx.lifecycle.viewmodel.compose.LocalViewModelStoreOwner provides action) {
        // Left, the setup's page goes too, and with it the action: staying, it would start another server. Its session over, it asks for the sign-in again.
        ServerActionPage(graph, account, nav, driver, signIn, onLeft = { if (setup && account.hasValidSession()) onBack?.invoke() else action.finish() })
    }
}

@Composable
private fun ServerActionPage(graph: AppGraph, account: CloudAccount, nav: NavHostController, driver: CloudFlowDriver, signIn: Long?, onLeft: () -> Unit) {
    val network = driver.network as AppCloudFlowNetwork
    val switcher = com.slopus.happy.ui.LocalAccountSwitcher.current
    SideEffect { network.switcher = switcher }
    val flow by driver.flow.collectAsStateWithLifecycle()
    val note by driver.note.collectAsStateWithLifecycle()
    LifecycleResumeEffect(driver) {
        driver.send(Event.Tick)
        onPauseOrDispose {}
    }
    LaunchedEffect(flow.screen, signIn) {
        if (flow.screen is Screen.Entered) {
            if (driver.openedHere) nav.popBackStack<HomeRoute>(inclusive = false)
        } else if (!flow.screen.shown || account.signIn.value != network.signIn) onLeft()
    }
    val shown = rememberLast(flow.screen.takeIf { it.shown }) ?: return
    val back = { driver.send(Event.Back) }
    BackHandler(enabled = flow.screen.shown, onBack = back)
    val screen = shown
    val (home, server) = screen.parts()
    val entering by driver.entry.collectAsStateWithLifecycle()
    val profile = key(entering) { entering?.state?.collectAsStateWithLifecycle()?.value } as? ServerSignInState.NeedsName
    // A server opening from its row spins there; from the name form, on the form's page; from the chat, on Connecting's.
    var fromList by rememberSaveable { mutableStateOf(true) }
    if (screen.form != null || screen is Screen.Chatting) fromList = false else if (server == null) fromList = true
    // A server made from Create opens on Create's form, spinning; once a profile was asked for, no longer.
    var formHeld by rememberSaveable { mutableStateOf(false) }
    val holdsForm = profile == null && createFormShows(screen, formHeld)
    if (formHeld != holdsForm) formHeld = holdsForm
    // The chat's page stays through its server opening after Complete, Complete spinning: nothing shows between
    // the chat and where the server lands the person (their Chief of Staff).
    var chatted by rememberSaveable { mutableStateOf<String?>(null) }
    if (screen is Screen.Chatting) chatted = screen.server.id else if (server == null) chatted = null
    val chatting = server?.takeIf { screen is Screen.Chatting || it.id == chatted && profile == null && (screen is Screen.Connecting || screen is Screen.Entering) }
    // The chat tells its own arrival, with the face its first read has.
    if (chatting == null) CloudStepShown(graph, account, OnboardingStep.Waitlist.takeIf { screen is Screen.Reserved })
    when {
        profile != null && screen is Screen.Entering -> CloudProfile(graph, driver.entry.value, profile, back)
        // The temporary server on its way: the chat's page already, the agent about to speak.
        screen is Screen.CreatingChat -> OnboardingChatScreen(OnboardingChatState(), onSend = {}, onPick = {}, onComplete = {}, onRetry = {}, onBack = back, canGoBack = !screen.home.onlyChats)
        chatting != null -> {
            val steps = rememberCloudSetupSteps(graph, nav, chatting) { network.joinForChat(chatting) }
            // Once per opening: the chat's own sign-in to its server would make it another account's.
            val surface = rememberSaveable { graph.signInSurface() }
            OnboardingChatPage(
                api = network.chat,
                membership = network.owner.membership(chatting.id),
                server = chatting,
                onCompleted = { named ->
                    network.chatOver(named)
                    driver.send(Event.ChatCompleted(named))
                },
                onBack = back,
                canGoBack = home?.onlyChats == false && screen is Screen.Chatting,
                // The flow's Back would sign out of an account with nothing but this chat: closed instead, and opened again it is the chat.
                onLeave = { driver.send(Event.Dismissed) },
                steps = steps,
                surface = surface,
                onRead = { avatar ->
                    OnboardingStepShown(
                        OnboardingStep.Interview, surface = { surface }, account = { AnalyticsAccount.HappyCloud(null, null, null) }, avatar = avatar?.metric(),
                    )
                },
            )
        }
        screen.form != null || holdsForm -> CloudNameForm(graph, account, nav, driver, screen, home, note)
        server == null -> Spinner()
        screen is Screen.Banned -> CloudAccessScreen(ServerAccess.Banned, onCheck = {}, onBack = back)
        // Reserved, and on its way there from the form: the waitlist page, spinning, then joined in place.
        screen is Screen.Reserved || !fromList && home?.waitlist == true && (screen is Screen.Connecting || screen is Screen.Keeping) -> {
            // Joined: asked again at once, every 5 s while shown and on coming back.
            if (screen is Screen.Reserved) PollWhileShown { driver.send(Event.Tick) }
            CloudWaitlistJoined(graph, nav, server.name, joining = screen !is Screen.Reserved, onBack = back)
        }
        // Each wait its own Connecting: what the last one said is not this one's.
        else -> key(screen.waits) {
            val failed = if (screen is Screen.Failed) note?.reason ?: ServerAuthException.Reason.Unreachable else null
            CloudConnectingScreen("@${server.name}", failed, onRetry = { driver.send(Event.Retry) }, onBack = back)
        }
    }
}

private class ProviderActions(val browser: (CloudProvider) -> Unit, val google: () -> Unit, val email: () -> Unit)

/** The same provider callbacks for normal Cloud sign-in and the welcome's. */
@Composable
private fun providerActions(graph: AppGraph, account: CloudAccount, nav: NavHostController): ProviderActions {
    val context = LocalContext.current
    val dark = com.slopus.happy.ui.theme.HappyTheme.colors.dark
    // Back from the Auth Tab with the redirect; a cancel puts the welcome back as it was, every button ready again.
    val authTab = rememberLauncherForActivityResult(AuthTabIntent.AuthenticateUserResultContract()) { result ->
        if (result.resultCode == AuthTabIntent.RESULT_OK) result.resultUri?.let { graph.oauthCallback(it.toString()) }
        account.browserGivenUp()
    }
    fun openBrowser(provider: CloudProvider, continuingGoogle: Boolean = false) {
        if (!openAuthTab(context, authTab, account.browserUrl(provider, continuingGoogle), dark)) account.browserGivenUp()
    }
    CloudBrowserReturn(account)
    // Google's own sheet; with no Google account or Play services here, Google's sign-in in the Auth Tab instead.
    val google = remember { GoogleSignIn() }
    val scope = rememberCoroutineScope()
    return ProviderActions(
        browser = { openBrowser(it) },
        google = { scope.launch { if (!account.signInWithGoogle { nonce -> google.credential(context, nonce) }) openBrowser(CloudProvider.Google, continuingGoogle = true) } },
        email = { nav.navigate(CloudEmailRoute) { launchSingleTop = true } },
    )
}

/**
 * The sign-in after the intro ([WelcomeSignInRoute]), to a Happy account and
 * optional: Continue without an account opens the computer screen. Nothing
 * here makes, picks or joins a server.
 *
 * Signed in, the way it was made spins while the account's servers are
 * read: with none, the computer screen; with any, or where they can't be
 * read, Your servers, which has its own retry. Either takes this page's
 * place, the intro still under it.
 */
@Composable
internal fun WelcomeSignIn(graph: AppGraph, account: CloudAccount, nav: NavHostController) {
    val state by account.state.collectAsStateWithLifecycle()
    val remembered by graph.cloudLastSignIn.label.collectAsStateWithLifecycle()
    val actions = providerActions(graph, account, nav)
    val signedIn = state == CloudAccountState.SignedIn
    CloudStepShown(graph, account, OnboardingStep.SignIn.takeUnless { signedIn })
    OnceSignedIn(account, signedIn) { next -> nav.navigate(next) { popUpTo<WelcomeSignInRoute> { inclusive = true } } }
    AccountScreen(
        state, actions.browser, actions.google, actions.email,
        onBack = { nav.popBackStack() }, remembered = remembered,
        entering = if (signedIn) account.signInMethod ?: CloudLastSignIn.Method.Email else null,
        onSkip = {
            Analytics.control(com.slopus.happy.analytics.Control.Skip)
            nav.navigate(InstallDesktopNeutralRoute) { launchSingleTop = true }
        },
    )
}

/**
 * The first screen of [com.slopus.happy.analytics.WelcomeVariant.LoginFirst],
 * signed out ([LoginScreen]): the sign-in of [WelcomeSignIn], going on to the
 * same places, with this screen kept under them. [onAsked] as a way in is
 * pressed, [onLeft] once what it led to covers this screen: the intro takes
 * its place there, so Back never asks a signed-in person to sign in, nor
 * sends them on again.
 */
@Composable
internal fun WelcomeLogin(
    graph: AppGraph,
    account: CloudAccount,
    nav: NavHostController,
    scanning: Boolean,
    onAsked: () -> Unit,
    onLeft: () -> Unit,
    onScan: () -> Unit,
    onSetUpServer: () -> Unit,
    onClose: (() -> Unit)?,
) {
    val state by account.state.collectAsStateWithLifecycle()
    val remembered by graph.cloudLastSignIn.label.collectAsStateWithLifecycle()
    val actions = providerActions(graph, account, nav)
    val signedIn = state == CloudAccountState.SignedIn
    var gone by rememberSaveable { mutableStateOf(false) }
    OnceSignedIn(account, signedIn && !gone) { next ->
        nav.navigate(next) { launchSingleTop = true }
        gone = true
    }
    // Started only: still in view under the page coming in. Covered, or back on top before it was, this screen is over.
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val shown by lifecycle.currentStateAsState()
    LaunchedEffect(gone, shown) { if (gone && lifecycle.currentState != Lifecycle.State.STARTED) onLeft() }
    LoginScreen(
        state, scanning,
        onSignIn = { onAsked(); actions.browser(it) },
        onSignInWithGoogle = { onAsked(); actions.google() },
        onEmail = { onAsked(); actions.email() },
        onScan = onScan, onSetUpServer = onSetUpServer, remembered = remembered,
        entering = if (signedIn) account.signInMethod ?: CloudLastSignIn.Method.Email else null,
        onClose = onClose,
    )
}

/** Signed in, on the page still on top: [go] to the computer screen with no servers, else to Your servers. */
@Composable
private fun OnceSignedIn(account: CloudAccount, signedIn: Boolean, go: (next: Any) -> Unit) {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(lifecycle, signedIn) {
        if (signedIn) lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            go(if (account.hasNoServers()) InstallDesktopNeutralRoute else CloudRoute)
        }
    }
}

/** The open sign-in's account as it is saved here. */
private val CloudAccount.current: com.slopus.happy.connection.CloudProfile? get() = selected?.let { me -> profiles.value.firstOrNull { it.me.id == me.id } }

/** Whether the account just signed in has no servers; false where that can't be told. */
private suspend fun CloudAccount.hasNoServers(): Boolean {
    val owner = current ?: return false
    return try {
        withTimeoutOrNull(30_000) { home(owner) }?.servers?.isEmpty() == true
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        false
    }
}

/**
 * [CloudSetupRoute] until its server's own page. Signed out, the sign-in
 * (Happy Cloud's first slide still, the carousel was seen), which stays,
 * its way in spinning, until what comes next is known: nothing shows
 * between the two. An account with no servers, or none but a chat left
 * open, then gets the onboarding chat ([DirectoryAction]); the name form
 * is only for one the service gives no chat. An account that has servers
 * opens Your servers. Signed in already, the same without the sign-in;
 * several accounts here, which of them is asked first.
 */
@Composable
private fun CloudSetup(graph: AppGraph, account: CloudAccount, nav: NavHostController, action: DirectoryAction, onBack: (() -> Unit)?) {
    val state by account.state.collectAsStateWithLifecycle()
    val signIn by account.signIn.collectAsStateWithLifecycle()
    val profiles by account.profiles.collectAsStateWithLifecycle()
    LifecycleResumeEffect(account) {
        account.signedIn() // Expire a stale session when returning to this page.
        onPauseOrDispose {}
    }
    val signedIn = signIn != null && state == CloudAccountState.SignedIn
    // The sign-in was asked for here.
    var asked by rememberSaveable { mutableStateOf(!signedIn && profiles.none { it.signedIn }) }
    if (!signedIn && !asked) {
        val saved = profiles.filter { it.signedIn }
        when {
            saved.isEmpty() || state != CloudAccountState.SignedOut() -> LaunchedEffect(Unit) { asked = true }
            saved.size == 1 -> LaunchedEffect(Unit) { if (account.choose(saved.single()) == null) asked = true }
            else -> return DirectoryPage(graph, account, nav, action, onBack, onChosen = {}, still = true)
        }
    }
    val context = LocalContext.current.applicationContext
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    var tries by remember { mutableIntStateOf(0) }
    LaunchedEffect(lifecycle, signedIn, signIn, tries) {
        if (!signedIn) action.failed = null
        else lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            val selection = signIn ?: return@repeatOnLifecycle
            if (action.failed != null) return@repeatOnLifecycle
            val (owner, servers) = try {
                val owner = account.current ?: throw CloudException(CloudException.Reason.SignInRequired)
                owner to (withTimeoutOrNull(30_000) { account.home(owner) } ?: throw CloudException(CloudException.Reason.Unreachable))
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                action.failed = (e as? CloudException)?.reason ?: CloudException.Reason.Failed
                return@repeatOnLifecycle
            }
            // onlyChats is true of no servers too: a new one, or the chat left open.
            if (servers.onlyChats) action.start(AppCloudFlowNetwork(graph, account, context, selection, owner), servers, servers.servers.firstOrNull()) {
                action.finish()
                action.failed = CloudException.Reason.Unreachable
            }
            else nav.navigate(CloudRoute) { popUpTo<CloudSetupRoute> { inclusive = true } }
        }
    }
    val failed = action.failed
    CloudStepShown(graph, account, OnboardingStep.SignIn.takeIf { asked && !signedIn })
    when {
        signedIn && failed != null -> CloudFrame(
            title = stringResource(R.string.cloud_title),
            onBack = onBack,
            body = cloudFailureMessage(failed),
            primary = CloudAction(stringResource(R.string.common_retry), { action.failed = null; tries++ }),
        ) {}
        asked -> {
            val remembered by graph.cloudLastSignIn.label.collectAsStateWithLifecycle()
            val actions = providerActions(graph, account, nav)
            CloudWelcome(
                state, actions.browser, actions.google, actions.email, account::signInWithPassword, onBack, remembered,
                entering = if (signedIn) account.signInMethod ?: CloudLastSignIn.Method.Email else null, still = true,
            )
        }
        else -> CloudWait(onBack)
    }
}

@Composable
private fun DirectoryPage(
    graph: AppGraph,
    account: CloudAccount,
    nav: NavHostController,
    action: DirectoryAction,
    onBack: (() -> Unit)?,
    /** Only an account is asked for (an invite's consent, [CloudSetup]), no server: told once it is signed in. */
    onChosen: (() -> Unit)? = null,
    /** The sign-in shows Happy Cloud's first slide alone. */
    still: Boolean = false,
) {
    val state by account.state.collectAsStateWithLifecycle()
    val profiles by account.profiles.collectAsStateWithLifecycle()
    val signIn by account.signIn.collectAsStateWithLifecycle()
    var adding by rememberSaveable { mutableStateOf(false) }
    val signedIn = signIn != null && state == CloudAccountState.SignedIn
    LaunchedEffect(signedIn) {
        if (signedIn) {
            adding = false
            if (account.signIn.value == signIn) onChosen?.invoke()
        }
    }
    if (profiles.isEmpty() || adding && !signedIn) {
        val remembered by graph.cloudLastSignIn.label.collectAsStateWithLifecycle()
        val actions = providerActions(graph, account, nav)
        val back = { if (profiles.isNotEmpty()) { account.leavePicker(); adding = false } else onBack?.invoke(); Unit }
        BackHandler(enabled = adding, onBack = back)
        CloudStepShown(graph, account, OnboardingStep.SignIn)
        CloudWelcome(state, actions.browser, actions.google, actions.email, account::signInWithPassword, back, remembered, still = still)
        return
    }
    val context = LocalContext.current.applicationContext
    val add = com.slopus.happy.ui.connect.LocalAddFlow.current
    val connections by graph.agentConnections.accounts.collectAsStateWithLifecycle()
    val startSignIn = { account.leavePicker(); adding = true }
    if (onChosen == null) CloudStepShown(graph, account, OnboardingStep.Servers)
    CloudAccounts(
        profiles, busy = state == CloudAccountState.Finishing || add?.isLoading == true, failed = state is CloudAccountState.Failed,
        onChoose = { if (it.signedIn) account.choose(it) else startSignIn() },
        onAdd = startSignIn,
        onRemove = { id -> graph.signOutCloud(id).await() },
        onBack = onBack,
        directory = if (onChosen != null) null else ServerDirectory(
            load = account::home,
            image = account::image,
            here = remember(connections) { connections.filterNot { it.signInRequired }.mapNotNull { it.membership }.toSet() },
            open = open@{ owner, home, server ->
                if (action.driver != null || home.servers.isEmpty()) return@open
                val selection = account.choose(owner) ?: return@open
                Analytics.control(if (server == null) com.slopus.happy.analytics.Control.ServersCreate else com.slopus.happy.analytics.Control.ServersOpen)
                action.start(AppCloudFlowNetwork(graph, account, context, selection, owner), home, server)
            },
            scan = { graph.welcomeScan(com.slopus.happy.analytics.Control.WelcomeScanCode) { add?.scan { nav.navigate(it) } } },
            setup = { nav.navigate(com.slopus.happy.ui.start.ServerSetupRoute) },
        ),
    )
}

/** Create your profile, the step inside a Happy Cloud server's sign-in ([steps]): a new member's name and picture. */
@Composable
internal fun CloudProfile(graph: AppGraph, steps: SignInSteps?, state: ServerSignInState.NeedsName, onBack: () -> Unit) {
    val context = LocalContext.current
    val unreadable = stringResource(R.string.settings_could_not_change_photo)
    val choosePhoto = rememberProfilePhotoPicker(
        onPicked = { steps?.choosePhoto(it) },
        onFailed = { android.widget.Toast.makeText(context, unreadable, android.widget.Toast.LENGTH_SHORT).show() },
    )
    CloudProfileScreen(
        server = graph.cloudOnboardingMarks.name(state.server) ?: HappyCloud.handle(state.server) ?: state.server,
        seed = HappyCloud.serverName(state.server) ?: state.server,
        suggested = state.suggested,
        photo = rememberPhoto(state.photo),
        saving = state.saving,
        failed = state.failed,
        onChoosePhoto = { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.ProfilePhoto); choosePhoto() },
        onSubmit = { steps?.submitName(it) },
        onBack = onBack,
    )
}

/** You're on the waitlist for server [handle], joined: Pair my computer over it meanwhile. */
@Composable
internal fun CloudWaitlistJoined(graph: AppGraph, nav: NavHostController, handle: String, joining: Boolean = false, closes: Boolean = false, onBack: () -> Unit) {
    val label by graph.cloudLastSignIn.label.collectAsStateWithLifecycle()
    val context = LocalContext.current
    CloudWaitlistScreen(
        waitlist = if (joining) CloudWaitlist.Pending else CloudWaitlist.Joined,
        email = label?.email,
        handle = handle,
        joining = joining,
        onOpen = { openOutside(context, it) },
        onBack = onBack,
        onPair = { nav.navigate(com.slopus.happy.ui.start.InstallDesktopRoute) },
        connected = rememberUsableConnection(graph),
        closes = closes,
    )
}

/** The name form ([form]): Reserve server handle while Happy Cloud keeps new servers on its waitlist, else Create your server. */
@Composable
private fun CloudNameForm(graph: AppGraph, account: CloudAccount, nav: NavHostController, driver: CloudFlowDriver, screen: CloudFlowScreen, home: CloudHome?, note: CloudAnswer?) {
    val label by graph.cloudLastSignIn.label.collectAsStateWithLifecycle()
    var name by rememberSaveable { mutableStateOf("") }
    var availability by remember { mutableStateOf<CloudName?>(null) }
    var checkFailed by remember { mutableStateOf(false) }
    // The name last judged: until typing pauses on it, neither its rules nor the check are said.
    var judged by remember { mutableStateOf("") }
    // What the last answer said, put away by typing or its ✕.
    var closed by remember(screen) { mutableStateOf(false) }
    // A new server's own placeholder, as desktop's: not its name, which is still being typed.
    val seed = rememberSaveable { java.util.UUID.randomUUID().toString() }
    var picked by remember { mutableStateOf<ByteArray?>(null) }
    val choose = rememberProfilePhotoPicker(onPicked = { picked = it }, onFailed = {})
    val context = LocalContext.current
    val naming = screen as? Screen.Naming
    // Asked only while the name can still change: once sent, the server's answer to Create decides, and a check
    // landing after it would find the name taken by the server just made.
    LaunchedEffect(name, naming != null) {
        availability = null
        checkFailed = false
        if (naming == null) return@LaunchedEffect
        delay(CloudNames.CHECK_DELAY_MS)
        judged = name
        if (!CloudNames.valid(name)) return@LaunchedEffect
        availability = try {
            account.availability(name, (driver.network as AppCloudFlowNetwork).signIn)
        } catch (e: CloudException) {
            if (e.reason == CloudException.Reason.SignInRequired) driver.send(Event.SessionEnded) else checkFailed = true
            null
        }
    }
    val problem = naming?.problem
    // Whether this is the account's first server, as the form was filled in: the server made doesn't change its words.
    var first by rememberSaveable { mutableStateOf(home?.servers?.isEmpty() == true) }
    if (naming != null) first = naming.home.servers.isEmpty()
    // Taken: the check says so under the field until it is typed over.
    val shown = if (problem == Problem.Taken && !closed) CloudName.Taken else availability
    val onName = { typed: String ->
        if (naming != null) name = CloudNames.typed(typed)
        closed = true
    }
    val submit = { jpeg: ByteArray? -> driver.send(Event.Submitted(NewServer(name) { jpeg })) }
    val refusal = note?.sentence?.takeIf { note.cloud == CloudException.Reason.Limit && !closed }
    CloudStepShown(graph, account, if (screen.form == Form.Reserve) OnboardingStep.Waitlist else OnboardingStep.CreateServer)
    if (screen.form == Form.Reserve) {
        return CloudWaitlistScreen(
            waitlist = CloudWaitlist.Pending,
            email = label?.email,
            handle = name,
            // Sent, the handle is no longer asked about.
            availability = if (naming == null) CloudName.Available else shown,
            typing = naming != null && name != judged,
            checkFailed = naming != null && checkFailed,
            onHandle = onName,
            joining = naming == null,
            failed = (problem == Problem.Refused || problem == Problem.Failed) && !closed && note?.quiet != true,
            onJoin = { submit(null) },
            onCloseFailure = { closed = true },
            onOpen = { openOutside(context, it) },
            onBack = { driver.send(Event.Back) },
            onPair = { nav.navigate(com.slopus.happy.ui.start.InstallDesktopRoute) },
            // The service's own sentence for a join it refused (a second server while Happy Cloud has a waitlist).
            message = refusal,
            connected = rememberUsableConnection(graph),
        )
    }
    CloudCreateScreen(
        name = name,
        availability = shown,
        typing = name != judged,
        busy = naming == null,
        failure = when (problem.takeUnless { closed || note?.quiet == true }) {
            null -> null
            Problem.Taken -> CloudException.Reason.Taken
            Problem.Refused -> note?.cloud ?: CloudException.Reason.Invalid
            Problem.Failed -> note?.cloud ?: CloudException.Reason.Failed
        },
        onName = onName,
        onCreate = { submit(picked) },
        onBack = { driver.send(Event.Back) },
        first = first,
        seed = seed,
        picture = rememberPhoto(picked),
        onChoosePicture = choose,
        failureMessage = refusal,
    )
}

/** Whether the phone has a usable connection: a Happy CLI account, or an agent connection its server lets in. */
@Composable
internal fun rememberUsableConnection(graph: AppGraph): Boolean {
    val agents by graph.agentConnections.accounts.collectAsStateWithLifecycle()
    val registry by graph.accountStore.registry.collectAsStateWithLifecycle()
    return registry.entries.isNotEmpty() || agents.any { it.access == ServerAccess.Active }
}
