package com.slopus.happy.ui.connection

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavHostController
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.analytics.Analytics
import com.slopus.happy.analytics.AnalyticsAccount
import com.slopus.happy.analytics.AnalyticsEvent
import com.slopus.happy.analytics.CloudJoinVia
import com.slopus.happy.analytics.OnboardingStep
import com.slopus.happy.analytics.OnboardingStepShown
import com.slopus.happy.analytics.OnboardingSurface
import com.slopus.happy.analytics.SignInError
import com.slopus.happy.analytics.SignInFlow
import com.slopus.happy.analytics.SignInMethod
import com.slopus.happy.analytics.SignInProvider
import com.slopus.happy.analytics.SignedInWith
import com.slopus.happy.connection.PhoneCode
import com.slopus.happy.connection.PhoneFailure
import com.slopus.happy.connection.PhoneIssue
import com.slopus.happy.connection.PhoneSecret
import com.slopus.happy.connection.PhoneSignInApi
import com.slopus.happy.connection.keepPhoneGrant
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable

/** The route is empty. Only this entry's ViewModel holds the code and the phone's secret, in memory. */
@Serializable internal data object PhoneSignInRoute

/** A newer code takes the place of one on screen, which lets its claim go. */
internal fun NavHostController.openPhoneSignIn(code: PhoneCode?) {
    popBackStack<PhoneSignInRoute>(inclusive = true)
    popBackStack<CloudInviteRoute>(inclusive = true)
    navigate(PhoneSignInRoute)
    ViewModelProvider(currentBackStackEntry!!)[PhoneSignInRequest::class.java].code = code
}

internal sealed interface PhoneStep {
    data object Claiming : PhoneStep
    /** Claimed: the computer shows the same [emoji] and is asked to confirm. */
    class Confirm(val emoji: List<String>) : PhoneStep
    /** Confirmed on the computer: the server opens, and this page shows nothing new meanwhile. */
    class Opening(val emoji: List<String>, val id: String) : PhoneStep
    class Failed(val issue: PhoneIssue, val needsNewCode: Boolean = false) : PhoneStep
}

/** A code's sign-in that failed, as `sign_in_failed` names it. */
private fun signInError(issue: PhoneIssue, status: Int?): SignInError = when (issue) {
    PhoneIssue.Invalid -> SignInError.InvalidToken
    PhoneIssue.Gone -> if (status == 404 || status == 409) SignInError.InvalidToken else SignInError.Expired
    PhoneIssue.Denied -> SignInError.Denied
    PhoneIssue.Unavailable -> if (status == 429) SignInError.RateLimited else SignInError.Unreachable
}

object PhoneSignInSpec {
    /** How often the phone asks whether the computer has confirmed (the contract's 2 s). */
    const val POLL_MILLIS = 2_000L
    val emoji = happyTextStyle(fontSize = 44, lineHeight = 56)
    val emojiGap = 16.dp
}

object PhoneSignInTags {
    const val EMOJI = "phoneSignIn.emoji"
    const val SPINNER = "phoneSignIn.spinner"
}

/**
 * One code's claim, from the scan to the server it signs this phone in to.
 * The secret is made here, per code, and never leaves memory; the claim is
 * cancelled at the API whenever the page goes before it was redeemed.
 * Each try ends told once, as Happy Cloud's sign-in by `qr_code`:
 * `sign_in_completed` (with a new server's `cloud_server_joined`),
 * `sign_in_failed`, or `sign_in_cancelled` when it is left unfinished.
 */
internal class PhoneSignInRequest : ViewModel() {
    var code: PhoneCode? = null
    var step by mutableStateOf<PhoneStep>(PhoneStep.Claiming)
        private set
    private var secret: PhoneSecret? = null
    private var api: PhoneSignInApi? = null
    private var work: Job? = null
    private var redeemed = false
    val started: Boolean get() = work != null

    /** Where the try began, and the server connection's account for its join. */
    private var surface = OnboardingSurface.AddAccount
    private var serverAccount: (String) -> AnalyticsAccount = { AnalyticsAccount.HappyCloud(null, null, null) }
    /** This try's end is told. */
    private var told = false

    /** [keep] answers the connection to open and whether it is new to this phone. */
    fun start(
        api: PhoneSignInApi,
        surface: OnboardingSurface,
        serverAccount: (String) -> AnalyticsAccount,
        keep: suspend (com.slopus.happy.connection.PhoneGrant) -> Pair<String, Boolean>,
    ) {
        if (redeemed || work?.isActive == true) return
        this.surface = surface
        this.serverAccount = serverAccount
        told = false
        val request = code ?: run { fail(PhoneIssue.Invalid); return }
        this.api = api
        val mine = secret ?: PhoneSecret.random().also { secret = it }
        step = PhoneStep.Claiming
        work = viewModelScope.launch {
            try {
                // The same secret again is the same claim: a retry after a lost answer is answered as the first was.
                val claim = api.claim(request, mine)
                step = PhoneStep.Confirm(claim.emoji)
                while (true) {
                    if (System.currentTimeMillis() >= claim.expiresAt) throw PhoneFailure(PhoneIssue.Gone)
                    val grant = try {
                        api.redeem(request, mine)
                    } catch (e: PhoneFailure) {
                        // Out of reach for a moment: asked again on the next beat, until the code is over.
                        if (e.issue != PhoneIssue.Unavailable) throw e
                        null
                    }
                    if (grant != null) {
                        redeemed = true
                        code = null
                        secret = null
                        val (id, added) = keep(grant)
                        tell(AnalyticsEvent.SignInCompleted(SignedInWith.HappyCloud, isNewAccount = null, surface, SignInProvider.QrCode))
                        if (added) Analytics.record(AnalyticsEvent.CloudServerJoined(CloudJoinVia.SignIn), serverAccount(id))
                        step = PhoneStep.Opening(claim.emoji, id)
                        return@launch
                    }
                    delay(PhoneSignInSpec.POLL_MILLIS)
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: PhoneFailure) {
                fail(e.issue, e.status)
            } catch (_: Exception) {
                fail(PhoneIssue.Unavailable)
            }
        }
    }

    private fun fail(issue: PhoneIssue, status: Int? = null) {
        // Only before redemption can Unavailable keep the code and secret for Try again.
        if (issue != PhoneIssue.Unavailable) {
            letGo()
            code = null
        }
        tell(AnalyticsEvent.SignInFailed(SignInMethod.HappyCloud, signInError(issue, status), SignInProvider.QrCode))
        step = PhoneStep.Failed(issue, needsNewCode = redeemed && issue == PhoneIssue.Unavailable)
    }

    /** This try's end, once, as the Happy Cloud account's (no server yet). */
    private fun tell(event: AnalyticsEvent) {
        if (told) return
        told = true
        Analytics.record(event, AnalyticsAccount.HappyCloud(null, null, null))
    }

    /** The computer stops waiting for this phone: on Cancel and whenever the page goes unredeemed. */
    private fun letGo() {
        val request = code ?: return
        val mine = secret ?: return
        val api = api ?: return
        secret = null
        if (redeemed) return
        // Not this ViewModel's scope, which is cancelled as the page goes.
        CoroutineScope(SupervisorJob() + Dispatchers.IO).launch { withContext(NonCancellable) { api.cancel(request, mine) } }
    }

    fun cancel() {
        // Left while the claim was out or waiting on the computer.
        if (work != null && (step == PhoneStep.Claiming || step is PhoneStep.Confirm)) {
            tell(AnalyticsEvent.SignInCancelled(SignInFlow.HappyCloud, surface, SignInProvider.QrCode))
        }
        work?.cancel()
        letGo()
    }

    public override fun onCleared() {
        cancel()
        code = null
    }
}

@Composable
internal fun PhoneSignInEntry(graph: AppGraph, nav: NavHostController, entry: NavBackStackEntry) {
    val request = viewModel<PhoneSignInRequest>(entry)
    val account = graph.cloudAccount
    val api = graph.phoneSignIn
    val leave = { if (nav.currentBackStackEntry == entry) nav.popBackStack() }
    val close = {
        request.cancel()
        leave()
    }
    val start = {
        if (api != null && account != null) {
            request.start(api, graph.signInSurface(), graph::analyticsAccount) { keepPhoneGrant(it, account, graph.agentConnections, graph.serverAuth) }
        }
    }
    OnboardingStepShown(OnboardingStep.QrSignIn, surface = { graph.signInSurface() }, account = { AnalyticsAccount.HappyCloud(null, null, null) })
    LaunchedEffect(request) { if (!request.started) start() }
    val step = request.step
    // Confirmed on the computer: that server opens, and its stack takes this one's place. Nothing here says so.
    LaunchedEffect((step as? PhoneStep.Opening)?.id) {
        val id = (step as? PhoneStep.Opening)?.id ?: return@LaunchedEffect
        graph.openSignedIn(id).await()
        if (nav.currentBackStack.value.any { it.destination.hasRoute<PhoneSignInRoute>() }) {
            if (!nav.popBackStack<HomeRoute>(inclusive = false)) leave()
        }
    }
    BackHandler(onBack = close)
    PhoneSignInScreen(step, onCancel = close, onRetry = start)
}

/**
 * A computer signing this phone in, in the Happy Cloud frame ([CloudFrame],
 * pinned and raised, as the onboarding steps): the TV, "Confirm on your
 * computer", the four emoji the computer shows too, in one row, and Cancel
 * alone. No Approve, no Done: the computer confirms, and the server opens
 * here by itself. A code that is over says so with OK; one that couldn't be
 * asked offers Try again.
 */
@Composable
internal fun PhoneSignInScreen(step: PhoneStep, onCancel: () -> Unit, onRetry: () -> Unit) {
    val failed = (step as? PhoneStep.Failed)?.issue
    val needsNewCode = step is PhoneStep.Failed && step.needsNewCode
    val retry = failed == PhoneIssue.Unavailable && !needsNewCode
    val emoji = when (step) {
        is PhoneStep.Confirm -> step.emoji
        is PhoneStep.Opening -> step.emoji
        else -> null
    }
    CloudFrame(
        title = stringResource(if (failed != null) R.string.team_server_failed else R.string.phone_sign_in_title),
        body = when (failed) {
            null -> stringResource(R.string.phone_sign_in_body)
            PhoneIssue.Invalid -> stringResource(R.string.pairing_error_invalid_code)
            PhoneIssue.Gone -> stringResource(R.string.phone_sign_in_gone)
            PhoneIssue.Denied -> stringResource(R.string.phone_sign_in_denied)
            PhoneIssue.Unavailable -> if (needsNewCode) stringResource(R.string.phone_sign_in_rescan) else networkProblem(R.string.team_server_error_unreachable)
        },
        onBack = onCancel,
        art = R.raw.state_tv,
        primary = when {
            failed == null -> null
            retry -> CloudAction(stringResource(R.string.team_server_try_again), onRetry, control = com.slopus.happy.analytics.Control.Retry)
            else -> CloudAction(stringResource(R.string.common_ok), onCancel, control = com.slopus.happy.analytics.Control.Close)
        },
        secondary = CloudAction(stringResource(R.string.common_cancel), onCancel, enabled = step !is PhoneStep.Opening, control = com.slopus.happy.analytics.Control.Cancel)
            .takeUnless { failed != null && !retry },
        pinActions = true,
        raised = true,
        keepsSecondaryRoom = true,
    ) {
        when {
            emoji != null -> Row(
                Modifier.fillMaxWidth().testTag(PhoneSignInTags.EMOJI).semantics { contentDescription = emoji.joinToString(" ") },
                horizontalArrangement = Arrangement.spacedBy(PhoneSignInSpec.emojiGap, androidx.compose.ui.Alignment.CenterHorizontally),
            ) {
                for (glyph in emoji) Text(glyph, style = PhoneSignInSpec.emoji)
            }
            failed == null -> Box(Modifier.testTag(PhoneSignInTags.SPINNER)) { Spinner() }
        }
    }
}
