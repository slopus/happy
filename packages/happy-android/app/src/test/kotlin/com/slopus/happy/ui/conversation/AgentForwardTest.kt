package com.slopus.happy.ui.conversation

import android.graphics.Bitmap
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.chat.markdown.parseMarkdown
import com.slopus.happy.conversation.AgentInfo
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.conversation.Delivery
import com.slopus.happy.conversation.MediaRef
import com.slopus.happy.conversation.SlashCommand
import com.slopus.happy.conversation.mediaItem
import com.slopus.happy.messaging.ForwardedFrom
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.messaging.ChannelTags
import com.slopus.happy.ui.messaging.ComposerAttached
import com.slopus.happy.ui.messaging.MessagingFixtures
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** A channel message forwarded to an agent: its bar over the agent's composer, and the message it becomes. */
internal object AgentForwardFixtures {
    private val agent = AgentInfo("a1", "w1", null, "Plan the launch", "idle", null, null, 1_755_300_000_000, 1_755_400_000_000, 0, 2)
    private val branch = ForwardedFrom("u-linus", createdAt = 1, channelId = "c-releases", messageId = "m-rel")
    val people = MessagingFixtures.people.values.toList()
    val channels = mapOf("c-releases" to "releases")

    private fun answer(id: String, text: String) = ConversationRow.Text(id, text, parseMarkdown(text))
    private fun mine(id: String, text: String) = ConversationRow.User("$id:user", id, text, parseMarkdown(text), emptyList(), Delivery.Sent, createdAt = MessagingFixtures.NOW)
    private val photo = MediaRef("u3", 1, MessagingFixtures.photo.mediaItem(), attachment = "d1")
    private const val CUT = "The release branch is cut. Three fixes are still open, and the notes need an owner."

    private const val TABLE = "The dates:\n\n| Store | Date |\n| --- | --- |\n| Play | Thursday |\n| App Store | Friday |"

    private val before = listOf(
        mine("u1", "Keep the launch checklist up to date."),
        answer("a1", "Done. Two items are open: the release notes and the store screenshots."),
    )
    /** One forwarded alone, then one with a comment over which the original stands. */
    val sent = before + listOf(
        mine("u2", "Dinner at eight?").copy(forwardedFrom = ForwardedFrom("u-grace", createdAt = 1)),
        mine("u3", "Can you add these to the checklist?").copy(forwardedFrom = branch, original = ConversationRow.Original(CUT, parseMarkdown(CUT))),
    )
    val withPhoto = before + mine("u3", "Use this one for the store.").copy(forwardedFrom = ForwardedFrom("u-grace", createdAt = 1), original = ConversationRow.Original("", emptyList(), listOf(photo)))

    /** A forwarded original with a table in it, its comment, and the agent's answer. */
    val withTable = before + mine("u3", "Is this still right?").copy(forwardedFrom = branch, original = ConversationRow.Original(TABLE, parseMarkdown(TABLE))) + answer("a2", "Yes. Both dates are current.")

    fun state(rows: List<ConversationRow> = before) = ConversationState(created = true, loaded = true, rows = rows.asReversed(), agent = agent)

    fun forwarding(asks: Int = 0, onCancel: () -> Unit = {}) = ForwardingShown(
        ComposerAttached(ComposerAttached.Kind.Forward, ConversationRow.ReplyQuote("m-rel", "Linus Torvalds", CUT, "u-linus")), asks = asks, onCancel = onCancel,
    )

    @Composable
    fun Screen(state: ConversationState, forwarding: ForwardingShown? = null, actions: ConversationScreenActions = ConversationScreenActions(), bubbles: Boolean = false) =
        ConversationScreen(state, actions, people = people, self = MessagingFixtures.ME, forwarding = forwarding, channelNames = channels, bubbles = bubbles)
}

@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class AgentForwardTest {
    @get:Rule val rule = createComposeRule()
    private val fixtures = AgentForwardFixtures

    private fun inMessage(id: String, tag: String) = rule.onNode(hasTestTag(tag) and hasAnyAncestor(hasTestTag("channel.message.$id")), useUnmergedTree = true)

    @Test
    fun theBarStandsOverTheAgentsComposerAndGoesWithWhatIsTyped() {
        val sent = mutableListOf<String>()
        val commands = mutableListOf<String>()
        var shown by mutableStateOf(true)
        rule.setHappyContent {
            fixtures.Screen(
                fixtures.state().copy(commands = listOf(SlashCommand("compact", false, "Summarize."))),
                if (shown) fixtures.forwarding(asks = 1) { shown = false } else null,
                ConversationScreenActions(onSend = { words, _ -> sent += words; true }, onCommand = { name, _ -> commands += name; true }),
            )
        }
        rule.waitForIdle()
        rule.node(ConversationComposerTags.INPUT).assertIsFocused()
        val bar = rule.node(ChannelTags.FORWARDING).bounds
        val pill = rule.node(ConversationComposerTags.PILL).bounds
        assertEquals("the composer's own edges", pill.left.value, bar.left.value, 0.5f)
        assertEquals(pill.right.value, bar.right.value, 0.5f)
        assertTrue("over the composer", bar.bottom <= pill.top)
        rule.onNode(hasText("Forwarding from Linus Torvalds") and hasAnyAncestor(hasTestTag(ChannelTags.FORWARDING)), useUnmergedTree = true).assertExists()
        rule.node(ConversationComposerTags.PRIMARY).performClick()
        rule.waitForIdle()
        assertEquals("with an empty composer", listOf(""), sent)
        rule.node(ConversationComposerTags.INPUT).performTextInput("/compact")
        rule.node(ConversationComposerTags.PRIMARY).performClick()
        rule.waitForIdle()
        assertEquals("a comment, never a command", listOf("", "/compact"), sent)
        assertEquals(emptyList<String>(), commands)
        rule.node(ChannelTags.FORWARD_CANCEL).performClick()
        rule.onAllNodesWithTag(ChannelTags.FORWARDING, useUnmergedTree = true).assertCountEquals(0)
    }

    @Test
    fun aSentForwardSaysWhoseItIsOverTheSendersOwnWords() = sentForward(bubbles = false)

    @Test
    fun aSentForwardSaysSoAmongTheAgentsBubblesToo() {
        sentForward(bubbles = true)
        val agent = rule.onAllNodesWithTag(AgentBubbleTags.WORDS, useUnmergedTree = true).assertCountEquals(1)[0].bounds
        val mine = inMessage("u3", com.slopus.happy.ui.chat.MessageTags.USER_BUBBLE).bounds
        assertTrue("the agent's at the start, the sender's at the end", agent.left < mine.left && agent.right < mine.right)
    }

    @Test
    fun aForwardedTableStaysInTheSendersBubble() {
        rule.setHappyContent { fixtures.Screen(fixtures.state(fixtures.withTable), bubbles = true) }
        val bubble = inMessage("u3", com.slopus.happy.ui.chat.MessageTags.USER_BUBBLE).bounds
        val original = inMessage("u3", MessageEmbedTags.ORIGINAL).bounds
        assertTrue("inside it", original.left >= bubble.left && original.right <= bubble.right && original.bottom < bubble.bottom)
        rule.onNode(hasText("Is this still right?") and hasAnyAncestor(hasTestTag("channel.message.u3")), useUnmergedTree = true).assertExists()
    }

    private fun sentForward(bubbles: Boolean) {
        val opened = mutableListOf<String?>()
        rule.setHappyContent { fixtures.Screen(fixtures.state(fixtures.sent), bubbles = bubbles, actions = ConversationScreenActions(onOpenForwarded = { opened += it.messageId })) }
        inMessage("u2", MessageEmbedTags.FORWARDED).assertTextEquals("Forwarded from Grace Hopper")
        rule.onAllNodesWithTag(MessageEmbedTags.ORIGINAL, useUnmergedTree = true).assertCountEquals(1)
        val original = inMessage("u3", MessageEmbedTags.ORIGINAL).bounds
        val line = inMessage("u3", MessageEmbedTags.FORWARDED).assertTextEquals("Forwarded from Linus Torvalds in #releases").bounds
        assertEquals("10 in from its bar", 10f, (line.left - original.left).value, 0.5f)
        val bubble = inMessage("u3", com.slopus.happy.ui.chat.MessageTags.USER_BUBBLE).bounds
        assertTrue("the sender's words under it", original.bottom.value < bubble.bottom.value - 20)
        inMessage("u3", MessageEmbedTags.FORWARDED).performClick()
        assertEquals(listOf<String?>("m-rel"), opened)
    }
}

/** The agent's side of a forward as pictures, with `HAPPY_SHOTS_DIR` set. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AgentForwardShots {
    @get:Rule val rule = createComposeRule()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)
    private val fixtures = AgentForwardFixtures

    private fun shot(name: String, dark: Boolean = false, content: @Composable () -> Unit) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        rule.setHappyContent(dark) { CompositionLocalProvider(LocalNow provides { MessagingFixtures.NOW }, content = content) }
        repeat(20) { rule.waitForIdle(); rule.mainClock.advanceTimeBy(100); Thread.sleep(40); org.robolectric.shadows.ShadowLooper.idleMainLooper() }
        File(dir, "$name${if (dark) "-dark" else ""}.png").outputStream().use { rule.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private val photo = ConversationScreenActions(loadMedia = { MessagingFixtures.media(MessagingFixtures.photos).thumbnail(MessagingFixtures.photo)!! })

    @Test fun bar() = shot("forward-agent-bar") { fixtures.Screen(fixtures.state(), fixtures.forwarding()) }
    @Test fun barDark() = shot("forward-agent-bar", dark = true) { fixtures.Screen(fixtures.state(), fixtures.forwarding()) }
    @Test @Config(qualifiers = PHONE, fontScale = 2f) fun barLarge() = shot("forward-agent-bar-large-text") { fixtures.Screen(fixtures.state(), fixtures.forwarding()) }
    @Test fun sent() = shot("forward-agent-sent") { fixtures.Screen(fixtures.state(fixtures.sent)) }
    @Test fun sentDark() = shot("forward-agent-sent", dark = true) { fixtures.Screen(fixtures.state(fixtures.sent)) }
    @Test fun sentBubbles() = shot("forward-agent-sent-bubbles") { fixtures.Screen(fixtures.state(fixtures.sent), bubbles = true) }
    @Test fun sentBubblesDark() = shot("forward-agent-sent-bubbles", dark = true) { fixtures.Screen(fixtures.state(fixtures.sent), bubbles = true) }
    @Test fun barBubbles() = shot("forward-agent-bar-bubbles") { fixtures.Screen(fixtures.state(), fixtures.forwarding(), bubbles = true) }
    @Test fun sentTableBubbles() = shot("forward-agent-table-bubbles") { fixtures.Screen(fixtures.state(fixtures.withTable), bubbles = true) }
    @Test fun sentPhotoBubbles() = shot("forward-agent-sent-photo-bubbles") { fixtures.Screen(fixtures.state(fixtures.withPhoto), actions = photo, bubbles = true) }
    @Test fun sentPhoto() = shot("forward-agent-sent-photo") { fixtures.Screen(fixtures.state(fixtures.withPhoto), actions = photo) }
}
