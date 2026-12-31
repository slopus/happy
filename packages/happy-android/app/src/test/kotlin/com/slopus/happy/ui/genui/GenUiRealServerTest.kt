package com.slopus.happy.ui.genui

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.artifacts.ArtifactSource
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.conversation.Conversation
import com.slopus.happy.conversation.ConversationApi
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.ConversationSignal
import com.slopus.happy.conversation.HeldConversations
import com.slopus.happy.genui.ActionOutcome
import com.slopus.happy.genui.GenUiCard
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.artifacts.RealServer
import com.slopus.happy.ui.setHappyContent
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableSharedFlow
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** A real server's card ([RealServer]), which another task's agent wrote, and the message that says its secret was saved. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class GenUiRealServerTest {
    @get:Rule val rule = createComposeRule()

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val signals = MutableSharedFlow<ConversationSignal>(extraBufferCapacity = 4)

    @After fun close() = scope.cancel()

    @Test fun theMessageMarksTheButtonAsItComes() = shows(told = true)

    @Test fun theMessageMarksTheButtonOnceRead() = shows(told = false)

    private fun shows(told: Boolean) {
        val latest = RealServer.answer("version-latest-gen_ui.json")
        val wire = RealServer.Wire("artifact-gen_ui.json", "file-gen_ui-render.json")
        wire.put("version-latest-gen_ui.json", latest.path.replace("latest", "2"))
        val event = RealServer.event("message.created-with-genUiAction.json")
        val task = event.agentId!!
        val pending = if (told) "" else RealServer.text("message-with-genUiAction.json")
        val chat = Conversation(
            api = ConversationApi { _, path, _, _ ->
                val body = if (path.substringBefore('?').endsWith("/bootstrap")) {
                    """{"agent":{"id":"$task","workspaceId":"w1","status":"idle","title":"Launch"},"draft":{"value":null,"updatedAt":null},"pending":[$pending]}"""
                } else """{"runs":[],"hasMore":false}"""
                TransportResponse(200, mapOf("content-type" to "application/json"), body.toByteArray())
            },
            signals = signals, scope = scope, agentId = task,
        )
        val held = HeldConversations(scope).also { it.hold(task) { chat } }
        val fixture = GenUiArtifactFixture(AgentClient(wire, "t", cloud = true), ArtifactSource.Task(task), 2, conversations = held)
        rule.setHappyContent { GenUiArtifactBlock(fixture) }
        rule.waitUntil(5_000) { fixture.ui != null && fixture.actions.served && chat.state.value.loaded }
        rule.onNodeWithText("Add key").assertExists()
        rule.onNodeWithText("Ask about it").assertExists()
        if (told) {
            assertEquals(0, saved())
            signals.tryEmit(ConversationSignal.Event(event.type, event.data))
        }
        rule.waitUntil(5_000) { saved() == 1 }
        val result = chat.state.value.actionResults.single()
        assertEquals(GenUiCard.Version(ArtifactSource.Task(task), 2), result.card)
        assertEquals(ActionOutcome.Success("o2z02y13lnhb62q5sg1xswj9"), result.outcome)
        assertEquals("one line of the chat", result, (chat.state.value.rows.single { it is ConversationRow.SelfNote } as ConversationRow.SelfNote).action)
    }

    private fun saved(): Int = rule.onAllNodes(SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, "Saved"), useUnmergedTree = true).fetchSemanticsNodes().size
}
