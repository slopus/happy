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
 * field is focused; Join is held until the name check says it is free; it
 * then greys out with the handle reserved and nothing else moved; the
 * address written to is under it in bold.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class CloudWaitlistScreenTest {
    @get:Rule val rule = createComposeRule()

    private val joins = mutableListOf<Unit>()
    private val opened = mutableListOf<String>()
    private val backs = mutableListOf<Unit>()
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

    /** Joined: the button greys out, the handle reads reserved, and the title, button and email line stay put. */
    @Test
    fun joiningChangesOnlyTheButtonAndTheStatus() {
        handle = "acme"
        availability = CloudName.Available
        screen()
        val title = rule.node(CloudTags.TITLE).bounds
        val primary = rule.node(CloudTags.PRIMARY).bounds
        val footnote = rule.node(CloudTags.FOOTNOTE).bounds
        joining = true
        rule.waitForIdle()
        rule.node(CloudTags.PRIMARY).assertIsNotEnabled()
        joining = false
        waitlist = CloudWaitlist.Joined
        rule.waitForIdle()
        rule.onNodeWithText("On the waitlist").assertIsDisplayed()
        rule.onNodeWithText("@acme is reserved for you.").assertIsDisplayed()
        rule.node(CloudWaitlistTags.HANDLE).assertIsNotEnabled()
        assertEquals(title, rule.node(CloudTags.TITLE).bounds)
        assertEquals(primary, rule.node(CloudTags.PRIMARY).bounds)
        assertEquals(footnote, rule.node(CloudTags.FOOTNOTE).bounds)
    }

    @Test
    fun theAddressItWritesToIsUnderTheButtonInBold() {
        screen()
        val text = rule.node(CloudTags.FOOTNOTE).fetchSemanticsNode().config.getOrNull(SemanticsProperties.Text)!!.single()
        assertEquals("I’ll email $address when it’s your turn.", text.text)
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
}
