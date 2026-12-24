package com.slopus.happy.ui.connection

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.slopus.happy.analytics.Analytics
import com.slopus.happy.analytics.AnalyticsAccount
import com.slopus.happy.analytics.AnalyticsEvent
import com.slopus.happy.analytics.JoinError
import com.slopus.happy.analytics.JoinFailedVia
import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.CloudInvite
import com.slopus.happy.connection.CloudInviteException
import com.slopus.happy.connection.CloudInviteLink
import com.slopus.happy.connection.CloudInvitePreview
import com.slopus.happy.connection.CloudInviteRefusal
import com.slopus.happy.connection.CloudInviteService
import com.slopus.happy.connection.CloudServer
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

/** Where an invite's Join screen stands. */
sealed interface CloudInviteStep {
    data object Loading : CloudInviteStep

    /** The preview couldn't be had (offline, the service down): Try again. */
    data class Unloaded(val reason: CloudException.Reason) : CloudInviteStep

    /** The offer: the server, who invited, the role and the expiry. [joining] while the accept runs, [failure] when the last one failed for no reason the invite gives. */
    data class Ready(val preview: CloudInvitePreview, val joining: Boolean = false, val failure: CloudException.Reason? = null) : CloudInviteStep

    /**
     * The invite can't be used, and says why: [sentence] is the service's
     * own words for it, null when nothing was asked (a link with no usable
     * token) or it sent none. [preview] when it was read before the accept
     * refused it.
     */
    data class Refused(val refusal: CloudInviteRefusal, val preview: CloudInvitePreview? = null, val sentence: String? = null) : CloudInviteStep

    /**
     * Accepted: the account [signIn] signed in is on [server] now. The end
     * of the invite: nothing here asks the service again. Adding and
     * opening the server is the server sign-in's, with its own Try again,
     * which never accepts.
     */
    data class Joined(val server: CloudServer, val signIn: Long) : CloudInviteStep
}

/**
 * One invite link, from its preview to its accept, by the state machine
 * every Happy client shares:
 *
 * - a link with no usable token ([CloudInviteLink.Malformed]) is
 *   [CloudInviteStep.Refused] as unknown at once, and nothing is asked;
 * - [CloudInviteStep.Loading] previews it with no session: refused,
 *   [CloudInviteStep.Refused]; out of reach, [CloudInviteStep.Unloaded],
 *   whose Try again is [load];
 * - [CloudInviteStep.Ready] offers it, before any sign-in. [join] accepts
 *   when the account is signed in; signed out it asks for the sign-in, and
 *   that press is the consent, for this invite and the sign-in step it
 *   opens: the accept follows a sign-in begun there by itself;
 * - the accept, as the account that was signed in when it began and no
 *   other: joined, [CloudInviteStep.Joined]; refused,
 *   [CloudInviteStep.Refused] (another address's can [signInAgain]); the
 *   session gone (401) or the account changed, the offer again, to be
 *   pressed again; out of reach, the offer with its failure, whose Try
 *   again is [join].
 *
 * The consent is narrow (contract v2 §2). It is spent by a sign-in begun
 * after the press and landing while its sign-in step is still up, and by
 * nothing else: one begun before the press, anywhere in the app, accepts
 * nothing however late it lands. It ends, with nothing accepted, the
 * moment that step is left ([signInStepLeft]), the screen closes or a
 * newer link takes it ([close]). So nothing is accepted without a press on
 * [join] or [signInAgain]. The token is held here only.
 */
class CloudInviteFlow(
    link: CloudInviteLink,
    private val service: CloudInviteService,
    private val scope: CoroutineScope,
    /** `cloud_server_join_failed`, as an invite is refused or its accept fails. */
    private val joinFailed: (JoinError) -> Unit = { Analytics.record(AnalyticsEvent.CloudServerJoinFailed(JoinFailedVia.InviteLink, it), AnalyticsAccount.HappyCloud(null, null, null)) },
) {
    private val invite = link as? CloudInvite

    var step by mutableStateOf<CloudInviteStep>(if (invite == null) CloudInviteStep.Refused(CloudInviteRefusal.Unknown) else CloudInviteStep.Loading)
        private set

    /**
     * "Sign in to join" was pressed: the sign-ins begun by then
     * ([CloudInviteService.signInMark]). Only one begun after it is
     * accepted for; null with no consent standing.
     */
    private var consent: Long? = null
    private var work: Job? = null

    /**
     * The person closed what the last failure said ([closeFailure]), or
     * acted on it: it is not said again. Each new try ([load], the accept)
     * may say its own.
     */
    var failureClosed by mutableStateOf(false)
        private set

    fun closeFailure() {
        failureClosed = true
    }

    init {
        if (invite == null) joinFailed(JoinError.Invalid)
        load()
        scope.launch { service.signIn.collect(::signedIn) }
    }

    /** The preview, and its Try again. Never once the accept is out or answered: that step is over. */
    fun load() {
        val invite = invite ?: return
        if (step is CloudInviteStep.Joined || (step as? CloudInviteStep.Ready)?.joining == true) return
        work?.cancel()
        failureClosed = false
        step = CloudInviteStep.Loading
        work = scope.launch {
            step = try {
                CloudInviteStep.Ready(service.previewInvite(invite))
            } catch (e: CancellationException) {
                throw e
            } catch (e: CloudInviteException) {
                joinFailed(joinError(e.refusal))
                CloudInviteStep.Refused(e.refusal, sentence = e.sentence)
            } catch (e: CloudException) {
                CloudInviteStep.Unloaded(e.reason)
            }
        }
    }

    /** Join, and Try again after an accept that couldn't be asked: accepts now when signed in; otherwise [onSignIn] opens the sign-in step, and the accept follows a sign-in begun there. */
    fun join(onSignIn: () -> Unit) {
        val ready = step as? CloudInviteStep.Ready ?: return
        if (ready.joining) return
        val signIn = service.signIn.value
        if (signIn == null) {
            // Pressed again: what the last try said is put away as the sign-in opens.
            failureClosed = true
            consent = service.signInMark()
            onSignIn()
            return
        }
        consent = null
        accept(ready.preview, signIn)
    }

    /** The invite was another address's: sign in again ([onSignIn], after the caller signs the account out), then accept. */
    fun signInAgain(onSignIn: () -> Unit) {
        val refused = step as? CloudInviteStep.Refused ?: return
        if (refused.refusal !is CloudInviteRefusal.EmailMismatch) return
        val preview = refused.preview
        if (preview != null) step = CloudInviteStep.Ready(preview) else load()
        consent = service.signInMark()
        onSignIn()
    }

    /**
     * The sign-in step [join] or [signInAgain] opened is no longer on top:
     * told as it happens, before any animation. It closes itself as its
     * sign-in lands, so one that has landed by now is this consent's and
     * is accepted for; otherwise the person left it (Back, a failure given
     * up on) and the consent ends here: a sign-in landing later, even the
     * one begun there, accepts nothing.
     */
    fun signInStepLeft() {
        signedIn(service.signIn.value)
        consent = null
    }

    /** The screen closed, or a newer link took it: no consent stands (the holder cancels what was running). */
    fun close() {
        consent = null
    }

    /** The account is signed in as [signIn] (null: signed out). The accept follows only with consent standing, and only a sign-in begun after it was given. */
    private fun signedIn(signIn: Long?) {
        val mark = consent ?: return
        // Begun before the press (elsewhere in the app, an earlier try): not this consent's, which stands for its own.
        if (signIn == null || signIn <= mark) return
        consent = null
        (step as? CloudInviteStep.Ready)?.takeIf { !it.joining }?.let { accept(it.preview, signIn) }
    }

    private fun accept(preview: CloudInvitePreview, signIn: Long) {
        val invite = invite ?: return
        work?.cancel()
        failureClosed = false
        step = CloudInviteStep.Ready(preview, joining = true)
        work = scope.launch {
            step = try {
                CloudInviteStep.Joined(service.acceptInvite(invite, signIn), signIn)
            } catch (e: CancellationException) {
                throw e
            } catch (e: CloudInviteException) {
                joinFailed(joinError(e.refusal))
                CloudInviteStep.Refused(e.refusal, preview, e.sentence)
            } catch (e: CloudException) {
                if (e.reason != CloudException.Reason.SignInRequired) {
                    joinFailed(if (e.reason == CloudException.Reason.Unreachable) JoinError.Unreachable else JoinError.Unknown)
                }
                // The session gone on the way (a 401), or the account changed: the offer again, for whoever is there now to press anew.
                CloudInviteStep.Ready(preview, failure = e.reason)
            }
        }
    }
}

/** An invite's refusal as `cloud_server_join_failed` names it. */
internal fun joinError(refusal: CloudInviteRefusal): JoinError = when (refusal) {
    CloudInviteRefusal.Expired -> JoinError.Expired
    CloudInviteRefusal.Revoked -> JoinError.Revoked
    CloudInviteRefusal.UsedUp -> JoinError.UsedUp
    CloudInviteRefusal.Accepted -> JoinError.AlreadyAccepted
    CloudInviteRefusal.Unknown -> JoinError.Invalid
    is CloudInviteRefusal.EmailMismatch -> JoinError.EmailMismatch
}

/**
 * The invite link that came in, waiting for its screen to take it: in
 * memory only, never in a route or saved state, so it never outlives the
 * process.
 */
object CloudInvites {
    private val inbox = MutableStateFlow<CloudInviteLink?>(null)
    val pending: StateFlow<CloudInviteLink?> get() = inbox

    fun offer(invite: CloudInviteLink) {
        inbox.value = invite
    }

    fun take(): CloudInviteLink? = inbox.value.also { inbox.value = null }

    /**
     * The invite screen's holder while its back stack entry lives: who the
     * back stack's changes are told to ([CloudInviteWatch]). In memory only,
     * as the invite is.
     */
    internal var screen: CloudInviteHolder? = null
}
