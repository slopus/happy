package com.slopus.happy.forms

import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.connection.AgentConnectionException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.onSubscription
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * The forms API on a Happy Cloud connection (docs/genui-forms.md 4.4/4.5),
 * behind health's `capabilities.genuiForms`. While [follow]ed it is [on]:
 * every (re)connect reads the chat list's summaries and each chat [watch]ed,
 * and `form.created`, `form.updated` and `form.resolved` keep both current.
 * [answer] posts with this device in the headers, for the audit.
 */
class HttpFormSource(private val client: AgentClient) {
    private val all = MutableStateFlow<Map<String, FormRequest>>(emptyMap())
    private val forms0 = MutableStateFlow<List<FormRequest>>(emptyList())
    private val summaries0 = MutableStateFlow<Map<String, PendingSummary>>(emptyMap())
    private val on0 = MutableStateFlow(false)
    /** The chats open on the phone, by how many screens show each: read again on every reconnect. */
    private val watched = MutableStateFlow<Map<String, Int>>(emptyMap())

    val forms: StateFlow<List<FormRequest>> = forms0
    val summaries: StateFlow<Map<String, PendingSummary>> = summaries0
    /** The server raises forms and they are followed: the tray replaces the inline cards only then. */
    val on: StateFlow<Boolean> = on0.asStateFlow()

    /** Follows the forms until cancelled (the capability gone, the session closed); cancelled, there are none. */
    suspend fun follow(events: SharedFlow<AgentEvent>) {
        try {
            coroutineScope {
                val reads = Channel<Unit>(Channel.CONFLATED)
                launch {
                    for (ask in reads) {
                        readPending()
                        for (agentId in watched.value.keys) read(agentId)
                    }
                }
                on0.value = true
                events.onSubscription { emit(AgentEvent(null, AgentEvent.HELLO, JsonObject(emptyMap()))) }.collect { event ->
                    when {
                        event.type == AgentEvent.HELLO -> reads.trySend(Unit)
                        event.type.startsWith("form.") -> event(event.type, event.data)
                    }
                }
            }
        } finally {
            on0.value = false
            all.value = emptyMap()
            summaries0.value = emptyMap()
            publish()
        }
    }

    /** Keeps [agentId]'s forms read, on open and on every reconnect, while the chat shows. */
    suspend fun watch(agentId: String) {
        watched.update { it + (agentId to (it[agentId] ?: 0) + 1) }
        try {
            read(agentId)
            awaitCancellation()
        } finally {
            watched.update { val left = (it[agentId] ?: 1) - 1; if (left <= 0) it - agentId else it + (agentId to left) }
        }
    }

    /** `GET /v0/agents/:id/forms?status=all`: the open chat's forms and its summary. */
    suspend fun read(agentId: String) {
        val o = get("/v0/agents/${AgentClient.escape(agentId)}/forms?status=all") ?: return
        val read = (o["forms"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonObject)?.let(FormWire::form) }
        all.update { kept ->
            kept.filterValues { it.agentId != agentId } + read.associate { form -> form.id to FormMerge.newer(kept[form.id], form) }
        }
        setSummary(agentId, FormWire.summary(o["summary"] as? JsonObject))
        publish()
    }

    /** `GET /v0/forms/pending`: every conversation's summary, for the chat list. */
    suspend fun readPending() {
        val o = get("/v0/forms/pending") ?: return
        summaries0.value = (o["summaries"] as? JsonArray).orEmpty().mapNotNull { FormWire.summary(it as? JsonObject) }.associateBy { it.agentId }
    }

    /** One `form.*` event's payload, `{agentId, form, summary}`: its form replaces the one kept, and its summary (null: none left) the agent's. */
    fun event(type: String, payload: JsonObject) {
        if (!type.startsWith("form.")) return
        val form = (payload["form"] as? JsonObject)?.let(FormWire::form) ?: return
        all.update { it + (form.id to FormMerge.newer(it[form.id], form)) }
        setSummary(payload.str("agentId") ?: form.agentId, FormWire.summary(payload["summary"] as? JsonObject))
        publish()
    }

    /** The forms as the tray reads them, answering as [device] (read off the main thread, once per answer). */
    fun source(device: () -> FormDevice?): FormSource = object : FormSource {
        override val forms: StateFlow<List<FormRequest>> = this@HttpFormSource.forms
        override val summaries: StateFlow<Map<String, PendingSummary>> = this@HttpFormSource.summaries
        override suspend fun answer(formId: String, answerId: String, action: String, values: JsonObject, secret: String?): FormReply =
            answer(formId, answerId, action, values, secret, withContext(Dispatchers.IO) { runCatching(device).getOrNull() })
    }

    suspend fun answer(formId: String, answerId: String, action: String, values: JsonObject, secret: String?, device: FormDevice?): FormReply {
        val body = buildJsonObject {
            put("answerId", answerId)
            put("action", action)
            put("values", values)
            if (secret != null) put("secret", secret)
        }
        val headers = if (device == null) emptyMap() else buildMap {
            put("X-Happy-Device-Id", device.deviceId)
            put("X-Happy-Platform", device.platform)
            put("X-Happy-App-Version", device.appVersion)
            device.name?.let { put("X-Happy-Device-Name", it) }
        }
        val reply = try {
            val response = client.send("POST", "/v0/forms/${AgentClient.escape(formId)}/answer", body, headers)
            val o = parse(response.text)
            val form = (o?.get("form") as? JsonObject)?.let(FormWire::form)
            if (form != null) FormReply.Taken(form, o.str("outcome")) else FormReply.Retry
        } catch (e: CancellationException) {
            throw e
        } catch (e: AgentApiException) {
            val o = e.body as? JsonObject
            when (e.status) {
                409 -> FormReply.Closed((o?.get("form") as? JsonObject)?.let(FormWire::form))
                422 -> FormReply.Invalid(
                    o?.str("error") ?: e.message,
                    (o?.get("fields") as? JsonArray).orEmpty().mapNotNull { f -> (f as? JsonObject)?.let { it.str("name")?.let { n -> n to (it.str("message") ?: "") } } }.toMap(),
                )
                in 500..599 -> FormReply.Retry
                else -> FormReply.Refused(o?.str("error") ?: e.message)
            }
        } catch (_: AgentConnectionException) {
            FormReply.Retry
        } catch (_: Exception) {
            FormReply.Retry
        }
        // What the server settled is kept at once; its event says the same again.
        when (reply) {
            is FormReply.Taken -> all.update { it + (reply.form.id to FormMerge.newer(it[reply.form.id], reply.form)) }.also { publish() }
            is FormReply.Closed -> reply.form?.let { form -> all.update { it + (form.id to FormMerge.newer(it[form.id], form)) }; publish() }
            else -> Unit
        }
        return reply
    }

    private fun setSummary(agentId: String, summary: PendingSummary?) {
        summaries0.update { if (summary == null) it - agentId else it + (agentId to summary) }
    }

    private fun publish() {
        forms0.value = all.value.values.sortedBy { it.createdAt }
    }

    private suspend fun get(path: String): JsonObject? = try {
        parse(client.send("GET", path).text)
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        null
    }

    private fun parse(text: String): JsonObject? = FormWire.parse(text) as? JsonObject

    private fun JsonObject.str(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.content

    companion object {
        /** Health's word that the server raises forms (`capabilities.genuiForms: true`); `capabilities.forms` is the older Gen UI forms. */
        fun served(health: JsonElement?): Boolean =
            (((health as? JsonObject)?.get("capabilities") as? JsonObject)?.get("genuiForms") as? JsonPrimitive)?.takeIf { !it.isString }?.content == "true"
    }
}

/** Which of two copies of one form to keep: a read and an event may cross, and the greater [FormRequest.version] wins. */
object FormMerge {
    fun newer(kept: FormRequest?, incoming: FormRequest): FormRequest {
        kept ?: return incoming
        val a = kept.version?.toLongOrNull()
        val b = incoming.version?.toLongOrNull()
        if (a != null && b != null) return if (b >= a) incoming else kept
        // Without versions, a settled form never goes back to waiting.
        return if (!kept.pending && incoming.pending) kept else incoming
    }
}
