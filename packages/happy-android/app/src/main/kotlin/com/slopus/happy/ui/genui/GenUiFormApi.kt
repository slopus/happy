package com.slopus.happy.ui.genui

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.connection.AgentConnectionException
import com.slopus.happy.genui.FieldError
import com.slopus.happy.genui.FormAnswer
import com.slopus.happy.genui.FormValue
import com.slopus.happy.genui.GenUiForm
import com.slopus.happy.genui.GenUiForms
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.util.Collections
import java.util.WeakHashMap

/**
 * What a person is doing to one shown form, on this device only (FORMS.md:
 * drafts are never synced): each input's value, the fields marked wrong,
 * the submission in flight, and the form the last answer gave until the
 * call's own state catches up with it.
 */
@Stable
class FormDraft {
    val values = mutableStateMapOf<String, FormValue>()
    val errors = mutableStateMapOf<String, FieldError>()

    /** The submit element being sent, or null. */
    var sending by mutableStateOf<String?>(null)
        internal set

    /** Why the last send didn't go, where it's no field's fault (a refusal, or no answer after retrying). */
    var failure by mutableStateOf<String?>(null)
        internal set

    /** The form a `200` or `409` answered with: shown until the call's own `form` is no longer open. */
    var answered by mutableStateOf<GenUiForm?>(null)
        internal set

    /** Bumped to bring [firstError] into view (and focus it, if it takes text). */
    var reveal by mutableStateOf(0)
        internal set

    var firstError by mutableStateOf<String?>(null)
        internal set

    /** The submission ID and what it carried: a send of the same element and values reuses the ID. */
    private var attempt: Pair<JsonObject, String>? = null

    internal fun idFor(body: JsonObject): String =
        attempt?.takeIf { it.first == body }?.second ?: AgentClient.newId().also { attempt = body to it }

    /** Marks [fields] wrong, the first of [order] brought into view. */
    fun mark(fields: Map<String, FieldError>, order: List<String>) {
        errors.clear()
        errors.putAll(fields)
        firstError = order.firstOrNull { it in fields } ?: fields.keys.firstOrNull()
        if (fields.isNotEmpty()) reveal++
    }

    /** What [answer] means for the person: the form taken or closed, fields marked, or a note. */
    fun settle(answer: FormAnswer, order: List<String>, couldNotSend: String) {
        sending = null
        when (answer) {
            is FormAnswer.Taken -> answered = answer.form
            is FormAnswer.Closed -> answered = answer.form
            is FormAnswer.Invalid -> {
                mark(answer.fields.mapValues { (_, message) -> FieldError.Server(message) }, order)
                if (answer.fields.isEmpty()) failure = answer.error ?: couldNotSend
            }
            is FormAnswer.Refused -> failure = answer.error ?: couldNotSend
            FormAnswer.Retry -> failure = couldNotSend
        }
    }

    internal fun begin(element: String) {
        sending = element
        failure = null
    }
}

/**
 * Sending a tool call's form (FORMS.md "State and submission"): whether the
 * computer takes them, health's `capabilities.forms` (never probed), and
 * `POST .../tool-calls/{callId}/form` under one submission ID, retried a
 * few times when nothing answers.
 */
class GenUiFormApi(private val client: AgentClient) {
    private var capable by mutableStateOf(capability[client])

    /** Whether health said `forms`; observable, false until [check] has heard. */
    val served: Boolean get() = capable == true

    /** Asks the computer's health once per connection; unanswered, it stays off and is asked again next time. */
    suspend fun check() {
        if (capable != null) return
        val flag = try {
            val capabilities = client.health()["capabilities"] as? JsonObject
            (capabilities?.get("forms") as? JsonPrimitive)?.takeIf { !it.isString }?.content == "true"
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            return
        }
        capability[client] = flag
        capable = flag
    }

    /** Sends [body] once. */
    suspend fun submit(agentId: String, callId: String, body: JsonObject): FormAnswer = try {
        val answer = client.send("POST", GenUiForms.path(agentId, callId, AgentClient::escape), body)
        GenUiForms.answer(answer.status, runCatching { AgentClient.json.parseToJsonElement(answer.text) }.getOrNull())
    } catch (e: CancellationException) {
        throw e
    } catch (e: AgentApiException) {
        GenUiForms.answer(e.status, e.body ?: e.message?.let { JsonObject(mapOf("error" to JsonPrimitive(it))) })
    } catch (e: AgentConnectionException) {
        if (e.actionAnswer() == com.slopus.happy.genui.SubmitAnswer.Refused) FormAnswer.Refused(null) else FormAnswer.Retry
    } catch (_: Exception) {
        FormAnswer.Retry
    }

    /**
     * Sends [element]'s submission of [values] for [callId] and settles
     * [draft] with what it heard. It runs past the view that started it, so
     * scrolling the card away doesn't cut it short; unanswered, it goes again
     * under the same ID, up to [ATTEMPTS] times.
     */
    fun send(agentId: String, callId: String, element: String, values: JsonObject, draft: FormDraft, order: List<String>, couldNotSend: String) {
        if (draft.sending != null) return
        val id = draft.idFor(JsonObject(mapOf("element" to JsonPrimitive(element), "values" to values)))
        draft.begin(element)
        scope.launch {
            var answer: FormAnswer = FormAnswer.Retry
            for (attempt in 0 until ATTEMPTS) {
                if (attempt > 0) delay(500L shl attempt)
                answer = submit(agentId, callId, GenUiForms.body(id, element, values))
                if (answer != FormAnswer.Retry) break
            }
            kotlinx.coroutines.withContext(Dispatchers.Main) { draft.settle(answer, order, couldNotSend) }
        }
    }

    companion object {
        private const val ATTEMPTS = 3
        private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

        /** What each computer's health said of `forms`, for as long as its client lives. */
        private val capability: MutableMap<AgentClient, Boolean> = Collections.synchronizedMap(WeakHashMap())
    }
}
