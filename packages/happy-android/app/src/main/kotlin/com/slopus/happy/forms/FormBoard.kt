package com.slopus.happy.forms

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.flow.StateFlow
import kotlinx.serialization.json.JsonObject

/** What the server said to an answer (docs/genui-forms.md 4.4). */
sealed interface FormReply {
    /** `200`: taken; [form] is the resolved form, [outcome] the server's sentence for it ("Approved by Steve"). */
    data class Taken(val form: FormRequest, val outcome: String? = null) : FormReply

    /** `409`: someone or something settled it first; [form] says how. */
    data class Closed(val form: FormRequest?) : FormReply

    /** `422`: [fields] by name, in the server's words. */
    data class Invalid(val error: String?, val fields: Map<String, String>) : FormReply

    /** `403` or `404`: nothing changed. */
    data class Refused(val error: String?) : FormReply

    /** No answer: the same answer may go again under the same ID. */
    data object Retry : FormReply
}

/**
 * Where forms come from and where answers go: the one seam between the
 * forms UI and the server. [HttpFormSource] is the forms API; debug builds'
 * fixtures stand in for it until the server ships it.
 */
interface FormSource {
    /** Every form of the open conversations, pending and resolved, as the last read and the `form.*` events left them. */
    val forms: StateFlow<List<FormRequest>>

    /** The chat list's summaries by agent, as the events carry them. */
    val summaries: StateFlow<Map<String, PendingSummary>>

    /**
     * Answers [formId] with the `submit` element [action] and every input's
     * [values]; [secret] only for a secret's form, sent once and never kept.
     * [answerId] is the same across retries of one answer.
     */
    suspend fun answer(formId: String, answerId: String, action: String, values: JsonObject, secret: String? = null): FormReply
}

/**
 * How a form may look, decided by who raised it, never by what it says
 * (contract 4.1): the security colour, glyph and the critical tone belong
 * to a [FormOrigin.System] form that says `security`. An agent asking
 * about security is still an agent's question, so no model can draw
 * something that passes for Happy's own prompt.
 */
@Immutable
data class FormLook(val trusted: Boolean, val security: Boolean, val category: FormCategory, val critical: Boolean) {
    companion object {
        fun of(form: FormRequest): FormLook {
            val trusted = form.origin == FormOrigin.System
            val security = trusted && form.security
            return FormLook(
                trusted = trusted,
                security = security,
                category = if (security) FormCategory.Security else if (form.category == FormCategory.Security) FormCategory.General else form.category,
                critical = trusted && form.severity == FormSeverity.Critical,
            )
        }

        fun of(summary: PendingSummary): FormLook =
            // The summary's flags are the server's own reading of its first form: security only holds for a system form.
            FormLook(trusted = summary.security, security = summary.security, category = if (summary.security) FormCategory.Security else FormCategory.General, critical = summary.security && summary.severity == FormSeverity.Critical)
    }
}

object FormOrder {
    /**
     * The tray's order, the server's too (contract v1.1): security first,
     * then critical, normal, low, blocking before not, urgent before
     * normal, the soonest to expire (none last), the oldest.
     */
    val tray: Comparator<FormRequest> = compareBy<FormRequest> { if (FormLook.of(it).security) 0 else 1 }
        .thenBy { it.severity.ordinal }
        .thenBy { if (it.blocking) 0 else 1 }
        .thenBy { if (it.urgency == FormUrgency.Urgent) 0 else 1 }
        .thenBy { it.expiresAt ?: Long.MAX_VALUE }
        .thenBy { it.createdAt }

    fun pending(forms: List<FormRequest>, agentId: String): List<FormRequest> = forms.filter { it.agentId == agentId && it.pending }.sortedWith(tray)

    /** A summary worked out from forms on the phone, the way the server words one, for before its event arrives. */
    fun summary(forms: List<FormRequest>, agentId: String): PendingSummary? {
        val pending = pending(forms, agentId)
        val first = pending.firstOrNull() ?: return null
        return PendingSummary(
            agentId = agentId,
            count = pending.size,
            severity = first.severity,
            urgent = first.urgency == FormUrgency.Urgent,
            blocking = first.blocking,
            security = FormLook.of(first).security,
            topLabel = first.topLabel,
            earliestExpiresAt = pending.mapNotNull { it.expiresAt }.minOrNull(),
            formIds = pending.map { it.id },
        )
    }
}

object FormClock {
    /** Under this many milliseconds the countdown turns red. */
    const val CLOSE_MS = 30_000L

    fun left(form: FormRequest, now: Long): Long? = form.expiresAt?.let { (it - now).coerceAtLeast(0) }

    /** "1:42", "0:07", "1:05:00": rounded up, so 0:00 only once it is over. */
    fun countdown(leftMs: Long): String {
        val total = (leftMs + 999) / 1000
        val h = total / 3600
        val m = total % 3600 / 60
        val s = total % 60
        return if (h > 0) "%d:%02d:%02d".format(h, m, s) else "%d:%02d".format(m, s)
    }
}
