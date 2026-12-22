package com.slopus.happy.ui.conversation

import android.content.ClipboardManager
import android.graphics.Bitmap
import androidx.compose.foundation.layout.size
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.conversation.MediaExportAction
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import java.io.ByteArrayOutputStream

/** The viewer's Share menu and a held tile's: what they offer, and Copy Image's clip of the whole file. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class MediaExportMenuTest {
    @get:Rule
    val rule = createComposeRule()

    private val png: ByteArray = ByteArrayOutputStream().also {
        Bitmap.createBitmap(40, 30, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.PNG, 100, it)
    }.toByteArray()

    @Test fun `the viewer's share button offers every action for a picture`() {
        rule.setHappyContent { PictureViewer(png, "export-test", "shot.png") {} }
        rule.waitForIdle()
        rule.node(PictureViewerTags.SHARE).performClick()
        rule.waitForIdle()
        for (action in MediaExportAction.offered("image/png")) rule.node(MediaExportTags.item(action)).assertExists()
        rule.node(MediaExportTags.item(MediaExportAction.CopyText)).assertDoesNotExist()
    }

    @Test fun `Copy Image puts the whole file on the clipboard`() {
        rule.setHappyContent { PictureViewer(png, "export-test", "shot.png") {} }
        rule.waitForIdle()
        rule.node(PictureViewerTags.SHARE).performClick()
        rule.waitForIdle()
        rule.node(MediaExportTags.item(MediaExportAction.CopyImage)).performClick()
        rule.waitUntil(5_000) { clip() != null }
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        val uri = clip()!!
        assertEquals("${context.packageName}.conversation.media", uri.authority)
        val copied = context.contentResolver.openInputStream(uri)!!.use { it.readBytes() }
        assertTrue(copied.contentEquals(png))
    }

    @Test fun `a held tile opens its menu, and a recording offers no Copy Image`() {
        var held = 0
        rule.setHappyContent {
            MediaTile(png, "tile", "shot", failed = false, onClick = {}, modifier = Modifier.size(100.dp), onLongClick = { held++ })
        }
        rule.node(ConversationMediaTags.TILE).performTouchInput { longClick() }
        rule.waitForIdle()
        assertEquals(1, held)
        assertEquals(listOf(MediaExportAction.Share, MediaExportAction.SaveToGallery, MediaExportAction.SaveToDownloads), MediaExportAction.offered("video/mp4"))
    }

    @Test fun `a text file's bar offers Share, Save to Downloads and Copy Text, and copies its words`() {
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        val words = "# Notes\n\nHello."
        rule.setHappyContent {
            com.slopus.happy.ui.files.FileScreen(
                com.slopus.happy.ui.files.FileLoad.Loaded(words, null), "docs/notes.md", onBack = {},
                export = FileExport.ofBytes(context, "notes", "notes.md") { words.toByteArray() },
            )
        }
        rule.node(MediaExportTags.BUTTON).performClick()
        rule.waitForIdle()
        for (action in listOf(MediaExportAction.Share, MediaExportAction.SaveToDownloads, MediaExportAction.CopyText)) rule.node(MediaExportTags.item(action)).assertExists()
        rule.node(MediaExportTags.item(MediaExportAction.SaveToGallery)).assertDoesNotExist()
        rule.node(MediaExportTags.item(MediaExportAction.CopyText)).performClick()
        val clipboard = context.getSystemService(ClipboardManager::class.java)
        rule.waitUntil(5_000) { clipboard.primaryClip?.getItemAt(0)?.text != null }
        assertEquals(words, clipboard.primaryClip!!.getItemAt(0).text.toString())
    }

    private fun clip(): android.net.Uri? {
        val clipboard = ApplicationProvider.getApplicationContext<android.content.Context>().getSystemService(ClipboardManager::class.java)
        return clipboard.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.uri
    }
}
