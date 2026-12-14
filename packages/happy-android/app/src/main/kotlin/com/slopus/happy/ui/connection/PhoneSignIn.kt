package com.slopus.happy.ui.connection

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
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
import com.slopus.happy.connection.PhoneCode
import com.slopus.happy.connection.PhoneConfirmation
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
    /**
     * Claimed, and this phone confirms: the person compares [emoji] with the
     * computer's and says They match or They don't match, neither a
     * default. [sending] while They match is told to the server.
     */
    class Compare(val emoji: List<String>, val sending: Boolean = false) : PhoneStep
    /** Confirmed on the computer: the server opens, and this page shows nothing new meanwhile. */
    class Opening(val emoji: List<String>, val id: String) : PhoneStep
    class Failed(val issue: PhoneIssue) : PhoneStep
}

object PhoneSignInSpec {
    /** How often the phone asks whether the computer has confirmed (the contract's 2 s). */
    const val POLL_MILLIS = 2_000L
    val emoji = happyTextStyle(fontSize = 44, lineHeight = 56)
    val emojiGap = 16.dp
    /** Between the emoji and the two answers under them. */
    val answersGap = 24.dp
}

object PhoneSignInTags {
    const val EMOJI = "phoneSignIn.emoji"
    const val SPINNER = "phoneSignIn.spinner"
    const val MATCH = "phoneSignIn.match"
    const val MISMATCH = "phoneSignIn.mismatch"
}

/**
 * One code's claim, from the scan to the server it signs this phone in to.
 * The secret is made here, per code, and never leaves memory; the claim is
 * cancelled at the API whenever the page goes before it was redeemed.
 */
internal class PhoneSignInRequest : ViewModel() {
    var code: PhoneCode? = null
    var step by mutableStateOf<PhoneStep>(PhoneStep.Claiming)
        private set
    private var secret: PhoneSecret? = null
    private var api: PhoneSignInApi? = null
    private var work: Job? = null
    private var redeemed = false
    /** The person's answer to [PhoneStep.Compare]: true for They match. */
    private var answer: kotlinx.coroutines.CompletableDeferred<Boolean>? = null
    val started: Boolean get() = work != null

    /** They match: only from [PhoneStep.Compare], once. */
    fun match() {
        val compare = step as? PhoneStep.Compare ?: return
        if (compare.sending) return
        step = PhoneStep.Compare(compare.emoji, sending = true)
        answer?.complete(true)
    }

    /** They don't match: the claim is let go at the server, and nothing is confirmed. */
    fun mismatch() {
        if (step !is PhoneStep.Compare) return
        answer?.complete(false)
        cancel()
    }

    fun start(api: PhoneSignInApi, keep: suspend (com.slopus.happy.connection.PhoneGrant) -> String) {
        val request = code ?: run { step = PhoneStep.Failed(PhoneIssue.Invalid); return }
        this.api = api
        val mine = secret ?: PhoneSecret.random().also { secret = it }
        step = PhoneStep.Claiming
        work = viewModelScope.launch {
            try {
                // The same secret again is the same claim: a retry after a lost answer is answered as the first was.
                val claim = api.claim(request, mine)
                if (claim.confirmation == PhoneConfirmation.Phone) {
                    // This phone confirms: nothing is sent until the person says the four emoji match.
                    val said = kotlinx.coroutines.CompletableDeferred<Boolean>().also { answer = it }
                    step = PhoneStep.Compare(claim.emoji)
                    val left = claim.expiresAt - System.currentTimeMillis()
                    val matched = kotlinx.coroutines.withTimeoutOrNull(left.coerceAtLeast(0L)) { said.await() } ?: throw PhoneFailure(PhoneIssue.Gone)
                    if (!matched) return@launch
                    // The same secret again is the same confirmation: a lost answer is asked again, until the code is over.
                    while (true) {
                        if (System.currentTimeMillis() >= claim.expiresAt) throw PhoneFailure(PhoneIssue.Gone)
                        val confirmed = try {
                            api.confirm(request, mine)
                            true
                        } catch (e: PhoneFailure) {
                            if (e.issue != PhoneIssue.Unavailable) throw e
                            false
                        }
                        if (confirmed) break
                        delay(PhoneSignInSpec.POLL_MILLIS)
                    }
                }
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
                        step = PhoneStep.Opening(claim.emoji, keep(grant))
                        return@launch
                    }
                    delay(PhoneSignInSpec.POLL_MILLIS)
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: PhoneFailure) {
                fail(e.issue)
            } catch (_: Exception) {
                fail(PhoneIssue.Unavailable)
            }
        }
    }

    private fun fail(issue: PhoneIssue) {
        // A code that is over needs a new one; Unavailable keeps it (and its secret) for Try again.
        if (issue != PhoneIssue.Unavailable) {
            letGo()
            code = null
        }
        step = PhoneStep.Failed(issue)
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
            request.start(api) { grant ->
                keepPhoneGrant(grant, account, graph.agentConnections, graph.serverAuth)
                    // A computer set this phone up: no Setup desktop app to offer on this server.
                    .also { graph.cloudOnboardingMarks.desktopSettled(grant.origin.value) }
            }
        }
    }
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
    PhoneSignInScreen(step, onCancel = close, onRetry = start, onMatch = request::match, onMismatch = { request.mismatch(); leave() })
}

/**
 * A computer signing this phone in, in the Happy Cloud frame ([CloudFrame],
 * pinned and raised, as the onboarding steps): the TV, then the four emoji
 * the computer shows too, in one row. Where this phone confirms
 * ([PhoneStep.Compare]): "Do the emoji match?", what to check, and They
 * match over They don't match under the emoji, the same neutral pill, width
 * and weight, neither a default (Kirill); They match spins while it is
 * sent. Where the computer confirms (a code from before): "Confirm on your
 * computer" and Cancel alone, no Approve and no Done. Either way the server
 * opens here by itself once it is confirmed. A code that is over says so
 * with OK; one that couldn't be asked offers Try again.
 */
@Composable
internal fun PhoneSignInScreen(
    step: PhoneStep,
    onCancel: () -> Unit,
    onRetry: () -> Unit,
    onMatch: () -> Unit = {},
    onMismatch: () -> Unit = {},
) {
    val failed = (step as? PhoneStep.Failed)?.issue
    val compare = step as? PhoneStep.Compare
    val emoji = when (step) {
        is PhoneStep.Confirm -> step.emoji
        is PhoneStep.Compare -> step.emoji
        is PhoneStep.Opening -> step.emoji
        else -> null
    }
    val dark = com.slopus.happy.ui.theme.HappyTheme.colors.dark
    val ink = if (dark) com.slopus.happy.ui.start.StartSpec.darkText else com.slopus.happy.ui.start.StartSpec.lightText
    CloudFrame(
        title = stringResource(when {
            failed != null -> R.string.team_server_failed
            compare != null -> R.string.emoji_match_title
            else -> R.string.phone_sign_in_title
        }),
        body = when (failed) {
            null -> stringResource(if (compare != null) R.string.phone_sign_in_compare else R.string.phone_sign_in_body)
            PhoneIssue.Invalid -> stringResource(R.string.pairing_error_invalid_code)
            PhoneIssue.Gone -> stringResource(R.string.phone_sign_in_gone)
            PhoneIssue.Denied -> stringResource(R.string.phone_sign_in_denied)
            PhoneIssue.Unavailable -> stringResource(R.string.team_server_error_unreachable)
        },
        onBack = onCancel,
        art = R.raw.state_tv,
        primary = when (failed) {
            null -> null
            PhoneIssue.Unavailable -> CloudAction(stringResource(R.string.team_server_try_again), onRetry)
            else -> CloudAction(stringResource(R.string.common_ok), onCancel)
        },
        secondary = CloudAction(stringResource(R.string.common_cancel), onCancel, enabled = step !is PhoneStep.Opening)
            .takeUnless { failed != null && failed != PhoneIssue.Unavailable || compare != null },
        pinActions = true,
        raised = true,
        keepsSecondaryRoom = compare == null,
    ) {
        when {
            emoji != null -> {
                EmojiRow(emoji, Modifier.testTag(PhoneSignInTags.EMOJI))
                if (compare != null) {
                    androidx.compose.foundation.layout.Spacer(Modifier.height(PhoneSignInSpec.answersGap))
                    MatchAnswers(
                        ink = ink,
                        sending = compare.sending,
                        onMatch = onMatch,
                        onMismatch = onMismatch,
                        matchTag = PhoneSignInTags.MATCH,
                        mismatchTag = PhoneSignInTags.MISMATCH,
                    )
                }
            }
            failed == null -> Box(Modifier.testTag(PhoneSignInTags.SPINNER)) { Spinner() }
        }
    }
}

/** Four emoji in one row, read out as one ("🦊 🌵 🚲 🍋"). */
@Composable
internal fun EmojiRow(emoji: List<String>, modifier: Modifier = Modifier) {
    Row(
        modifier.fillMaxWidth().semantics { contentDescription = emoji.joinToString(" ") },
        horizontalArrangement = Arrangement.spacedBy(PhoneSignInSpec.emojiGap, androidx.compose.ui.Alignment.CenterHorizontally),
    ) {
        for (glyph in emoji) Text(glyph, style = PhoneSignInSpec.emoji)
    }
}

/**
 * They match over They don't match: two equal answers, the same neutral
 * pill ([NeutralAction]) at the column's width, neither filled nor first in
 * weight (Kirill), so the emoji decide and not the button. [sending]: They
 * match was pressed and is on its way; neither takes another tap.
 */
@Composable
internal fun MatchAnswers(
    ink: androidx.compose.ui.graphics.Color,
    sending: Boolean,
    onMatch: () -> Unit,
    onMismatch: () -> Unit,
    matchTag: String,
    mismatchTag: String,
) {
    androidx.compose.foundation.layout.Column(Modifier.fillMaxWidth()) {
        NeutralAction(stringResource(R.string.pairing_match), { if (!sending) onMatch() }, ink, Modifier.testTag(matchTag), loading = sending)
        androidx.compose.foundation.layout.Spacer(Modifier.height(PairingSpec.actionGap))
        NeutralAction(stringResource(R.string.pairing_mismatch), { if (!sending) onMismatch() }, ink, Modifier.testTag(mismatchTag), enabled = !sending)
    }
}
