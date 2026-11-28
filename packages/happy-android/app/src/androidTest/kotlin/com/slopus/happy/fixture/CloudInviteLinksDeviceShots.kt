package com.slopus.happy.fixture

import android.content.ClipData
import android.content.ClipboardManager
import android.view.KeyEvent
import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.UiDevice
import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.CloudInvitePreview
import com.slopus.happy.connection.CloudInviteRefusal
import com.slopus.happy.connection.CloudInviter
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.EmailSignIn
import com.slopus.happy.ui.components.ToastTags
import com.slopus.happy.ui.connection.CloudEmailCodeScreen
import com.slopus.happy.ui.connection.CloudInviteScreen
import com.slopus.happy.ui.connection.CloudInviteStep
import com.slopus.happy.ui.connection.CloudTags
import com.slopus.happy.ui.theme.HappyTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/**
 * An invite link's screen in each of its states, and the email code step,
 * on a device with its own fonts, keyboard and clipboard: what didn't work
 * is a toast over the top that moves nothing, and a code arriving whole in
 * the field (the system's Paste, the keyboard committing a line of text)
 * is read for its six digits. Captured to the app's files under
 * `device-evidence/cloud-invite-links/`.
 */
@RunWith(AndroidJUnit4::class)
class CloudInviteLinksDeviceShots {
    @get:Rule
    val rule = createAndroidComposeRule<ComponentActivity>()

    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val device = UiDevice.getInstance(instrumentation)
    private val evidence = File(instrumentation.targetContext.filesDir, "device-evidence/cloud-invite-links").apply { mkdirs() }

    private fun shot(name: String) {
        rule.waitForIdle()
        Thread.sleep(1200)
        device.takeScreenshot(File(evidence, "$name.png"))
    }

    private fun bounds(tag: String) = rule.onNodeWithTag(tag, useUnmergedTree = true).getUnclippedBoundsInRoot()
    private fun toastShown() = rule.onAllNodes(hasTestTag(ToastTags.TOAST), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    /**
     * Every state in one layout: the title, the details and the buttons
     * stay where they are, with the device's own text metrics. What only
     * failed this time is a toast over the top; where an invite ended is
     * the screen's own sentence, in its place.
     */
    @Test
    fun theInviteScreenInEachState() {
        val acme = CloudServer(id = "", name = "acme", url = "", displayName = "Acme")
        // A week from now, as the service would say: the offer says when it runs out.
        val preview = CloudInvitePreview(acme, roleName = "Member", inviter = CloudInviter("Ada Lovelace", image = null), expiresAt = System.currentTimeMillis() + 7 * 24 * 3_600_000L)
        var step by mutableStateOf<CloudInviteStep>(CloudInviteStep.Loading)
        var signedIn by mutableStateOf(false)
        var closed by mutableStateOf(false)
        rule.setContent {
            HappyTheme {
                CloudInviteScreen(step = step, signedIn = signedIn, image = { null }, onJoin = {}, onRetry = {}, onOtherAccount = {}, onBack = {}, failureClosed = closed, onCloseFailure = { closed = true })
            }
        }
        val states = listOf(
            Triple("invite-offered-signed-out", CloudInviteStep.Ready(preview), false),
            Triple("invite-offered-signed-in", CloudInviteStep.Ready(preview), true),
            Triple("invite-joining", CloudInviteStep.Ready(preview, joining = true), true),
            Triple("invite-accept-failed-toast", CloudInviteStep.Ready(preview, failure = CloudException.Reason.Unreachable), true),
            Triple("invite-sign-in-ended-toast", CloudInviteStep.Ready(preview, failure = CloudException.Reason.SignInRequired), false),
            Triple("invite-preview-failed-toast", CloudInviteStep.Unloaded(CloudException.Reason.Unreachable), false),
            Triple("invite-closed-invalid", CloudInviteStep.Refused(CloudInviteRefusal.Unknown), false),
            Triple("invite-closed-expired", CloudInviteStep.Refused(CloudInviteRefusal.Expired), false),
            // The service's own sentence for it, in place of the app's.
            Triple("invite-closed-expired-service-sentence", CloudInviteStep.Refused(CloudInviteRefusal.Expired, sentence = "This invitation expired on November 19, 2026."), false),
            Triple("invite-offered-no-expiry", CloudInviteStep.Ready(preview.copy(expiresAt = null)), false),
            Triple("invite-closed-revoked", CloudInviteStep.Refused(CloudInviteRefusal.Revoked), false),
            Triple("invite-closed-used-up", CloudInviteStep.Refused(CloudInviteRefusal.UsedUp), false),
            Triple("invite-closed-accepted", CloudInviteStep.Refused(CloudInviteRefusal.Accepted), false),
            Triple("invite-mismatch", CloudInviteStep.Refused(CloudInviteRefusal.EmailMismatch("a…@example.com"), preview), true),
        )
        fun layout() = listOf(CloudTags.TITLE, CloudTags.INVITE_SERVER, CloudTags.PRIMARY).map { tag -> bounds(tag).let { it.top to it.bottom } }
        rule.waitForIdle()
        val first = layout()
        val moved = ArrayList<String>()
        val toasts = ArrayList<String>()
        for ((name, next, account) in states) {
            step = next
            signedIn = account
            shot(name)
            if (layout() != first) moved += name
            if (toastShown()) toasts += name
        }
        assertEquals("states whose title, details or button moved", emptyList<String>(), moved)
        assertEquals("only what failed this time is a toast", listOf("invite-accept-failed-toast", "invite-sign-in-ended-toast", "invite-preview-failed-toast"), toasts)

        // Its close button puts it away, and the offer under it is as it was.
        step = CloudInviteStep.Ready(preview, failure = CloudException.Reason.Unreachable)
        signedIn = true
        rule.waitForIdle()
        assertTrue(toastShown())
        rule.onNodeWithTag(ToastTags.CLOSE, useUnmergedTree = true).performClick()
        shot("invite-accept-failed-toast-closed")
        assertEquals(false, toastShown())
        assertEquals(first, layout())
    }

    /**
     * The code step idle, then told its code was wrong, then that a new
     * one was sent: the same positions in all three, to the pixel. Verify,
     * Resend code and Change email are at the bottom in that order, and
     * nothing else is on the step.
     */
    @Test
    fun theCodeStepIsWhereItIsWithAToastOrWithout() {
        var outcome by mutableStateOf<EmailSignIn?>(null)
        var code by mutableStateOf("")
        rule.setContent {
            HappyTheme {
                CloudEmailCodeScreen(
                    email = "ada@example.com", code = code, busy = false, outcome = outcome, wait = 0, resendWait = 42,
                    onCode = { code = it; outcome = null }, onVerify = {}, onResend = {}, onChangeEmail = {}, onBack = {}, onDismiss = { outcome = null },
                )
            }
        }
        fun layout() = listOf(CloudTags.TITLE, CloudTags.EMAIL_CODE, CloudTags.PRIMARY, CloudTags.SECONDARY, CloudTags.TERTIARY).map(::bounds)
        rule.waitForIdle()
        val idle = layout()
        assertTrue("Verify, Resend code, Change email, top to bottom", idle[2].bottom <= idle[3].top && idle[3].bottom <= idle[4].top)
        shot("code-step-idle")
        for ((name, answer) in listOf(
            "code-step-wrong-code-toast" to EmailSignIn.InvalidCode,
            "code-step-unreachable-toast" to EmailSignIn.Failed(CloudException.Reason.Unreachable),
            "code-step-rate-limited-toast" to EmailSignIn.RateLimited(30, "Too many requests. Try again later."),
            "code-step-resent-notice" to EmailSignIn.Sent,
        )) {
            outcome = answer
            shot(name)
            assertTrue(toastShown())
            assertEquals("$name moved something", idle, layout())
        }
        rule.onNodeWithTag(ToastTags.CLOSE, useUnmergedTree = true).performClick()
        rule.waitForIdle()
        Thread.sleep(600)
        assertEquals(false, toastShown())
        assertEquals(idle, layout())
    }

    /**
     * A code the system puts in the field: the keyboard committing a whole
     * line (its clipboard suggestion does exactly this), and the system's
     * own Paste of a copied mail. The field takes the six digits and the
     * step checks them, as typing would; the app itself reads no clipboard.
     */
    @Test
    fun aCodeTheSystemPutsInTheFieldIsChecked() {
        val checked = ArrayList<String>()
        var code by mutableStateOf("")
        rule.setContent {
            HappyTheme {
                CloudEmailCodeScreen(
                    email = "ada@example.com", code = code, busy = false, outcome = null, wait = 0, resendWait = 42,
                    onCode = { entered -> if (entered.length == 6 && entered != code) checked += entered; code = entered },
                    onVerify = {}, onResend = {}, onChangeEmail = {}, onBack = {},
                )
            }
        }
        // The keyboard commits the line on its clipboard chip.
        rule.onNodeWithTag(CloudTags.EMAIL_CODE, useUnmergedTree = true).performTextInput("Your code is 493021")
        rule.onNodeWithTag(CloudTags.EMAIL_CODE, useUnmergedTree = true).assertTextEquals("493021")
        assertEquals(listOf("493021"), checked)
        shot("code-step-code-from-keyboard")

        // A mail copied in the mail app, then the system's Paste into the focused field.
        val clipboard = instrumentation.targetContext.getSystemService(ClipboardManager::class.java)
        instrumentation.runOnMainSync {
            clipboard.setPrimaryClip(ClipData.newPlainText("mail", "Sign in to Happy\n\nYour code is 118204. It expires in 10 minutes.\n\nIf you didn’t ask for it, ignore this email."))
        }
        // The system's own "copied" preview, out of the capture.
        Thread.sleep(8000)
        rule.onNodeWithTag(CloudTags.EMAIL_CODE, useUnmergedTree = true).performClick()
        rule.waitForIdle()
        device.pressKeyCode(KeyEvent.KEYCODE_PASTE)
        rule.waitForIdle()
        Thread.sleep(800)
        rule.onNodeWithTag(CloudTags.EMAIL_CODE, useUnmergedTree = true).assertTextEquals("118204")
        assertEquals(listOf("493021", "118204"), checked)
        shot("code-step-code-pasted-by-the-system")
    }
}
