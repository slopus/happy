package com.slopus.happy.ui.conversation

import android.graphics.Bitmap
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performTouchInput
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.chat.markdown.parseMarkdown
import com.slopus.happy.conversation.AgentInfo
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.conversation.Delivery
import com.slopus.happy.conversation.Reaction
import com.slopus.happy.conversation.ReactionSide
import com.slopus.happy.conversation.Reactions
import com.slopus.happy.messaging.ChannelView
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.chat.MessageTags
import com.slopus.happy.ui.messaging.ChannelScreen
import com.slopus.happy.ui.messaging.ChannelScreenActions
import com.slopus.happy.ui.messaging.ChannelTags
import com.slopus.happy.ui.messaging.MessagingFixtures
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.stickers.LocalStickerArt
import com.slopus.happy.ui.stickers.LocalStickers
import com.slopus.happy.ui.stickers.StickerFixtures
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** Reactions as pictures, with `HAPPY_SHOTS_DIR` set: in every bubble, and under what has none. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ReactionShots {
    @get:Rule val rule = createComposeRule()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)

    private fun shot(name: String, dark: Boolean, before: () -> Unit = {}, content: @Composable () -> Unit) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        rule.setHappyContent(dark) { CompositionLocalProvider(LocalNow provides { MessagingFixtures.NOW }, content = content) }
        settle()
        before()
        settle()
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "$name-${if (dark) "dark" else "light"}.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun settle() = repeat(30) {
        rule.waitForIdle()
        Thread.sleep(40)
        org.robolectric.shadows.ShadowLooper.idleMainLooper()
    }

    private val emoji = listOf("👍", "❤️", "😂", "🎉", "🔥", "👀", "🚀", "🙏", "👏", "💯", "🤔")
    private fun few(count: Int, vararg mine: String) = Reactions(emoji.take(count).mapIndexed { i, it -> Reaction(it, listOf(2, 1, 12, 4, 1, 3, 1, 8, 1, 2, 1)[i], emptyList()) }, mine.toSet(), 1)

    private val long = "The upload test fails only when the runner is cold: the first chunk times out, the retry lands on a second worker, and the two halves never meet."
    private fun line(seq: Long, author: String, text: String, reactions: Reactions?) = MessagingFixtures.line("c-general", seq, author, text, 40 - seq).copy(reactions = reactions)
    private fun channel(vararg messages: com.slopus.happy.messaging.ChannelMessage) = MessagingFixtures.general.copy(messages = messages.toList(), pending = emptyList(), dividerSeq = null)

    private val words = channel(
        line(1, "u-grace", "Ok", few(1)),
        line(2, "u-grace", long, few(2, "❤️")),
        line(3, "u-grace", "Ok", few(11, "😂", "🚀")),
        line(4, MessagingFixtures.ME, "Ok", few(1)),
        line(5, MessagingFixtures.ME, long, few(3, "👍")),
        line(6, MessagingFixtures.ME, "Shipping", few(11, "❤️")),
        line(7, "u-linus", "No reactions here.", null),
    )
    private val media = channel(
        line(1, "u-linus", "", few(2, "👍")).copy(attachments = listOf(MessagingFixtures.photo.copy(digest = "sha256:wide", width = 800, height = 400))),
        line(2, MessagingFixtures.ME, "", few(3, "❤️")).copy(attachments = listOf(MessagingFixtures.photo.copy(digest = "sha256:own", width = 640, height = 300))),
        line(3, "u-grace", "The new sketch", few(2)).copy(attachments = listOf(MessagingFixtures.photo.copy(digest = "sha256:cap", width = 800, height = 400))),
    )

    @Composable
    private fun Channel(view: ChannelView) =
        ChannelScreen(view, MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions(onReply = {}, onForward = {}), media = MessagingFixtures.media(view))

    @Composable
    private fun Stickers() {
        val ui = androidx.compose.runtime.remember { StickerFixtures.ui(ApplicationProvider.getApplicationContext()) }
        val view = StickerFixtures.channel.let { view -> view.copy(messages = view.messages.map { if (it.attachments.any { file -> file.sticker != null }) it.copy(reactions = few(2, "👍")) else it }) }
        CompositionLocalProvider(LocalStickers provides ui, LocalStickerArt provides ui.art) {
            ChannelScreen(view, StickerFixtures.ME, StickerFixtures.people, ChannelScreenActions(onReply = {}, onForward = {}))
        }
    }

    private fun said(id: String, text: String, reactions: Reactions) =
        listOf(ConversationRow.Text("$id:0", text, parseMarkdown(text)), ConversationRow.ReactionBar("$id:reactions", id, reactions, ReactionSide.Agent))

    private val chat = said("a1", "Done.", few(1)) + said("a2", long, few(2, "❤️")) +
        ConversationRow.User("u1:user", "u1", "Which ones are left?", parseMarkdown("Which ones are left?"), emptyList(), Delivery.Sent, createdAt = MessagingFixtures.NOW, reactions = few(2, "👍")) +
        said("a3", "Both of these:\n\n| Test | State |\n|---|---|\n| upload | flaky |\n| resume | green |", few(3)) +
        said("a4", "Both are on main now.", few(11, "🎉")).let { listOf(it[0], ConversationRow.TurnEnd("r1:status", "r1", "completed", 42_000, 3, null), it[1]) } +
        said("a5", "Pushed.", few(1, "👍")).let { listOf(it[0], it[1], ConversationRow.TurnEnd("r2:status", "r2", "completed", 42_000, 3, null)) }

    @Composable
    private fun Chat(bubbles: Boolean) = ConversationScreen(
        ConversationState(
            created = true, loaded = true, rows = chat.asReversed(), agent = AgentInfo("a1", "w1", null, "Fix the upload test", "idle", null, null, 1, 2, 0, 0),
            times = (1..5).associate { "a$it" to MessagingFixtures.NOW },
        ),
        ConversationScreenActions(), bubbles = bubbles,
    )

    private fun hold(id: String) = { rule.onNode(hasTestTag(MessageTags.USER_BUBBLE) and hasAnyAncestor(hasTestTag(ChannelTags.message(id))), useUnmergedTree = true).performTouchInput { longClick(androidx.compose.ui.geometry.Offset(60f, 40f)) }; Unit }

    @Test fun wordsLight() = shot("channel", false) { Channel(words) }
    @Test fun wordsDark() = shot("channel", true) { Channel(words) }
    @Test @Config(qualifiers = PHONE, fontScale = 1.5f) fun wordsLarge() = shot("channel-large-text", false) { Channel(words) }
    @Test fun mediaLight() = shot("media", false) { Channel(media) }
    @Test fun mediaDark() = shot("media", true) { Channel(media) }
    @Test fun stickersLight() = shot("stickers", false) { Stickers() }
    @Test fun stickersDark() = shot("stickers", true) { Stickers() }
    @Test fun chatLight() = shot("agent", false) { Chat(bubbles = true) }
    @Test fun chatDark() = shot("agent", true) { Chat(bubbles = true) }
    @Test fun pageLight() = shot("agent-page", false) { Chat(bubbles = false) }
    @Test fun heldLight() = shot("held", false, hold("m5")) { Channel(words) }
}
