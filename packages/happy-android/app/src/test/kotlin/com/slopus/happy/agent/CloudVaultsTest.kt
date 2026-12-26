package com.slopus.happy.agent

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.auth.ExpoSecureStore
import com.slopus.happy.autocomplete.Suggestion
import com.slopus.happy.autocomplete.searchMentions
import com.slopus.happy.connection.AccessToken
import com.slopus.happy.connection.AgentConnectionCredentials
import com.slopus.happy.connection.AgentConnections
import com.slopus.happy.connection.AgentOrigin
import com.slopus.happy.connection.OAuthCredential
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.monitor.SystemMonitorSource
import com.slopus.happy.references.HappyReferences
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.vaults.VaultPlace
import com.slopus.happy.ui.vaults.VaultRoute
import com.slopus.happy.ui.vaults.vaultPlace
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
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList

/**
 * Vaults on the two kinds of connection: a Happy Cloud server's are read and
 * changed at `/v0/vaults`, and it is never asked for a Surface; a local
 * daemon's are still its vault Surfaces, asked for as ever.
 */
@RunWith(AndroidJUnit4::class)
class CloudVaultsTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val agent = FakeAgent(bootstrap("vaultsApi" to true))
    private val sent = CopyOnWriteArrayList<String>()
    private val statuses = HashMap<String, Int>()
    private val transport = object : Transport by agent {
        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
            statuses[path]?.let { status ->
                agent.calls += "$method $path"
                return TransportResponse(status, mapOf("content-type" to "application/json"), "{\"error\":\"No.\",\"code\":\"no\"}".toByteArray())
            }
            if (method == "GET") return agent.request(method, path, credential, body, headers, category)
            agent.calls += "$method $path"
            sent += "$method $path ${body?.decodeToString().orEmpty()}"
            return TransportResponse(200, mapOf("content-type" to "application/json"), "{}".toByteArray())
        }
    }
    private lateinit var connections: AgentConnections
    private val dir = File(context.cacheDir, "vaults-${System.nanoTime()}")
    private val active = MutableStateFlow(true)

    /** What a cluster answers an app of either age: its vaults among the Surfaces, with what was never a vault. */
    private fun bootstrap(vararg capabilities: Pair<String, Boolean>) = Wire.bootstrap(
        surfaces = listOf(Wire.surface("v1", "Files", SurfaceType.VAULT), Wire.surface("d1", "Old plan", "document"), Wire.surface("a1", "Shortcut", SurfaceType.ARTIFACT)),
        capabilities = mapOf("vaults" to true, *capabilities),
    )

    @Before
    fun setUp() {
        val secrets = context.getSharedPreferences(AgentConnections.SECRETS_PREFS, Context.MODE_PRIVATE).also { it.edit().clear().commit() }
        val registry = context.getSharedPreferences(AgentConnections.REGISTRY_PREFS, Context.MODE_PRIVATE).also { it.edit().clear().commit() }
        connections = AgentConnections(ExpoSecureStore(secrets, SoftwareKeys(), keychainService = AgentConnections.KEYCHAIN_SERVICE), registry, makeTransport = { agent })
        agent.resources["/v0/vaults"] = Wire.vaults(Wire.vault("v1", "Files"), Wire.vault("p1", "Rules", access = "read", policy = true), Wire.vault("v9", "Old", archived = true))
    }

    @After
    fun tearDown() {
        scope.cancel()
        dir.deleteRecursively()
    }

    private fun session(id: String) = AgentSession(id, connections, File(dir, "catalog.json"), active, scope, { transport })

    private suspend fun cloud(): AgentSession {
        val origin = AgentOrigin.parse("https://acme.happy-clusters.com")
        val credential = OAuthCredential("jwt", "happy", "https://acme.happy-clusters.com/refresh", "refresh-1", origin.value, userId = Wire.USER)
        return session(connections.addServer(origin, credential, AccessToken("access-1", null), fallbackName = "acme").id).also { assertTrue(it.client.cloud) }
    }

    private suspend fun local(): AgentSession =
        session(connections.add(AgentConnectionCredentials("addr", 24781, "dv1", "token"), "Mac").id).also { assertFalse(it.client.cloud) }

    private suspend fun connect() = agent.frames.send(Wire.hello("c0"))

    private suspend fun <T> eventually(read: () -> T, check: (T) -> Boolean) {
        try {
            withTimeout(10_000) { while (!check(read())) kotlinx.coroutines.delay(20) }
        } catch (e: kotlinx.coroutines.TimeoutCancellationException) {
            throw AssertionError("still ${read()}", e)
        }
    }

    private fun assertNoSurfaceRequest() = assertEquals(emptyList<String>(), agent.calls.filter { "/v0/surfaces" in it })

    // Happy Cloud

    @Test
    fun aCloudServersVaultsAreReadAtTheirOwnRouteAndNothingAsksForASurface(): Unit = runBlocking {
        val session = cloud()
        connect()
        eventually({ session.vaultList.value }) { it.loaded && it.vaults.isNotEmpty() }
        // Archived ones are left out; the Policy vault is known by its mark.
        assertEquals(listOf("v1", "p1"), session.vaultList.value.vaults.map { it.id })
        assertEquals("p1", session.vaultList.value.policy?.id)
        assertEquals(VaultAccess.Read, session.vaultList.value["p1"]?.access)
        assertTrue(session.surfaces.value.surfaces.isEmpty())
        // Its own picture, at the vault's route; none draws the folder.
        assertNull(session.vaultList.value["v1"]?.picture)
        agent.resources["/v0/vaults"] = Wire.vaults(Wire.vault("v1", "Files").with("image", buildJsonObject { put("thumbhash", "abc") }), Wire.vault("p1", "Rules", access = "read", policy = true))
        session.refreshVaults()
        eventually({ session.vaultList.value["v1"]?.let { it.picture to it.thumbhash } }) { it == ("/v0/vaults/v1/image" to "abc") }

        session.refreshVaults()
        session.renameVault("v1", "Team files")
        eventually({ session.vaultList.value["v1"]?.name }) { it == "Team files" }
        assertNull(session.joinSurface("v1").await())
        runCatching { session.vaults.routes.find("v1", "Docs/plan.md") }
        runCatching { session.vaults.routes.settings("v1") }
        assertTrue(agent.calls.any { it.startsWith("GET /v0/vaults/v1/") })
        // A Surface's events, which older apps are still sent, change nothing and ask nothing.
        agent.frames.send(Wire.frame("c1", "surface.created", buildJsonObject { put("surface", Wire.surface("d2", "Notes", "document")) }))
        agent.frames.send(Wire.frame("c2", "surface.updated", Wire.updated("surfaceId", "v1", "01", "02", buildJsonObject { put("name", "Elsewhere") })))
        eventually({ session.catalog.value.cursor }) { it == "c2" }
        kotlinx.coroutines.delay(400)
        assertTrue(session.surfaces.value.surfaces.isEmpty())
        assertEquals("Team files", session.vaultList.value["v1"]?.name)
        assertNoSurfaceRequest()
    }

    @Test
    fun aVaultsOwnEventsReadTheListAgainAndWhatIsInOneDoesNot(): Unit = runBlocking {
        val session = cloud()
        connect()
        eventually({ session.vaultList.value["v1"] }) { it != null }
        val reads = { agent.calls.count { it == "GET /v0/vaults" } }
        val before = reads()
        agent.frames.send(Wire.frame("c1", "vault.file.created", buildJsonObject { put("vaultId", "v1"); put("surfaceId", "v1") }))
        eventually({ session.catalog.value.cursor }) { it == "c1" }
        kotlinx.coroutines.delay(400)
        assertEquals(before, reads())
        agent.resources["/v0/vaults"] = Wire.vaults(Wire.vault("v1", "Files"), Wire.vault("v2", "Design", access = "none"))
        agent.frames.send(Wire.frame("c2", "vault.created", buildJsonObject { put("vault", JsonObject(Wire.vault("v2", "Design") - "access")) }))
        eventually({ session.vaultList.value["v2"]?.access }) { it == VaultAccess.None }
        assertNull(session.vaultList.value["p1"])
        assertNoSurfaceRequest()
    }

    /** The old `vaults` capability alone means Surfaces, which this app no longer reads from a cluster: no vaults, and no old way tried. */
    @Test
    fun aCloudServerWithoutTheVaultsApiShowsNoVaultsAndIsNotAskedTheOldWay(): Unit = runBlocking {
        agent.bootstrap = bootstrap()
        val session = cloud()
        connect()
        eventually({ session.vaultList.value.loaded }) { it }
        assertTrue(session.vaultList.value.vaults.isEmpty())
        assertEquals(VaultLookup.None, session.findVault("v1"))
        assertTrue(AgentFeedRow.Files !in session.feed.value.rows)
        assertTrue(agent.calls.none { "/v0/vaults" in it })
        assertNoSurfaceRequest()
    }

    @Test
    fun oneThePersonMayNotSeeAndOneThatIsGoneAreBothNotAvailable(): Unit = runBlocking {
        val session = cloud()
        connect()
        eventually({ session.vaultList.value["v1"] }) { it != null }
        fun route(id: String, link: Boolean = false) = VaultRoute(session.connectionId, id, link = link)
        statuses["/v0/vaults/secret"] = 403
        assertEquals(VaultPlace.None, vaultPlace(session, route("secret")))
        assertEquals(VaultPlace.None, vaultPlace(session, route("gone")))
        statuses["/v0/vaults/broken"] = 503
        assertEquals(VaultPlace.Failed, vaultPlace(session, route("broken")))
        // An old Surface link's ID may be an artifact's now; a vault's own link's never is.
        agent.resources["/v0/artifacts/d1"] = buildJsonObject { put("artifact", buildJsonObject { put("id", "d1"); put("title", "Plan") }) }
        assertEquals(VaultPlace.Artifact, vaultPlace(session, route("d1", link = true)))
        assertEquals(VaultPlace.None, vaultPlace(session, route("d1")))
        // One shared a moment ago is found by its ID and then listed.
        agent.resources["/v0/vaults/v3"] = buildJsonObject { put("vault", Wire.vault("v3", "Shared")) }
        assertEquals(VaultPlace.Reading, vaultPlace(session, route("v3")))
        eventually({ session.vaultList.value["v3"]?.name }) { it == "Shared" }
        assertNoSurfaceRequest()
    }

    /** What a cluster's phone kept before vaults were their own: they show offline, a waiting rename goes, a waiting join or leave is dropped. */
    @Test
    fun whatAnEarlierBuildKeptOfAClustersVaultsSurvivesWithItsWaitingEdits(): Unit = runBlocking {
        val kept = AgentCatalog().withBootstrap(AgentClient.json.decodeFromJsonElement(WireDesktopBootstrap.serializer(), bootstrap("vaultsApi" to true)))
        assertEquals(setOf("v1", "d1", "a1"), kept.surfaces.keys)
        dir.mkdirs()
        File(dir, "catalog.json").writeText(AgentClient.json.encodeToString(AgentCatalog.serializer(), kept))
        fun of(vararg pairs: Pair<String, String>) = buildJsonObject { pairs.forEach { (key, value) -> put(key, value) } }
        FileIntentStorage(File(dir, "catalog.intents.json")).save(
            listOf(
                Intent("m-rename", Intent.RENAME, "v1", of("kind" to "surface", "title" to "Handbook"), createdAt = 1),
                Intent("m-leave", Intent.LEAVE, "d1", of("kind" to "surface"), createdAt = 2),
                Intent("m-join", SURFACE_JOIN, "d1", createdAt = 3),
            ),
        )
        active.value = false
        val session = cloud()
        eventually({ session.vaultList.value["v1"]?.name }) { it == "Handbook" }
        assertTrue(session.vaultList.value.loaded)
        assertEquals(listOf("v1"), session.vaultList.value.vaults.map { it.id })
        assertTrue(session.surfaces.value.surfaces.isEmpty())
        assertTrue(sent.isEmpty())

        active.value = true
        connect()
        eventually({ sent.filter { "vaults" in it } }) { it.isNotEmpty() }
        assertEquals(1, sent.count { "vaults" in it })
        val rename = sent.single { "vaults" in it }
        assertTrue(rename, rename.startsWith("PATCH /v0/vaults/v1 ") && "\"name\":\"Handbook\"" in rename && "m-rename" in rename)
        eventually({ session.intents.pending.value }) { it.isEmpty() }
        assertNoSurfaceRequest()
    }

    /** An older app can't open `happy://vaults/`: written only where the server says every app does. */
    @Test
    fun aMentionedVaultIsWrittenAsEveryAppOnTheServerReadsIt(): Unit = runBlocking {
        val session = cloud()
        connect()
        eventually({ session.mentionPlaces.places.value.vaults.map { it.id } }) { it == listOf("v1", "p1") }
        fun written() = searchMentions("files", emptyList(), session.mentionPlaces.places.value).filterIsInstance<Suggestion.VaultPlace>().single().text
        assertEquals("[Files](happy://surfaces/v1)", written())
        assertEquals("[Files](happy://vaults/v1)", searchMentions("files", emptyList(), session.mentionPlaces.places.value.copy(vaultLinks = true)).single().text)
        // Both read as the vault's name now, whatever they were written with.
        eventually({ session.references.references.value.vaults["v1"] }) { it == "Files" }
        val shown = HappyReferences.markdown("[x](happy://surfaces/v1) [y](happy://vaults/v1) [z](happy://surfaces/gone)", session.references.references.value)
        assertEquals("[Files](happy://surfaces/v1 \"mention\") [Files](happy://vaults/v1 \"mention\") an unavailable reference", shown)
    }

    /** Settings' monitor is the machine's; its Surface fallback has nothing to fall back to on a cluster. */
    @Test
    fun theMonitorNeverFallsBackToASurfaceOnACluster(): Unit = runBlocking {
        agent.bootstrap = Wire.bootstrap(surfaces = listOf(Wire.surface("m1", "Rig", "system_monitor")), capabilities = mapOf("vaultsApi" to true))
        val session = cloud()
        connect()
        eventually({ session.vaultList.value.loaded }) { it }
        assertNull(SystemMonitorSource.of(host = false, session.surfaces.value))
        assertEquals(SystemMonitorSource.Host, SystemMonitorSource.of(host = true, session.surfaces.value))
        assertNoSurfaceRequest()
    }

    // A local daemon

    @Test
    fun aLocalDaemonsVaultsAreStillItsSurfacesAskedForAsEver(): Unit = runBlocking {
        agent.bootstrap = bootstrap("vaultsApi" to true)
        val session = local()
        connect()
        eventually({ session.surfaces.value.surfaces.size }) { it == 3 }
        eventually({ session.vaultList.value.vaults.map { it.id } }) { it == listOf("v1") }
        agent.resources["/v0/surfaces"] = buildJsonObject { put("surfaces", kotlinx.serialization.json.JsonArray(listOf(Wire.surface("v2", "Design", SurfaceType.VAULT)))) }
        session.refreshVaults()
        eventually({ session.vaultList.value["v2"]?.name }) { it == "Design" }
        agent.resources["/v0/surfaces/v1"] = buildJsonObject { put("surface", Wire.surface("v1", "Files", SurfaceType.VAULT).with("version", "01")) }
        session.renameVault("v1", "Team files")
        eventually({ session.vaultList.value["v1"]?.name }) { it == "Team files" }
        assertEquals(1, sent.count { it.startsWith("PATCH /v0/surfaces/v1 ") })
        assertNull(session.leaveSurface("d1"))
        assertTrue(sent.any { it.startsWith("POST /v0/surfaces/d1/leave") })
        runCatching { session.vaults.routes.settings("v1") }
        assertTrue(agent.calls.any { it.startsWith("GET /v0/surfaces/vault/v1/") })
        // Its Surfaces change by their events, and are linked and mentioned as they were.
        agent.bootstrap = Wire.bootstrap(
            surfaces = listOf(Wire.surface("v1", "Team files", SurfaceType.VAULT), Wire.surface("d2", "Notes", "document")), cursor = "c1",
        )
        agent.frames.send(Wire.frame("c1", "surface.created", buildJsonObject { put("surface", Wire.surface("d2", "Notes", "document")) }))
        eventually({ session.surfaces.value["d2"]?.name }) { it == "Notes" }
        eventually({ session.mentionPlaces.places.value.surfaces.map { it.id } }) { "v1" in it && "d2" in it }
        assertTrue(session.mentionPlaces.places.value.vaults.isEmpty())
        assertTrue(agent.calls.none { "/v0/vaults" in it })
    }

    @Test
    fun whatALocalDaemonsPhoneKeptIsLeftAsItWas(): Unit = runBlocking {
        val kept = AgentCatalog().withBootstrap(AgentClient.json.decodeFromJsonElement(WireDesktopBootstrap.serializer(), bootstrap()))
        dir.mkdirs()
        File(dir, "catalog.json").writeText(AgentClient.json.encodeToString(AgentCatalog.serializer(), kept))
        active.value = false
        val session = local()
        eventually({ session.surfaces.value.surfaces.map { it.id }.sorted() }) { it == listOf("a1", "d1", "v1") }
        assertTrue(session.catalog.value.vaults.isEmpty())
        assertEquals(listOf("v1"), session.vaultList.value.vaults.map { it.id })
    }
}
