package com.slopus.happy.agent

import com.slopus.happy.chat.arr
import com.slopus.happy.chat.num
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import com.slopus.happy.chat.strings
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.runInterruptible
import kotlinx.serialization.json.JsonObject
import java.io.IOException
import java.io.InputStream
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URI
import java.net.URLDecoder
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Where ChatGPT's browser sign-in comes back to (contract §1, codex's
 * `signIn.loopback`): OpenAI calls `http://127.0.0.1:<port><path>` on the
 * phone, the first of [ports] the app could bind. The OAuth client allows
 * only these, so they are the server's word, never ours.
 */
data class CloudLoopback(val ports: List<Int>, val path: String) {
    companion object {
        const val HOST = "127.0.0.1"

        /** Codex's entry: browser sign-in only where its `methods` list it and `loopback` says where on [HOST] it comes back. */
        fun parse(cli: JsonObject): CloudLoopback? {
            val signIn = cli["signIn"].obj ?: return null
            if ("browser" !in signIn["methods"].strings.orEmpty()) return null
            val loopback = signIn["loopback"].obj ?: return null
            if (loopback["host"].str != HOST) return null
            val ports = loopback["ports"].arr.orEmpty().mapNotNull { it.num?.toInt() }.filter { it in 1..65_535 }
            val path = loopback["path"].str?.takeIf { it.startsWith("/") } ?: return null
            return CloudLoopback(ports.takeIf { it.isNotEmpty() } ?: return null, path)
        }

        /** The `state` query parameter of the authorization's [url]: the only callback the listener answers. The app never makes one. */
        fun stateOf(url: String): String? = try {
            query(URI(url).rawQuery)["state"]?.takeIf { it.isNotEmpty() }
        } catch (_: Exception) {
            null
        }

        internal fun query(raw: String?): Map<String, String> = raw.orEmpty().split('&').filter { it.isNotEmpty() }.associate { pair ->
            val name = pair.substringBefore('=')
            val value = pair.substringAfter('=', "")
            decode(name) to decode(value)
        }

        private fun decode(text: String): String = try {
            URLDecoder.decode(text, "UTF-8")
        } catch (_: IllegalArgumentException) {
            text
        }
    }
}

/** A listener on ChatGPT's loopback ([LoopbackServer], or a test's). */
interface LoopbackListener {
    /** The port it bound, which the start sends as `loopbackPort`. */
    val port: Int

    /**
     * The address of the first call to the callback path carrying
     * [state], as `http://127.0.0.1:<port><request-target>`; the listener
     * is closed by then. Throws once it is closed without one.
     */
    suspend fun await(state: String): String

    fun close()
}

/** Binds a [LoopbackListener] for a sign-in; null when none of the ports is free. */
fun interface LoopbackCallbacks {
    suspend fun bind(loopback: CloudLoopback): LoopbackListener?

    /** Fixed diagnostics only. Never pass a URL, state, code or server message. */
    fun trace(event: String) {}
}

/** What the browser shows once it has called back: words in the phone's language, and the way back to Happy. */
data class LoopbackPages(
    val signedInTitle: String,
    val signedInBody: String,
    val failedTitle: String,
    val failedBody: String,
    val action: String,
    /** A call that carries another sign-in's `state`. */
    val wrongSignIn: String = "This isn't the sign-in Happy is waiting for.",
    /** A link the app answers by coming to the front ([LoopbackServer.RETURN]). */
    val returnUrl: String = LoopbackServer.RETURN,
)

/**
 * ChatGPT's loopback on this phone (contract §5): plain HTTP on 127.0.0.1
 * only, never any address. It answers `GET <path>` with this sign-in's
 * `state` with a small page of its own, closes, and gives the address it
 * was called at to [await], once. Anything else is 404, a call with another
 * `state` 400, and both leave it listening. The address carries OpenAI's
 * code: it is never logged or kept here.
 */
class LoopbackServer private constructor(
    private val socket: ServerSocket,
    private val path: String,
    private val pages: LoopbackPages,
    private val onClose: () -> Unit,
) : LoopbackListener {
    override val port: Int = socket.localPort
    internal val boundAddress: InetAddress get() = socket.inetAddress
    private val answered = AtomicBoolean(false)
    private val closed = AtomicBoolean(false)
    /** Closed with the listener, so a read waiting on a silent connection ends with it. */
    private val open = java.util.Collections.newSetFromMap(java.util.concurrent.ConcurrentHashMap<Socket, Boolean>())

    override suspend fun await(state: String): String = coroutineScope {
        val found = CompletableDeferred<String>()
        val acceptor = launch(Dispatchers.IO) {
            while (true) {
                val connection = try {
                    runInterruptible { socket.accept() }
                } catch (_: IOException) {
                    break
                }
                open += connection
                if (closed.get()) connection.close()
                // Each on its own: a browser's preconnect that never sends holds nothing up.
                launch { serve(connection, state)?.let(found::complete) }
            }
            found.completeExceptionally(IOException("The sign-in's listener closed"))
        }
        try {
            found.await()
        } finally {
            close()
            acceptor.cancel()
        }
    }

    override fun close() {
        if (!closed.compareAndSet(false, true)) return
        for (closing in listOf<java.io.Closeable>(socket) + open) {
            try {
                closing.close()
            } catch (_: IOException) {
            }
        }
        onClose()
    }

    /** Answers one request; the address it was called at when it is this sign-in's callback, the first time. */
    private fun serve(connection: Socket, state: String): String? = connection.use { socket ->
        try {
            if (closed.get()) return null
            socket.soTimeout = READ_TIMEOUT_MS
            val input = socket.getInputStream().buffered()
            val line = readLine(input) ?: return null
            // The headers are read to their end, so the answer doesn't meet a reset.
            var headers = 0
            while (true) {
                val header = readLine(input) ?: return null
                if (header.isEmpty()) break
                if (++headers > MAX_HEADERS) return null
            }
            val parts = line.split(' ')
            val target = parts.getOrNull(1).orEmpty()
            if (parts.size != 3 || parts[0] != "GET" || target.substringBefore('?') != path) {
                respond(socket, 404, "Not Found", text("Not found"))
                return null
            }
            val query = CloudLoopback.query(target.substringAfter('?', "").substringBefore('#'))
            if (query["state"] != state) {
                respond(socket, 400, "Bad Request", text(pages.wrongSignIn))
                return null
            }
            val failed = query.containsKey("error")
            respond(socket, 200, "OK", page(if (failed) pages.failedTitle else pages.signedInTitle, if (failed) pages.failedBody else pages.signedInBody))
            if (!answered.compareAndSet(false, true)) return null
            "http://${CloudLoopback.HOST}:$port$target"
        } catch (_: IOException) {
            null
        } finally {
            open -= socket
        }
    }

    private fun respond(socket: Socket, status: Int, reason: String, html: String) {
        val body = html.toByteArray(Charsets.UTF_8)
        val head = "HTTP/1.1 $status $reason\r\n" +
            "Content-Type: text/html; charset=utf-8\r\n" +
            "Content-Length: ${body.size}\r\n" +
            "Cache-Control: no-store\r\n" +
            "Referrer-Policy: no-referrer\r\n" +
            "Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'\r\n" +
            "Connection: close\r\n\r\n"
        socket.getOutputStream().apply {
            write(head.toByteArray(Charsets.US_ASCII))
            write(body)
            flush()
        }
    }

    private fun text(words: String) = "<!doctype html><meta charset=utf-8><title>Happy</title><p>${escape(words)}</p>"

    /** Self-contained: no script, image or font from anywhere. */
    private fun page(title: String, body: String) = """<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escape(title)}</title>
<style>
:root{color-scheme:light dark}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,Roboto,sans-serif;background:#fff;color:#000}
main{max-width:360px;padding:32px 24px;text-align:center}
h1{font-size:22px;line-height:28px;margin:0 0 8px}
p{font-size:16px;line-height:22px;margin:0 0 24px;color:#8e8e93}
a{display:inline-block;padding:12px 24px;border-radius:999px;background:#000;color:#fff;text-decoration:none;font-weight:600;font-size:16px}
@media (prefers-color-scheme:dark){body{background:#000;color:#fff}a{background:#fff;color:#000}}
</style></head>
<body><main><h1>${escape(title)}</h1><p>${escape(body)}</p><a href="${escape(pages.returnUrl)}">${escape(pages.action)}</a></main></body></html>
"""

    companion object {
        /** What the page's button opens: Happy, brought to the front over the browser (`MainActivity`). */
        const val RETURN = "happy://provider-sign-in/return"
        private const val READ_TIMEOUT_MS = 10_000
        private const val MAX_LINE = 16 * 1024
        private const val MAX_HEADERS = 100

        /** Bound on 127.0.0.1 at the first of [loopback]'s ports that is free, in order; null when none is. [onClose] is told once. */
        fun bind(loopback: CloudLoopback, pages: LoopbackPages, onClose: () -> Unit = {}): LoopbackServer? {
            for (port in loopback.ports) {
                val socket = ServerSocket()
                try {
                    socket.bind(InetSocketAddress(InetAddress.getByName(CloudLoopback.HOST), port))
                } catch (_: IOException) {
                    socket.close()
                    continue
                }
                return LoopbackServer(socket, loopback.path, pages, onClose)
            }
            return null
        }

        private fun escape(text: String) = text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;")

        /** One line up to CRLF (or LF), ISO-8859-1 as HTTP's head is; null at the end or past [MAX_LINE]. */
        private fun readLine(input: InputStream): String? {
            val line = StringBuilder()
            while (true) {
                val byte = input.read()
                if (byte < 0) return null
                if (byte == '\n'.code) return line.toString().removeSuffix("\r")
                if (line.length >= MAX_LINE) return null
                line.append(byte.toChar())
            }
        }
    }
}
