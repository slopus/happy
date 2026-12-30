package com.slopus.happy.ui.attach

import com.slopus.happy.attachments.AttachAccepts
import com.slopus.happy.attachments.AttachTabKind
import com.slopus.happy.attachments.PickedKind
import com.slopus.happy.attachments.PickedMedia
import com.slopus.happy.model.AgentType
import com.slopus.happy.ui.attachments.canUseAttachments
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AttachSelectionTest {
    private fun item(n: Int) = PickedMedia("content://media/$n", PickedKind.Photo, "$n.jpg", "image/jpeg")

    @Test fun `picks are numbered in order, and unpicking renumbers the rest`() {
        val selection = AttachSelection(maxItems = 10)
        selection.toggle(item(1))
        selection.toggle(item(2))
        selection.toggle(item(3))
        assertEquals(listOf(1, 2, 3), (1..3).map { selection.number("content://media/$it") })
        selection.toggle(item(1))
        assertEquals(0, selection.number("content://media/1"))
        assertEquals(1, selection.number("content://media/2"))
        assertEquals(2, selection.number("content://media/3"))
        assertEquals(listOf("2.jpg", "3.jpg"), selection.items.map { it.name })
    }

    @Test fun `no more than the room`() {
        val selection = AttachSelection(maxItems = 2)
        assertTrue(selection.toggle(item(1)))
        assertTrue(selection.toggle(item(2)))
        assertFalse(selection.toggle(item(3)))
        assertEquals(2, selection.count)
        // Unpicking still works when full.
        assertTrue(selection.toggle(item(1)))
        assertTrue(selection.pick(item(3)))
        assertTrue(selection.pick(item(3)))
        assertEquals(2, selection.count)
    }

    @Test fun `what each chat takes`() {
        assertEquals(listOf(AttachTabKind.Gallery, AttachTabKind.Files), AttachAccepts.Agent.tabs)
        assertTrue(AttachAccepts.Agent.videos && AttachAccepts.Agent.files)
        assertEquals(500L * 1024 * 1024, AttachAccepts.Agent.maxFileBytes)
        assertEquals(50L * 1024 * 1024, AttachAccepts.Agent.maxPhotoBytes)
        // A picture picked as a file is held to the photo limit; a gallery photo is re-encoded first.
        assertFalse(AttachAccepts.Agent.fits(PickedMedia("a", PickedKind.File, "scan.png", "image/png", size = 50L * 1024 * 1024 + 1)))
        assertTrue(AttachAccepts.Agent.fits(PickedMedia("b", PickedKind.Photo, "IMG.heic", "image/heic", size = 60L * 1024 * 1024)))
        assertTrue(AttachAccepts.Agent.fits(PickedMedia("c", PickedKind.File, "film.mov", "video/quicktime", size = 500L * 1024 * 1024)))
        assertFalse(AttachAccepts.Agent.fits(PickedMedia("d", PickedKind.Video, "film.mov", "video/quicktime", size = 500L * 1024 * 1024 + 1)))
        // A relay CLI reads pictures alone: the File tab holds the system picker and paste.
        assertEquals(listOf(AttachTabKind.Gallery, AttachTabKind.Files), AttachAccepts.RelayPictures.tabs)
        assertFalse(AttachAccepts.RelayPictures.videos || AttachAccepts.RelayPictures.files)
        assertEquals(AttachAccepts.RelayPictures, AttachAccepts.relay(null, canUseAttachments = true))
        assertEquals(AttachAccepts.None, AttachAccepts.relay(null, canUseAttachments = false))
        assertTrue(AttachAccepts.None.tabs.isEmpty())
    }

    @Test fun `the empty chat takes pictures by the harness its first send starts`() {
        assertEquals(
            listOf(AgentType.Claude, AgentType.Codex, AgentType.Rig),
            AgentType.entries.filter { canUseAttachments(starting = it) },
        )
        assertEquals(
            listOf(AgentType.Claude, AgentType.Codex, AgentType.Rig),
            AgentType.entries.filter { canUseAttachments(starting = it, cliVersion = "1.2.7") },
        )
        assertEquals(
            listOf(AgentType.Claude, AgentType.Codex, AgentType.Agy, AgentType.Rig),
            AgentType.entries.filter { canUseAttachments(starting = it, cliVersion = "1.2.8-beta.0") },
        )
    }

    @Test fun `a file's type and size against what a chat takes`() {
        val accepts = AttachAccepts(photos = true, videos = false, files = true, maxFileBytes = 100, fileTypes = listOf("image/*", "application/pdf"))
        assertTrue(accepts.allowsType("image/heic"))
        assertTrue(accepts.allowsType("application/pdf"))
        assertFalse(accepts.allowsType("application/zip"))
        assertTrue(AttachAccepts.Agent.allowsType("application/zip"))
        assertTrue(accepts.fits(100))
        assertFalse(accepts.fits(101))
        assertTrue("unknown sizes are checked once copied", accepts.fits(0))
    }
}
