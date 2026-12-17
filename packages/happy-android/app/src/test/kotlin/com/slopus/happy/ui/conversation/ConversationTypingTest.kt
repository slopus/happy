package com.slopus.happy.ui.conversation

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.conversation.AgentInfo
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/**
 * Who is typing, in the bar's status line where the agent's work is said: one or two by name,
 * more by count; the agent at work counts among them while someone else types.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class ConversationTypingTest {
    @get:Rule
    val rule = createComposeRule()

    private val idle = AgentInfo("a1", "w1", null, "Helper", "idle", null, null, 1, 2, 0, 0)
    private var state by mutableStateOf(ConversationState(created = true, loaded = true, agent = idle))
    private var typing by mutableStateOf(listOf("Ann"))

    private fun says(words: String) = assertTrue(words, rule.onAllNodesWithText(words, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty())

    @Test fun theStatusLineSaysWhoIsTyping() {
        rule.setHappyContent { ConversationScreen(state, ConversationScreenActions(), typing = typing) }
        rule.waitForIdle()
        says("Ann is typing…")
        typing = listOf("Ann", "Bo", "Cy")
        rule.waitForIdle()
        says("3 people are typing…")
        typing = listOf("Ann")
        state = state.copy(working = true)
        rule.waitForIdle()
        says("Ann and Helper are typing…")
    }
}
