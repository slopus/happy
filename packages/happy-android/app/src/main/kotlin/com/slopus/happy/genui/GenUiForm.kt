package com.slopus.happy.genui

import androidx.compose.runtime.Immutable
import java.net.URI
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeParseException
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray

// Gen UI forms (happy-cluster docs/genui/FORMS.md, "Wire contract (clients)"):
// a tool call's card holding `input` elements and `submit` actions, the
// call's `form` state the server keeps, and what a submission sends and
// hears back. The server checks everything again; these checks only spare
// the person a round trip.

enum class FormState { Open, Submitted, Expired, Cancelled, Unknown }

/** The submission the server recorded: [element] is the render key of the `submit` pressed (or the `submitOnPick` select). */
@Immutable
data class FormSubmission(val element: String?, val values: JsonObject, val userId: String?, val at: Long?)

/** A tool call's `form`, as the server says it now; [mode] is `wait` or `background`. */
@Immutable
data class GenUiForm(val mode: String?, val state: FormState, val expiresAt: Long?, val submission: FormSubmission?) {
    val open: Boolean get() = state == FormState.Open

    companion object {
        /** The call's `form`, or null where it has none; an unknown state reads [FormState.Unknown], never open. */
        fun parse(value: JsonElement?): GenUiForm? {
            val o = value as? JsonObject ?: return null
            val state = when ((o["state"] as? JsonPrimitive)?.takeIf { it.isString }?.content) {
                "open" -> FormState.Open
                "submitted" -> FormState.Submitted
                "expired" -> FormState.Expired
                "cancelled" -> FormState.Cancelled
                else -> FormState.Unknown
            }
            val submission = (o["submission"] as? JsonObject)?.let { s ->
                FormSubmission(
                    (s["element"] as? JsonPrimitive)?.takeIf { it.isString }?.content,
                    s["values"] as? JsonObject ?: JsonObject(emptyMap()),
                    (s["userId"] as? JsonPrimitive)?.takeIf { it.isString }?.content,
                    (s["at"] as? JsonPrimitive)?.takeIf { !it.isString }?.content?.toDoubleOrNull()?.toLong(),
                )
            }
            return GenUiForm(
                (o["mode"] as? JsonPrimitive)?.takeIf { it.isString }?.content, state,
                (o["expiresAt"] as? JsonPrimitive)?.takeIf { !it.isString }?.content?.toDoubleOrNull()?.toLong(), submission,
            )
        }
    }
}

/** One input's answer as the person is giving it. */
@Immutable
sealed interface FormValue {
    data class Text(val text: String) : FormValue
    data class Toggle(val on: Boolean) : FormValue

    /** [selected] option values; [otherPicked] is the free-form option chosen, [other] its words. */
    data class Select(val selected: List<String>, val otherPicked: Boolean = false, val other: String = "") : FormValue
}

/** Why a field can't be sent. [Server] is the server's own words (a `422`). */
@Immutable
sealed interface FieldError {
    data object Required : FieldError
    data class TooShort(val min: Int) : FieldError
    data class TooLong(val max: Int) : FieldError
    data object Email : FieldError
    data object Url : FieldError
    data object Number : FieldError
    data class BelowMin(val min: String) : FieldError
    data class AboveMax(val max: String) : FieldError
    data object Date : FieldError
    data class TooFew(val min: Int) : FieldError
    data class TooMany(val max: Int) : FieldError
    data object OtherEmpty : FieldError
    data class Server(val message: String) : FieldError
}

/** What a submission heard: the form as it now stands ([Taken] or [Closed], a `409`), fields to mark, a refusal, or nothing yet. */
sealed interface FormAnswer {
    data class Taken(val form: GenUiForm) : FormAnswer
    data class Closed(val form: GenUiForm?) : FormAnswer
    data class Invalid(val fields: Map<String, String>, val error: String?) : FormAnswer
    data class Refused(val error: String?) : FormAnswer
    data object Retry : FormAnswer
}

object GenUiForms {
    /** Text fields allow this many characters unless they say fewer. */
    const val MAX_LENGTH = 20_000

    private val EMAIL = Regex("[^\\s@]+@[^\\s@]+\\.[^\\s@]+")
    private val NUMBER = Regex("[-+]?(\\d+\\.?\\d*|\\.\\d+)([eE][-+]?\\d+)?")
    private val DATE = Regex("\\d{4}-\\d{2}-\\d{2}")

    /** Every input of [document], in document order from its root (one form a document). */
    fun inputs(document: RenderDocument): List<Pair<String, Element.Input>> {
        val root = document.root ?: return emptyList()
        val out = ArrayList<Pair<String, Element.Input>>()
        fun visit(key: String) {
            val e = document.elements[key] ?: return
            if (e is Element.Input) out += key to e
            val next = if (e is Element.Switch) e.compact + e.regular else e.children
            next.forEach(::visit)
        }
        visit(root)
        // A switch's two branches may hold the same input twice: one answer a name.
        return out.distinctBy { it.second.name }
    }

    /** Whether [document] is a form: it holds an input or a `submit`. */
    fun isForm(document: RenderDocument): Boolean = document.elements.values.any {
        it is Element.Input || (it as? Element.Button)?.action is Action.Submit || (it as? Element.Press)?.action is Action.Submit
    }

    /** [input]'s first value: its `default`, else empty, off or nothing picked. */
    fun initial(input: Element.Input): FormValue = when (input.kind) {
        InputKind.Toggle -> FormValue.Toggle((input.default as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull ?: false)
        InputKind.Select -> {
            val picked = when (val d = input.default) {
                is JsonPrimitive -> listOfNotNull(d.takeIf { it.isString }?.content)
                is JsonArray -> d.mapNotNull { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.content }
                else -> emptyList()
            }.filter { v -> input.options.any { it.value == v } }
            FormValue.Select(if (input.multiple) ordered(input, picked) else picked.take(1))
        }
        else -> FormValue.Text((input.default as? JsonPrimitive)?.content?.takeIf { input.default !is JsonNull } ?: "")
    }

    /** [input]'s answer as the server recorded it in [values], or null where it holds none. */
    fun submitted(input: Element.Input, values: JsonObject): FormValue? {
        val v = values[input.name] ?: return null
        return when (input.kind) {
            InputKind.Toggle -> FormValue.Toggle((v as? JsonPrimitive)?.booleanOrNull == true)
            InputKind.Select -> {
                val o = v as? JsonObject
                val selected = (o?.get("selected") as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.content }.orEmpty()
                val other = (o?.get("other") as? JsonPrimitive)?.takeIf { it.isString }?.content
                FormValue.Select(selected, other != null, other.orEmpty())
            }
            else -> FormValue.Text((v as? JsonPrimitive)?.takeIf { it !is JsonNull }?.content.orEmpty())
        }
    }

    /** [picked] in the options' order, so the answer never depends on the order of taps. */
    fun ordered(input: Element.Input, picked: Collection<String>): List<String> = input.options.map { it.value }.filter { it in picked }

    /** [value] after the person picked or unpicked [option] of [input]; a single choice replaces, and picking Other clears it. */
    fun toggle(input: Element.Input, value: FormValue.Select, option: String?): FormValue.Select = when {
        option == null && input.multiple -> value.copy(otherPicked = !value.otherPicked)
        option == null -> value.copy(selected = emptyList(), otherPicked = true)
        input.multiple -> value.copy(selected = ordered(input, if (option in value.selected) value.selected - option else value.selected + option))
        else -> value.copy(selected = listOf(option), otherPicked = false)
    }

    /** The first problem with [value] for [input], or null when it may be sent. */
    fun check(input: Element.Input, value: FormValue?): FieldError? = when (input.kind) {
        InputKind.Toggle -> FieldError.Required.takeIf { input.required && (value as? FormValue.Toggle)?.on != true }
        InputKind.Select -> checkSelect(input, value as? FormValue.Select ?: FormValue.Select(emptyList()))
        else -> checkText(input, (value as? FormValue.Text)?.text.orEmpty())
    }

    private fun checkSelect(input: Element.Input, value: FormValue.Select): FieldError? {
        if (value.otherPicked && value.other.isBlank()) return FieldError.OtherEmpty
        val count = value.selected.size + if (value.otherPicked) 1 else 0
        if (count == 0) return FieldError.Required.takeIf { input.required }
        if (input.multiple) {
            input.min?.toInt()?.let { if (count < it) return FieldError.TooFew(it) }
            input.max?.toInt()?.let { if (count > it) return FieldError.TooMany(it) }
        }
        return null
    }

    private fun checkText(input: Element.Input, text: String): FieldError? {
        if (text.isBlank()) return FieldError.Required.takeIf { input.required }
        val length = text.codePointCount(0, text.length)
        when (input.kind) {
            InputKind.Number -> {
                val number = text.trim().takeIf { NUMBER.matches(it) }?.toDoubleOrNull() ?: return FieldError.Number
                input.min?.let { if (number < it) return FieldError.BelowMin(plain(it)) }
                input.max?.let { if (number > it) return FieldError.AboveMax(plain(it)) }
                return null
            }
            InputKind.Date -> return FieldError.Date.takeIf { !date(text) }
            InputKind.Email -> if (!EMAIL.matches(text.trim())) return FieldError.Email
            InputKind.Url -> if (!url(text.trim())) return FieldError.Url
            else -> Unit
        }
        input.minLength?.let { if (length < it) return FieldError.TooShort(it) }
        val max = input.maxLength ?: MAX_LENGTH
        if (length > max) return FieldError.TooLong(max)
        return null
    }

    /** Every field's problem, by name; empty when the form may be sent. */
    fun check(inputs: List<Element.Input>, values: Map<String, FormValue>): Map<String, FieldError> =
        inputs.mapNotNull { input -> check(input, values[input.name])?.let { input.name to it } }.toMap()

    /**
     * The POST's `values`: every input by name, an empty text as `null`, a
     * toggle as a boolean, a select as `{selected, other}`. A `submit`
     * element's fixed values are never sent; the server merges them.
     */
    fun values(inputs: List<Element.Input>, values: Map<String, FormValue>): JsonObject = buildJsonObject {
        for (input in inputs) {
            val value = values[input.name] ?: initial(input)
            when (value) {
                is FormValue.Toggle -> put(input.name, value.on)
                is FormValue.Text -> put(input.name, value.text.takeIf { it.isNotBlank() }?.let(::JsonPrimitive) ?: JsonNull)
                is FormValue.Select -> put(
                    input.name,
                    buildJsonObject {
                        putJsonArray("selected") { ordered(input, value.selected).forEach { add(JsonPrimitive(it)) } }
                        put("other", value.other.takeIf { value.otherPicked && it.isNotBlank() }?.let(::JsonPrimitive) ?: JsonNull)
                    },
                )
            }
        }
    }

    /** `POST /v0/agents/{agentId}/tool-calls/{callId}/form`, each segment escaped by [escape]. */
    fun path(agentId: String, callId: String, escape: (String) -> String): String =
        "/v0/agents/${escape(agentId)}/tool-calls/${escape(callId)}/form"

    /** The submission: [id] the same on every retry of it. */
    fun body(id: String, element: String, values: JsonObject): JsonObject = buildJsonObject {
        put("id", id)
        put("element", element)
        put("values", values)
    }

    /** What [status] and its [body] mean; [status] 0 is a request that never answered. */
    fun answer(status: Int, body: JsonElement?): FormAnswer {
        val o = body as? JsonObject
        val error = (o?.get("error") as? JsonPrimitive)?.takeIf { it.isString }?.content
        return when {
            status in 200..299 -> GenUiForm.parse(o?.get("form"))?.let { FormAnswer.Taken(it) } ?: FormAnswer.Retry
            status == 409 -> FormAnswer.Closed(GenUiForm.parse(o?.get("form")))
            status == 422 -> FormAnswer.Invalid(
                (o?.get("fields") as? JsonArray).orEmpty().mapNotNull { f ->
                    val field = f as? JsonObject ?: return@mapNotNull null
                    val name = (field["name"] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: return@mapNotNull null
                    name to ((field["message"] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: error.orEmpty())
                }.toMap(),
                error,
            )
            status == 0 || status == 408 || status == 429 || status >= 500 -> FormAnswer.Retry
            else -> FormAnswer.Refused(error)
        }
    }

    /** A `YYYY-MM-DD` that is a real day. */
    fun date(text: String): Boolean = DATE.matches(text) && try {
        LocalDate.parse(text, DateTimeFormatter.ISO_LOCAL_DATE)
        true
    } catch (_: DateTimeParseException) {
        false
    }

    private fun url(text: String): Boolean = runCatching {
        val uri = URI(text)
        (uri.scheme.equals("http", true) || uri.scheme.equals("https", true)) && !uri.host.isNullOrEmpty()
    }.getOrDefault(false)

    /** A bound as written: 10, not 10.0. */
    private fun plain(n: Double): String = if (n == Math.floor(n) && !n.isInfinite() && kotlin.math.abs(n) < 1e15) n.toLong().toString() else n.toString()
}
