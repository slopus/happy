package com.slopus.happy.ui.connection

import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasAnyDescendant
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.R
import com.slopus.happy.connection.CloudAccountState
import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.CloudLastSignIn
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.PasswordSignIn
import com.slopus.happy.connection.ServerAuthException
import androidx.test.core.app.ApplicationProvider
import java.security.MessageDigest
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.PHONE_WIDTH
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.components.HeaderTags
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.start.StartGalleryTags
import com.slopus.happy.ui.start.StartSlide
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/**
 * Happy Cloud's steps, desktop's (CloudConnectScreen.tsx): the welcome's
 * slides and Continue, its hidden test-account sign-in, the last sign-in's
 * label, and Your servers.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class CloudWelcomeTest {
    @get:Rule val rule = createComposeRule()

    private val tries = mutableListOf<Pair<String, String>>()
    private val answers = ArrayDeque<PasswordSignIn>()
    private val taps = mutableListOf<String>()

    private fun screen(
        state: CloudAccountState = CloudAccountState.SignedOut(),
        servers: List<CloudServer>? = null,
        here: Set<String> = emptySet(),
        joins: Map<String, CloudJoin> = emptyMap(),
        email: String? = null,
        remembered: CloudLastSignIn.Label? = null,
    ) = rule.setHappyContent {
        CloudScreen(
            state = state,
            servers = servers,
            failure = null,
            here = here,
            joins = joins,
            image = { null },
            onOpenBrowser = { taps += "browser ${it.id}" },
            onSignInWithGoogle = { taps += "google" },
            onEmail = { taps += "email" },
            signInWithPassword = { login, password -> tries += login to password; answers.removeFirst() },
            onReload = {},
            onJoinServer = { taps += "join ${it.name}" },
            onContinue = { taps += "continue" },
            onSignOut = { taps += "signOut" },
            onBack = { taps += "back" },
            email = email,
            onOpenServer = { taps += "open ${it.name}" },
            remembered = remembered,
            onForget = { taps += "forget" },
            onScanInvite = { taps += "scan invite" },
            onPasteInvite = { taps += "paste invite" },
        )
    }

    /** The clock moves only as told: left to itself, it would run out each replay of the scene between presses. */
    private fun press(times: Int, apartMillis: Long = 100) {
        rule.mainClock.autoAdvance = false
        repeat(times) {
            // Whichever slide shows: they move on by themselves while the presses go.
            val shown = CloudSlides.indices.first { runCatching { rule.node(StartGalleryTags.art(it)).fetchSemanticsNode() }.isSuccess }
            rule.node(StartGalleryTags.art(shown)).performClick()
            rule.mainClock.advanceTimeBy(apartMillis)
        }
        rule.mainClock.autoAdvance = true
    }

    /**
     * Desktop's five slides in its order, with its words (the first in Liquid
     * Metal), then the accounts service's sign-in page's four buttons, in
     * Android's order, Google first: Continue with Google, Sign in with
     * Apple, Sign in with GitHub, Continue with email.
     */
    @Test
    fun theWelcomeIsDesktopsSlidesThenTheFourWaysIn() {
        assertEquals(StartSlide.Art.Cloud, CloudSlides[0].art)
        assertEquals(
            listOf(R.raw.state_robot, R.raw.state_closed_lock, R.raw.state_sparkles, R.raw.state_open_hands),
            CloudSlides.drop(1).map { (it.art as StartSlide.Art.Scene).raw },
        )
        screen()
        rule.onNodeWithText("Happy Cloud").assertExists()
        rule.onNodeWithText("A hardened, high-performance control plane for your agents, hosted by Happy.").assertExists()
        for (title in listOf("Built for lots of agents", "Programmable permissions", "No lock-in", "Private open source")) {
            rule.onNodeWithContentDescription(title).assertExists()
        }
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

    /** Desktop's scenes, its files byte for byte (assets/animations/PROVENANCE.md at dca9b205). */
    @Test
    fun theScenesAreDesktopsBytes() {
        val resources = ApplicationProvider.getApplicationContext<android.content.Context>().resources
        for ((raw, hash) in listOf(
            R.raw.state_closed_lock to "f6087f51de1ccc7d",
            R.raw.state_open_hands to "7b5b9d98156057d2",
            R.raw.state_cloud_variation to "4833ea8c714e3538",
            R.raw.state_tree to "cb7c9a130992909a",
        )) {
            val bytes = resources.openRawResource(raw).use { it.readBytes() }
            val actual = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
            assertEquals(resources.getResourceEntryName(raw), hash, actual.take(16))
        }
    }

    /** Happy Cloud out of reach says so, in its own words rather than a server address's, and signs nothing out. */
    @Test
    fun anUnreachableSignInSaysHappyCloudCouldntBeReached() {
        screen(CloudAccountState.Failed(ServerAuthException.Reason.Unreachable))
        rule.onNodeWithText("Happy Cloud couldn't be reached. Check your connection and try again.").assertExists()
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
        rule.onNodeWithText("Happy Cloud couldn't be reached. Check your connection and try again.").assertExists()
        assertEquals(3, tries.size)
        // The browser's sign-in is still there, under it.
        rule.node(CloudTags.SECONDARY).assertExists()
    }

    private val acme = CloudServer(id = "s1", name = "acme", url = "https://acme.happy-clusters.com", displayName = "Acme")
    private val beta = CloudServer(id = "s2", name = "beta", url = "https://beta.happy-clusters.com")

    /**
     * Your servers: who is signed in, with Use another account; the servers
     * already in the app with Open, then those to join with Join; Create
     * your own off, saying why; no invite code, invites being links.
     */
    @Test
    fun yourServers() {
        screen(CloudAccountState.SignedIn, servers = listOf(acme, beta), here = setOf("https://beta.happy-clusters.com"), email = "olga@acme.com")
        rule.onNodeWithText("Your servers").assertExists()
        rule.onNodeWithText("Signed in as olga@acme.com").assertExists()
        rule.onNodeWithText("In this app").assertExists()
        rule.onNodeWithText("You can join").assertExists()
        rule.onNodeWithText("@acme").assertExists()
        rule.node(CloudTags.PRIMARY).assertDoesNotExist()
        rule.onNodeWithContentDescription("Join Acme").performClick()
        rule.onNodeWithContentDescription("Open beta").performClick()
        rule.node(CloudTags.CREATE).performScrollTo().assertIsNotEnabled()
        rule.onNodeWithText("New server setup currently only works on desktop.").assertExists()
        // An invite is scanned or pasted from here, the list there or not.
        assertTrue("the invite's way is over Create", rule.node(CloudTags.INVITE).bounds.bottom <= rule.node(CloudTags.CREATE).bounds.top)
        rule.node(CloudTags.INVITE).assertIsEnabled()
        // Invites are links, accepted on the web.
        rule.onNodeWithText("Join with an invite").assertDoesNotExist()
        rule.onNodeWithText("Use another account").performScrollTo().performClick()
        // Back leaves the account, so the welcome can use another.
        rule.node(HeaderTags.LEFT).performClick()
        assertEquals(listOf("join acme", "open beta", "signOut", "signOut"), taps)
    }

    /** An account with no server stays here, and says how to join one: Scan or paste an invite, there on the list. */
    @Test
    fun noServersSaysToOpenAnInvite() {
        screen(CloudAccountState.SignedIn, servers = emptyList())
        rule.onNodeWithText("Your account isn’t on a server yet. Scan or paste an invite from your team to join one.").assertExists()
        rule.onNodeWithText("Signed in to Happy Cloud").assertExists()
        rule.onNodeWithText("In this app").assertDoesNotExist()
        rule.onNodeWithText("You can join").assertDoesNotExist()
        rule.node(CloudTags.INVITE).performScrollTo().assertIsEnabled().performClick()
        rule.onNodeWithText("Scan QR code").assertExists()
        rule.node(CloudTags.INVITE_SCAN).performClick()
        rule.node(CloudTags.INVITE).performClick()
        rule.onNodeWithText("Paste invite link").assertExists()
        rule.node(CloudTags.INVITE_PASTE).performClick()
        assertEquals(listOf("scan invite", "paste invite"), taps)
    }

    /** The last sign-in's way says Last used, its email shows with Forget, and nothing of its session is there. */
    @Test
    fun theLastSignInIsRememberedUntilForgotten() {
        screen(remembered = CloudLastSignIn.Label("olga@acme.com", CloudLastSignIn.Method.GitHub))
        rule.node(CloudTags.LAST_USED).assertExists()
        rule.onNodeWithText("olga@acme.com").assertExists()
        rule.onNodeWithContentDescription("Forget olga@acme.com").performClick()
        assertEquals(listOf("forget"), taps)
    }

    @Test
    fun aJoinedServerReadsJoinedAndContinueTakesYouIn() {
        screen(CloudAccountState.SignedIn, servers = listOf(acme, beta), joins = mapOf("s2" to CloudJoin.Joined))
        rule.onNodeWithText("Joined").assertExists()
        rule.onNodeWithContentDescription("Join beta").assertDoesNotExist()
        rule.node(CloudTags.PRIMARY).performClick()
        assertEquals(listOf("continue"), taps)
    }

    /** While one joins, the others wait, Open waits, and Back stays. */
    @Test
    fun whileOneJoinsNothingElseGoes() {
        screen(CloudAccountState.SignedIn, servers = listOf(acme, beta), here = setOf("https://beta.happy-clusters.com"), joins = mapOf("s1" to CloudJoin.Joining))
        rule.onNodeWithContentDescription("Open beta").assertIsNotEnabled()
        rule.node(CloudTags.CREATE).assertIsNotEnabled()
        rule.node(HeaderTags.LEFT).performClick()
        assertEquals(emptyList<String>(), taps)
    }

    /** The account's first server: Create your server says it is the first, with no invite to type in. */
    @Test
    fun theFirstServerHasNoInvite() {
        rule.setHappyContent {
            CloudCreateScreen(name = "", availability = null, busy = false, failure = null, onName = {}, onCreate = {}, onBack = {}, first = true)
        }
        rule.onNodeWithText("Create your server").assertExists()
        rule.onNodeWithText("Name your team’s first server. You can always ask your assistant Joy to change this later.").assertExists()
        rule.onNodeWithText("Have an invite? Join a server").assertDoesNotExist()
    }
}
