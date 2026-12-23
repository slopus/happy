package com.slopus.happy.clienttools

import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.decode
import com.slopus.happy.connection.AgentConnectionException
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put

/**
 * One call of a client tool, as the server sends it (happy-cluster's
 * docs/client-tools.md). [confirm] is the server's word that the person is
 * asked first; [attended], that the run was started by their own message.
 * The limits are durations from now, so the clocks need not agree.
 */
@Serializable
data class ClientToolCall(
    val id: String,
    val agentId: String,
    val tool: String,
    val arguments: JsonObject = JsonObject(emptyMap()),
    /** Asked first unless the server says otherwise. */
    val confirm: Boolean = true,
    val attended: Boolean = false,
    val confirmMs: Long = CONFIRM_MILLIS,
    val timeoutMs: Long = TIMEOUT_MILLIS,
) {
    companion object {
        const val CONFIRM_MILLIS = 120_000L
        const val TIMEOUT_MILLIS = 15_000L
    }
}

/** How far a call has come, as the server is told. */
enum class ClientToolStatus(val wire: String) { Received("received"), Confirming("confirming"), Running("running") }

/** How a call ended here: kept, so a lost answer can be given again. */
sealed interface ClientToolOutcome {
    data class Completed(val result: JsonElement) : ClientToolOutcome
    data object Denied : ClientToolOutcome
    /** [error] is for the model. */
    data class Failed(val error: String) : ClientToolOutcome
}

/** What the server says to a status or a result. */
enum class ClientToolAnswer {
    /** `204`: for `running`, the licence to act. */
    Taken,
    /** `404` or `409 call_ended`: it is over; stop and do nothing more. */
    Ended,
    /** Any other refusal, which asking again won't change. */
    Refused,
}

/** The three routes, apart so tests and the debug fixture can answer them. A failure worth trying again is thrown. */
interface ClientToolsBackend {
    /** `PUT /v0/client-tools/streams/:streamId`: this client's calls still open; null when it was refused, which the same again would be too: a body the server can't take (400), a stream that isn't ours any more (404), as many clients as a person may have (409). */
    suspend fun register(streamId: String, registration: JsonObject): List<ClientToolCall>?

    suspend fun status(callId: String, clientId: String, status: ClientToolStatus): ClientToolAnswer

    suspend fun result(callId: String, clientId: String, outcome: ClientToolOutcome): ClientToolAnswer
}

internal object ClientToolsWire {
    const val MAX_RESULT_BYTES = 64 * 1024
    const val MAX_ERROR = 1_024

    private fun text(element: JsonElement?): String? = (element as? JsonPrimitive)?.contentOrNull

    private fun parsed(data: String): JsonObject? = runCatching { AgentClient.json.parseToJsonElement(data) as? JsonObject }.getOrNull()

    /** A call this build can read; one it can't is dropped alone. */
    fun call(element: JsonElement?): ClientToolCall? =
        runCatching { AgentClient.json.decodeFromJsonElement(ClientToolCall.serializer(), element!!) }.getOrNull()?.takeIf { it.id.isNotEmpty() }

    /** `client_tool.call`'s data. */
    fun called(data: String): ClientToolCall? = call(parsed(data)?.get("call"))

    /** `client_tool.cancel`'s data: the call that is over. Why makes no difference here. */
    fun cancelled(data: String): String? = text(parsed(data)?.get("callId"))

    fun calls(answer: JsonObject): List<ClientToolCall> = (answer["calls"] as? JsonArray).orEmpty().mapNotNull(::call)

    fun registration(clientId: String, device: ClientToolsDevice, active: Boolean, tools: List<ClientTool<*>>): JsonObject = buildJsonObject {
        put("clientId", clientId)
        put("deviceId", device.deviceId)
        put("deviceKind", if (device.tablet) "tablet" else "phone")
        put("platform", "android")
        label(device.name)?.let { put("name", it) }
        label(device.appVersion)?.let { put("appVersion", it) }
        put("active", active)
        put("tools", JsonArray(tools.map { it.wire }))
    }

    private fun label(value: String): String? = value.filterNot(Char::isISOControl).trim().take(64).dropLastWhile(Char::isHighSurrogate).ifEmpty { null }

    fun result(clientId: String, outcome: ClientToolOutcome): JsonObject = buildJsonObject {
        put("clientId", clientId)
        when (outcome) {
            is ClientToolOutcome.Completed -> { put("outcome", "completed"); put("result", outcome.result) }
            ClientToolOutcome.Denied -> put("outcome", "denied")
            is ClientToolOutcome.Failed -> { put("outcome", "failed"); put("error", outcome.error) }
        }
    }
}

class AgentClientToolsBackend(private val client: AgentClient) : ClientToolsBackend {
    override suspend fun register(streamId: String, registration: JsonObject): List<ClientToolCall>? = try {
        ClientToolsWire.calls(client.decode<JsonObject>("PUT", "/v0/client-tools/streams/${AgentClient.escape(streamId)}", registration))
    } catch (e: AgentApiException) {
        if (e.status >= 500) throw e
        null
    } catch (e: AgentConnectionException) {
        if (e.reason == AgentConnectionException.Reason.Unavailable) throw e
        null
    }

    override suspend fun status(callId: String, clientId: String, status: ClientToolStatus): ClientToolAnswer =
        post(callId, "status", buildJsonObject { put("clientId", clientId); put("status", status.wire) })

    override suspend fun result(callId: String, clientId: String, outcome: ClientToolOutcome): ClientToolAnswer =
        post(callId, "result", ClientToolsWire.result(clientId, outcome))

    private suspend fun post(callId: String, what: String, body: JsonObject): ClientToolAnswer = try {
        // Only a 204 is a yes: anything else never lets a call act.
        if (client.send("POST", "/v0/client-tools/calls/${AgentClient.escape(callId)}/$what", body).status == 204) ClientToolAnswer.Taken else ClientToolAnswer.Refused
    } catch (e: AgentApiException) {
        when {
            e.status == 404 -> ClientToolAnswer.Ended
            // Still open, but not where this answer fits.
            e.status == 409 -> if (e.code == "call_not_running") ClientToolAnswer.Refused else ClientToolAnswer.Ended
            e.status in 400..499 && e.status !in RETRIED -> ClientToolAnswer.Refused
            else -> throw e
        }
    }

    private companion object {
        val RETRIED = setOf(408, 425, 429)
    }
}
