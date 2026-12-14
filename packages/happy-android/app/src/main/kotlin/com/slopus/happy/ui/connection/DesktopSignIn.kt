package com.slopus.happy.ui.connection

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavHostController
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.connection.AgentConnectionException
import com.slopus.happy.connection.CloudAccount
import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.DesktopCode
import com.slopus.happy.connection.DesktopFailure
import com.slopus.happy.connection.DesktopIssue
import com.slopus.happy.connection.DesktopPreview
import com.slopus.happy.connection.DesktopSession
import com.slopus.happy.connection.DesktopSignInApi
import com.slopus.happy.connection.DesktopTenant
import com.slopus.happy.connection.DesktopTenants
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.ServerAuthException
import com.slopus.happy.analytics.OnboardingSurface
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.onboarding.GetHelpAlert
import com.slopus.happy.ui.start.StartSpec
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable

/** The route is empty. Only this entry's ViewModel holds the request, even during browser sign-in. */
@Serializable internal data object DesktopSignInRoute

internal fun NavHostController.openDesktopSignIn(code: DesktopCode?) {
    // A request this one takes the place of may have signed a phone with nothing on it in to its first server: this one's ways out open it.
    val arrived = currentBackStack.value.lastOrNull { it.destination.hasRoute<DesktopSignInRoute>() }
        ?.let { ViewModelProvider(it)[DesktopRequest::class.java].handOver() }
    popBackStack<DesktopSignInRoute>(inclusive = true)
    popBackStack<CloudInviteRoute>(inclusive = true)
    navigate(DesktopSignInRoute)
    ViewModelProvider(currentBackStackEntry!!)[DesktopRequest::class.java].also { it.code = code }.takeOver(arrived)
}

internal sealed interface DesktopStep {
    data object Loading : DesktopStep
    data object SignIn : DesktopStep
    data object SigningIn : DesktopStep
    class Choose(val tenants: List<DesktopTenant>) : DesktopStep
    class Confirm(val preview: DesktopPreview, val busy: Boolean = false) : DesktopStep
    class Failed(val issue: DesktopIssue) : DesktopStep
    /** Approved, and the server it was approved for didn't open: [reopening] while it is tried again. Nothing here approves anything. */
    class Unopened(val reopening: Boolean = false) : DesktopStep
}

internal class DesktopRequest : ViewModel() {
    var code: DesktopCode? = null
    var step by mutableStateOf<DesktopStep>(DesktopStep.Loading)
        private set
    private var session: DesktopSession? = null
    /** Whether the phone had nothing on it when the code came, read once: Approve may add its first connection. */
    var first: Boolean? = null
    /** The connection Approve added to the phone: the server the person is now signed in to here too. */
    var joined by mutableStateOf<String?>(null)
        private set
    /**
     * The server took the approval ([done]), under the phone's connection
     * [approved]: that server opens then, with no page in between, and the
     * offer stays as it was pressed (Approve busy) until it has. The code
     * is spent by then: nothing after this sends it again.
     */
    var done by mutableStateOf(false)
        private set
    var approved by mutableStateOf<String?>(null)
        private set
    /** Each try at opening [approved]: the first as the approval lands, one more for each Try again. */
    var opens by mutableStateOf(0)
        private set

    /** [approved] didn't open: said as any server that doesn't, with Try again. */
    fun unopened() {
        if (done) step = DesktopStep.Unopened()
    }

    /** Try again: only the opening, never the approval. */
    fun reopen() {
        if ((step as? DesktopStep.Unopened)?.reopening != false) return
        step = DesktopStep.Unopened(reopening = true)
        opens++
    }

    /**
     * On a phone that had nothing on it, the first connection, which Approve
     * added: the person is signed in, so every way out of this screen opens
     * it ([opener]) rather than leaving them on the first screen. Whatever
     * came back from Approve, or didn't.
     */
    val arrived: String? get() = joined?.takeIf { first == true }
    /** Opens a connection; the fallback for a way out nothing else caught, as this request is let go. */
    var opener: ((String) -> Unit)? = null

    /** A newer code takes this one's place: its screen has [arrived] to open, and this one opens nothing as it goes. */
    fun handOver(): String? = arrived.also { opener = null }
    fun takeOver(arrived: String?) {
        if (arrived == null) return
        first = true
        joined = arrived
    }
    private var expiry: Job? = null
    private var work: Job? = null
    val started: Boolean get() = work != null

    /** Lets go of the grant held. One Approve was sent under is the phone's own connection by then, and stays. */
    private fun release() {
        expiry?.cancel()
        session?.discard?.invoke()
        session = null
    }

    private fun failure(issue: DesktopIssue) {
        release()
        if (issue == DesktopIssue.Invalid || issue == DesktopIssue.Expired) code = null
        step = DesktopStep.Failed(issue)
    }

    private fun runStep(block: suspend (DesktopCode) -> Unit) {
        val request = code ?: return failure(DesktopIssue.Invalid)
        work = viewModelScope.launch {
            try {
                block(request)
            } catch (e: CancellationException) {
                throw e
            } catch (e: DesktopFailure) {
                failure(e.issue)
            } catch (e: AgentConnectionException) {
                failure(if (e.reason == AgentConnectionException.Reason.SignInRequired) DesktopIssue.SignIn else DesktopIssue.Unavailable)
            } catch (e: CloudException) {
                failure(if (e.reason == CloudException.Reason.SignInRequired) DesktopIssue.SignIn else DesktopIssue.Unavailable)
            } catch (_: kotlinx.serialization.SerializationException) {
                failure(DesktopIssue.Invalid)
            } catch (e: ServerAuthException) {
                failure(when (e.reason) {
                    ServerAuthException.Reason.SignInRequired -> DesktopIssue.SignIn
                    ServerAuthException.Reason.Denied -> DesktopIssue.Denied
                    else -> DesktopIssue.Unavailable
                })
            } catch (_: java.io.IOException) {
                failure(DesktopIssue.Unavailable)
            }
        }
    }

    fun load(api: DesktopSignInApi, tenants: suspend () -> List<DesktopTenant>?) {
        step = DesktopStep.Loading
        runStep { request ->
            val choices = tenants()
            when {
                choices == null -> step = DesktopStep.SignIn
                choices.isEmpty() -> failure(DesktopIssue.Denied)
                choices.size > 1 -> step = DesktopStep.Choose(choices)
                else -> preview(api, request, choices.single())
            }
        }
    }

    fun signingIn() { step = DesktopStep.SigningIn }

    fun choose(api: DesktopSignInApi, tenant: DesktopTenant) {
        if ((step as? DesktopStep.Choose)?.tenants?.contains(tenant) != true) return
        step = DesktopStep.Loading
        runStep { preview(api, it, tenant) }
    }

    private suspend fun preview(api: DesktopSignInApi, request: DesktopCode, tenant: DesktopTenant) {
        val grant = tenant.open()
        session = grant
        val preview = api.preview(request, grant)
        if (!grant.current()) throw DesktopFailure(DesktopIssue.SignIn)
        step = DesktopStep.Confirm(preview)
        expiry = viewModelScope.launch {
            delay((preview.expiresAt - System.currentTimeMillis()).coerceAtLeast(0L))
            failure(DesktopIssue.Expired)
        }
    }

    fun approve(api: DesktopSignInApi) {
        val ready = step as? DesktopStep.Confirm ?: return
        val grant = session ?: return
        if (ready.busy) return
        expiry?.cancel()
        step = DesktopStep.Confirm(ready.preview, busy = true)
        runStep {
            // A code that is over keeps nothing on the phone.
            if (api.expired(ready.preview)) throw DesktopFailure(DesktopIssue.Expired)
            // The phone's own connection to the server first: the server checks this grant again when the computer
            // collects its sign-in, so from here on it is kept, whatever comes back.
            val durable = grant.keep?.invoke() ?: grant
            session = durable
            if (durable.added) joined = durable.connection
            api.approve(it, durable, ready.preview)
            release()
            code = null
            approved = durable.connection
            done = true
            opens = 1
        }
    }

    public override fun onCleared() {
        work?.cancel()
        release()
        code = null
        arrived?.let { opener?.invoke(it) }
    }
}

@Composable
internal fun DesktopEntry(graph: AppGraph, account: CloudAccount, nav: NavHostController, entry: NavBackStackEntry) {
    val request = viewModel<DesktopRequest>(entry)
    val api = graph.desktopSignIn
    // A phone with nothing on it when the code came, signed in to its first server by an Approve that got no answer:
    // Back and Cancel open that server, never the first screen again with the person signed in.
    if (request.first == null) request.first = graph.signInSurface() == OnboardingSurface.FirstLaunch
    request.opener = { graph.open(it) }
    val arrived = request.arrived
    val leave = { if (nav.currentBackStackEntry == entry) nav.popBackStack() }
    val close: () -> Unit = if (arrived != null) {
        { graph.open(arrived) }
    } else {
        { leave() }
    }
    val step = request.step
    val unopened = step as? DesktopStep.Unopened
    // Approved: no page says so. The server it was approved for opens, its home waiting for the computer while this
    // member's setup there is unfinished (AppGraph.openApproved), and its stack takes this one's place. Each Try again opens it again.
    val approved = request.approved
    LaunchedEffect(request.done, request.opens) {
        if (!request.done) return@LaunchedEffect
        // Nothing of the phone's to open: the screen is over.
        val id = approved ?: return@LaunchedEffect leave()
        // A computer signed in from here: that server's Setup desktop app is answered.
        graph.agentConnections.accounts.value.firstOrNull { it.id == id }?.server?.let(graph.cloudOnboardingMarks::desktopSettled)
        if (!graph.openApproved(id).await()) return@LaunchedEffect request.unopened()
        // Already the open server, so its stack wasn't replaced: its home, not this page.
        if (nav.currentBackStack.value.contains(entry)) nav.popBackStack<com.slopus.happy.ui.HomeRoute>(inclusive = false)
    }
    if (unopened != null && approved != null) {
        // The server didn't open: what any server that doesn't says (CloudConnectingScreen), Try again opening it and
        // nothing else, and the way out to Your servers, where its row opens it as ever. Back, the system's too, is that way.
        val handle = graph.agentConnections.accounts.collectAsStateWithLifecycle().value.firstOrNull { it.id == approved }?.server?.let(HappyCloud::handle).orEmpty()
        val out = { nav.openCloudServers(account) }
        BackHandler(onBack = out)
        key(request.opens) {
            CloudConnectingScreen(
                handle = handle,
                failed = ServerAuthException.Reason.TimedOut.takeUnless { unopened.reopening },
                inBrowser = false,
                onOpenBrowser = {},
                onRetry = request::reopen,
                onBack = out,
            )
        }
        return
    }
    BackHandler(enabled = arrived != null) { arrived?.let { graph.open(it) } }
    val load = { saved: Boolean ->
        request.load(api) {
            val tenants = DesktopTenants(account, graph.agentConnections, graph.serverAuth)
            val kept = if (saved) tenants.saved() else emptyList()
            when {
                kept.isNotEmpty() -> kept
                account.signedIn() -> tenants.signedIn()
                else -> null
            }
        }
    }
    LifecycleResumeEffect(request) {
        when (request.step) {
            DesktopStep.SigningIn -> if (account.signedIn()) load(false) else close()
            DesktopStep.Loading -> if (!request.started) load(true)
            else -> Unit
        }
        onPauseOrDispose {}
    }
    LaunchedEffect(step) {
        if (step == DesktopStep.SignIn && nav.currentBackStackEntry == entry) {
            request.signingIn()
            nav.navigate(CloudRoute)
        }
    }
    DesktopSignInScreen(
        step = step,
        close = close,
        choose = { request.choose(api, it) },
        approve = { request.approve(api) },
        retry = { load((step as? DesktopStep.Failed)?.issue != DesktopIssue.SignIn) },
        image = account::image,
    )
}

object DesktopSignInTags {
    const val SPINNER = "desktopSignIn.spinner"
    const val EMOJI = "desktopSignIn.emoji"
    const val MATCH = "desktopSignIn.match"
    const val MISMATCH = "desktopSignIn.mismatch"
}

object DesktopSignInSpec {
    /**
     * The least room between the bars that keeps the scene: what the
     * comparison takes under a two-line title. Under it (a 360 × 640 phone)
     * the scene gives way, so the emoji and both answers are on screen
     * together without a scroll.
     */
    val artMinHeight = 708.dp
    /**
     * How long They match takes no tap after it comes: it comes where Try
     * again and Sign in again were, and a second tap meant for those must
     * not approve. Nobody has compared the emoji by then.
     */
    const val ARM_MILLIS = 700L
    /** Between the emoji and what to check under them. */
    val compareGap = 16.dp
    val label = happyTextStyle(fontSize = 15, lineHeight = 20)
}

/**
 * Happy on a computer asking this phone to sign it in, from its QR code.
 * One frame for every state ([CloudFrame], pinned and raised, as
 * onboarding's steps), so nothing but the words changes as the request
 * moves on: back top left and ⋮ (Get help) top right, the TV scene 8 under
 * the bar (128; it gives way where the bars leave less than
 * [DesktopSignInSpec.artMinHeight]), the title 40 under it, the body 16
 * under that with two lines' room kept, the state's content 16 under the
 * body, scrolling alone, and the actions pinned 48 above the bottom inset:
 * the primary (50 tall, as wide as its label, at least 280) and Cancel 8
 * under it, the room of either kept without it, so the primary is where
 * it was pressed in every state.
 *
 *   loading        the question, a 28 spinner; Cancel
 *   choose         "Your servers", the account's servers as Your servers'
 *                  rows ([ServerRow]: picture, title over `@name`, chevron),
 *                  8 apart; a tap asks that server about the code; Cancel
 *   confirm        "Link your computer", "Sign this computer in to
 *                  @name.", the four emoji the computer shows too (the
 *                  server's, as given), what to check, then They match
 *                  over They don't match, the same neutral pill, neither a
 *                  default (Kirill); no Cancel, since They don't match is
 *                  the way out. They match takes no tap for its first
 *                  [DesktopSignInSpec.ARM_MILLIS] and spins while the
 *                  approval is sent. Once the server takes it nothing
 *                  here says so: the server it was for opens
 *                  ([DesktopRequest.approved]), and its home is the next
 *                  thing seen ([DesktopEntry]). One that doesn't open is
 *                  said as any server that doesn't
 *                  ([CloudConnectingScreen]), not here
 *   failed         "Couldn't sign in" and why; OK for a code that is over
 *                  or an account that may not, else Try again or Sign in
 *                  again with Cancel
 *
 * Nothing is sent to approve but by They match, and never without four
 * emoji to compare.
 */
@Composable
internal fun DesktopSignInScreen(
    step: DesktopStep,
    close: () -> Unit,
    choose: (DesktopTenant) -> Unit,
    approve: () -> Unit,
    retry: () -> Unit,
    /** They don't match: nothing is approved, and the screen goes. */
    mismatch: () -> Unit = close,
    image: suspend (String) -> ByteArray? = { null },
) {
    val dark = HappyTheme.colors.dark
    val ink = if (dark) StartSpec.darkText else StartSpec.lightText
    val failed = (step as? DesktopStep.Failed)?.issue
    val confirm = step as? DesktopStep.Confirm
    val over = failed == DesktopIssue.Expired || failed == DesktopIssue.Invalid || failed == DesktopIssue.Denied
    var armed by remember { mutableStateOf(false) }
    LaunchedEffect(confirm?.preview) {
        armed = false
        if (confirm != null) {
            delay(DesktopSignInSpec.ARM_MILLIS)
            armed = true
        }
    }
    val primary = when {
        confirm != null -> null
        over -> CloudAction(stringResource(R.string.common_ok), close)
        failed == DesktopIssue.SignIn -> CloudAction(stringResource(R.string.team_server_sign_in_again), retry)
        failed != null -> CloudAction(stringResource(R.string.team_server_try_again), retry)
        else -> null
    }
    val cancel = CloudAction(stringResource(R.string.common_cancel), close).takeIf { confirm == null }
    var help by remember { mutableStateOf(false) }
    val bars = WindowInsets.systemBars.union(WindowInsets.displayCutout)
    val room = with(LocalDensity.current) { (LocalWindowInfo.current.containerSize.height - bars.getTop(this) - bars.getBottom(this)).toDp() }
    CloudFrame(
        title = stringResource(when (step) {
            is DesktopStep.Choose -> R.string.cloud_servers_title
            is DesktopStep.Failed -> R.string.team_server_failed
            is DesktopStep.Confirm -> R.string.pairing_link_title
            else -> R.string.desktop_sign_in
        }),
        body = when {
            confirm != null -> stringResource(R.string.desktop_sign_in_server, "@${confirm.preview.serverName}")
            step is DesktopStep.Choose -> stringResource(R.string.desktop_choose_server)
            failed != null -> stringResource(when (failed) {
                DesktopIssue.Invalid -> R.string.pairing_error_invalid_code
                DesktopIssue.Expired -> R.string.desktop_code_gone
                DesktopIssue.Denied -> R.string.desktop_denied
                DesktopIssue.SignIn -> R.string.team_server_error_sign_in_required
                DesktopIssue.Unavailable -> R.string.team_server_error_unreachable
            })
            // The body's room is kept: the spinner is where the details will be.
            else -> ""
        },
        onBack = close,
        art = R.raw.state_tv.takeIf { room >= DesktopSignInSpec.artMinHeight },
        primary = primary,
        secondary = cancel?.takeUnless { over },
        menu = listOf(CloudAction(stringResource(R.string.onboarding_get_help), { help = true }, icon = Ionicon.HelpCircleOutline)),
        pinActions = true,
        raised = true,
        keepsPrimaryRoom = confirm == null,
        keepsSecondaryRoom = confirm == null,
    ) {
        when (step) {
            is DesktopStep.Choose -> Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(CloudServersSpec.rowGap)) {
                for (tenant in step.tenants) {
                    ServerRow(tenant.server, opening = false, enabled = true, image = image, ink = ink, onOpen = { choose(tenant) }, clickLabel = null)
                }
            }
            is DesktopStep.Confirm -> {
                EmojiRow(step.preview.emoji, Modifier.testTag(DesktopSignInTags.EMOJI))
                Text(
                    stringResource(R.string.desktop_compare),
                    style = DesktopSignInSpec.label,
                    color = ink.copy(alpha = StartSpec.SECONDARY_ALPHA),
                    textAlign = TextAlign.Center,
                    modifier = Modifier.fillMaxWidth().padding(top = DesktopSignInSpec.compareGap),
                )
                androidx.compose.foundation.layout.Spacer(Modifier.height(PhoneSignInSpec.answersGap))
                MatchAnswers(
                    ink = ink,
                    sending = step.busy,
                    // Takes no tap for its first moment: it comes where Try again was.
                    onMatch = { if (armed) approve() },
                    onMismatch = mismatch,
                    matchTag = DesktopSignInTags.MATCH,
                    mismatchTag = DesktopSignInTags.MISMATCH,
                )
            }
            DesktopStep.Loading, DesktopStep.SignIn, DesktopStep.SigningIn -> Box(Modifier.testTag(DesktopSignInTags.SPINNER)) { Spinner() }
            else -> Unit
        }
    }
    if (help) GetHelpAlert(onDismiss = { help = false })
}
