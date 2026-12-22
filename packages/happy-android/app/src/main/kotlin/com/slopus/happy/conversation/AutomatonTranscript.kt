package com.slopus.happy.conversation

import androidx.compose.runtime.Immutable
import com.slopus.happy.chat.markdown.parseMessageMarkdown
import com.slopus.happy.chat.str
import kotlinx.serialization.json.JsonObject

/**
 * How much of a conversation's transcript is shown (desktop's
 * `HappyAgentTranscriptDisplay`, iOS's `TranscriptDisplay`). It is the same
 * conversation either way, read and written through the same routes.
 */
enum class TranscriptDisplay {
    /** Everything, as every chat. */
    Full,

    /**
     * An automaton's root agent's conversation as people read it: their own
     * messages (and the rows their form answers and Gen UI actions make),
     * each `automaton_reply` call as the agent's words, and each `gen_ui`
     * call as the card or form it shows, and each sticker it sends. Its other text, thinking, tool
     * calls, failures and turn rows are left out; nothing folds. The working
     * line shows only while a reply is pending, never from the run, and the
     * composer offers no Stop.
     */
    AutomatonReplies,
}

/** One line of an automaton's log: what its root agent wrote with `automaton_log`, shown on its canvas card. */
@Immutable
data class AutomatonLogLine(val id: String, val text: String, val at: Long)

object AutomatonTranscript {
    /** The tool an automaton's root agent replies to people with; its `text` argument is the reply. */
    const val REPLY_TOOL = "automaton_reply"
    /** Its log, `{text}`: on its card, never in its chat. */
    const val LOG_TOOL = "automaton_log"
    const val GEN_UI_TOOL = "gen_ui"
    /** Sends a sticker (happy-cluster's docs/stickers.md §7); what its other sticker tools show is its work. */
    const val STICKER_TOOL = "send_sticker"

    /** A reply call's words, trimmed; null while it says nothing yet, or when it was refused. */
    fun replyText(call: Block.ToolCall): String? =
        if (call.name != REPLY_TOOL || call.status == "failed") null
        else (call.arguments as? JsonObject)?.get("text").str?.trim()?.takeIf { it.isNotEmpty() }

    /**
     * One of the automaton's agent's messages as its chat shows it: each
     * reply as its words ([ConversationRow.Text]), each `gen_ui` call as its
     * card ([toolRows]), each sticker sent as itself; nothing else of it.
     */
    internal fun rows(
        message: Message,
        toolRows: (key: String, call: Block.ToolCall) -> List<ConversationRow>,
        hasPage: ((String) -> Boolean)?,
    ): List<ConversationRow> {
        val rows = ArrayList<ConversationRow>()
        message.content.forEachIndexed { index, block ->
            val call = block as? Block.ToolCall ?: return@forEachIndexed
            val key = "${message.id}:$index"
            if (call.name == GEN_UI_TOOL || call.presentation is Presentation.GenUi) {
                rows += toolRows(key, call).filterIsInstance<ConversationRow.GenUi>()
                return@forEachIndexed
            }
            if (call.name == STICKER_TOOL) {
                rows += toolRows(key, call).filterIsInstance<ConversationRow.Media>()
                    .map { row -> row.copy(items = row.items.filter { it.item.sticker != null }) }.filter { it.items.isNotEmpty() }
                return@forEachIndexed
            }
            val text = replyText(call) ?: return@forEachIndexed
            rows += ConversationRow.Text(key, text, parseMessageMarkdown(text, hasPage))
        }
        return rows
    }

    /**
     * [rows], oldest first, with the automaton's signature over each run of
     * its replies and cards: where they begin, and again after a person's.
     */
    fun signed(rows: List<ConversationRow>): List<ConversationRow> {
        val out = ArrayList<ConversationRow>(rows.size + 4)
        var theirs = false
        for (row in rows) {
            // The reactions to a message stand under it without ending the run.
            if (row is ConversationRow.ReactionBar) {
                out += row
                continue
            }
            val agents = row is ConversationRow.Text || row is ConversationRow.GenUi || row is ConversationRow.Media
            if (agents && !theirs) out += ConversationRow.Signature("${row.key}:signed")
            theirs = agents
            out += row
        }
        return out
    }

    /** An automaton's log, oldest first, from its messages in order: each `automaton_log` call's words. */
    fun log(messages: List<Message>): List<AutomatonLogLine> = messages.flatMap { message ->
        message.content.mapIndexedNotNull { index, block ->
            val call = block as? Block.ToolCall ?: return@mapIndexedNotNull null
            if (call.name != LOG_TOOL || call.status == "failed") return@mapIndexedNotNull null
            val text = (call.arguments as? JsonObject)?.get("text").str?.takeIf { it.isNotBlank() } ?: return@mapIndexedNotNull null
            AutomatonLogLine(call.id ?: "${message.id}:$index", text, message.createdAt)
        }
    }
}
