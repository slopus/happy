package com.slopus.happy.ui.connection

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.ChatStatus
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(AndroidJUnit4::class)
@Config(qualifiers = "w360dp-h640dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class OnboardingChatProblemTest {
    @get:Rule val rule = createComposeRule()

    private var retries = 0

    private fun show(problem: ChatProblem, scale: Float) = rule.setHappyContent {
        CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, fontScale = scale)) {
            OnboardingChatScreen(
                state = OnboardingChatState(
                    status = if (problem == ChatProblem.Complete) ChatStatus.Completable else ChatStatus.Waiting,
                    problem = problem,
                ),
                onSend = {}, onPick = {}, onComplete = {}, onRetry = { retries++ }, onBack = {},
            )
        }
    }

    private fun checkRetry() {
        val retry = rule.onNodeWithText("Try again", useUnmergedTree = true).assertIsDisplayed()
        val layouts = mutableListOf<TextLayoutResult>()
        retry.fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action!!(layouts)
        assertEquals("Try again should fit intact", 1, layouts.single().lineCount)
        val bounds = rule.node(OnboardingChatTags.PROBLEM).bounds
        assertTrue(retry.bounds.right <= bounds.right && retry.bounds.bottom <= bounds.bottom)
        val action = hasClickAction() and hasAnyAncestor(hasTestTag(OnboardingChatTags.PROBLEM))
        rule.onAllNodes(action).assertCountEquals(1)
        rule.onNode(action and hasText("Try again")).performClick()
        assertEquals(1, retries)
    }

    @Test
    fun aReadFailureKeepsTheRetryBesideTheMessageAtNormalSize() {
        show(ChatProblem.Read, 1f)
        checkRetry()
        val words = rule.onNodeWithText("Couldn't load the conversation.", useUnmergedTree = true).bounds
        assertTrue(rule.onNodeWithText("Try again", useUnmergedTree = true).bounds.left > words.right)
    }

    @Test
    fun aLargeReadFailureLeavesOneReadableRetry() {
        show(ChatProblem.Read, 2f)
        checkRetry()
    }

    @Test
    fun aLargeCompletionFailureLeavesOneReadableRetry() {
        show(ChatProblem.Complete, 2f)
        checkRetry()
    }

    @Test
    fun aRefusedAnswerDoesNotOfferRetry() {
        show(ChatProblem.Invalid, 2f)
        rule.onNodeWithText("That answer wasn't accepted.").assertIsDisplayed()
        rule.onNodeWithText("Try again").assertDoesNotExist()
        rule.onAllNodes(hasClickAction()).assertCountEquals(0)
    }
}
