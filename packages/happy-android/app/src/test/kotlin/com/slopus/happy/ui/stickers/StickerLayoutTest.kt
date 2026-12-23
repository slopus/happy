package com.slopus.happy.ui.stickers

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.click
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.performTouchInput
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.messaging.ChannelView
import com.slopus.happy.stickers.EmojiKeyboard
import com.slopus.happy.stickers.PanelTab
import com.slopus.happy.stickers.StickerLibrary
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.chat.MessageLiftTags
import com.slopus.happy.ui.conversation.ConversationComposerTags
import com.slopus.happy.ui.conversation.MessageEmbedTags
import com.slopus.happy.ui.messaging.ChannelScreen
import com.slopus.happy.ui.messaging.ChannelScreenActions
import com.slopus.happy.ui.messaging.ChannelTags
import com.slopus.happy.ui.setHappyContent
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Stickers in a chat: [StickerBubble], [StickerPanel], [StickerOffersDock], [StickerPackPage], and nothing of them without the server's. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
// The emoji offered are those the font draws, which only the real graphics know.
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class StickerLayoutTest {
    @get:Rule val rule = createComposeRule()
    private val context get() = ApplicationProvider.getApplicationContext<android.content.Context>()
    private val sent = ArrayList<String>()
    private var openedPack: String? = null
    private var assistant = 0

    private fun channel(on: Boolean = true, library: StickerLibrary? = StickerFixtures.library, view: ChannelView = StickerFixtures.channel, tab: PanelTab = PanelTab.Stickers, draft: String? = null, onDraft: (String) -> Unit = {}) {
        EmojiKeyboard.get(context).choose(tab)
        rule.setHappyContent {
            val ui = StickerFixtures.ui(context, { library }, onSend = { sent += it.id }, onOpenPack = { openedPack = it }, onOpenAssistant = { assistant++ })
            CompositionLocalProvider(LocalStickers provides if (on) ui else null, LocalStickerArt provides ui.art) {
                ChannelScreen(view, StickerFixtures.ME, StickerFixtures.people, ChannelScreenActions(), draftText = draft, onDraftChange = onDraft, onAddAttachments = {}, channelNames = StickerFixtures.channelNames)
            }
        }
    }

    private fun density() = rule.density.density
    private fun bounds(description: String) = rule.onNodeWithContentDescription(description, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot

    @Test fun aStickerStandsAloneAt180OnItsAuthorsSide() {
        channel()
        val own = bounds("Sticker, A monkey covering its ears")
        val root = rule.onNodeWithTag(ChannelTags.message("m5"), useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
        assertEquals(180f, own.width / density(), 0.6f)
        assertEquals(180f, own.height / density(), 0.6f)
        assertEquals("ends 12 in as every own bubble", 12f, (root.right - own.right) / density(), 0.6f)
        val theirs = bounds("Sticker, A robot waving hello")
        assertEquals("starts 48 in, after the face's lane", 48f, theirs.left / density(), 0.6f)
    }

    @Test fun turnedOffNothingIsOfferedAndWhatWasSentStillDraws() {
        channel(on = false, draft = "👋")
        rule.onAllNodesWithTag(StickerPanelTags.SMILEY).assertCountEquals(0)
        rule.onAllNodesWithTag(StickerPanelTags.OFFERS).assertCountEquals(0)
        assertEquals(180f, bounds("Sticker, A monkey covering its ears").width / density(), 0.6f)
        assertEquals(180f, bounds("Sticker, A robot waving hello").width / density(), 0.6f)
        rule.onNodeWithContentDescription("Sticker, A monkey covering its ears", useUnmergedTree = true).performTouchInput { longClick() }
        rule.onNodeWithTag(ChannelTags.MENU_DELETE).assertExists()
        rule.onAllNodesWithTag(StickerTags.MENU_VIEW_PACK).assertCountEquals(0)
    }

    private var available by mutableStateOf(true)

    /** Where the server's owners turned stickers off and on: [page] is any chat with a composer. */
    private fun switched(tab: PanelTab = PanelTab.Stickers, page: @androidx.compose.runtime.Composable () -> Unit) {
        EmojiKeyboard.get(context).choose(tab)
        rule.setHappyContent {
            val ui = androidx.compose.runtime.remember {
                StickerFixtures.ui(context, { if (available) StickerFixtures.library else StickerLibrary() }, onSend = { sent += it.id }, onOpenPack = { openedPack = it }, available = { available })
            }
            CompositionLocalProvider(LocalStickers provides ui, LocalStickerArt provides ui.art) { page() }
        }
        rule.waitForIdle()
    }

    private fun gone(tag: String) = rule.onAllNodesWithTag(tag).assertCountEquals(0)
    private fun pill() = rule.onNodeWithTag(ConversationComposerTags.PILL).fetchSemanticsNode().boundsInRoot

    private fun closesAndComesBack() {
        val rest = pill()
        rule.onNodeWithTag(StickerPanelTags.SMILEY).performClick()
        rule.waitForIdle()
        rule.onNodeWithTag(StickerPanelTags.PANEL).assertExists()
        val lifted = pill()
        rule.mainClock.autoAdvance = false
        available = false
        // As Back closes it: on its way down it holds what it showed, and the composer only ever goes down with it.
        var last = lifted.bottom
        var between = 0
        repeat(40) {
            rule.mainClock.advanceTimeByFrame()
            val bottom = pill().bottom
            org.junit.Assert.assertTrue("up from $last to $bottom", bottom >= last - 0.5f)
            if (rule.onAllNodesWithTag(StickerPanelTags.PANEL).fetchSemanticsNodes().isNotEmpty()) {
                between++
                gone(StickerPanelTags.EMPTY)
                gone(StickerPanelTags.LOADING)
                rule.onNodeWithTag(StickerPanelTags.STICKERS).assertExists()
            }
            last = bottom
        }
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        org.junit.Assert.assertTrue("it went in $between frames", between in 5..38)
        gone(StickerPanelTags.PANEL)
        gone(StickerPanelTags.SMILEY)
        assertEquals(rest, pill())
        rule.onNodeWithText("half a thought", useUnmergedTree = true).assertExists()
        available = true
        rule.waitForIdle()
        rule.onNodeWithTag(StickerPanelTags.SMILEY).assertExists()
        gone(StickerPanelTags.PANEL)
        assertEquals("the composer stands where it did", rest, pill())
        rule.onNodeWithText("half a thought", useUnmergedTree = true).assertExists()
    }

    @Test fun turnedOffByAnOwnerTheChannelsPanelClosesAndTheDraftStays() {
        switched { ChannelScreen(StickerFixtures.channel, StickerFixtures.ME, StickerFixtures.people, ChannelScreenActions(), draftText = "half a thought", onAddAttachments = {}) }
        closesAndComesBack()
    }

    @Test fun turnedOffByAnOwnerAnAgentsPanelClosesAndTheDraftStays() {
        val state = com.slopus.happy.conversation.ConversationState(created = true, loaded = true, draft = "half a thought")
        switched { com.slopus.happy.ui.conversation.ConversationScreen(state, com.slopus.happy.ui.conversation.ConversationScreenActions()) }
        closesAndComesBack()
    }

    @Test fun turnedOffWhileItsSearchIsTypedInThePanelGoesToo() {
        switched { ChannelScreen(StickerFixtures.channel, StickerFixtures.ME, StickerFixtures.people, ChannelScreenActions(), draftText = "half a thought", onAddAttachments = {}) }
        rule.onNodeWithTag(StickerPanelTags.SMILEY).performClick()
        rule.onNodeWithTag(StickerPanelTags.SEARCH).performTextInput("robot")
        rule.waitForIdle()
        available = false
        rule.waitForIdle()
        gone(StickerPanelTags.PANEL)
        gone(StickerPanelTags.SEARCH)
        rule.onNodeWithText("half a thought", useUnmergedTree = true).assertExists()
    }

    @Test fun withNoneToSendNothingIsOfferedButAPackIsStillOpened() {
        available = false
        switched { ChannelScreen(StickerFixtures.channel, StickerFixtures.ME, StickerFixtures.people, ChannelScreenActions(), draftText = "👋", onAddAttachments = {}) }
        gone(StickerPanelTags.SMILEY)
        gone(StickerPanelTags.OFFERS)
        assertEquals(180f, bounds("Sticker, A monkey covering its ears").width / density(), 0.6f)
        rule.onNodeWithContentDescription("Sticker, A monkey covering its ears", useUnmergedTree = true).performTouchInput { longClick() }
        rule.onNodeWithTag(StickerTags.MENU_VIEW_PACK).performClick()
        rule.waitForIdle()
        assertEquals("p-happy", openedPack)
        available = true
        rule.waitForIdle()
        rule.onNodeWithTag(StickerPanelTags.SMILEY).assertExists()
        rule.onNodeWithTag(StickerPanelTags.OFFERS).assertExists()
    }

    /** An agent's chat, its own sticker (an item of a tool's media) and the member's. */
    @Test fun turnedOffAnAgentsChatStillDrawsBoth() {
        val scope = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.SupervisorJob() + kotlinx.coroutines.Dispatchers.Default)
        try {
            val conversation = com.slopus.happy.conversation.Conversation(
                api = com.slopus.happy.conversation.ConversationApi(StickerFixtures.agent()),
                signals = kotlinx.coroutines.flow.MutableSharedFlow<com.slopus.happy.conversation.ConversationSignal>(), scope = scope, agentId = "a1", knownTitle = "Release day",
            )
            conversation.start()
            val state = kotlinx.coroutines.runBlocking { kotlinx.coroutines.withTimeout(20_000) { conversation.state.first { it.loaded } } }
            rule.setHappyContent {
                CompositionLocalProvider(LocalStickers provides null, LocalStickerArt provides StickerFixtures.art(context)) {
                    com.slopus.happy.ui.conversation.ConversationScreen(state, com.slopus.happy.ui.conversation.ConversationScreenActions(loadMedia = StickerFixtures.media(context)), bubbles = true)
                }
            }
            rule.waitForIdle()
            rule.onAllNodesWithTag(StickerTags.MESSAGE, useUnmergedTree = true).assertCountEquals(2)
            rule.onAllNodesWithTag(StickerPanelTags.SMILEY).assertCountEquals(0)
        } finally {
            scope.cancel()
        }
    }

    @Test fun aHeldStickerOffersItsPackAndNoWords() {
        channel()
        rule.onNodeWithContentDescription("Sticker, A monkey covering its ears", useUnmergedTree = true).performTouchInput { longClick() }
        rule.onNodeWithTag(StickerTags.MENU_VIEW_PACK).assertExists()
        rule.onNodeWithTag(ChannelTags.MENU_DELETE).assertExists()
        rule.onAllNodesWithTag(MessageLiftTags.COPY).assertCountEquals(0)
        rule.onAllNodesWithTag(MessageLiftTags.SELECT).assertCountEquals(0)
        rule.onAllNodesWithTag(ChannelTags.MENU_EDIT).assertCountEquals(0)
        rule.onNodeWithTag(StickerTags.MENU_VIEW_PACK).performClick()
        rule.waitForIdle()
        assertEquals("p-happy", openedPack)
    }

    @Test fun aQuotedStickerReadsAsOneNotItsDescription() {
        channel()
        rule.onNodeWithContentDescription("Replying to Grace Hopper: ✨ Sticker", useUnmergedTree = true).assertExists()
    }

    private fun inMessage(id: String, tag: String) = rule.onNode(androidx.compose.ui.test.hasTestTag(tag) and androidx.compose.ui.test.hasAnyAncestor(androidx.compose.ui.test.hasTestTag(ChannelTags.message(id))), useUnmergedTree = true)

    /** What a sticker answers, and whose it was, stand in the pill over it, inside no bubble. */
    @Test fun aStickerSaysWhatItAnswersAndWhoseItWas() {
        channel(view = StickerFixtures.replies)
        val quote = inMessage("m7", MessageEmbedTags.REPLY)
        quote.assertExists()
        assertEquals("the sticker it answers stands small", 28f, inMessage("m7", MessageEmbedTags.REPLY_PICTURE).fetchSemanticsNode().boundsInRoot.width / density(), 0.6f)
        val sticker = inMessage("m7", StickerTags.MESSAGE).fetchSemanticsNode().boundsInRoot
        assertEquals("4 in the pill, which is 4 over it", 8f, (sticker.top - quote.fetchSemanticsNode().boundsInRoot.bottom) / density(), 1f)
        for (id in listOf("m8", "m9")) {
            inMessage(id, MessageEmbedTags.FORWARDED).assertExists()
            assertEquals(180f, inMessage(id, StickerTags.MESSAGE).fetchSemanticsNode().boundsInRoot.width / density(), 0.6f)
        }
        rule.onNodeWithText("Forwarded from Grace Hopper in #releases", substring = true, useUnmergedTree = true).assertExists()
        rule.onAllNodesWithTag(MessageEmbedTags.FORWARDED, useUnmergedTree = true).assertCountEquals(2)
    }

    /** No sticker goes with a forward: the panel is emoji alone, and the tab used last is kept. */
    @Test fun withAForwardWaitingNoStickerIsOffered() {
        var view by mutableStateOf(StickerFixtures.channel.copy(forward = StickerFixtures.forward))
        EmojiKeyboard.get(context).choose(PanelTab.Stickers)
        rule.setHappyContent {
            val ui = StickerFixtures.ui(context, onSend = { sent += it.id })
            CompositionLocalProvider(LocalStickers provides ui, LocalStickerArt provides ui.art) {
                ChannelScreen(view, StickerFixtures.ME, StickerFixtures.people, ChannelScreenActions(onReply = {}), draftText = "👋", onAddAttachments = {})
            }
        }
        rule.onNodeWithTag(ChannelTags.FORWARDING).assertExists()
        rule.onNodeWithText("✨ Sticker", useUnmergedTree = true).assertExists()
        rule.onAllNodesWithTag(StickerPanelTags.OFFERS).assertCountEquals(0)
        rule.onNodeWithTag(StickerPanelTags.SMILEY).performClick()
        rule.waitUntil(20_000) { rule.onAllNodesWithTag(StickerPanelTags.EMOJI).fetchSemanticsNodes().isNotEmpty() }
        rule.onAllNodesWithTag(StickerPanelTags.TABS).assertCountEquals(0)
        rule.onAllNodesWithTag(StickerPanelTags.STICKERS).assertCountEquals(0)
        view = StickerFixtures.channel.copy(replyToId = "m2")
        rule.waitForIdle()
        rule.onNodeWithTag(ChannelTags.REPLYING).assertExists()
        rule.onNodeWithTag(StickerPanelTags.OFFERS).assertExists()
        rule.onNodeWithTag(StickerPanelTags.STICKERS).assertExists()
        rule.onNodeWithTag(StickerPanelTags.sticker("recent", "s-wand")).performTouchInput { click() }
        rule.waitForIdle()
        assertEquals("a reply can be a sticker", listOf("s-wand"), sent)
    }

    private fun chat(on: Boolean = true, forwarding: com.slopus.happy.ui.conversation.ForwardingShown? = null, check: () -> Unit) {
        val scope = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.SupervisorJob() + kotlinx.coroutines.Dispatchers.Default)
        try {
            val conversation = com.slopus.happy.conversation.Conversation(
                api = com.slopus.happy.conversation.ConversationApi(StickerFixtures.agent(forwards = true)),
                signals = kotlinx.coroutines.flow.MutableSharedFlow<com.slopus.happy.conversation.ConversationSignal>(), scope = scope, agentId = "a1", knownTitle = "Release day",
            )
            conversation.start()
            val state = kotlinx.coroutines.runBlocking { kotlinx.coroutines.withTimeout(20_000) { conversation.state.first { it.loaded } } }
            EmojiKeyboard.get(context).choose(PanelTab.Stickers)
            rule.setHappyContent {
                val ui = StickerFixtures.ui(context, onSend = { sent += it.id }, onOpenPack = { openedPack = it })
                CompositionLocalProvider(LocalStickers provides if (on) ui else null, LocalStickerArt provides ui.art) {
                    com.slopus.happy.ui.conversation.ConversationScreen(
                        state, com.slopus.happy.ui.conversation.ConversationScreenActions(loadMedia = StickerFixtures.media(context)), bubbles = true,
                        people = StickerFixtures.people.values.toList(), self = StickerFixtures.ME, channelNames = StickerFixtures.channelNames, forwarding = forwarding,
                    )
                }
            }
            rule.waitForIdle()
            check()
        } finally {
            scope.cancel()
        }
    }

    /** Forwarded to an agent: alone it stands alone, and with a comment in its bubble, at its size and held as the message. */
    @Test fun aStickerForwardedToAnAgentIsStillOne() = chat {
        inMessage("u2", MessageEmbedTags.FORWARDED).assertExists()
        inMessage("u2", StickerTags.TIME).assertExists()
        inMessage("u3", MessageEmbedTags.ORIGINAL).assertExists()
        inMessage("u3", StickerTags.TIME).assertDoesNotExist()
        for (id in listOf("u2", "u3")) assertEquals(180f, inMessage(id, StickerTags.MESSAGE).fetchSemanticsNode().boundsInRoot.width / density(), 0.6f)
        inMessage("u3", StickerTags.MESSAGE).performTouchInput { longClick() }
        rule.onNodeWithTag(MessageLiftTags.COPY).assertExists()
        rule.onNodeWithTag(StickerTags.MENU_VIEW_PACK).performClick()
        rule.waitForIdle()
        assertEquals("p-happy", openedPack)
    }

    @Test fun turnedOffAForwardedStickerStillDraws() = chat(on = false) {
        for (id in listOf("u2", "u3")) inMessage(id, StickerTags.MESSAGE).assertExists()
    }

    @Test fun overAnAgentsComposerAForwardTakesThePanelsStickersAway() = chat(forwarding = StickerFixtures.forwarding()) {
        rule.onNodeWithText("✨ Sticker", useUnmergedTree = true).assertExists()
        rule.onNodeWithTag(ConversationComposerTags.INPUT).performTextInput("👋")
        rule.waitForIdle()
        rule.onAllNodesWithTag(StickerPanelTags.OFFERS).assertCountEquals(0)
        rule.onNodeWithTag(StickerPanelTags.SMILEY).performClick()
        rule.waitUntil(20_000) { rule.onAllNodesWithTag(StickerPanelTags.EMOJI).fetchSemanticsNodes().isNotEmpty() }
        rule.onAllNodesWithTag(StickerPanelTags.TABS).assertCountEquals(0)
    }

    @Test fun oneTapInThePanelSendsAndKeepsTheDraft() {
        var draft by mutableStateOf("half a thought")
        channel(draft = draft, onDraft = { draft = it })
        rule.onNodeWithTag(StickerPanelTags.SMILEY).performClick()
        rule.onNodeWithTag(StickerPanelTags.sticker("recent", "s-wand")).performTouchInput { click() }
        rule.waitForIdle()
        assertEquals(listOf("s-wand"), sent)
        assertEquals("half a thought", draft)
    }

    @Test fun thePanelLiftsTheComposerAndTheSmileyIsAKeyboard() {
        channel()
        val before = rule.onNodeWithTag(ConversationComposerTags.PILL).fetchSemanticsNode().boundsInRoot
        rule.onNodeWithTag(StickerPanelTags.SMILEY).performClick()
        rule.waitForIdle()
        val panel = rule.onNodeWithTag(StickerPanelTags.PANEL).fetchSemanticsNode().boundsInRoot
        val after = rule.onNodeWithTag(ConversationComposerTags.PILL).fetchSemanticsNode().boundsInRoot
        assertEquals(290f, (before.bottom - after.bottom) / density(), 1f)
        assertEquals("the composer rests 8 over the panel", 8f, (panel.top - after.bottom) / density(), 1f)
        rule.onNodeWithContentDescription("Keyboard").assertExists()
    }

    /** While a forward waits the panel is emoji alone, and the tab chosen is still chosen after. */
    @Test fun aForwardsEmojiAreNoChoice() {
        var view by mutableStateOf(StickerFixtures.channel.copy(forward = StickerFixtures.forward))
        switched { ChannelScreen(view, StickerFixtures.ME, StickerFixtures.people, ChannelScreenActions(onDropForward = { view = view.copy(forward = null) }), onAddAttachments = {}) }
        rule.onNodeWithTag(StickerPanelTags.SMILEY).performClick()
        rule.waitForIdle()
        gone(StickerPanelTags.STICKERS)
        assertEquals(PanelTab.Stickers, EmojiKeyboard.get(context).state.value.tab)
        // Dropped where it stands, over the open panel.
        rule.onNodeWithTag(ChannelTags.FORWARD_CANCEL).performTouchInput { click() }
        rule.waitForIdle()
        rule.onAllNodesWithTag(ChannelTags.FORWARDING).assertCountEquals(0)
        rule.onNodeWithTag(StickerPanelTags.STICKERS).assertExists()
    }

    /** As over an agent's composer, by the fixture's own wiring. */
    @Test fun aForwardOverAnAgentsComposerIsDroppedWithThePanelUp() {
        var waiting by mutableStateOf(true)
        val state = com.slopus.happy.conversation.ConversationState(created = true, loaded = true)
        switched {
            com.slopus.happy.ui.conversation.ConversationScreen(
                state, com.slopus.happy.ui.conversation.ConversationScreenActions(), forwarding = if (waiting) StickerFixtures.forwarding { waiting = false } else null,
            )
        }
        rule.onNodeWithTag(StickerPanelTags.SMILEY).performClick()
        rule.waitForIdle()
        rule.onNodeWithTag(ChannelTags.FORWARD_CANCEL).performTouchInput { click() }
        rule.waitForIdle()
        rule.onAllNodesWithTag(ChannelTags.FORWARDING).assertCountEquals(0)
        rule.onNodeWithTag(StickerPanelTags.STICKERS).assertExists()
    }

    /** The smiley stands where it does, whole, on every frame as the words go to a second line and back, and as the card opens. */
    @Test fun theSmileyKeepsItsPlaceBesideOneLineAndMore() {
        channel()
        fun smiley() = rule.onNodeWithTag(StickerPanelTags.SMILEY).fetchSemanticsNode().boundsInRoot
        val place = smiley()
        assertEquals(40f, place.width / density(), 0.6f)
        fun heldWhile(act: () -> Unit) {
            val before = pill()
            rule.mainClock.autoAdvance = false
            act()
            repeat(40) {
                rule.mainClock.advanceTimeByFrame()
                assertEquals("frame $it", place, smiley())
                assertEquals(before.bottom, pill().bottom)
            }
            rule.mainClock.autoAdvance = true
            rule.waitForIdle()
            org.junit.Assert.assertNotEquals("the pill changed", before.height, pill().height)
        }
        heldWhile { rule.onNodeWithTag(ConversationComposerTags.INPUT).performTextInput("one") }
        heldWhile { rule.onNodeWithTag(ConversationComposerTags.INPUT).performTextInput("\ntwo") }
        heldWhile { rule.onNodeWithTag(ConversationComposerTags.INPUT).performTextInput("\nthree\nfour") }
        heldWhile { rule.onNodeWithTag(ConversationComposerTags.INPUT).performTextReplacement("one") }
    }

    @Test fun searchFindsByWordAndEmoji() {
        channel()
        rule.onNodeWithTag(StickerPanelTags.SMILEY).performClick()
        rule.onNodeWithTag(StickerPanelTags.SEARCH).performTextInput("🔒")
        rule.waitForIdle()
        rule.onNodeWithTag(StickerPanelTags.sticker("found", "s-lock")).assertExists()
        rule.onAllNodesWithTag(StickerPanelTags.STRIP).assertCountEquals(0)
        rule.onNodeWithTag(StickerPanelTags.SEARCH).performTextReplacement("zzz")
        rule.waitForIdle()
        rule.onNodeWithText("No stickers found").assertExists()
    }

    @Test fun withNothingToShowThePanelSaysWhoMakesThem() {
        channel(library = StickerLibrary())
        rule.onNodeWithTag(StickerPanelTags.SMILEY).performClick()
        rule.onAllNodesWithTag(StickerPanelTags.SEARCH).assertCountEquals(0)
        rule.onAllNodesWithTag(StickerPanelTags.STRIP).assertCountEquals(0)
        rule.onNodeWithText("Happy makes and adds stickers").performClick()
        rule.waitForIdle()
        assertEquals(1, assistant)
    }

    @Test fun anEmojiGoesInAtTheCaretAndBackspaceTakesIt() {
        var draft: String? = null
        channel(tab = PanelTab.Emoji, onDraft = { draft = it })
        rule.onNodeWithTag(StickerPanelTags.SMILEY).performClick()
        rule.waitUntil(10_000) { rule.onAllNodesWithTag(StickerPanelTags.emoji("😃")).fetchSemanticsNodes().isNotEmpty() }
        rule.onAllNodesWithTag(StickerPanelTags.emoji("😃"))[0].performClick()
        rule.waitForIdle()
        assertEquals("😃", draft)
        rule.onNodeWithTag(StickerPanelTags.BACKSPACE).performClick()
        rule.waitForIdle()
        assertEquals("", draft)
    }

    @Test fun oneEmojiOffersItsStickersAndChoosingReplacesTheDraft() {
        val text = mutableStateOf("👋")
        rule.setHappyContent {
            val ui = StickerFixtures.ui(context, onSend = { sent += it.id })
            CompositionLocalProvider(LocalStickers provides ui, LocalStickerArt provides ui.art) {
                ChannelScreen(StickerFixtures.channel, StickerFixtures.ME, StickerFixtures.people, ChannelScreenActions(), draftText = text.value, onDraftChange = { text.value = it })
            }
        }
        rule.onNodeWithTag(StickerPanelTags.sticker("offer", "s-llama")).performTouchInput { click() }
        rule.waitForIdle()
        assertEquals(listOf("s-llama"), sent)
        assertEquals("", text.value)
        rule.onAllNodesWithTag(StickerPanelTags.OFFERS).assertCountEquals(0)
    }

    @Test fun aPackIsOnlyRead() {
        rule.setHappyContent { StickerPackPage(StickerPackState.Shown(StickerFixtures.packs[1]), StickerFixtures.art(context), {}, {}) }
        rule.onNodeWithText("Zoo").assertExists()
        rule.onNodeWithTag(StickerPackTags.AUTHOR, useUnmergedTree = true).assertExists()
        rule.onNodeWithContentDescription("Sticker, An owl turning its head").performClick()
        assertNull(openedPack)
    }

    @Test fun aPackThatIsGoneSaysSo() {
        rule.setHappyContent { StickerPackPage(StickerPackState.Gone, null, {}, {}) }
        rule.onNodeWithText("This sticker pack is no longer available").assertExists()
    }
}
