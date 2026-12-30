package com.slopus.happy.connection

import com.slopus.happy.diagnostics.Timing
import io.tailcat.ClientConfiguration
import io.tailcat.ConnectionPath
import io.tailcat.DERPMapCache
import io.tailcat.DERPMapCacheEntry
import io.tailcat.DERPMapProvider
import io.tailcat.NodePrivateKey
import io.tailcat.TailcatAddress
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.io.File
import kotlin.concurrent.thread
import io.tailcat.TailcatClient
import io.tailcat.TailcatConnection
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runInterruptible
import kotlinx.coroutines.withTimeout

/** One HTTP answer from a paired agent. Header names are lower case. */
class TransportResponse(val status: Int, val headers: Map<String, String> = emptyMap(), val body: ByteArray = ByteArray(0)) {
    val text: String get() = body.toString(Charsets.UTF_8)
}

/**
 * The Happy Agent API over one agent's private Tailcat socket
 * (happy-agent API.md, "The connector's socket"). Each request is
 * authenticated by its bearer credential: the pairing token, a handshake
 * id, or the device token.
 */
interface Transport {
    /** Best effort: park [count] query connections in the ordinary keepalive pool. */
    suspend fun warm(count: Int) {}

    /** Current app-owned flows and public path data, without connecting or making requests. */
    suspend fun diagnostics(): TransportDiagnostics? = null

    /**
     * One request as [category]: over that category's client, with its
     * deadline. A transport with one way to the agent ignores it.
     */
    suspend fun request(
        method: String,
        path: String,
        credential: String,
        body: ByteArray? = null,
        headers: Map<String, String> = emptyMap(),
        category: RequestCategory = RequestCategory.Query,
    ): TransportResponse

    /**
     * A GET whose answer keeps coming (Server-Sent Events), over the
     * [RequestCategory.Realtime] client: returns once the head is in; the
     * body is read piece by piece from the [TransportStream]. A read that
     * waits longer than [silenceMillis] fails, and lets go of that client:
     * an agent that restarted or slept never closes it.
     */
    suspend fun stream(
        path: String,
        credential: String,
        headers: Map<String, String> = emptyMap(),
        silenceMillis: Long = 40_000,
    ): TransportStream = throw AgentConnectionException(AgentConnectionException.Reason.Unavailable)

    /**
     * A raw TCP stream to the agent's socket, nothing written on it yet:
     * what the in-app browser speaks HTTP and CONNECT over (iOS's
     * `browserConnection`), over a [RequestCategory.File] client.
     * Unavailable where the transport has none.
     */
    suspend fun socket(): TransportSocket = throw AgentConnectionException(AgentConnectionException.Reason.Unavailable)

    /**
     * A tunnel over a WebSocket (edge SSO contract §4): `GET [path]`
     * upgraded with [credential], carrying what the route's `CONNECT` twin
     * would after its `200`. Null where the transport has no WebSockets
     * (Tailcat, which carries CONNECT). A refusal throws [UpgradeRefused].
     */
    suspend fun webSocketTunnel(path: String, credential: String): TransportSocket? = null

    /**
     * The agent is reached over public HTTPS, maybe through a load balancer
     * that refuses CONNECT; over Tailcat CONNECT always works.
     */
    suspend fun overHttps(): Boolean = false

    /** Lets go of [category]'s clients, so its next request makes new ones; the other categories' stay. */
    suspend fun reset(category: RequestCategory) {}

    /** [reset] of every category. */
    suspend fun reset() {
        RequestCategory.entries.forEach { reset(it) }
    }

    /**
     * Back from the background (iOS's `resumed`): every way to the agent
     * is checked at once, the relay and every direct path, and only what
     * doesn't answer is replaced; tunnels, requests under way and sessions stay.
     */
    suspend fun resumed() {}

    /** The phone's network changed: the same check, since a change needn't have broken anything. */
    suspend fun networkChanged() {}

    suspend fun close()
}

/** Backpressured bytes: each read and write finishes before the next is issued. */
interface TransportSocket {
    val authority: String get() = "server.tailcat"
    /** Up to [maximumBytes]; empty once the other side has finished. */
    suspend fun read(maximumBytes: Int = 65536): ByteArray
    suspend fun write(bytes: ByteArray)
    /** Ends the stream both ways; safe to call more than once, from any thread. */
    fun close()
}

/**
 * [Transport] over tailcat-kotlin: the agent's [TailcatClients] (one
 * main client for the event stream and queries, up to three for files and
 * the browser), with iOS's kept HTTP/1.1 connections per client.
 * A query must be answered within [requestTimeoutMillis]; a file has
 * [fileTimeoutMillis] in all, though any one read or write still fails
 * after [requestTimeoutMillis] of silence. The address is a secret;
 * nothing here logs it.
 */
class TailcatTransport internal constructor(
    private val port: Int,
    private val requestTimeoutMillis: Long,
    private val fileTimeoutMillis: Long,
    connect: (RequestCategory, NodePrivateKey) -> TailcatClient,
) : Transport {
    constructor(
        address: String,
        port: Int,
        connectTimeoutMillis: Long = 20_000,
        requestTimeoutMillis: Long = 35_000,
        fileTimeoutMillis: Long = 15 * 60_000,
    ) : this(port, requestTimeoutMillis, fileTimeoutMillis, { category, key ->
        connectTimed(address, tailcatConfiguration(key, connectTimeoutMillis), category)
    })

    private val flows = OpenFlows()
    private val owners = java.util.concurrent.ConcurrentHashMap<TailcatClient, OpenFlows.Owner>()
    private val idle = java.util.concurrent.ConcurrentHashMap<TailcatClient, IdleFlows>()
    private val clients = TailcatClients(
        connect = { category, key ->
            val client = connect(category, key)
            try {
                owners[client] = flows.owner()
                idle[client] = IdleFlows()
                client
            } catch (error: Throwable) {
                client.close()
                throw error
            }
        },
        disconnect = { client ->
            idle.remove(client)?.shut()
            owners.remove(client)?.close()
            client.close()
        },
        // The relay pinged and replaced only if silent; direct paths probed.
        check = { it.wake() },
    )

    private class OpenFlow(private val stream: TailcatConnection, private val ownership: OpenFlows.Owner.Flow) : HttpFlow {
        fun read(maximumBytes: Int) = stream.read(maximumBytes)
        override fun read(maximumBytes: Int, timeoutMillis: Long) = stream.read(maximumBytes, timeoutMillis = timeoutMillis)
        fun write(bytes: ByteArray) = stream.write(bytes)
        override fun write(bytes: ByteArray, timeoutMillis: Long) = stream.write(bytes, timeoutMillis = timeoutMillis)
        override fun close() = ownership.close()

        /** Lets go of an answer no longer wanted: the flow is reset, so the computer stops sending. [close] would take the rest in and discard it. */
        override fun abort() {
            try {
                stream.abort()
            } catch (_: Exception) {
                // Already gone.
            }
            ownership.close()
        }
    }

    private fun open(client: TailcatClient): OpenFlow {
        val owner = owners[client] ?: throw AgentConnectionException(AgentConnectionException.Reason.Unavailable)
        val stream = client.openTCP(port)
        return OpenFlow(stream, owner.opened(stream::close))
    }

    override suspend fun diagnostics(): TransportDiagnostics {
        val tunnels = clients.connected().mapNotNull { (category, client) ->
            val owner = owners[client] ?: return@mapNotNull null
            val path = when (client.path) {
                is io.tailcat.ConnectionPath.Direct -> TransportDiagnostics.Path.Direct
                io.tailcat.ConnectionPath.Relay -> TransportDiagnostics.Path.Relayed
            }
            val address = client.serverAddress
            val relay = address.regions.firstOrNull { it.regionID == address.regionID }?.nodes
                ?.firstOrNull { !it.stunOnly }?.hostName
                ?.takeIf { it.length <= 253 && it.all { char -> char.isLetterOrDigit() || char in ".-:" } }
            TransportDiagnostics.Tunnel(category, path, relay, owner.count)
        }
        return TransportDiagnostics(TransportDiagnostics.Kind.Tailcat, tunnels.sumOf { it.openFlows }, tunnels)
    }

    override suspend fun request(
        method: String,
        path: String,
        credential: String,
        body: ByteArray?,
        headers: Map<String, String>,
        category: RequestCategory,
    ): TransportResponse {
        val head = TailcatHttp.requestHead(method, path, port, credential, body, headers, close = false, gzip = true)
        val progress = kotlinx.coroutines.currentCoroutineContext()[BodyProgress]
        val lease = clients.lease(category)
        kotlinx.coroutines.currentCoroutineContext()[ResponseTiming]?.let { timing ->
            timing.path = pathName(lease.client.path)
            timing.openFlows = owners.values.sumOf { it.count }
        }
        val deadline = when (category) {
            RequestCategory.File -> fileTimeoutMillis
            RequestCategory.Picture -> RequestCategory.PICTURE_MILLIS
            else -> requestTimeoutMillis
        }
        val silence = if (category == RequestCategory.Picture) minOf(requestTimeoutMillis, RequestCategory.PICTURE_SILENCE_MILLIS) else requestTimeoutMillis
        // In a dead relay even the flow's opening and the head's write hang.
        val watch = lease.watch()
        return try {
            withTimeout(deadline) {
                val pool = idle[lease.client] ?: throw AgentConnectionException(AgentConnectionException.Reason.Unavailable)
                exchangeHttp(pool, method, head, body, silence, progress, lease::heard) { open(lease.client) }
            }
        } catch (e: AgentConnectionException) {
            throw e
        } catch (e: kotlinx.coroutines.TimeoutCancellationException) {
            failed(lease, e)
            throw AgentConnectionException(AgentConnectionException.Reason.Unavailable).initCause(e)
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            // Nothing came back on the tunnel: the agent may have restarted and forgotten it.
            failed(lease, e)
            throw AgentConnectionException(AgentConnectionException.Reason.Unavailable).initCause(e)
        } finally {
            watch.cancel()
            lease.release()
        }
    }

    override suspend fun warm(count: Int) {
        val lease = try { clients.lease(RequestCategory.Query) }
        catch (error: kotlinx.coroutines.CancellationException) { throw error }
        catch (_: Exception) { return }
        try {
            withTimeout(requestTimeoutMillis) { idle[lease.client]?.warm(count) { open(lease.client) } }
        } catch (error: kotlinx.coroutines.CancellationException) {
            if (error !is kotlinx.coroutines.TimeoutCancellationException) throw error
        } catch (_: Exception) {
            // A failed warm does not prevent the ordinary request from trying.
        } finally { lease.release() }
    }

    override suspend fun stream(path: String, credential: String, headers: Map<String, String>, silenceMillis: Long): TransportStream {
        val head = TailcatHttp.requestHead("GET", path, port, credential, null, headers + ("Accept" to "text/event-stream"))
        val lease = clients.lease(RequestCategory.Realtime)
        val opening = java.util.concurrent.atomic.AtomicReference<OpenFlow?>()
        // Until the head is in; then silent past its heartbeat, its client is checked.
        val watch = lease.watch()
        val silence = lease.watch(TailcatClients.STREAM_QUIET_MILLIS, repeating = true)
        val socket: OpenFlow = try {
            withTimeout(requestTimeoutMillis) {
                runInterruptible(Dispatchers.IO) {
                    val opened = open(lease.client)
                    opening.set(opened)
                    try {
                        opened.write(head, timeoutMillis = requestTimeoutMillis)
                        opened
                    } catch (error: Throwable) {
                        opened.abort()
                        throw error
                    }
                }
            }
        } catch (e: kotlinx.coroutines.CancellationException) {
            opening.getAndSet(null)?.abort()
            watch.cancel(); silence.cancel()
            lease.release()
            if (e !is kotlinx.coroutines.TimeoutCancellationException) throw e
            failed(lease, e)
            throw AgentConnectionException(AgentConnectionException.Reason.Unavailable).initCause(e)
        } catch (e: Exception) {
            opening.getAndSet(null)?.abort()
            watch.cancel(); silence.cancel()
            lease.release()
            failed(lease, e)
            throw AgentConnectionException(AgentConnectionException.Reason.Unavailable).initCause(e)
        }
        val reader = object : ByteSource {
            @Volatile private var ended = false

            override suspend fun read(): ByteArray = try {
                runInterruptible(Dispatchers.IO) { socket.read(65536, timeoutMillis = silenceMillis) }
                    .also { if (it.isEmpty()) { ended = true; close() } else lease.heard() }
            } catch (e: kotlinx.coroutines.CancellationException) {
                close()
                throw e
            } catch (e: Exception) {
                close()
                failed(lease, e)
                throw AgentConnectionException(AgentConnectionException.Reason.Unavailable).initCause(e)
            }

            override fun close() {
                watch.cancel(); silence.cancel()
                lease.release()
                // Let go of before its end: the computer stops sending.
                if (ended) socket.close() else socket.abort()
            }
        }
        return TransportStream.open(reader).also { watch.cancel() }
    }

    override suspend fun socket(): TransportSocket {
        val lease = clients.lease(RequestCategory.File)
        val opening = java.util.concurrent.atomic.AtomicReference<OpenFlow?>()
        val stream: OpenFlow = try {
            withTimeout(requestTimeoutMillis) { runInterruptible(Dispatchers.IO) { open(lease.client).also { opening.set(it) } } }
        } catch (e: kotlinx.coroutines.CancellationException) {
            opening.getAndSet(null)?.close()
            lease.release()
            if (e !is kotlinx.coroutines.TimeoutCancellationException) throw e
            failed(lease, e)
            throw AgentConnectionException(AgentConnectionException.Reason.Unavailable).initCause(e)
        } catch (e: Exception) {
            opening.getAndSet(null)?.close()
            lease.release()
            failed(lease, e)
            throw AgentConnectionException(AgentConnectionException.Reason.Unavailable).initCause(e)
        }
        // As a request's: silent after this, its client is checked.
        val watch = lease.watch()
        return object : TransportSocket {
            @Volatile private var answered = false
            @Volatile private var closed = false

            // A cancelled read or write closes the stream, which wakes the blocked call.
            override suspend fun read(maximumBytes: Int): ByteArray = io { stream.read(maximumBytes) }.also {
                if (it.isEmpty()) return@also close()
                answered = true
                watch.cancel()
                lease.heard()
            }

            override suspend fun write(bytes: ByteArray) {
                io { stream.write(bytes) }
            }

            private suspend fun <T> io(block: () -> T): T = try {
                runInterruptible(Dispatchers.IO) { block() }
            } catch (e: kotlinx.coroutines.CancellationException) {
                close()
                throw e
            } catch (e: Exception) {
                val ours = closed
                close()
                // Nothing ever came back on the tunnel: the agent may have forgotten it, as after a request.
                if (!ours && !answered) failed(lease, e)
                throw AgentConnectionException(AgentConnectionException.Reason.Unavailable).initCause(e)
            }

            override fun close() {
                closed = true
                watch.cancel()
                lease.release()
                try {
                    stream.close()
                } catch (_: Exception) {
                    // Already gone.
                }
            }
        }
    }

    /**
     * After [failure] on [lease]'s client, lets go of that client alone. A
     * stack out of connections is busy, not gone: it is kept, and so is
     * every other request on it.
     */
    private suspend fun failed(lease: TailcatClients<TailcatClient>.Lease, failure: Exception) {
        val reason = (failure as? io.tailcat.stack.TailcatTransportException)?.reason
        if (reason != io.tailcat.stack.TailcatTransportException.Reason.RESOURCE_LIMIT) clients.reset(lease)
    }

    override suspend fun reset(category: RequestCategory) = clients.reset(category)

    /**
     * A client kept through the background (its process frozen) may or may
     * not still work: its relay connection, its direct paths, its WireGuard
     * session. Each is woken: the relay is pinged and replaced only if it
     * doesn't answer within two seconds, every direct path is probed and one
     * that stopped answering dropped, and an expired session rekeys.
     */
    override suspend fun resumed() {
        each { idle[it]?.drop(); it.wake() }
        val main = clients.connected().firstOrNull { it.first != RequestCategory.File }?.second
        Timing.mark("tailcat.main.woken", "path=${main?.path?.let(::pathName) ?: "none"}")
    }

    /**
     * tailcat-kotlin hears of no network change on its own (tailcat-swift
     * watches the path itself). The same check as [resumed].
     */
    override suspend fun networkChanged() = each { it.notifyNetworkChanged() }

    private suspend fun each(check: (TailcatClient) -> Unit) = kotlinx.coroutines.withContext(Dispatchers.IO) {
        clients.connected().forEach { (_, client) ->
            try {
                check(client)
            } catch (_: Exception) {
                // Closed meanwhile: its next request connects again.
            }
        }
    }

    override suspend fun close() = kotlinx.coroutines.withContext(kotlinx.coroutines.NonCancellable + Dispatchers.IO) {
        flows.close()
        clients.close()
    }

    companion object {
        internal fun tailcatConfiguration(key: NodePrivateKey, connectTimeoutMillis: Long): ClientConfiguration =
            // Serve the first request over DERP while this client's direct path is probed.
            ClientConfiguration(privateKey = key, mapProvider = derpMap, connectTimeoutMillis = connectTimeoutMillis, relayFirst = true)

        private fun pathName(path: ConnectionPath) = if (path is ConnectionPath.Direct) "direct" else "relay"

        /**
         * [TailcatClient.connect] in HappyTiming: the connect as a span, then
         * tailcat-kotlin's own startup steps (DERP map, TLS, DERP ready,
         * WireGuard, meow) from its startup trace, and for the main client
         * the moment its first direct path takes over from the relay.
         */
        @Suppress("INVISIBLE_REFERENCE", "INVISIBLE_MEMBER")
        private fun connectTimed(address: String, configuration: ClientConfiguration, category: RequestCategory): TailcatClient {
            val name = if (category == RequestCategory.File) "file" else "main"
            val trace = io.tailcat.StartupTrace()
            val span = Timing.begin("tailcat.$name.connect")
            val client = try {
                // connect(address) is connectTraced with no trace; tailcat-kotlin keeps the traced one internal.
                TailcatClient.connectTraced(TailcatAddress.parse(address), configuration, trace)
            } catch (error: Throwable) {
                span.end("failed=${error::class.simpleName}")
                throw error
            }
            span.end()
            // The trace goes on past the connect (disco probes, callMeMaybe, directValidated): the watch below logs the rest as they come.
            var logged = 0
            fun logSteps() {
                val steps = trace.snapshot()
                steps.drop(logged).forEach { Timing.mark("tailcat.$name.${it.name}", it.value?.let { value -> "value=$value" } ?: "", span.startedAt + it.atMillis) }
                logged = steps.size
            }
            logSteps()
            if (name == "main") thread(isDaemon = true, name = "happy-timing-path") {
                Timing.mark("tailcat.main.watching", "path=${pathName(client.path)}")
                repeat((DIRECT_WATCH_MILLIS / DIRECT_POLL_MILLIS).toInt()) {
                    val path = try { client.path } catch (error: Exception) {
                        Timing.mark("tailcat.main.watch_failed", "error=${error::class.simpleName}")
                        return@thread
                    }
                    logSteps()
                    if (path is ConnectionPath.Direct) {
                        Timing.mark("tailcat.main.direct", "since_connect=${Timing.now() - span.startedAt}")
                        return@thread
                    }
                    Thread.sleep(DIRECT_POLL_MILLIS)
                }
                logSteps()
                Timing.mark("tailcat.main.relay_only", "watched=$DIRECT_WATCH_MILLIS")
            }
            return client
        }

        private const val DIRECT_WATCH_MILLIS = 20_000L
        private const val DIRECT_POLL_MILLIS = 25L

        /**
         * One provider for the app (tailcat-kotlin's default map,
         * tailcat.dev), so its hour-long cache is shared by every agent.
         * [persistDerpMap] keeps it on disk, so connecting works offline
         * after the first fetch.
         */
        @Volatile private var derpMap = DERPMapProvider()
        private var derpMapFile: File? = null

        /** Again with the same [file], nothing changes: the process start's connect and the graph share one provider. */
        @Synchronized
        fun persistDerpMap(file: File) {
            if (file == derpMapFile) return
            derpMapFile = file
            derpMap = DERPMapProvider(cache = FileDerpMapCache(file))
        }
    }
}

/**
 * The DERP map as last fetched, kept in [file]. Not a secret: the public
 * relay list. A file that can't be read counts as none.
 */
class FileDerpMapCache(private val file: File) : DERPMapCache {
    @Serializable private class Entry(val json: String, val etag: String, val fetchedAtMillis: Long)

    @Synchronized
    override fun load(): DERPMapCacheEntry? = try {
        Json.decodeFromString(Entry.serializer(), file.readText()).let { DERPMapCacheEntry(it.json, it.etag, it.fetchedAtMillis) }
    } catch (_: Exception) {
        null
    }

    @Synchronized
    override fun store(entry: DERPMapCacheEntry) {
        try {
            file.parentFile?.mkdirs()
            val temp = File(file.path + ".tmp")
            temp.writeText(Json.encodeToString(Entry.serializer(), Entry(entry.json, entry.etag, entry.fetchedAtMillis)))
            if (!temp.renameTo(file)) temp.delete()
        } catch (_: Exception) {
            // The memory of this fetch is lost; the next connect fetches again.
        }
    }
}

/** HTTP/1.1 framing shared by every transport. */
object TailcatHttp {
    private val methods = setOf("GET", "POST", "PATCH", "PUT", "DELETE")

    /**
     * The Happy Agent protocol this build reads, said on every request and
     * stream. From 35 a daemon sends chat UI as it is, with the records of
     * its actions; below it, each document's fallback text and no records.
     */
    const val PROTOCOL = 35
    const val PROTOCOL_HEADER = "Happy-Protocol"

    /**
     * The request line and headers; refuses anything that could split them.
     * [gzip] asks for a compressed answer, which [HttpResponseParser]
     * decodes; never on a stream, which is read as it comes.
     */
    fun requestHead(method: String, path: String, port: Int, credential: String, body: ByteArray?, headers: Map<String, String>, authority: String = "server.tailcat:$port", close: Boolean = true, gzip: Boolean = false): ByteArray {
        fun unsafe(text: String) = text.contains('\r') || text.contains('\n')
        if (method !in methods || !path.startsWith("/") || path.contains(' ') || unsafe(path) || unsafe(credential) ||
            headers.any { (name, value) -> unsafe(name) || name.contains(':') || unsafe(value) }
        ) throw AgentConnectionException(AgentConnectionException.Reason.InvalidResponse)
        val head = StringBuilder()
            .append("$method $path HTTP/1.1\r\n")
            .append("Host: $authority\r\n")
            .append("Authorization: Bearer $credential\r\n")
            .append(if (close) "Connection: close\r\n" else "")
            .append("$PROTOCOL_HEADER: $PROTOCOL\r\n")
        if (headers.keys.none { it.equals("Accept", ignoreCase = true) }) head.append("Accept: application/json\r\n")
        if (gzip && headers.keys.none { it.equals("Accept-Encoding", ignoreCase = true) }) head.append("Accept-Encoding: gzip\r\n")
        head.append("Content-Length: ${body?.size ?: 0}\r\n")
        if (body != null && headers.keys.none { it.equals("Content-Type", ignoreCase = true) }) head.append("Content-Type: application/json\r\n")
        headers.forEach { (name, value) -> head.append("$name: $value\r\n") }
        return head.append("\r\n").toString().toByteArray(Charsets.UTF_8)
    }
}

/**
 * Incremental HTTP/1.1 response decoding with strict framing and bounded
 * metadata: any TCP boundaries; length, chunked and close-delimited bodies.
 * A body may be any size: a page of history with generated pictures in it
 * runs past 8 MiB, and a cap there left that chat unable to load, forever.
 * The head is read once and chunks decoded as they come, so a large body
 * costs its bytes once, not once per read. A gzip body is decoded.
 */
class HttpResponseParser {
    private class Head(val status: Int, val headers: Map<String, String>, val http11: Boolean)

    /** Everything read, in [data]'s first [size] bytes. */
    private var data = ByteArray(0)
    private var size = 0
    private var head: Head? = null
    /** Where the body starts in [data]. */
    private var bodyStart = 0
    /** Chunked: where the next size line starts in [data]; the chunks before it are in [chunks]. */
    private var cursor = 0
    private val chunks = java.io.ByteArrayOutputStream()
    /** Only a whole, self-delimited HTTP/1.1 answer can leave its socket idle. */
    var reusable = false
        private set

    private fun completed(status: Int, headers: Map<String, String>, body: ByteArray, exact: Boolean, http11: Boolean): TransportResponse {
        reusable = exact && http11 && headers["connection"]?.split(',')?.none { it.trim().equals("close", ignoreCase = true) } != false
        return decoded(status, headers, body)
    }

    /** [body] as if sent plain: no `content-encoding`, and its `content-length` the decoded body's. */
    private fun decoded(status: Int, headers: Map<String, String>, body: ByteArray): TransportResponse {
        val coding = headers["content-encoding"]?.trim()?.lowercase()
        if (coding == null || coding == "identity" || status == 204 || status == 304) return TransportResponse(status, headers, body)
        // Nothing asked for any other, so nothing can read it.
        if (coding != "gzip" && coding != "x-gzip") invalid()
        val plain = java.io.ByteArrayOutputStream()
        try {
            java.util.zip.GZIPInputStream(body.inputStream()).use { gzip ->
                val buffer = ByteArray(65536)
                while (true) {
                    val count = gzip.read(buffer)
                    if (count < 0) break
                    plain.write(buffer, 0, count)
                }
            }
        } catch (_: java.io.IOException) {
            // Truncated or corrupt.
            invalid()
        }
        val plainHeaders = headers - "content-encoding"
        return TransportResponse(status, if ("content-length" in headers) plainHeaders + ("content-length" to plain.size().toString()) else plainHeaders, plain.toByteArray())
    }

    private fun invalid(): Nothing = throw AgentConnectionException(AgentConnectionException.Reason.InvalidResponse)

    /** The response once complete, else null; [eof] says the stream ended. */
    fun append(bytes: ByteArray, eof: Boolean): TransportResponse? {
        if (size + bytes.size > data.size) data = data.copyOf(maxOf(data.size * 2, size + bytes.size, 65536))
        bytes.copyInto(data, size)
        size += bytes.size
        val head = head ?: run {
            val divider = indexOf(data, CRLFCRLF, 0, size)
            if (divider < 0) {
                if (size > 32768 || eof) invalid()
                return null
            }
            if (divider > 32768) invalid()
            val lines = String(data, 0, divider, Charsets.UTF_8).split("\r\n")
            val statusParts = lines.first().split(' ')
            if (statusParts.size < 2 || statusParts[0] !in setOf("HTTP/1.1", "HTTP/1.0")) invalid()
            val status = statusParts[1].toIntOrNull()?.takeIf { it in 200..599 } ?: invalid()
            val headers = mutableMapOf<String, String>()
            for (line in lines.drop(1)) {
                val colon = line.indexOf(':').takeIf { it > 0 } ?: invalid()
                val name = line.substring(0, colon).lowercase()
                if (name in headers) invalid()
                headers[name] = line.substring(colon + 1).trim()
            }
            bodyStart = divider + 4
            cursor = bodyStart
            Head(status, headers, statusParts[0] == "HTTP/1.1").also { this.head = it }
        }
        val status = head.status
        val headers = head.headers
        val http11 = head.http11
        if (status == 204 || status == 304) return completed(status, headers, ByteArray(0), size == bodyStart, http11)
        headers["transfer-encoding"]?.let { transfer ->
            if (!transfer.equals("chunked", ignoreCase = true) || "content-length" in headers) invalid()
            return chunked(status, headers, eof, http11)
        }
        headers["content-length"]?.let { length ->
            val count = length.toIntOrNull()?.takeIf { it >= 0 } ?: invalid()
            if (size - bodyStart >= count) return completed(status, headers, data.copyOfRange(bodyStart, bodyStart + count), size - bodyStart == count, http11)
            if (eof) invalid()
            return null
        }
        return if (eof) decoded(status, headers, data.copyOfRange(bodyStart, size)) else null
    }

    private fun chunked(status: Int, headers: Map<String, String>, eof: Boolean, http11: Boolean): TransportResponse? {
        while (true) {
            val lineEnd = indexOf(data, CRLF, cursor, size)
            if (lineEnd < 0) {
                if (size - cursor >= 8192 || eof) invalid()
                return null
            }
            if (lineEnd - cursor >= 8192) invalid()
            val sizeText = String(data, cursor, lineEnd - cursor, Charsets.UTF_8).substringBefore(';').trim()
            val count = sizeText.toIntOrNull(16)?.takeIf { it >= 0 } ?: invalid()
            val start = lineEnd + 2
            if (count == 0) {
                if (size >= start + 2 && data[start] == '\r'.code.toByte() && data[start + 1] == '\n'.code.toByte()) {
                    return completed(status, headers, chunks.toByteArray(), size == start + 2, http11)
                }
                val end = indexOf(data, CRLFCRLF, start, size)
                if (end >= 0 && end + 4 - start <= 32768) return completed(status, headers, chunks.toByteArray(), size == end + 4, http11)
                if (size - start > 32768 || eof) invalid()
                return null
            }
            // Compared without adding to [count], which may be as large as an Int goes.
            if (size - start < 2 || count > size - start - 2) {
                if (eof) invalid()
                return null
            }
            if (data[start + count] != '\r'.code.toByte() || data[start + count + 1] != '\n'.code.toByte()) invalid()
            chunks.write(data, start, count)
            cursor = start + count + 2
        }
    }

    private companion object {
        val CRLF = "\r\n".toByteArray()
        val CRLFCRLF = "\r\n\r\n".toByteArray()

        /** [needle]'s first place in [data] from [from], ending before [until]. */
        fun indexOf(data: ByteArray, needle: ByteArray, from: Int, until: Int): Int {
            outer@ for (i in from..until - needle.size) {
                for (j in needle.indices) if (data[i + j] != needle[j]) continue@outer
                return i
            }
            return -1
        }
    }
}
