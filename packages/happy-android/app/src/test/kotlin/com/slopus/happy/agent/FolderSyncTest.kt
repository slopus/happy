package com.slopus.happy.agent

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.auth.ExpoSecureStore
import com.slopus.happy.connection.AgentConnectionCredentials
import com.slopus.happy.connection.AgentConnections
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.testing.SoftwareKeys
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Folder reads racing the person's other changes (§1.6): a folder read
 * that a placement or visibility change overtook gives way to a read of
 * the whole list, so a newly shared folder still comes and a lost item
 * doesn't come back.
 */
@RunWith(AndroidJUnit4::class)
class FolderSyncTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private lateinit var connections: AgentConnections
    private lateinit var id: String

    private fun item(id: String) = buildJsonObject { put("kind", "task"); put("id", id) }

    private fun folder(id: String, version: Long, vararg items: String) = buildJsonObject {
        put("id", id); put("name", id); put("icon", JsonNull); put("ownerUserId", Wire.USER)
        put("audience", buildJsonObject { put("kind", "everyone") })
        put("collapsed", false); put("canManage", false); put("version", version.toString())
        put("createdAt", 1L); put("updatedAt", 1L); put("items", JsonArray(items.map(::item)))
    }

    private val agent = FakeAgent(
        Wire.bootstrap(
            tasks = listOf(Wire.task("t1", "One", Wire.agent("a1")), Wire.task("t2", "Two", Wire.agent("a2"))),
            memberships = listOf(Wire.membership("t1", "1"), Wire.membership("t2", "2")),
        ).with("folders", JsonArray(listOf(folder("B", 1, "t1")))),
    )

    /** The one folder's read, held until the test lets it answer. */
    private val held = CompletableDeferred<Unit>()
    private val heldPath = java.util.concurrent.atomic.AtomicReference<String?>()

    @Before
    fun setUp(): Unit = runBlocking {
        val secrets = context.getSharedPreferences(AgentConnections.SECRETS_PREFS, Context.MODE_PRIVATE).also { it.edit().clear().commit() }
        val registry = context.getSharedPreferences(AgentConnections.REGISTRY_PREFS, Context.MODE_PRIVATE).also { it.edit().clear().commit() }
        connections = AgentConnections(ExpoSecureStore(secrets, SoftwareKeys(), keychainService = AgentConnections.KEYCHAIN_SERVICE), registry, makeTransport = { agent })
        id = connections.add(AgentConnectionCredentials("addr", 24781, "dv1", "token"), "Mac").id
    }

    @After
    fun tearDown() = scope.cancel()

    private fun session() = AgentSession(id, connections, null, MutableStateFlowTrue, scope, { object : Transport by agent {
        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
            if (path == heldPath.get()) {
                // Answered as the folder stood when asked, then held.
                val answer = agent.request(method, path, credential, body, headers)
                held.await()
                return answer
            }
            return agent.request(method, path, credential, body, headers)
        }
    } })

    private suspend fun eventually(check: () -> Boolean) {
        withTimeout(10_000) { while (!check()) kotlinx.coroutines.delay(20) }
    }

    private fun AgentSession.folderItems() = catalog.value.folderList().orEmpty().associate { it.id to it.items.map(FolderItemRef::id) }

    @Test
    fun aFolderSharedWhileTheOrderChangedStillComes() = runBlocking {
        heldPath.set("/v0/folders/A")
        agent.resources["/v0/folders/A"] = buildJsonObject { put("folder", folder("A", 1, "t2")) }
        val session = session()
        try {
            agent.frames.send(Wire.hello("c0"))
            eventually { session.catalog.value.loaded }
            // A is shared with the person: read it; while that read is out, they fold B elsewhere.
            agent.frames.send(Wire.frame("c1", "folder.updated", buildJsonObject { put("folderId", "A"); put("version", "1") }))
            eventually { agent.calls.contains("GET /v0/folders/A") }
            agent.frames.send(Wire.frame("c2", "folders.place.updated", buildJsonObject {
                put("folders", JsonArray(listOf(buildJsonObject { put("id", "B"); put("orderKey", "1"); put("collapsed", true) })))
            }))
            eventually { session.catalog.value.folderList()?.single()?.collapsed == true }
            agent.resources["/v0/folders"] = buildJsonObject { put("folders", JsonArray(listOf(folder("B", 1, "t1").with("collapsed", true), folder("A", 1, "t2")))) }
            held.complete(Unit)
            // Its late answer isn't taken (A could have been hidden meanwhile): the whole list is read, and A is in it.
            eventually { "A" in session.folderItems() }
            assertEquals(mapOf("B" to listOf("t1"), "A" to listOf("t2")), session.folderItems())
            assertEquals(true, session.catalog.value.folderList()!!.first { it.id == "B" }.collapsed)
        } finally {
            session.close()
        }
    }

    @Test
    fun anItemLostWhileItsFolderWasReadDoesNotComeBack() = runBlocking {
        heldPath.set("/v0/folders/B")
        // B at 2 still shows t2 to the person when its read goes out...
        agent.resources["/v0/folders/B"] = buildJsonObject { put("folder", folder("B", 2, "t1", "t2")) }
        val session = session()
        try {
            agent.frames.send(Wire.hello("c0"))
            eventually { session.catalog.value.loaded }
            agent.frames.send(Wire.frame("c1", "folder.updated", buildJsonObject { put("folderId", "B"); put("version", "2") }))
            eventually { agent.calls.contains("GET /v0/folders/B") }
            // ...then they leave t2, which no version says: the list, read anew, no longer shows it.
            agent.resources["/v0/folders"] = buildJsonObject { put("folders", JsonArray(listOf(folder("B", 2, "t1")))) }
            val lists = agent.calls.count { it == "GET /v0/folders" }
            agent.frames.send(Wire.frame("c2", "task.left", buildJsonObject { put("membership", Wire.membership("t2", "2")) }))
            eventually { agent.calls.count { it == "GET /v0/folders" } > lists }
            eventually { session.folderItems()["B"] == listOf("t1") }
            // The older answer at the same version lands after it, and changes nothing.
            held.complete(Unit)
            kotlinx.coroutines.delay(800)
            assertEquals(mapOf("B" to listOf("t1")), session.folderItems())
        } finally {
            session.close()
        }
    }

    private companion object {
        val MutableStateFlowTrue = kotlinx.coroutines.flow.MutableStateFlow(true)
    }
}
