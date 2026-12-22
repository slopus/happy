package com.slopus.happy.agent

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.net.ConnectException
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket

/** ChatGPT's loopback (contract §5) over real sockets on 127.0.0.1. */
class LoopbackServerTest {
    private val pages = LoopbackPages("Signed in", "Return to Happy to finish.", "Sign-in didn't finish", "Return to Happy to try again.", "Return to Happy")

    private val loopback = CloudLoopback(listOf(0), "/auth/callback")

    /** One request as a browser sends it; the status line and the body that came back. */
    private fun get(port: Int, target: String, method: String = "GET"): Pair<String, String> = Socket("127.0.0.1", port).use { socket ->
        socket.soTimeout = 5_000
        socket.getOutputStream().write("$method $target HTTP/1.1\r\nHost: 127.0.0.1:$port\r\nAccept: text/html\r\n\r\n".toByteArray())
        val answer = socket.getInputStream().readBytes().decodeToString()
        answer.substringBefore("\r\n") to answer.substringAfter("\r\n\r\n")
    }

    @Test
    fun itListensOnLoopbackOnlyAtTheFirstFreePort() {
        // Keep both ports bound throughout. A probe followed by a second bind races other test workers.
        ServerSocket(0, 1, InetAddress.getByName("127.0.0.1")).use { busy ->
            val server = LoopbackServer.bind(loopback.copy(ports = listOf(busy.localPort, 0)), pages)!!
            try {
                assertEquals("127.0.0.1", server.boundAddress.hostAddress)
                assertTrue(server.port > 0 && server.port != busy.localPort)
                assertNull(LoopbackServer.bind(loopback.copy(ports = listOf(busy.localPort, server.port)), pages))
            } finally {
                server.close()
            }
        }
    }

    @Test
    fun otherPathsAre404AnotherStateIsIgnoredAndTheCallbackIsForwardedOnce() = runBlocking {
        var closes = 0
        val server = LoopbackServer.bind(loopback, pages, onClose = { closes++ })!!
        val port = server.port
        val forwarded = async(Dispatchers.IO) { server.await("st/a1") }
        assertEquals("HTTP/1.1 404 Not Found", get(port, "/favicon.ico").first)
        assertEquals("HTTP/1.1 404 Not Found", get(port, "/auth/callback/../x?state=st%2Fa1").first)
        assertEquals("HTTP/1.1 404 Not Found", get(port, "/auth/callback?code=c&state=st%2Fa1", method = "POST").first)
        assertEquals("HTTP/1.1 400 Bad Request", get(port, "/auth/callback?code=c&state=other").first)
        assertEquals("HTTP/1.1 400 Bad Request", get(port, "/auth/callback?code=c").first)
        // A preconnect that never sends holds nothing up.
        Socket("127.0.0.1", port).use { silent ->
            assertFalse(forwarded.isCompleted)
            val (status, page) = get(port, "/auth/callback?code=c0de&state=st%2Fa1")
            assertEquals("HTTP/1.1 200 OK", status)
            assertTrue(page.contains("<h1>Signed in</h1>"))
            assertTrue(page.contains("href=\"${LoopbackServer.RETURN}\""))
            // Self-contained: nothing loaded from anywhere.
            assertFalse(page.contains("<script") || page.contains("src="))
            assertEquals("http://127.0.0.1:$port/auth/callback?code=c0de&state=st%2Fa1", withTimeout(5_000) { forwarded.await() })
            assertEquals(-1, silent.getInputStream().read())
        }
        // Closed once it has it: nothing answers a second call.
        try {
            get(port, "/auth/callback?code=c0de&state=st%2Fa1")
            fail("Still listening")
        } catch (_: ConnectException) {
        }
        assertEquals(1, closes)
    }

    @Test
    fun aRefusalGetsTheFailurePageAndIsForwardedToo() = runBlocking {
        val server = LoopbackServer.bind(loopback, pages)!!
        val forwarded = async(Dispatchers.IO) { server.await("s1") }
        val (status, page) = get(server.port, "/auth/callback?error=access_denied&error_description=No%20%3Cthanks%3E&state=s1")
        assertEquals("HTTP/1.1 200 OK", status)
        assertTrue(page.contains("<h1>Sign-in didn't finish</h1>"))
        assertFalse(page.contains("<thanks>"))
        assertEquals("http://127.0.0.1:${server.port}/auth/callback?error=access_denied&error_description=No%20%3Cthanks%3E&state=s1", withTimeout(5_000) { forwarded.await() })
    }

    @Test
    fun closedWithoutACallbackTheWaitEnds() = runBlocking {
        val server = LoopbackServer.bind(loopback, pages)!!
        val waiting = async(Dispatchers.IO) { runCatching { server.await("s1") } }
        Thread.sleep(100)
        server.close()
        val result = withTimeout(5_000) { waiting.await() }
        assertNotNull(result.exceptionOrNull())
    }
}
