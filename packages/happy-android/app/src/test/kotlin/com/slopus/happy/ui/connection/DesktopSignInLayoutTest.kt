package com.slopus.happy.ui.connection

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.DesktopIssue
import com.slopus.happy.connection.DesktopPreview
import com.slopus.happy.connection.DesktopTenant
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.PHONE_WIDTH
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private const val PHONE_HEIGHT = 891

/** Happy on a computer asking this phone to sign it in: one frame, the four emoji compared on the phone before anything is approved. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class DesktopSignInLayoutTest {
    @get:Rule val rule = createComposeRule()

    private val taps = mutableListOf<String>()
    private var step by mutableStateOf<DesktopStep>(DesktopStep.Loading)
    private val emoji = listOf("🦊", "🌵", "🚲", "🍋")
    private val offer = DesktopPreview("Lab Mac", "Sam Rivera", "acme", 0, emoji)
    private fun tenant(name: String) = DesktopTenant(CloudServer(id = name, name = name, url = "https://$name.happy-clusters.com", displayName = name.replaceFirstChar(Char::uppercase))) { error("unused") }

    private fun show(first: DesktopStep) {
        step = first
        rule.setHappyContent {
            DesktopSignInScreen(step, { taps += "close" }, { taps += "choose ${it.server.name}" }, { taps += "approve" }, { taps += "retry" }, mismatch = { taps += "mismatch" })
        }
    }

    /** The scene's 128 is 8 under the 64 bar; the title 40 under it, as onboarding's steps; the body's two lines 16 under that; the content 16 under them. */
    private val titleTop = (64 + 8 + 128 + 40).dp
    private val contentTop = titleTop + (34 + 16 + 48 + 16).dp
    /** Cancel's 50 ends 48 above the bottom; the primary's 50 is 8 over it. */
    private val primaryTop = (PHONE_HEIGHT - 48 - 50 - 8 - 50).dp

    /**
     * The computer's four emoji under "Sign this computer in to @acme.", what
     * to check, then They match over They don't match: the same pill, width
     * and height, neither filled, and no Cancel or Approve beside them.
     */
    @Test
    fun theOfferIsTheEmojiOverTwoEqualAnswers() {
        show(DesktopStep.Confirm(offer))
        rule.onNodeWithText("Link your computer").assertExists()
        rule.onNodeWithText("Sign this computer in to @acme.").assertExists()
        rule.onNodeWithText("Check all four emoji on your own computer, in the same order.").assertExists()
        assertDp("title under the scene", titleTop, rule.node(CloudTags.TITLE).bounds.top)
        assertDp("emoji under the body's room", contentTop, rule.node(DesktopSignInTags.EMOJI).bounds.top)
        for (glyph in emoji) rule.onNodeWithText(glyph).assertExists()

        val match = rule.node(DesktopSignInTags.MATCH).bounds
        val mismatch = rule.node(DesktopSignInTags.MISMATCH).bounds
        assertDp("same width", match.width, mismatch.width)
        assertDp("same height", match.height, mismatch.height)
        assertDp("same start", match.left, mismatch.left)
        assertDp("the column's width", PHONE_WIDTH - 48, match.width)
        assertDp("They don't match 8 under", match.bottom + 8.dp, mismatch.top)
        rule.node(CloudTags.PRIMARY).assertDoesNotExist()
        rule.node(CloudTags.SECONDARY).assertDoesNotExist()
        rule.onNodeWithText("Approve").assertDoesNotExist()

        rule.mainClock.advanceTimeBy(DesktopSignInSpec.ARM_MILLIS)
        rule.onNodeWithText("They don't match").performClick()
        rule.onNodeWithText("They match").performClick()
        assertEquals(listOf("mismatch", "approve"), taps)
    }

    /** Try again, pressed twice, with the offer back in between: the second press is no approval. */
    @Test
    fun aSecondTapOnTryAgainNeverApproves() {
        // The clock moves only as told: the scene's animation would otherwise run it on.
        rule.mainClock.autoAdvance = false
        show(DesktopStep.Failed(DesktopIssue.Unavailable))
        rule.mainClock.advanceTimeBy(100)
        rule.onNodeWithText("Try again").performClick()
        step = DesktopStep.Confirm(offer)
        rule.mainClock.advanceTimeBy(100)
        rule.onNodeWithTag(DesktopSignInTags.MATCH).performClick()
        rule.mainClock.advanceTimeBy(DesktopSignInSpec.ARM_MILLIS / 2)
        rule.onNodeWithTag(DesktopSignInTags.MATCH).performClick()
        assertEquals(listOf("retry"), taps)
        // Another offer, a new wait.
        rule.mainClock.advanceTimeBy(DesktopSignInSpec.ARM_MILLIS)
        step = DesktopStep.Confirm(DesktopPreview("Other Mac", "Sam Rivera", "acme", 0, listOf("🐶", "🍕", "🚀", "🌵")))
        rule.mainClock.advanceTimeBy(100)
        rule.onNodeWithText("🐶").assertExists()
        rule.onNodeWithTag(DesktopSignInTags.MATCH).performClick()
        assertEquals(listOf("retry"), taps)
        rule.mainClock.advanceTimeBy(DesktopSignInSpec.ARM_MILLIS)
        rule.onNodeWithTag(DesktopSignInTags.MATCH).performClick()
        assertEquals(listOf("retry", "approve"), taps)
    }

    @Test
    fun whileTheApprovalIsSentNothingMovesAndNothingCanBePressed() {
        show(DesktopStep.Confirm(offer))
        val top = rule.node(DesktopSignInTags.MATCH).bounds.top
        step = DesktopStep.Confirm(offer, busy = true)
        rule.waitForIdle()
        assertDp("They match stays", top, rule.node(DesktopSignInTags.MATCH).bounds.top)
        rule.mainClock.advanceTimeBy(DesktopSignInSpec.ARM_MILLIS)
        rule.onNodeWithTag(DesktopSignInTags.MATCH).performClick()
        rule.onNodeWithTag(DesktopSignInTags.MISMATCH).performClick()
        assertEquals(emptyList<String>(), taps)
    }

    @Test
    fun everyStateKeepsTheTitleAndThePrimaryWhereTheyWere() {
        show(DesktopStep.Loading)
        rule.onNodeWithText("Sign in on your computer?").assertExists()
        assertDp("spinner where the details will be", contentTop, rule.node(DesktopSignInTags.SPINNER).bounds.top)
        rule.node(CloudTags.PRIMARY).assertDoesNotExist()
        assertDp("cancel alone, in its place", primaryTop + 58.dp, rule.node(CloudTags.SECONDARY).bounds.top)

        for ((next, title, action) in listOf(
            Triple(DesktopStep.Failed(DesktopIssue.Expired), "Couldn't sign in", "OK"),
            Triple(DesktopStep.Failed(DesktopIssue.Denied), "Couldn't sign in", "OK"),
            Triple(DesktopStep.Failed(DesktopIssue.Unavailable), "Couldn't sign in", "Try again"),
            Triple(DesktopStep.Failed(DesktopIssue.SignIn), "Couldn't sign in", "Sign in again"),
        )) {
            step = next
            rule.waitForIdle()
            rule.onNodeWithText(title).assertExists()
            rule.onNodeWithText(action).assertExists()
            assertDp("$action: title", titleTop, rule.node(CloudTags.TITLE).bounds.top)
            assertDp("$action: primary", primaryTop, rule.node(CloudTags.PRIMARY).bounds.top)
        }
        // What is over has one way out; what may be tried again can still be left.
        step = DesktopStep.Failed(DesktopIssue.Expired)
        rule.waitForIdle()
        rule.onNodeWithText("This code has expired or was already used. Get a new code on your computer.").assertExists()
        rule.node(CloudTags.SECONDARY).assertDoesNotExist()
        rule.onNodeWithText("OK").performClick()
        step = DesktopStep.Failed(DesktopIssue.Unavailable)
        rule.waitForIdle()
        rule.onNodeWithText("Try again").performClick()
        rule.onNodeWithText("Cancel").performClick()
        assertEquals(listOf("close", "retry", "close"), taps)
    }

    @Test
    fun serversAreYourServersRows() {
        show(DesktopStep.Choose(listOf(tenant("acme"), tenant("studio"))))
        rule.onNodeWithText("Your servers").assertExists()
        rule.onNodeWithText("Choose the server to sign in to on your computer.").assertExists()
        val first = rule.node(CloudTags.server("acme")).bounds
        val second = rule.node(CloudTags.server("studio")).bounds
        assertDp("first row under the body's room", contentTop, first.top)
        assertDp("row height", 76, first.height)
        assertDp("row the column's width", PHONE_WIDTH - 48, first.width)
        assertDp("rows 8 apart", first.bottom + 8.dp, second.top)
        rule.node(CloudTags.PRIMARY).assertDoesNotExist()
        rule.onNodeWithText("@studio").performClick()
        assertEquals(listOf("choose studio"), taps)
    }

    /** A 360 × 640 phone: the scene gives way, so the emoji and both answers are all on screen. */
    @Test
    @Config(qualifiers = "w360dp-h640dp-xxhdpi")
    fun onAShortPhoneTheSceneGivesWayToTheEmoji() {
        show(DesktopStep.Confirm(offer))
        assertDp("title under the bar", 64 + 8, rule.node(CloudTags.TITLE).bounds.top)
        val mismatch = rule.node(DesktopSignInTags.MISMATCH).bounds
        assert(mismatch.bottom <= 640.dp) { "They don't match ${mismatch.bottom} runs off the screen" }
    }
}
