package com.slopus.happy.forms

import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.connection.AgentConnectionException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * The forms API on a Happy Cloud connection (docs/genui-forms.md 4.4/4.5),
 * behind health's `capabilities.genuiForms`. [read] and [readPending] fill
 * it on open and after an event gap; [event] keeps it current from
 * `form.created`, `form.updated` and `form.resolved`; [answer] posts with
 * this device in the headers, for the audit.
 */
class HttpFormSource(private val client: AgentClient, private val device: FormDevice) : FormSource {
    private val all = MutableStateFlow<Map<String, FormRequest>>(emptyMap())
    private val forms0 = MutableStateFlow<List<FormRequest>>(emptyList())
    private val summaries0 = MutableStateFlow<Map<String, PendingSummary>>(emptyMap())

    override val forms: StateFlow<List<FormRequest>> = forms0
    override val summaries: StateFlow<Map<String, PendingSummary>> = summaries0

    /** `GET /v0/agents/:id/forms?status=all`: the open chat's forms and its summary. */
    suspend fun read(agentId: String) {
        val o = get("/v0/agents/${AgentClient.escape(agentId)}/forms?status=all") ?: return
        val read = (o["forms"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonObject)?.let(FormWire::form) }
        all.update { kept -> kept.filterValues { it.agentId != agentId } + read.associateBy { it.id } }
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
        all.update { it + (form.id to form) }
        setSummary(payload.str("agentId") ?: form.agentId, FormWire.summary(payload["summary"] as? JsonObject))
        publish()
    }

    override suspend fun answer(formId: String, answerId: String, action: String, values: JsonObject, secret: String?): FormReply {
        val body = buildJsonObject {
            put("answerId", answerId)
            put("action", action)
            put("values", values)
            if (secret != null) put("secret", secret)
        }
        val headers = buildMap {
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
            is FormReply.Taken -> all.update { it + (reply.form.id to reply.form) }.also { publish() }
            is FormReply.Closed -> reply.form?.let { form -> all.update { it + (form.id to form) }; publish() }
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
        /** Health's word that the server raises forms: the tray replaces the inline cards only then. */
        fun served(health: JsonElement?): Boolean =
            (((health as? JsonObject)?.get("capabilities") as? JsonObject)?.get("genuiForms") as? JsonPrimitive)?.takeIf { !it.isString }?.content == "true"
    }
}
