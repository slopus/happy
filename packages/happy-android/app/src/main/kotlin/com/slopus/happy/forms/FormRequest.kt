package com.slopus.happy.forms

import androidx.compose.runtime.Immutable
import com.slopus.happy.genui.GenUi
import com.slopus.happy.genui.RenderDocument
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull

// GenUI Forms (happy-cluster docs/genui-forms.md, contract v1): every
// request for a person's answer in Happy (agent questions, permission and
// sandbox prompts, joining a private computer, handbook reviews, secret
// requests) is one form, keyed by the agent conversation it waits in.
// Clients never make forms; they show them, answer them, and keep the
// record of how each ended.

/**
 * Who raised a form. [System] is happy-cluster's own code, and only a
 * system form that says [FormRequest.security] looks like a security
 * prompt ([FormLook]); [Agent] is a model's, whatever it says about itself.
 */
enum class FormOrigin { Agent, System }

/** The kinds this build words; the set is open, and one it doesn't know is [Other], drawn generically. */
enum class FormKind { Question, Form, Permission, JoinComputer, HandbookApply, Secret, PluginSetup, Purchase, Other }

enum class FormCategory { Security, Development, General }

enum class FormSeverity { Critical, Normal, Low }

enum class FormUrgency { Urgent, Normal }

enum class FormStatus { Pending, Answered, Expired, Canceled, Superseded }

enum class TimeoutAction { Deny, Cancel, Default }

enum class FormActionStyle { Primary, Destructive, Secondary }

/** Who settled a form: a person, its clock, or the server's own code. */
enum class AnsweredBy { Person, Timeout, System }

/** How a form ended, in the server's word (contract v1.1); null while it waits. Unknown words read [Answered]. */
enum class FormOutcome { Approved, Denied, Applied, Dismissed, Answered, Expired, Canceled, Superseded }

/** One of the document's `submit` elements, summarised for a one-line row and notification actions. */
@Immutable
data class FormAction(val id: String, val label: String, val style: FormActionStyle = FormActionStyle.Secondary)

/** What the server does once [FormRequest.expiresAt] passes unanswered; [values] are a `default`'s answer. */
@Immutable
data class FormTimeout(val action: TimeoutAction, val values: JsonObject? = null)

/** Where an answer was given. [name] is the device's own ("Steve’s iPhone"), where it sent one. */
@Immutable
data class FormDevice(val deviceId: String, val platform: String, val appVersion: String, val name: String? = null)

@Immutable
data class FormAnswerer(val userId: String, val name: String)

@Immutable
data class FormResponse(
    val action: String,
    val values: JsonObject = JsonObject(emptyMap()),
    val by: AnsweredBy = AnsweredBy.Person,
    val answeredBy: FormAnswerer? = null,
    val answeredAt: Long = 0,
    val device: FormDevice? = null,
)

/**
 * One form, as `GET /v0/agents/:id/forms` and the `form.*` events carry it.
 * [document] is the compiled Gen UI render document whose `input`s are the
 * fields and whose `submit`s are the buttons (docs/genui/FORMS.md); null
 * when it carries none this build can draw, and then [actions] alone are
 * offered. Times are epoch milliseconds.
 */
@Immutable
data class FormRequest(
    val id: String,
    val agentId: String,
    val origin: FormOrigin,
    val kind: FormKind,
    val title: String,
    val category: FormCategory = FormCategory.General,
    val security: Boolean = false,
    val toolCallId: String? = null,
    val runId: String? = null,
    val severity: FormSeverity = FormSeverity.Normal,
    val urgency: FormUrgency = FormUrgency.Normal,
    val blocking: Boolean = false,
    /** Written by the server, shown verbatim. */
    val topLabel: String? = null,
    val topLabelKey: String? = null,
    val bodyMarkdown: String? = null,
    val document: RenderDocument? = null,
    val actions: List<FormAction> = emptyList(),
    val createdAt: Long = 0,
    val expiresAt: Long? = null,
    val onTimeout: FormTimeout? = null,
    /** Whether the person reading it may answer; false shows it read-only, waiting for someone who can. */
    val canAnswer: Boolean = true,
    val audience: String? = null,
    val status: FormStatus = FormStatus.Pending,
    val response: FormResponse? = null,
    /** Why it was canceled or superseded, in the server's words. */
    val resolution: String? = null,
    val outcome: FormOutcome? = null,
    val serverAction: String? = null,
    /** What the server action acts on, as its params name it (a computer's name): "join private computer “core”". */
    val serverActionTarget: String? = null,
    val version: String? = null,
) {
    val pending: Boolean get() = status == FormStatus.Pending
}

/**
 * The chat list's word on one conversation: how many forms wait there and
 * how pressing the first is. Every form event carries the new one; nothing
 * pending is no summary.
 */
@Immutable
data class PendingSummary(
    val agentId: String,
    val count: Int,
    val severity: FormSeverity = FormSeverity.Normal,
    val urgent: Boolean = false,
    val blocking: Boolean = false,
    val security: Boolean = false,
    val topLabel: String? = null,
    val earliestExpiresAt: Long? = null,
    val formIds: List<String> = emptyList(),
)

/**
 * The `formRef` on the tool call that raised a form: what the transcript
 * draws in the card's place, one line, kept current by `message.updated`.
 * [outcome] is the server's words ("Approved by Steve"), null while it waits.
 */
@Immutable
data class FormRef(val formId: String, val kind: FormKind, val title: String, val status: FormStatus, val outcome: String? = null)

/**
 * The contract's JSON, read leniently as the app reads Gen UI: an unknown
 * kind is [FormKind.Other], an unknown category general, an unknown style
 * secondary, and a form without an id, an agent or a title is no form.
 * `security` holds only with origin `system`, whatever the JSON says.
 */
object FormWire {
    private val json = Json { ignoreUnknownKeys = true; isLenient = true }

    fun parse(text: String): JsonElement? = runCatching { json.parseToJsonElement(text) }.getOrNull()

    fun form(o: JsonObject): FormRequest? {
        val id = o.str("id") ?: return null
        val agentId = o.str("agentId") ?: return null
        val title = o.str("title") ?: return null
        val origin = if (o.str("origin") == "system") FormOrigin.System else FormOrigin.Agent
        return FormRequest(
            id = id,
            agentId = agentId,
            origin = origin,
            security = origin == FormOrigin.System && o.bool("security") == true,
            kind = kind(o.str("kind")),
            category = when (o.str("category")) {
                "security" -> FormCategory.Security
                "development" -> FormCategory.Development
                else -> FormCategory.General
            },
            title = title,
            toolCallId = o.str("toolCallId"),
            runId = o.str("runId"),
            severity = severity(o.str("severity")),
            urgency = if (o.str("urgency") == "urgent") FormUrgency.Urgent else FormUrgency.Normal,
            blocking = o.bool("blocking") ?: false,
            topLabel = o.str("topLabel"),
            topLabelKey = o.str("topLabelKey"),
            bodyMarkdown = o.str("bodyMarkdown"),
            document = (o["document"] as? JsonObject)?.let { GenUi.parse(it.toString()) }?.takeIf { it.drawable },
            actions = o.arr("actions").mapNotNull { (it as? JsonObject)?.let(::action) },
            createdAt = o.long("createdAt") ?: 0,
            expiresAt = o.long("expiresAt"),
            onTimeout = (o["onTimeout"] as? JsonObject)?.let { t ->
                when (t.str("action")) {
                    "deny" -> TimeoutAction.Deny
                    "default" -> TimeoutAction.Default
                    "cancel" -> TimeoutAction.Cancel
                    else -> null
                }?.let { FormTimeout(it, t["values"] as? JsonObject) }
            },
            canAnswer = o.bool("canAnswer") ?: true,
            audience = (o["audience"] as? JsonObject)?.str("kind"),
            status = when (o.str("status")) {
                "answered" -> FormStatus.Answered
                "expired" -> FormStatus.Expired
                "canceled", "cancelled" -> FormStatus.Canceled
                "superseded" -> FormStatus.Superseded
                else -> FormStatus.Pending
            },
            response = (o["response"] as? JsonObject)?.let(::response),
            resolution = (o["resolution"] as? JsonObject)?.str("reason"),
            outcome = o.str("outcome")?.let(::outcome),
            serverAction = (o["serverAction"] as? JsonObject)?.str("type"),
            serverActionTarget = ((o["serverAction"] as? JsonObject)?.get("params") as? JsonObject)?.let { it.str("computerName") ?: it.str("name") },
            version = o.str("version") ?: o.long("version")?.toString(),
        )
    }

    fun summary(o: JsonObject?): PendingSummary? {
        o ?: return null
        val agentId = o.str("agentId") ?: return null
        val count = o.long("count")?.toInt() ?: return null
        if (count <= 0) return null
        return PendingSummary(
            agentId = agentId,
            count = count,
            severity = severity(o.str("severity")),
            urgent = o.bool("urgent") ?: false,
            blocking = o.bool("blocking") ?: false,
            security = o.bool("security") ?: false,
            topLabel = o.str("topLabel"),
            earliestExpiresAt = o.long("earliestExpiresAt"),
            formIds = o.arr("formIds").mapNotNull { (it as? JsonPrimitive)?.contentOrNull },
        )
    }

    fun ref(o: JsonObject?): FormRef? {
        o ?: return null
        val formId = o.str("formId") ?: return null
        return FormRef(
            formId = formId,
            kind = kind(o.str("kind")),
            title = o.str("title").orEmpty(),
            status = when (o.str("status")) {
                "answered" -> FormStatus.Answered
                "expired" -> FormStatus.Expired
                "canceled", "cancelled" -> FormStatus.Canceled
                "superseded" -> FormStatus.Superseded
                else -> FormStatus.Pending
            },
            outcome = o.str("outcome"),
        )
    }

    private fun kind(value: String?): FormKind = when (value) {
        "question" -> FormKind.Question
        "form" -> FormKind.Form
        "permission" -> FormKind.Permission
        "join_computer" -> FormKind.JoinComputer
        "handbook_apply" -> FormKind.HandbookApply
        "secret" -> FormKind.Secret
        "plugin_setup" -> FormKind.PluginSetup
        "purchase" -> FormKind.Purchase
        else -> FormKind.Other
    }

    fun outcome(value: String): FormOutcome = when (value) {
        "approved" -> FormOutcome.Approved
        "denied" -> FormOutcome.Denied
        "applied" -> FormOutcome.Applied
        "dismissed" -> FormOutcome.Dismissed
        "expired" -> FormOutcome.Expired
        "canceled", "cancelled" -> FormOutcome.Canceled
        "superseded" -> FormOutcome.Superseded
        else -> FormOutcome.Answered
    }

    private fun severity(value: String?): FormSeverity = when (value) {
        "critical" -> FormSeverity.Critical
        "low" -> FormSeverity.Low
        else -> FormSeverity.Normal
    }

    private fun action(o: JsonObject): FormAction? {
        val id = o.str("id") ?: return null
        return FormAction(
            id = id,
            label = o.str("label") ?: id,
            style = when (o.str("style")) {
                "primary" -> FormActionStyle.Primary
                "destructive" -> FormActionStyle.Destructive
                else -> FormActionStyle.Secondary
            },
        )
    }

    private fun response(o: JsonObject): FormResponse? {
        val action = o.str("action") ?: return null
        return FormResponse(
            action = action,
            values = o["values"] as? JsonObject ?: JsonObject(emptyMap()),
            by = when (o.str("by")) {
                "timeout" -> AnsweredBy.Timeout
                "system" -> AnsweredBy.System
                else -> AnsweredBy.Person
            },
            answeredBy = (o["answeredBy"] as? JsonObject)?.let { by -> by.str("userId")?.let { FormAnswerer(it, by.str("name") ?: it) } },
            answeredAt = o.long("answeredAt") ?: 0,
            device = (o["device"] as? JsonObject)?.let { d ->
                FormDevice(d.str("deviceId").orEmpty(), d.str("platform") ?: "unknown", d.str("appVersion").orEmpty(), d.str("name"))
            },
        )
    }

    private fun JsonObject.str(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it !is JsonNull && it.isString }?.contentOrNull
    private fun JsonObject.bool(key: String): Boolean? = (this[key] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull
    private fun JsonObject.long(key: String): Long? = (this[key] as? JsonPrimitive)?.takeIf { it !is JsonNull && !it.isString }?.doubleOrNull?.toLong()
    private fun JsonObject.arr(key: String): List<JsonElement> = (this[key] as? JsonArray).orEmpty()
}
