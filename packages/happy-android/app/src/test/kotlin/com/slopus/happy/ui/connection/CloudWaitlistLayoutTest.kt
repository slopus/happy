package com.slopus.happy.ui.connection

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.DpRect
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.CloudAccountState
import com.slopus.happy.connection.CloudName
import com.slopus.happy.connection.PasswordSignIn
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.start.StartGalleryTags
import com.slopus.happy.ui.start.StartScreen
import com.slopus.happy.ui.start.StartTags
import com.slopus.happy.ui.start.StartWay
import com.slopus.happy.ui.start.StartVariant
import com.slopus.happy.ui.start.StartVariants
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The smallest phone the layouts are checked on. */
private const val SMALL_PHONE = "w360dp-h640dp-xhdpi"

/**
 * Happy Cloud's waitlist (desktop's): the welcome's offer and its ways to
 * sign in hold every word, picture and dot where it is, Join waitlist
 * stands on the first way to sign in, and the hero is where the first
 * screen's is, on a large phone and the smallest. Then Reserve your team
 * handle and You're on the waitlist.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CloudWaitlistLayoutTest {
    @get:Rule val rule = createComposeRule()

    private var cloud by mutableStateOf(true)
    private var waitlist by mutableStateOf(CloudWaitlist.Offer)
    private var joins = 0

    @After fun reset() {
        StartVariants.debug = StartVariant.P
    }

    private fun screens() = rule.setHappyContent {
        if (!cloud) {
            StartScreen(connecting = false, onStart = {}, onScan = {}, initialWay = StartWay.Cloud)
        } else {
            CloudScreen(
                state = CloudAccountState.SignedOut(), servers = null, failure = null, here = emptySet(), joins = emptyMap(), image = { null },
                onOpenBrowser = {}, onSignInWithGoogle = {}, onEmail = {}, signInWithPassword = { _, _ -> PasswordSignIn.Wrong },
                onReload = {}, onJoinServer = {}, onSignOut = {}, onCreate = {}, onBack = {},
                waitlist = waitlist,
                onJoinWaitlist = {
                    joins++
                    waitlist = CloudWaitlist.SignIn
                },
            )
        }
    }

    /** What must never move: the hero, its title and line, the dots, and the block of buttons. */
    private val still = listOf(
        // The gallery itself: on Happy Cloud's welcome its box is tagged as the slides.
        CloudTags.SLIDES,
        StartGalleryTags.art(0),
        StartGalleryTags.title(0),
        StartGalleryTags.body(0),
        StartGalleryTags.DOTS,
        CloudTags.SIGN_IN_WAYS,
    )

    private fun measure(): Map<String, DpRect> = still.associateWith { rule.node(it).bounds }

    private fun assertSame(before: Map<String, DpRect>, after: Map<String, DpRect>) {
        for (tag in still) {
            val a = before.getValue(tag)
            val b = after.getValue(tag)
            assertDp("$tag: top", a.top, b.top)
            assertDp("$tag: left", a.left, b.left)
            assertDp("$tag: width", a.width, b.width)
            assertDp("$tag: height", a.height, b.height)
        }
    }

    private fun offerThenSignIn(variant: StartVariant) {
        StartVariants.debug = variant
        screens()
        rule.waitForIdle()
        // The offer: Join waitlist on the first way to sign in, its line under it, the ways themselves unheard.
        val offer = measure()
        val join = rule.node(CloudTags.JOIN_WAITLIST).bounds
        val ways = offer.getValue(CloudTags.SIGN_IN_WAYS)
        assertDp("join waitlist on the first way's top", ways.top, join.top)
        assertDp("join waitlist as wide as the ways", ways.width, join.width)
        assertDp("join waitlist Start's height", 50, join.height)
        val note = rule.node(CloudTags.WAITLIST_NOTE).bounds
        assertDp("its line 8 under it", join.bottom + 8.dp, note.top)
        assertTrue("its line inside the ways' block", note.bottom <= ways.bottom + 0.34.dp)
        rule.onNodeWithText("Continue with Google").assertDoesNotExist()
        rule.onNodeWithText("Reserve your team’s handle. We’ll email you as soon as there’s room.").assertIsDisplayed()

        rule.node(CloudTags.JOIN_WAITLIST).performClick()
        rule.waitForIdle()
        assertEquals(1, joins)
        // The ways to sign in where Join waitlist was, and nothing else moved.
        rule.onNodeWithText("Join waitlist").assertDoesNotExist()
        rule.onNodeWithText("Continue with Google").assertIsDisplayed()
        val google = rule.node(CloudTags.GOOGLE).bounds
        assertDp("google where join waitlist was", join.top, google.top)
        assertDp("google as wide", join.width, google.width)
        assertSame(offer, measure())

        // Back to the offer: still nothing moves.
        waitlist = CloudWaitlist.Offer
        rule.waitForIdle()
        assertSame(offer, measure())
    }

    @Test fun nothingMovesBetweenTheOfferAndTheWaysToSignIn() = offerThenSignIn(StartVariant.P)
    @Test fun nothingMovesA() = offerThenSignIn(StartVariant.A)
    @Test fun nothingMovesB() = offerThenSignIn(StartVariant.B)
    @Test fun nothingMovesC() = offerThenSignIn(StartVariant.C)
    @Test @Config(qualifiers = SMALL_PHONE) fun nothingMovesOnTheSmallestPhone() = offerThenSignIn(StartVariant.P)
    @Test @Config(qualifiers = SMALL_PHONE) fun nothingMovesSmallA() = offerThenSignIn(StartVariant.A)
    @Test @Config(qualifiers = SMALL_PHONE) fun nothingMovesSmallB() = offerThenSignIn(StartVariant.B)
    @Test @Config(qualifiers = SMALL_PHONE) fun nothingMovesSmallC() = offerThenSignIn(StartVariant.C)

    /** The hero and its words where the first screen's are, the waitlist offered or joined, whatever the welcome's own slides' words take. */
    private fun heroWhereTheFirstScreensIs(variant: StartVariant) {
        StartVariants.debug = variant
        cloud = false
        screens()
        rule.waitForIdle()
        val art = rule.node(StartGalleryTags.art(0)).bounds
        val title = rule.node(StartGalleryTags.title(0)).bounds
        for (state in CloudWaitlist.entries) {
            cloud = true
            waitlist = state
            rule.waitForIdle()
            assertDp("$state: the art's top", art.top, rule.node(StartGalleryTags.art(0)).bounds.top)
            assertDp("$state: the art's left", art.left, rule.node(StartGalleryTags.art(0)).bounds.left)
            assertDp("$state: the title's top", title.top, rule.node(StartGalleryTags.title(0)).bounds.top)
        }
    }

    @Test fun theHeroIsWhereTheFirstScreensIs() = heroWhereTheFirstScreensIs(StartVariant.P)
    @Test fun heroA() = heroWhereTheFirstScreensIs(StartVariant.A)
    @Test fun heroB() = heroWhereTheFirstScreensIs(StartVariant.B)
    @Test fun heroC() = heroWhereTheFirstScreensIs(StartVariant.C)
    @Test @Config(qualifiers = SMALL_PHONE) fun theHeroIsWhereTheFirstScreensIsOnTheSmallestPhone() = heroWhereTheFirstScreensIs(StartVariant.P)
    @Test @Config(qualifiers = SMALL_PHONE) fun heroSmallA() = heroWhereTheFirstScreensIs(StartVariant.A)
    @Test @Config(qualifiers = SMALL_PHONE) fun heroSmallB() = heroWhereTheFirstScreensIs(StartVariant.B)
    @Test @Config(qualifiers = SMALL_PHONE) fun heroSmallC() = heroWhereTheFirstScreensIs(StartVariant.C)

    /** The first screen's Happy Cloud paragraph: one, over the toggle, its room kept on Self Hosted, so choosing moves nothing. */
    @Test
    fun theCloudParagraphKeepsItsRoom() {
        cloud = false
        screens()
        rule.waitForIdle()
        val note = rule.node(StartTags.CLOUD_NOTE).bounds
        val toggle = rule.node(StartTags.TOGGLE).bounds
        val start = rule.node(StartTags.CONNECT).bounds
        val paragraph = "Your agents keep working in the cloud, even with your laptop closed. Collaborate with your team on tasks and documents, and share a feed."
        rule.onNodeWithText(paragraph).assertIsDisplayed()
        assertDp("16 over the toggle", toggle.top - 16.dp, note.bottom)
        rule.node(StartTags.TOGGLE_SELF_HOSTED).performClick()
        rule.waitForIdle()
        rule.onNodeWithText(paragraph).assertDoesNotExist()
        assertEquals(note, rule.node(StartTags.CLOUD_NOTE).bounds)
        assertEquals(toggle, rule.node(StartTags.TOGGLE).bounds)
        assertEquals(start, rule.node(StartTags.CONNECT).bounds)
    }

    @Test
    fun reserveAsksForTheHandle() {
        var reserved = 0
        rule.setHappyContent {
            CloudReserveScreen(name = "acme", availability = CloudName.Available, busy = false, failure = null, onName = {}, onReserve = { reserved++ }, onBack = {})
        }
        rule.onNodeWithText("Reserve your team handle").assertIsDisplayed()
        rule.onNodeWithText("Pick the handle your team will use. We’ll hold it for you while you’re on the waitlist.").assertIsDisplayed()
        rule.onNodeWithText("@acme is available.").assertIsDisplayed()
        rule.node(CloudTags.PRIMARY).performClick()
        assertEquals(1, reserved)
        rule.onNodeWithText("Reserve my team’s handle").assertIsDisplayed()
    }

    @Test
    fun theWaitlistNamesTheEmailAndTheHandle() {
        var email by mutableStateOf<String?>("ada@example.com")
        var done = 0
        rule.setHappyContent {
            CloudWaitlistScreen(
                handle = "acme",
                email = email,
                onBack = {},
                primary = CloudAction("Done", { done++ }),
            )
        }
        rule.onNodeWithText("You’re on the waitlist").assertIsDisplayed()
        rule.onNodeWithText("Kirill, Happy’s cofounder, will email you at ada@example.com as soon as there’s room for your team.").assertIsDisplayed()
        val card = rule.node(CloudTags.WAITLIST_CARD).bounds
        assertTrue("the card a server row's height", card.height >= CloudServersSpec.rowHeight - 0.34.dp)
        assertTrue("the card under the words", card.top >= rule.node(CloudTags.TITLE).bounds.bottom)
        rule.onNodeWithText("@acme").assertIsDisplayed()
        rule.onNodeWithText("Reserved for your team").assertIsDisplayed()
        rule.node(CloudTags.PRIMARY).performClick()
        assertEquals(1, done)
        email = null
        rule.waitForIdle()
        rule.onNodeWithText("Kirill, Happy’s cofounder, will email you as soon as there’s room for your team.").assertIsDisplayed()
    }
}
