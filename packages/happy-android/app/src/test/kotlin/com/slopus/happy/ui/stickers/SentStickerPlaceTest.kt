package com.slopus.happy.ui.stickers

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.messaging.ChannelMessage
import com.slopus.happy.messaging.MessagingFile
import com.slopus.happy.stickers.EmojiKeyboard
import com.slopus.happy.stickers.PanelTab
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.conversation.ConversationComposerTags
import com.slopus.happy.ui.messaging.ChannelScreen
import com.slopus.happy.ui.messaging.ChannelScreenActions
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * What is sent comes to rest over the composer, however few frames its way
 * there gets. Several in a row: the list once stayed drawn as much lower as
 * the new rows are tall, now and then ([com.slopus.happy.ui.conversation.drawnLower]).
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class SentStickerPlaceTest {
    @get:Rule val rule = createComposeRule()
    private val list = androidx.compose.foundation.lazy.LazyListState()
    private var view by mutableStateOf(StickerFixtures.channel)

    private fun post(sticker: Boolean) {
        val seq = view.messages.last().seq + 1
        view = view.copy(
            messages = view.messages + ChannelMessage(
                id = "m$seq", channelId = "c-general", seq = seq, authorUserId = StickerFixtures.ME, text = if (sticker) "" else "Plain words",
                createdAt = StickerFixtures.NOW + 86_400_000 * seq, version = "1", attachments = if (sticker) listOf(MessagingFile.of(StickerFixtures.robot)) else emptyList(),
            ),
        )
    }

    private fun check(sticker: Boolean, panel: Boolean, frame: Long) {
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        EmojiKeyboard.get(context).choose(PanelTab.Stickers)
        val ui = StickerFixtures.ui(context)
        rule.setHappyContent {
            CompositionLocalProvider(LocalStickers provides ui, LocalStickerArt provides ui.art) {
                ChannelScreen(view, StickerFixtures.ME, StickerFixtures.people, ChannelScreenActions(), onAddAttachments = {}, listState = list)
            }
        }
        rule.waitForIdle()
        if (panel) rule.onNodeWithTag(StickerPanelTags.SMILEY).performClick()
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        repeat(8) { turn ->
            post(sticker)
            val id = view.messages.last().id
            val seen = ArrayList<String>()
            repeat((900 / frame).toInt() + 4) {
                rule.mainClock.advanceTimeBy(frame, ignoreFrameDuration = true)
                rule.waitForIdle()
                val nodes = rule.onAllNodesWithTag("channel.message.$id", useUnmergedTree = true).fetchSemanticsNodes()
                seen += nodes.firstOrNull()?.boundsInRoot?.let { "${it.top}..${it.bottom}" }.orEmpty()
            }
            val composer = rule.node(ConversationComposerTags.PILL).bounds.top
            val bottom = rule.node("channel.message.$id").bounds.bottom
            assertTrue("turn $turn: sent ends at $bottom, under the composer at $composer: $seen", bottom <= composer + 1.dp)
        }
    }

    @Test fun aStickerFromThePanelAtFullSpeed() = check(sticker = true, panel = true, frame = 16)
    @Test fun aStickerFromThePanelInLongFrames() = check(sticker = true, panel = true, frame = 400)
    @Test fun aStickerFromThePanelInSlowFrames() = check(sticker = true, panel = true, frame = 120)
    @Test fun wordsWithThePanel() = check(sticker = false, panel = true, frame = 120)
    @Test fun aStickerWithoutThePanel() = check(sticker = true, panel = false, frame = 120)
    @Test fun wordsInLongFrames() = check(sticker = false, panel = false, frame = 400)
}
