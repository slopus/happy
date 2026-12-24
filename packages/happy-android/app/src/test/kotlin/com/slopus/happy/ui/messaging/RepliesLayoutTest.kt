package com.slopus.happy.ui.messaging

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertHasNoClickAction
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.messaging.ChannelView
import com.slopus.happy.messaging.MessageEmbed
import com.slopus.happy.messaging.MessagingRefusal
import com.slopus.happy.references.References
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.PHONE_WIDTH
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.chat.MessageTags
import com.slopus.happy.ui.conversation.ConversationComposerTags
import com.slopus.happy.ui.conversation.LocalNow
import com.slopus.happy.ui.conversation.MessageEmbedTags
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/** A channel's replies and forwards: the quote, the reply bar, Reply and Forward in the menu, the "Forwarded from" line and the bar that forwards. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class RepliesLayoutTest {
    @get:Rule val rule = createComposeRule()
    private val me = MessagingFixtures.ME
    private val people = MessagingFixtures.people
    private val happened = mutableListOf<String>()
    private val everything = ChannelScreenActions(
        onReply = { happened += "reply:${it?.id}" }, onForward = { happened += "forward:${it.id}" },
        onOpenMessage = { happened += "open:$it" }, onOpenForwarded = { happened += "source:${it.channelId}/${it.messageId}" },
    )

    private fun show(view: ChannelView, actions: ChannelScreenActions = everything) = rule.setHappyContent {
        CompositionLocalProvider(LocalNow provides { MessagingFixtures.NOW }) {
            ChannelScreen(view, me, people, actions, media = RepliesFixtures.media(view), channelNames = RepliesFixtures.channelNames)
        }
    }

    private fun inMessage(id: String, tag: String) = rule.onNode(hasTestTag(tag) and hasAnyAncestor(hasTestTag(ChannelTags.message(id))), useUnmergedTree = true)
    private fun hold(id: String) = inMessage(id, MessageTags.USER_BUBBLE).performTouchInput { longClick() }
    private fun rows(view: ChannelView) = channelRows(view, me, { people[it]?.name.orEmpty() }, channelName = RepliesFixtures.channelNames::get)
        .rows.filterIsInstance<ConversationRow.User>().associateBy { it.messageId }

    @Test
    fun aQuoteReadsTheOriginalWhereverItIs() {
        val rows = rows(RepliesFixtures.replies)
        val text = rows.getValue("m21").reply!!
        assertEquals("Linus Torvalds", text.author)
        assertTrue(text.text!!.startsWith("Shall we launch on Monday?"))
        val photo = rows.getValue("m22").reply!!
        assertEquals(ConversationRow.QuoteKind.Photo, photo.kind)
        assertEquals("Sketch.jpg", photo.media!!.item.name)
        assertEquals(ConversationRow.ReplyQuote("old-gone", deleted = true), rows.getValue("m23").reply)
        assertEquals("Budget.pdf", rows.getValue("m24").reply!!.text)
        assertEquals(ConversationRow.ReplyQuote("never-read"), rows.getValue("m25").reply)
        assertEquals("one on its way quotes too", "Monday works for me.", rows.getValue("o1").reply!!.text)
        assertEquals("no quoted original is a row", 6, rows.size)
        val card = RepliesFixtures.originals.getValue("old-text").copy(text = "", embeds = listOf(MessageEmbed.GenUi(kotlinx.serialization.json.JsonObject(emptyMap()), emptyList())))
        assertEquals(ConversationRow.QuoteKind.Card, replyQuote("x", card, { "" }, null).kind)
    }

    @Test
    fun aQuoteStandsWhereTheSpecSaysAndOpensItsOriginal() {
        show(RepliesFixtures.replies)
        val quote = inMessage("m21", MessageEmbedTags.REPLY).bounds
        val bubble = inMessage("m21", MessageTags.USER_BUBBLE).bounds
        assertDp("at the words' padding", bubble.left.value.toInt() + 11, quote.left)
        assertDp("one 13/18 line", 18, quote.height)
        assertTrue("inside its bubble", quote.right <= bubble.right)
        inMessage("m22", MessageEmbedTags.REPLY_PICTURE).bounds.let {
            assertDp("a 28 square", 28, it.width)
            assertDp("a 28 square", 28, it.height)
        }
        assertDp("as tall as its picture", 28, inMessage("m22", MessageEmbedTags.REPLY).bounds.height)
        inMessage("m21", MessageEmbedTags.REPLY).performClick()
        inMessage("m25", MessageEmbedTags.REPLY).performClick()
        assertEquals(listOf("open:old-text", "open:never-read"), happened)
        inMessage("m23", MessageEmbedTags.REPLY).assertHasNoClickAction()
    }

    @Test
    fun talkBackHearsWhomAQuoteAnswersAndItsWords() {
        show(RepliesFixtures.replies)
        for (words in listOf(
            "Replying to Grace Hopper: Photo", "Replying to Margaret Hamilton: Budget.pdf", "Deleted message", "Earlier message", "Replying to Grace Hopper: Monday works for me.",
        )) rule.onNode(hasTestTag(MessageEmbedTags.REPLY) and hasContentDescription(words), useUnmergedTree = true).assertExists()
    }

    @Test
    fun theMenuOffersReplyAndForward() {
        show(RepliesFixtures.replies)
        hold("m24")
        rule.node(ChannelTags.MENU_REPLY).assertHasClickAction()
        rule.node(ChannelTags.MENU_FORWARD).performClick()
        assertEquals(listOf("forward:m24"), happened)
    }

    @Test
    fun replyTakesTheComposersFocus() {
        show(RepliesFixtures.replies)
        hold("m24")
        rule.node(ChannelTags.MENU_REPLY).performClick()
        rule.waitForIdle()
        assertEquals(listOf("reply:m24"), happened)
        rule.node(ConversationComposerTags.INPUT).assertIsFocused()
    }

    @Test
    fun anOlderServerOffersNeitherAndStillShowsBoth() {
        show(RepliesFixtures.replies, ChannelScreenActions())
        inMessage("m21", MessageEmbedTags.REPLY).assertExists()
        hold("m24")
        rule.onAllNodesWithTag(ChannelTags.MENU_REPLY, useUnmergedTree = true).assertCountEquals(0)
        rule.onAllNodesWithTag(ChannelTags.MENU_FORWARD, useUnmergedTree = true).assertCountEquals(0)
    }

    @Test
    fun whoeverIsNotAMemberForwardsButDoesNotReply() {
        show(RepliesFixtures.replies.copy(joined = null, preview = RepliesFixtures.replies.channel, pending = emptyList()))
        hold("m24")
        rule.onAllNodesWithTag(ChannelTags.MENU_REPLY, useUnmergedTree = true).assertCountEquals(0)
        rule.node(ChannelTags.MENU_FORWARD).assertExists()
    }

    @Test
    fun oneOnItsWayHasNeither() {
        show(RepliesFixtures.replies)
        hold("o1")
        rule.node(com.slopus.happy.ui.chat.MessageLiftTags.COPY).assertExists()
        rule.onAllNodesWithTag(ChannelTags.MENU_REPLY, useUnmergedTree = true).assertCountEquals(0)
        rule.onAllNodesWithTag(ChannelTags.MENU_FORWARD, useUnmergedTree = true).assertCountEquals(0)
    }

    @Test
    fun theReplyBarStandsOverTheComposerAndCloses() {
        var view by mutableStateOf(RepliesFixtures.replies.copy(replyToId = "old-photo"))
        rule.setHappyContent { ChannelScreen(view, me, people, everything) }
        val bar = rule.node(ChannelTags.REPLYING).bounds
        assertDp("the composer's own edges", rule.node(ConversationComposerTags.PILL).bounds.left.value.toInt(), bar.left)
        assertDp("at both ends", PHONE_WIDTH - 12, bar.right)
        assertDp("8 over it", 8, rule.node(ConversationComposerTags.PILL).bounds.top - bar.bottom)
        assertDp("as tall as its close's 48 target", 48, bar.height)
        assertTrue("over the composer", bar.bottom <= rule.node(ConversationComposerTags.PILL).bounds.top)
        fun inBar(text: String) = rule.onNode(androidx.compose.ui.test.hasText(text) and hasAnyAncestor(hasTestTag(ChannelTags.REPLYING)), useUnmergedTree = true)
        inBar("Replying to Grace Hopper").assertExists()
        inBar("Photo").assertExists()
        rule.onNode(hasContentDescription("Cancel reply"), useUnmergedTree = true).assertExists()
        rule.node(ChannelTags.REPLY_CANCEL).performClick()
        assertEquals(listOf("reply:null"), happened)
        view = view.copy(replyToId = "old-gone")
        rule.onAllNodesWithTag(ChannelTags.REPLYING, useUnmergedTree = true).assertCountEquals(0)
    }

    @Test
    @Config(qualifiers = PHONE, fontScale = 2f)
    fun atTwiceTheTextSizeTheBarAndTheQuoteGrowWithTheirWords() {
        rule.setHappyContent { ChannelScreen(RepliesFixtures.replies.copy(replyToId = "m24"), me, people, everything) }
        assertTrue("both lines whole", rule.node(ChannelTags.REPLYING).bounds.height.value >= 60)
        assertTrue(inMessage("m25", MessageEmbedTags.REPLY).bounds.height.value >= 30)
        assertDp("the close stays in the page", PHONE_WIDTH - 12 - 8, rule.node(ChannelTags.REPLY_CANCEL).bounds.right)
    }

    @Test
    fun aForwardedMessageSaysWhoseItIsAndOpensOnlyWhereTheReaderCan() {
        val rows = rows(RepliesFixtures.forwards)
        assertEquals("releases", rows.getValue("m21").forwarded!!.channelName)
        assertNull("a channel the reader isn't in", rows.getValue("m23").forwarded!!.channelName)
        show(RepliesFixtures.forwards)
        inMessage("m21", MessageEmbedTags.FORWARDED).assertTextEquals("Forwarded from Linus Torvalds in #releases")
        inMessage("m22", MessageEmbedTags.FORWARDED).assertTextEquals("Forwarded from Grace Hopper")
        inMessage("m23", MessageEmbedTags.FORWARDED).assertTextEquals("Forwarded from Happy (for Grace Hopper)")
        inMessage("m24", MessageEmbedTags.FORWARDED).assertExists()
        val line = inMessage("m22", MessageEmbedTags.FORWARDED).bounds
        assertDp("at the words' padding", 48 + 11, line.left)
        assertDp("one 13/18 line", 18, line.height)
        inMessage("m22", MessageEmbedTags.FORWARDED).assertHasNoClickAction()
        inMessage("m21", MessageEmbedTags.FORWARDED).performClick()
        assertEquals(listOf("source:c-releases/m-rel"), happened)
    }

    /** Each reader sees the original's conversation as it is called now and opens it, or is told nothing of what they can't open. */
    @Test
    fun aForwardNamesAndOpensWhereItIsFromForWhoeverCanOpenIt() {
        val linus = people["u-linus"]!!.name
        val references = References(
            agents = mapOf("a-login" to References.Entity("Fix the login", "a-login")), agentTitles = mapOf("a-offer" to References.AgentTitle.Private),
            channels = mapOf("c-founders" to "founders"), surfaces = mapOf("c-founders" to "#founders", "c-dm" to linus),
        )
        val opened = mutableListOf<Any?>()
        rule.setHappyContent {
            ChannelScreen(RepliesFixtures.fromPlaces, me, people, ChannelScreenActions(onOpenForwarded = { opened += it.place }), references = ChannelReferences(references) { true })
        }
        val agent = { id: String, message: String -> HappyLink.Message(HappyLink.MessagePlace.Agent(id), message) }
        val channel = { id: String, message: String -> HappyLink.Message(HappyLink.MessagePlace.Channel(id), message) }
        for ((id, line, opens) in listOf(
            Triple("m21", "Forwarded from Fix the login", agent("a-login", "m-done")),
            Triple("m22", "Forwarded from a task", null),
            Triple("m23", "Forwarded from $linus · Fix the login", agent("a-login", "m-asked")),
            Triple("m24", "Forwarded from $linus in #founders", channel("c-founders", "m-may")),
            Triple("m25", "Forwarded from $linus", channel("c-dm", "m-lunch")),
            Triple("m26", "Forwarded from $linus", null),
        )) {
            val shown = inMessage(id, MessageEmbedTags.FORWARDED).assertTextEquals(line)
            if (opens == null) shown.assertHasNoClickAction() else {
                shown.performScrollTo().performClick()
                assertEquals(opens, opened.last())
            }
        }
        assertEquals(4, opened.size)
    }

    @Test
    fun whatHappenedIsSaidOverTheBarAndNotUnderIt() {
        rule.setHappyContent { ChannelScreen(RepliesFixtures.forwards, me, people, everything, notice = "The message was deleted.") }
        rule.onNodeWithText("The message was deleted.", useUnmergedTree = true).assertExists()
        rule.onNode(
            hasTestTag(com.slopus.happy.ui.components.ToastTags.TOAST) and hasAnyAncestor(hasTestTag(com.slopus.happy.ui.conversation.ConversationScreenTags.SCREEN)), useUnmergedTree = true,
        ).assertDoesNotExist()
        assertDp("in the status bar's inset", 12, rule.node(com.slopus.happy.ui.components.ToastTags.TOAST).bounds.top)
    }

    @Test
    fun nobodyEditsForwardedWords() {
        show(RepliesFixtures.forwards)
        hold("m25")
        rule.node(ChannelTags.MENU_FORWARD).assertExists()
        rule.node(ChannelTags.MENU_DELETE).assertExists()
        rule.onAllNodesWithTag(ChannelTags.MENU_EDIT, useUnmergedTree = true).assertCountEquals(0)
    }

    @Test
    fun aPictureAloneOffersReplyAndForwardFromItsOwnHold() {
        show(MessagingFixtures.photos)
        inMessage("m5", com.slopus.happy.ui.conversation.ConversationMediaTags.TILE).performTouchInput { longClick() }
        rule.node(ChannelTags.MENU_REPLY).assertExists()
        rule.node(ChannelTags.MENU_FORWARD).performClick()
        assertEquals(listOf("forward:m5"), happened)
    }

    @Test
    fun theBarNamesWhoWroteWhatWasAlreadyAForward() {
        var view by mutableStateOf(RepliesFixtures.forwardingAgain[0])
        rule.setHappyContent { ChannelScreen(view, me, people, ChannelScreenActions(onReply = {}), media = RepliesFixtures.media(view)) }
        fun inBar(text: String) = rule.onNode(androidx.compose.ui.test.hasText(text) and hasAnyAncestor(hasTestTag(ChannelTags.FORWARDING)), useUnmergedTree = true)
        inBar("Forwarding from Linus Torvalds").assertExists()
        inBar("The release branch is cut.").assertExists()
        view = RepliesFixtures.forwardingAgain[1]
        rule.waitForIdle()
        inBar("Forwarding from Happy (for Grace Hopper)").assertExists()
    }

    @Test
    fun theForwardBarTakesTheReplyBarsPlaceAndSendsWithNoWords() {
        val sent = mutableListOf<String>()
        var view by mutableStateOf(RepliesFixtures.forwarding)
        rule.setHappyContent {
            ChannelScreen(view, me, people, ChannelScreenActions(onReply = {}, onSend = { text, _, _ -> sent += text }, onDropForward = { view = view.copy(forward = null) }), media = RepliesFixtures.media(view), composeAsks = 1)
        }
        rule.waitForIdle()
        rule.node(ConversationComposerTags.INPUT).assertIsFocused()
        val bar = rule.node(ChannelTags.FORWARDING).bounds
        assertDp("the composer's own edges", 12, bar.left)
        assertDp("as tall as its close's 48 target", 48, bar.height)
        assertTrue("over the composer", bar.bottom <= rule.node(ConversationComposerTags.PILL).bounds.top)
        fun inBar(text: String) = rule.onNode(androidx.compose.ui.test.hasText(text) and hasAnyAncestor(hasTestTag(ChannelTags.FORWARDING)), useUnmergedTree = true)
        inBar("Forwarding from Grace Hopper").assertExists()
        inBar("Photo").assertExists()
        rule.onNode(hasTestTag(MessageEmbedTags.REPLY_PICTURE) and hasAnyAncestor(hasTestTag(ChannelTags.FORWARDING)), useUnmergedTree = true).bounds.let { assertDp("a 28 square", 28, it.width) }
        rule.onAllNodesWithTag(ChannelTags.REPLYING, useUnmergedTree = true).assertCountEquals(0)
        rule.node(ChannelTags.SEND).performClick()
        rule.waitForIdle()
        assertEquals("with an empty composer", listOf(""), sent)
        rule.onNode(hasContentDescription("Cancel forward"), useUnmergedTree = true).assertExists()
        rule.node(ChannelTags.FORWARD_CANCEL).performClick()
        rule.onAllNodesWithTag(ChannelTags.FORWARDING, useUnmergedTree = true).assertCountEquals(0)
        rule.node(ChannelTags.SEND).performClick()
        assertEquals("nothing is left to send", 1, sent.size)
    }

    @Test
    fun aForwardOnItsWayAlreadyReadsAsOne() {
        val row = rows(RepliesFixtures.forwardSending).getValue("o2")
        assertEquals("Linus Torvalds", row.forwarded!!.author)
        assertEquals("releases", row.forwarded!!.channelName)
        assertEquals("The release branch is cut.", row.text)
    }

    @Test
    fun whatWasDeletedMeanwhileIsSaidInItsOwnWords() {
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        assertEquals("The message you're replying to was deleted.", context.messagingRefusalText(MessagingRefusal.Conflict("reply_deleted", "x")))
        assertEquals("The message was deleted.", context.messagingRefusalText(MessagingRefusal.Conflict("deleted", "x")))
    }

    /** The most a forwarded agent's message may hold (contract 10.6): 100,000 characters, and more files than a person attaches. Robolectric never wraps a line, so each has its own. */
    private fun longest(text: String) {
        val files = List(25) { com.slopus.happy.messaging.MessagingFile("sha256:pdf$it", "Report $it.pdf", "application/pdf", 84_000, com.slopus.happy.messaging.MessagingFileKind.Document) } +
            List(12) { MessagingFixtures.photo.copy(digest = "sha256:p$it") }
        val base = RepliesFixtures.forwards
        val view = base.copy(messages = base.messages.take(2) + base.messages[2].copy(text = text, attachments = files))
        val started = System.nanoTime()
        show(view)
        rule.waitForIdle()
        val folded = System.nanoTime()
        inMessage("m23", MessageEmbedTags.FORWARDED).assertExists()
        val shut = inMessage("m23", MessageTags.USER_BUBBLE).bounds.height
        inMessage("m23", com.slopus.happy.ui.conversation.ConversationRowTags.USER_FOLD).performClick()
        rule.waitForIdle()
        val opened = System.nanoTime()
        val open = inMessage("m23", MessageTags.USER_BUBBLE).bounds.height
        assertTrue("$shut then $open", open > shut)
        hold("m23")
        rule.node(ChannelTags.MENU_FORWARD).assertExists()
        rule.node(com.slopus.happy.ui.chat.MessageLiftTags.SELECT).performClick()
        rule.waitForIdle()
        println("LONGEST ${text.length} folded ${(folded - started) / 1_000_000} ms at $shut, opened ${(opened - folded) / 1_000_000} ms at $open, selecting ${(System.nanoTime() - opened) / 1_000_000} ms")
    }

    @Test fun theLongestForwardIsFoldedOpenedAndSelected() = longest("- a\n".repeat(25_000))
    @Test fun soIsOneQuoted() = longest("Look\n\nForwarded from Ann Lee:\n" + "> The branch is cut.\n> \n".repeat(4_000))
    @Test fun soIsOneOfPlainLines() = longest("a\n".repeat(50_000))
}
