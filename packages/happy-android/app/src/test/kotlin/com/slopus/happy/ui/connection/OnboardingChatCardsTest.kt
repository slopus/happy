package com.slopus.happy.ui.connection

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.size
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.ChatAvatar
import com.slopus.happy.connection.ChatInput
import com.slopus.happy.connection.ChatItem
import com.slopus.happy.connection.ChatLook
import com.slopus.happy.connection.ChatMessage
import com.slopus.happy.connection.ChatOption
import com.slopus.happy.connection.ChatRole
import com.slopus.happy.connection.ChatStatus
import com.slopus.happy.connection.ChatStepResult
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.start.StartSpec
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/**
 * The onboarding chat's setup step cards and theme input, measured: a card
 * is one size in every state of every step, on the agent's side of the
 * column with the face beside its message; the theme input is one size
 * whichever look is on.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class OnboardingChatCardsTest {
    @get:Rule val rule = createComposeRule()

    private val phases = listOf(
        SetupStepCard.Phase.Pending, SetupStepCard.Phase.Working, SetupStepCard.Phase.Waiting, SetupStepCard.Phase.Done("Connected GitHub as sam"),
        SetupStepCard.Phase.Done("Paired Sam's MacBook Pro (scanned the colorful H from the phone)"), SetupStepCard.Phase.Skipped,
        SetupStepCard.Phase.Continued,
    )
    // The computer's step has no card: its steps are in its message, its scan button under it (below).
    private val steps = listOf("inference" to null, "plugins" to "github", "plugins" to "gitlab", "plugins" to null, "teammates" to null, "payment" to null)

    @Test fun aCardIsOneSizeInEveryStateOfEveryStep() {
        var card by mutableStateOf(SetupStepCard("a1", "inference"))
        rule.setHappyContent { Box(Modifier.width(315.dp)) { SetupStepCardView(card, StartSpec.lightText, onAction = {}) } }
        val sizes = LinkedHashMap<String, DpSize>()
        for ((step, focus) in steps) for (phase in phases) for (required in listOf(false, true)) {
            card = SetupStepCard("a1", step, focus, phase, required)
            rule.waitForIdle()
            sizes["$step/$focus/$phase/$required"] = rule.node(SetupStepCardTags.card("a1")).bounds.size
        }
        val first = sizes.values.first()
        assertDp("width", 315, first.width)
        // 16, the 40 tile, 10, three 21 lines, 12, the 44 foot, 16.
        assertDp("height", 16 + 40 + 10 + 63 + 12 + 44 + 16, first.height)
        sizes.forEach { (name, size) ->
            assertDp("$name width", first.width, size.width)
            assertDp("$name height", first.height, size.height)
        }
    }

    @Test fun aCardIsNoWiderThan360() {
        rule.setHappyContent { Box(Modifier.width(500.dp)) { SetupStepCardView(SetupStepCard("a1", "inference"), StartSpec.lightText, onAction = {}) } }
        assertDp("width", 360, rule.node(SetupStepCardTags.card("a1")).bounds.width)
        assertDp("foot", 44, rule.node(SetupStepCardTags.FOOT).bounds.height)
    }

    @Test fun aCardsActionsAskForItsStep() {
        val asked = mutableListOf<SetupStepAction>()
        var card by mutableStateOf(SetupStepCard("a1", "inference"))
        rule.setHappyContent { Box(Modifier.width(335.dp)) { SetupStepCardView(card, StartSpec.lightText, onAction = { asked += it }) } }
        rule.onNodeWithText("Sign in with ChatGPT").performClick()
        rule.onNodeWithText("Other").performClick()
        card = SetupStepCard("a1", "teammates")
        rule.onNodeWithText("Share invite link").performClick()
        rule.onNodeWithText("Skip").performClick()
        card = SetupStepCard("a1", "teammates", phase = SetupStepCard.Phase.Working)
        rule.onNodeWithText("Cancel").performClick()
        assertEquals(listOf(SetupStepAction.Primary, SetupStepAction.More, SetupStepAction.Primary, SetupStepAction.Skip, SetupStepAction.Cancel), asked)
        // The server's part to finish: it says what it waits on, with nothing left to press.
        card = SetupStepCard("a1", "teammates", phase = SetupStepCard.Phase.Waiting)
        rule.onNodeWithText("Making your link…").assertExists()
        rule.onNodeWithText("Share invite link").assertDoesNotExist()
        // A required step has no way past it.
        card = SetupStepCard("a1", "plugins", "github", required = true)
        rule.onNodeWithText("Required").assertExists()
        rule.onNodeWithText("Skip").assertDoesNotExist()
    }

    private fun screen(state: OnboardingChatState, steps: SetupStepHost? = null, picked: MutableList<ChatOption> = mutableListOf()) = rule.setHappyContent {
        OnboardingChatScreen(state, onSend = {}, onPick = { picked += it }, onComplete = {}, onRetry = {}, onBack = {}, steps = steps)
    }

    private val offer = listOf(ChatItem("a1", ChatRole.Agent, "Sign in with your ChatGPT account here.", null, "t", offersStep = "inference"))

    @Test fun theCardSitsUnderItsMessageOnTheAgentsSideWithTheFaceBesideTheMessage() {
        screen(OnboardingChatState(items = offer, status = ChatStatus.Waiting, input = ChatInput.Step("inference"), awaiting = "a1", textOpen = true, steady = true, avatar = ChatAvatar.Founder))
        val face = rule.node(SetupStepCardTags.FACE).bounds
        val card = rule.node(SetupStepCardTags.card("a1")).bounds
        // The column is 20 in; the face 28, then 8: every agent row starts 36 further in.
        assertDp("face left", 20, face.left)
        assertDp("face size", 28, face.width)
        assertDp("card left", 20 + 28 + 8, card.left)
        // To the column's end: 411 less 20 each side, less the face's room.
        assertDp("card width", 411 - 40 - 36, card.width)
        val words = rule.onNodeWithText("Sign in with your ChatGPT account here.", useUnmergedTree = true).bounds
        assertEquals(true, words.bottom < card.top)
        assertEquals(true, face.top < words.top)
        // The server offers words under the step: the field is there.
        rule.node(OnboardingChatTags.FIELD).assertExists()
    }

    @Test fun theFieldIsOnlyWhereWordsAreOfferedAndNeverUnderTheOptions() {
        val asked = listOf(ChatItem("a1", ChatRole.Agent, "What brought you to Happy?", null, "t"))
        val options = ChatInput.Options(listOf("Build something", "Run my coding agents from anywhere", "Help my team ship", "Hand off busywork", "Just curious").mapIndexed { i, label -> ChatOption("o$i", label) })
        var state by mutableStateOf(OnboardingChatState(items = asked, status = ChatStatus.Waiting, input = options, awaiting = "a1", steady = true, avatar = ChatAvatar.Founder))
        rule.setHappyContent { OnboardingChatScreen(state, onSend = {}, onPick = {}, onComplete = {}, onRetry = {}, onBack = {}) }
        // Options alone: no field at all.
        rule.node(OnboardingChatTags.FIELD).assertDoesNotExist()
        val alone = rule.node(OnboardingChatTags.OPTIONS).bounds
        val words = rule.onNodeWithText("What brought you to Happy?", useUnmergedTree = true).bounds
        assertEquals(true, words.bottom < alone.top)
        // Words offered too: the field comes under the options, the two apart.
        state = state.copy(input = options.copy(placeholder = "Or say it in your own words"), textOpen = true)
        rule.waitForIdle()
        val over = rule.node(OnboardingChatTags.OPTIONS).bounds
        val field = rule.node(OnboardingChatTags.FIELD).bounds
        assertEquals("the options end over the field", true, over.bottom < field.top)
        rule.onNodeWithText("Or say it in your own words", useUnmergedTree = true).assertExists()
        // The answer on its way: the field goes with the options.
        state = state.copy(pending = PendingChatMessage("a1", ChatMessage.Text("Something else"), "Something else"))
        rule.waitForIdle()
        rule.node(OnboardingChatTags.FIELD).assertDoesNotExist()
        rule.node(OnboardingChatTags.OPTIONS).assertDoesNotExist()
    }

    @Test fun theCardKeepsItsPlaceAndSizeWhenItsStepIsDone() {
        var state by mutableStateOf(OnboardingChatState(items = offer, status = ChatStatus.Waiting, input = ChatInput.Step("inference"), awaiting = "a1", steady = true, avatar = ChatAvatar.Happy))
        rule.setHappyContent { OnboardingChatScreen(state, onSend = {}, onPick = {}, onComplete = {}, onRetry = {}, onBack = {}) }
        val before = rule.node(SetupStepCardTags.card("a1")).bounds
        // The server's own item for the step, and the agent waiting on nothing yet.
        state = state.copy(items = offer + ChatItem("u1", ChatRole.User, "Signed in with ChatGPT Plus", null, "t", step = ChatStepResult("inference", skipped = false)), input = ChatInput.None)
        rule.waitForIdle()
        val after = rule.node(SetupStepCardTags.card("a1")).bounds
        assertDp("left", before.left, after.left)
        assertDp("top", before.top, after.top)
        assertDp("width", before.width, after.width)
        assertDp("height", before.height, after.height)
        rule.onNodeWithText("Signed in with ChatGPT Plus").assertExists()
        // The step's own item is the card's result, never a bubble beside it.
        assertEquals(1, rule.onAllNodes(androidx.compose.ui.test.hasText("Signed in with ChatGPT Plus"), useUnmergedTree = true).fetchSemanticsNodes().size)
    }

    @Test fun withoutAFaceTheTranscriptIsWhereItWas() {
        screen(OnboardingChatState(items = offer, status = ChatStatus.Waiting, input = ChatInput.Step("inference"), awaiting = "a1"))
        rule.node(SetupStepCardTags.FACE).assertDoesNotExist()
        assertDp("card left", 20, rule.node(SetupStepCardTags.card("a1")).bounds.left)
        // A server before the steps: no field under a step's card.
        rule.node(OnboardingChatTags.FIELD).assertDoesNotExist()
    }

    private class Looks(look: String) : SetupStepHost {
        override val live = MutableStateFlow(emptyMap<String, SetupStepLive>())
        override val acts = MutableStateFlow(true)
        override val look = MutableStateFlow(look)
        val kept = mutableListOf<String>()
        override fun perform(action: SetupStepAction, card: SetupStepCard) = Unit
        override fun show(look: ChatLook) {
            this.look.value = look.id
        }
        override fun keep(look: ChatLook) {
            kept += look.id
        }
    }

    @Test fun theThemeInputTriesALookAndItsPillKeepsItAndAnswers() {
        val looks = Looks("system")
        val picked = mutableListOf<ChatOption>()
        val items = listOf(ChatItem("a1", ChatRole.Agent, "Pick a look for Happy.", null, "t"))
        screen(OnboardingChatState(items = items, status = ChatStatus.Waiting, input = ChatInput.Theme(ChatLook.STANDARD), awaiting = "a1", steady = true), looks, picked)
        val before = rule.node(SetupStepCardTags.THEMES).bounds
        rule.onNodeWithText("Use System").assertExists()
        rule.node(SetupStepCardTags.look("dark")).performClick()
        rule.waitForIdle()
        assertEquals("dark", looks.look.value)
        assertEquals(emptyList<String>(), looks.kept)
        // The same size whichever look is on.
        val after = rule.node(SetupStepCardTags.THEMES).bounds
        assertDp("width", before.width, after.width)
        assertDp("height", before.height, after.height)
        rule.onNodeWithText("Use Dark").performClick()
        assertEquals(listOf("dark"), looks.kept)
        // Answered like an option, in the words the server writes for it.
        assertEquals(listOf(ChatOption("dark", "Picked the Dark theme")), picked)
    }

    private val computer = listOf(ChatItem("a1", ChatRole.Agent, "Happy works best paired with your computer.", null, "t", offersStep = "computer"))

    private class Steps(val asked: MutableList<SetupStepAction>) : SetupStepHost {
        override val live = MutableStateFlow(emptyMap<String, SetupStepLive>())
        override val acts = MutableStateFlow(true)
        override val look = MutableStateFlow("system")
        override fun perform(action: SetupStepAction, card: SetupStepCard) {
            asked += action
        }
        override fun show(look: ChatLook) = Unit
        override fun keep(look: ChatLook) = Unit
    }

    @Test fun theComputersStepIsTheOldScreensNumberedStepsInItsMessageWithTheScanButtonUnderIt() {
        val asked = mutableListOf<SetupStepAction>()
        val steps = Steps(asked)
        screen(OnboardingChatState(items = computer, status = ChatStatus.Waiting, input = ChatInput.Step("computer"), awaiting = "a1", steady = true, avatar = ChatAvatar.Founder), steps)
        // No card: nothing of its title or of an H to scan.
        rule.onNodeWithText("Your computer").assertDoesNotExist()
        rule.onNodeWithText("colorful H", substring = true).assertDoesNotExist()
        // The old screen's three steps, in its words, numbered, under the agent's own in the same bubble.
        val words = rule.onNodeWithText("Happy works best paired with your computer.", useUnmergedTree = true).bounds
        val list = rule.node(SetupStepCardTags.LIST).bounds
        assertDp("the steps are a paragraph's gap under the words", 18, list.top - words.bottom)
        assertDp("and start where the words do", words.left, list.left)
        val first = rule.onNodeWithText("Download Happy from happy.engineering on your computer and open it.", useUnmergedTree = true).bounds
        val second = rule.onNodeWithText("Switch to Happy Cloud at the top, then click the rainbow Continue mobile onboarding button.", useUnmergedTree = true).bounds
        val third = rule.onNodeWithText("Tap the rainbow Scan QR code button below and scan the code your computer shows.", useUnmergedTree = true).bounds
        listOf("1.", "2.", "3.").forEach { rule.onNodeWithText(it, useUnmergedTree = true).assertExists() }
        assertEquals(true, first.bottom <= second.top && second.bottom <= third.top)
        assertDp("the steps' words start on one line down the block", first.left, second.left)
        assertDp("the steps' words start on one line down the block", first.left, third.left)
        // Under the bubble, 8 on: the rainbow Scan QR code pill, the old screen's size, and a quiet Later beside it.
        val foot = rule.node(SetupStepCardTags.card("a1")).bounds
        val scan = rule.node(SetupStepCardTags.PRIMARY).bounds
        assertEquals("the button is under the steps' bubble", true, foot.top > third.bottom)
        assertDp("foot left", 20 + 28 + 8, foot.left)
        assertDp("foot height", 50, foot.height)
        assertDp("scan height", 50, scan.height)
        // As wide as a bubble may be: 86% of the 371 column.
        assertDp("foot width", (371 * 0.86f).dp, foot.width)
        rule.onNodeWithText("Scan QR code", useUnmergedTree = true).assertExists()
        rule.node(SetupStepCardTags.PRIMARY).performClick()
        rule.onNodeWithText("Later").performClick()
        assertEquals(listOf(SetupStepAction.Primary, SetupStepAction.Skip), asked)
    }

    @Test fun theScanButtonsPlaceSaysWhatTheStepCameToAndNothingMoves() {
        val steps = Steps(mutableListOf())
        var state by mutableStateOf(OnboardingChatState(items = computer, status = ChatStatus.Waiting, input = ChatInput.Step("computer"), awaiting = "a1", steady = true, avatar = ChatAvatar.Founder))
        rule.setHappyContent { OnboardingChatScreen(state, onSend = {}, onPick = {}, onComplete = {}, onRetry = {}, onBack = {}, steps = steps) }
        val foot = rule.node(SetupStepCardTags.card("a1")).bounds
        val list = rule.node(SetupStepCardTags.LIST).bounds
        val scan = rule.node(SetupStepCardTags.PRIMARY).bounds
        fun same(what: String) {
            rule.waitForIdle()
            val now = rule.node(SetupStepCardTags.card("a1")).bounds
            assertDp("$what foot left", foot.left, now.left)
            assertDp("$what foot top", foot.top, now.top)
            assertDp("$what foot width", foot.width, now.width)
            assertDp("$what foot height", foot.height, now.height)
            val steps = rule.node(SetupStepCardTags.LIST).bounds
            assertDp("$what steps top", list.top, steps.top)
            assertDp("$what steps height", list.height, steps.height)
        }
        // The scanner is open: the pill spins beside Cancel, as wide as it was beside Later.
        steps.live.value = mapOf("computer" to SetupStepLive(SetupStepCard.Phase.Working))
        same("working")
        rule.onNodeWithText("Cancel").assertExists()
        assertDp("the pill keeps its width", scan.width, rule.node(SetupStepCardTags.PRIMARY).bounds.width)
        // Approved on this phone: it waits for the computer, with nothing left to press.
        steps.live.value = mapOf("computer" to SetupStepLive(SetupStepCard.Phase.Waiting))
        same("waiting")
        rule.onNodeWithText("Waiting for your computer…").assertExists()
        rule.node(SetupStepCardTags.PRIMARY).assertDoesNotExist()
        // The server's own item: what it came to, where the button was, and never a bubble of its own.
        state = state.copy(items = computer + ChatItem("u1", ChatRole.User, "Paired Sam's MacBook Pro", null, "t", step = ChatStepResult("computer", skipped = false)), input = ChatInput.None)
        same("done")
        assertEquals(1, rule.onAllNodes(androidx.compose.ui.test.hasText("Paired Sam's MacBook Pro"), useUnmergedTree = true).fetchSemanticsNodes().size)
        // Skipped: it says so, in the same place.
        state = state.copy(items = computer + ChatItem("u1", ChatRole.User, "Skipped", null, "t", step = ChatStepResult("computer", skipped = true)))
        same("skipped")
        rule.onNodeWithText("Skipped").assertExists()
        // Offered again further down: the earlier one says where it went on, and the newer has the button.
        state = state.copy(
            items = computer + ChatItem("u2", ChatRole.User, "Can I do this later?", null, "t", "a1") + ChatItem("a2", ChatRole.Agent, "Yes. It is still here.", null, "t", offersStep = "computer"),
            input = ChatInput.Step("computer"), awaiting = "a2",
        )
        steps.live.value = emptyMap()
        rule.waitForIdle()
        rule.onNodeWithText("Continued below").assertExists()
        assertEquals(1, rule.onAllNodes(androidx.compose.ui.test.hasTestTag(SetupStepCardTags.PRIMARY), useUnmergedTree = true).fetchSemanticsNodes().size)
        assertDp("the earlier foot is the size it was", foot.height, rule.node(SetupStepCardTags.card("a1")).bounds.height)
    }
}
