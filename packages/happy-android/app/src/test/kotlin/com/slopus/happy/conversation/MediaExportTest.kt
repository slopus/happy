package com.slopus.happy.conversation

import com.slopus.happy.conversation.MediaExportAction.CopyImage
import com.slopus.happy.conversation.MediaExportAction.CopyText
import com.slopus.happy.conversation.MediaExportAction.SaveToDownloads
import com.slopus.happy.conversation.MediaExportAction.SaveToGallery
import com.slopus.happy.conversation.MediaExportAction.Share
import com.slopus.happy.ui.conversation.MediaExporter
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** What a held or opened picture, recording or file offers, and where a save puts it (iOS's `MediaExportActionTests`). */
class MediaExportTest {
    @get:Rule
    val folder = TemporaryFolder()

    @Test fun `a picture offers every picture action`() {
        assertEquals(listOf(Share, SaveToGallery, SaveToDownloads, CopyImage), MediaExportAction.offered("image/png"))
        assertEquals(listOf(Share, SaveToGallery, SaveToDownloads, CopyImage), MediaExportAction.offered("IMAGE/JPEG; charset=binary"))
    }

    @Test fun `a recording saves to the gallery but isn't copied`() {
        assertEquals(listOf(Share, SaveToGallery, SaveToDownloads), MediaExportAction.offered("video/mp4"))
        assertEquals(listOf(Share, SaveToGallery, SaveToDownloads), MediaExportAction.offered(null, video = true))
    }

    @Test fun `a text file copies its text`() {
        assertEquals(listOf(Share, SaveToDownloads, CopyText), MediaExportAction.offered("text/markdown"))
        assertEquals(listOf(Share, SaveToDownloads, CopyText), MediaExportAction.offered("application/json"))
        assertEquals(listOf(Share, SaveToDownloads, CopyText), MediaExportAction.offered("application/octet-stream", name = "src/main.ts"))
        assertEquals(listOf(Share, SaveToDownloads, CopyText), MediaExportAction.offered(null, name = "Dockerfile"))
        assertEquals(listOf(Share, SaveToDownloads, CopyText), MediaExportAction.offered("image/svg+xml"))
    }

    @Test fun `any other file shares and saves to Downloads`() {
        assertEquals(listOf(Share, SaveToDownloads), MediaExportAction.offered("application/pdf"))
        assertEquals(listOf(Share, SaveToDownloads), MediaExportAction.offered("application/zip", name = "out.zip"))
        assertEquals(listOf(Share, SaveToDownloads), MediaExportAction.offered(null))
        assertEquals(listOf(Share, SaveToDownloads), MediaExportAction.offered(null, name = ".env.bak"))
    }

    @Test fun `a save goes in Happy's folder of its kind`() {
        assertEquals("Pictures/Happy", MediaExportAction.folder(SaveToGallery, "image/png"))
        assertEquals("Movies/Happy", MediaExportAction.folder(SaveToGallery, "video/mp4"))
        assertEquals("Download/Happy", MediaExportAction.folder(SaveToDownloads, "image/png"))
    }

    @Test fun `a name already taken is numbered`() {
        val directory = folder.newFolder()
        assertEquals("shot.png", MediaExporter.unused(directory, "shot.png").name)
        directory.resolve("shot.png").writeText("")
        directory.resolve("shot (2).png").writeText("")
        assertEquals("shot (3).png", MediaExporter.unused(directory, "shot.png").name)
        directory.resolve("README").writeText("")
        assertEquals("README (2)", MediaExporter.unused(directory, "README").name)
    }
}
