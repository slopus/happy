package com.slopus.happy.ui.clienttools

import android.util.Log
import com.slopus.happy.connection.ByteSource
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.connection.TransportStream
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicInteger

/**
 * [server], an in-memory Happy Cloud server, with client tools (happy-cluster
 * docs/client-tools.md): the capability, the registration and the calls'
 * routes. [call] sends the app one, and [log] is what the app said.
 */
class ClientToolsAppServer(private val server: Transport) : Transport by server {
    @Volatile var registration: JsonObject? = null
        private set
    /** Each registration's stream and how many tools it offered. */
    val registrations = CopyOnWriteArrayList<Pair<String, Int>>()
    /** "<call> running", then "<call> <outcome> <result or error>", in order. */
    val log = CopyOnWriteArrayList<String>()
    /** Holds every conversation's page until completed, as a slow network does. */
    @Volatile var holdConversations: CompletableDeferred<Unit>? = null
    private val open = ConcurrentHashMap<String, String>()
    private val streams = AtomicInteger()
    private val calls = AtomicInteger()
    @Volatile private var frames = Channel<String>(Channel.UNLIMITED)

    private fun note(line: String) {
        log += line
        Log.i("ClientToolsFixture", line)
    }

    /** Calls [tool] for [agentId]; as the server decides, asked about when the run is unattended or it is `open_web_page`. */
    fun call(agentId: String, tool: String, arguments: String = "{}", attended: Boolean = true): String {
        val id = "call-${calls.incrementAndGet()}"
        val confirm = !attended || tool == "open_web_page"
        val call = """{"id":"$id","agentId":"$agentId","tool":"$tool","arguments":$arguments,"confirm":$confirm,"attended":$attended,"confirmMs":120000,"timeoutMs":15000,"createdAt":${System.currentTimeMillis()}}"""
        open[id] = call
        frames.trySend("event: client_tool.call\ndata: {\"call\":$call}\n\n")
        return id
    }

    fun cancel(id: String) {
        open.remove(id)
        frames.trySend("event: client_tool.cancel\ndata: {\"callId\":\"$id\",\"reason\":\"aborted\"}\n\n")
    }

    override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
        val route = path.substringBefore('?')
        fun asked() = Json.parseToJsonElement(body!!.decodeToString()) as JsonObject
        fun answer(status: Int, text: String) = TransportResponse(status, mapOf("content-type" to "application/json"), text.toByteArray())
        if (route.startsWith("/v0/client-tools/streams/") && method == "PUT") {
            val sent = asked()
            registration = sent
            registrations += route.substringAfterLast('/') to (sent["tools"] as kotlinx.serialization.json.JsonArray).size
            Log.i("ClientToolsFixture", "registered ${registrations.last()} active ${sent["active"]}")
            return answer(200, """{"handle":"android-1","calls":[${open.values.joinToString(",")}]}""")
        }
        if (route.startsWith("/v0/client-tools/calls/")) {
            val (id, what) = route.removePrefix("/v0/client-tools/calls/").split('/')
            val sent = asked()
            if (!open.containsKey(id)) return answer(409, """{"error":"The call has ended.","code":"call_ended"}""")
            if (what == "status") note("$id ${text(sent, "status")}")
            else {
                open.remove(id)
                note("$id ${text(sent, "outcome")} ${sent["result"] ?: text(sent, "error").orEmpty()}".trim())
            }
            return TransportResponse(204)
        }
        if (route.startsWith("/v0/agents/") && route.endsWith("/bootstrap")) holdConversations?.await()
        val response = server.request(method, path, credential, body, headers, category)
        if (route != "/v0/health" && route != "/v0/bootstrap/desktop" || response.status != 200) return response
        val whole = Json.parseToJsonElement(response.body.decodeToString()) as JsonObject
        return answer(200, (if (route == "/v0/health") serving(whole) else JsonObject(whole + ("health" to serving(whole["health"] as JsonObject)))).toString())
    }

    private fun serving(health: JsonObject): JsonObject =
        JsonObject(health + ("capabilities" to JsonObject((health["capabilities"] as? JsonObject).orEmpty() + ("clientTools" to JsonPrimitive(true)))))

    private fun text(body: JsonObject, key: String) = (body[key] as? JsonPrimitive)?.contentOrNull

    override suspend fun stream(path: String, credential: String, headers: Map<String, String>, silenceMillis: Long): TransportStream {
        val stream = "stream-${streams.incrementAndGet()}"
        val own = Channel<String>(Channel.UNLIMITED).also { frames = it }
        var step = 0
        return TransportStream.open(object : ByteSource {
            private fun chunk(text: String) = text.toByteArray().let { "${it.size.toString(16)}\r\n".toByteArray() + it + "\r\n".toByteArray() }

            override suspend fun read(): ByteArray = when (step++) {
                0 -> "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ntransfer-encoding: chunked\r\n\r\n".toByteArray()
                1 -> chunk("event: hello\ndata: {\"cursor\":\"c0\",\"gap\":false,\"resumed\":true,\"daemonId\":\"d1\",\"streamId\":\"$stream\"}\n\n")
                else -> chunk(withTimeoutOrNull(5_000) { own.receive() } ?: ":\n\n")
            }

            override fun close() { Log.i("ClientToolsFixture", "$stream closed") }
        })
    }
}
