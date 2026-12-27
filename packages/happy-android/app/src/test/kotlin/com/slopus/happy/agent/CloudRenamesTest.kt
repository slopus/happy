package com.slopus.happy.agent

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.auth.ExpoSecureStore
import com.slopus.happy.connection.AccessToken
import com.slopus.happy.connection.AgentConnections
import com.slopus.happy.connection.AgentOrigin
import com.slopus.happy.connection.OAuthCredential
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.connection.EntityAvatarEdits
import com.slopus.happy.ui.connection.EntryEdits
import com.slopus.happy.ui.spaces.SpaceEdits
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList

/** Names changed on a Happy Cloud server away from their own pages: a task's, a Space's, and never a vault's. */
@RunWith(AndroidJUnit4::class)
class CloudRenamesTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val agent = FakeAgent(
        Wire.bootstrap(
            tasks = listOf(Wire.task("t1", "Fix login", Wire.agent("at1"))),
            memberships = listOf(Wire.membership("t1", "1")),
            capabilities = mapOf("vaultsApi" to true),
        ),
    ).apply {
        resources["/v0/vaults"] = Wire.vaults(Wire.vault("v1", "Files"))
        resources["/v0/permissions"] = AgentClient.json.parseToJsonElement("""{"granted":["content.write"],"permissions":[{"id":"content.write"}]}""") as JsonObject
    }
    private val sent = CopyOnWriteArrayList<String>()
    private val transport = object : Transport by agent {
        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
            if (method == "PATCH") {
                sent += "$path ${headers["If-Match"].orEmpty()}".trim() + " " + body!!.decodeToString()
                return TransportResponse(200, mapOf("content-type" to "application/json"), "{}".toByteArray())
            }
            return agent.request(method, path, credential, body, headers, category)
        }
    }
    private lateinit var session: AgentSession

    @Before
    fun setUp(): Unit = runBlocking {
        val secrets = context.getSharedPreferences(AgentConnections.SECRETS_PREFS, Context.MODE_PRIVATE).also { it.edit().clear().commit() }
        val registry = context.getSharedPreferences(AgentConnections.REGISTRY_PREFS, Context.MODE_PRIVATE).also { it.edit().clear().commit() }
        val connections = AgentConnections(ExpoSecureStore(secrets, SoftwareKeys(), keychainService = AgentConnections.KEYCHAIN_SERVICE), registry, makeTransport = { agent })
        val origin = AgentOrigin.parse("https://acme.happy-clusters.com")
        val credential = OAuthCredential("jwt", "happy", "https://acme.happy-clusters.com/refresh", "refresh-1", origin.value, userId = Wire.USER)
        val id = connections.addServer(origin, credential, AccessToken("access-1", null), fallbackName = "acme").id
        session = AgentSession(id, connections, File(context.cacheDir, "renames-${System.nanoTime()}/catalog.json"), MutableStateFlow(true), scope, { transport })
        agent.frames.send(Wire.hello("c0"))
        eventually({ session.vaultList.value["v1"]?.name }) { it == "Files" }
        agent.calls.clear()
    }

    @After
    fun tearDown() = scope.cancel()

    private suspend fun <T> eventually(read: () -> T, check: (T) -> Boolean) {
        withTimeout(10_000) { while (!check(read())) kotlinx.coroutines.delay(20) }
    }

    /** No app offers renaming a Happy Cloud vault: Files and the vault's own page have no Edit, and neither has its sidebar row. */
    @Test
    fun aVaultOffersNoRenameAnywhere(): Unit = runBlocking {
        assertTrue(session.client.cloud)
        val edits = EntityAvatarEdits(scope)
        assertEquals(null, com.slopus.happy.ui.vaults.vaultEdit(session, edits))
        val entries = EntryEdits(session, edits, SpaceEdits(com.slopus.happy.spaces.SpacesClient(session.client), scope, edits) {}, "Edit").apply { pictures = true; renames = true; everywhere = true }
        eventually({ session.permissions.value.canWrite }) { it }
        assertEquals(emptyList<Any>(), entries.actions("vault:v1"))
        assertTrue(runCatching { session.renameVault("v1", "Handbook") }.isFailure)
        assertTrue(sent.isEmpty())
        assertEquals("Files", session.vaultList.value["v1"]?.name)
    }

    private val space = "lunchballot0000000000001"
    private fun space(canEdit: Boolean, title: String = "Lunch ballot") = AgentClient.json.parseToJsonElement(
        """{"space":{"id":"$space","title":"$title","type":"html","ownerUserId":"u2","version":"v1","publishedVersion":1,"draftVersion":null,"canEdit":$canEdit}}""",
    ) as JsonObject

    /** A Space's entry says neither whose it is nor its version: greyed until read, then as the server says, and read again when it changes. */
    @Test
    fun aSpacesEntryIsGreyedUntilItIsKnownToBeThePersons(): Unit = runBlocking {
        val edits = EntityAvatarEdits(scope)
        val spaces = SpaceEdits(com.slopus.happy.spaces.SpacesClient(session.client), scope, edits) {}
        val entries = EntryEdits(session, edits, spaces, "Edit").apply { pictures = true; renames = true }
        val key = "space:$space"
        fun enabled() = entries.actions(key).single().enabled
        assertFalse(enabled())
        agent.resources["/v0/spaces/$space"] = space(canEdit = true)
        entries.held(key)
        eventually({ enabled() }) { it }
        entries.actions(key).single().run()
        assertEquals("Lunch ballot", edits.open!!.target.name)
        assertTrue(edits.open!!.rename != null && edits.open!!.change != null)
        agent.resources["/v0/spaces/$space"] = space(canEdit = false)
        spaces.refresh()
        eventually({ enabled() }) { !it }
        // A place, or a Space on a server without icons, has none.
        assertTrue(entries.actions("nav:files").isEmpty())
        entries.pictures = false
        assertTrue(entries.actions(key).isEmpty())
    }
}
