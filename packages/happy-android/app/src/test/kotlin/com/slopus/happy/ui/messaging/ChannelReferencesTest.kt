package com.slopus.happy.ui.messaging

import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.HappyUrl
import com.slopus.happy.artifacts.ArtifactSummary
import com.slopus.happy.chat.markdown.MarkdownBlock
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.messaging.ChannelMessage
import com.slopus.happy.references.References
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.chat.MessageTags
import com.slopus.happy.ui.chat.PeerSpec
import com.slopus.happy.ui.conversation.ConversationRowTags
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * A channel's messages read their Happy references as an agent chat's do
 * (desktop's HappyMessagingView `references`): a `<happy-artifact id/>` tag
 * is the artifact's live title, never the tag, and the first artifact a
 * message names closes its bubble as desktop's artifact card (PeerSpec's
 * link card: at most 340 wide, padded 8, its 40 square), which opens it.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ChannelReferencesTest {
    @get:Rule val rule = createComposeRule()

    private val id = "j4ukyc8hqtgxcmek239z8zjk"
    private val tag = "<happy-artifact id=\"$id\"/>"
    private val read = References(
        artifacts = mapOf(id to References.Artifact.Active("Q1 launch plan", "markdown", 3)),
        summaries = mapOf(id to ArtifactSummary(id, "markdown", "Q1 launch plan", 3, null, createdAt = 0, updatedAt = 0, summary = "Dates and owners.")),
        users = MessagingFixtures.people.mapValues { it.value.name },
    )
    private val references = ChannelReferences(read) { _: HappyUrl -> true }

    private fun view(vararg texts: String) = MessagingFixtures.general.copy(
        messages = texts.mapIndexed { index, text ->
            ChannelMessage("r$index", "c-general", index + 1L, "u-grace", text, createdAt = MessagingFixtures.NOW - (10 - index) * 60_000L, version = "1")
        },
        pending = emptyList(),
        dividerSeq = null,
    )

    private fun rows(view: com.slopus.happy.messaging.ChannelView, references: ChannelReferences? = this.references) =
        channelRows(view, MessagingFixtures.ME, { MessagingFixtures.people[it]?.name.orEmpty() }, references = references).rows.filterIsInstance<ConversationRow.User>()

    private fun words(row: ConversationRow.User) = row.blocks.filterIsInstance<MarkdownBlock.Text>().joinToString("") { block -> block.content.joinToString("") { it.text } }

    @Test
    fun anArtifactTagReadsAsItsTitleAndClosesItsBubbleWithItsCard() {
        val row = rows(view("Here's the plan: $tag")).single()
        assertEquals("Here's the plan: Q1 launch plan", words(row))
        assertFalse("never the raw tag", words(row).contains("<happy-"))
        assertEquals("what is copied names it", "Here's the plan: Q1 launch plan", row.text)
        val card = row.artifact!!
        assertEquals(id, card.artifactId)
        assertEquals("Q1 launch plan", card.title)
        assertEquals("a tag without a version follows the latest", 3, card.version)
        assertEquals("latest", card.shows)
        assertEquals("Dates and owners.", card.preview?.summary)
    }

    @Test
    fun aMarkdownLinkOrABareWebLinkToAnArtifactHereIsCardedButNotOneInCodeOrAnotherServers() {
        assertEquals(id, rows(view("See [the plan](happy://artifacts/$id)")).single().artifact?.artifactId)
        assertEquals(id, rows(view("See https://acme.happybases.com/artifacts/$id please")).single().artifact?.artifactId)
        assertNull("in code it is code", rows(view("`$tag`")).single().artifact)
        val elsewhere = ChannelReferences(read) { _: HappyUrl -> false }
        assertNull("another server's link names nothing here", rows(view("https://other.happybases.com/artifacts/$id"), elsewhere).single().artifact)
        assertNull("not read yet: no card", rows(view("<happy-artifact id=\"unread\"/>")).single().artifact)
    }

    @Test
    fun withoutReferencesTheWordsAreAsWritten() {
        val row = rows(view("Plan: $tag"), references = null).single()
        assertTrue(row.text.contains(tag))
        assertNull(row.artifact)
    }

    @Test
    fun theCardSitsInTheBubbleUnderTheWordsAndOpensTheArtifact() {
        val opened = mutableListOf<ConversationRow.Artifact>()
        rule.setHappyContent {
            ChannelScreen(view("Here's the plan: $tag"), MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions(onOpenArtifact = { opened += it }), references = references)
        }
        rule.onNodeWithText("Here's the plan: Q1 launch plan", substring = true, useUnmergedTree = true).assertExists()
        val inBubble = hasTestTag(ConversationRowTags.ARTIFACT_LINK) and hasAnyAncestor(hasTestTag(MessageTags.USER_BUBBLE))
        val card = rule.onNode(inBubble, useUnmergedTree = true)
        card.assertExists()
        val bounds = card.bounds
        assertTrue("at most 340 wide", bounds.width.value <= PeerSpec.linkCardWidth.value + 0.5f)
        assertDp("the 40 square and 8 above and below it", PeerSpec.linkCardThumb + PeerSpec.linkCardPadding * 2, bounds.height)
        rule.onNodeWithText("Dates and owners.", useUnmergedTree = true).assertExists()
        card.performClick()
        assertEquals(listOf(id), opened.map { it.artifactId })
    }
}
