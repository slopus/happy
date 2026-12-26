package com.slopus.happy.ui.conversation

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.LayoutDirection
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
import com.slopus.happy.conversation.ToolUse
import com.slopus.happy.ui.components.RecomposeProbe
import com.slopus.happy.ui.PHONE_WIDTH
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.chat.LiftExtras
import com.slopus.happy.ui.chat.LiftReactions
import com.slopus.happy.ui.chat.MessageLiftTags
import com.slopus.happy.ui.chat.MessageTags
import com.slopus.happy.ui.chat.PeerSpec
import com.slopus.happy.ui.chat.DeliveryTags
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
 * A message's reactions: in its bubble ([BubbleReactions]), 26 high chips 4 apart from the bubble's
 * leading content edge, 6 under the words, the time on their last line or under it; under a message
 * with no bubble ([ReactionBarRow]), 28 high on its side. A tap toggles, a long press lists who
 * reacted; the long-press menu's emoji row sits 8 over the menu.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ReactionBarTest {
    @get:Rule
    val rule = createComposeRule()

    private val agent = AgentInfo("a1", "w1", null, "Reactions", "idle", null, null, 1, 2, 0, 0)
    private val thumbs = Reaction("👍", 3, listOf(Reactor(false, "u-ann"), Reactor(true, "a1")))
    private val heart = Reaction("❤️", 1, listOf(Reactor(false, "u-me")))
    private val many = listOf("👍", "❤️", "😂", "🎉", "🔥", "👀", "🚀", "🙏", "👏", "💯", "🤔", "😮").mapIndexed { i, emoji -> Reaction(emoji, i + 1, emptyList()) }
    private val toggled = ArrayList<Pair<String, String>>()
    private val answered = ArrayList<String>()
    private var state by mutableStateOf(ConversationState())

    private fun said(vararg reactions: Reaction) = Reactions(reactions.toList(), setOf("❤️"), 1)

    private fun bar(id: String, side: ReactionSide, vararg reactions: Reaction) = ConversationRow.ReactionBar("$id:reactions", id, said(*reactions), side)

    private fun user(id: String, author: String, text: String = "Hello", reactions: Reactions? = null) =
        ConversationRow.User("$id:user", id, text, parseMarkdown(text), emptyList(), Delivery.Sent, createdAt = 1_755_300_000_000, author = author, reactions = reactions)

    private fun answer(id: String, text: String) = ConversationRow.Text("$id:0", text, parseMarkdown(text))

    private fun state(rows: List<ConversationRow>) =
        ConversationState(created = true, loaded = true, rows = rows, agent = agent, times = rows.filterIsInstance<ConversationRow.Text>().associate { it.key.substringBefore(':') to 1_755_300_000_000 })

    private val actions = ConversationScreenActions(
        reactions = ReactionActions({ id, emoji -> toggled += id to emoji }) { if (it.agent) "Helper" else if (it.id == "u-ann") "Ann Lee" else "You" },
        messageExtras = { id, _ -> LiftExtras(reactions = LiftReactions(Reactions.QUICK, { setOf("❤️") }) { toggled += id to it }) },
        swipeReply = { id -> { answered += id } },
    )

    private fun show(rows: List<ConversationRow>, bubbles: Boolean = true, rtl: Boolean = false) {
        state = state(rows)
        rule.setHappyContent {
            CompositionLocalProvider(LocalLayoutDirection provides if (rtl) LayoutDirection.Rtl else LayoutDirection.Ltr) {
                ConversationScreen(
                    state,
                    actions,
                    self = "u-me",
                    bubbles = bubbles,
                )
            }
        }
        rule.waitForIdle()
    }

    private val bubble get() = rule.node(MessageTags.USER_BUBBLE).bounds
    private val time get() = rule.node(DeliveryTags.TIME).bounds

    private fun chips(emoji: String) = rule.onAllNodesWithTag(ReactionBarTags.chip(emoji), useUnmergedTree = true)

    @Test fun theyAreInTheBubbleFromItsLeadingEdgeForEveryone() {
        show(listOf(user("m1", "u-me", reactions = said(thumbs, heart))))
        val thumb = chips("👍")[0].bounds
        val love = chips("❤️")[0].bounds
        assertDp("from the content's leading edge, the reader's own too", 11, thumb.left - bubble.left)
        assertDp("4 between chips", 4, love.left - thumb.right)
        assertDp("26 high", 26, thumb.bottom - thumb.top)
        assertDp("as far from the foot as from the side", 11, bubble.bottom - thumb.bottom)
        // 5.5 over the words' line of 24, 6 under it.
        assertDp("6 under the words", 36, thumb.top - bubble.top)
        assertDp("12 from the screen's end, as any of the reader's bubbles", 12, PHONE_WIDTH.dp - bubble.right)
        assertTrue("the time is on their line: $time $love", time.left >= love.right + 11.5.dp && time.top > thumb.top && time.bottom < bubble.bottom)
    }

    @Test fun aLongMessagesTimeLeavesItsWordsForTheChips() {
        val long = "The upload test fails only when the runner is cold, and the two halves of the file never meet again."
        show(listOf(user("m1", "u-ann", long)))
        val plain = bubble
        state = state(listOf(user("m1", "u-ann", long, said(thumbs))))
        rule.waitForIdle()
        assertDp("no wider than its words", plain.right - plain.left, bubble.right - bubble.left)
        val chip = chips("👍")[0].bounds
        assertTrue("beside the chip: $time $chip", time.top > chip.top && time.top < chip.bottom)
        assertDp("at the bubble's end", 11, bubble.right - time.right)
    }

    @Test fun manyWrapInAShortMessageAndNeverPassTheWidest() {
        show(listOf(user("m1", "u-ann", "Ok", said(*many.toTypedArray()))))
        val widest = (PHONE_WIDTH * PeerSpec.WIDTH).dp
        assertTrue("held to the widest: $bubble", bubble.right - bubble.left <= widest + 0.5.dp)
        val all = many.map { chips(it.emoji)[0].bounds }
        val lines = all.map { it.top }.distinct().sorted()
        assertTrue("wrapped: $lines", lines.size >= 2)
        assertDp("4 between lines", 30, lines[1] - lines[0])
        for (chip in all) assertTrue("inside $bubble: $chip", chip.left >= bubble.left + 10.5.dp && chip.right <= bubble.right - 10.5.dp && chip.bottom <= bubble.bottom - 10.5.dp)
        val last = all.last()
        assertTrue("the time clears the last chip: $time $last", time.left >= last.right + 11.5.dp || time.top >= last.bottom)
    }

    @Test fun theTimeTakesALineOfItsOwnWhereTheChipsLeaveNoRoom() {
        val room = (PHONE_WIDTH * PeerSpec.WIDTH).dp - 22.dp
        // One chip more at a time, till the first line has no room for the time.
        val rows = (1..many.size).map { n -> user("m1", "u-ann", "Ok", Reactions(many.take(n), emptySet(), n.toLong())) }
        show(listOf(rows.first()))
        var own = false
        for (row in rows) {
            state = state(listOf(row))
            rule.waitForIdle()
            val last = chips(row.reactions!!.list.last().emoji)[0].bounds
            val fits = last.right - bubble.left - 11.dp + 12.dp + (time.right - time.left) <= room
            if (fits) assertTrue("shares: $time $last", time.left >= last.right + 11.5.dp && time.top < last.bottom)
            else {
                own = true
                assertTrue("under: $time $last", time.top >= last.bottom)
            }
            assertDp("at the end either way", 11, bubble.right - time.right)
            assertTrue("inside", time.bottom < bubble.bottom)
        }
        assertTrue("some count left no room", own)
    }

    @Test fun rightToLeftTheyStartAtTheRight() {
        show(listOf(user("m1", "u-ann", "Ok", said(thumbs, heart))), rtl = true)
        assertDp("from the leading edge", 11, bubble.right - chips("👍")[0].bounds.right)
        assertTrue("the time after them", time.right <= chips("❤️")[0].bounds.left - 11.5.dp)
    }

    @Test fun theAgentsAreInItsWordsBubbleAndUnderThemOnThePage() {
        val rows = listOf(bar("m3", ReactionSide.Agent, thumbs), answer("m3", "Done."))
        show(rows)
        val words = rule.node(AgentBubbleTags.WORDS).bounds
        val chip = chips("👍")[0].bounds
        assertDp("from the content's edge", 11, chip.left - words.left)
        assertDp("as far from the foot", 11, words.bottom - chip.bottom)
        assertTrue("the time on their line", time.left >= chip.right + 11.5.dp && time.top > chip.top)
        assertDp("at the end", 11, words.right - time.right)
    }

    @Test fun onThePageTheyStandUnderTheAgentsWords() {
        show(listOf(bar("m3", ReactionSide.Agent, thumbs), answer("m3", "Done.")), bubbles = false)
        val chip = chips("👍")[0].bounds
        assertDp("16 in", 16, chip.left)
        assertDp("28 high", 28, chip.bottom - chip.top)
    }

    @Test fun aTablesLastBubbleHoldsThem() {
        show(listOf(bar("m3", ReactionSide.Agent, thumbs), answer("m3", "Two:\n\n| a | b |\n|---|---|\n| 1 | 2 |")))
        val bubbles = rule.onAllNodesWithTag(AgentBubbleTags.WORDS, useUnmergedTree = true)
        val last = (0 until bubbles.fetchSemanticsNodes().size).map { bubbles[it].bounds }.maxBy { it.bottom }
        val chip = chips("👍")[0].bounds
        assertDp("alone with the time under the table", 11, chip.left - last.left)
        assertDp("even over", 12, chip.top - last.top)
        assertDp("and under", 11, last.bottom - chip.bottom)
    }

    @Test fun theyMoveIntoTheLastOfAMessagesWordsPastItsWork() {
        val rows = listOf(bar("m3", ReactionSide.Agent, thumbs), ConversationRow.Tool("m3:2", "c1", ToolUse("read_file", "completed")), answer("m3", "Reading."), answer("m2", "Before."))
        val shown = AgentBubbles.of(rows, emptyMap())
        assertEquals(listOf("m3:2", "m3:0", "m2:0"), shown.rows.map { it.key })
        assertEquals(rows[0], shown.runs.getValue("m3:0").reactions)
        assertEquals(null, shown.runs.getValue("m2:0").reactions)
        val work = rows.take(2)
        assertEquals("work alone keeps the bar under it", work, AgentBubbles.of(work, emptyMap()).rows)
    }

    @Test fun aReactionRecomposesItsMessageAlone() {
        val others = listOf(answer("m2", "An answer."), user("m0", "u-ann", "Before"))
        show(listOf(user("m3", "u-me", reactions = said(thumbs))) + others)
        val counts = HashMap<String, Int>()
        RecomposeProbe.counts = counts
        try {
            state = state.copy(rows = listOf(user("m3", "u-me", reactions = said(thumbs, heart))) + others)
            rule.waitForIdle()
        } finally {
            RecomposeProbe.counts = null
        }
        assertTrue("its own: $counts", counts.getOrDefault(ConversationScreenTags.probeRow("m3:user"), 0) > 0)
        for (other in others) assertEquals("${other.key}: $counts", 0, counts.getOrDefault(ConversationScreenTags.probeRow(other.key), 0))
    }

    @Test fun theirColoursReadInEveryBubble() {
        for (colors in listOf(com.slopus.happy.ui.theme.LightColors, com.slopus.happy.ui.theme.DarkColors)) {
            // The wallpaper's white or dark bubble, an agent's, and the plain page's gray one.
            for (peer in listOf(com.slopus.happy.ui.chat.peerBubblePalette(colors), com.slopus.happy.ui.chat.peerBubblePalette(colors, agent = true), com.slopus.happy.ui.chat.plainPeerBubblePalette(colors))) {
                for (mine in listOf(false, true)) {
                    val ink = bubbleReactionInk(peer, colors, mine)
                    val ratio = com.slopus.happy.ui.theme.contrast(ink.count, ink.fill)
                    assertTrue("mine $mine, dark ${colors.dark}, on ${peer.background}: $ratio", ratio >= 4.5f)
                }
            }
            val peer = com.slopus.happy.ui.chat.peerBubblePalette(colors)
            assertEquals("iOS's blue", Color(if (colors.dark) 0xFF6CB4FF else 0xFF0062CC), bubbleReactionInk(peer, colors, mine = false).count)
            assertEquals("the reader's own bubble's", Color(0xFF006EE6), bubbleReactionInk(peer, colors, mine = true).fill)
            assertEquals(Color.White, bubbleReactionInk(peer, colors, mine = true).count)
            val own = com.slopus.happy.ui.chat.ownPeerBubble(colors)
            assertEquals(own.background, bubbleReactionInk(own, colors, mine = true).count)
            assertTrue(com.slopus.happy.ui.theme.contrast(own.background, own.ink) >= 4.5f)
        }
    }

    /** A chip under the finger in anyone's bubble: a tap is its own, a hold says who, and a swipe is still the message's. */
    @Test fun aFingerOnAChipTapsHoldsAndSwipesInEveryBubble() {
        show(listOf(
            bar("a1", ReactionSide.Agent, thumbs), answer("a1", "Done."),
            user("m2", "u-ann", reactions = said(thumbs)), user("m1", "u-me", reactions = said(thumbs)),
        ))
        // Top to bottom.
        val ids = listOf("m1", "m2", "a1")
        fun chip(at: Int) = chips("👍").let { all -> all[all.fetchSemanticsNodes().withIndex().sortedBy { it.value.positionInRoot.y }[at].index] }
        fun count(tag: String) = rule.onAllNodesWithTag(tag, useUnmergedTree = true).fetchSemanticsNodes().size
        for ((at, id) in ids.withIndex()) {
            toggled.clear()
            answered.clear()
            chip(at).performTouchInput { down(center); up() }
            rule.waitForIdle()
            assertEquals("a tap in $id", listOf(id to "👍"), toggled)
            chip(at).performTouchInput { down(center); repeat(20) { moveBy(Offset(-4.dp.toPx(), 0f)) }; up() }
            rule.waitForIdle()
            assertEquals("a swipe from $id's chip", listOf(id), answered)
            assertEquals("and no tap", 1, toggled.size)
            chip(at).performTouchInput { down(center); advanceEventTime(700); up() }
            rule.waitForIdle()
            assertEquals("a hold in $id says who", 1, count(ReactionBarTags.WHO))
            assertEquals("and lifts nothing", 0, count(MessageLiftTags.MENU))
            assertEquals("nor taps", 1, toggled.size)
            rule.onAllNodesWithText("Ann Lee", useUnmergedTree = true)[rule.onAllNodesWithText("Ann Lee", useUnmergedTree = true).fetchSemanticsNodes().lastIndex].performClick()
            rule.waitForIdle()
            assertEquals("closed", 0, count(ReactionBarTags.WHO))
        }
    }

    @Test fun aLibraryThemeRecoloursThemAsItDoesTheReadersBubble() {
        val (bubble, link) = Color(0xFF7A1F5C) to Color(0xFF8A2BE2)
        val colors = com.slopus.happy.ui.theme.ThemeRoleMap.themed(
            com.slopus.happy.ui.theme.CustomTheme("t", "T", false, mapOf("user-message-background" to bubble, "text-link" to link)), false,
        )
        val peer = com.slopus.happy.ui.chat.peerBubblePalette(colors)
        val own = com.slopus.happy.ui.chat.ownPeerBubble(colors)
        val mine = bubbleReactionInk(peer, colors, mine = true)
        assertEquals(bubble to own.ink, mine.fill to mine.count)
        assertEquals(link, bubbleReactionInk(peer, colors, mine = false).count)
    }

    @Test fun aTapTogglesAndALongPressSaysWhoReacted() {
        show(listOf(user("m1", "u-me", reactions = said(thumbs, heart))))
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

    @Test fun aBarUnderAPictureDoesntPartItsAuthorsRun() {
        val rows = peopleRows(listOf(user("m2", "u-ann"), bar("m1", ReactionSide.Faced, thumbs), user("m1", "u-ann")), "u-me", emptyList(), "Someone")
        val (newer, older) = rows.filterIsInstance<ConversationRow.User>().map { it.person!! }
        assertTrue("one run: $older then $newer", older.startsGroup && !older.endsGroup && !newer.startsGroup && newer.endsGroup)
    }
}
