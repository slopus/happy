package com.slopus.happy.ui.share

import android.graphics.Bitmap
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.attachments.AttachAccepts
import com.slopus.happy.attachments.AttachmentPreview
import com.slopus.happy.attachments.AttachmentStaging
import com.slopus.happy.attachments.StagingProblem
import com.slopus.happy.model.Machine
import com.slopus.happy.model.Session
import com.slopus.happy.model.SessionListInputs
import com.slopus.happy.data.SessionRecord
import com.slopus.happy.share.NotTaken
import com.slopus.happy.share.NotTaken.Takes
import com.slopus.happy.ui.picker.ChatDestination
import com.slopus.happy.ui.picker.sessionPickerContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** What a Happy CLI session takes of a share, and which sessions are offered. */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ShareSessionTest {
    private val directory = File(ApplicationProvider.getApplicationContext<android.content.Context>().cacheDir, "share-session").apply { mkdirs() }
    private val staging = AttachmentStaging(File(directory, "photos")) { File(Uri.parse(it.uri).path!!).inputStream() }

    private fun file(name: String, type: String, bytes: ByteArray = ByteArray(200)): AttachmentPreview {
        val file = File(directory, name).apply { writeBytes(bytes) }
        return AttachmentPreview(name, Uri.fromFile(file).toString(), 0, 0, type, file.length(), name)
    }

    private val photo by lazy {
        file("a.png", "image/png", java.io.ByteArrayOutputStream().also { Bitmap.createBitmap(20, 20, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray())
    }
    private val clip by lazy { file("b.mp4", "video/mp4") }
    private val paper by lazy { file("c.pdf", "application/pdf") }

    private fun taken(accepts: AttachAccepts, vararg files: AttachmentPreview) = forSession(files.toList(), accepts, staging)

    @Test
    fun picturesAloneUnlessTheSessionSaysMore() {
        val (staged, not) = taken(AttachAccepts.RelayPictures, photo, clip, paper)
        assertEquals("re-encoded as a picked one is", listOf("image/jpeg"), staged.attachments.map { it.mimeType })
        assertEquals(listOf(NotTaken("b.mp4", Takes.Pictures), NotTaken("c.pdf", Takes.Pictures)), not)
        assertEquals(emptyList<Any>(), staged.problems)
    }

    @Test
    fun nothingWhereItTakesNothing() {
        val (staged, not) = taken(AttachAccepts.None, photo, paper)
        assertEquals(emptyList<Any>(), staged.attachments)
        assertEquals(listOf(NotTaken("a.png", Takes.Words), NotTaken("c.pdf", Takes.Words)), not)
    }

    @Test
    fun whatItsOwnRuleListsWithinItsSize() {
        val accepts = AttachAccepts(photos = true, videos = false, files = true, maxFileBytes = 100, fileTypes = listOf("image/*", "application/pdf"))
        val small = file("d.pdf", "application/pdf", ByteArray(50))
        val (staged, not) = taken(accepts, small, paper, clip, file("e.zip", "application/zip"))
        assertEquals(listOf("d.pdf"), staged.attachments.map { it.name })
        assertEquals(listOf<StagingProblem>(StagingProblem.TooLarge("c.pdf", photo = false)), staged.problems)
        assertEquals(listOf("b.mp4", "e.zip"), not.map { it.name })
        assertTrue(not.all { it.takes == Takes.SomeFiles })
    }

    private fun session(id: String, at: Long, active: Boolean = true, more: String = "") = Session.from(
        SessionRecord(id, 1, 1, 1, active, 1, """{"path":"/home/me/app","host":"desk","summary":{"text":"$id","updatedAt":1},"lastMeaningfulMessageAt":$at$more}""", 1, null, 1, "", null),
    )

    @Test
    fun theSessionsHomeListsNewestActivityFirst() {
        val rig = ""","client":{"id":"rig","name":"Happy Agent","version":"1"}"""
        val sessions = listOf(
            session("ended", 90, active = false), session("a", 10), session("b", 30), session("archiving", 80),
            session("asleep", 20, active = false, more = rig), session("retired", 70, more = ""","lifecycleState":"archived""""),
        )
        val content = sessionPickerContent(SessionListInputs(sessions, emptyMap<String, Machine>(), archivingSessionIds = setOf("archiving")), ready = true, untitled = "New chat")
        assertEquals(listOf("b", "asleep", "a").map { ChatDestination.Session(it) }, content.order.recent)
        assertEquals("found by its project too", 3, content.found("app").first.size)
        assertTrue(content.settled && content.people.isEmpty())
    }
}
