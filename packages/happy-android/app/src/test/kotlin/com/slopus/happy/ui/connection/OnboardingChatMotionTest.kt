package com.slopus.happy.ui.connection

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.unit.DpRect
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.ChatAvatar
import com.slopus.happy.connection.ChatInput
import com.slopus.happy.connection.ChatItem
import com.slopus.happy.connection.ChatLook
import com.slopus.happy.connection.ChatMessage
import com.slopus.happy.connection.ChatOption
import com.slopus.happy.connection.ChatRole
import com.slopus.happy.connection.ChatStatus
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import java.io.File
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The onboarding chat's movements, frame by frame: a batch arriving, an answer sent, a card changing state and a chat
 * come back to. Nothing goes back on itself, nothing above an answer moves, and everything is at rest when
 * [OnboardingMotion] says. With HAPPY_SHOTS_DIR set, each frame's picture is kept.
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = PHONE)
class OnboardingChatMotionTest {
    @get:Rule val rule = createComposeRule()

    private val asked = ChatItem("a0", ChatRole.Agent, "What brought you to Happy?", null, "t")
    private val answered = ChatItem("u0", ChatRole.User, "Building software", null, "t", replyTo = "a0")
    private val next = ChatItem("a1", ChatRole.Agent, "Good. Which AI do you use today? You can sign in with a plan you already pay for.", null, "t")
    private val options = ChatInput.Options(listOf(ChatOption("o1", "ChatGPT"), ChatOption("o2", "Claude"), ChatOption("o3", "Neither yet")))
    private fun waiting(items: List<ChatItem>, input: ChatInput = options) =
        OnboardingChatState(items, ChatStatus.Waiting, input, awaiting = items.last().id, steady = true, avatar = ChatAvatar.Founder)

    private fun show(state: () -> OnboardingChatState, steps: SetupStepHost? = null) = rule.setHappyContent {
        OnboardingChatScreen(state(), onSend = {}, onPick = {}, onComplete = {}, onRetry = {}, onBack = {}, steps = steps)
    }

    private fun at(tag: String): DpRect = rule.node(tag).bounds
    private fun bubble(row: String) = at(OnboardingChatTags.bubble(row))
    private val column get() = at(OnboardingChatTags.LIST)
    private val line get() = column.top + (column.bottom - column.top - 60.dp) * AnchorSpec.SHARE

    /** [frames] frames on from here, each looked at. */
    private fun <T> film(name: String, frames: Int, look: () -> T): List<T> = (0 until frames).map { frame ->
        rule.mainClock.advanceTimeByFrame()
        System.getenv("HAPPY_SHOTS_DIR")?.takeIf { frame % 4 == 0 }?.let { dir ->
            val picture = rule.onNode(hasTestTag(OnboardingChatTags.LIST)).captureToImage().asAndroidBitmap()
            File(dir).mkdirs()
            File(dir, "motion-$name-%02d.png".format(frame)).outputStream().use { picture.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }
        }
        look()
    }

    @Test fun aChatComeBackToIsAtRestOnItsFirstFrame() {
        rule.mainClock.autoAdvance = false
        val earlier = (0 until 8).flatMap { listOf(asked.copy(id = "e$it"), answered.copy(id = "f$it", replyTo = "e$it")) }
        show({ waiting(earlier + next) })
        val tops = film("return", 30) { bubble("agent-8").top }
        tops.forEach { assertDp("at rest", line, it) }
    }

    /** The app shows the dots until the first read: the transcript it brings is at rest from its first frame, growing and scrolling nowhere. */
    @Test fun aChatComeBackToAfterTheDotsIsAtRestOnItsFirstFrame() {
        rule.mainClock.autoAdvance = false
        var state by mutableStateOf(OnboardingChatState(avatar = ChatAvatar.Founder))
        show({ state })
        rule.mainClock.advanceTimeBy(500)
        val earlier = (0 until 8).flatMap { listOf(asked.copy(id = "e$it"), answered.copy(id = "f$it", replyTo = "e$it")) }
        state = waiting(earlier + next)
        val frames = film("return-read", 40) { listOf(bubble("agent-8"), bubble("user-7"), at(OnboardingChatTags.OPTIONS)) }
        assertDp("at rest", line, frames.first()[0].top)
        frames.forEach { assertEquals(frames.first(), it) }
        // What comes next moves as in any chat.
        state = OnboardingChatState(earlier + next + answered.copy(id = "u9", replyTo = "a1"), ChatStatus.Working, steady = true, avatar = ChatAvatar.Founder)
        rule.mainClock.advanceTimeBy(500)
        state = waiting(earlier + next + answered.copy(id = "u9", replyTo = "a1") + next.copy(id = "a9"))
        val tops = film("return-next", 40) { bubble("agent-9").top }
        assertTrue("on its way", tops.first() > line + 20.dp)
        assertDp("the next batch", line, tops.last())
    }

    /** A new chat's first message still grows out of the dots, where they stand. */
    @Test fun aFirstMessageGrowsOutOfTheDots() {
        rule.mainClock.autoAdvance = false
        var state by mutableStateOf(OnboardingChatState(avatar = ChatAvatar.Founder))
        show({ state })
        rule.mainClock.advanceTimeBy(500)
        val dots = at(OnboardingChatTags.TYPING)
        state = waiting(listOf(next))
        // The bubble's own node is as tall as its words from the start: how tall it is drawn is where the options under it are.
        val frames = film("first", 40) { bubble("agent-0") to at(OnboardingChatTags.OPTIONS).top }
        frames.forEach { assertDp("in place", dots.top, it.first.top) }
        val feet = frames.map { it.second - OnboardingChatSpec.gapOffer }
        assertTrue("from the dots' size: ${feet.first()}", feet.first() < dots.bottom + 12.dp)
        feet.zipWithNext { x, y -> assertTrue("$x then $y", y >= x - 0.4.dp) }
        assertDp("to its words'", frames.last().first.bottom, feet.last())
    }

    @Test fun aBatchComesToRestInOneMovementWithItsWords() {
        rule.mainClock.autoAdvance = false
        var state by mutableStateOf(OnboardingChatState(listOf(asked, answered), ChatStatus.Working, steady = true, avatar = ChatAvatar.Founder))
        show({ state })
        rule.mainClock.advanceTimeBy(500)
        val dots = at(OnboardingChatTags.TYPING)
        assertDp("dots", 42, dots.height)
        state = waiting(listOf(asked, answered, next))
        val frames = film("batch", 40) { bubble("agent-1") to bubble("agent-0").top }
        val tops = frames.map { it.first.top }
        // Up only, and never past where it rests.
        tops.zipWithNext { a, b -> assertTrue("$a then $b", b <= a + 0.4.dp) }
        assertTrue(tops.min() >= line - 0.7.dp)
        assertDp("where it rests", line, tops.last())
        // It grows as it goes, never shrinking, and what is over it goes with it.
        frames.map { it.first.height }.zipWithNext { a, b -> assertTrue("$a then $b", b >= a - 0.4.dp) }
        frames.forEach { (batch, above) -> assertDp("together", frames[0].first.top - frames[0].second, batch.top - above) }
        // Moving from the first frames on, and still once the scroll's 420 are over.
        assertTrue("under way by 64 ms", tops[3] < dots.top)
        val still = frames.drop((OnboardingMotion.SCROLL + 48) / 16)
        still.forEach { assertDp("still", line, it.first.top) }
    }

    @Test fun anAnswerAndTheDotsAfterItMoveNothingAboveThem() {
        rule.mainClock.autoAdvance = false
        var state by mutableStateOf(waiting(listOf(asked)))
        show({ state })
        rule.mainClock.advanceTimeBy(500)
        val before = bubble("agent-0")
        state = state.copy(pending = PendingChatMessage("a0", ChatMessage.Option("o1"), "ChatGPT"))
        val sent = film("answer", 30) { bubble("agent-0") }
        state = OnboardingChatState(listOf(asked, answered.copy(text = "ChatGPT")), ChatStatus.Working, steady = true, avatar = ChatAvatar.Founder)
        val working = film("answer-dots", 30) { bubble("agent-0") }
        (sent + working).forEach { assertEquals(before, it) }
        assertDp("the answer, a turn's gap under", before.bottom + 16.dp, bubble("user-0").top)
        assertDp("the dots, a turn's gap under it", bubble("user-0").bottom + 16.dp, at(OnboardingChatTags.TYPING).top)
    }

    /** The batch answered fills the screen: the chat goes forward once, with the answer, as far as shows it and the dots, and the dots move nothing. */
    @Test fun anAnswerWithNoRoomTakesTheChatOnOnce() {
        rule.mainClock.autoAdvance = false
        val tall = asked.copy(text = List(9) { "What brought you to Happy, and what would you like your team to have done by the end of the week?" }.joinToString("\n\n"))
        var state by mutableStateOf(waiting(listOf(tall)))
        show({ state })
        rule.mainClock.advanceTimeBy(500)
        val before = bubble("agent-0")
        assertTrue("no room under it", before.bottom > column.bottom - 60.dp - 100.dp)
        state = state.copy(pending = PendingChatMessage("a0", ChatMessage.Option("o1"), "ChatGPT"))
        val sent = film("tall-answer", 40) { bubble("agent-0").top }
        sent.zipWithNext { x, y -> assertTrue("$x then $y", y <= x + 0.4.dp) }
        state = OnboardingChatState(listOf(tall, answered.copy(text = "ChatGPT")), ChatStatus.Working, steady = true, avatar = ChatAvatar.Founder)
        film("tall-answer-dots", 40) { bubble("agent-0").top }.forEach { assertDp("once", sent.last(), it) }
        val dots = at(OnboardingChatTags.TYPING)
        assertDp("the dots a turn's gap under the answer", bubble("user-0").bottom + 16.dp, dots.top)
        assertDp("16 under the dots, no field up", column.bottom, dots.bottom + 16.dp)
    }

    private class Steps : SetupStepHost {
        override val live = MutableStateFlow(emptyMap<String, SetupStepLive>())
        override val acts = MutableStateFlow(true)
        override val look = MutableStateFlow("light")
        override fun perform(action: SetupStepAction, card: SetupStepCard) = Unit
        override fun show(look: ChatLook) = Unit
        override fun keep(look: ChatLook) = Unit
    }

    @Test fun aCardChangesStateWhereItIs() {
        rule.mainClock.autoAdvance = false
        val steps = Steps()
        show({ waiting(listOf(asked.copy(offersStep = "plugins", offersFocus = "github")), ChatInput.Step("plugins")) }, steps)
        rule.mainClock.advanceTimeBy(500)
        val card = SetupStepCardTags.card("a0")
        val before = at(card)
        for (phase in listOf(SetupStepCard.Phase.Working, SetupStepCard.Phase.Waiting, SetupStepCard.Phase.Done("Connected GitHub as sam"))) {
            steps.live.value = mapOf("plugins:github" to SetupStepLive(phase))
            film("card-${phase::class.simpleName}", 20) { at(card) }.forEach { assertEquals(before, it) }
        }
    }
}
