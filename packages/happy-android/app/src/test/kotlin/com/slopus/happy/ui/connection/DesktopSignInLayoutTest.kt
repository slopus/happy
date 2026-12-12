package com.slopus.happy.ui.connection

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextContains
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

/** Happy on a computer asking this phone to sign it in: one frame whose title and actions stay put through every state. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class DesktopSignInLayoutTest {
    @get:Rule val rule = createComposeRule()

    private val taps = mutableListOf<String>()
    private var step by mutableStateOf<DesktopStep>(DesktopStep.Loading)
    private val offer = DesktopPreview("Lab Mac", "Sam Rivera", "acme", 0)
    private fun tenant(name: String) = DesktopTenant(CloudServer(id = name, name = name, url = "https://$name.happy-clusters.com", displayName = name.replaceFirstChar(Char::uppercase))) { error("unused") }

    private fun show(first: DesktopStep, onward: (() -> Unit)? = null) {
        step = first
        rule.setHappyContent {
            DesktopSignInScreen(step, { taps += "close" }, { taps += "choose ${it.server.name}" }, { taps += "approve" }, { taps += "retry" }, onward = onward)
        }
    }

    /** The scene's 128 is 8 under the 64 bar; the title 40 under it, as onboarding's steps; the body's two lines 16 under that; the content 16 under them. */
    private val titleTop = (64 + 8 + 128 + 40).dp
    private val contentTop = titleTop + (34 + 16 + 48 + 16).dp
    /** Cancel's 50 ends 48 above the bottom; the primary's 50 is 8 over it. */
    private val primaryTop = (PHONE_HEIGHT - 48 - 50 - 8 - 50).dp

    @Test
    fun theOfferIsThreeRowsOverApproveAndCancel() {
        show(DesktopStep.Confirm(offer))
        rule.onNodeWithText("Sign in on your computer?").assertExists()
        rule.onNodeWithText("Only approve a code shown on your own computer, never one someone sent you.").assertExists()
        assertDp("title under the scene", titleTop, rule.node(CloudTags.TITLE).bounds.top)

        val details = rule.node(DesktopSignInTags.DETAILS).bounds
        assertDp("details under the body's room", contentTop, details.top)
        assertDp("details 24 in", 24, details.left)
        assertDp("details the column's width", PHONE_WIDTH - 48, details.width)
        // Three rows of 48 and the two lines between them.
        assertDp("details height", 48 * 3 + 2, details.height)
        val rows = listOf(DesktopSignInTags.COMPUTER, DesktopSignInTags.ACCOUNT, DesktopSignInTags.SERVER).map { rule.node(it).bounds }
        rows.forEachIndexed { index, row ->
            assertDp("row $index height", 48, row.height)
            assertDp("row $index top", details.top + (49 * index).dp, row.top)
        }
        // TalkBack reads a row as one.
        rule.onNodeWithTag(DesktopSignInTags.COMPUTER).assertTextContains("Computer").assertTextContains("Lab Mac")
        rule.onNodeWithTag(DesktopSignInTags.ACCOUNT).assertTextContains("Account").assertTextContains("Sam Rivera")
        rule.onNodeWithTag(DesktopSignInTags.SERVER).assertTextContains("Server").assertTextContains("@acme")

        val approve = rule.node(CloudTags.PRIMARY).bounds
        val cancel = rule.node(CloudTags.SECONDARY).bounds
        assertDp("approve top", primaryTop, approve.top)
        assertDp("approve height", 50, approve.height)
        assertDp("approve width", 280, approve.width)
        assertDp("approve centred", (PHONE_WIDTH / 2f).dp, (approve.left + approve.right) / 2)
        assertDp("cancel 8 under approve", approve.bottom + 8.dp, cancel.top)
        assertDp("cancel 48 above the bottom", (PHONE_HEIGHT - 48).dp, cancel.bottom)

        rule.mainClock.advanceTimeBy(DesktopSignInSpec.ARM_MILLIS)
        rule.onNodeWithText("Approve").performClick()
        rule.onNodeWithText("Cancel").performClick()
        assertEquals(listOf("approve", "close"), taps)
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
        rule.onNodeWithText("Approve").assertExists()
        rule.onNodeWithTag(CloudTags.PRIMARY).performClick()
        rule.mainClock.advanceTimeBy(DesktopSignInSpec.ARM_MILLIS / 2)
        rule.onNodeWithTag(CloudTags.PRIMARY).performClick()
        assertEquals(listOf("retry"), taps)
        // Another offer, a new wait.
        rule.mainClock.advanceTimeBy(DesktopSignInSpec.ARM_MILLIS)
        step = DesktopStep.Confirm(DesktopPreview("Other Mac", "Sam Rivera", "acme", 0))
        rule.mainClock.advanceTimeBy(100)
        rule.onNodeWithText("Other Mac").assertExists()
        rule.onNodeWithTag(CloudTags.PRIMARY).performClick()
        assertEquals(listOf("retry"), taps)
        rule.mainClock.advanceTimeBy(DesktopSignInSpec.ARM_MILLIS)
        rule.onNodeWithTag(CloudTags.PRIMARY).performClick()
        assertEquals(listOf("retry", "approve"), taps)
    }

    @Test
    fun aLongComputerNameWrapsOnceAndTheRowGrows() {
        show(DesktopStep.Confirm(DesktopPreview("Sam Rivera’s MacBook Pro in the studio upstairs, the grey one", "sam.rivera@example.test", "acme", 0)))
        val computer = rule.node(DesktopSignInTags.COMPUTER).bounds
        // Two lines of 22 and 12 either side.
        assertDp("two lines", 44 + 24, computer.height)
        assertDp("account under it", computer.bottom + 1.dp, rule.node(DesktopSignInTags.ACCOUNT).bounds.top)
    }

    @Test
    fun whileTheApprovalIsSentNothingMovesAndNothingCanBePressed() {
        show(DesktopStep.Confirm(offer, busy = true))
        assertDp("approve top", primaryTop, rule.node(CloudTags.PRIMARY).bounds.top)
        rule.onNodeWithTag(CloudTags.SECONDARY).assertIsNotEnabled()
        rule.onNodeWithTag(CloudTags.PRIMARY).performClick()
        rule.onNodeWithTag(CloudTags.SECONDARY).performClick()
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
            Triple(DesktopStep.Approved, "Sign-in approved", "Done"),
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
    fun approvedGoesOnWhereThePhoneHasNoAccountYet() {
        show(DesktopStep.Approved, onward = { taps += "onward" })
        rule.onNodeWithText("Your computer will finish signing in by itself.").assertExists()
        rule.onNodeWithText("Done").assertDoesNotExist()
        rule.onNodeWithText("Continue").performClick()
        assertEquals(listOf("onward"), taps)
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

    /** A 360 × 640 phone: the scene gives way, so the details and Approve are all on screen. */
    @Test
    @Config(qualifiers = "w360dp-h640dp-xxhdpi")
    fun onAShortPhoneTheSceneGivesWayToTheDetails() {
        show(DesktopStep.Confirm(offer))
        assertDp("title under the bar", 64 + 8, rule.node(CloudTags.TITLE).bounds.top)
        val details = rule.node(DesktopSignInTags.DETAILS).bounds
        val approve = rule.node(CloudTags.PRIMARY).bounds
        assertDp("details whole", 48 * 3 + 2, details.height)
        assert(details.bottom + 16.dp <= approve.top + 0.34.dp) { "details ${details.bottom} run under Approve ${approve.top}" }
        assertDp("cancel 48 above the bottom", 640 - 48, rule.node(CloudTags.SECONDARY).bounds.bottom)
    }
}
