package com.slopus.happy.agent

import com.slopus.happy.media.PictureQueue
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.util.concurrent.CopyOnWriteArrayList

/** A bot's or project's picture is read over the tunnel once, then from memory, and on the next start from disk. */
class AgentPicturesTest {
    @get:Rule val folder = TemporaryFolder()

    @Test
    fun aPictureReadOnceComesFromDiskOnTheNextStartWithNoNetwork() = runBlocking {
        val directory = folder.newFolder("c1.pictures")
        val asked = mutableListOf<String>()
        val online = AgentPictures("c1", directory) { path -> asked += path; byteArrayOf(1, 2, 3) }
        assertArrayEquals(byteArrayOf(1, 2, 3), online.read("/v0/bots/b1/avatar", "th1"))
        assertArrayEquals(byteArrayOf(1, 2, 3), online.read("/v0/bots/b1/avatar", "th1"))
        assertEquals(listOf("/v0/bots/b1/avatar"), asked)

        val offline = AgentPictures("c1", directory) { error("no network") }
        assertArrayEquals(byteArrayOf(1, 2, 3), offline.read("/v0/bots/b1/avatar", "th1"))
        // What is here says so without asking; what isn't is nothing.
        assertArrayEquals(byteArrayOf(1, 2, 3), AgentPictures("c1", directory) { error("no network") }.held("/v0/bots/b1/avatar", "th1"))
        assertEquals(null, offline.held("/v0/bots/b1/avatar", "th2"))
        // A changed picture has a new ThumbHash: not the kept one.
        val changed = AgentPictures("c1", directory) { byteArrayOf(9) }
        assertArrayEquals(byteArrayOf(9), changed.read("/v0/bots/b1/avatar", "th2"))
    }

    @Test
    fun rowsWithOneFaceShareOneReadAndKeptPicturesNeverWait() = runBlocking {
        val directory = folder.newFolder("c2.pictures")
        AgentPictures("c2", directory) { byteArrayOf(5) }.read("/v0/bots/kept/avatar", "th")
        val asked = CopyOnWriteArrayList<String>()
        val answer = CompletableDeferred<ByteArray>()
        // A queue with one place, held by the face being read.
        val pictures = AgentPictures("c2", directory, PictureQueue(limit = 1)) { path -> asked += path; answer.await() }
        val rows = List(5) { async { pictures.read("/v0/bots/b1/avatar", "th1") } }
        while (asked.isEmpty()) delay(5)
        assertArrayEquals(byteArrayOf(5), withTimeout(2_000) { pictures.read("/v0/bots/kept/avatar", "th") })
        answer.complete(byteArrayOf(1))
        rows.forEach { assertArrayEquals(byteArrayOf(1), it.await()) }
        assertEquals(listOf("/v0/bots/b1/avatar"), asked)
    }
}
