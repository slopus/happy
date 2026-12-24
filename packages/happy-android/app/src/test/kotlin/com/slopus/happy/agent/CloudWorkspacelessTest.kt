package com.slopus.happy.agent

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.auth.ExpoSecureStore
import com.slopus.happy.connection.AccessToken
import com.slopus.happy.connection.AgentConnections
import com.slopus.happy.connection.AgentOrigin
import com.slopus.happy.connection.OAuthCredential
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.conversation.makeConversation
import com.slopus.happy.ui.files.filesAt
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/**
 * A Happy Cloud connection since the cluster dropped workspaces (hc-api 879dff0ad), as desktop's
 * `connectHappyAgentWorkspaceless`: every `/v0/projects` and `/v0/workspaces` route is gone, so
 * none is asked; files are the root agent's own routes on its computer.
 */
@RunWith(AndroidJUnit4::class)
class CloudWorkspacelessTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val agent = FakeAgent(AgentClient.json.parseToJsonElement(CloudWire.BOOTSTRAP) as JsonObject)
    private val foreground = MutableStateFlow(true)
    private lateinit var connections: AgentConnections
    private lateinit var id: String

    @Before
    fun setUp(): Unit = runBlocking {
        val secrets = context.getSharedPreferences(AgentConnections.SECRETS_PREFS, Context.MODE_PRIVATE).also { it.edit().clear().commit() }
        val registry = context.getSharedPreferences(AgentConnections.REGISTRY_PREFS, Context.MODE_PRIVATE).also { it.edit().clear().commit() }
        connections = AgentConnections(ExpoSecureStore(secrets, SoftwareKeys(), keychainService = AgentConnections.KEYCHAIN_SERVICE), registry, makeTransport = { agent })
        val origin = AgentOrigin.parse("https://acme.happy-clusters.com")
        val credential = OAuthCredential("jwt", "happy", "https://acme.happy-clusters.com/refresh", "refresh-1", origin.value, userId = Wire.USER)
        id = connections.addServer(origin, credential, AccessToken("access-1", null), fallbackName = "acme").id
        agent.calls.clear()
    }

    @After
    fun tearDown() = scope.cancel()

    private suspend fun <T> eventually(read: () -> T, check: (T) -> Boolean) {
        withTimeout(10_000) { while (!check(read())) kotlinx.coroutines.delay(20) }
    }

    private fun json(text: String) = AgentClient.json.parseToJsonElement(text) as JsonObject

    @Test
    fun loadingAndOpeningABotAndATaskAskNoProjectOrWorkspaceRoute() = runBlocking {
        for (agentId in listOf("ab", "at")) {
            agent.resources["/v0/agents/$agentId/bootstrap"] = json("""{"agent":${CloudWire.agent(agentId, agentId)},"pending":[],"cursor":"c0"}""")
            agent.resources["/v0/agents/$agentId/messages?limit=100&omitToolData=true"] = json("""{"runs":[],"hasMore":false,"cursor":"c0"}""")
        }
        agent.resources["/v0/agents/ab/file?computerId=cmp_1&path=README.md"] = json("""{"content":"aGk=","hash":"h1"}""")
        val session = AgentSession(id, connections, null, foreground, scope, { agent })
        assertTrue(session.client.cloud)
        eventually({ session.catalog.value.loaded }) { it }
        agent.frames.send(Wire.hello("c0"))
        eventually({ session.phase.value }) { it == SyncPhase.Verified }
        // A missed workspace or project change would be read again on a computer; Happy Cloud has neither.
        agent.frames.send(Wire.frame("c1", "workspace.updated", Wire.updated("workspaceId", "w1", "v0", "v2", buildJsonObject { put("name", "x") })))
        agent.frames.send(Wire.frame("c2", "project.updated", Wire.updated("projectId", "p1", "v0", "v2", buildJsonObject { put("name", "x") })))
        eventually({ agent.calls.toList() }) { "GET /v0/artifacts?limit=100" in it }

        val rows = session.feed.value.conversations.associate { it.agentId to it.workspaceId }
        assertEquals(mapOf("ab" to "bot_cloud", "as1" to "bot_cloud", "at" to "task_cloud"), rows)

        for (agentId in listOf("ab", "at")) {
            val conversation = session.makeConversation(agentId, null)
            try {
                conversation.start()
                eventually({ conversation.state.value.synced }) { it }
            } finally { conversation.close() }
        }

        // The bot's files are its agent's, read on its computer; the task's sandbox has none and asks nothing.
        val at = session.filesAt(null, "as1")
        assertEquals(WorkspaceFiles.At.Agent("ab", "cmp_1"), at)
        assertEquals("hi", WorkspaceFiles(session.client).read(at, "README.md").bytes.decodeToString())
        assertTrue("GET /v0/agents/ab/file?computerId=cmp_1&path=README.md" in agent.calls)
        val asked = agent.calls.size
        try {
            session.filesAt("task_cloud", null)
            fail("a task with no computer has no files")
        } catch (_: WorkspaceFiles.NoCompute) {
        }
        assertEquals(asked, agent.calls.size)

        val forbidden = agent.calls.filter { "/v0/projects" in it || "/v0/workspaces" in it }
        assertEquals(emptyList<String>(), forbidden)
    }

    private fun repositories(insertions: Int, deletions: Int) = json("""{"tasks":[{"taskId":"task_cloud","agentId":"at","repositories":[
        {"repositoryId":"r1","name":"happy","path":"slopus/happy","host":"github.com","checkouts":[
            {"checkoutId":"c1","agentId":"at","folder":"happy","branch":"happy/at","status":"ready","scoped":true,"computer":null,"changes":{"changedFiles":2,"insertions":$insertions,"deletions":$deletions,"comparison":"ready"}}
        ]}
    ]}]}""")

    /** Rows' line counts come from one `GET /v0/tasks/repositories` (desktop's taskRepositories.ts), read again once per burst of checkout events. */
    @Test
    fun taskRowsCountTheirCheckoutsFromOneReadAndReadAgainOnCheckoutEvents() = runBlocking {
        agent.resources["/v0/tasks/repositories"] = repositories(12, 3)
        val session = AgentSession(id, connections, null, foreground, scope, { agent })
        eventually({ session.catalog.value.loaded }) { it }
        agent.frames.send(Wire.hello("c0"))
        eventually({ session.feed.value.conversations.first { it.agentId == "at" }.lineChanges }) { it?.insertions == 12L && it.deletions == 3L }
        val reads = { agent.calls.count { it == "GET /v0/tasks/repositories" } }
        assertEquals(1, reads())
        assertTrue(agent.calls.none { "/v0/git/watch" in it })

        agent.resources["/v0/tasks/repositories"] = repositories(40, 0)
        for ((n, type) in listOf("checkout.updated", "checkout.updated", "checkout.deleted", "repository.updated").withIndex()) {
            agent.frames.send(Wire.frame("c${n + 1}", type, buildJsonObject { put("checkoutId", "c1") }))
        }
        eventually({ session.feed.value.conversations.first { it.agentId == "at" }.lineChanges }) { it?.insertions == 40L && it.deletions == 0L }
        kotlinx.coroutines.delay(500)
        assertEquals(2, reads())
    }
}
