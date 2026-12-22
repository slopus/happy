package com.slopus.happy.ui.genui

import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.mutableStateOf
import com.slopus.happy.genui.Action
import com.slopus.happy.genui.Element
import com.slopus.happy.genui.FormAnswer
import com.slopus.happy.genui.FormState
import com.slopus.happy.genui.FormSubmission
import com.slopus.happy.genui.GenUiForm
import com.slopus.happy.genui.GenUiForms
import com.slopus.happy.genui.RenderDocument
import kotlinx.serialization.json.JsonObject

/**
 * Debug builds only: a form's tool call for the gyms, held in memory. A
 * submit answers after 600 ms as [reply] says (`200`, `409`, `422`,
 * `fail`), the way the server would, and a `200` records it.
 */
class GymForm private constructor(private val document: RenderDocument, start: GenUiForm, private val reply: String) {
    val form: MutableState<GenUiForm?> = mutableStateOf(start)
    val state = GenUiState()
    private val main = Handler(Looper.getMainLooper())

    val host = GenUiFormHost(form = { form.value }, served = { true }, send = ::send)

    private fun send(element: String, values: JsonObject, draft: FormDraft) {
        Log.i("GenUiGym", "submit $element $values")
        draft.sending = element
        val order = GenUiForms.inputs(document).map { it.second.name }
        main.postDelayed({
            val answer = when (reply) {
                "409" -> FormAnswer.Closed(GenUiForm("wait", FormState.Expired, null, null))
                "422" -> FormAnswer.Invalid(mapOf(order.first() to "The server didn't take this answer."), "invalid")
                "fail" -> FormAnswer.Retry
                else -> FormAnswer.Taken(GenUiForm("wait", FormState.Submitted, null, FormSubmission(element, merged(element, values), "gym", System.currentTimeMillis())))
            }
            draft.settle(answer, order, "Couldn't send. Try again.")
            if (answer is FormAnswer.Taken) form.value = answer.form
        }, 600)
    }

    /** [values] with the submit element's fixed answers, as the server records them. */
    private fun merged(element: String, values: JsonObject): JsonObject {
        val e = document.elements[element]
        val fixed = ((e as? Element.Button)?.action as? Action.Submit ?: (e as? Element.Press)?.action as? Action.Submit)?.values.orEmpty()
        return JsonObject(values + fixed)
    }

    companion object {
        /** [document]'s form in [mode], or null where it is no form or [mode] is `none`. */
        fun of(document: RenderDocument, mode: String, reply: String): GymForm? {
            if (!GenUiForms.isForm(document) || mode == "none") return null
            val start = when (mode) {
                "submitted" -> {
                    val inputs = GenUiForms.inputs(document).map { it.second }
                    val element = document.elements.entries.firstOrNull { (_, e) -> (e as? Element.Button)?.action is Action.Submit || (e as? Element.Press)?.action is Action.Submit }?.key
                        ?: GenUiForms.inputs(document).first().first
                    GenUiForm("wait", FormState.Submitted, null, FormSubmission(element, GenUiForms.values(inputs, inputs.associate { it.name to GenUiForms.initial(it) }), "gym", 0))
                }
                "expired" -> GenUiForm("wait", FormState.Expired, null, null)
                "cancelled" -> GenUiForm("wait", FormState.Cancelled, null, null)
                else -> GenUiForm("wait", FormState.Open, System.currentTimeMillis() + 3_600_000, null)
            }
            return GymForm(document, start, reply)
        }
    }
}
