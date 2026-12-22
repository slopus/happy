package com.slopus.happy.ui.automata

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.isFocused
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.automata.AutomatonCanvasSource
import com.slopus.happy.chat.markdown.parseMarkdown
import com.slopus.happy.conversation.AgentInfo
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.conversation.TranscriptDisplay
import com.slopus.happy.shares.AutomatonInfo
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.conversation.AgentBubbleTags
import com.slopus.happy.ui.conversation.ConversationComposerTags
import com.slopus.happy.ui.conversation.ConversationScreen
import com.slopus.happy.ui.conversation.ConversationScreenActions
import com.slopus.happy.ui.conversation.ConversationScreenTags
import com.slopus.happy.ui.conversation.ForwardingShown
import com.slopus.happy.ui.messaging.ChannelTags
import com.slopus.happy.ui.messaging.ComposerAttached
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.stickers.LocalStickerArt
import com.slopus.happy.ui.stickers.LocalStickers
import com.slopus.happy.ui.stickers.StickerPanelTags
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import kotlin.math.abs

/** The conversation screen told its agent is an automaton's, an ordinary one, or not known yet. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class AutomatonScreenTest {
    private companion object { const val PIXEL_COPY = "robolectric.pixelCopyRenderMode" }

    @get:Rule
    val rule = createComposeRule()

    private val automaton = AutomatonInfo("au1", "Release Captain", "root", version = "v1")
    private val state = ConversationState(
        created = true, loaded = true, agent = AgentInfo("root", "w1", null, "Agent title", "idle", null, null, 1, 2, 0, 0),
        rows = listOf(ConversationRow.Text("m1:0", "On it", parseMarkdown("On it")), ConversationRow.Signature("m1:0:signed")),
        display = TranscriptDisplay.AutomatonReplies,
    )
    private var details = 0
    private val sent = mutableListOf<String>()

    private fun show(automatons: Boolean, deciding: Boolean = false, onDecide: (() -> Unit)? = null, bubbles: Boolean = false, forwarding: ForwardingShown? = null, stickers: com.slopus.happy.ui.stickers.StickersUi? = null) {
        rule.setHappyContent {
            androidx.compose.runtime.CompositionLocalProvider(LocalStickers provides stickers, LocalStickerArt provides stickers?.art) {
            val scope = rememberCoroutineScope()
            var canvas by remember { mutableStateOf(false) }
            val source = remember { AutomatonCanvasSource("au1", AutomataFixtures.Backend(1_000_000), null, scope) }
            val view = remember { CanvasView(scope) }
            ConversationScreen(
                if (automatons) state else state.copy(rows = state.rows.take(1), display = TranscriptDisplay.Full),
                remember { ConversationScreenActions(onDetails = { details++ }, onSend = { words, _ -> sent += words; true }) },
                automaton = if (automatons) AutomatonPane(automaton, source, view, canvas, { canvas = it }, CanvasActions()) else null,
                deciding = deciding,
                onDecide = onDecide,
                bubbles = bubbles,
                forwarding = forwarding,
            )
            }
        }
        rule.waitForIdle()
    }

    private fun count(tag: String) = rule.onAllNodesWithTag(tag, useUnmergedTree = true).fetchSemanticsNodes().size

    @Test fun anAutomatonsChatIsSignedAndLeadsToItsCanvas() {
        show(automatons = true)
        assertEquals(1, count(AutomatonChatTags.SIGNATURE))
        assertEquals(1, count(AutomatonToggleTags.TOGGLE))
        rule.onNodeWithTag(ConversationScreenTags.TITLE, useUnmergedTree = true).assertExists()
        rule.onNodeWithText("Message Release Captain", useUnmergedTree = true).assertExists()
        rule.onNodeWithTag(ConversationScreenTags.TITLE_BUTTON, useUnmergedTree = true).performClick()
        assertEquals(0, details)
        rule.onNodeWithTag(AutomatonToggleTags.CANVAS, useUnmergedTree = true).performClick()
        rule.waitForIdle()
        assertEquals(1, count(AutomatonCanvasTags.CANVAS))
        assertEquals("the composer goes with the chat", 0, count(ConversationComposerTags.INPUT))
        rule.onNodeWithTag(AutomatonToggleTags.CHAT, useUnmergedTree = true).performClick()
        rule.waitForIdle()
        assertEquals(0, count(AutomatonCanvasTags.CANVAS))
        assertEquals(1, count(ConversationComposerTags.INPUT))
    }

    @Test fun inBubblesItsRepliesAreSignedWhereTheyStart() {
        show(automatons = true, bubbles = true)
        assertEquals(1, count(AgentBubbleTags.WORDS))
        assertEquals("nothing of its work", 0, count(AgentBubbleTags.WORK))
        fun left(tag: String) = rule.onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot.left
        assertEquals(left(AgentBubbleTags.WORDS), left(AutomatonChatTags.SIGNATURE_FACE), 0.5f)
        rule.onNodeWithTag(AutomatonToggleTags.CANVAS, useUnmergedTree = true).performClick()
        rule.waitForIdle()
        assertEquals(1, count(AutomatonCanvasTags.CANVAS))
        assertEquals(0, count(AgentBubbleTags.WORDS))
    }

    /** What is drawn, which the nodes don't tell: the canvas once stayed on the screen over a chat back in its place. */
    @Test
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    fun backFromTheCanvasTheChatIsDrawnAsItWas() {
        // Drawn from the kept layers as a device draws; in software every layer is recorded anew, which hides a stale one.
        val mode = System.setProperty(PIXEL_COPY, "hardware")
        try { backFromTheCanvas() } finally { if (mode == null) System.clearProperty(PIXEL_COPY) else System.setProperty(PIXEL_COPY, mode) }
    }

    private fun backFromTheCanvas() {
        show(automatons = true, bubbles = true)
        // Under the bar, whose toggle moves.
        fun drawn() = rule.onNodeWithTag(ConversationScreenTags.SCREEN, useUnmergedTree = true).captureToImage().asAndroidBitmap().let { shot ->
            val top = shot.height / 5
            IntArray(shot.width * (shot.height - top)).also { shot.getPixels(it, 0, shot.width, 0, top, shot.width, shot.height - top) }
        }
        // Glass drawn again may round a colour one step off.
        fun IntArray.differs(other: IntArray) = indices.any { at -> listOf(16, 8, 0).any { abs((this[at] shr it and 0xff) - (other[at] shr it and 0xff)) > 2 } }
        val chat = drawn()
        rule.onNodeWithTag(AutomatonToggleTags.CANVAS, useUnmergedTree = true).performClick()
        rule.waitForIdle()
        assertTrue("the canvas covers it", chat.differs(drawn()))
        // A device draws the frames between, with both on the screen; a test draws only what it takes.
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag(AutomatonToggleTags.CHAT, useUnmergedTree = true).performClick()
        repeat(4) {
            rule.mainClock.advanceTimeBy(AutomatonPaneSpec.REVEAL_MILLIS / 5L)
            drawn()
        }
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        assertFalse("nothing of the canvas stays", chat.differs(drawn()))
    }

    @Test fun aForwardWaitsOverItsComposerAndGoesWithTheChatToTheCanvas() {
        val quote = ConversationRow.ReplyQuote("m-rel", "Grace Hopper", "The budget is ready.", "u-grace")
        show(automatons = true, bubbles = true, forwarding = ForwardingShown(ComposerAttached(ComposerAttached.Kind.Forward, quote), asks = 1))
        assertEquals(1, count(ChannelTags.FORWARDING))
        fun focused() = rule.onAllNodes(isFocused() and hasSetTextAction(), useUnmergedTree = true).fetchSemanticsNodes().size
        assertEquals("put there, it brings the keyboard", 1, focused())
        rule.onNodeWithTag(AutomatonToggleTags.CANVAS, useUnmergedTree = true).performClick()
        rule.waitForIdle()
        assertEquals("over the canvas nothing of the composer stays", 0, count(ChannelTags.FORWARDING))
        rule.onNodeWithTag(AutomatonToggleTags.CHAT, useUnmergedTree = true).performClick()
        rule.waitForIdle()
        assertEquals(1, count(ChannelTags.FORWARDING))
        assertEquals("but not again on the way back", 0, focused())
        rule.onNodeWithTag(ConversationComposerTags.PRIMARY, useUnmergedTree = true).performClick()
        rule.waitForIdle()
        assertEquals("it needs no words", listOf(""), sent)
    }

    /** Its composer takes stickers as an agent's does; they go with it as the canvas comes. */
    @Test fun itsComposerOffersStickersAndTheCanvasTakesThePanelAway() {
        val context = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.content.Context>()
        val stickers = ArrayList<String>()
        com.slopus.happy.stickers.EmojiKeyboard.get(context).choose(com.slopus.happy.stickers.PanelTab.Stickers)
        show(automatons = true, stickers = com.slopus.happy.ui.stickers.StickerFixtures.ui(context, onSend = { stickers += it.id }))
        rule.onNodeWithTag(StickerPanelTags.SMILEY).performClick()
        rule.onNodeWithTag(StickerPanelTags.sticker("recent", "s-wand")).performClick()
        rule.waitForIdle()
        assertEquals(listOf("s-wand"), stickers)
        assertEquals(1, count(StickerPanelTags.PANEL))
        rule.onNodeWithTag(AutomatonToggleTags.CANVAS, useUnmergedTree = true).performClick()
        rule.waitForIdle()
        assertEquals(0, count(StickerPanelTags.PANEL))
        rule.onNodeWithTag(AutomatonToggleTags.CHAT, useUnmergedTree = true).performClick()
        rule.waitForIdle()
        assertEquals("not again on the way back", 0, count(StickerPanelTags.PANEL))
        assertEquals(1, count(StickerPanelTags.SMILEY))
    }

    @Test fun turnedOffByAnOwnerItsComposerHasNone() {
        val context = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.content.Context>()
        var available by mutableStateOf(true)
        show(automatons = true, stickers = com.slopus.happy.ui.stickers.StickerFixtures.ui(context, available = { available }))
        rule.onNodeWithTag(StickerPanelTags.SMILEY).performClick()
        rule.waitForIdle()
        assertEquals(1, count(StickerPanelTags.PANEL))
        available = false
        rule.waitForIdle()
        assertEquals(0, count(StickerPanelTags.PANEL))
        assertEquals(0, count(StickerPanelTags.SMILEY))
        available = true
        rule.waitForIdle()
        assertEquals(1, count(StickerPanelTags.SMILEY))
        assertEquals("closed is closed", 0, count(StickerPanelTags.PANEL))
    }

    @Test fun anOrdinaryChatIsAsItWas() {
        show(automatons = false)
        assertEquals(0, count(AutomatonToggleTags.TOGGLE))
        assertEquals(0, count(AutomatonChatTags.SIGNATURE))
        assertEquals(1, count(ConversationComposerTags.INPUT))
        rule.onNodeWithTag(ConversationScreenTags.TITLE_BUTTON, useUnmergedTree = true).performClick()
        assertEquals(1, details)
    }

    @Test fun untilItIsKnownWhoseItIsNothingOfEitherShows() {
        show(automatons = false, deciding = true)
        assertEquals(1, count(ConversationScreenTags.LOADING))
        assertEquals(0, count(ConversationComposerTags.INPUT))
        assertEquals(0, count(ConversationScreenTags.LIST))
        assertEquals(0, count(AutomatonToggleTags.TOGGLE))
        rule.onNodeWithTag(ConversationScreenTags.TITLE_BUTTON, useUnmergedTree = true).performClick()
        assertEquals(0, details)
    }

    @Test fun withNoAnswerComingItSaysSoAndRetriesWithNothingOfEither() {
        var asks = 0
        show(automatons = false, deciding = true, onDecide = { asks++ })
        assertEquals(1, count(ConversationScreenTags.ERROR))
        assertEquals(0, count(ConversationScreenTags.LOADING))
        assertEquals(0, count(ConversationComposerTags.INPUT))
        assertEquals(0, count(ConversationScreenTags.LIST))
        assertEquals(0, count(AutomatonToggleTags.TOGGLE))
        rule.onNodeWithText("Retry", useUnmergedTree = true).performClick()
        assertEquals(1, asks)
        rule.onNodeWithTag(ConversationScreenTags.TITLE_BUTTON, useUnmergedTree = true).performClick()
        assertEquals(0, details)
    }
}
