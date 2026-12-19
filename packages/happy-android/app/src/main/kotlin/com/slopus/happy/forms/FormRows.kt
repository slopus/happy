package com.slopus.happy.forms

import com.slopus.happy.conversation.ConversationRow

/**
 * The transcript with the server's forms on (`capabilities.genuiForms`): a
 * call that raised a form, by its `formRef` or by a form naming the call
 * (`toolCallId`), shows one record line in place of its inline card or
 * question; the form itself waits in the tray. Everything else is as it was.
 */
object FormRows {
    /** [forms] by the call that raised each: one conversation's, as the tray has them. */
    fun byCall(forms: List<FormRequest>): Map<String, FormRequest> =
        forms.mapNotNull { form -> form.toolCallId?.let { it to form } }.toMap()

    fun replace(rows: List<ConversationRow>, byCall: Map<String, FormRequest>): List<ConversationRow> {
        if (byCall.isEmpty() && rows.none { refOf(it) != null }) return rows
        return rows.map { row ->
            val callId = callOf(row)
            val form = callId?.let(byCall::get)
            val ref = refOf(row)
            if (form == null && ref == null) row else ConversationRow.FormRecord(row.key, ref, form)
        }
    }

    /** Whether the question docked over the composer is a form's, which the tray shows instead. */
    fun raised(questionId: String?, byCall: Map<String, FormRequest>): Boolean = questionId != null && questionId in byCall

    private fun callOf(row: ConversationRow): String? = when (row) {
        is ConversationRow.GenUi -> row.tool.id
        is ConversationRow.Tool -> row.callId ?: row.tool.id
        is ConversationRow.Ask -> row.question.id
        else -> null
    }

    private fun refOf(row: ConversationRow): FormRef? = when (row) {
        is ConversationRow.GenUi -> row.tool.formRef
        is ConversationRow.Tool -> row.tool.formRef
        else -> null
    }
}
