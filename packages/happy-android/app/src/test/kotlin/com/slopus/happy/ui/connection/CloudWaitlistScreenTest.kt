package com.slopus.happy.ui.connection

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotFocused
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.CloudName
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.PHONE_WIDTH
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import com.slopus.happy.ui.assertBox
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.components.HeaderTags
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/**
 * Happy Cloud's waitlist after signing in: reserve a handle and join. The
 * field waits for a tap; Join is held until the name check says it is free;
 * joined, the page changes in place, Set up Happy on my machine where Join was
 * and the ways to message Kirill in room that was empty; the address written
 * to ends his note, in bold.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class CloudWaitlistScreenTest {
    @get:Rule val rule = createComposeRule()

    private val joins = mutableListOf<Unit>()
    private val opened = mutableListOf<String>()
    private val backs = mutableListOf<Unit>()
    private val pairs = mutableListOf<Unit>()
    private val emails = mutableListOf<String>()
    private var waitlist by mutableStateOf(CloudWaitlist.Pending)
    private var handle by mutableStateOf("")
    private var availability by mutableStateOf<CloudName?>(null)
    private var joining by mutableStateOf(false)
    private var failed by mutableStateOf(false)
    private var message by mutableStateOf<String?>(null)
    private val address = "ada\u2060@\u2060example\u2060.\u2060com"

    private var connected by mutableStateOf(false)

    private fun screen(email: String? = "ada@example.com") = rule.setHappyContent {
        CloudWaitlistScreen(
            waitlist, email, handle, availability, false, { handle = CloudNames.typed(it) }, joining, failed,
            onJoin = { joins += Unit },
            onCloseFailure = { failed = false },
            onOpen = { opened += it },
            onBack = { backs += Unit },
            onPair = { pairs += Unit },
            message = message,
            connected = connected,
            onEmail = { emails += it },
        )
    }

    @Test
    fun itAsksForAHandleAndIsSignedByKirill() {
        screen()
        rule.onNodeWithText("Reserve server handle").assertIsDisplayed()
        rule.onNodeWithText("Kirill, Happy co-founder").assertIsDisplayed()
        // His note is read first: the keyboard waits for a tap.
        rule.node(CloudWaitlistTags.HANDLE).assertIsNotFocused()
        rule.node(CloudTags.PRIMARY).assertIsNotEnabled()
        // Nothing to message him with until joined.
        rule.node(CloudWaitlistTags.EMAIL).assertDoesNotExist()
        rule.node(CloudWaitlistTags.X).assertDoesNotExist()
        rule.node(CloudWaitlistTags.DISCORD).assertDoesNotExist()
        // No back arrow: the ✕ is in the leading slot and does what Back did.
        rule.node(HeaderTags.LEFT).assertDoesNotExist()
        val close = rule.node(CloudWaitlistTags.CLOSE)
        assertDp("close in the leading slot", CloudServersSpec.barInset, close.bounds.left)
        close.performClick()
        assertEquals(1, backs.size)
    }

    @Test
    fun joinWaitsForAFreeHandle() {
        screen()
        rule.node(CloudWaitlistTags.HANDLE).performTextInput("Acme")
        rule.onNodeWithText("Checking @acme…").assertIsDisplayed()
        availability = CloudName.Taken
        rule.onNodeWithText("@acme is taken. Try another.").assertIsDisplayed()
        rule.node(CloudTags.PRIMARY).assertIsNotEnabled()
        availability = CloudName.Available
        rule.node(CloudTags.PRIMARY).assertIsEnabled().performClick()
        assertEquals(1, joins.size)
    }

    /** Joined in place: the handle secured, Set up Happy on my machine where Join was, the ways to message him under the field. */
    @Test
    fun joiningTurnsThePageJoinedInPlace() {
        handle = "acme"
        availability = CloudName.Available
        screen()
        val primary = rule.node(CloudTags.PRIMARY).bounds
        val field = rule.node(CloudWaitlistTags.HANDLE).bounds
        val signed = rule.node(CloudWaitlistTags.SIGNED).bounds
        joining = true
        rule.waitForIdle()
        rule.node(CloudTags.PRIMARY).assertIsNotEnabled()
        joining = false
        waitlist = CloudWaitlist.Joined
        rule.waitForIdle()
        rule.onNodeWithText("You’re on the waitlist!").assertIsDisplayed()
        rule.onNodeWithText("Secured").assertIsDisplayed()
        rule.onNodeWithText("@acme is secured").assertDoesNotExist()
        rule.onNodeWithText("Don’t want to wait your turn? Just message me :D").assertIsDisplayed()
        rule.node(CloudWaitlistTags.RESERVED).assertIsDisplayed()
        rule.node(CloudWaitlistTags.HANDLE).assertIsNotEnabled()
        // Nothing moved.
        assertEquals(primary, rule.node(CloudTags.PRIMARY).bounds)
        assertEquals(field, rule.node(CloudWaitlistTags.HANDLE).bounds)
        assertEquals(signed, rule.node(CloudWaitlistTags.SIGNED).bounds)
        rule.node(CloudTags.PRIMARY).assertIsEnabled().performClick()
        assertEquals(1, pairs.size)
        rule.node(CloudWaitlistTags.EMAIL).performClick()
        // Asking in, written for them: the subject and the opening line, ending where theirs starts.
        val subject = "Let%20me%20in%3A%20%40acme"
        val body = "Hey%20Kirill%2C%20I%20reserved%20%40acme%20and%20would%20love%20to%20get%20in%20early.%20Here's%20what%20I'd%20use%20Happy%20Cloud%20for%3A%20"
        assertEquals(listOf("mailto:${CloudWaitlistSpec.EMAIL}?subject=$subject&body=$body"), emails)
        rule.node(CloudWaitlistTags.X).performClick()
        rule.node(CloudWaitlistTags.DISCORD).performClick()
        assertEquals(listOf(CloudWaitlistSpec.X_URL, CloudWaitlistSpec.DISCORD_URL), opened)
    }

    /**
     * The stack from the top: the sign-off 8 under the note, the field 32
     * under it; joined, the line 24 under the field's status line, the row 10 under
     * that, Email me and the two circles 44 tall, 8 apart, centred; the button
     * on the bottom line, at least 24 under them.
     */
    @Test
    fun itStacksFromTheTop() {
        handle = "acme"
        waitlist = CloudWaitlist.Joined
        screen()
        val note = rule.onNodeWithText("Happy Cloud is in beta", substring = true).bounds
        val signed = rule.node(CloudWaitlistTags.SIGNED).bounds
        val field = rule.node(CloudWaitlistTags.HANDLE).bounds
        val message = rule.node(CloudWaitlistTags.MESSAGE).bounds
        val reach = rule.node(CloudWaitlistTags.REACH).bounds
        val email = rule.node(CloudWaitlistTags.EMAIL).bounds
        val x = rule.node(CloudWaitlistTags.X).bounds
        val discord = rule.node(CloudWaitlistTags.DISCORD).bounds
        val primary = rule.node(CloudTags.PRIMARY).bounds
        assertDp("note → sign-off", 8, signed.top - note.bottom)
        assertDp("sign-off", 24, signed.height)
        assertDp("sign-off → field", 32, field.top - signed.bottom)
        assertDp("field height", 58, field.height)
        assertDp("field → line", 8 + 20 + 24, message.top - field.bottom)
        assertTrue("row → button ${primary.top - reach.bottom}", primary.top - reach.bottom >= 24.dp - 0.34.dp)
        assertDp("button on the bottom line", (891 - 16).dp, primary.bottom)
        assertDp("line → row", 10, reach.top - message.bottom)
        assertDp("email height", 44, email.height)
        assertTrue("email width ${email.width}", email.width >= 168.dp)
        assertBox("x", x, email.right + 8.dp, reach.top, 44.dp, 44.dp)
        assertBox("discord", discord, x.right + 8.dp, reach.top, 44.dp, 44.dp)
        assertDp("row centred", PHONE_WIDTH.dp / 2, (reach.left + reach.right) / 2)
    }

    /** On a short window the words scroll over the button, which has its place in both states; nothing moves on joining. */
    @Test
    @Config(qualifiers = "w360dp-h640dp-xhdpi")
    fun onAShortWindowTheWordsScrollAndJoiningMovesNothing() {
        handle = "acme"
        availability = CloudName.Available
        screen()
        val button = rule.node(CloudTags.PRIMARY).assertIsDisplayed().bounds
        assertDp("button on the bottom line", (640 - 16).dp, button.bottom)
        rule.node(CloudWaitlistTags.HANDLE).performScrollTo().assertIsDisplayed()
        val tags = listOf(CloudTags.TITLE, CloudWaitlistTags.SIGNED, CloudWaitlistTags.HANDLE, CloudTags.PRIMARY)
        val pending = tags.map { rule.node(it).bounds }
        waitlist = CloudWaitlist.Joined
        rule.waitForIdle()
        assertEquals(pending, tags.map { rule.node(it).bounds })
        rule.node(CloudWaitlistTags.REACH).performScrollTo().assertIsDisplayed()
        rule.onNode(androidx.compose.ui.test.hasScrollAction() and androidx.compose.ui.test.hasAnyDescendant(androidx.compose.ui.test.hasTestTag(CloudTags.TITLE))).performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.ScrollBy) { it(0f, 100_000f) }
        rule.waitForIdle()
        assertDp("at its end the row 24 over the button", button.top - 24.dp, rule.node(CloudWaitlistTags.REACH).bounds.bottom)
        assertEquals(button, rule.node(CloudTags.PRIMARY).bounds)
    }

    /** With a connection on the phone, joined offers no setup: no button, and the row where it was. */
    @Test
    fun withoutSetupTheRowStays() {
        handle = "acme"
        waitlist = CloudWaitlist.Joined
        screen()
        val reach = rule.node(CloudWaitlistTags.REACH).bounds
        rule.node(CloudTags.PRIMARY).assertExists()
        connected = true
        rule.waitForIdle()
        rule.node(CloudTags.PRIMARY).assertDoesNotExist()
        assertEquals(reach, rule.node(CloudWaitlistTags.REACH).bounds)
    }

    @Test
    fun theAddressItWritesToEndsTheNoteInBold() {
        screen()
        val said = "$BODY Reserve your handle and I’ll email you at $address when it’s your turn."
        val text = rule.onNodeWithText(said).fetchSemanticsNode().config.getOrNull(SemanticsProperties.Text)!!.single()
        val bold = text.spanStyles.single { it.item.fontWeight == FontWeight.SemiBold }
        assertEquals(address, text.text.substring(bold.start, bold.end))
    }

    @Test
    fun aFailedJoinSaysTheHandleIsNotReservedYet() {
        handle = "acme"
        failed = true
        screen()
        rule.onNodeWithText("Couldn’t join the waitlist, so @acme isn’t reserved yet. Try again.").assertIsDisplayed()
    }

    /** A second server refused while Happy Cloud has a waitlist: the service's own sentence. */
    @Test
    fun aRefusedJoinSaysWhatTheServiceSaid() {
        handle = "acme"
        failed = true
        message = "You already have a server on the waitlist."
        screen()
        rule.onNodeWithText("You already have a server on the waitlist.").assertIsDisplayed()
    }

    private companion object {
        const val BODY = "Happy Cloud is in beta, and I’m onboarding teams one at a time."
    }
}
