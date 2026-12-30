package com.slopus.happy.ui.genui

import android.os.Looper
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.artifacts.ArtifactSource
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.conversation.Conversation
import com.slopus.happy.conversation.ConversationApi
import com.slopus.happy.conversation.HeldConversations
import com.slopus.happy.genui.ActionOutcome
import com.slopus.happy.genui.GenUiActionResult
import com.slopus.happy.genui.GenUiCard
import com.slopus.happy.plugins.InstallationStatus
import com.slopus.happy.plugins.PluginInstallation
import com.slopus.happy.plugins.PluginsSnapshot
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.setHappyContent
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.emptyFlow
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.util.concurrent.CopyOnWriteArrayList

/**
 * Whose a card's actions, results and button marks are, where the agent that
 * wrote the version ([WRITER]) isn't the task holding it ([TASK]): a task's
 * card is the task's own, a catalog artifact's its writer's.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class GenUiOriginTest {
    @get:Rule val rule = createComposeRule()

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val held = HeldConversations(scope)
    private val submitted = CopyOnWriteArrayList<String>()

    /** What the actions route answers, and only once it is completed. */
    private val answer = CompletableDeferred<Int>()

    private val render = """{"genuiRender":1,"root":"get","fallback":"Get Linear","elements":{"get":{"type":"button","props":{"label":"$LABEL","action":{"type":"plugin","plugin":{"id":"linear"}}}}}}"""

    private val computer = AgentClient(
        object : Transport {
            override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse = when {
                path.endsWith("/files/.genui/render.json") -> TransportResponse(200, body = render.toByteArray())
                path == "/v0/health" -> json(200, """{"capabilities":{"artifactActionResults":true}}""")
                method == "POST" && path.endsWith("/actions") -> {
                    submitted += path
                    json(answer.await(), """{"error":"No.","code":"not_found"}""")
                }
                else -> json(200, """{"version":{"artifactId":"$ARTIFACT","agentId":"$TASK","number":1,"title":"Linear","entry":{"path":"index.genui.json"},"files":[{"path":".genui/render.json","mimeType":"application/json","size":10}],"createdBy":{"kind":"agent","agentId":"$WRITER"}}}""")
            }

            override suspend fun close() {}
        },
        "t",
    )

    private val task = chat(TASK)
    private val writer = chat(WRITER)

    @After fun close() = scope.cancel()

    @Test
    fun aTasksCardReadsItsResultsFromTheTasksOwnChat() = readsFrom(ArtifactSource.Task(TASK), own = task, other = writer)

    @Test
    fun aCatalogCardReadsItsResultsFromItsWritersChat() = readsFrom(ArtifactSource.Catalog(ARTIFACT), own = writer, other = task)

    @Test
    fun aTasksCardIsToldAndMarkedInTheTasksOwnChat() = submits(ArtifactSource.Task(TASK), "/v0/task-artifacts/$TASK/versions/1/actions", 201, own = task, other = writer)

    @Test
    fun aCatalogCardIsToldAndMarkedInItsWritersChat() = submits(ArtifactSource.Catalog(ARTIFACT), "/v0/artifacts/$ARTIFACT/versions/1/actions", 201, own = writer, other = task)

    @Test
    fun aTasksCardRefusedTakesItsResultBackFromTheTasksOwnChat() = submits(ArtifactSource.Task(TASK), "/v0/task-artifacts/$TASK/versions/1/actions", 404, own = task, other = writer)

    @Test
    fun aCatalogCardRefusedTakesItsResultBackFromItsWritersChat() = submits(ArtifactSource.Catalog(ARTIFACT), "/v0/artifacts/$ARTIFACT/versions/1/actions", 404, own = writer, other = task)

    private fun readsFrom(source: ArtifactSource, own: Conversation, other: Conversation) {
        val done = GenUiActionResult(GenUiCard.Version(source, 1), "get", GenUiActionResult.PLUGIN, "Linear", 5, "m1", ActionOutcome.Success())
        val fixture = shown(source)
        rule.waitUntil(5_000) { fixture.actions.served }
        other.showActionResult(done)
        rule.waitUntil(5_000) { other.state.value.actionResults.isNotEmpty() }
        rule.waitForIdle()
        rule.onNodeWithText(LABEL).assertIsEnabled()
        assertEquals("the other chat's result marks nothing", 0, marked("Set up"))
        own.showActionResult(done)
        rule.waitUntil(5_000) { marked("Set up") == 1 }
    }

    private fun submits(source: ArtifactSource, path: String, status: Int, own: Conversation, other: Conversation) {
        var token: String? = null
        val fixture = shown(source) { token = it }
        rule.waitUntil(5_000) { fixture.actions.served }
        rule.onNodeWithText(LABEL).performClick()
        rule.waitUntil(5_000) { token != null }
        val installed = PluginInstallation("i1", "linear", "Linear", 1, null, InstallationStatus.Active, null, null, true)
        GenUiPluginSubmissions.seen(token!!, PluginsSnapshot(emptyList(), listOf(installed), canManage = true))
        rule.waitUntil(5_000) { marked("Set up") == 1 && submitted.isNotEmpty() }
        assertEquals(listOf(path), submitted.toList())
        assertEquals(listOf(GenUiCard.Version(source, 1)), own.state.value.actionResults.map { it.card })
        assertEquals(emptyList<GenUiActionResult>(), other.state.value.actionResults)

        answer.complete(status)
        if (status == 404) {
            rule.waitUntil(5_000) { marked("Failed") == 1 && own.state.value.actionResults.isEmpty() }
        }
        rule.waitForIdle()
        assertEquals(emptyList<GenUiActionResult>(), other.state.value.actionResults)
        assertEquals(1, submitted.size)
    }

    private fun shown(source: ArtifactSource, onOpen: (String?) -> Unit = {}): GenUiArtifactFixture {
        held.hold(TASK) { task }
        held.hold(WRITER) { writer }
        val fixture = GenUiArtifactFixture(computer, source, 1, plugins = MutableStateFlow(true), onOpenPlugin = { _, submit -> onOpen(submit) }, conversations = held)
        rule.setHappyContent { GenUiArtifactBlock(fixture) }
        rule.waitUntil(5_000) { fixture.ui != null }
        return fixture
    }

    /** How many buttons say [state], once the main thread did what waited for it: a submission shows there. */
    private fun marked(state: String): Int {
        rule.runOnIdle { }
        shadowOf(Looper.getMainLooper()).idle()
        return rule.onAllNodes(SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, state), useUnmergedTree = true).fetchSemanticsNodes().size
    }

    private fun chat(agentId: String) = Conversation(
        api = ConversationApi { _, path, _, _ ->
            if (path.substringBefore('?').endsWith("/bootstrap")) {
                json(200, """{"agent":{"id":"$agentId","workspaceId":"w1","status":"idle","title":"$agentId"},"draft":{"value":null,"updatedAt":null},"pending":[]}""")
            } else {
                json(200, """{"runs":[],"hasMore":false}""")
            }
        },
        signals = emptyFlow(),
        scope = scope,
        agentId = agentId,
    )

    private fun json(status: Int, body: String) = TransportResponse(status, mapOf("content-type" to "application/json"), body.toByteArray())

    private companion object {
        const val TASK = "tasksagent"
        const val WRITER = "stranger"
        const val ARTIFACT = "p1"
        const val LABEL = "Get the Linear plugin"
    }
}
