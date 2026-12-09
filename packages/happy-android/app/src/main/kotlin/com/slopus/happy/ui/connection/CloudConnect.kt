package com.slopus.happy.ui.connection

import android.os.SystemClock
import androidx.activity.result.ActivityResultLauncher
import androidx.browser.auth.AuthTabIntent
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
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
import com.slopus.happy.analytics.CloudJoinVia
import com.slopus.happy.analytics.OnboardingStep
import com.slopus.happy.analytics.OnboardingStepShown
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.PolicyDocument
import com.slopus.happy.connection.CloudAccount
import com.slopus.happy.connection.CloudAccountState
import com.slopus.happy.connection.CloudInviteLink
import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.CloudInviteService
import com.slopus.happy.connection.CloudName
import com.slopus.happy.connection.inviteImage
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.EmailSignIn
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.ServerSignInFlow
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.page
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.dropWhile
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable

/**
 * Happy Cloud: the account's sign-in, then its servers. Where Happy
 * Cloud's connect flow comes on screen (`packages/happy-cloud-flow`, here
 * [com.slopus.happy.cloudflow.step], [CloudFlowDriver] and
 * CloudFlowPages.kt): whoever wants Happy Cloud navigates here and nothing
 * more, and what shows from then on, on this page and on
 * [CloudServerRoute] over it, is the flow's screen.
 */
@Serializable data object CloudRoute

/** An invite link's Join screen; its token waits in [CloudInvites], never in the route. */
@Serializable data object CloudInviteRoute

/** Continue with email: the address, then [CloudEmailCodeRoute] for the code mailed to it. */
@Serializable data object CloudEmailRoute

@Serializable data class CloudEmailCodeRoute(val email: String)

/**
 * The name form's own page before the connect flow had a model, kept only
 * as a destination so a back stack saved by that build restores: it is
 * never navigated to, and on screen it gives way to Happy Cloud's page
 * ([cloudCreateRedirect]). Its name and arguments are that build's, which
 * the saved stack names it by: never change them.
 */
@Serializable data class CloudCreateRoute(val first: Boolean = false, val waitlist: Boolean = false)

/**
 * [CloudCreateRoute], restored from a back stack an older build saved:
 * Happy Cloud's own page in its place, where the flow begins again (the
 * list read anew, the name form from it). It gives way each time its entry
 * resumes, which is when it is the page on top and settled: restored on
 * top, or uncovered by Back. A predictive Back's preview composes it while
 * the page over it is still current, and keeps that composition when the
 * gesture commits, so a one-shot on first composition would never act.
 */
internal fun NavGraphBuilder.cloudCreateRedirect(nav: NavHostController) {
    page<CloudCreateRoute> { entry ->
        LifecycleResumeEffect(entry.id) {
            if (nav.currentBackStackEntry?.id == entry.id) {
                nav.navigate(CloudRoute) {
                    popUpTo(entry.destination.id) { inclusive = true }
                    launchSingleTop = true
                }
            }
            onPauseOrDispose {}
        }
    }
}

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
    // The connect flow's pages, which draw its screen and nothing else (CloudFlowPages.kt).
    page<CloudRoute> { entry -> CloudServersPage(graph, account, nav, entry) }
    page<CloudServerRoute> { entry -> CloudServerPage(graph, account, nav, entry) }
    cloudCreateRedirect(nav)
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
 * `onboarding_step_viewed` for a Happy Cloud page, as the account's own
 * (no server): its sign-in's steps are a sign-in again after its session
 * ended, the rest where they began.
 */
@Composable
internal fun CloudStepShown(graph: AppGraph, account: CloudAccount, step: OnboardingStep?) {
    val signingIn = step == OnboardingStep.SignIn || step == OnboardingStep.Email || step == OnboardingStep.EmailCode
    OnboardingStepShown(step, surface = { graph.signInSurface(again = signingIn && account.signsInAgain) }, account = { AnalyticsAccount.HappyCloud(null, null, null) })
}

/** [seed]'s placeholder as a still JPEG, the picture a server made without one is given. */
internal suspend fun placeholderJpeg(context: android.content.Context, seed: String): ByteArray? {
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
    val origin = server.origin ?: run {
        popBackStack<CloudInviteRoute>(inclusive = true)
        return
    }
    graph.startServerSignIn(origin, cloudId = server.id, cloudSignIn = signIn, cloudTitle = server.title, joinedVia = CloudJoinVia.InviteLink)
    replaceInviteWithSignIn()
}

/**
 * The accepted invite's screen replaced by its server's sign-in, in one
 * change of the back stack: what was under the invite (Happy Cloud's page
 * among it) is never on top in between, so nothing the flow held under
 * the invite is let go, opened or switched to over a sign-in the person
 * never saw; it stays under the sign-in, covered, as it was.
 */
internal fun NavHostController.replaceInviteWithSignIn() {
    navigate(ServerSignInRoute) {
        popUpTo<CloudInviteRoute> { inclusive = true }
        launchSingleTop = true
    }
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
        // Its sign-in in the invite's place, in one move.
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

    /** How long a check that couldn't be asked waits before it is asked again by itself, each time: then only the network coming back, or the next edit, asks again. */
    val RETRY_DELAYS_MS = listOf(2_000L, 5_000L, 15_000L)
}

/** Where the name check of a name stands, as the form says it. */
internal sealed interface CloudNameCheck {
    /** Being asked. */
    data object Checking : CloudNameCheck

    data class Answered(val availability: CloudName) : CloudNameCheck

    /** Not answered (offline, the API out of reach): said, and asked again by itself. */
    data object Failed : CloudNameCheck

    /** The account's session is over: the flow's `sessionEnded`. */
    data object SessionEnded : CloudNameCheck
}

/**
 * The name form's check of [name] as sign-in [signIn] ([ask] is asked as
 * that one or not at all), told as it goes ([told]). The session found
 * over is the flow's `sessionEnded` ([ended]). Once another sign-in began
 * since the check did ([mark], [CloudAccount.signInMark]) or landed
 * ([current]), it speaks only for the sign-in it was started under: what
 * it finds is dropped before anything is said or ended, and it stops,
 * telling null, so the name is never left "checking" with nothing asked.
 */
internal suspend fun checkCloudName(
    name: String,
    signIn: Long?,
    ask: suspend (String, Long) -> CloudName,
    mark: () -> Long,
    current: () -> Long?,
    online: kotlinx.coroutines.flow.Flow<Boolean>,
    told: (CloudNameCheck?) -> Unit,
    ended: () -> Unit,
) {
    val began = mark()
    fun stale() = mark() != began || current().let { it != null && it != signIn }
    try {
        checkCloudName(name, { typed -> ask(typed, signIn ?: throw CloudException(CloudException.Reason.SignInRequired)) }, online) { now ->
            // Another sign-in begun since, or landed: this check's answer is nobody's, and it asks no more.
            if (stale()) throw StaleCheck()
            told(now)
            // The session found over here: the flow's to take the person to the sign-in.
            if (now == CloudNameCheck.SessionEnded) ended()
        }
    } catch (_: StaleCheck) {
        told(null)
    }
}

/** A name check of a sign-in no longer the one there: ends it where it is (a cancellation, so nothing on its way catches it). */
private class StaleCheck : kotlinx.coroutines.CancellationException("Another sign-in began since this name check")

/**
 * The name check of [name] ([ask], `GET /v1/servers/availability`), told
 * as it goes ([told]) until it has an answer or finds the session ended. A
 * check not answered is [CloudNameCheck.Failed], and asked again: after
 * each of [CloudNames.RETRY_DELAYS_MS] or as soon as the network comes
 * back ([online]), whichever is first; once those are spent, only when the
 * network comes back. The next edit starts a new check (its caller's).
 */
internal suspend fun checkCloudName(
    name: String,
    ask: suspend (String) -> CloudName,
    online: kotlinx.coroutines.flow.Flow<Boolean>,
    told: (CloudNameCheck) -> Unit,
) {
    var tries = 0
    // Checking, once: asked again, the failure stays said until an answer replaces it.
    told(CloudNameCheck.Checking)
    while (true) {
        try {
            return told(CloudNameCheck.Answered(ask(name)))
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: CloudException) {
            if (e.reason == CloudException.Reason.SignInRequired) return told(CloudNameCheck.SessionEnded)
        } catch (_: Exception) {
        }
        told(CloudNameCheck.Failed)
        // The network back (gone and back, or back from none now) asks again at once.
        val back = suspend { online.distinctUntilChanged().dropWhile { it }.first { it } }
        val wait = CloudNames.RETRY_DELAYS_MS.getOrNull(tries++)
        if (wait == null) back() else kotlinx.coroutines.withTimeoutOrNull(wait) { back() }
    }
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
