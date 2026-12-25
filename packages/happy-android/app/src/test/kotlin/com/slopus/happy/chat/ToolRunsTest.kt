package com.slopus.happy.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * collapseToolRuns, newest first: two or more consecutive tool calls fold
 * into one header keyed by the oldest; text, user messages, events and
 * work headers end a run; a call awaiting approval, a question or an
 * attachment stays out and splits the run; an open run keeps its rows
 * between "Hide" and its header; a growing run keeps its key.
 */
class ToolRunsTest {
    private fun user(id: String, at: Long) =
        ChatRow.User(ChatMessage.UserText(id, null, at, "q"), UserDisplay.Text("q", emptyList()))

    private fun text(id: String, at: Long) = ChatRow.AgentText(ChatMessage.AgentText(id, at, "a"), emptyList())

    private fun event(id: String, at: Long) = ChatRow.Event(ChatMessage.Event(id, at, AgentEvent.Message("m")))

    private fun tool(
        id: String,
        at: Long,
        name: String = "Bash",
        state: ToolState = ToolState.Completed,
        permission: PermissionStatus? = null,
    ) = ChatRow.Tool(
        ChatMessage.ToolCallMessage(
            id,
            at,
            ToolCall(name = name, state = state, input = null, createdAt = at, permission = permission?.let { ToolPermission("p", it) }),
        ),
    )

    private fun rows(vararg rows: ChatRow) = rows.map { ChatListItem.Row(it) }

    private fun keys(items: List<ChatListItem>) = items.map { it.key }

    private fun folded(items: List<ChatListItem>) = collapseToolRuns(items) { false }

    @Test fun aRunOfTwoOrMoreFoldsUnderOneHeaderKeyedByItsOldest() {
        val items = rows(text("a1", 50), tool("t3", 40), tool("t2", 30), tool("t1", 20), user("u1", 0))
        val out = folded(items)
        assertEquals(listOf("a1", "toolrun-t1", "u1"), keys(out))
        val run = (out[1] as ChatListItem.ToolRunHeader).run
        assertEquals("reading order inside", listOf("t1", "t2", "t3"), run.rows.map { it.key })
        assertEquals(3, run.count)
        assertEquals("t3", run.latest.key)
    }

    @Test fun aSingleCallDrawsAsItIs() {
        val items = rows(text("a1", 30), tool("t1", 20), user("u1", 0))
        assertEquals(listOf("a1", "t1", "u1"), keys(folded(items)))
    }

    @Test fun textUsersEventsAndWorkHeadersEndARun() {
        val items = rows(tool("t6", 60), tool("t5", 55), text("a1", 50), tool("t4", 45), event("e1", 42), tool("t3", 40), tool("t2", 30)) +
            ChatListItem.WorkHeader(
                AgentWorkGroup("work-x", null, emptyList(), hasRunning = false, hasPendingPermission = false, startedAt = 0, completedAt = 0),
                WorkHeaderPlacement.Leading,
            ) + rows(tool("t1", 10), user("u1", 0))
        assertEquals(listOf("toolrun-t5", "a1", "t4", "e1", "toolrun-t2", "work-x", "t1", "u1"), keys(folded(items)))
    }

    @Test fun aCallAwaitingApprovalStaysOutAndSplitsTheRun() {
        val items = rows(tool("t5", 50), tool("t4", 40), tool("ask", 35, permission = PermissionStatus.Pending), tool("t2", 30), tool("t1", 20))
        val out = folded(items)
        assertEquals(listOf("toolrun-t4", "ask", "toolrun-t1"), keys(out))
        // Once decided it joins: one run again, under the oldest's key.
        val decided = rows(tool("t5", 50), tool("t4", 40), tool("ask", 35, permission = PermissionStatus.Approved), tool("t2", 30), tool("t1", 20))
        assertEquals(listOf("toolrun-t1"), keys(folded(decided)))
    }

    @Test fun questionsAndAttachmentsAreNeverFolded() {
        val items = rows(tool("t3", 50), tool("q", 40, name = "AskUserQuestion"), tool("t2", 30), tool("pic", 25, name = "file"), tool("t1", 20))
        assertEquals(listOf("t3", "q", "t2", "pic", "t1"), keys(folded(items)))
        assertFalse(isToolRunMember(tool("q", 0, name = "AskUserQuestion")))
        assertTrue(isToolRunMember(tool("t", 0)))
        assertFalse(isToolRunMember(text("a", 0)))
    }

    @Test fun anOpenRunKeepsItsRowsBetweenHideAndItsHeader() {
        val items = rows(text("a1", 50), tool("t2", 30), tool("t1", 20), user("u1", 0))
        val out = collapseToolRuns(items) { it.id == "toolrun-t1" }
        assertEquals(listOf("a1", "toolrun-t1:collapse", "t2", "t1", "toolrun-t1", "u1"), keys(out))
        assertEquals(WorkHeaderPlacement.Trailing, (out[1] as ChatListItem.ToolRunHeader).placement)
        assertEquals(WorkHeaderPlacement.Leading, (out[4] as ChatListItem.ToolRunHeader).placement)
    }

    @Test fun aGrowingRunKeepsItsKeyAndReportsRunning() {
        val before = folded(rows(tool("t2", 30), tool("t1", 20), user("u1", 0)))
        val after = folded(rows(tool("t3", 40, state = ToolState.Running), tool("t2", 30), tool("t1", 20), user("u1", 0)))
        assertEquals(before.first().key, after.first().key)
        val run = (after.first() as ChatListItem.ToolRunHeader).run
        assertEquals(3, run.count)
        assertTrue(run.hasRunning)
        assertFalse((before.first() as ChatListItem.ToolRunHeader).run.hasRunning)
    }

    @Test fun runsInsideAnOpenWorkGroupFoldToo() {
        val history = listOf(text("a1", 60), tool("t3", 50), tool("t2", 40), tool("t1", 30), user("u1", 0))
        val display = groupChatRowsForDisplay(history, enabled = true, collapseCurrentTurn = true)
        val open = chatListItems(display) { true }
        assertEquals(listOf("a1", "work-a1:collapse", "toolrun-t1", "work-a1", "u1"), keys(collapseToolRuns(open) { false }))
    }
}
