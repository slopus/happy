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
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.CloudName
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.components.HeaderTags
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/**
 * Happy Cloud's waitlist after signing in: reserve a handle and join. The
 * field is not focused; Join is held until the name check says it is free;
 * joined, the page changes in place, Pair my computer where Join was; the
 * address written to ends his note, in bold.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class CloudWaitlistScreenTest {
    @get:Rule val rule = createComposeRule()

    private val joins = mutableListOf<Unit>()
    private val opened = mutableListOf<String>()
    private val backs = mutableListOf<Unit>()
    private val pairs = mutableListOf<Unit>()
    private var waitlist by mutableStateOf(CloudWaitlist.Pending)
    private var handle by mutableStateOf("")
    private var availability by mutableStateOf<CloudName?>(null)
    private var joining by mutableStateOf(false)
    private var failed by mutableStateOf(false)
    private var message by mutableStateOf<String?>(null)
    private val address = "ada\u2060@\u2060example\u2060.\u2060com"

    private fun screen(email: String? = "ada@example.com") = rule.setHappyContent {
        CloudWaitlistScreen(
            waitlist, email, handle, availability, false, { handle = CloudNames.typed(it) }, joining, failed,
            onJoin = { joins += Unit },
            onCloseFailure = { failed = false },
            onOpen = { opened += it },
            onBack = { backs += Unit },
            onPair = { pairs += Unit },
            message = message,
        )
    }

    @Test
    fun itAsksForAHandleAndIsSignedByKirill() {
        screen()
        rule.onNodeWithText("Reserve server handle").assertIsDisplayed()
        rule.onNodeWithText("Kirill, Happy co-founder").assertIsDisplayed()
        // Not focused for them: nothing forced.
        rule.node(CloudWaitlistTags.HANDLE).assertIsNotFocused()
        rule.node(CloudTags.PRIMARY).assertIsNotEnabled()
        rule.node(CloudWaitlistTags.X).performClick()
        rule.node(CloudWaitlistTags.DISCORD).performClick()
        assertEquals(listOf(CloudWaitlistSpec.X_URL, CloudWaitlistSpec.DISCORD_URL), opened)
        rule.node(HeaderTags.LEFT).performClick()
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

    /** Joined in place: the handle secured and checked, Pair my computer where Join was, the line over it. */
    @Test
    fun joiningTurnsThePageJoinedInPlace() {
        handle = "acme"
        availability = CloudName.Available
        screen()
        val primary = rule.node(CloudTags.PRIMARY).bounds
        joining = true
        rule.waitForIdle()
        rule.node(CloudTags.PRIMARY).assertIsNotEnabled()
        joining = false
        waitlist = CloudWaitlist.Joined
        rule.waitForIdle()
        rule.onNodeWithText("You’re on the waitlist!").assertIsDisplayed()
        rule.onNodeWithText("@acme is secured").assertIsDisplayed()
        rule.onNodeWithText("Cloud is great, but local Happy ain’t bad either!").assertIsDisplayed()
        rule.node(CloudWaitlistTags.RESERVED).assertIsDisplayed()
        rule.node(CloudWaitlistTags.HANDLE).assertIsNotEnabled()
        assertEquals(primary, rule.node(CloudTags.PRIMARY).bounds)
        rule.node(CloudTags.PRIMARY).assertIsEnabled().performClick()
        assertEquals(1, pairs.size)
    }

    @Test
    fun theAddressItWritesToEndsTheNoteInBold() {
        screen()
        val said = "%s When it’s your turn, I’ll email you at $address."
        val text = rule.onNodeWithText(said.format(BODY)).fetchSemanticsNode().config.getOrNull(SemanticsProperties.Text)!!.single()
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
        const val BODY = "Happy Cloud is in beta, and I’m personally onboarding teams one at a time. Reserve your server’s handle now: it becomes your team’s address, and I’ll hold it for you until your turn."
    }
}
