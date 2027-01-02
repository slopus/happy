package com.slopus.happy.chat

import androidx.compose.runtime.Immutable
import com.slopus.happy.chat.tools.isInteractiveQuestionToolName

// Runs of consecutive tool calls folded into one row (fork-only). An agent
// whose subagents make hundreds of calls a turn (Antigravity) floods the
// chat; this folds each run into "12 tool calls · <the latest call>", for
// every flavor, live as calls arrive. Like WorkGroups.kt it runs newest
// first, the order of the inverted chat list.

/** Runs shorter than this draw as they are. */
const val MIN_TOOL_RUN = 2

/**
 * A run of consecutive tool calls. [rows] are in reading order (oldest
 * first); [id] is keyed by the oldest, which stays put while the run grows
 * at its newest end.
 */
@Immutable
data class ToolRun(val id: String, val rows: List<ChatRow.Tool>) {
    val count: Int get() = rows.size
    val latest: ChatRow.Tool get() = rows.last()
    val hasRunning: Boolean get() = rows.any { it.message.tool.state == ToolState.Running }
}

/**
 * Whether [row] may fold into a run: a tool call that is not the user's
 * own attachment, not a question for the user and not awaiting the user's
 * approval. Those stay in the open (and split the run they sit in), so
 * nothing that needs the user is ever folded away.
 */
fun isToolRunMember(row: ChatRow): Boolean {
    if (row !is ChatRow.Tool) return false
    val tool = row.message.tool
    if (tool.name == "file") return false
    if (isInteractiveQuestionToolName(tool.name)) return false
    if (tool.permission?.status == PermissionStatus.Pending) return false
    return true
}

/**
 * Folds runs of [MIN_TOOL_RUN] or more consecutive tool-call rows in
 * [items] (newest first, as [chatListItems] returns them) into one
 * [ChatListItem.ToolRunHeader]. Anything else between two tool calls
 * (text, a user message, an event, a work group's header, a call that
 * needs the user) ends the run. While [expanded] says a run is open, its
 * rows stay, with a trailing "Hide" below them and the header above.
 */
fun collapseToolRuns(items: List<ChatListItem>, expanded: (ToolRun) -> Boolean): List<ChatListItem> {
    val out = ArrayList<ChatListItem>(items.size)
    var i = 0
    while (i < items.size) {
        val item = items[i]
        if (item !is ChatListItem.Row || !isToolRunMember(item.row)) {
            out += item
            i++
            continue
        }
        var end = i
        while (end < items.size) {
            val next = items[end]
            if (next is ChatListItem.Row && isToolRunMember(next.row)) end++ else break
        }
        val members = items.subList(i, end)
        if (members.size < MIN_TOOL_RUN) {
            out += members
        } else {
            // Newest first here, so the oldest member is the last.
            val rows = members.asReversed().map { (it as ChatListItem.Row).row as ChatRow.Tool }
            val run = ToolRun("toolrun-${rows.first().key}", rows)
            if (expanded(run)) {
                out += ChatListItem.ToolRunHeader(run, WorkHeaderPlacement.Trailing)
                out += members
            }
            out += ChatListItem.ToolRunHeader(run, WorkHeaderPlacement.Leading)
        }
        i = end
    }
    return out
}
