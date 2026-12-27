package com.slopus.happy.share

import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import androidx.core.net.toUri
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.attachments.AttachmentPreview
import com.slopus.happy.attachments.StagingProblem
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.GraphicsMode
import java.io.ByteArrayOutputStream
import java.io.File

/** What a share's files become: whose bytes are read, how much, under which name, as what. */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class SharedReaderTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val directory = File(context.cacheDir, "shares/test").apply { deleteRecursively() }
    private val files = ShareFiles.install()
    private val png = ByteArrayOutputStream().also { Bitmap.createBitmap(40, 30, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
    private val mp4 = byteArrayOf(0, 0, 0, 24) + "ftypmp42".toByteArray() + ByteArray(40)

    private fun read(vararg uris: Uri, fileLimit: Long = 10_000, photoLimit: Long = 5_000, isVideo: (File) -> Boolean = { true }) = runBlocking {
        SharedReader(context.contentResolver, directory, SharedAddresses.of(context), fileLimit, photoLimit, isVideo).read(ShareRequest(uris.toList(), "Words"))
    }

    private fun AttachmentPreview.file() = File(Uri.parse(uri).path!!)
    private val left get() = directory.walkTopDown().filter { it.isFile }.map { it.name }.toList()

    @Test
    fun eachIsCopiedInOrderAsWhatItsBytesAre() {
        val shared = read(
            files.put("1", png, "holiday.png", "image/png"), files.put("2", mp4, "clip.mp4", "video/mp4"),
            files.put("3", "ogg".toByteArray(), "note.ogg", "audio/ogg"), files.put("4", "%PDF".toByteArray(), "plan.pdf", "application/pdf"),
        )
        assertEquals("Words", shared.text)
        assertEquals(listOf("holiday.png" to "image/png", "clip.mp4" to "video/mp4", "note.ogg" to "audio/ogg", "plan.pdf" to "application/pdf"), shared.files.map { it.name to it.mimeType })
        assertArrayEquals(png, shared.files[0].file().readBytes())
        assertTrue("in the app's own cache", shared.files.all { it.file().path.startsWith(directory.path) })
        assertEquals(emptyList<StagingProblem>(), shared.problems)
    }

    @Test
    fun theDeclaredTypeIsNotTrusted() {
        val shared = read(
            files.put("1", "#!/bin/sh".toByteArray(), "photo.jpg", "image/jpeg"), files.put("2", png, "doc", "application/pdf"),
            files.put("3", "text".toByteArray(), "clip.mp4", "video/mp4"), files.put("4", "x".toByteArray(), "x", "im age/<b>"), isVideo = { false },
        )
        assertEquals(listOf("application/octet-stream", "image/png", "application/octet-stream", "application/octet-stream"), shared.files.map { it.mimeType })
        assertEquals("a picture under any name is one", "doc.png", shared.files[1].name)
    }

    @Test
    fun contactsAndPassesKeepTheirKind() {
        val shared = read(files.put("1", "BEGIN:VCARD".toByteArray(), "Ann Lee", "text/x-vcard"), files.put("2", "PK".toByteArray(), "Boarding pass", "application/vnd.apple.pkpass"), files.put("3", "PK".toByteArray(), "b.pkpass", null))
        assertEquals(listOf("Ann Lee.vcf", "Boarding pass.pkpass", "b.pkpass"), shared.files.map { it.name })
        assertEquals("application/vnd.apple.pkpass", shared.files[2].mimeType)
    }

    @Test
    fun namesNeverLeaveTheirFolder() {
        val shared = read(
            files.put("1", "a".toByteArray(), "../../shared_prefs/agent.xml", "text/xml"), files.put("2", "b".toByteArray(), "..", "text/plain"),
            files.put("3", "c".toByteArray(), "a\u0000b\nc.txt", "text/plain"), files.put("4", "d".toByteArray(), "..\\..\\evil.txt", "text/plain"),
            files.put("5", "e".toByteArray(), "invoice\u202Efdp.exe", "application/octet-stream"), files.put("6", "f".toByteArray(), "share.json", "application/json"),
            "content://${ShareFiles.AUTHORITY}/%2e%2e%2f%2e%2e%2fx".toUri().also { files.items[it.path!!] = ShareFiles.Item("g".toByteArray(), null, "text/plain") },
        )
        assertEquals(listOf("agent.xml", "attachment.txt", "abc.txt", "evil.txt", "invoicefdp.exe", "share.json", "x.txt"), shared.files.map { it.name })
        for ((index, file) in shared.files.withIndex()) assertEquals(File(directory, "$index/${file.name}").canonicalPath, file.file().canonicalPath)
    }

    @Test
    fun theLimitHoldsAsTheBytesComeWhateverWasClaimed() {
        val shared = read(
            files.put("1", ByteArray(10_001), "liar.bin", "application/octet-stream", size = 5), files.put("2", ByteArray(1), "huge.bin", "application/octet-stream", size = 1_000_000),
            files.put("3", ByteArray(10_000), "fits.bin", "application/octet-stream", size = null), files.put("4", png + ByteArray(6_000), "photo.png", "application/octet-stream"),
        )
        assertEquals(listOf("fits.bin"), shared.files.map { it.name })
        assertEquals(listOf(StagingProblem.TooLarge("liar.bin", false), StagingProblem.TooLarge("huge.bin", false), StagingProblem.TooLarge("photo.png", true)), shared.problems)
        assertEquals("nothing is left of them", listOf("fits.bin"), left)
        assertTrue("one said to be too large isn't opened", "/2" !in files.opened)
    }

    @Test
    fun whatCannotBeReadIsNamedAndTheRestKept() {
        val own = "${context.packageName}.conversation.media"
        val private = ShareFiles.install(own).also { it.put("secret.txt", "key".toByteArray(), "secret.txt", "text/plain") }
        val shared = read(
            "file:///data/data/${context.packageName}/secret.txt".toUri(), "content://$own/secret.txt".toUri(), files.put("gone", ByteArray(1), "locked.pdf", "application/pdf", refuses = true),
            "content://nobody.at.all/x".toUri(), files.put("empty", ByteArray(0), "empty.txt", "text/plain"), files.put("ok", "ok".toByteArray(), "ok.txt", "text/plain"),
        )
        assertEquals(listOf("ok.txt"), shared.files.map { it.name })
        assertEquals(listOf("secret.txt", "secret.txt", "locked.pdf", "x", "empty.txt").map { StagingProblem.Unreadable(it) }, shared.problems)
        assertEquals("Happy's own provider was never asked", emptyList<String>(), private.opened)
    }

    @Test
    fun pastTheMostAnyChatTakesTheRestAreCounted() {
        val shared = read(*Array(23) { files.put("$it", "x".toByteArray(), "$it.txt", "text/plain") })
        assertEquals(20 to 3, shared.files.size to shared.leftOut)
        assertEquals("0.txt", shared.files.first().name)
    }

    @Test
    fun itComesBackFromItsOwnCopy() {
        val shared = read(files.put("1", png, "holiday.png", "image/png"), "file:///x.bin".toUri())
        KeptShare.write(directory, shared)
        val again = KeptShare.read(directory)!!.content(directory)
        assertEquals(shared.files.map { it.copy(id = "") }, again.files.map { it.copy(id = "") })
        assertEquals(shared.copy(files = emptyList()), again.copy(files = emptyList()))
    }
}
