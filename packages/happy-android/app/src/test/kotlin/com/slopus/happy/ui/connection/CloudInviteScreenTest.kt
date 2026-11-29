package com.slopus.happy.ui.connection

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.DpRect
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.CloudInvitePreview
import com.slopus.happy.connection.CloudInviteRefusal
import com.slopus.happy.connection.CloudInviter
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.PHONE_WIDTH
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.components.ToastTags
import com.slopus.happy.ui.start.StartSpec
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/** An invite link's Join screen, as each step reads, and one layout for them all. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class CloudInviteScreenTest {
    @get:Rule val rule = createComposeRule()

    private val taps = mutableListOf<String>()
    private val acme = CloudServer(id = "", name = "acme", url = "", displayName = "Acme")
    /** 5 December 2026, 10:00 UTC. */
    private val expiresAt = 1_796_464_800_000L
    private val preview = CloudInvitePreview(acme, roleName = "Viewer", inviter = CloudInviter("Ada Lovelace", image = null), expiresAt = expiresAt)
    private var step by mutableStateOf<CloudInviteStep>(CloudInviteStep.Loading)
    private var signedIn by mutableStateOf(true)
    private var failureClosed by mutableStateOf(false)

    private fun screen(first: CloudInviteStep, signedIn: Boolean = true) {
        step = first
        this.signedIn = signedIn
        rule.setHappyContent {
            CloudInviteScreen(
                step = step,
                signedIn = this.signedIn,
                image = { null },
                onJoin = { taps += "join" },
                onRetry = { taps += "retry" },
                onOtherAccount = { taps += "other" },
                onBack = { taps += "back" },
                failureClosed = failureClosed,
                onCloseFailure = { taps += "close"; failureClosed = true },
            )
        }
    }

    @Test
    fun theServerItsRoleAndWhoInvited() {
        screen(CloudInviteStep.Ready(preview))
        // Desktop's words.
        rule.onNodeWithText("Join Acme").assertExists()
        rule.onNodeWithText("@acme · You’ll join as Viewer.").assertExists()
        rule.onNodeWithText("Ada Lovelace invited you").assertExists()
        // No picture: the inviter's initials.
        rule.onNodeWithText("AL").assertExists()
        rule.onNodeWithText("Join").performClick()
        rule.onNodeWithText("Not now").performClick()
        assertEquals(listOf("join", "back"), taps)
    }

    /** While it is asked for, and when it couldn't be: desktop's titles. */
    @Test
    fun loadingAndFailingSayWhatIsHappening() {
        screen(CloudInviteStep.Loading)
        rule.onNodeWithText("Opening your invitation").assertExists()
        rule.onNodeWithText("Asking Happy Cloud…").assertExists()
        step = CloudInviteStep.Unloaded(CloudException.Reason.Unreachable)
        rule.waitForIdle()
        rule.onNodeWithText("Couldn’t connect").assertExists()
        rule.onNodeWithText("Not now").assertExists()
    }

    @Test
    fun signedOutJoinSaysItSignsInFirst() {
        screen(CloudInviteStep.Ready(preview), signedIn = false)
        rule.onNodeWithText("Sign in to join").performClick()
        assertEquals(listOf("join"), taps)
    }

    /**
     * The offer says when it runs out, with the server, the role and who
     * invited, before any sign-in, while it joins, and still when the
     * accept couldn't be asked (that is said over the top). Why the invite
     * is over takes its place, in the same room.
     */
    @Test
    fun theOfferSaysWhenItRunsOut() {
        val expires = "Expires ${inviteExpiry(expiresAt, java.util.Locale.US)}."
        screen(CloudInviteStep.Ready(preview), signedIn = false)
        rule.onNodeWithText(expires).assertExists()
        rule.node(CloudTags.INVITE_EXPIRY).assertExists()
        rule.onNodeWithText("Sign in to join").assertExists()
        signedIn = true
        step = CloudInviteStep.Ready(preview, joining = true)
        rule.waitForIdle()
        rule.onNodeWithText(expires).assertExists()

        step = CloudInviteStep.Ready(preview, failure = CloudException.Reason.Unreachable)
        rule.waitForIdle()
        rule.onNodeWithText(expires).assertExists()
        rule.node(CloudTags.INVITE_PROBLEM).assertDoesNotExist()
        step = CloudInviteStep.Refused(CloudInviteRefusal.Expired, preview)
        rule.waitForIdle()
        rule.onNodeWithText(expires).assertDoesNotExist()
        rule.node(CloudTags.INVITE_EXPIRY).assertDoesNotExist()
        rule.node(CloudTags.INVITE_PROBLEM).assertExists()

        // The service didn't say: the offer says nothing of it.
        step = CloudInviteStep.Ready(preview.copy(expiresAt = null))
        rule.waitForIdle()
        rule.onNodeWithText("Expires", substring = true).assertDoesNotExist()
        rule.onNodeWithText("Join").assertExists()
    }

    /** A date and a time as the locale writes them, in the phone's time zone. */
    @Test
    fun theExpiryIsWrittenAsTheLocaleDoes() {
        val utc = java.util.TimeZone.getTimeZone("UTC")
        val american = inviteExpiry(expiresAt, java.util.Locale.US, utc)
        assertEquals(american, true, "Dec 5, 2026" in american && "10:00" in american)
        val german = inviteExpiry(expiresAt, java.util.Locale.GERMANY, utc)
        assertEquals(german, true, "05.12.2026" in german && "10:00" in german)
        val tokyo = inviteExpiry(expiresAt, java.util.Locale.US, java.util.TimeZone.getTimeZone("Asia/Tokyo"))
        assertEquals(tokyo, true, "Dec 5, 2026" in tokyo && "7:00" in tokyo)
    }

    /**
     * Why an invite can't be used is the service's own sentence where it
     * answered with one, from the preview or from the accept; the app's
     * where nothing was asked (a link with no usable token) or nothing
     * came. Another address's keeps the app's, which names the address.
     */
    @Test
    fun aRefusalSaysTheServicesOwnSentence() {
        screen(CloudInviteStep.Refused(CloudInviteRefusal.Expired, sentence = "This invitation expired on 19 November."))
        rule.onNodeWithText("Invitation expired").assertExists()
        rule.onNodeWithText("This invitation expired on 19 November.").assertExists()
        rule.onNodeWithText("This invite has expired. Ask whoever sent it for a new link.").assertDoesNotExist()

        step = CloudInviteStep.Refused(CloudInviteRefusal.Unknown, preview, sentence = "No such invitation.")
        rule.waitForIdle()
        rule.onNodeWithText("Invalid invitation").assertExists()
        rule.onNodeWithText("No such invitation.").assertExists()

        // A link with no usable token: nothing was asked, so the words are the app's.
        step = CloudInviteStep.Refused(CloudInviteRefusal.Unknown)
        rule.waitForIdle()
        rule.onNodeWithText("Invalid invitation").assertExists()
        rule.onNodeWithText("This invite link isn’t valid. Check that you opened the whole link.").assertExists()

        step = CloudInviteStep.Refused(CloudInviteRefusal.EmailMismatch("s…@…"), preview, sentence = "Wrong email.")
        rule.waitForIdle()
        rule.onNodeWithText("This invite was sent to ${CloudEmail.unbroken("s…@…")}. Sign in with that email to join.").assertExists()
        rule.onNodeWithText("Wrong email.").assertDoesNotExist()
    }

    /** Closed: titled by why, with the sentence under it, no Join, and OK as the one way out. */
    @Test
    fun anInviteThatCantBeUsedIsTitledByWhy() {
        val closed = listOf(
            CloudInviteRefusal.Unknown to ("Invalid invitation" to "This invite link isn’t valid. Check that you opened the whole link."),
            CloudInviteRefusal.Expired to ("Invitation expired" to "This invite has expired. Ask whoever sent it for a new link."),
            CloudInviteRefusal.Revoked to ("Invitation revoked" to "This invite was withdrawn. Ask whoever sent it for a new link."),
            CloudInviteRefusal.UsedUp to ("Invitation used up" to "This invite has already been used. Ask whoever sent it for a new link."),
            CloudInviteRefusal.Accepted to ("Invitation already accepted" to "This invite has already been accepted. If it was you, the server is in your list."),
        )
        screen(CloudInviteStep.Loading)
        for ((refusal, words) in closed) {
            step = CloudInviteStep.Refused(refusal)
            rule.waitForIdle()
            rule.onNodeWithText(words.first).assertExists()
            rule.onNodeWithText(words.second).assertExists()
            rule.onNodeWithText("Join").assertDoesNotExist()
            rule.onNodeWithText("Sign in to join").assertDoesNotExist()
            rule.onNodeWithText("Not now").assertDoesNotExist()
        }
        rule.onNodeWithText("OK").performClick()
        assertEquals(listOf("back"), taps)
    }

    /**
     * The accept couldn't be asked: the offer stays as it is, its button
     * Try again (the same press as Join), and why is a toast over the top
     * of the screen, in nothing's way and nobody's room. Closing it tells
     * the caller; closed, it stays away while the button still says Try
     * again.
     */
    @Test
    fun anAcceptThatFailedSaysSoOverTheTopAndOffersTryAgain() {
        screen(CloudInviteStep.Ready(preview))
        val offer = layout()
        rule.node(ToastTags.TOAST).assertDoesNotExist()
        step = CloudInviteStep.Ready(preview, failure = CloudException.Reason.Unreachable)
        rule.waitForIdle()
        rule.onNodeWithText("Join Acme").assertExists()
        rule.node(ToastTags.TEXT).assertTextEquals("Happy Cloud couldn't be reached. Check your connection and try again.")
        assertEquals("the failure moved something", offer, layout())
        val toast = rule.node(ToastTags.TOAST).bounds
        assertDp("at the top", 12.dp, toast.top)
        assertEquals("above the title, over the picture", true, toast.bottom < rule.node(CloudTags.TITLE).bounds.top)
        // Not in the screen's own words, and not where the invite's end is said.
        rule.node(CloudTags.INVITE_PROBLEM).assertDoesNotExist()
        rule.onNodeWithText("Join").assertDoesNotExist()
        rule.node(ToastTags.CLOSE).performClick()
        rule.waitForIdle()
        assertEquals(listOf("close"), taps)
        rule.node(ToastTags.TOAST).assertDoesNotExist()
        assertEquals(offer, layout())
        rule.onNodeWithText("Try again").performClick()
        assertEquals(listOf("close", "join"), taps)
    }

    /** The preview couldn't be had: said over the top the same way, and Try again loads it again. */
    @Test
    fun aPreviewThatFailedOffersTryAgain() {
        screen(CloudInviteStep.Loading)
        val loading = layout()
        step = CloudInviteStep.Unloaded(CloudException.Reason.Unreachable)
        rule.waitForIdle()
        rule.node(ToastTags.TEXT).assertTextEquals("Happy Cloud couldn't be reached. Check your connection and try again.")
        assertEquals(loading, layout())
        rule.onNodeWithText("Try again").performClick()
        assertEquals(listOf("retry"), taps)
    }

    /**
     * Where an invite ended is the screen's own sentence: in its place
     * under the details, as wide as the column, in the text's colour (not
     * the red of a failure), with no pill and no toast.
     */
    @Test
    fun whereAnInviteEndedIsPlainWordsInTheirPlace() {
        screen(CloudInviteStep.Ready(preview))
        val expiry = rule.node(CloudTags.INVITE_EXPIRY).bounds
        for (refusal in listOf(CloudInviteRefusal.Expired, CloudInviteRefusal.Revoked, CloudInviteRefusal.UsedUp, CloudInviteRefusal.Accepted, CloudInviteRefusal.Unknown, CloudInviteRefusal.EmailMismatch("s…@…"))) {
            step = CloudInviteStep.Refused(refusal, preview)
            rule.waitForIdle()
            rule.node(ToastTags.TOAST).assertDoesNotExist()
            val sentence = rule.node(CloudTags.INVITE_PROBLEM)
            assertDp("$refusal: where the offer's note was", expiry.top, sentence.bounds.top)
            assertDp("$refusal: as wide as the column", (PHONE_WIDTH - 48).dp, sentence.bounds.width)
            val results = ArrayList<TextLayoutResult>()
            sentence.fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action!!(results)
            val style = results.single().layoutInput.style
            assertEquals("$refusal: the screen's text colour", StartSpec.lightText, style.color)
            assertEquals("$refusal: regular weight", FontWeight.Normal, style.fontWeight ?: FontWeight.Normal)
        }
    }

    /** The session gone on the accept: the offer, signed out, and that the sign-in is over said over the top. */
    @Test
    fun aSessionGoneOffersSignInToJoin() {
        screen(CloudInviteStep.Ready(preview, failure = CloudException.Reason.SignInRequired), signedIn = false)
        rule.node(ToastTags.TEXT).assertTextEquals("Your sign-in to this server has expired. Sign in again.")
        rule.onNodeWithText("Try again").assertDoesNotExist()
        rule.onNodeWithText("Sign in to join").performClick()
        assertEquals(listOf("join"), taps)
    }

    @Test
    fun anotherAddressesInviteOffersAnotherAccount() {
        screen(CloudInviteStep.Refused(CloudInviteRefusal.EmailMismatch("s…@…"), preview))
        rule.onNodeWithText("Use your invited email").assertExists()
        rule.onNodeWithText("This invite was sent to ${CloudEmail.unbroken("s…@…")}. Sign in with that email to join.").assertExists()
        rule.onNodeWithText("Sign in with another email").performClick()
        assertEquals(listOf("other"), taps)
    }

    /** Where the title, the details, the note's room and both buttons' places are: what no step and no toast may move. */
    private fun layout(): List<DpRect> {
        // The detail lines are centred, so only their width follows what they say.
        fun DpRect.rows() = DpRect(0.dp, top, 0.dp, bottom)
        return listOf(
            rule.node(CloudTags.TITLE).bounds,
            rule.node(CloudTags.INVITER).bounds.rows(),
            rule.node(CloudTags.PRIMARY).bounds,
        )
    }

    /** Steve's rule: scenes don't jump. The title, the details and both buttons stay put through every step, a toast over them or not. */
    @Test
    fun everyStepKeepsOneLayout() {
        val steps = listOf(
            CloudInviteStep.Loading,
            CloudInviteStep.Ready(preview),
            CloudInviteStep.Ready(preview, joining = true),
            CloudInviteStep.Joined(acme, signIn = 1),
            CloudInviteStep.Ready(preview.copy(expiresAt = null)),
            CloudInviteStep.Ready(preview, failure = CloudException.Reason.Unreachable),
            CloudInviteStep.Ready(preview, failure = CloudException.Reason.SignInRequired),
            CloudInviteStep.Unloaded(CloudException.Reason.Unreachable),
            CloudInviteStep.Refused(CloudInviteRefusal.Expired),
            CloudInviteStep.Refused(CloudInviteRefusal.Expired, preview, sentence = "This invitation expired on 19 November."),
            CloudInviteStep.Refused(CloudInviteRefusal.Revoked),
            CloudInviteStep.Refused(CloudInviteRefusal.UsedUp),
            CloudInviteStep.Refused(CloudInviteRefusal.Accepted),
            CloudInviteStep.Refused(CloudInviteRefusal.Unknown),
            CloudInviteStep.Refused(CloudInviteRefusal.EmailMismatch("s…@…"), preview),
        )
        screen(steps.first(), signedIn = false)
        val first = layout()
        for (next in steps.drop(1)) {
            step = next
            rule.waitForIdle()
            assertEquals("$next", first, layout())
        }
    }
}
