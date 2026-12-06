package com.slopus.happy.ui.chat

import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.chat.ChatMessage
import com.slopus.happy.chat.ChatReduction
import com.slopus.happy.chat.ChatSessionInfo
import com.slopus.happy.chat.ChatSnapshot
import com.slopus.happy.chat.ChatState
import com.slopus.happy.chat.PermissionStatus
import com.slopus.happy.chat.ToolCall
import com.slopus.happy.chat.ToolPermission
import com.slopus.happy.chat.ToolState
import com.slopus.happy.data.SessionRecord
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertActionsLabelled
import com.slopus.happy.ui.hasRole
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import kotlinx.serialization.json.Json
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Runs of tool calls as the chat draws them with the `groupToolCalls`
 * setting on (ToolRunHeader); off, everything is flat. Three calls in a
 * running turn fold under "3 tool calls" and the latest call, at least 28
 * high; a tap lays them out with "Hide" under them; a call awaiting approval
 * stays outside the fold.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ChatToolRunsTest {
    @get:Rule
    val rule = createComposeRule()

    private val info = ChatSessionInfo.from(
        SessionRecord("s", 0, 0, 1, true, 0, """{"path":"/repo","host":"devbox","summary":{"text":"Chat","updatedAt":1}}""", 1, null, 1, "", null),
    )

    private fun read(id: String, at: Long, file: String, permission: PermissionStatus? = null) = ChatReduction.buildRow(
        ChatMessage.ToolCallMessage(
            id, at,
            ToolCall(
                name = "Read",
                state = ToolState.Completed,
                input = Json.parseToJsonElement("""{"file_path":"/repo/$file"}"""),
                createdAt = at,
                permission = permission?.let { ToolPermission("p-$id", it) },
            ),
        ),
        true,
    )!!

    private fun show(vararg tools: com.slopus.happy.chat.ChatRow, group: Boolean = true) {
        val rows = tools.toList() + ChatReduction.buildRow(ChatMessage.UserText("u1", "l1", 0, "Do it"), true)!!
        rule.setHappyContent {
            ChatScreen(
                state = ChatState(ChatSnapshot(rows, loaded = true), info, sessionLoaded = true, online = true, thinking = true),
                draft = "",
                bubbleColor = "gray",
                actions = ChatScreenActions(),
                groupToolCalls = group,
            )
        }
    }

    private fun tools(count: Int) = rule.onAllNodes(hasTestTag(ToolTags.CARD) or hasTestTag(ToolTags.COMPACT), useUnmergedTree = true).assertCountEquals(count)

    private fun headers(count: Int) = rule.onAllNodesWithTag(ToolRunHeaderTags.HEADER, useUnmergedTree = true).assertCountEquals(count)

    @Test
    fun aRunFoldsAndOpens() {
        show(read("t3", 3_000, "c.kt"), read("t2", 2_000, "b.kt"), read("t1", 1_000, "a.kt"))
        tools(0)
        headers(1)
        rule.onNodeWithText("3 tool calls", useUnmergedTree = true).assertExists()
        rule.node(ToolRunHeaderTags.HEADER).assertHeightIsAtLeast(AgentWorkGroupHeaderSpec.minHeight)
        rule.onNode(hasText("3 tool calls", substring = true) and hasRole(Role.Button) and SemanticsMatcher.keyIsDefined(SemanticsActions.Expand)).assertExists()
        rule.assertActionsLabelled()
        rule.onNodeWithText("3 tool calls", useUnmergedTree = true).performClick()
        rule.waitForIdle()
        tools(3)
        headers(2)
        rule.onNodeWithText("Hide", useUnmergedTree = true).performClick()
        rule.waitForIdle()
        tools(0)
        headers(1)
    }

    @Test
    fun offEverythingIsFlat() {
        show(read("t2", 2_000, "b.kt"), read("t1", 1_000, "a.kt"), group = false)
        tools(2)
        headers(0)
    }

    @Test
    fun aSingleCallDrawsAsItIs() {
        show(read("t1", 1_000, "a.kt"))
        tools(1)
        headers(0)
    }

    @Test
    fun aCallAwaitingApprovalStaysOutside() {
        show(read("t3", 3_000, "c.kt", PermissionStatus.Pending), read("t2", 2_000, "b.kt"), read("t1", 1_000, "a.kt"))
        headers(1)
        rule.onNodeWithText("2 tool calls", useUnmergedTree = true).assertExists()
        tools(1)
    }
}
