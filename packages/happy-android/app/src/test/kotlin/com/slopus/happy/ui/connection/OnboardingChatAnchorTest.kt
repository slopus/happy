package com.slopus.happy.ui.connection

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.ChatAvatar
import com.slopus.happy.connection.ChatInput
import com.slopus.happy.connection.ChatItem
import com.slopus.happy.connection.ChatMessage
import com.slopus.happy.connection.ChatOption
import com.slopus.happy.connection.ChatRole
import com.slopus.happy.connection.ChatStatus
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.chat.MarkdownSpec
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/**
 * Kirill's review of the chat (iOS build 199): a batch of the agent's reads from 30% down the column, whatever is
 * above it, with the room under it that takes; and nothing in it moves when it is answered.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class OnboardingChatAnchorTest {
    @get:Rule val rule = createComposeRule()

    private val earlier = (0 until 8).flatMap { n ->
        listOf(ChatItem("a$n", ChatRole.Agent, "Question number $n, asked at some length so it takes a line or two.", null, "t"), ChatItem("u$n", ChatRole.User, "Answer $n", null, "t", replyTo = "a$n"))
    }
    private val asked = ChatItem("q", ChatRole.Agent, "Which AI do you use today?", null, "t")
    private val options = ChatInput.Options(listOf(ChatOption("o1", "ChatGPT"), ChatOption("o2", "Claude"), ChatOption("o3", "Neither yet")))

    @Test fun aNewBatchReadsFromAThirdDownTheColumnAndItsAnswerMovesNothingAboveIt() {
        var state by mutableStateOf(OnboardingChatState(items = earlier + asked, status = ChatStatus.Waiting, input = options, awaiting = "q", steady = true, avatar = ChatAvatar.Founder))
        rule.setHappyContent { OnboardingChatScreen(state, onSend = {}, onPick = {}, onComplete = {}, onRetry = {}, onBack = {}) }
        rule.waitForIdle()
        val column = rule.node(OnboardingChatTags.LIST).bounds
        val words = rule.onNodeWithText("Which AI do you use today?", useUnmergedTree = true).bounds
        // The batch's bubble (its words 11 in) starts 30% down the column, give or take a line.
        val share = column.top + (column.bottom - column.top) * AnchorSpec.SHARE
        assertTrue("words at ${words.top}, a third down is $share", words.top - 11.dp > share - 24.dp && words.top - 11.dp < share + 24.dp)
        // What it offers is under it, in view, near the middle.
        val offered = rule.node(OnboardingChatTags.OPTIONS).bounds
        assertTrue(offered.bottom < column.bottom)
        // Answered: the options go and the person's shorter bubble comes; the room under the transcript stays, so the
        // agent's words don't move.
        state = state.copy(pending = PendingChatMessage("q", ChatMessage.Option("o1"), "ChatGPT"))
        rule.waitForIdle()
        val after = rule.onNodeWithText("Which AI do you use today?", useUnmergedTree = true).bounds
        assertEquals(words.top.value, after.top.value, 0.5f)
    }

    @Test fun aShortChatReadsFromAThirdDownTheColumnAsOnIos() {
        rule.setHappyContent {
            OnboardingChatScreen(
                OnboardingChatState(items = listOf(asked), status = ChatStatus.Waiting, input = options, awaiting = "q", steady = true, avatar = ChatAvatar.Founder),
                onSend = {}, onPick = {}, onComplete = {}, onRetry = {}, onBack = {},
            )
        }
        val column = rule.node(OnboardingChatTags.LIST).bounds
        val words = rule.onNodeWithText("Which AI do you use today?", useUnmergedTree = true).bounds
        // The first message reads from 30% down, where every batch after it does (iOS's lead).
        val share = column.top + (column.bottom - column.top) * AnchorSpec.SHARE
        assertTrue("words at ${words.top}, a third down is $share", words.top - 11.dp > share - 24.dp && words.top - 11.dp < share + 24.dp)
    }

    /** Kirill, 2026-12-21: the dots before the first read sat on the screen's foot, then the words jumped to its top. */
    @Test fun theDotsBeforeTheFirstReadStandWhereItsWordsCome() {
        // Before the first read: the agent works, and nothing is known of the server yet.
        var state by mutableStateOf(OnboardingChatState())
        rule.setHappyContent { OnboardingChatScreen(state, onSend = {}, onPick = {}, onComplete = {}, onRetry = {}, onBack = {}) }
        rule.waitForIdle()
        val column = rule.node(OnboardingChatTags.LIST).bounds
        val dots = rule.node(OnboardingChatTags.TYPING).bounds
        val share = column.top + (column.bottom - column.top) * AnchorSpec.SHARE
        assertTrue("dots at ${dots.top}, a third down is $share", dots.top > share - 24.dp && dots.top < share + 24.dp)
        // The first read: the dots grow into its words, where they stood.
        state = OnboardingChatState(items = listOf(asked), status = ChatStatus.Waiting, input = options, awaiting = "q", steady = true, avatar = ChatAvatar.Founder)
        // Past the bubble's growth and the words' fade.
        rule.mainClock.advanceTimeBy(2_000)
        rule.waitForIdle()
        // The words' bubble: their paragraph's own margin and the bubble's padding over them.
        val words = rule.onNodeWithText("Which AI do you use today?", useUnmergedTree = true).bounds
        assertEquals(dots.top.value, (words.top - MarkdownSpec.textMarginTop - OnboardingChatSpec.paddingVertical).value, 1f)
    }
}
