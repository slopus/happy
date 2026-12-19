package com.slopus.happy.ui.connection

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.ChatAvatar
import com.slopus.happy.connection.ChatInput
import com.slopus.happy.connection.ChatItem
import com.slopus.happy.connection.ChatOption
import com.slopus.happy.connection.ChatRole
import com.slopus.happy.connection.ChatStatus
import com.slopus.happy.ui.assertDp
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

/**
 * The options under the onboarding chat's question on a compact phone, in the steady lane and before it: four short
 * ones as they were, and a long run at large text in a scroll of its own under the question, every one reachable and
 * the last one tapped.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = "w360dp-h640dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class OnboardingChatOptionsTest {
    @get:Rule val rule = createComposeRule()

    private val question = "What will your team mostly use Happy for?"
    private val options = listOf(
        "Building software", "Research", "Operations", "Something else",
        "Helping our customer support team triage difficult requests and draft replies",
        "Planning", "Design reviews", "Documentation",
    ).mapIndexed { i, label -> ChatOption("option-$i", label) }
    private val picked = mutableListOf<ChatOption>()

    private fun show(count: Int, scale: Float, steady: Boolean) = rule.setHappyContent {
        CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, fontScale = scale)) {
            OnboardingChatScreen(
                state = OnboardingChatState(
                    items = listOf(ChatItem("question", ChatRole.Agent, question, null, "")),
                    status = ChatStatus.Waiting,
                    input = ChatInput.Options(options.take(count)),
                    awaiting = "question",
                    steady = steady,
                    avatar = ChatAvatar.Happy.takeIf { steady },
                ),
                onSend = {}, onPick = { picked += it }, onComplete = {}, onRetry = {}, onBack = {}, canGoBack = true,
            )
        }
    }

    @Test
    fun fourShortChoicesInTheLaneKeepTheirHeightAndGap() {
        show(4, 1f, steady = true)
        val rows = rule.node(OnboardingChatTags.OPTIONS).bounds
        assertDp("four rows, three gaps", 4 * 56 + 3 * 10, rows.bottom - rows.top)
        assertTrue(rule.onNodeWithText(question).bounds.bottom < rows.top)
        options.take(4).forEach { rule.onNodeWithText(it.label).assertIsDisplayed() }
    }

    @Test
    fun eightLargeChoicesInTheLaneScrollUnderTheQuestion() {
        show(8, 2f, steady = true)
        val rows = rule.node(OnboardingChatTags.OPTIONS).bounds
        val prompt = rule.onNodeWithText(question).assertIsDisplayed().bounds
        assertTrue("Back stays above the question", rule.onNodeWithContentDescription("Back").bounds.bottom < prompt.top)
        assertTrue("Question ends above the choices", prompt.bottom < rows.top)
        options.forEach { option ->
            val label = rule.onNodeWithText(option.label, useUnmergedTree = true)
            label.performScrollTo().assertIsDisplayed()
            assertTrue(option.label, label.bounds.top >= rows.top - 0.34.dp && label.bounds.bottom <= rows.bottom + 0.34.dp)
        }
        assertEquals(prompt, rule.onNodeWithText(question).bounds)
        rule.onNodeWithText(options.last().label).performClick()
        assertEquals(listOf(options.last()), picked)
    }

    @Test
    fun fourShortChoicesKeepTheirHeightAndGap() {
        show(4, 1f, steady = false)
        val rows = rule.node(OnboardingChatTags.OPTIONS).bounds
        assertDp("four rows, three gaps", 4 * 56 + 3 * 10, rows.bottom - rows.top)
        assertTrue(rule.onNodeWithText(question).bounds.bottom < rows.top)
        options.take(4).forEach { rule.onNodeWithText(it.label).assertIsDisplayed() }
    }

    @Test
    fun eightLargeChoicesScrollWithoutCoveringBackOrTheQuestion() {
        show(8, 2f, steady = false)
        val rows = rule.node(OnboardingChatTags.OPTIONS).bounds
        val prompt = rule.onNodeWithText(question).assertIsDisplayed().bounds
        assertTrue("Back stays above the question", rule.onNodeWithContentDescription("Back").bounds.bottom < prompt.top)
        assertTrue("Question ends above the choices", prompt.bottom < rows.top)
        assertTrue("Transcript stops at the replies", rule.node(OnboardingChatTags.LIST).bounds.bottom <= rows.top)
        options.forEach { option ->
            val label = rule.onNodeWithText(option.label, useUnmergedTree = true)
            label.performScrollTo().assertIsDisplayed()
            assertTrue(option.label, label.bounds.top >= rows.top - 0.34.dp && label.bounds.bottom <= rows.bottom + 0.34.dp)
        }
        assertEquals(prompt, rule.onNodeWithText(question).bounds)
        rule.onNodeWithText(options.last().label).performClick()
        assertEquals(listOf(options.last()), picked)
    }
}
