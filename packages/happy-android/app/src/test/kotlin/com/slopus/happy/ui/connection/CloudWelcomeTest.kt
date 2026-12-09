package com.slopus.happy.ui.connection

import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasAnyDescendant
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasTestTag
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
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasContentDescription
import org.junit.Assert.assertTrue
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
        remembered: CloudLastSignIn.Label? = null,
        email: String? = null,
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
            onSignOut = { taps += "signOut" },
            onCreate = { taps += "create" },
            onBack = { taps += "back" },
            onOpenServer = { taps += "open ${it.name}" },
            remembered = remembered,
            onScan = { taps += "scan" },
            email = email,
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
     * Metal) and iOS's Built for teams second, then the four sign-in buttons, in Android's order, Google first: Continue with Google, Sign in with
     * Apple, Sign in with GitHub, Continue with email.
     */
    @Test
    fun theWelcomeIsDesktopsSlidesThenTheFourWaysIn() {
        assertEquals(StartSlide.Art.Cloud, CloudSlides[0].art)
        assertEquals(
            listOf(R.raw.state_alien_monster, R.raw.state_robot, R.raw.state_closed_lock, R.raw.state_sparkles, R.raw.state_open_hands),
            CloudSlides.drop(1).map { (it.art as StartSlide.Art.Scene).raw },
        )
        screen()
        rule.onNodeWithText("Happy Cloud").assertExists()
        rule.onNodeWithText("A hardened, high-performance control plane for your agents, hosted by Happy.").assertExists()
        for (title in listOf("Built for teams", "Built for lots of agents", "Programmable permissions", "No lock-in", "Private open source")) {
            rule.onNodeWithContentDescription(title).assertExists()
        }
        val order = buttons.map { (tag, label) -> rule.node(tag).assert(hasAnyDescendant(hasText(label))).bounds }
        for (i in 1 until order.size) assertDp("${buttons[i].second} 12 under the one before", order[i - 1].bottom + 12.dp, order[i].top)
        // Where Scan QR code is on the first screen: 24 above the bottom ([CloudWelcomeLayoutTest]).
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
     * Your servers: just the title and its line, who is signed in only
     * over the ⋮'s Use another account and Get help; one list, those already in the app first, no group names, each whole row the
     * one tap all the way in (Steve); Create server the bar's +; Scan QR
     * code held at the bottom.
     */
    @Test
    fun yourServers() {
        screen(CloudAccountState.SignedIn, servers = listOf(acme, beta), here = setOf("https://beta.happy-clusters.com"), email = "ada@example.com")
        rule.onNodeWithText("Your servers").assertExists()
        rule.onNodeWithText("Open any server your account is on.").assertExists()
        for (gone in listOf("In this app", "You can join", "Join", "Open", "Create your own", "Scan or paste an invite", "Use another account", "Signed in to Happy Cloud", "Signed in as ada@example.com")) {
            rule.onNodeWithText(gone).assertDoesNotExist()
        }
        rule.onNodeWithText("@acme").assertExists()
        rule.node(CloudTags.PRIMARY).assertDoesNotExist()
        // The one in the app first.
        assertTrue(rule.node(CloudTags.server("beta")).bounds.top < rule.node(CloudTags.server("acme")).bounds.top)
        // TalkBack: its name and handle, a button that opens it.
        rule.onNode(hasTestTag(CloudTags.server("acme"))).assert(hasText("Acme") and hasText("@acme") and hasClickAction()).performClick()
        rule.node(CloudTags.server("beta")).performClick()
        // Held at the bottom, the start screen's secondary pill across the column: the app's one scanner.
        val scan = rule.node(CloudTags.SCAN).assert(hasAnyDescendant(hasText("Scan QR code"))).bounds
        assertDp("Scan QR code on the bottom margin", rule.onRoot().getUnclippedBoundsInRoot().bottom - CloudServersSpec.bottom * 2, scan.bottom)
        assertDp("as wide as the column", PHONE_WIDTH.dp - CloudSpec.sidePadding * 2, scan.width)
        rule.node(CloudTags.SCAN).performClick()
        // Create server: the bar's +, its name what TalkBack says.
        rule.node(CloudTags.CREATE).assert(hasAnyDescendant(hasContentDescription("Create server")) or hasContentDescription("Create server"))
        assertTrue("the + before the ⋮", rule.node(CloudTags.CREATE).bounds.right <= rule.node(CloudTags.MENU).bounds.left)
        rule.node(CloudTags.CREATE).performClick()
        // Invites are links, accepted on the web.
        rule.onNodeWithText("Join with an invite").assertDoesNotExist()
        // Who is signed in, over Use another account (signing out) and Get help: the ⋮'s.
        rule.node(CloudTags.MENU).performClick()
        val signedIn = rule.onNodeWithText("Signed in as ada@example.com").bounds
        val another = rule.onNodeWithText("Use another account").bounds
        val help = rule.onNodeWithText("Get help").bounds
        assertTrue("signed in, another account, help, in that order", signedIn.top < another.top && another.top < help.top)
        rule.onNodeWithText("Use another account").performClick()
        // Back leaves the account too, so the welcome can use another: its own tap (the connect flow's `back`), not Use another account's.
        rule.node(HeaderTags.LEFT).performClick()
        assertEquals(listOf("join acme", "open beta", "scan", "create", "signOut", "back"), taps)
    }

    /** Before `GET /v1/me` answers, the ⋮ says only that someone is signed in. */
    @Test
    fun theMenuSaysWhoOnceItIsKnown() {
        screen(CloudAccountState.SignedIn, servers = listOf(acme))
        rule.node(CloudTags.MENU).performClick()
        rule.onNodeWithText("Signed in to Happy Cloud").assertExists()
        rule.onNodeWithText("Use another account").assertExists()
    }

    /** The row being opened spins at its end, and no row takes a second tap meanwhile. */
    @Test
    fun theServerBeingOpenedSpinsInItsRow() {
        screen(CloudAccountState.SignedIn, servers = listOf(acme, beta), joins = mapOf("s2" to CloudJoin.Joining))
        rule.node(CloudTags.PRIMARY).assertDoesNotExist()
        rule.node(CloudTags.server("beta")).assertIsNotEnabled()
        rule.node(CloudTags.server("acme")).assertIsNotEnabled().performClick()
        assertEquals(emptyList<String>(), taps)
    }

    /**
     * The tapped row keeps its chevron, never a Join, until a spinner takes
     * the chevron's place once it has been opening
     * [CloudServersSpec.SPINNER_DELAY] (iOS's CloudServerRow); the chevron
     * is back once it ends. A second tap meanwhile sends nothing.
     */
    @Test
    fun aSlowOpenSpinsInTheChevronsPlace() {
        val joins = mutableStateMapOf<String, CloudJoin>()
        rule.mainClock.autoAdvance = false
        screen(CloudAccountState.SignedIn, servers = listOf(acme, beta), joins = joins)
        fun end(tag: String) = rule.onNode(hasTestTag(tag) and hasAnyAncestor(hasTestTag(CloudTags.server("acme"))), useUnmergedTree = true)
        end(CloudTags.CHEVRON).assertExists()
        rule.node(CloudTags.server("acme")).performClick()
        joins["s1"] = CloudJoin.Joining
        rule.mainClock.advanceTimeByFrame()
        rule.node(CloudTags.server("acme")).performClick()
        rule.mainClock.advanceTimeBy(CloudServersSpec.SPINNER_DELAY - 50)
        end(CloudTags.CHEVRON).assertExists()
        end(CloudTags.BUSY).assertDoesNotExist()
        rule.onNodeWithText("Join", useUnmergedTree = true).assertDoesNotExist()
        rule.mainClock.advanceTimeBy(100)
        end(CloudTags.BUSY).assertExists()
        end(CloudTags.CHEVRON).assertDoesNotExist()
        rule.onNodeWithText("Join", useUnmergedTree = true).assertDoesNotExist()
        joins.remove("s1")
        rule.mainClock.advanceTimeByFrame()
        end(CloudTags.CHEVRON).assertExists()
        end(CloudTags.BUSY).assertDoesNotExist()
        assertEquals(listOf("join acme"), taps)
    }

    /** While one opens, nothing else goes: the other rows, +, ⋮ and Scan QR code wait. Back stays, the one way out. */
    @Test
    fun whileOneJoinsNothingElseGoes() {
        screen(CloudAccountState.SignedIn, servers = listOf(acme, beta), here = setOf("https://beta.happy-clusters.com"), joins = mapOf("s1" to CloudJoin.Joining))
        rule.node(CloudTags.server("beta")).assertIsNotEnabled()
        rule.node(CloudTags.CREATE).assertIsNotEnabled()
        rule.node(CloudTags.SCAN).assertIsNotEnabled()
        rule.node(CloudTags.MENU).assertIsNotEnabled()
        assertEquals(emptyList<String>(), taps)
        // Back is never held (the connect flow's `back`): it returns to the list, whatever the server answers then.
        rule.node(HeaderTags.LEFT).performClick()
        assertEquals(listOf("back"), taps)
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

    /** Plain Create says its name check failed (the review's fifth finding) where it said "Checking…" for good before. */
    @Test
    fun plainCreateSaysTheCheckFailed() {
        rule.setHappyContent {
            CloudCreateScreen(name = "acme", availability = null, busy = false, failure = null, onName = {}, onCreate = {}, onBack = {}, checkFailed = true)
        }
        rule.onNodeWithText("Couldn’t check @acme. Check your connection.").assertExists()
        rule.onNodeWithText("Checking…").assertDoesNotExist()
    }
}
