package com.slopus.happy.ui.conversation

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.width
import androidx.compose.material3.DrawerState
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.hapticfeedback.HapticFeedback
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.test.TouchInjectionScope
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.chat.markdown.parseMarkdown
import com.slopus.happy.conversation.AgentInfo
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.conversation.Delivery
import com.slopus.happy.conversation.Reactions
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.chat.MessageTags
import com.slopus.happy.ui.messaging.ChannelScreen
import com.slopus.happy.ui.messaging.ChannelScreenActions
import com.slopus.happy.ui.messaging.ChannelTags
import com.slopus.happy.ui.messaging.MessagingFixtures
import com.slopus.happy.ui.messaging.RepliesFixtures
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** Swipe to reply: where it begins, what it answers, and what keeps its own drag. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ReplySwipeTest {
    @get:Rule val rule = createComposeRule()
    private val answered = mutableListOf<String>()
    private val haptics = mutableListOf<HapticFeedbackType>()
    private val drawer = DrawerState(DrawerValue.Closed)
    private var held = 0
    /** Off as on a pushed page, where nothing but the reply hears a drag that way. */
    private var drawerDrags = true
    private var toggled = 0

    private fun answer(id: String, text: String) = ConversationRow.Text("$id:0", text, parseMarkdown(text))
    private fun mine(id: String, text: String) = ConversationRow.User("$id:user", id, text, parseMarkdown(text), emptyList(), Delivery.Sent, createdAt = MessagingFixtures.NOW)
    private val code = "```\n" + "val wide = listOf(1, 2, 3) ".repeat(20) + "\n```"
    private val rows = (1..12).map { answer("old$it", "An earlier line, number $it.") } + listOf(
        mine("u1", "What is left before Thursday?"), answer("a1", "Three things are left."),
        ConversationRow.ReactionBar("a1:reactions", "a1", Reactions(listOf(com.slopus.happy.conversation.Reaction("👍", 1, listOf(com.slopus.happy.conversation.Reactor(false, MessagingFixtures.ME)))), emptySet(), 1), com.slopus.happy.conversation.ReactionSide.Agent),
        ConversationRow.Reasoning("t1:0", "Weighing the dates.", false), answer("c1", code), mine("u2", "Good."),
    )
    private var state by mutableStateOf(state(rows))
    private var offered by mutableStateOf<(String) -> Boolean>({ true })

    private fun state(rows: List<ConversationRow>) = ConversationState(
        created = true, loaded = true, rows = rows.asReversed(), agent = AgentInfo("a1", "w1", null, "Plan the launch", "idle", null, null, 1_755_300_000_000, 1_755_400_000_000, 0, 2),
    )

    private fun show(dark: Boolean = false, direction: LayoutDirection = LayoutDirection.Ltr, content: (@Composable () -> Unit)? = null) {
        rule.setHappyContent(dark) {
            val feel = object : HapticFeedback { override fun performHapticFeedback(hapticFeedbackType: HapticFeedbackType) { haptics += hapticFeedbackType } }
            CompositionLocalProvider(LocalHapticFeedback provides feel, LocalLayoutDirection provides direction) {
                ModalNavigationDrawer({ Box(Modifier.width(320.dp).fillMaxHeight()) }, drawerState = drawer, gesturesEnabled = drawerDrags) {
                    if (content != null) content() else ConversationScreen(
                        state,
                        ConversationScreenActions(
                            swipeReply = { id -> if (offered(id)) ({ answered += id }) else null },
                            messageExtras = { _, _ -> held++; null }, onToggleMessage = { toggled++ },
                        ),
                        people = MessagingFixtures.people.values.toList(), self = MessagingFixtures.ME, bubbles = true,
                    )
                }
            }
        }
        rule.waitForIdle()
    }

    private fun words(text: String) = rule.onAllNodes(hasText(text, substring = true) and hasAnyAncestor(hasTestTag(ConversationScreenTags.LIST)), useUnmergedTree = true).onFirst()
    private fun left(text: String) = words(text).fetchSemanticsNode().positionInRoot.x / rule.density.density
    private fun TouchInjectionScope.by(x: Int, y: Int = 0, steps: Int = 10) = repeat(steps) { moveBy(Offset(x.dp.toPx() / steps, y.dp.toPx() / steps)) }
    /** [x] dp sideways, let go. The first 25.2 of them begin it. */
    private fun swipe(text: String, x: Int, y: Int = 0) {
        words(text).performTouchInput { down(center); by(x, y, 20); up() }
        rule.waitForIdle()
    }

    @Test fun whereADragBegins() {
        assertEquals(25.2f, ReplySwipeSpec.begins.value, 0.05f)
        assertEquals(SwipeStart.Waiting, swipeStart(24f, 0f, 8f))
        assertEquals(SwipeStart.Begins, swipeStart(26f, 8f, 8f))
        assertEquals("too steep", SwipeStart.Never, swipeStart(26f, 9f, 8f))
        assertEquals("the drawer's way", SwipeStart.Never, swipeStart(-9f, 0f, 8f))
        assertEquals(SwipeStart.Waiting, swipeStart(-7f, 0f, 8f))
    }

    @Test fun pastTheThresholdItAnswersThatMessageAndSpringsBack() {
        show()
        val at = left("Three things")
        swipe("Three things", -80)
        assertEquals(listOf("a1"), answered)
        assertEquals(listOf(HapticFeedbackType.KeyboardTap), haptics)
        assertEquals("back in its place", at, left("Three things"), 0.5f)
        swipe("What is left", -120)
        assertEquals("a person's too", listOf("a1", "u1"), answered)
        assertEquals("no tap and no hold on the way", 0, toggled)
        assertEquals("and no drawer", DrawerValue.Closed, drawer.currentValue)
    }

    @Test fun beforeItNothingIsAnswered() {
        show()
        swipe("Three things", -70)
        assertEquals(emptyList<String>(), answered)
        assertEquals(emptyList<HapticFeedbackType>(), haptics)
    }

    @Test fun backUnderTheThresholdOrCancelledAnswersNothingAndTicksAgain() {
        show()
        words("Three things").performTouchInput { down(center); by(-90); by(40) }
        words("Three things").performTouchInput { by(-40) }
        assertEquals("once each time over", 2, haptics.size)
        words("Three things").performTouchInput { by(40); up() }
        rule.waitForIdle()
        assertEquals(emptyList<String>(), answered)
        val at = left("What is left")
        words("Three things").performTouchInput { down(center); by(-90); cancel() }
        rule.waitForIdle()
        assertEquals(emptyList<String>(), answered)
        assertEquals(at, left("What is left"), 0.5f)
    }

    @Test fun itFollowsTheFingerToItsStopWithAllItShows() {
        show()
        val words = left("Three things")
        val chip = left("👍")
        val other = left("What is left")
        words("Three things").performTouchInput { down(center); by(-26, steps = 1); by(-30) }
        rule.waitForIdle()
        assertEquals(words - 30, left("Three things"), 1f)
        assertEquals("its reactions with it", chip - 30, left("👍"), 1f)
        assertEquals("and no other", other, left("What is left"), 0.5f)
        words("Three things").performTouchInput { by(-200, 60) }
        rule.waitForIdle()
        assertEquals("no farther, whichever way the finger wanders", words - 80, left("Three things"), 1f)
        words("Three things").performTouchInput { up() }
        rule.waitForIdle()
        assertEquals(listOf("a1"), answered)
    }

    @Test fun aRightDragStaysTheDrawers() {
        show()
        swipe("Three things", 300)
        assertEquals("from a message too", DrawerValue.Open, drawer.currentValue)
        assertEquals(emptyList<String>(), answered)
        // Over the scrim, it closes as it always has.
        rule.onAllNodes(isRoot()).onFirst().performTouchInput { down(centerRight - Offset(20f, 0f)); by(-300, steps = 20); up() }
        rule.waitForIdle()
        assertEquals(DrawerValue.Closed, drawer.currentValue)
        assertEquals(emptyList<String>(), answered)
    }

    @Test fun aListThatScrollsAnswersNothing() {
        show()
        words("Three things").performTouchInput { down(center); by(0, 60); by(-100); up() }
        rule.waitForIdle()
        assertEquals(emptyList<String>(), answered)
    }

    @Test fun codeKeepsItsOwnDragAndThinkingHasNone() {
        show()
        swipe("val wide", -120)
        assertEquals("the code scrolled", emptyList<String>(), answered)
        swipe("Weighing the dates", -120)
        rule.waitForIdle()
        assertEquals(emptyList<String>(), answered)
    }

    @Test fun aFlickOfTwoMovesAnswers() {
        show()
        words("Three things").performTouchInput { down(center); by(-160, steps = 1); up() }
        rule.waitForIdle()
        assertEquals("all of it in one slow frame", listOf("a1"), answered)
        words("What is left").performTouchInput { down(center); by(-100, steps = 2); up() }
        rule.waitForIdle()
        assertEquals(listOf("a1", "u1"), answered)
    }

    @Test fun aSlowDragIsNoHold() = slowDrag()
    @Test fun norOnAPushedPage() {
        drawerDrags = false
        slowDrag()
    }

    private fun slowDrag() {
        show()
        for (text in listOf("Three things", "What is left")) {
            // 2 dp each 48 ms (whole frames, all the test's clock has): past the slop before a hold's time, the message's only after.
            words(text).performTouchInput {
                val hold = viewConfiguration.longPressTimeoutMillis
                assertTrue("the slop, ${viewConfiguration.touchSlop.toDp()}", viewConfiguration.touchSlop.toDp().value / 2 * 48 < hold - 48)
                assertTrue(ReplySwipeSpec.begins.value / 2 * 48 > hold + 48)
                down(center)
                repeat(50) { moveBy(Offset(-2.dp.toPx(), 0f), delayMillis = 48) }
                up()
            }
            rule.waitForIdle()
        }
        assertEquals(listOf("a1", "u1"), answered)
        assertTrue(rule.onAllNodes(hasTestTag(com.slopus.happy.ui.chat.MessageLiftTags.SELECT), useUnmergedTree = true).fetchSemanticsNodes().isEmpty())
        assertEquals("nor a tap", 0, toggled)
    }

    @Test fun aDragThatTurnsStillScrollsTheList() {
        show()
        val at = words("Three things").fetchSemanticsNode().positionInRoot.y
        words("Three things").performTouchInput { down(center); by(-12, steps = 4); by(0, 100, steps = 20); up() }
        rule.waitForIdle()
        assertEquals(emptyList<String>(), answered)
        assertTrue(words("Three things").fetchSemanticsNode().positionInRoot.y > at + 20)
    }

    @Test fun aHoldThatLiftedItIsNoSwipe() {
        show()
        words("Three things").performTouchInput { down(center); advanceEventTime(700); by(-120); up() }
        rule.waitForIdle()
        assertEquals(emptyList<String>(), answered)
        assertTrue(rule.onAllNodes(hasTestTag(com.slopus.happy.ui.chat.MessageLiftTags.SELECT), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty())
    }

    @Test fun anUpdateOnTheWayAnswersTheSameMessageAndOneGoneNone() {
        show()
        words("Three things").performTouchInput { down(center); by(-90) }
        state = state(rows + answer("new", "One more thing."))
        rule.waitForIdle()
        rule.onAllNodes(isRoot()).onFirst().performTouchInput { up() }
        rule.waitForIdle()
        assertEquals(listOf("a1"), answered)
        val at = left("What is left")
        words("What is left").performTouchInput { down(center); by(-90) }
        offered = { it != "u1" }
        state = state(rows.filter { it.key != "u1:user" })
        rule.waitForIdle()
        rule.onAllNodes(isRoot()).onFirst().performTouchInput { up() }
        rule.waitForIdle()
        assertEquals("gone meanwhile", listOf("a1"), answered)
        state = state(rows)
        rule.waitForIdle()
        assertEquals("nothing left shifted", at, left("What is left"), 0.5f)
    }

    @Test fun whereReplyIsNotOfferedNothingMoves() {
        offered = { false }
        show()
        val at = left("Three things")
        words("Three things").performTouchInput { down(center); by(-90) }
        rule.waitForIdle()
        assertEquals(at, left("Three things"), 0.5f)
    }

    @Test fun rightToLeftItIsMirrored() {
        show(direction = LayoutDirection.Rtl)
        swipe("Three things", 90)
        assertEquals(listOf("a1"), answered)
        swipe("Three things", -300)
        assertEquals("the drawer's way there", DrawerValue.Open, drawer.currentValue)
        assertEquals(listOf("a1"), answered)
    }

    @Test @Config(qualifiers = "w1280dp-h800dp-land-xhdpi") fun onATabletToo() {
        show()
        swipe("Three things", -90)
        assertEquals(listOf("a1"), answered)
    }

    @Test fun inAChannelAsItsMenusReply() {
        val view = RepliesFixtures.replies
        show { ChannelScreen(view, MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions(onReply = { answered += it!!.id }), media = RepliesFixtures.media(view), channelNames = RepliesFixtures.channelNames) }
        val message = view.messages.last { it.isQuotable && it.text.isNotEmpty() }
        rule.onNode(hasTestTag(MessageTags.USER_BUBBLE) and hasAnyAncestor(hasTestTag(ChannelTags.message(message.id))), useUnmergedTree = true).performTouchInput { down(center); by(-90, steps = 20); up() }
        rule.waitForIdle()
        assertEquals(listOf(message.id), answered)
    }

    private fun shots(dark: Boolean) {
        val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File) ?: return
        show(dark)
        words("Three things").performTouchInput { down(center); by(-26, steps = 1); by(-55) }
        rule.waitForIdle()
        File(dir.also { it.mkdirs() }, "swipe${if (dark) "-dark" else ""}.png").outputStream().use {
            rule.onAllNodes(isRoot()).onFirst().captureToImage().asAndroidBitmap().compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it)
        }
    }

    @Test fun pictured() = shots(false)
    @Test fun picturedInDark() = shots(true)
}
