package com.slopus.happy.ui.conversation

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.chat.markdown.parseMarkdown
import com.slopus.happy.conversation.AgentInfo
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.conversation.Delivery
import com.slopus.happy.conversation.Reaction
import com.slopus.happy.conversation.ReactionSide
import com.slopus.happy.conversation.Reactions
import com.slopus.happy.conversation.Reactor
import com.slopus.happy.ui.PHONE_WIDTH
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.chat.LiftExtras
import com.slopus.happy.ui.chat.LiftReactions
import com.slopus.happy.ui.chat.MessageLiftTags
import com.slopus.happy.ui.chat.MessageTags
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/**
 * A message's reactions ([ReactionBarRow]): 28 high chips 4 apart, 4 under the message, on its
 * side (the reader's own 12 from the end, another's 48 in, the agent's 16 in); a tap toggles, a
 * long press lists who reacted; the long-press menu's emoji row sits 8 over the menu.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class ReactionBarTest {
    @get:Rule
    val rule = createComposeRule()

    private val agent = AgentInfo("a1", "w1", null, "Reactions", "idle", null, null, 1, 2, 0, 0)
    private val thumbs = Reaction("👍", 3, listOf(Reactor(false, "u-ann"), Reactor(true, "a1")))
    private val heart = Reaction("❤️", 1, listOf(Reactor(false, "u-me")))
    private val toggled = ArrayList<Pair<String, String>>()

    private fun bar(id: String, side: ReactionSide, vararg reactions: Reaction) =
        ConversationRow.ReactionBar("$id:reactions", id, Reactions(reactions.toList(), setOf("❤️"), 1), side)

    private fun user(id: String, author: String) =
        ConversationRow.User("$id:user", id, "Hello", parseMarkdown("Hello"), emptyList(), Delivery.Sent, author = author)

    private fun show(rows: List<ConversationRow>) {
        rule.setHappyContent {
            ConversationScreen(
                ConversationState(created = true, loaded = true, rows = rows, agent = agent),
                ConversationScreenActions(
                    reactions = ReactionActions({ id, emoji -> toggled += id to emoji }) { if (it.agent) "Helper" else if (it.id == "u-ann") "Ann Lee" else "You" },
                    messageExtras = { id, _ -> LiftExtras(reactions = LiftReactions(Reactions.QUICK, { setOf("❤️") }) { toggled += id to it }) },
                ),
                self = "u-me",
            )
        }
        rule.waitForIdle()
    }

    private fun chips(emoji: String) = rule.onAllNodesWithTag(ReactionBarTags.chip(emoji), useUnmergedTree = true)

    @Test fun theReadersOwnStandUnderTheirBubbleAgainstTheEnd() {
        show(listOf(bar("m1", ReactionSide.Own, thumbs, heart), user("m1", "u-me")))
        val bubble = rule.node(MessageTags.USER_BODY).bounds
        val thumb = chips("👍")[0].bounds
        val love = chips("❤️")[0].bounds
        assertDp("12 from the end", 12, PHONE_WIDTH.dp - love.right)
        assertDp("4 between chips", 4, love.left - thumb.right)
        assertDp("28 high", 28, thumb.bottom - thumb.top)
        assertTrue("under the bubble: $thumb vs $bubble", thumb.top >= bubble.bottom + 4.dp - 1.dp && thumb.top <= bubble.bottom + 12.dp)
    }

    @Test fun anothersStandWhereTheirBubbleStartsAndTheAgentsWhereItsWordsDo() {
        show(
            listOf(
                bar("m3", ReactionSide.Agent, thumbs),
                ConversationRow.Text("m3:0", "Done.", parseMarkdown("Done.")),
                bar("m2", ReactionSide.Faced, thumbs),
                user("m2", "u-ann"),
            ),
        )
        val lefts = chips("👍").fetchSemanticsNodes().map { with(rule.density) { it.boundsInRoot.left.toDp() } }.sorted()
        assertDp("the agent's 16 in", 16, lefts[0])
        assertDp("another's 48 in", 48, lefts[1])
    }

    @Test fun aTapTogglesAndALongPressSaysWhoReacted() {
        show(listOf(bar("m1", ReactionSide.Own, thumbs, heart), user("m1", "u-me")))
        chips("👍")[0].performClick()
        rule.waitForIdle()
        assertEquals(listOf("m1" to "👍"), toggled)
        chips("👍")[0].performTouchInput { longClick() }
        rule.waitForIdle()
        for (name in listOf("Ann Lee", "Helper", "and 1 more")) {
            assertTrue(name, rule.onAllNodesWithText(name, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty())
        }
    }

    @Test fun theLongPressMenuOffersTheQuickEmojiOverItsMenu() {
        show(listOf(user("m1", "u-me")))
        rule.node(MessageTags.USER_BODY).performTouchInput { longClick() }
        rule.waitForIdle()
        val row = rule.node(MessageLiftTags.REACTIONS).bounds
        val menu = rule.node(MessageLiftTags.MENU).bounds
        assertDp("8 over the menu", 8, menu.top - row.bottom)
        assertDp("44 high", 44, row.bottom - row.top)
        assertDp("against the menu's trailing edge, as the reader's own", menu.right, row.right)
        rule.node(MessageLiftTags.reaction("😂")).performClick()
        rule.waitForIdle()
        assertEquals(listOf("m1" to "😂"), toggled)
    }

    @Test fun aBarUnderAMessageDoesntPartItsAuthorsRun() {
        val rows = peopleRows(listOf(user("m2", "u-ann"), bar("m1", ReactionSide.Faced, thumbs), user("m1", "u-ann")), "u-me", emptyList(), "Someone")
        val (newer, older) = rows.filterIsInstance<ConversationRow.User>().map { it.person!! }
        assertTrue("one run: $older then $newer", older.startsGroup && !older.endsGroup && !newer.startsGroup && newer.endsGroup)
    }
}
