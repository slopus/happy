package com.slopus.happy.ui.messaging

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
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.messaging.ChannelView
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.chat.MessageTags
import com.slopus.happy.ui.conversation.LocalNow
import com.slopus.happy.ui.setHappyContent
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** Replies and forwards as pictures, with `HAPPY_SHOTS_DIR` set (as [MessagingShots]). */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class RepliesShots {
    @get:Rule val rule = createComposeRule()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)

    private fun shot(name: String, dark: Boolean = false, before: () -> Unit = {}, content: @Composable () -> Unit) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        rule.setHappyContent(dark) { CompositionLocalProvider(LocalNow provides { MessagingFixtures.NOW }, content = content) }
        settle()
        before()
        settle()
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "$name${if (dark) "-dark" else ""}.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun settle() = repeat(20) {
        rule.waitForIdle()
        Thread.sleep(40)
        org.robolectric.shadows.ShadowLooper.idleMainLooper()
    }

    private fun page(view: ChannelView, notice: String? = null): @Composable () -> Unit = {
        ChannelScreen(view, MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions(onReply = {}, onForward = {}), notice = notice, media = RepliesFixtures.media(view), channelNames = RepliesFixtures.channelNames)
    }

    private fun hold(id: String) = { rule.onNode(hasTestTag(MessageTags.USER_BUBBLE) and hasAnyAncestor(hasTestTag(ChannelTags.message(id))), useUnmergedTree = true).performTouchInput { longClick() }; Unit }

    @Test fun quotes() = shot("reply-quotes", content = page(RepliesFixtures.replies))
    @Test fun quotesDark() = shot("reply-quotes", dark = true, content = page(RepliesFixtures.replies))
    @Test fun bar() = shot("reply-bar", content = page(RepliesFixtures.replies.copy(replyToId = "m24")))
    @Test fun barDark() = shot("reply-bar", dark = true, content = page(RepliesFixtures.replies.copy(replyToId = "m24")))
    @Test fun menu() = shot("menu", before = hold("m24"), content = page(RepliesFixtures.replies))
    @Test fun menuDark() = shot("menu", dark = true, before = hold("m24"), content = page(RepliesFixtures.replies))
    @Test fun forwarded() = shot("forwarded", content = page(RepliesFixtures.forwards))
    @Test fun forwardedDark() = shot("forwarded", dark = true, content = page(RepliesFixtures.forwards))
    @Test fun forwardBar() = shot("forward-bar", content = page(RepliesFixtures.forwardingWords))
    @Test fun forwardBarDark() = shot("forward-bar", dark = true, content = page(RepliesFixtures.forwardingWords))
    @Test fun forwardBarPhoto() = shot("forward-bar-photo", content = page(RepliesFixtures.forwarding))
    @Test fun sent() = shot("forward-sent", content = page(RepliesFixtures.forwardSending.copy(pending = emptyList(), messages = RepliesFixtures.forwardSending.messages +
        MessagingFixtures.line("c-general", 27, MessagingFixtures.ME, "The release branch is cut.", 0).copy(forwardedFrom = RepliesFixtures.forwardingWords.forward!!.from))))
    @Test fun gone() = shot("reply-original-deleted", content = page(RepliesFixtures.replies.copy(pending = RepliesFixtures.replies.pending.map { it.copy(failed = com.slopus.happy.messaging.MessagingRefusal.Conflict("reply_deleted", null), replyToId = null) }), notice = "The message you're replying to was deleted."))
    @Test @Config(qualifiers = PHONE, fontScale = 2f) fun large() = shot("reply-large-text", content = page(RepliesFixtures.replies.copy(replyToId = "m24")))
    @Test @Config(qualifiers = PHONE, fontScale = 2f) fun forwardBarLarge() = shot("forward-bar-large-text", content = page(RepliesFixtures.forwardingWords))
}
