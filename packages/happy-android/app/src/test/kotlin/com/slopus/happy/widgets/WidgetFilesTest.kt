package com.slopus.happy.widgets

import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.data.WriteSeal
import com.slopus.happy.media.PictureQueue
import java.io.IOException
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** A widget's files kept by their digest: asked for once by whatever names them, the least recently shown let go first. */
class WidgetFilesTest {
    @get:Rule val folder = TemporaryFolder()
    private val directory by lazy { folder.root.resolve("a.widgetfiles") }
    private val asked = CopyOnWriteArrayList<String>()
    private val seal = WriteSeal()
    private var rereads = 0
    private var answer: suspend (String) -> ByteArray = { error("not served") }

    /** As a process that has just started has them. */
    private fun files(limit: Long = WidgetFiles.LIMIT) = WidgetFiles(directory, seal, PictureQueue(), { path -> asked += path; answer(path) }, { rereads++ }, limit) { _, _ -> }

    private fun digest(text: String) = WidgetTexts.hashOf(text.toByteArray())

    private suspend fun WidgetFiles.text(path: String, digest: String) = read(path, digest)?.decodeToString()

    @Test fun oneDigestIsAskedForOnceWhateverNamesIt() = runBlocking {
        val first = CompletableDeferred<Unit>()
        answer = { first.await(); "picture".toByteArray() }
        val files = files()
        val all = List(8) { n -> async { files.text("/v0/widgets/w$n/media/$n", digest("picture")) } }
        while (asked.isEmpty()) kotlinx.coroutines.delay(5)
        first.complete(Unit)
        assertEquals(List(8) { "picture" }, all.awaitAll())
        assertEquals("another version, elsewhere in it", "picture", files.text("/v0/widgets/w1/media/9", digest("picture")))
        assertEquals("the next launch", "picture", files().text("/v0/widgets/w1/media/0", digest("picture")))
        assertEquals(1, asked.size)
        assertEquals(listOf(digest("picture")), directory.list()!!.toList())
    }

    @Test fun otherBytesAreNeitherShownNorKept() = runBlocking {
        answer = { "other".toByteArray() }
        assertNull(files().read("/x", digest("picture")))
        assertEquals(emptyList<String>(), directory.list().orEmpty().toList())
        answer = { "picture".toByteArray() }
        assertEquals("asked for again", "picture", files().text("/x", digest("picture")))
        for (strange in listOf("", "../../x", "7d79")) assertNull(strange, files().read("/x", strange))
        assertEquals(2, asked.size)
    }

    @Test fun oneTheServerNoLongerHasThereReadsTheWidgetsAgain() = runBlocking {
        answer = { throw IOException("offline") }
        assertNull(files().read("/x", digest("picture")))
        assertEquals(0, rereads)
        answer = { throw AgentApiException(404, "not_found", "No such file.") }
        assertNull(files().read("/x", digest("picture")))
        assertEquals(1, rereads)
    }

    @Test fun pastItsLimitTheLeastRecentlyShownGoFirst() = runBlocking {
        val texts = List(4) { "$it".repeat(10) }
        answer = { path -> texts[path.toInt()].toByteArray() }
        for (n in 0..2) {
            files(30).read("$n", digest(texts[n]))
            directory.resolve(digest(texts[n])).setLastModified(1_000L * (n + 1))
        }
        // Shown again, so the second is the oldest.
        files(30).read("0", digest(texts[0]))
        files(30).read("3", digest(texts[3]))
        assertEquals(setOf(0, 2, 3).map { digest(texts[it]) }.toSet(), directory.list()!!.toSet())
        assertEquals(4, asked.size)
    }

    @Test fun noneIsKeptAfterTheConnectionCloses() = runBlocking {
        answer = { "picture".toByteArray() }
        seal.close()
        assertEquals("picture", files().text("/x", digest("picture")))
        assertFalse(directory.exists())
    }
}
