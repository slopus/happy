package com.slopus.happy.ui.conversation

import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.chat.markdown.parseMarkdown
import com.slopus.happy.conversation.AgentInfo
import com.slopus.happy.conversation.ConversationRead
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.conversation.Delivery
import com.slopus.happy.conversation.SeenBy
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.PHONE_WIDTH
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.chat.MessageTags
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/**
 * "Seen by" ([SeenRow]): under the reader's newest message, against the end 12 in, 2 under the
 * bubble; one reader with when they looked, more by count; a tap lists them all.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class SeenRowTest {
    @get:Rule
    val rule = createComposeRule()

    private val agent = AgentInfo("a1", "w1", null, "Seen", "idle", null, null, 1, 2, 0, 0)
    private val people = listOf(TeamUser("ann", "Ann Lee"), TeamUser("bo", "Bo"))

    private fun show(vararg reads: ConversationRead) {
        val row = ConversationRow.User("m1:user", "m1", "Hello", parseMarkdown("Hello"), emptyList(), Delivery.Sent, author = "me")
        rule.setHappyContent {
            ConversationScreen(
                ConversationState(created = true, loaded = true, rows = listOf(row), agent = agent),
                ConversationScreenActions(),
                self = "me",
                people = people,
                seen = SeenBy.of(reads.toList(), "me", "m1", 1),
            )
        }
        rule.waitForIdle()
    }

    @Test fun oneReaderIsNamedWithWhenTheyLookedUnderTheMessageAgainstTheEnd() {
        show(ConversationRead("ann", "m1", 1, System.currentTimeMillis() - 5 * 60_000))
        rule.node(SeenRowTags.ROW).assertTextEquals("Seen by Ann Lee · 5 minutes ago")
        val line = rule.node(SeenRowTags.ROW).bounds
        assertDp("12 from the end", 12, PHONE_WIDTH.dp - line.right)
        assertDp("2 under the bubble", 2, line.top - rule.node(MessageTags.USER_BUBBLE).bounds.bottom)
    }

    @Test fun moreAreCountedAndATapListsThem() {
        val now = System.currentTimeMillis()
        show(ConversationRead("ann", "m1", 1, now - 60_000), ConversationRead("bo", "m1", 1, now))
        rule.node(SeenRowTags.ROW).assertTextEquals("Seen by Bo and 1 other")
        rule.node(SeenRowTags.ROW).performClick()
        rule.waitForIdle()
        assertTrue(rule.onAllNodesWithText("Ann Lee", useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty())
    }
}
