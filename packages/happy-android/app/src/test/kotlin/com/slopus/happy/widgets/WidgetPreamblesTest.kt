package com.slopus.happy.widgets

import com.slopus.happy.agent.AgentClient
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.connection.TransportStream
import com.slopus.happy.data.WriteSeal
import java.io.IOException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withTimeoutOrNull
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Preambles kept by their hash: asked for once, from disk after, refused where the bytes differ, asked again after a failure. */
class WidgetPreamblesTest {
    @get:Rule val folder = TemporaryFolder()
    private val directory by lazy { folder.root.resolve("a.preambles") }

    /** The server's preambles by path, and what it was asked, as this member. */
    private class Server : Transport {
        val served = HashMap<String, String>()
        val asked = java.util.concurrent.CopyOnWriteArrayList<String>()
        var fails = 0
        var held: CompletableDeferred<Unit>? = null

        fun serve(text: String): String = WidgetPreambles.hashOf(text.toByteArray()).also { served["/v0/widgets/preambles/$it"] = text }

        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
            asked += "$method $path as $credential"
            held?.await()
            if (fails > 0) { fails--; throw IOException("offline") }
            return served[path]?.let { TransportResponse(200, body = it.toByteArray()) }
                ?: TransportResponse(404, body = """{"error":"No such preamble.","code":"not_found"}""".toByteArray())
        }

        override suspend fun stream(path: String, credential: String, headers: Map<String, String>, silenceMillis: Long): TransportStream = error("no stream")
        override suspend fun close() {}
    }

    private val server = Server()
    private var rereads = 0
    private val seal = WriteSeal()

    /** As a process that has just started has them. */
    private fun preambles(onReread: () -> Unit = {}): WidgetPreambles {
        val client = AgentClient(server, "bearer")
        return WidgetPreambles(directory, seal, { path -> client.send("GET", path).body }, { rereads++; onReread() }) { _, _ -> }
    }

    @Test fun itIsAskedForOnceAndReadFromDiskAfter() = runTest {
        val hash = server.serve("x = 'é'")
        val first = preambles()
        assertEquals("x = 'é'", first.text(hash))
        assertEquals("x = 'é'", first.text(hash))
        assertEquals(listOf("GET /v0/widgets/preambles/$hash as bearer"), server.asked)
        server.served.clear()
        assertEquals("the next launch asks nothing", "x = 'é'", preambles().text(hash))
        assertEquals(1, server.asked.size)
        val newer = server.serve("x = 2")
        assertEquals("another hash is another preamble", "x = 2", preambles().text(newer))
        assertEquals(2, server.asked.size)
        assertEquals(setOf(hash, newer), directory.list()!!.toSet())
    }

    @Test fun manyWaitersAskOnce() = runTest {
        val hash = server.serve("x = 1")
        server.held = CompletableDeferred()
        val preambles = preambles()
        val all = List(20) { async { preambles.text(hash) } }
        testScheduler.runCurrent()
        // One that stops waiting takes nothing from the others.
        all[0].cancel()
        launch { server.held!!.complete(Unit) }
        assertEquals(List(19) { "x = 1" }, all.drop(1).awaitAll())
        assertTrue("one at a time, once each: ${server.asked}", server.asked.size <= 2)
    }

    @Test fun bytesOfAnotherHashAreNeverUsedNorKept() = runTest {
        val hash = server.serve("x = 1")
        server.served["/v0/widgets/preambles/$hash"] = "x = 666"
        assertNull(withTimeoutOrNull(5_000) { preambles().text(hash) })
        assertTrue("asked again, with room between: ${server.asked}", server.asked.size in 2..4)
        assertEquals(emptyList<String>(), directory.list().orEmpty().toList())
        // Spoiled on disk: gone, and asked for again.
        server.serve("x = 1")
        assertEquals("x = 1", preambles().text(hash))
        directory.resolve(hash).writeText("x = 666")
        val asked = server.asked.size
        assertEquals("x = 1", preambles().text(hash))
        assertEquals(asked + 1, server.asked.size)
        assertEquals("x = 1", directory.resolve(hash).readText())
    }

    @Test fun aFailureIsTriedAgainLaterEachTime() = runTest {
        val hash = server.serve("x = 1")
        server.fails = 4
        assertEquals("x = 1", preambles().text(hash))
        assertEquals(5, server.asked.size)
        // 1, 2, 4 and 8 s, give or take a quarter.
        assertTrue("$currentTime", currentTime in 11_250..18_750)
        assertEquals(0, rereads)
    }

    @Test fun aHashTheServerNoLongerHasReadsTheWidgetsAgain() = runTest {
        val gone = WidgetPreambles.hashOf("old".toByteArray())
        // While a deploy rolls out, another node may have it.
        assertEquals("old", preambles(onReread = { server.serve("old") }).text(gone))
        assertEquals(1, rereads)
        assertEquals(2, server.asked.size)
    }

    @Test fun onlyTheLastFewAreKeptAndNoneAfterTheConnectionCloses() = runTest {
        val hashes = List(6) { n ->
            server.serve("x = $n").also { hash ->
                preambles().text(hash)
                directory.resolve(hash).setLastModified(1_000L * (n + 1))
                // The first stays in use.
                if (n == 3) { preambles().text(server.serve("x = 0")); directory.resolve(server.serve("x = 0")).setLastModified(4_500) }
            }
        }
        assertEquals(setOf(hashes[0], hashes[3], hashes[4], hashes[5]), directory.list()!!.toSet())
        seal.close()
        directory.deleteRecursively()
        assertEquals("x = 9", preambles().text(server.serve("x = 9")))
        assertFalse(directory.exists())
    }

    @Test fun onlyAHashNamesAFile() {
        val hash = "0123456789abcdef".repeat(4)
        assertEquals(hash, WidgetPreambles.hash(hash))
        for (strange in listOf(null, "", "../../x", hash.uppercase(), hash.drop(1), "${hash}0", "$hash\n")) assertNull(strange, WidgetPreambles.hash(strange))
    }
}
