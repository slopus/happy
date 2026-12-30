package com.slopus.happy.connection

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import okhttp3.Authenticator
import okhttp3.Call
import okhttp3.ConnectionPool
import okhttp3.CookieJar
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.Response
import okio.BufferedSink
import okio.BufferedSource
import okio.GzipSource
import okio.buffer
import java.io.IOException
import java.net.Proxy
import java.util.concurrent.TimeUnit.MILLISECONDS
import kotlin.coroutines.resumeWithException

/** One Cloud account's HTTP/2 and HTTP/1.1 connections. Credentials belong to each request. */
internal class CloudHttp(
    private val origin: AgentOrigin,
    client: OkHttpClient,
    timeoutMillis: Long,
    /** A request given up on unanswered after this long casts doubt on its connection ([Exchange.finish]). */
    private val doubtAfterMillis: Long = 5_000,
) {
    private val lock = Any()
    private var closed = false
    private val active = mutableSetOf<Exchange>()
    val openFlows: Int get() = synchronized(lock) { active.size }

    private var current = client.newBuilder()
        .connectionPool(ConnectionPool())
        .proxy(Proxy.NO_PROXY)
        .followRedirects(false).followSslRedirects(false)
        .authenticator(Authenticator.NONE).proxyAuthenticator(Authenticator.NONE)
        .cookieJar(CookieJar.NO_COOKIES).cache(null)
        .retryOnConnectionFailure(false)
        .connectTimeout(20_000, MILLISECONDS)
        .readTimeout(timeoutMillis, MILLISECONDS).writeTimeout(timeoutMillis, MILLISECONDS)
        .callTimeout(0, MILLISECONDS) // The caller bounds opening the stream, never its lifetime.
        .addNetworkInterceptor { chain ->
            // OkHttp adds its user agent and advertises gzip even for SSE. Keep the previous wire headers.
            val original = chain.call().request()
            val request = chain.request().newBuilder()
            if (original.header("User-Agent") == null) request.removeHeader("User-Agent")
            if (original.header("Accept-Encoding") == null) request.removeHeader("Accept-Encoding")
            chain.proceed(request.build())
        }.build()

    fun accepts(method: String, path: String, body: ByteArray?): Boolean {
        if (method == "GET") return body == null && path.startsWith("/v0/")
        if (method != "POST" || body == null || !send.matches(path)) return false
        val message = try { Json.parseToJsonElement(body.decodeToString()) as? JsonObject }
        catch (_: IllegalArgumentException) { null } ?: return false
        fun string(key: String) = (message[key] as? JsonPrimitive)?.takeIf { it.isString }?.content
        return !string("id").isNullOrBlank() && string("text") != null && "content" !in message && "forward" !in message
    }

    private fun build(path: String, credential: String, body: ByteArray?, headers: Map<String, String>, stream: Boolean): Request {
        val target = origin.value + path
        val url = target.toHttpUrlOrNull() ?: invalid()
        if (url.toString() != target || url.fragment != null || url.host != origin.host || url.port != origin.port) invalid()
        return try {
            val builder = Request.Builder().url(url)
                .header("Host", origin.authority)
                .header("Authorization", "Bearer $credential")
                .header(TailcatHttp.PROTOCOL_HEADER, TailcatHttp.PROTOCOL.toString())
                .header("Content-Length", (body?.size ?: 0).toString())
                .header("Accept", "application/json")
            if (!stream) builder.header("Accept-Encoding", "gzip")
            if (body != null) builder.header("Content-Type", "application/json").post(PlainSend(body))
            headers.forEach { (name, value) ->
                if (name.lowercase() in reserved || ':' in name) invalid()
                builder.header(name, value)
            }
            if (stream) builder.header("Accept", "text/event-stream")
            builder.build()
        } catch (_: IllegalArgumentException) { invalid() }
    }

    // In particular a 503 with Retry-After: 0 can cause a follow-up even with connection retries off.
    private class PlainSend(private val bytes: ByteArray) : RequestBody() {
        override fun isOneShot() = true
        override fun contentType() = null
        override fun contentLength() = bytes.size.toLong()
        override fun writeTo(sink: BufferedSink) { sink.write(bytes) }
    }

    /** One whole answer; [silenceMillis] is how long it may bring nothing, a query's own deadline where null. */
    suspend fun request(
        path: String,
        credential: String,
        body: ByteArray?,
        headers: Map<String, String>,
        category: RequestCategory = RequestCategory.Query,
        silenceMillis: Long? = null,
    ): TransportResponse {
        val exchange = begin(build(path, credential, body, headers, stream = false), category, silenceMillis)
        return exchange.io {
            val response = exchange.open()
            val bytes = exchange.source.readByteArray()
            val fields = exchange.fields
            val compressed = response.header("Content-Encoding") != null && "content-encoding" !in fields
            val decoded = if (compressed && response.header("Content-Length") != null) {
                fields + ("content-length" to bytes.size.toString())
            } else fields
            TransportResponse(response.code, decoded, bytes).also { exchange.finish() }
        }
    }

    suspend fun stream(path: String, credential: String, headers: Map<String, String>, silenceMillis: Long): TransportStream {
        val request = build(path, credential, null, headers, stream = true)
        val fresh = currentCoroutineContext()[FreshCloudConnection.Key] != null
        val exchange = begin(request, RequestCategory.Realtime, silenceMillis.coerceIn(1, Int.MAX_VALUE.toLong()), fresh)
        return exchange.io {
            val response = exchange.open()
            TransportStream.decoded(response.code, exchange.fields, exchange)
        }
    }

    private fun begin(request: Request, category: RequestCategory, silenceMillis: Long? = null, fresh: Boolean = false): Exchange {
        var retired: ConnectionPool? = null
        val exchange = synchronized(lock) {
            if (closed) unavailable()
            if (fresh) retired = rotate()
            val client = if (silenceMillis == null) current else current.newBuilder().readTimeout(silenceMillis, MILLISECONDS).build()
            Exchange(client.newCall(request), client.connectionPool, category).also { active.add(it) }
        }
        retired?.evictAll()
        return exchange
    }

    /** Called under lock. Retiring a pool never interrupts a reader still using it. */
    private fun rotate(): ConnectionPool {
        val old = current.connectionPool
        current = current.newBuilder().connectionPool(ConnectionPool()).build()
        return old
    }

    fun close() {
        synchronized(lock) { closed = true }
        reset()
    }

    /** New requests go over new connections; what is under way keeps its own, a healthy event stream above all. */
    fun retire() {
        synchronized(lock) { if (closed) null else rotate() }?.evictAll()
    }

    /** [retire], unless [pool] is retired already. */
    private fun doubt(pool: ConnectionPool) {
        synchronized(lock) { if (closed || pool !== current.connectionPool) null else rotate() }?.evictAll()
    }

    fun reset(category: RequestCategory? = null) {
        val (pool, cancel) = synchronized(lock) {
            val pool = if (closed) current.connectionPool else rotate()
            pool to active.filter { category == null || it.category == category }
        }
        cancel.forEach { it.close() }
        pool.evictAll()
    }

    /** Retained until a whole answer, EOF, cancellation or explicit close, including while awaiting headers. */
    private inner class Exchange(val call: Call, val pool: ConnectionPool, val category: RequestCategory) : ByteSource {
        private var busy = false
        private var response: Response? = null
        private val asked = System.nanoTime()
        /** What was asked for came: a query's whole answer; a stream's or picture's head, whose rest may take its time. */
        @Volatile private var answered = false
        lateinit var source: BufferedSource
        lateinit var fields: Map<String, String>

        fun open(): Response {
            val answer = call.execute()
            response = answer
            if (answer.code !in 200..599) invalid()
            val headers = mutableMapOf<String, String>()
            for ((name, value) in answer.headers) {
                if (headers.put(name.lowercase(), value) != null) invalid()
            }
            if ("transfer-encoding" in headers && "content-length" in headers) invalid()
            val raw = answer.body.source()
            source = when (if (answer.code == 204 || answer.code == 304) null else headers["content-encoding"]?.lowercase()) {
                null, "identity" -> raw
                "gzip", "x-gzip" -> {
                    headers.remove("content-length")
                    headers.remove("content-encoding")
                    GzipSource(raw).buffer()
                }
                else -> invalid()
            }
            fields = headers
            if (category != RequestCategory.Query) answered = true
            return answer
        }

        override suspend fun read(): ByteArray = io {
            val buffer = ByteArray(8192)
            val count = source.read(buffer)
            when {
                count < 0 -> ByteArray(0).also { finish() }
                count == buffer.size -> buffer
                else -> buffer.copyOf(count)
            }
        }

        // execute() and individual reads run on IO. An open SSE stream never occupies an
        // OkHttp asynchronous dispatcher slot, even while a replacement waits for headers,
        // and OkHttp's five asynchronous calls per host don't hold back pictures or API calls.
        suspend fun <T> io(block: () -> T): T = suspendCancellableCoroutine { continuation ->
            continuation.invokeOnCancellation { close() }
            Dispatchers.IO.dispatch(continuation.context) {
                try {
                    synchronized(lock) {
                        if (this !in active) unavailable()
                        busy = true
                    }
                    val result = try { block() } finally {
                        if (synchronized(lock) { busy = false; this !in active }) dispose()
                    }
                    if (call.isCanceled()) unavailable()
                    continuation.resumeWith(Result.success(result))
                } catch (error: Exception) {
                    close()
                    continuation.resumeWithException(if (error is IOException) {
                        AgentConnectionException(AgentConnectionException.Reason.Unavailable).initCause(error)
                    } else error)
                }
            }
        }

        override fun close() = finish(cancel = true)

        /**
         * [cancel]led unanswered, it may be that its connection is dead with
         * nothing said: the phone slept, or its network moved, and the server
         * forgot it. OkHttp suspects a multiplexed connection only for a
         * timeout of its own, never for a call its caller gave up on, and
         * would send every later request down the same one until the system
         * drops it, many minutes on.
         */
        fun finish(cancel: Boolean = false) {
            val idle = synchronized(lock) {
                if (!active.remove(this)) return
                !busy
            }
            if (cancel) {
                call.cancel()
                if (!answered && System.nanoTime() - asked >= doubtAfterMillis * 1_000_000) doubt(pool)
            }
            // Only the reading thread may close an Okio source while a read is in flight.
            if (idle) dispose()
        }

        private fun dispose() {
            try {
                if (::source.isInitialized) source.close() else response?.close()
            } catch (_: IOException) {
                // The peer can already be gone. Teardown must still finish every other call.
            }
            if (synchronized(lock) { closed || pool !== current.connectionPool }) pool.evictAll()
        }
    }

    private companion object {
        val send = Regex("/v0/agents/[^/?#]+/send")
        val reserved = setOf("authorization", "host", "cookie", "connection", "transfer-encoding", "content-length",
            "proxy-authorization", "proxy-connection", "upgrade", TailcatHttp.PROTOCOL_HEADER.lowercase())
        fun invalid(): Nothing = throw AgentConnectionException(AgentConnectionException.Reason.InvalidResponse)
        fun unavailable(): Nothing = throw AgentConnectionException(AgentConnectionException.Reason.Unavailable)
    }
}
