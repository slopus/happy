package com.slopus.happy.ui.connection

import com.slopus.happy.analytics.JoinError
import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.CloudInvite
import com.slopus.happy.connection.CloudInviteException
import com.slopus.happy.connection.CloudInviteLink
import com.slopus.happy.connection.CloudInvitePreview
import com.slopus.happy.connection.CloudInviteRefusal
import com.slopus.happy.connection.CloudInviteService
import com.slopus.happy.connection.CloudServer
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * One invite against the state machine every Happy client shares: the
 * preview before any sign-in, Join signed in or out, each reason an invite
 * can't be used, and Try again asking only the step that failed. Nothing
 * is accepted without a press, and the press on "Sign in to join" is a
 * narrow consent (contract v2 §2): for a sign-in begun after it, landing
 * while its sign-in step is still up, as that account and no other.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class CloudInviteFlowTest {
    private val invite = CloudInvite("AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde")
    private val acme = CloudServer(id = "s1", name = "acme", url = "https://acme.happy-clusters.com", displayName = "Acme")
    private val preview = CloudInvitePreview(acme.copy(id = "", url = ""), roleName = "Viewer", expiresAt = 1_800_000_000_000)

    /** The account as an invite sees it: sign-ins numbered as they begin ([begin]), each landing, or not, later ([land]). */
    private class Service(signedIn: Boolean) : CloudInviteService {
        private var begun = if (signedIn) 1L else 0L
        override val signIn = MutableStateFlow(if (signedIn) 1L else null)
        var previewAnswer: suspend () -> CloudInvitePreview = { error("unset") }
        var acceptAnswer: suspend () -> CloudServer = { error("unset") }
        val calls = mutableListOf<String>()

        override fun signInMark() = begun

        /** A sign-in begins (a provider pressed, a code sent off to be checked): its number, to land with. */
        fun begin(): Long = ++begun

        fun land(attempt: Long) {
            signIn.value = attempt
        }

        fun signOut() {
            signIn.value = null
        }

        override suspend fun previewInvite(invite: CloudInvite): CloudInvitePreview {
            calls += "preview ${invite.token.take(4)}"
            return previewAnswer()
        }

        override suspend fun acceptInvite(invite: CloudInvite, signIn: Long): CloudServer {
            calls += "accept ${invite.token.take(4)} as $signIn"
            return acceptAnswer()
        }
    }

    private fun service(signedIn: Boolean) = Service(signedIn).apply { previewAnswer = { preview }; acceptAnswer = { acme } }
    private fun TestScope.flow(service: Service) = CloudInviteFlow(invite, service, backgroundScope)

    /** A link at the invite's address with no usable token: "Invalid invitation", and the API is asked nothing, then or on any press. */
    @Test
    fun aMalformedLinkIsRefusedWithoutAsking() = runTest(UnconfinedTestDispatcher()) {
        val service = Service(signedIn = true)
        val flow = CloudInviteFlow(CloudInviteLink.Malformed, service, backgroundScope)
        assertEquals(CloudInviteStep.Refused(CloudInviteRefusal.Unknown), flow.step)
        flow.load()
        flow.join { error("no sign-in") }
        flow.signInAgain { error("no sign-in") }
        service.signOut()
        service.land(service.begin())
        flow.signInStepLeft()
        assertEquals(CloudInviteStep.Refused(CloudInviteRefusal.Unknown), flow.step)
        assertEquals(emptyList<String>(), service.calls)
    }

    /**
     * `cloud_server_join_failed`: a link with no token, each refusal as it
     * is previewed or accepted, and an accept out of reach; a preview that
     * couldn't be had, or a join that went, tells nothing.
     */
    @Test
    fun aJoinThatFailsIsToldWithWhy() = runTest(UnconfinedTestDispatcher()) {
        val told = mutableListOf<JoinError>()
        CloudInviteFlow(CloudInviteLink.Malformed, Service(signedIn = true), backgroundScope) { told += it }
        assertEquals(listOf(JoinError.Invalid), told)
        val refusals = listOf(
            CloudInviteRefusal.Expired to JoinError.Expired,
            CloudInviteRefusal.Revoked to JoinError.Revoked,
            CloudInviteRefusal.UsedUp to JoinError.UsedUp,
            CloudInviteRefusal.Accepted to JoinError.AlreadyAccepted,
            CloudInviteRefusal.Unknown to JoinError.Invalid,
            CloudInviteRefusal.EmailMismatch(null) to JoinError.EmailMismatch,
        )
        for ((refusal, error) in refusals) {
            told.clear()
            val previewed = service(signedIn = true).apply { previewAnswer = { throw CloudInviteException(refusal) } }
            CloudInviteFlow(invite, previewed, backgroundScope) { told += it }
            val accepted = service(signedIn = true).apply { acceptAnswer = { throw CloudInviteException(refusal) } }
            CloudInviteFlow(invite, accepted, backgroundScope) { told += it }.join { }
            assertEquals(listOf(error, error), told)
        }
        told.clear()
        val away = service(signedIn = true).apply { acceptAnswer = { throw CloudException(CloudException.Reason.Unreachable) } }
        CloudInviteFlow(invite, away, backgroundScope) { told += it }.join { }
        val unloaded = service(signedIn = true).apply { previewAnswer = { throw CloudException(CloudException.Reason.Unreachable) } }
        CloudInviteFlow(invite, unloaded, backgroundScope) { told += it }
        CloudInviteFlow(invite, service(signedIn = true), backgroundScope) { told += it }.join { }
        assertEquals(listOf(JoinError.Unreachable), told)
    }

    /** The offer is read with no session, and opening the link joins nothing, signed in or out. */
    @Test
    fun openingALinkOnlyPreviews() = runTest(UnconfinedTestDispatcher()) {
        for (signedIn in listOf(true, false)) {
            val service = service(signedIn)
            assertEquals(CloudInviteStep.Ready(preview), flow(service).step)
            assertEquals(listOf("preview AbCd"), service.calls)
        }
    }

    @Test
    fun signedInJoinAcceptsAndLandsOnTheServer() = runTest(UnconfinedTestDispatcher()) {
        val service = service(signedIn = true)
        val flow = flow(service)
        assertEquals(CloudInviteStep.Ready(preview), flow.step)
        var signIns = 0
        flow.join { signIns++ }
        assertEquals(CloudInviteStep.Joined(acme, signIn = 1), flow.step)
        assertEquals(0, signIns)
        assertEquals(listOf("preview AbCd", "accept AbCd as 1"), service.calls)
    }

    @Test
    fun signedOutJoinSignsInFirstThenAcceptsTheSameInviteAsThatAccount() = runTest(UnconfinedTestDispatcher()) {
        val service = service(signedIn = false)
        val flow = flow(service)
        var signIns = 0
        flow.join { signIns++ }
        assertEquals(1, signIns)
        assertEquals(CloudInviteStep.Ready(preview), flow.step)
        assertEquals(listOf("preview AbCd"), service.calls)
        service.land(service.begin())
        assertEquals(CloudInviteStep.Joined(acme, signIn = 1), flow.step)
        assertEquals(listOf("preview AbCd", "accept AbCd as 1"), service.calls)
    }

    @Test
    fun aSignInWithoutJoinAcceptsNothing() = runTest(UnconfinedTestDispatcher()) {
        val service = service(signedIn = false)
        val flow = flow(service)
        service.land(service.begin())
        flow.signInStepLeft()
        assertEquals(CloudInviteStep.Ready(preview), flow.step)
        assertEquals(listOf("preview AbCd"), service.calls)
    }

    /**
     * A sign-in begun before the press, anywhere in the app, is not the
     * one consented to: landing while the invite waits it accepts
     * nothing, and it doesn't spend the consent either, which is still
     * there for a sign-in begun from the invite's own step.
     */
    @Test
    fun aSignInBegunBeforeThePressAcceptsNothingAndSpendsNothing() = runTest(UnconfinedTestDispatcher()) {
        val service = service(signedIn = false)
        val flow = flow(service)
        val elsewhere = service.begin()
        flow.join {}
        service.land(elsewhere)
        assertEquals(CloudInviteStep.Ready(preview), flow.step)
        assertEquals(listOf("preview AbCd"), service.calls)
        // The step is still up, and its own sign-in lands: that one is accepted for, as itself.
        service.land(service.begin())
        assertEquals(CloudInviteStep.Joined(acme, signIn = 2), flow.step)
        assertEquals(listOf("preview AbCd", "accept AbCd as 2"), service.calls)
    }

    /** One begun before the press and landing with the step: the step closes on it, and nothing is accepted without a press as that account. */
    @Test
    fun theStepClosingOnASignInBegunBeforeThePressAcceptsNothing() = runTest(UnconfinedTestDispatcher()) {
        val service = service(signedIn = false)
        val flow = flow(service)
        val elsewhere = service.begin()
        flow.join {}
        service.land(elsewhere)
        flow.signInStepLeft()
        assertEquals(CloudInviteStep.Ready(preview), flow.step)
        assertEquals(listOf("preview AbCd"), service.calls)
        // Signed in now, Join is the press that accepts.
        flow.join { error("no sign-in") }
        assertEquals(CloudInviteStep.Joined(acme, signIn = 1), flow.step)
    }

    /** Cancelling one provider and trying another, without leaving the step, is the same consent. */
    @Test
    fun anotherProviderAfterACancelledOneIsStillTheSameConsent() = runTest(UnconfinedTestDispatcher()) {
        val service = service(signedIn = false)
        val flow = flow(service)
        flow.join {}
        service.begin() // Cancelled: it never lands.
        service.land(service.begin())
        assertEquals(CloudInviteStep.Joined(acme, signIn = 2), flow.step)
        assertEquals(listOf("preview AbCd", "accept AbCd as 2"), service.calls)
    }

    /** Leaving the sign-in step ends the consent there and then: even the sign-in begun in it, landing later, accepts nothing. */
    @Test
    fun leavingTheSignInStepEndsTheConsentAtOnce() = runTest(UnconfinedTestDispatcher()) {
        val service = service(signedIn = false)
        val flow = flow(service)
        var signIns = 0
        flow.join { signIns++ }
        val late = service.begin()
        flow.signInStepLeft()
        service.land(late)
        assertEquals(CloudInviteStep.Ready(preview), flow.step)
        assertEquals(listOf("preview AbCd"), service.calls)
        // Signed in now, Join is the press that accepts.
        flow.join { signIns++ }
        assertEquals(1, signIns)
        assertEquals(CloudInviteStep.Joined(acme, signIn = 1), flow.step)
    }

    /**
     * The step closes itself as its sign-in lands, and the two can come in
     * either order: told the step is gone before it has seen the sign-in,
     * the flow accepts for it all the same, once.
     */
    @Test
    fun theStepClosingAsItsOwnSignInLandsAcceptsOnce() = runTest(StandardTestDispatcher()) {
        val service = service(signedIn = false)
        val flow = flow(service)
        runCurrent()
        flow.join {}
        service.land(service.begin())
        // Not yet seen by the flow's own watch of the account.
        assertEquals(listOf("preview AbCd"), service.calls)
        flow.signInStepLeft()
        runCurrent()
        assertEquals(CloudInviteStep.Joined(acme, signIn = 1), flow.step)
        assertEquals(listOf("preview AbCd", "accept AbCd as 1"), service.calls)
    }

    /** The screen closed, or a newer link took it: nothing of this invite is accepted, whatever lands. */
    @Test
    fun closingEndsTheConsent() = runTest(UnconfinedTestDispatcher()) {
        val service = service(signedIn = false)
        val flow = flow(service)
        flow.join {}
        val late = service.begin()
        flow.close()
        service.land(late)
        flow.signInStepLeft()
        assertEquals(CloudInviteStep.Ready(preview), flow.step)
        assertEquals(listOf("preview AbCd"), service.calls)
    }

    /** Each refusal says why, in the service's own sentence when it sent one. */
    @Test
    fun eachRefusalOfThePreviewSaysWhy() = runTest(UnconfinedTestDispatcher()) {
        for (refusal in listOf(CloudInviteRefusal.Expired, CloudInviteRefusal.Revoked, CloudInviteRefusal.UsedUp, CloudInviteRefusal.Accepted, CloudInviteRefusal.Unknown)) {
            for (sentence in listOf("The service's own words.", null)) {
                val service = Service(signedIn = true).apply { previewAnswer = { throw CloudInviteException(refusal, sentence) } }
                val flow = flow(service)
                assertEquals(CloudInviteStep.Refused(refusal, sentence = sentence), flow.step)
                // Closed: no Join.
                flow.join { error("no sign-in") }
                flow.signInAgain { error("no sign-in") }
                assertEquals(listOf("preview AbCd"), service.calls)
            }
        }
    }

    @Test
    fun eachRefusalOfTheAcceptSaysWhyOverTheOffer() = runTest(UnconfinedTestDispatcher()) {
        for (refusal in listOf(CloudInviteRefusal.Expired, CloudInviteRefusal.Revoked, CloudInviteRefusal.UsedUp, CloudInviteRefusal.Accepted, CloudInviteRefusal.Unknown)) {
            val service = service(signedIn = true).apply { acceptAnswer = { throw CloudInviteException(refusal, "The service's own words.") } }
            val flow = flow(service)
            flow.join {}
            assertEquals(CloudInviteStep.Refused(refusal, preview, "The service's own words."), flow.step)
        }
    }

    @Test
    fun anotherAddressCanSignInAgainAndJoin() = runTest(UnconfinedTestDispatcher()) {
        val mismatch = CloudInviteRefusal.EmailMismatch("s…@…")
        val service = service(signedIn = true).apply { acceptAnswer = { throw CloudInviteException(mismatch) } }
        val flow = flow(service)
        flow.join {}
        assertEquals(CloudInviteStep.Refused(mismatch, preview), flow.step)
        // The screen signs the account out, then asks for the sign-in.
        service.signOut()
        var signIns = 0
        flow.signInAgain { signIns++ }
        assertEquals(1, signIns)
        assertEquals(CloudInviteStep.Ready(preview), flow.step)
        service.acceptAnswer = { acme }
        service.land(service.begin())
        assertEquals(CloudInviteStep.Joined(acme, signIn = 2), flow.step)
        assertEquals(listOf("preview AbCd", "accept AbCd as 1", "accept AbCd as 2"), service.calls)
    }

    /** "Sign in with another email", then back out of the sign-in: the offer, signed out, and nothing accepted later without a press. */
    @Test
    fun anotherAddressThenTheSignInStepLeftIsTheOfferAgain() = runTest(UnconfinedTestDispatcher()) {
        val mismatch = CloudInviteRefusal.EmailMismatch("s…@…")
        val service = service(signedIn = true).apply { acceptAnswer = { throw CloudInviteException(mismatch) } }
        val flow = flow(service)
        flow.join {}
        service.signOut()
        flow.signInAgain {}
        val late = service.begin()
        flow.signInStepLeft()
        assertEquals(CloudInviteStep.Ready(preview), flow.step)
        service.acceptAnswer = { acme }
        service.land(late)
        assertEquals(CloudInviteStep.Ready(preview), flow.step)
        assertEquals(listOf("preview AbCd", "accept AbCd as 1"), service.calls)
    }

    /** An accept that couldn't be asked keeps the offer with its failure; Try again is the same press, and asks the accept, not the preview. */
    @Test
    fun anAcceptThatCouldntBeAskedTriesTheAcceptAgain() = runTest(UnconfinedTestDispatcher()) {
        val service = service(signedIn = true).apply { acceptAnswer = { throw CloudException(CloudException.Reason.Unreachable) } }
        val flow = flow(service)
        flow.join {}
        assertEquals(CloudInviteStep.Ready(preview, failure = CloudException.Reason.Unreachable), flow.step)
        service.acceptAnswer = { acme }
        flow.join { error("no sign-in") }
        assertEquals(CloudInviteStep.Joined(acme, signIn = 1), flow.step)
        assertEquals(listOf("preview AbCd", "accept AbCd as 1", "accept AbCd as 1"), service.calls)
    }

    @Test
    fun anUnreachableServiceOffersTryAgain() = runTest(UnconfinedTestDispatcher()) {
        val service = Service(signedIn = true).apply { previewAnswer = { throw CloudException(CloudException.Reason.Unreachable) } }
        val flow = flow(service)
        assertEquals(CloudInviteStep.Unloaded(CloudException.Reason.Unreachable), flow.step)
        service.previewAnswer = { preview }
        flow.load()
        assertEquals(CloudInviteStep.Ready(preview), flow.step)
        assertEquals(listOf("preview AbCd", "preview AbCd"), service.calls)
    }

    /**
     * What a failure said is put away by its close button, and by the
     * press that tries again; each new try says its own, the same failure
     * straight after included. Signed out, "Sign in to join" puts it away
     * as it opens the sign-in.
     */
    @Test
    fun aFailureIsSaidUntilItIsClosedOrTriedAgain() = runTest(UnconfinedTestDispatcher()) {
        val service = service(signedIn = true).apply { acceptAnswer = { throw CloudException(CloudException.Reason.Unreachable) } }
        val flow = flow(service)
        assertEquals(false, flow.failureClosed)
        flow.join {}
        assertEquals(CloudInviteStep.Ready(preview, failure = CloudException.Reason.Unreachable), flow.step)
        assertEquals("said", false, flow.failureClosed)
        flow.closeFailure()
        assertEquals(true, flow.failureClosed)
        assertEquals("closing it changes nothing else", CloudInviteStep.Ready(preview, failure = CloudException.Reason.Unreachable), flow.step)
        // The same failure again, at once: said again.
        flow.join {}
        assertEquals(CloudInviteStep.Ready(preview, failure = CloudException.Reason.Unreachable), flow.step)
        assertEquals(false, flow.failureClosed)

        // The session gone: the offer signed out, saying so, until "Sign in to join" is pressed.
        service.acceptAnswer = { service.signOut(); throw CloudException(CloudException.Reason.SignInRequired) }
        flow.join {}
        assertEquals(CloudInviteStep.Ready(preview, failure = CloudException.Reason.SignInRequired), flow.step)
        assertEquals(false, flow.failureClosed)
        flow.join {}
        assertEquals("put away as the sign-in opens", true, flow.failureClosed)

        // The preview's failure, the same way.
        val offline = Service(signedIn = true).apply { previewAnswer = { throw CloudException(CloudException.Reason.Unreachable) } }
        val unloaded = flow(offline)
        assertEquals(CloudInviteStep.Unloaded(CloudException.Reason.Unreachable), unloaded.step)
        assertEquals(false, unloaded.failureClosed)
        unloaded.closeFailure()
        assertEquals(true, unloaded.failureClosed)
        unloaded.load()
        assertEquals(CloudInviteStep.Unloaded(CloudException.Reason.Unreachable), unloaded.step)
        assertEquals(false, unloaded.failureClosed)
    }

    /**
     * Try again repeats only the step that failed (contract v2 §6). Once
     * the accept has answered, the invite is over: adding and opening the
     * server is the server sign-in's to retry, and no press, sign-in or
     * Try again here asks the service for anything again. While the accept
     * is out, nothing starts the preview over or sends a second one.
     */
    @Test
    fun onceTheAcceptIsOutOrAnsweredNothingAsksAgain() = runTest(UnconfinedTestDispatcher()) {
        val answer = CompletableDeferred<CloudServer>()
        val service = service(signedIn = true).apply { acceptAnswer = { answer.await() } }
        val flow = flow(service)
        flow.join {}
        assertEquals(CloudInviteStep.Ready(preview, joining = true), flow.step)
        flow.load()
        flow.join { error("no sign-in") }
        assertEquals(CloudInviteStep.Ready(preview, joining = true), flow.step)
        assertEquals(listOf("preview AbCd", "accept AbCd as 1"), service.calls)

        answer.complete(acme)
        assertEquals(CloudInviteStep.Joined(acme, signIn = 1), flow.step)
        flow.load()
        flow.join { error("no sign-in") }
        flow.signInAgain { error("no sign-in") }
        flow.signInStepLeft()
        service.signOut()
        service.land(service.begin())
        assertEquals(CloudInviteStep.Joined(acme, signIn = 1), flow.step)
        assertEquals(listOf("preview AbCd", "accept AbCd as 1"), service.calls)
    }

    /** A 401 on the accept: the offer again, signed out. Signing in by itself accepts nothing; "Sign in to join" does. */
    @Test
    fun aSessionGoneOnTheAcceptIsTheOfferSignedOut() = runTest(UnconfinedTestDispatcher()) {
        val service = service(signedIn = true)
        service.acceptAnswer = { service.signOut(); throw CloudException(CloudException.Reason.SignInRequired) }
        val flow = flow(service)
        flow.join {}
        assertEquals(CloudInviteStep.Ready(preview, failure = CloudException.Reason.SignInRequired), flow.step)
        service.acceptAnswer = { acme }
        service.land(service.begin())
        assertEquals("no press, no accept", CloudInviteStep.Ready(preview, failure = CloudException.Reason.SignInRequired), flow.step)
        assertEquals(listOf("preview AbCd", "accept AbCd as 1"), service.calls)

        service.signOut()
        var signIns = 0
        flow.join { signIns++ }
        assertEquals(1, signIns)
        service.land(service.begin())
        assertEquals(CloudInviteStep.Joined(acme, signIn = 3), flow.step)
        assertEquals(listOf("preview AbCd", "accept AbCd as 1", "accept AbCd as 3"), service.calls)
    }

    /**
     * The account changed while the accept was out (the service refuses to
     * send it as anyone but who pressed): the offer again, and whoever is
     * signed in now joins only by their own press, as themselves.
     */
    @Test
    fun theAccountChangingDuringTheAcceptIsTheOfferAgainForAPress() = runTest(UnconfinedTestDispatcher()) {
        val service = service(signedIn = true)
        service.acceptAnswer = { service.land(service.begin()); throw CloudException(CloudException.Reason.SignInRequired) }
        val flow = flow(service)
        flow.join {}
        assertEquals(CloudInviteStep.Ready(preview, failure = CloudException.Reason.SignInRequired), flow.step)
        assertEquals(listOf("preview AbCd", "accept AbCd as 1"), service.calls)
        service.acceptAnswer = { acme }
        flow.join { error("no sign-in") }
        assertEquals(CloudInviteStep.Joined(acme, signIn = 2), flow.step)
        assertEquals(listOf("preview AbCd", "accept AbCd as 1", "accept AbCd as 2"), service.calls)
    }
}
