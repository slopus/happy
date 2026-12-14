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
import java.io.IOException
import java.net.ConnectException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket

/** ChatGPT's loopback (contract §5) over real sockets on 127.0.0.1. */
class LoopbackServerTest {
    private val pages = LoopbackPages("Signed in", "Return to Happy to finish.", "Sign-in didn't finish", "Return to Happy to try again.", "Return to Happy")

    /** Two ports free a moment ago, in place of 1455 and 1457, which a Codex CLI on the machine may hold. */
    private fun freePorts(): List<Int> = List(2) { ServerSocket(0, 1, InetAddress.getByName("127.0.0.1")).use { it.localPort } }.distinct()

    /** One request as a browser sends it; the status line and the body that came back. */
    private fun get(port: Int, target: String, method: String = "GET"): Pair<String, String> = Socket("127.0.0.1", port).use { socket ->
        socket.soTimeout = 5_000
        socket.getOutputStream().write("$method $target HTTP/1.1\r\nHost: 127.0.0.1:$port\r\nAccept: text/html\r\n\r\n".toByteArray())
        val answer = socket.getInputStream().readBytes().decodeToString()
        answer.substringBefore("\r\n") to answer.substringAfter("\r\n\r\n")
    }

    @Test
    fun itListensOnLoopbackOnlyAtTheFirstFreePort() {
        val (first, second) = freePorts()
        ServerSocket(first, 1, InetAddress.getByName("127.0.0.1")).use {
            val server = LoopbackServer.bind(CloudLoopback(listOf(first, second), "/auth/callback"), pages)!!
            assertEquals(second, server.port)
            server.close()
        }
        val server = LoopbackServer.bind(CloudLoopback(listOf(first, second), "/auth/callback"), pages)!!
        assertEquals(first, server.port)
        // Not on any other address of the machine.
        val elsewhere = java.net.NetworkInterface.getNetworkInterfaces().toList().flatMap { it.inetAddresses.toList() }
            .firstOrNull { it is java.net.Inet4Address && !it.isLoopbackAddress }
        if (elsewhere != null) {
            try {
                Socket().use { it.connect(InetSocketAddress(elsewhere, first), 1_000) }
                fail("Reachable at $elsewhere")
            } catch (_: IOException) {
            }
        }
        server.close()
        ServerSocket(first, 1, InetAddress.getByName("127.0.0.1")).use { _ ->
            ServerSocket(second, 1, InetAddress.getByName("127.0.0.1")).use {
                assertNull(LoopbackServer.bind(CloudLoopback(listOf(first, second), "/auth/callback"), pages))
            }
        }
    }

    @Test
    fun otherPathsAre404AnotherStateIsIgnoredAndTheCallbackIsForwardedOnce() = runBlocking {
        var closes = 0
        val server = LoopbackServer.bind(CloudLoopback(freePorts(), "/auth/callback"), pages, onClose = { closes++ })!!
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
        val server = LoopbackServer.bind(CloudLoopback(freePorts(), "/auth/callback"), pages)!!
        val forwarded = async(Dispatchers.IO) { server.await("s1") }
        val (status, page) = get(server.port, "/auth/callback?error=access_denied&error_description=No%20%3Cthanks%3E&state=s1")
        assertEquals("HTTP/1.1 200 OK", status)
        assertTrue(page.contains("<h1>Sign-in didn't finish</h1>"))
        assertFalse(page.contains("<thanks>"))
        assertEquals("http://127.0.0.1:${server.port}/auth/callback?error=access_denied&error_description=No%20%3Cthanks%3E&state=s1", withTimeout(5_000) { forwarded.await() })
    }

    @Test
    fun closedWithoutACallbackTheWaitEnds() = runBlocking {
        val server = LoopbackServer.bind(CloudLoopback(freePorts(), "/auth/callback"), pages)!!
        val waiting = async(Dispatchers.IO) { runCatching { server.await("s1") } }
        Thread.sleep(100)
        server.close()
        val result = withTimeout(5_000) { waiting.await() }
        assertNotNull(result.exceptionOrNull())
    }
}
