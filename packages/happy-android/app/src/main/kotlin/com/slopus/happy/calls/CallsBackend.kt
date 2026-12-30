package com.slopus.happy.calls

import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.decode
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.str
import com.slopus.happy.connection.AgentConnectionException
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** Why a call route refused, as the phone says it. */
sealed interface CallRefusal {
    /** `409 call_ended`. */
    data object Ended : CallRefusal
    /** `409 not_in_call`: this phone's participation left. */
    data object NotInCall : CallRefusal
    /** `409 not_ringing`. */
    data object NotRinging : CallRefusal
    /** `404 calls_unavailable`, or `503` with no relay credentials. */
    data object Unavailable : CallRefusal
    /** `409 archived`. */
    data object Archived : CallRefusal
    data object Forbidden : CallRefusal
    data object NotFound : CallRefusal
    /** The server couldn't be asked. */
    data object Offline : CallRefusal
    /** The microphone can't be used: the call goes on, listening. */
    data object Microphone : CallRefusal
    /** The phone has no encoder for any codec the session names. */
    data object NoCodec : CallRefusal
    data class Said(val text: String) : CallRefusal
    data object VoiceChanged : CallRefusal
    data class VoiceRate(val offer: VoicePlugin) : CallRefusal
    data object VoiceDisabled : CallRefusal
    data object VoicePayment : CallRefusal
    data object Failed : CallRefusal

    /** Only says there was nothing left to do: leaving an ended call, declining one that stopped ringing. */
    val moot: Boolean get() = this == Ended || this == NotInCall || this == NotRinging
}

class CallException(val refusal: CallRefusal) : Exception(refusal.toString())

/** A call answered with this phone's session in it. */
class CallJoined(val call: Call, val session: CallSession)

/**
 * Happy Calls' routes (happy-cluster API.md, "Happy Calls"). The live one is
 * [ClusterCalls]; tests keep one in memory. Every one throws a [CallException].
 */
interface CallsBackend {
    /** Starts the channel's call, or joins the one going on there. */
    suspend fun start(channelId: String, mutationId: String): CallJoined
    suspend fun startAgent(agentId: String?, sidebarSpaceId: String?, mutationId: String, quote: VoicePlugin): CallJoined
    suspend fun join(callId: String, mutationId: String): CallJoined
    /** A fresh session for the same participation, with fresh relay credentials. */
    suspend fun token(callId: String): CallSession
    suspend fun heartbeat(callId: String)
    suspend fun focus(callId: String, focus: AgentCallFocus)
    suspend fun leave(callId: String, mutationId: String): Call?
    suspend fun decline(callId: String, mutationId: String): Call?
    suspend fun call(callId: String): Call?
    /** Newest first, and the ID to pass as [before] for the page after, null at the end. */
    suspend fun history(channelId: String, before: String? = null, limit: Int = 30): Pair<List<Call>, String?>
    suspend fun recording(callId: String): CallRecording?
    /** A recorded track's bytes from [from] on. */
    suspend fun track(callId: String, participantId: String, track: String, from: Long = 0): ByteArray
}

class ClusterCalls(private val client: AgentClient) : CallsBackend {
    override suspend fun start(channelId: String, mutationId: String): CallJoined = refusals {
        joined(client.decode("POST", "/v0/messaging/channels/${AgentClient.escape(channelId)}/call", buildJsonObject { put("mutationId", mutationId) }))
    }

    override suspend fun startAgent(agentId: String?, sidebarSpaceId: String?, mutationId: String, quote: VoicePlugin): CallJoined = refusals {
        val url = if (agentId == null) "/v0/calls/agent" else "/v0/agents/${AgentClient.escape(agentId)}/call"
        val answer = try {
            client.decode<JsonObject>("POST", url, buildJsonObject {
                put("mutationId", mutationId)
                put("pluginId", quote.pluginId)
                put("pricePerMinuteMicros", quote.pricePerMinuteMicros)
                sidebarSpaceId?.let { put("sidebarSpaceId", it) }
            })
        } catch (e: AgentApiException) {
            when (e.code) {
                "voice_price_changed" -> throw CallException(CallRefusal.VoiceChanged)
                "voice_disabled" -> throw CallException(CallRefusal.VoiceDisabled)
                "voice_payment_required" -> throw CallException(CallRefusal.VoicePayment)
            }
            if (e.status in setOf(402, 403, 404, 503) && !e.message.isNullOrBlank()) throw CallException(CallRefusal.Said(e.message))
            throw e
        }
        joined(answer)
    }

    override suspend fun join(callId: String, mutationId: String): CallJoined = refusals {
        joined(client.decode("POST", "${path(callId)}/join", buildJsonObject { put("mutationId", mutationId) }))
    }

    override suspend fun token(callId: String): CallSession = refusals {
        CallSession.parse(client.decode<JsonObject>("POST", "${path(callId)}/token", JsonObject(emptyMap()))["session"])
            ?: throw CallException(CallRefusal.Failed)
    }

    override suspend fun heartbeat(callId: String) {
        refusals { client.send("POST", "${path(callId)}/heartbeat", JsonObject(emptyMap())) }
    }

    override suspend fun focus(callId: String, focus: AgentCallFocus) {
        refusals {
            client.send("POST", "${path(callId)}/focus", buildJsonObject {
                put("agentId", focus.agentId?.let(::JsonPrimitive) ?: JsonNull)
                focus.sidebarSpaceId?.let { put("sidebarSpaceId", it) }
            })
        }
    }

    override suspend fun leave(callId: String, mutationId: String): Call? = refusals {
        Call.parse(client.decode<JsonObject>("POST", "${path(callId)}/leave", buildJsonObject { put("mutationId", mutationId) })["call"])
    }

    override suspend fun decline(callId: String, mutationId: String): Call? = refusals {
        Call.parse(client.decode<JsonObject>("POST", "${path(callId)}/decline", buildJsonObject { put("mutationId", mutationId) })["call"])
    }

    override suspend fun call(callId: String): Call? = try {
        refusals { Call.parse(client.decode<JsonObject>("GET", path(callId))["call"]) }
    } catch (e: CallException) {
        if (e.refusal == CallRefusal.NotFound) null else throw e
    }

    override suspend fun history(channelId: String, before: String?, limit: Int): Pair<List<Call>, String?> = refusals {
        val query = listOfNotNull(before?.let { "before=${AgentClient.escape(it)}" }, "limit=$limit").joinToString("&")
        val answer = client.decode<JsonObject>("GET", "/v0/messaging/channels/${AgentClient.escape(channelId)}/calls?$query")
        answer["calls"].arr.orEmpty().mapNotNull(Call::parse) to answer["next"].str
    }

    override suspend fun recording(callId: String): CallRecording? = refusals {
        CallRecording.parse(client.decode<JsonObject>("GET", "${path(callId)}/recording")["recording"])
    }

    override suspend fun track(callId: String, participantId: String, track: String, from: Long): ByteArray = refusals {
        val headers = if (from > 0) mapOf("Range" to "bytes=$from-") else emptyMap()
        val response = client.send("GET", "${path(callId)}/recording/tracks/${AgentClient.escape(participantId)}/${AgentClient.escape(track)}", headers = headers, category = com.slopus.happy.connection.RequestCategory.File)
        // A server that ignored the range answers the whole track.
        if (from > 0 && response.status == 200) response.body.copyOfRange(from.coerceAtMost(response.body.size.toLong()).toInt(), response.body.size) else response.body
    }

    private fun joined(answer: JsonObject): CallJoined {
        val call = Call.parse(answer["call"]) ?: throw CallException(CallRefusal.Failed)
        val session = CallSession.parse(answer["session"]) ?: throw CallException(CallRefusal.Failed)
        return CallJoined(call, session)
    }

    companion object {
        fun path(callId: String) = "/v0/calls/${AgentClient.escape(callId)}"

        fun refusal(e: AgentApiException): CallRefusal = when {
            e.code == "call_ended" -> CallRefusal.Ended
            e.code == "not_in_call" -> CallRefusal.NotInCall
            e.code == "not_ringing" -> CallRefusal.NotRinging
            e.code == "calls_unavailable" -> CallRefusal.Unavailable
            e.code == "archived" -> CallRefusal.Archived
            e.status == 403 -> CallRefusal.Forbidden
            e.status == 404 -> CallRefusal.NotFound
            e.status == 503 -> CallRefusal.Unavailable
            e.status in 400..499 && !e.message.isNullOrBlank() -> CallRefusal.Said(e.message)
            e.status >= 500 -> CallRefusal.Offline
            else -> CallRefusal.Failed
        }

        suspend fun <T> refusals(block: suspend () -> T): T = try {
            block()
        } catch (e: CancellationException) {
            throw e
        } catch (e: CallException) {
            throw e
        } catch (e: AgentApiException) {
            throw CallException(refusal(e))
        } catch (e: AgentConnectionException) {
            throw CallException(if (e.reason == AgentConnectionException.Reason.InvalidResponse) CallRefusal.Failed else CallRefusal.Offline)
        } catch (_: java.io.IOException) {
            throw CallException(CallRefusal.Offline)
        } catch (_: Exception) {
            throw CallException(CallRefusal.Failed)
        }
    }
}
