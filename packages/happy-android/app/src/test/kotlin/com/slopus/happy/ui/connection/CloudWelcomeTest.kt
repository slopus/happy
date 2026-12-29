package com.slopus.happy.ui.connection

import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasAnyDescendant
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.CloudAccountState
import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.PasswordSignIn
import com.slopus.happy.connection.ServerAuthException
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.components.HeaderTags
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.start.StartGalleryTags
import com.slopus.happy.ui.start.StartMenuItems
import com.slopus.happy.ui.start.StartSlides
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/** A Happy account's sign-in: its one still slide and four ways, what it says of the last attempt, and its hidden test-account form, on it and on login-first. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class CloudWelcomeTest {
    @get:Rule val rule = createComposeRule()

    private val tries = mutableListOf<Pair<String, String>>()
    private val answers = ArrayDeque<PasswordSignIn>()
    private val taps = mutableListOf<String>()

    private fun screen(state: CloudAccountState = CloudAccountState.SignedOut()) = rule.setHappyContent {
        CloudWelcome(
            state = state,
            onSignIn = { taps += "browser ${it.id}" },
            onSignInWithGoogle = { taps += "google" },
            onEmail = { taps += "email" },
            signInWithPassword = { login, password -> tries += login to password; answers.removeFirst() },
            onBack = { taps += "back" },
        )
    }

    /** The clock moves only as told: left to itself, it would run out each replay of the scene between presses. */
    private fun press(times: Int, apartMillis: Long = 100) {
        rule.mainClock.autoAdvance = false
        repeat(times) {
            // Whichever slide shows: login-first's move on by themselves while the presses go.
            val shown = StartSlides.indices.first { runCatching { rule.node(StartGalleryTags.art(it)).fetchSemanticsNode() }.isSuccess }
            rule.node(StartGalleryTags.art(shown)).performClick()
            rule.mainClock.advanceTimeBy(apartMillis)
        }
        rule.mainClock.autoAdvance = true
    }

    /** Happy Cloud's slide alone, still, then the four sign-in buttons, in Android's order, Google first. */
    @Test
    fun theWelcomeIsOneSlideThenTheFourWaysIn() {
        screen()
        rule.onNodeWithText("Happy Cloud").assertExists()
        rule.onNodeWithText("A hardened, high-performance control plane for your agents, hosted by Happy.").assertExists()
        rule.node(StartGalleryTags.art(1)).assertDoesNotExist()
        rule.node(StartGalleryTags.dot(0)).assertDoesNotExist()
        val order = buttons.map { (tag, label) -> rule.node(tag).assert(hasAnyDescendant(hasText(label))).bounds }
        for (i in 1 until order.size) assertDp("${buttons[i].second} 12 under the one before", order[i - 1].bottom + 12.dp, order[i].top)
        assertDp("email 24 above the bottom", (891 - 24).dp, order.last().bottom)
        rule.onNodeWithText("Continue").assertDoesNotExist()
        rule.onNodeWithText("Other ways", substring = true).assertDoesNotExist()
        for ((_, label) in buttons) rule.onNodeWithText(label).performClick()
        rule.node(HeaderTags.LEFT).performClick()
        assertEquals(listOf("google", "browser apple", "browser github", "email", "back"), taps)
    }

    private val buttons = listOf(
        CloudTags.GOOGLE to "Continue with Google",
        CloudTags.PRIMARY to "Sign in with Apple",
        CloudTags.SECONDARY to "Sign in with GitHub",
        CloudTags.EMAIL_SIGN_IN to "Continue with email",
    )

    /** While Google's sheet is up or the code is exchanged none can be pressed again. */
    @Test
    fun whileFinishingAllWait() = checkAllWait(CloudAccountState.Finishing)

    /** Nor while the browser's sign-in is up. */
    @Test
    fun whileInTheBrowserAllWait() = checkAllWait(CloudAccountState.InBrowser)

    private fun checkAllWait(state: CloudAccountState) {
        screen(state)
        rule.node(CloudTags.PRIMARY).assertIsNotEnabled()
        rule.node(CloudTags.GOOGLE).assertIsNotEnabled()
        rule.node(CloudTags.SECONDARY).assertIsNotEnabled()
        rule.node(CloudTags.EMAIL_SIGN_IN).assertIsNotEnabled()
    }

    /** A failed sign-in stays on the welcome: why, in red over the button, which tries again. */
    @Test
    fun aFailedSignInSaysWhyOverTheButton() {
        screen(CloudAccountState.Failed(ServerAuthException.Reason.Denied))
        rule.node(CloudTags.SLIDES).assertExists()
        rule.onNodeWithText("Sign in with GitHub").performClick()
        assertEquals(listOf("browser github"), taps)
    }

    /** Happy Cloud out of reach is said about the connection, never a server address, and signs nothing out. */
    @Test
    fun anUnreachableSignInSaysHappyCouldntConnect() {
        screen(CloudAccountState.Failed(ServerAuthException.Reason.Unreachable))
        rule.onNodeWithText("Happy couldn’t connect to Happy Cloud. Check your connection and try again.").assertExists()
        rule.onNodeWithText("Check the address", substring = true).assertDoesNotExist()
        rule.onNodeWithText("Sign in with GitHub").assertExists()
    }

    @Test
    fun anEndedSessionSaysSoOverContinue() {
        screen(CloudAccountState.SignedOut(expired = true))
        rule.onNodeWithText("Your Happy Cloud sign-in has ended.", substring = true).assertExists()
        rule.node(CloudTags.PRIMARY).assertExists()
    }

    @Test
    fun nineQuickPressesOrTenSlowOnesRevealNothing() {
        screen()
        press(9)
        rule.node(CloudTags.LOGIN).assertDoesNotExist()
        rule.onNodeWithText("Sign in with a test account.").assertDoesNotExist()
        // A pause, then ten more spread over five seconds: never ten within four.
        rule.mainClock.advanceTimeBy(5_000)
        press(10, apartMillis = 500)
        rule.node(CloudTags.LOGIN).assertDoesNotExist()
        rule.node(CloudTags.PRIMARY).assertExists()
    }

    @Test
    fun tenQuickPressesRevealTheFormAndItsErrorsShowInline() {
        screen()
        press(10)
        rule.onNodeWithText("Sign in with a test account.").assertExists()
        rule.node(CloudTags.LOGIN).performTextInput(" qa-android ")
        rule.node(CloudTags.PASSWORD).performTextInput("hunter22")
        rule.node(CloudTags.PASSWORD).assertTextEquals("••••••••")

        answers += PasswordSignIn.Wrong
        rule.node(CloudTags.PRIMARY).performClick()
        rule.onNodeWithText("That login or password is wrong.").assertExists()
        assertEquals(listOf("qa-android" to "hunter22"), tries)

        answers += PasswordSignIn.Locked(15)
        rule.node(CloudTags.PRIMARY).performClick()
        rule.onNodeWithText("Too many tries. Try again in 15 min.").assertExists()

        answers += PasswordSignIn.Failed(CloudException.Reason.Unreachable)
        rule.node(CloudTags.PRIMARY).performClick()
        rule.onNodeWithText("Too many tries", substring = true).assertDoesNotExist()
        rule.onNodeWithText("Happy couldn’t connect to Happy Cloud. Check your connection and try again.").assertExists()
        assertEquals(3, tries.size)
        // The browser's sign-in is still there, under it.
        rule.node(CloudTags.SECONDARY).assertExists()
    }

    /** login-first is where such an account signs in too: ten presses there open the same form, and Back is it again. */
    @Test
    fun tenQuickPressesOnLoginFirstRevealTheFormToo() {
        rule.setHappyContent {
            LoginScreen(
                CloudAccountState.SignedOut(), false, {}, {}, {}, { login, password -> tries += login to password; answers.removeFirst() }, StartMenuItems(),
            )
        }
        press(10)
        rule.onNodeWithText("Sign in with a test account.").assertExists()
        rule.node(CloudTags.LOGIN).performTextInput("qa-android")
        rule.node(CloudTags.PASSWORD).performTextInput("hunter22")
        answers += PasswordSignIn.Wrong
        rule.node(CloudTags.PRIMARY).performClick()
        rule.onNodeWithText("That login or password is wrong.").assertExists()
        assertEquals(listOf("qa-android" to "hunter22"), tries)
        rule.node(HeaderTags.LEFT).performClick()
        rule.node(CloudTags.LOGIN).assertDoesNotExist()
        rule.node(CloudTags.EMAIL_SIGN_IN).assertExists()
    }

    /** The account's first server: Create your server says it is the first, with no invite to type in. */
    @Test
    fun theFirstServerHasNoInvite() {
        rule.setHappyContent {
            CloudCreateScreen(name = "", availability = null, busy = false, failure = null, onName = {}, onCreate = {}, onBack = {}, first = true)
        }
        rule.onNodeWithText("Create your server").assertExists()
        rule.onNodeWithText("Name your team’s first server. You can always change this later.").assertExists()
        rule.onNodeWithText("Have an invite? Join a server").assertDoesNotExist()
    }
}
