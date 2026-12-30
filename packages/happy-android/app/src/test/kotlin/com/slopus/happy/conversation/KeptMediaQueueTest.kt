package com.slopus.happy.conversation

import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.media.MediaAutoDownload
import com.slopus.happy.media.MediaLibrary
import com.slopus.happy.media.PicturePlace
import com.slopus.happy.media.PictureQueue
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList

/** A chat's pictures are read in the connection's order, by where their tiles are; recordings and other files don't wait for them. */
class KeptMediaQueueTest {
    @get:Rule val folder = TemporaryFolder()

    @Test fun picturesWaitTheirTurnAndFilesDoNot() = runBlocking {
        val asked = CopyOnWriteArrayList<Int>()
        val answers = ConcurrentHashMap<Int, CompletableDeferred<Unit>>()
        fun answer(index: Int) = answers.getOrPut(index) { CompletableDeferred() }
        val library = MediaLibrary(folder.newFolder("media"))
        val kept = KeptMedia(
            library, "a1",
            range = { ref, _ ->
                asked += ref.index
                answer(ref.index).await()
                TransportResponse(206, mapOf("Content-Range" to "bytes 0-2/3"), byteArrayOf(ref.index.toByte(), 0, 0))
            },
            rules = MutableStateFlow(MediaAutoDownload()), scope = this, queue = PictureQueue(limit = 1),
        )
        fun ref(index: Int, kind: String) = MediaRef("t1", index, MediaItem(kind, "$index", ""))
        suspend fun until(count: Int) {
            withTimeout(5_000) { while (asked.size < count) delay(5) }
            // Long enough for one too many to show.
            delay(50)
            assertEquals(count, asked.size)
        }
        fun picture(index: Int, place: PicturePlace) = async(Dispatchers.Default) { withContext(place) { kept.picture(ref(index, "image")) } }

        val first = picture(0, PicturePlace(PictureQueue.Rank.Visible))
        until(1)
        val away = picture(1, PicturePlace())
        delay(50)
        val scrolledIn = PicturePlace()
        val here = picture(2, scrolledIn)
        until(1)
        scrolledIn.visible = true
        // A file a person opens is no picture: it goes at once.
        val file = async(Dispatchers.Default) { kept.file(ref(9, "file")) }
        until(2)
        assertEquals(listOf(0, 9), asked)
        answer(0).complete(Unit)
        until(3)
        assertEquals(2, asked.last())
        answer(2).complete(Unit)
        until(4)
        assertEquals(1, asked.last())
        answer(1).complete(Unit)
        answer(9).complete(Unit)
        for ((index, read) in listOf(0 to first, 1 to away, 2 to here, 9 to file)) assertArrayEquals(byteArrayOf(index.toByte(), 0, 0), read.await())
        library.stop()
    }
}
