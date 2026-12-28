package com.slopus.happy.agent

import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.ui.files.openContextLink
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayOutputStream

class ContextFilesTest {
    private class Server(vararg val answers: TransportResponse) : Transport {
        val requests = mutableListOf<String>()
        val ranges = mutableListOf<String?>()
        val validators = mutableListOf<String?>()
        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
            assertEquals("GET", method)
            assertEquals("device-token", credential)
            assertNull(body)
            assertEquals(if ("/file-tree?" in path) RequestCategory.Query else RequestCategory.File, category)
            requests += path
            ranges += headers["Range"]
            validators += headers["If-Range"]
            return answers[requests.lastIndex]
        }

        override suspend fun close() {}
        fun client(cloud: Boolean = true) = AgentClient(this, "device-token", cloud)
    }

    @Test fun `destinations decode per segment once, malformed links never navigate`() {
        assertEquals("/context/概要/α +%20.pdf", ContextFiles.link("/context/概要/%CE%B1%20+%2520.pdf"))
        for (path in listOf("/context", "/local/a", "/contextx/a", "/computer/id/a", "//context/a", "https://host/context/a",
            "/context/", "/context//a", "/context/./a", "/context/../a", "/context/%2e%2E/a", "/context/a%2fb", "/context/a%5Cb",
            "/context/a%00b", "/context/%FF", "/context/%", "/context/a?computerId=x", "/context/a#fragment")) {
            assertNull(path, ContextFiles.link(path))
            if (path.startsWith("/context/")) assertTrue(openContextLink(path, true, "c", "a") { error(path) })
        }
        assertFalse(openContextLink("/context/a", false, "c", "a") { error("local") })
    }

    @Test fun `raw ranges use the open agent and never send a computer`() = runBlocking {
        val server = Server(
            TransportResponse(206, mapOf("content-range" to "bytes 0-1/4", "etag" to "\"first\""), byteArrayOf(0, 1)),
            TransportResponse(206, mapOf("content-range" to "bytes 2-3/4", "etag" to "\"first\""), byteArrayOf(-1, 4)),
        )
        val out = ByteArrayOutputStream()
        val path = ContextFiles.link("/context/folder/a%20b+%26%2520.pdf")!!
        ContextFiles(server.client(), "child").download(path, out)
        assertArrayEquals(byteArrayOf(0, 1, -1, 4), out.toByteArray())
        assertEquals(List(2) { "/v0/agents/child/file?path=%2Fcontext%2Ffolder%2Fa%20b%2B%26%2520.pdf&download=true" }, server.requests)
        assertEquals(listOf("bytes=0-4194303", "bytes=2-3"), server.ranges)
        assertEquals(listOf(null, "\"first\""), server.validators)
    }

    @Test fun `a replacement of the same length is never appended, even if the server ignores If-Range`() = runBlocking {
        val first = TransportResponse(206, mapOf("content-range" to "bytes 0-1/4", "etag" to "\"first\""), byteArrayOf(0, 1))
        for (changed in listOf(
            TransportResponse(200, mapOf("etag" to "\"new\""), byteArrayOf(4, 5, 6, 7)),
            TransportResponse(206, mapOf("content-range" to "bytes 2-3/4", "etag" to "\"new\""), byteArrayOf(6, 7)),
            TransportResponse(416, mapOf("content-range" to "bytes */0")),
        )) {
            val server = Server(first, changed)
            val out = ByteArrayOutputStream()
            assertTrue(runCatching { ContextFiles(server.client(), "child").download("/context/a", out) }.isFailure)
            assertEquals(listOf(null, "\"first\""), server.validators)
            assertArrayEquals(byteArrayOf(0, 1), out.toByteArray())
        }
    }

    @Test fun `only an initially empty file is a successful 416, or a zero byte 200`() = runBlocking {
        for (empty in listOf(TransportResponse(416, mapOf("content-range" to "bytes */0")), TransportResponse(200))) {
            val out = ByteArrayOutputStream()
            ContextFiles(Server(empty).client(), "task").download("/context/empty.txt", out)
            assertEquals(0, out.size())
        }
        val refused = Server(TransportResponse(416, mapOf("content-range" to "bytes */1")))
        assertTrue(runCatching { ContextFiles(refused.client(), "task").download("/context/a", ByteArrayOutputStream()) }.exceptionOrNull() is AgentApiException)
    }

    @Test fun `browse the root and page a folder, ignoring paths outside it`() = runBlocking {
        val server = Server(
            TransportResponse(200, body = """{"entries":[{"name":"a b","path":"/context/a b","type":"directory"},{"name":"x","path":"/local/x","type":"file"},{"name":"y","path":"/context/sibling/y","type":"file"}],"nextCursor":null}""".toByteArray()),
            TransportResponse(200, body = """{"entries":[{"name":"%20","path":"/context/a b/%20","type":"file","size":3}],"nextCursor":"next"}""".toByteArray()),
        )
        val files = ContextFiles(server.client(), "task")
        val folder = files.tree("/context", null).entries.single()
        assertTrue(folder.directory)
        val page = files.tree(folder.path, "a&+")
        assertEquals("next", page.nextCursor)
        assertEquals("/context/a b/%20", page.entries.single().path)
        assertEquals(listOf("/v0/agents/task/file-tree?path=%2Fcontext&limit=500", "/v0/agents/task/file-tree?path=%2Fcontext%2Fa%20b&cursor=a%26%2B&limit=500"), server.requests)
    }

    @Test fun `refuse local clients and unrelated roots before transport`() = runBlocking {
        val server = Server()
        assertTrue(runCatching { ContextFiles(server.client(false), "agent") }.isFailure)
        val files = ContextFiles(server.client(), "agent")
        for (path in listOf("/local/private", "/context/../x", "/context/a\\x", "context/relative")) {
            assertTrue(runCatching { files.tree(path, null) }.isFailure)
            assertTrue(runCatching { files.download(path, ByteArrayOutputStream()) }.isFailure)
        }
        assertTrue(server.requests.isEmpty())
    }
}
