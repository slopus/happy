package com.slopus.happy.ui.messaging

import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.autocomplete.Suggestion
import com.slopus.happy.chat.markdown.MarkdownBlock
import com.slopus.happy.chat.markdown.SpanStyle
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.messaging.AgentWorking
import com.slopus.happy.messaging.ChannelMessage
import com.slopus.happy.messaging.ChannelView
import com.slopus.happy.messaging.EmbedMedia
import com.slopus.happy.messaging.MessageAgent
import com.slopus.happy.messaging.MessageEmbed
import com.slopus.happy.ui.chat.MessageTags
import com.slopus.happy.ui.conversation.ConversationScreenTags
import com.slopus.happy.ui.conversation.MessageEmbedTags
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.PHONE_WIDTH
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import com.slopus.happy.ui.setHappyContent
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/**
 * A member's @happy agent in a channel (happy-cluster docs/channel-agents.md):
 * its messages signed Happy for their owner, never the owner's own bubble,
 * with the message they answer quoted and what they posted as cards; the
 * `@happy` token as a chip; Happy first in the mention list; and "Happy (for
 * <owner>) is thinking…" in the bar.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class ChannelAgentRowsTest {
    @get:Rule val rule = createComposeRule()

    private val me = MessagingFixtures.ME
    private val now = MessagingFixtures.NOW
    private val channel = MessagingFixtures.channel("c-agents", "launch", lastSeq = 4)
    private val genUi = Json.parseToJsonElement(
        """{"genuiRender":1,"fallback":"Status","root":"r","elements":{"r":{"type":"text","props":{"spans":[{"text":"All green"}]}}}}""",
    ).jsonObject

    private fun message(seq: Long, author: String, text: String, agent: String? = null, replyTo: String? = null, embeds: List<MessageEmbed> = emptyList()) = ChannelMessage(
        id = "m$seq", channelId = channel.id, seq = seq, authorUserId = author, text = text, createdAt = now - (10 - seq) * 60_000, version = "1",
        agent = agent?.let { MessageAgent(it, author) }, replyToId = replyTo, embeds = embeds,
    )

    private val messages = listOf(
        message(1, me, "@happy what shipped this week?"),
        message(2, me, "Here's the summary.", agent = "a-ada", replyTo = "m1", embeds = listOf(
            MessageEmbed.Artifact("art-1", null, "Weekly report", "markdown"),
            MessageEmbed.Space("sp-1", "Launch board"),
            MessageEmbed.GenUi(genUi, listOf(EmbedMedia(0, "sha256:pic"))),
        )),
        message(3, "u-grace", "@Happy can you check the dates?"),
        message(4, "u-grace", "Dates look right.", agent = "a-grace", replyTo = "m-older"),
    )
    private val view = ChannelView(joined = MessagingFixtures.joined(channel), messages = messages, members = MessagingFixtures.general.members, loaded = true)

    private fun rows(v: ChannelView = view) = channelRows(v, me, { MessagingFixtures.people[it]?.name.orEmpty() }).rows.asReversed().filterIsInstance<ConversationRow.User>()

    @Test
    fun anAgentsMessageIsHappysForItsOwnerInARunOfItsOwn() {
        val (asked, answer, grace, graces) = rows()
        assertTrue(asked.person!!.own)
        val person = answer.person!!
        assertFalse("the reader's own agent isn't the reader", person.own)
        assertEquals("Happy", person.name)
        assertEquals(ConversationRow.PersonAgent("a-ada", "Ada Lovelace"), person.agent)
        assertTrue("its own run, after its owner's", person.startsGroup)
        assertTrue("named and faced even where nobody else is", person.named && person.faced)
        assertNull(grace.person!!.agent)
        assertEquals(ConversationRow.PersonAgent("a-grace", "Grace Hopper"), graces.person!!.agent)
        assertTrue("Grace's agent is not a run with Grace", graces.person!!.startsGroup)
        assertTrue("her run ends where her agent's begins", grace.person!!.endsGroup)
    }

    @Test
    fun aReplyQuotesItsOriginalWhereItIsRead() {
        val (_, answer, _, graces) = rows()
        assertEquals(ConversationRow.ReplyQuote("m1", "Ada Lovelace", "@happy what shipped this week?", me), answer.reply)
        assertEquals("one not read is only said to be one", ConversationRow.ReplyQuote("m-older"), graces.reply)
        assertNull(rows()[0].reply)
    }

    @Test
    fun whatAnAgentPostedIsItsCards() {
        val embeds = rows()[1].embeds!!
        val artifact = embeds.artifacts.single()
        assertEquals("art-1", artifact.artifactId)
        assertEquals("Weekly report", artifact.title)
        assertEquals("follows the latest where no version is named", true, artifact.ref.followsLatest)
        assertEquals(listOf("sp-1"), embeds.spaces.map { it.id })
        val card = embeds.cards.single()
        assertEquals(mapOf("media/0" to "sha256:pic"), card.digests)
        assertTrue(card.document.drawable)
        assertNull(rows()[0].embeds)
    }

    @Test
    fun atHappyIsAChipWhoeverWroteIt() {
        fun chips(row: ConversationRow.User) = row.blocks.filterIsInstance<MarkdownBlock.Text>().flatMap { it.content }.filter { SpanStyle.Mention in it.styles }
        assertEquals(listOf("@happy"), chips(rows()[0]).map { it.text })
        assertEquals(listOf("@Happy"), chips(rows()[2]).map { it.text })
        assertNull("nobody's link", chips(rows()[0]).single().url)
        val notOne = channelMarkdown("mail me@happy.com or `@happy`", emptyList(), me) { "" }
        assertTrue(notOne.filterIsInstance<MarkdownBlock.Text>().flatMap { it.content }.none { SpanStyle.Mention in it.styles })
    }

    @Test
    fun happyIsOfferedFirstAndNeverBecomesAMention() = runBlocking {
        val source = ChannelMentionSuggestions(MessagingFixtures.people.values.filter { it.id != me })
        assertEquals(Suggestion.Happy, source.suggestions("@").first())
        assertEquals(Suggestion.Happy, source.suggestions("@Ha").first())
        assertFalse(Suggestion.Happy in source.suggestions("@Gra"))
        assertEquals("@happy", Suggestion.Happy.text)
        assertEquals("@happy check this" to emptyList<String>(), channelDraftMessage("@happy check this", MessagingFixtures.people.keys))
    }

    @Test
    fun theAgentIsOfferedByTheServersNameAndStillWritesHappy() = runBlocking {
        val source = ChannelMentionSuggestions(MessagingFixtures.people.values.filter { it.id != me }, agentName = "Jarvis")
        for (typed in listOf("@", "@jar", "@Jarvis", "@hap")) assertEquals(typed, Suggestion.Happy, source.suggestions(typed).first())
        assertFalse(Suggestion.Happy in source.suggestions("@Gra"))
    }

    @Test
    fun theServersNameSignsTheAgentEverywhere() {
        val rows = channelRows(view, me, { MessagingFixtures.people[it]?.name.orEmpty() }, agentName = "Jarvis").rows.filterIsInstance<ConversationRow.User>()
        assertEquals(listOf("Jarvis", "Jarvis"), rows.filter { it.person?.agent != null }.map { it.person!!.name })
        assertEquals("Jarvis", replyQuote("m2", messages[1], { "" }, null, "Jarvis").author)
        val working = view.copy(agentsWorking = listOf(AgentWorking("a-grace", "u-grace", now, "m3")))
        rule.setHappyContent {
            androidx.compose.runtime.CompositionLocalProvider(LocalChannelAgent provides ChannelAgent("Jarvis")) {
                ChannelScreen(working, me, MessagingFixtures.people, ChannelScreenActions())
            }
        }
        rule.onNodeWithText("Jarvis (for Grace Hopper) is thinking…", useUnmergedTree = true).assertExists()
        rule.onNode(hasText("Jarvis for Ada Lovelace"), useUnmergedTree = true).assertExists()
    }

    @Test
    fun channelIsOfferedOnlyWhereEveryoneMayBeMentioned() = runBlocking {
        val people = MessagingFixtures.people.values.filter { it.id != me }
        var picked = 0
        val source = ChannelMentionSuggestions(people, everyone = true, onEveryone = { picked++ })
        assertEquals(listOf(Suggestion.Happy, Suggestion.Channel), source.suggestions("@").take(2))
        assertEquals(Suggestion.Channel, source.suggestions("@cha").first())
        assertFalse(Suggestion.Channel in source.suggestions("@Gra"))
        assertFalse(Suggestion.Channel in ChannelMentionSuggestions(people).suggestions("@cha"))
        assertEquals("@channel", Suggestion.Channel.text)
        assertFalse("it completes, never runs", source.pick(Suggestion.Channel))
        source.pick(Suggestion.Happy)
        assertEquals(1, picked)
        assertTrue(channelMentionsEveryone(true, "@channel lunch is here"))
        assertFalse("never picked", channelMentionsEveryone(false, "@channel lunch is here"))
        assertFalse("picked, then deleted", channelMentionsEveryone(true, "lunch is here"))
        assertFalse(channelMentionsEveryone(true, "@channels or me@channel"))
    }

    @Test
    fun channelIsAChipAndTheReadersOwnWhereItMentionsThem() {
        fun styles(everyone: Boolean) = channelMarkdown("@channel lunch", emptyList(), me, everyone) { "" }
            .filterIsInstance<MarkdownBlock.Text>().flatMap { it.content }.single { it.text == "@channel" }.styles
        assertTrue(SpanStyle.OwnMention in styles(true))
        assertTrue(SpanStyle.Mention in styles(false))
        assertFalse(SpanStyle.OwnMention in styles(false))
        val message = ChannelMessage.parse(Json.parseToJsonElement("""{"id":"m","channelId":"c","seq":1,"authorUserId":"u-grace","text":"@channel","mentionsChannel":true}"""))!!
        assertTrue(message.mentionsChannel)
        assertTrue(message.mentioning(me))
        assertFalse("not its author", message.mentioning("u-grace"))
        assertFalse(message.copy(mentionsChannel = false).mentioning(me))
    }

    @Test
    fun theBarSaysWhoseHappyIsThinking() {
        val working = view.copy(agentsWorking = listOf(AgentWorking("a-grace", "u-grace", now, "m3")))
        rule.setHappyContent { ChannelScreen(working, me, MessagingFixtures.people, ChannelScreenActions()) }
        rule.onNodeWithText("Happy (for Grace Hopper) is thinking…", useUnmergedTree = true).assertExists()
    }

    @Test
    fun anAgentsMessageShowsItsNameQuoteAndCardsAndOpensThem() {
        val opened = mutableListOf<String>()
        rule.setHappyContent {
            androidx.compose.runtime.CompositionLocalProvider(com.slopus.happy.ui.conversation.LocalNow provides { now }) {
                ChannelScreen(
                    view, me, MessagingFixtures.people,
                    ChannelScreenActions(
                        onOpenMessage = { opened += "message:$it" },
                        onOpenSpace = { opened += "space:${it.id}" },
                        onOpenArtifact = { opened += "artifact:${it.artifactId}" },
                    ),
                )
            }
        }
        fun inAnswer(tag: String) = rule.onNode(hasTestTag(tag) and hasAnyAncestor(hasTestTag(ChannelTags.message("m2"))), useUnmergedTree = true)
        rule.onNode(hasText("Happy for Ada Lovelace") and hasAnyAncestor(hasTestTag(ChannelTags.message("m2"))), useUnmergedTree = true).assertExists()
        inAnswer(MessageEmbedTags.REPLY).performClick()
        inAnswer(MessageEmbedTags.SPACE).performClick()
        inAnswer(com.slopus.happy.ui.conversation.ConversationRowTags.ARTIFACT_LINK).performClick()
        inAnswer(MessageEmbedTags.GENUI).assertExists()
        assertEquals(listOf("message:m1", "space:sp-1", "artifact:art-1"), opened)
        rule.onNode(hasTestTag(ConversationScreenTags.SCREEN), useUnmergedTree = true).assertExists()
        rule.onNode(hasTestTag(MessageTags.USER_AUTHOR) and hasText("Happy for Grace Hopper"), useUnmergedTree = true).assertExists()
    }

    @Test
    fun anAgentsBubbleQuoteAndCardsStandWhereTheSpecSays() {
        rule.setHappyContent {
            androidx.compose.runtime.CompositionLocalProvider(com.slopus.happy.ui.conversation.LocalNow provides { now }) {
                ChannelScreen(view, me, MessagingFixtures.people, ChannelScreenActions(onOpenSpace = {}, onOpenMessage = {}))
            }
        }
        fun inAnswer(tag: String) = rule.onNode(hasTestTag(tag) and hasAnyAncestor(hasTestTag(ChannelTags.message("m2"))), useUnmergedTree = true)
        val bubble = inAnswer(MessageTags.USER_BUBBLE).bounds
        assertDp("another's bubble starts after the face's lane", 48, bubble.left)
        val face = inAnswer(com.slopus.happy.ui.chat.PeerTags.FACE_SLOT).bounds
        assertDp("Happy's face is 28", 28, face.width)
        val quote = inAnswer(MessageEmbedTags.REPLY).bounds
        assertDp("the quote starts at the words' padding", 48 + 11, quote.left)
        assertDp("one 13/18 line", 18, quote.height)
        val space = inAnswer(MessageEmbedTags.SPACE).bounds
        assertDp("the Space card starts at the words'", 48 + 11, space.left)
        assertTrue("at most 340 wide", space.width.value <= 340.34f)
        val card = inAnswer(MessageEmbedTags.GENUI).bounds
        assertDp("the Gen UI card starts with the bubble", 48, card.left)
        assertDp("and runs to the row's far keyline", PHONE_WIDTH - 12, card.right)
        assertTrue("under the bubble", card.top >= bubble.bottom)
    }
}
