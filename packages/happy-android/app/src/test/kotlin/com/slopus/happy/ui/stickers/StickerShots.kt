package com.slopus.happy.ui.stickers

import android.graphics.Bitmap
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.stickers.EmojiKeyboard
import com.slopus.happy.stickers.PanelTab
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.conversation.LocalNow
import com.slopus.happy.ui.messaging.ChannelScreen
import com.slopus.happy.ui.messaging.ChannelScreenActions
import com.slopus.happy.ui.setHappyContent
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * Stickers for review, written only when HAPPY_SHOTS_DIR is set. Animations
 * are off, so each sticker stands still under its outline: a shot never
 * catches one mid-play, when it has none.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class StickerShots {
    @get:Rule val rule = createComposeRule()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)
    private val context get() = ApplicationProvider.getApplicationContext<android.content.Context>()

    private val work = java.util.concurrent.ThreadPoolExecutor(2, 2, 0, java.util.concurrent.TimeUnit.SECONDS, java.util.concurrent.LinkedBlockingQueue())
    private val art by lazy { StickerFixtures.art(context, work.asCoroutineDispatcher()) }

    @org.junit.After fun stop() = work.shutdown()

    private fun shot(name: String, dark: Boolean, before: () -> Unit = {}, content: @Composable () -> Unit) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        android.provider.Settings.Global.putFloat(context.contentResolver, android.provider.Settings.Global.ANIMATOR_DURATION_SCALE, 0f)
        rule.setHappyContent(dark) { CompositionLocalProvider(LocalNow provides { StickerFixtures.NOW }, content = content) }
        before()
        // The pictures decode and are outlined off the main thread: until that has had nothing to do for a while.
        var quiet = 0
        val until = System.currentTimeMillis() + 120_000
        while (quiet < 10 && System.currentTimeMillis() < until) {
            Thread.sleep(100)
            rule.waitForIdle()
            quiet = if (work.activeCount == 0 && work.queue.isEmpty()) quiet + 1 else 0
        }
        check(quiet == 10) { "the stickers were still being drawn" }
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "stickers-$name-${if (dark) "dark" else "light"}.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Composable
    private fun Channel(draft: String? = null, view: com.slopus.happy.messaging.ChannelView = StickerFixtures.channel) {
        val ui = androidx.compose.runtime.remember { StickerFixtures.ui(context, art = art) }
        CompositionLocalProvider(LocalStickers provides ui, LocalStickerArt provides ui.art) {
            ChannelScreen(view, StickerFixtures.ME, StickerFixtures.people, ChannelScreenActions(onReply = {}, onForward = {}), draftText = draft, onAddAttachments = {}, channelNames = StickerFixtures.channelNames)
        }
    }

    /** An agent's chat: the member's sticker and the agent's own, on their own ground. */
    private fun chat(dark: Boolean, bubbles: Boolean = true, forwards: Boolean = false) {
        val scope = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.SupervisorJob() + kotlinx.coroutines.Dispatchers.Default)
        val conversation = com.slopus.happy.conversation.Conversation(
            api = com.slopus.happy.conversation.ConversationApi(StickerFixtures.agent(forwards = forwards)),
            signals = kotlinx.coroutines.flow.MutableSharedFlow<com.slopus.happy.conversation.ConversationSignal>(), scope = scope, agentId = "a1", knownTitle = "Release day",
        )
        try {
            conversation.start()
            kotlinx.coroutines.runBlocking { kotlinx.coroutines.withTimeout(20_000) { conversation.state.first { it.loaded } } }
            val state = conversation.state.value
            shot((if (forwards) "forwarded-" else "") + if (bubbles) "chat" else "chat-page", dark) {
                val ui = androidx.compose.runtime.remember { StickerFixtures.ui(context, art = art) }
                CompositionLocalProvider(LocalStickers provides ui, LocalStickerArt provides ui.art) {
                    com.slopus.happy.ui.conversation.ConversationScreen(state, com.slopus.happy.ui.conversation.ConversationScreenActions(loadMedia = StickerFixtures.media(context)), bubbles = bubbles,
                        people = StickerFixtures.people.values.toList(), self = StickerFixtures.ME, channelNames = StickerFixtures.channelNames, forwarding = if (forwards) StickerFixtures.forwarding() else null)
                }
            }
        } finally {
            scope.cancel()
        }
    }

    private fun panel(tab: PanelTab, dark: Boolean) = shot("panel-${tab.name.lowercase()}", dark, before = {
        EmojiKeyboard.get(context).choose(tab)
        rule.onNodeWithTag(StickerPanelTags.SMILEY).performClick()
    }) { Channel() }

    private fun pack(dark: Boolean) = shot("pack", dark) {
        StickerPackPage(StickerPackState.Shown(StickerFixtures.packs[2]), art, {}, {})
    }

    @Test fun channelLight() = shot("channel", dark = false) { Channel() }
    @Test fun channelDark() = shot("channel", dark = true) { Channel() }
    @Test fun chatLight() = chat(dark = false)
    @Test fun chatDark() = chat(dark = true)
    @Test fun chatOnThePage() = chat(dark = false, bubbles = false)
    @Test fun repliesLight() = shot("replies", dark = false) { Channel(view = StickerFixtures.replies.copy(replyToId = "m5")) }
    @Test fun repliesDark() = shot("replies", dark = true) { Channel(view = StickerFixtures.replies.copy(replyToId = "m5")) }
    @Test fun forwardingLight() = shot("forwarding", dark = false) { Channel(view = StickerFixtures.replies.copy(forward = StickerFixtures.forward)) }
    @Test fun forwardedChatLight() = chat(dark = false, forwards = true)
    @Test fun forwardedChatDark() = chat(dark = true, forwards = true)
    @Test fun forwardedChatOnThePage() = chat(dark = false, bubbles = false, forwards = true)
    @Test fun offersLight() = shot("offers", dark = false) { Channel("👋") }
    @Test fun panelStickersLight() = panel(PanelTab.Stickers, dark = false)
    @Test fun panelStickersDark() = panel(PanelTab.Stickers, dark = true)
    @Test fun panelEmojiLight() = panel(PanelTab.Emoji, dark = false)
    @Test fun panelEmojiDark() = panel(PanelTab.Emoji, dark = true)
    @Test fun packLight() = pack(dark = false)
    @Test fun packDark() = pack(dark = true)
}
