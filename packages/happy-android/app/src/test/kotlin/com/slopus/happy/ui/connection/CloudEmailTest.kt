package com.slopus.happy.ui.connection

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasAnyDescendant
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.EmailSignIn
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.PHONE_WIDTH
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.components.HeaderTags
import com.slopus.happy.ui.components.ToastTags
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/**
 * Continue with email's two steps on Happy Cloud's gradient: the address
 * with Send code, then the 6-digit code with Verify, Resend (a minute after
 * each code) and Change email under them. What typing can fix is said in the
 * field's status line; the rest (a wait, a new code sent, no network) is a
 * toast over the top; neither moves anything; a 429's wait is on its buttons too. The code step has no
 * Paste and no "Open email app": a code arriving whole in the field, by
 * the keyboard's or the system's own means, is read for its six digits.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class CloudEmailTest {
    @get:Rule val rule = createComposeRule()

    private val taps = mutableListOf<String>()
    private var outcome by mutableStateOf<EmailSignIn?>(null)
    private var wait by mutableStateOf(0L)
    private var resendWait by mutableStateOf(0L)
    private var busy by mutableStateOf(false)

    private fun emailStep() = rule.setHappyContent {
        var email by androidx.compose.runtime.remember { mutableStateOf("") }
        CloudEmailScreen(
            email = email,
            busy = busy,
            outcome = outcome,
            wait = wait,
            onEmail = { email = it },
            onSend = { taps += "send $email" },
            onBack = { taps += "back" },
            onDismiss = { taps += "dismiss"; outcome = null },
        )
    }

    /** The code the screen was last given, as its caller holds it. */
    private var code by mutableStateOf("")

    private fun codeStep(density: Density? = null) = rule.setHappyContent {
        CompositionLocalProvider(LocalDensity provides (density ?: LocalDensity.current)) {
            CloudEmailCodeScreen(
                email = "ada@example.com",
                code = code,
                busy = busy,
                outcome = outcome,
                wait = wait,
                resendWait = resendWait,
                onCode = { code = it; taps += "code $it" },
                onVerify = { taps += "verify $code" },
                onResend = { taps += "resend" },
                onChangeEmail = { taps += "change" },
                onBack = { taps += "back" },
                onDismiss = { taps += "dismiss"; outcome = null },
            )
        }
    }

    /** Where everything on the code step is: what a toast must leave alone. */
    private fun codeLayout() = listOf(CloudTags.TITLE, CloudTags.EMAIL_CODE, CloudTags.PRIMARY, CloudTags.SECONDARY, CloudTags.TERTIARY).map { rule.node(it).bounds }

    private fun label(tag: String, text: String) = rule.node(tag).assert(hasAnyDescendant(hasText(text)))

    /** The column's 363 (411 less 24 a side), the field 58 tall, Send code right under its status line. */
    @Test
    fun theEmailStepAsksForAnAddress() {
        emailStep()
        rule.onNodeWithText("Sign in with email").assertExists()
        rule.onNodeWithText("We’ll email you a 6-digit code. No password needed.").assertExists()
        val field = rule.node(CloudTags.EMAIL).bounds
        assertDp("field as wide as the column", (PHONE_WIDTH - 48).dp, field.width)
        assertDp("field 58 tall", 58.dp, field.height)
        val send = rule.node(CloudTags.PRIMARY).bounds
        // The status line 8 under the field, its 20 kept, then 24.
        assertDp("send under the kept status line", field.bottom + (8 + 20 + 24).dp, send.top)
        rule.node(CloudTags.EMAIL).assertIsFocused()
        assertDp("send centred", (PHONE_WIDTH / 2f).dp, (send.left + send.right) / 2)
        rule.node(CloudTags.EMAIL).assert(SemanticsMatcher.expectValue(SemanticsProperties.ContentType, ContentType.EmailAddress))
        // Nothing worth sending yet.
        label(CloudTags.PRIMARY, "Send code")
        rule.node(CloudTags.PRIMARY).assertIsNotEnabled()
        rule.node(CloudTags.EMAIL).performTextInput("ada")
        rule.node(CloudTags.PRIMARY).assertIsNotEnabled()
        rule.node(CloudTags.EMAIL).performTextInput("@example.com")
        rule.node(CloudTags.PRIMARY).assertIsEnabled().performClick()
        rule.node(HeaderTags.LEFT).performClick()
        assertEquals(listOf("send ada@example.com", "back"), taps)
    }

    /** Gone back to, the address is there with the cursor after it, not before. */
    @Test
    fun theCursorIsAfterTheAddressAlreadyThere() {
        rule.setHappyContent { CloudEmailScreen("ada@example.com", false, null, 0, {}, {}, {}) }
        rule.node(CloudTags.EMAIL).assertIsFocused()
        assertEquals(androidx.compose.ui.text.TextRange(15), rule.node(CloudTags.EMAIL).fetchSemanticsNode().config[SemanticsProperties.TextSelectionRange])
    }

    /** An address that isn't one is said under the field; any other refusal is a toast over the step's top: the field and Send code are where they were, and its close tells the caller. */
    @Test
    fun theEmailStepSaysWhyItWasRefused() {
        emailStep()
        val before = listOf(CloudTags.TITLE, CloudTags.EMAIL, CloudTags.PRIMARY).map { rule.node(it).bounds }
        val said = listOf(
            EmailSignIn.Unavailable to "Email sign-in isn’t working right now. Try again in a moment.",
            EmailSignIn.Unsupported("Email sign-in is not configured.") to "Email sign-in is not configured.",
            EmailSignIn.Unsupported(null) to "Email sign-in isn’t available yet.",
            EmailSignIn.RateLimited(42, null) to "Too many tries. Wait a moment, then try again.",
            EmailSignIn.Failed(CloudException.Reason.Failed) to "Something went wrong. Try again.",
        )
        outcome = EmailSignIn.InvalidEmail
        rule.waitForIdle()
        rule.onNodeWithText("That doesn’t look like an email address.").assertExists()
        rule.node(ToastTags.TOAST).assertDoesNotExist()
        assertEquals("the status line moved something", before, listOf(CloudTags.TITLE, CloudTags.EMAIL, CloudTags.PRIMARY).map { rule.node(it).bounds })
        for ((answer, text) in said) {
            outcome = answer
            rule.waitForIdle()
            rule.node(ToastTags.TEXT).assertTextEquals(text)
            assertEquals("$answer moved something", before, listOf(CloudTags.TITLE, CloudTags.EMAIL, CloudTags.PRIMARY).map { rule.node(it).bounds })
        }
        rule.node(ToastTags.CLOSE).performClick()
        rule.waitForIdle()
        assertEquals(listOf("dismiss"), taps)
        rule.node(ToastTags.TOAST).assertDoesNotExist()
    }

    /** A 429: the service's words, and Send code counts down until it may go again. */
    @Test
    fun aRateLimitHoldsSendCode() {
        emailStep()
        rule.node(CloudTags.EMAIL).performTextInput("ada@example.com")
        outcome = EmailSignIn.RateLimited(102, "Too many requests. Try again later.")
        wait = 102
        rule.onNodeWithText("Too many requests. Try again later.").assertExists()
        label(CloudTags.PRIMARY, "Try again in 1:42")
        rule.node(CloudTags.PRIMARY).assertIsNotEnabled()
        wait = 0
        label(CloudTags.PRIMARY, "Send code")
        rule.node(CloudTags.PRIMARY).assertIsEnabled()
    }

    /**
     * The field under the words, focused, then right under its status line
     * Verify, Resend code 4 under it, Change email straight under that; each as wide as the widest (at least 280) and
     * centred. Nothing else is on the step: no Paste in the field, no
     * "Open email app".
     */
    @Test
    fun theCodeStepTakesSixDigits() {
        resendWait = 60
        codeStep()
        rule.onNodeWithText("Check your email").assertExists()
        rule.onNodeWithText("Enter the 6-digit code we sent to ${CloudEmail.unbroken("ada@example.com")}.").assertExists()
        // What the keyboard, or an autofill service, is told the field is for: a one-time code.
        rule.node(CloudTags.EMAIL_CODE).assert(SemanticsMatcher.expectValue(SemanticsProperties.ContentType, ContentType.SmsOtpCode))
        val field = rule.node(CloudTags.EMAIL_CODE).bounds
        assertDp("field as wide as the column", (PHONE_WIDTH - 48).dp, field.width)
        assertDp("field 58 tall", 58.dp, field.height)
        val verify = rule.node(CloudTags.PRIMARY).bounds
        val resend = rule.node(CloudTags.SECONDARY).bounds
        val change = rule.node(CloudTags.TERTIARY).bounds
        rule.node(CloudTags.EMAIL_CODE).assertIsFocused()
        assertDp("verify under the kept status line", field.bottom + (8 + 20 + 24).dp, verify.top)
        assertDp("resend 4 under verify", verify.bottom + 4.dp, resend.top)
        assertDp("change email straight under resend", resend.bottom, change.top)
        for ((name, button) in listOf("verify" to verify, "resend" to resend, "change email" to change)) {
            assertDp("$name centred", (PHONE_WIDTH / 2f).dp, (button.left + button.right) / 2)
            assertDp("$name as wide as the others", verify.width, button.width)
            assertEquals("$name a 48 target", true, button.height >= 48.dp)
        }
        assertEquals("at least 280 wide", true, verify.width >= 280.dp)
        label(CloudTags.TERTIARY, "Change email")
        rule.onNodeWithText("Paste").assertDoesNotExist()
        rule.onNodeWithText("Open email app").assertDoesNotExist()
        // A fresh code: Resend waits its minute.
        label(CloudTags.SECONDARY, "Resend in 1:00")
        rule.node(CloudTags.SECONDARY).assertIsNotEnabled()
        rule.node(CloudTags.PRIMARY).assertIsNotEnabled()
        // Digits only, six at most.
        rule.node(CloudTags.EMAIL_CODE).performTextInput("12 3-4a5")
        rule.node(CloudTags.EMAIL_CODE).assertTextEquals("12345")
        rule.node(CloudTags.PRIMARY).assertIsNotEnabled()
        rule.node(CloudTags.EMAIL_CODE).performTextInput("678")
        rule.node(CloudTags.EMAIL_CODE).assertTextEquals("123456")
        taps.clear()
        rule.node(CloudTags.PRIMARY).assertIsEnabled().performClick()
        resendWait = 0
        label(CloudTags.SECONDARY, "Resend code")
        rule.node(CloudTags.SECONDARY).assertIsEnabled().performClick()
        rule.node(CloudTags.TERTIARY).performClick()
        rule.node(HeaderTags.LEFT).performClick()
        assertEquals(listOf("verify 123456", "resend", "change", "back"), taps)
    }

    /**
     * What the keyboard's clipboard suggestion, a long-press Paste or
     * autofill puts in the field arrives as text, all at once: its six
     * digits are the code, whatever else came with them, and whatever was
     * typed there before.
     */
    @Test
    fun aCodeArrivingWholeInTheFieldIsReadForItsSixDigits() {
        codeStep()
        // The keyboard's clipboard chip, with the mail's line on it.
        rule.node(CloudTags.EMAIL_CODE).performTextInput("Your code is 493021")
        rule.node(CloudTags.EMAIL_CODE).assertTextEquals("493021")
        assertEquals(listOf("code 493021"), taps)
        rule.node(CloudTags.PRIMARY).assertIsEnabled()
        // Another, over the one there (the first was wrong, a new mail came): it takes its place.
        rule.node(CloudTags.EMAIL_CODE).performTextInput("Happy: 118204 is your code. It expires in 10 minutes.")
        rule.node(CloudTags.EMAIL_CODE).assertTextEquals("118204")
        // Autofill sets the field's whole text.
        rule.node(CloudTags.EMAIL_CODE).performTextReplacement("650017")
        rule.node(CloudTags.EMAIL_CODE).assertTextEquals("650017")
        // Pasted after a digit or two already typed.
        code = ""
        rule.waitForIdle()
        rule.node(CloudTags.EMAIL_CODE).performTextInput("4")
        rule.node(CloudTags.EMAIL_CODE).performTextInput("Order 12345, code 493021, then 777777")
        rule.node(CloudTags.EMAIL_CODE).assertTextEquals("493021")
        assertEquals("code 493021", taps.last())
        // Nothing in it is a code: its digits, as typing them would leave the field.
        code = ""
        rule.waitForIdle()
        rule.node(CloudTags.EMAIL_CODE).performTextInput("call 555 01")
        rule.node(CloudTags.EMAIL_CODE).assertTextEquals("55501")
        rule.node(CloudTags.PRIMARY).assertIsNotEnabled()
    }

    /**
     * A wrong code is said under the field; a wait, a failed resend: a toast over the
     * top, in its warning colour, and nothing on the step moves for it,
     * coming, changing or going. A resend's new code is said there too,
     * quietly. Its close tells the caller.
     */
    @Test
    fun whatTheCodeStepIsToldMovesNothing() {
        resendWait = 42
        codeStep()
        val before = codeLayout()
        rule.node(ToastTags.TOAST).assertDoesNotExist()
        outcome = EmailSignIn.InvalidCode
        rule.waitForIdle()
        rule.onNodeWithText("That code is wrong or has expired.").assertExists()
        rule.node(ToastTags.TOAST).assertDoesNotExist()
        assertEquals("the status line moved something", before, codeLayout())
        val said = listOf(
            EmailSignIn.Sent to "We sent you a new code.",
            EmailSignIn.Unavailable to "Email sign-in isn’t working right now. Try again in a moment.",
            EmailSignIn.Unsupported("Email sign-in is not configured.") to "Email sign-in is not configured.",
            EmailSignIn.RateLimited(30, "Too many requests. Try again later.") to "Too many requests. Try again later.",
            EmailSignIn.Failed(CloudException.Reason.Unreachable) to "Happy couldn’t connect to Happy Cloud. Check your connection and try again.",
        )
        for ((answer, text) in said) {
            outcome = answer
            rule.waitForIdle()
            rule.node(ToastTags.TEXT).assertTextEquals(text)
            assertEquals("$answer moved something", before, codeLayout())
            val toast = rule.node(ToastTags.TOAST).bounds
            assertDp("12 under the bar", (64 + 12).dp, toast.top)
            assertEquals("over the screen, above the field", true, toast.bottom < rule.node(CloudTags.EMAIL_CODE).bounds.top)
        }
        rule.onAllNodes(hasTestTag(ToastTags.TOAST), useUnmergedTree = true).assertCountEquals(1)
        rule.node(ToastTags.CLOSE).performClick()
        rule.waitForIdle()
        assertEquals(listOf("dismiss"), taps)
        rule.node(ToastTags.TOAST).assertDoesNotExist()
        assertEquals("closing it moved something", before, codeLayout())
    }

    /** Text at twice its size: the step under a toast is where it is without one (the toast's own growing is [com.slopus.happy.ui.components.ToastTest]'s). */
    @Test
    fun aToastAtLargeTextMovesNothing() {
        codeStep(Density(3f, fontScale = 2f))
        val before = codeLayout()
        outcome = EmailSignIn.Failed(CloudException.Reason.Unreachable)
        rule.waitForIdle()
        rule.node(ToastTags.TEXT).assertTextEquals("Happy couldn’t connect to Happy Cloud. Check your connection and try again.")
        assertEquals(before, codeLayout())
    }

    /** A 429 holds Verify and Resend both, Resend for the longer of its wait and its own minute. */
    @Test
    fun aRateLimitHoldsVerifyAndResend() {
        codeStep()
        rule.node(CloudTags.EMAIL_CODE).performTextInput("123456")
        outcome = EmailSignIn.RateLimited(30, "Too many requests. Try again later.")
        wait = 30
        resendWait = 12
        rule.onNodeWithText("Too many requests. Try again later.").assertExists()
        label(CloudTags.PRIMARY, "Try again in 0:30")
        label(CloudTags.SECONDARY, "Resend in 0:30")
        rule.node(CloudTags.PRIMARY).assertIsNotEnabled()
        rule.node(CloudTags.SECONDARY).assertIsNotEnabled()
    }

    /**
     * The app asks for nothing to read a code: the sign-in steps never
     * touch the clipboard (Android would tell the person at each read),
     * and neither they nor the manifest look for a mail app.
     */
    @Test
    fun theClipboardIsNeverReadAndNoMailAppIsLookedFor() {
        for (name in listOf("CloudConnect.kt", "CloudScreens.kt")) {
            val text = java.io.File("src/main/kotlin/com/slopus/happy/ui/connection/$name").readText()
            for (word in listOf("Clipboard", "primaryClip", "ClipData", "CATEGORY_APP_EMAIL", "ACTION_MAIN")) {
                assertEquals("$word in $name", false, word in text)
            }
        }
        assertEquals(false, "APP_EMAIL" in java.io.File("src/main/AndroidManifest.xml").readText())
        val catalogs = java.io.File("src/main/res").listFiles { dir -> dir.name.startsWith("values") }!!.map { java.io.File(it, "strings_cloud.xml") }.filter { it.exists() }
        assertEquals("every language's", 13, catalogs.size)
        for (strings in catalogs) {
            for (gone in listOf("cloud_email_paste", "cloud_email_open_mail")) assertEquals("$gone in ${strings.parentFile!!.name}", false, gone in strings.readText())
        }
    }

    @Test
    fun whileBusyNothingElseGoes() {
        busy = true
        codeStep()
        rule.node(CloudTags.PRIMARY).assertIsNotEnabled()
        rule.node(CloudTags.SECONDARY).assertIsNotEnabled()
        rule.node(CloudTags.TERTIARY).assertIsNotEnabled()
    }

    @Test
    fun theRules() {
        assertEquals(true, CloudEmail.plausible(" ada@example.com "))
        assertEquals(false, CloudEmail.plausible("ada@"))
        assertEquals(false, CloudEmail.plausible("@example.com"))
        assertEquals(false, CloudEmail.plausible("ada"))
        assertEquals("123456", CloudEmail.typedCode("123 456 789"))
        // A text that came whole: the first run of exactly six digits, wherever it is in it.
        assertEquals("493021", CloudEmail.pastedCode("493021"))
        assertEquals("493021", CloudEmail.pastedCode("  493021\n"))
        assertEquals("493021", CloudEmail.pastedCode("Your code is 493021."))
        assertEquals("493021", CloudEmail.pastedCode("Sign in to Happy\n\n493021\n\nThis code expires in 10 minutes."))
        assertEquals("493021", CloudEmail.pastedCode("Order 12345, code 493021, then 777777"))
        assertEquals("a longer number holds no code", "493021", CloudEmail.pastedCode("+1 4155550100 1234567 493021"))
        assertEquals(null, CloudEmail.pastedCode("1234567"))
        assertEquals(null, CloudEmail.pastedCode("493 021"))
        assertEquals(null, CloudEmail.pastedCode("12345"))
        assertEquals(null, CloudEmail.pastedCode("no digits"))
        assertEquals(null, CloudEmail.pastedCode(""))
        assertEquals(null, CloudEmail.pastedCode(null))
        // Only ASCII digits are a code, as the field takes.
        assertEquals(null, CloudEmail.pastedCode("٤٩٣٠٢١"))
        // The field, a key at a time: what was typed.
        assertEquals("4", CloudEmail.entered("", "4"))
        assertEquals("493021", CloudEmail.entered("49302", "493021"))
        assertEquals("49302", CloudEmail.entered("493021", "49302"))
        assertEquals("a seventh digit is dropped", "493021", CloudEmail.entered("493021", "4930217"))
        assertEquals("", CloudEmail.entered("4", ""))
        assertEquals("not a digit", "49", CloudEmail.entered("49", "49a"))
        // More than a key's worth arriving at once: the code in what arrived, over whatever was there.
        assertEquals("493021", CloudEmail.entered("", "Your code is 493021"))
        assertEquals("493021", CloudEmail.entered("", "493021"))
        assertEquals("118204", CloudEmail.entered("493021", "493021Happy: 118204 is your code"))
        assertEquals("118204", CloudEmail.entered("493021", "Happy: 118204 is your code493021"))
        assertEquals("118204", CloudEmail.entered("493021", "493Happy: 118204 is your code021"))
        assertEquals("118204", CloudEmail.entered("12", "12 118204"))
        assertEquals("the whole field replaced (autofill)", "650017", CloudEmail.entered("493021", "650017"))
        assertEquals("replaced by one that ends as it did", "493021", CloudEmail.entered("1", "493021"))
        assertEquals("the rest of a code pasted after its start", "493021", CloudEmail.entered("493", "493021"))
        // No code in it: its digits, as typed.
        assertEquals("55501", CloudEmail.entered("", "call 555 01"))
        assertEquals("123456", CloudEmail.entered("", "12345678"))
        assertEquals("0:05", CloudEmail.countdown(5))
        assertEquals("15:00", CloudEmail.countdown(900))
        assertEquals("a\u2060@\u2060b", CloudEmail.unbroken("a@b"))
    }
}
