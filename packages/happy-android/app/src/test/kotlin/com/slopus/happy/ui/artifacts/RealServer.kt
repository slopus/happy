package com.slopus.happy.ui.artifacts

import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.agent.ServerSentEventParser
import com.slopus.happy.agent.toAgentEvent
import com.slopus.happy.chat.num
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList

/**
 * What a real happy-cluster answered and told, kept as it came in
 * `src/test/resources/task-artifacts`: a request with its answer, an event, or
 * a page's stream. Recorded on a server of its own with made-up people; the
 * bodies of files that aren't text were left out.
 */
internal object RealServer {
    class Answer(val method: String, val path: String, val asked: JsonObject?, val status: Int, val headers: Map<String, String>, val json: JsonObject?, val body: ByteArray)

    fun text(name: String): String = RealServer::class.java.getResource("/task-artifacts/$name")!!.readText()
    fun json(name: String): JsonObject = AgentClient.json.parseToJsonElement(text(name)).obj!!

    fun answer(name: String): Answer {
        val request = json(name)["request"].obj!!
        val response = json(name)["response"].obj!!
        val body = response["body"]
        val bytes = when (body) {
            null, JsonNull -> ByteArray(0)
            is JsonPrimitive -> body.content.toByteArray()
            else -> body.toString().toByteArray()
        }
        return Answer(
            request["method"].str!!, request["path"].str!!, request["body"].obj, response["status"].num!!.toInt(),
            response["headers"].obj.orEmpty().mapValues { it.value.str!! }.ifEmpty { mapOf("content-type" to "application/json; charset=utf-8") }, body.obj, bytes,
        )
    }

    /** The event as the app has it off the wire, through its own reading of the stream. */
    fun event(name: String): AgentEvent {
        val said = json("events/$name")
        return ServerSentEventParser().append("id: ${said["cursor"].str}\nevent: ${said["type"].str}\ndata: $said\n\n".toByteArray()).single().toAgentEvent()!!
    }

    /** The recorded [names], by the path each was asked at, over the app's own client; any other is not found, as the server says it. */
    class Wire(vararg names: String) : Transport {
        private val answers = ConcurrentHashMap<String, Answer>()
        val asked = CopyOnWriteArrayList<String>()
        val bodies = CopyOnWriteArrayList<JsonObject>()

        init { names.forEach { put(it) } }

        /** [name]'s answer, at the path it was asked at or at another that has the same. */
        fun put(name: String, path: String? = null) = answer(name).let { answers["${it.method} ${path ?: it.path}"] = it }

        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
            asked += "$method $path"
            body?.let { bodies += AgentClient.json.parseToJsonElement(it.decodeToString()).obj!! }
            if (path == "/v0/health") return TransportResponse(200, mapOf("content-type" to "application/json"), """{"capabilities":{"artifactActionResults":true,"artifactSecretActions":true}}""".toByteArray())
            val answer = answers["$method $path"] ?: answer("404-catalog-route.json")
            return TransportResponse(answer.status, answer.headers, answer.body)
        }

        override suspend fun close() {}
    }
}
