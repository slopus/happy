package com.slopus.happy.ui.conversation

import android.graphics.Bitmap
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import coil3.ImageLoader
import coil3.test.FakeImage
import coil3.test.FakeImageLoaderEngine
import com.slopus.happy.conversation.Block
import com.slopus.happy.conversation.ConversationRowBuilder
import com.slopus.happy.conversation.ConversationViewing
import com.slopus.happy.conversation.MediaItem
import com.slopus.happy.conversation.MediaRef
import com.slopus.happy.conversation.Message
import com.slopus.happy.conversation.Presentation
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.chat.MessageCallbacks
import com.slopus.happy.ui.chat.userMessageBubblePalette
import com.slopus.happy.ui.components.LocalImageLoader
import com.slopus.happy.ui.layout.ProvideWindowLayout
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.ByteArrayOutputStream
import java.io.File

/** An `<img>` in an agent's words is drawn as the picture it names, between the words around it, and never as its tag. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class MediaLayoutRowsTest {
    @get:Rule val rule = createComposeRule()

    private val green = 0xFF00C853.toInt()
    private val png = ByteArrayOutputStream().also {
        Bitmap.createBitmap(400, 300, Bitmap.Config.ARGB_8888).apply { eraseColor(green) }.compress(Bitmap.CompressFormat.PNG, 100, it)
    }.toByteArray()

    @Test fun theViewerFliesFromThePictureTapped() {
        val item = MediaItem("image", "a.png", "image/png", 400.0, 100.0, source = MediaItem.Source("a.png", "/work/a.png"))
        val builder = ConversationRowBuilder()
        val rows = listOf(
            Message("m1", "agent", 1, listOf(Block.ToolCall("c", "Read", "completed", Presentation.Media(listOf(item))))),
            Message("m2", "agent", 2, listOf(Block.Text("<img src=\"a.png\">"))),
        ).flatMap { builder.rows(it, "a1", null, false) }
        val key = ConversationViewing.presentedKey(MediaRef("c", 0, item))
        rule.setHappyContent {
            ProvideWindowLayout {
                Column {
                    rows.forEach {
                        ConversationRowView(it, userMessageBubblePalette(null, false), ConversationRowActions(legacy = MessageCallbacks(), onRetryFailure = {}, loadMedia = { png }, onOpenMedia = {}))
                    }
                }
            }
        }
        rule.waitForIdle()
        val tiles = rule.onAllNodesWithTag(ConversationMediaTags.TILE, useUnmergedTree = true)
        assertEquals(2, tiles.fetchSemanticsNodes().size)
        for (index in listOf(1, 0, 1)) {
            tiles[index].performClick()
            rule.waitForIdle()
            assertEquals(tiles[index].fetchSemanticsNode().boundsInRoot.top, ViewerOrigins.Shared[key]!!.bounds.y, 0.5f)
        }
    }

    @Test fun aPictureInTheWordsIsDrawn() {
        val item = MediaItem("image", "key2.jpg", "image/jpeg", 1200.0, 900.0, source = MediaItem.Source("key2.jpg", "/work/key2.jpg"))
        val shown = Message("m1", "agent", 1, listOf(Block.ToolCall("c", "Read", "completed", Presentation.Media(listOf(item)))))
        val words = Message("m2", "agent", 2, listOf(Block.Text("I read the handwriting myself:\n\n<img src=\"/work/key2.jpg\">\n\n## What the records say")))
        val builder = ConversationRowBuilder()
        builder.rows(shown, "a1", null, false)
        val rows = builder.rows(words, "a1", null, false)
        val loader = ImageLoader.Builder(ApplicationProvider.getApplicationContext())
            .components { add(FakeImageLoaderEngine.Builder().default(FakeImage(width = 400, height = 300, color = green)).build()) }
            .build()
        rule.setHappyContent {
            CompositionLocalProvider(LocalImageLoader provides loader) {
                ProvideWindowLayout {
                    Column {
                        rows.forEach {
                            ConversationRowView(
                                it, userMessageBubblePalette(null, false),
                                ConversationRowActions(legacy = MessageCallbacks(), onRetryFailure = {}, loadMedia = { png }, onOpenMedia = {}),
                            )
                        }
                    }
                }
            }
        }
        rule.waitForIdle()
        rule.onAllNodesWithText("<img", substring = true).fetchSemanticsNodes().let { assertEquals("no tag shows", 0, it.size) }
        val tile = rule.onAllNodesWithTag(ConversationMediaTags.TILE, useUnmergedTree = true).fetchSemanticsNodes().single().boundsInRoot
        val above = rule.onNodeWithText("I read the handwriting myself:").fetchSemanticsNode().boundsInRoot
        val below = rule.onNodeWithText("What the records say").fetchSemanticsNode().boundsInRoot
        assertTrue("$above, $tile, $below", above.bottom <= tile.top && tile.bottom <= below.top)
        assertEquals("its own shape", 4f / 3f, tile.width / tile.height, 0.02f)
        // It is read and decoded off the main thread.
        fun drawn() = rule.onRoot().captureToImage().asAndroidBitmap()
        fun Bitmap.middle() = getPixel(tile.center.x.toInt(), tile.center.y.toInt())
        runCatching { rule.waitUntil(10_000) { rule.mainClock.advanceTimeBy(100); drawn().middle() == green } }
        val shot = drawn()
        File("build/chat-screens").apply { mkdirs() }.let { dir -> File(dir, "img-in-words.png").outputStream().use { shot.compress(Bitmap.CompressFormat.PNG, 100, it) } }
        assertEquals("the picture is drawn", green, shot.middle())
    }
}
