package com.slopus.happy.media

import com.slopus.happy.media.PictureQueue.Rank
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancel
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException
import java.util.concurrent.atomic.AtomicInteger

/** What is on screen is read first, a few at a time, and what nobody waits for gives up its place (iOS's `PictureQueueTests`). */
@OptIn(ExperimentalCoroutinesApi::class)
class PictureQueueTest {
    /** A server that answers when told to. */
    private class Server {
        val started = mutableListOf<String>()
        val cancelled = mutableListOf<String>()
        private val held = HashMap<String, CompletableDeferred<Unit>>()

        suspend fun read(key: String): String {
            started += key
            val answer = CompletableDeferred<Unit>().also { held[key] = it }
            try {
                answer.await()
            } catch (e: kotlinx.coroutines.CancellationException) {
                cancelled += key
                throw e
            }
            return key
        }

        fun answer(key: String) { held.remove(key)?.complete(Unit) }
    }

    private val server = Server()

    private fun TestScope.queue(limit: Int, offscreen: Int = 2) = PictureQueue(limit, offscreen, StandardTestDispatcher(testScheduler))

    // Not a child of the test: a failed read is the test's to look at.
    private fun TestScope.ask(queue: PictureQueue, key: String, place: PicturePlace): Deferred<String> =
        CoroutineScope(StandardTestDispatcher(testScheduler) + place).async { queue.read(key) { server.read(key) } }.also { runCurrent() }

    private fun TestScope.answer(key: String) {
        server.answer(key)
        runCurrent()
    }

    private fun here() = PicturePlace(Rank.Visible)
    private fun away() = PicturePlace(Rank.Nearby)

    @Test fun `six at once and two of them off screen`() = runTest {
        val queue = PictureQueue(context = StandardTestDispatcher(testScheduler))
        repeat(8) { ask(queue, "away$it", away()) }
        assertEquals(listOf("away0", "away1"), server.started)
        repeat(8) { ask(queue, "here$it", here()) }
        assertEquals(listOf("away0", "away1", "here0", "here1", "here2", "here3"), server.started)
        queue.close()
    }

    /** Happy Cloud's reads share a connection, so more go at once. */
    @Test fun `how many at once goes by how they are read`() = runBlocking {
        for ((cloud, limit, offscreen) in listOf(Triple(false, 6, 2), Triple(true, 16, 6))) {
            val queue = PictureQueue.reading(cloud)
            val started = AtomicInteger()
            suspend fun settles(count: Int) {
                withTimeout(5_000) { while (started.get() < count) delay(5) }
                // Long enough for one too many to show.
                delay(50)
                assertEquals("cloud $cloud", count, started.get())
            }
            val rows = CoroutineScope(Dispatchers.IO)
            fun ask(name: String, rank: Rank) = repeat(20) { row ->
                rows.launch(PicturePlace(rank)) { queue.read("$name$row") { started.incrementAndGet(); awaitCancellation() } }
            }
            ask("away", Rank.Nearby)
            settles(offscreen)
            ask("here", Rank.Visible)
            settles(limit)
            rows.cancel()
            queue.close()
        }
    }

    @Test fun `the visible go first in the order asked and then the rest`() = runTest {
        val queue = queue(limit = 2, offscreen = 1)
        val first = ask(queue, "first", here())
        val second = ask(queue, "second", here())
        val background = ask(queue, "background", PicturePlace(Rank.Background))
        val away = ask(queue, "away", away())
        val here1 = ask(queue, "here1", here())
        val here2 = ask(queue, "here2", here())
        assertEquals(listOf("first", "second"), server.started)
        answer("first")
        assertEquals("here1", server.started.last())
        answer("second")
        assertEquals("here2", server.started.last())
        answer("here1")
        assertEquals("away", server.started.last())
        // One place off screen, however many are free.
        answer("here2")
        assertEquals("away", server.started.last())
        answer("away")
        assertEquals("background", server.started.last())
        answer("background")
        assertEquals(listOf("first", "second", "background", "away", "here1", "here2"), listOf(first, second, background, away, here1, here2).map { it.await() })
        assertEquals(6, server.started.size)
    }

    @Test fun `scrolling while waiting changes who is next`() = runTest {
        val queue = queue(limit = 1, offscreen = 1)
        val second = here()
        val third = away()
        ask(queue, "first", here())
        ask(queue, "second", second)
        ask(queue, "third", third)
        second.visible = false
        third.visible = true
        runCurrent()
        assertEquals(listOf("first"), server.started)
        answer("first")
        assertEquals(listOf("first", "third"), server.started)
        answer("third")
        assertEquals(listOf("first", "third", "second"), server.started)
        queue.close()
    }

    @Test fun `one that comes on screen starts at once where there is room`() = runTest {
        val queue = queue(limit = 3, offscreen = 1)
        val row = away()
        ask(queue, "away", away())
        ask(queue, "row", row)
        assertEquals(listOf("away"), server.started)
        row.visible = true
        runCurrent()
        assertEquals(listOf("away", "row"), server.started)
        queue.close()
    }

    @Test fun `one read is shared and outlives one of its waiters`() = runTest {
        val queue = queue(limit = 2)
        val gone = ask(queue, "face", here())
        val stays = ask(queue, "face", away())
        gone.cancelAndJoin()
        answer("face")
        assertEquals("face", stays.await())
        assertEquals(listOf("face"), server.started)
        assertTrue(server.cancelled.isEmpty())
    }

    @Test fun `a shared read goes as soon as its best waiter`() = runTest {
        val queue = queue(limit = 1)
        ask(queue, "first", here())
        ask(queue, "shared", away())
        ask(queue, "here", here())
        ask(queue, "shared", here())
        answer("first")
        assertEquals(listOf("first", "shared"), server.started)
        queue.close()
    }

    @Test fun `a waiting read nobody wants is never started`() = runTest {
        val queue = queue(limit = 1)
        ask(queue, "first", here())
        val gone = ask(queue, "gone", here())
        gone.cancelAndJoin()
        val last = ask(queue, "last", here())
        answer("first")
        assertEquals(listOf("first", "last"), server.started)
        answer("last")
        assertEquals("last", last.await())
    }

    @Test fun `a read under way gives way only to a visible one`() = runTest {
        val queue = queue(limit = 1)
        ask(queue, "gone", here()).cancelAndJoin()
        ask(queue, "nearby", away())
        assertEquals(listOf("gone"), server.started)
        assertTrue(server.cancelled.isEmpty())
        ask(queue, "visible", here())
        assertEquals(listOf("gone"), server.cancelled)
        assertEquals(listOf("gone", "visible"), server.started)
        answer("visible")
        assertEquals(listOf("gone", "visible", "nearby"), server.started)
        queue.close()
    }

    @Test fun `a read somebody waits for is never cancelled for another`() = runTest {
        val queue = queue(limit = 1)
        ask(queue, "nearby", away())
        ask(queue, "visible", here())
        assertEquals(listOf("nearby"), server.started)
        assertTrue(server.cancelled.isEmpty())
        queue.close()
    }

    @Test fun `a failed read says why, frees its place and can be asked for again`() = runTest {
        val queue = queue(limit = 1)
        val failure = runCatching { queue.read("face") { throw IOException("refused") } }.exceptionOrNull()
        assertEquals("refused", failure?.message)
        assertEquals("bytes", queue.read("face") { "bytes" })
        // The read's own cancellation (a deadline inside it) isn't its waiter's.
        val ended = runCatching { queue.read("late") { throw kotlinx.coroutines.CancellationException("inner") } }.exceptionOrNull()
        assertTrue(ended is IOException)
    }

    @Test fun `closing ends every wait`() = runTest {
        val queue = queue(limit = 1)
        val asked = listOf(ask(queue, "running", here()), ask(queue, "waiting", here()))
        queue.close()
        runCurrent()
        assertEquals(listOf("running"), server.cancelled)
        asked.forEach { assertTrue(runCatching { it.await() }.exceptionOrNull() is IOException) }
        assertTrue(runCatching { queue.read("after") { "" } }.exceptionOrNull() is IOException)
    }

    @Test fun `a file read for others stands where the best of them is`() = runTest {
        val queue = queue(limit = 1)
        val places = PicturePlaces()
        assertEquals(Rank.Background, places.rank)
        val row = away()
        val done = CompletableDeferred<Unit>()
        val waiting = CoroutineScope(StandardTestDispatcher(testScheduler) + row).async { places.waiting(queue) { done.await() } }
        runCurrent()
        assertEquals(Rank.Nearby, places.rank)
        row.visible = true
        assertEquals(Rank.Visible, places.rank)
        waiting.cancelAndJoin()
        assertEquals(Rank.Background, places.rank)
        places.requested = true
        assertEquals(Rank.Visible, places.rank)
    }
}
