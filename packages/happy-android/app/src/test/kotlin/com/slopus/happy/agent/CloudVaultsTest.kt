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

    private val staged = File(dir, "staged")

    private fun session(id: String) = AgentSession(id, connections, File(dir, "catalog.json"), active, scope, { transport }, stagedFiles = staged)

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
        // Archived ones are left out; one still marked `policyVault` is a vault like the rest.
        assertEquals(listOf("v1", "p1"), session.vaultList.value.vaults.map { it.id })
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

    // Computers and repositories, in the same list and read the same way

    private fun computer(id: String, name: String, status: String = "online") = buildJsonObject { put("id", id); put("name", name); put("os", "linux"); put("status", status) }
    private fun repository(id: String, name: String) = buildJsonObject { put("id", id); put("name", name); put("url", "https://token@github.com/acme/$name"); put("host", "github.com"); put("path", "acme/$name") }
    private fun listed(key: String, vararg items: JsonObject) = buildJsonObject { put(key, kotlinx.serialization.json.JsonArray(items.toList())) }
    private fun computeReads() = agent.calls.filter { it == "GET /v0/computers" || it == "GET /v0/repositories" }.sorted()
    private fun offered(session: AgentSession) = searchMentions("", emptyList(), session.mentionPlaces.places.value)
        .filter { it is Suggestion.ComputerPlace || it is Suggestion.RepositoryPlace }.map { it.text }

    private fun serveCompute() {
        agent.resources["/v0/computers"] = listed("computers", computer("c2", "joy", "offline"), computer("c1", "core"))
        agent.resources["/v0/repositories"] = listed("repositories", repository("r1", "web"))
    }

    @Test
    fun computersAndRepositoriesAreReadAsAnAtOpensAndFollowTheServer(): Unit = runBlocking {
        agent.bootstrap = bootstrap("vaultsApi" to true, "computeLinks" to true)
        serveCompute()
        val session = cloud()
        connect()
        eventually({ session.mentionPlaces.places.value.vaults.size }) { it == 2 }
        kotlinx.coroutines.delay(300)
        assertEquals(emptyList<String>(), computeReads())
        repeat(3) { session.mentionPlaces.ask() }
        // Online first.
        eventually({ offered(session) }) { it == listOf("[core](happy://computers/c1)", "[joy](happy://computers/c2)", "[web](happy://repositories/r1)") }
        assertEquals("github.com/acme/web", session.mentionPlaces.places.value.repositories.single().place)
        assertEquals(listOf("GET /v0/computers", "GET /v0/repositories"), computeReads())
        // A rename follows, and what stops being the person's goes, hidden or deleted alike.
        agent.resources["/v0/repositories"] = listed("repositories", repository("r1", "site"))
        agent.frames.send(Wire.frame("c1", "repository.updated", buildJsonObject {}))
        eventually({ offered(session).last() }) { it == "[site](happy://repositories/r1)" }
        statuses["/v0/computers"] = 403
        agent.resources["/v0/repositories"] = listed("repositories")
        agent.frames.send(Wire.frame("c2", "policies.changed", buildJsonObject {}))
        eventually({ offered(session) }) { it.isEmpty() }
        val shown = { HappyReferences.markdown("[core](happy://computers/c1) [web](happy://repositories/r1)", session.references.references.value) }
        eventually(shown) { it == "an unavailable computer an unavailable repository" }
    }

    /** Without `computeLinks` an `@` neither offers nor reads them, but a link someone wrote still reads as its name. */
    @Test
    fun withoutComputeLinksNoneIsOfferedButALinkStillReads(): Unit = runBlocking {
        serveCompute()
        val session = cloud()
        connect()
        eventually({ session.mentionPlaces.places.value.vaults.size }) { it == 2 }
        session.mentionPlaces.ask()
        kotlinx.coroutines.delay(500)
        assertEquals(emptyList<String>(), computeReads())
        val text = "[x](happy://computers/c1) [y](happy://repositories/r1)"
        session.references.read(HappyReferences.linkTags(text, session::isHere))
        eventually({ HappyReferences.markdown(text, session.references.references.value) }) {
            it == "[core](happy://computers/c1 \"mention\") [web](happy://repositories/r1 \"mention\")"
        }
        // Held for the links, and still not offered; the server turning it on offers them once its snapshot is read again.
        assertEquals(emptyList<String>(), offered(session))
        agent.bootstrap = bootstrap("vaultsApi" to true, "computeLinks" to true)
        agent.frames.send(Wire.hello("c0", gap = true))
        eventually({ offered(session).size }) { it == 3 }
    }

    @Test
    fun aLocalDaemonIsNeverAskedForComputersOrRepositories(): Unit = runBlocking {
        agent.bootstrap = bootstrap("computeLinks" to true)
        serveCompute()
        val session = local()
        connect()
        eventually({ session.mentionPlaces.places.value.surfaces.isNotEmpty() }) { it }
        session.mentionPlaces.ask()
        session.references.read("<happy-computer id=\"c1\"/>")
        kotlinx.coroutines.delay(500)
        assertEquals(emptyList<String>(), computeReads())
        assertEquals(emptyList<String>(), offered(session))
        assertEquals("an unavailable computer", HappyReferences.markdown("[core](happy://computers/c1)", session.references.references.value))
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

    // Access lost and gained: a cluster sends no event for a vault that is no longer the person's.

    private fun reads() = agent.calls.count { it == "GET /v0/vaults" }

    private fun folder(id: String, name: String) = buildJsonObject {
        put("items", kotlinx.serialization.json.JsonArray(listOf(buildJsonObject { put("id", "e-$id"); put("vaultId", id); put("name", name); put("kind", "file"); put("version", "01"); put("size", 3) })))
    }

    private val both = Wire.vaults(Wire.vault("v1", "Files"), Wire.vault("v12", "Design"))
    private val one = Wire.vaults(Wire.vault("v12", "Design"))

    private fun kept(vault: String) = File(dir, "catalog.vault${vault}root.json")

    /** Connected with both vaults held. */
    private suspend fun open(): AgentSession {
        agent.resources["/v0/vaults"] = both
        val session = cloud()
        connect()
        eventually({ session.vaultList.value.vaults.size }) { it == 2 }
        return session
    }

    @Test
    fun aVaultLostOrGainedFollowsEveryEventThatMayChangeItOnceForABurst(): Unit = runBlocking {
        val session = open()
        var cursor = 0
        for (type in listOf("policies.changed", "member.updated", "team.updated", "team.member.removed")) for (list in listOf(one, both)) {
            kotlinx.coroutines.delay(400)
            val before = reads()
            agent.resources["/v0/vaults"] = list
            repeat(4) { agent.frames.send(Wire.frame("c0${++cursor}", type, buildJsonObject {})) }
            eventually({ session.vaultList.value["v1"] != null }) { it == (list == both) }
            kotlinx.coroutines.delay(500)
            assertEquals("$type is one read", before + 1, reads())
        }
        // Mixed, they are one read too.
        val before = reads()
        for (type in listOf("policies.changed", "team.updated", "member.updated")) agent.frames.send(Wire.frame("c0${++cursor}", type, buildJsonObject {}))
        kotlinx.coroutines.delay(1_200)
        assertEquals(before + 1, reads())
        assertNoSurfaceRequest()
    }

    @Test
    fun aVaultLostOrGainedWhileTheStreamWasDownIsKnownOnceItResumes(): Unit = runBlocking {
        val session = open()
        for (list in listOf(one, both)) {
            val before = agent.streamCursors.size
            agent.resources["/v0/vaults"] = list
            val dropped = agent.frames
            agent.frames = kotlinx.coroutines.channels.Channel(kotlinx.coroutines.channels.Channel.UNLIMITED)
            agent.frames.send(Wire.hello("c0"))
            dropped.close()
            eventually({ agent.streamCursors.size }) { it > before }
            eventually({ session.vaultList.value["v1"] != null }) { it == (list == both) }
        }
        // Resumed from the cursor, with no snapshot to carry it.
        assertEquals(listOf(null, "c0", "c0"), agent.streamCursors.toList())
        assertEquals(1, agent.calls.count { it == "GET /v0/bootstrap/desktop" })
    }

    @Test
    fun whatThePhoneKeptOfALostVaultGoesAndItsOpenFolderEmptiesUntilItIsBack(): Unit = runBlocking {
        val session = open()
        for (id in listOf("v1", "v12")) {
            agent.resources["/v0/vaults/$id/items?sort=name&limit=500"] = folder(id, "$id.txt")
            File(staged, com.slopus.happy.vaults.VaultDownloads.staged(id, "e-$id", 1)).mkdirs()
        }
        val lost = session.vaults.folder(scope, "v1", null).also { it.start() }
        val other = session.vaults.folder(scope, "v12", null).also { it.start() }
        eventually({ kept("v1").exists() && kept("v12").exists() }) { it }
        eventually({ session.mentionPlaces.places.value.vaults.size }) { it == 2 }
        val quiet = sent.size

        agent.resources["/v0/vaults"] = one
        statuses["/v0/vaults/v1/items?sort=name&limit=500"] = 403
        agent.frames.send(Wire.frame("c1", "policies.changed", buildJsonObject {}))
        eventually({ lost.state.value.entries.size to kept("v1").exists() }) { it == (0 to false) }
        eventually({ session.mentionPlaces.places.value.vaults.map { it.id } }) { it == listOf("v12") }
        assertFalse(lost.state.value.loaded)
        assertEquals(1, other.state.value.entries.size)
        assertTrue(kept("v12").exists())
        assertEquals(listOf("vault-v12-e-v12-1"), staged.list()?.toList())
        assertTrue("whether it has vaults is still known", dir.list().orEmpty().any { "vaultsapiavailable" in it })
        // Its place in the sidebar is the server's to keep: nothing is sent.
        assertEquals(emptyList<String>(), sent.drop(quiet).filter { "sidebar" in it })

        agent.resources["/v0/vaults"] = both
        statuses.clear()
        agent.frames.send(Wire.frame("c2", "policies.changed", buildJsonObject {}))
        eventually({ lost.state.value.entries.map { it.name } }) { it == listOf("v1.txt") }
        eventually({ kept("v1").exists() }) { it }
    }

    @Test
    fun aRenameWaitingForALostVaultIsKeptAsFailedAndGoesWhenItIsBack(): Unit = runBlocking {
        dir.mkdirs()
        FileIntentStorage(File(dir, "catalog.intents.json")).save(
            listOf(Intent("m-rename", Intent.RENAME, "v1", buildJsonObject { put("kind", "surface"); put("title", "Handbook") }, createdAt = 1)),
        )
        agent.resources["/v0/vaults"] = one
        for (status in listOf(403, 404)) {
            statuses["/v0/vaults/v1"] = status
            val session = cloud()
            connect()
            eventually({ session.intents.pending.value.map { it.held } }) { it == listOf(IntentRefusal.FORBIDDEN) }
            eventually({ session.notice.value }) { it == IntentRefusal.FORBIDDEN }
            assertEquals("not asked again and again", 1, agent.calls.count { it == "PATCH /v0/vaults/v1" })
            // On the disk too, through a restart.
            assertEquals(listOf("m-rename"), FileIntentStorage(File(dir, "catalog.intents.json")).load().map { it.id })
            if (status == 403) {
                scope.coroutineContext[kotlinx.coroutines.Job]!!.children.forEach { it.cancel() }
                val storage = FileIntentStorage(File(dir, "catalog.intents.json"))
                storage.save(storage.load().map { it.copy(held = null) })
                agent.calls.clear()
                agent.frames = kotlinx.coroutines.channels.Channel(kotlinx.coroutines.channels.Channel.UNLIMITED)
                continue
            }
            statuses.clear()
            agent.resources["/v0/vaults"] = both
            agent.frames.send(Wire.frame("c1", "member.updated", buildJsonObject {}))
            eventually({ sent.filter { it.startsWith("PATCH /v0/vaults/v1 ") } }) { it.size == 1 && "Handbook" in it.single() }
            eventually({ session.intents.pending.value }) { it.isEmpty() }
        }
    }

    /** Before the server is heard from, what the phone holds stands: opening Files offline empties nothing. */
    @Test
    fun askingForTheVaultsOfflineKeepsTheOnesHeld(): Unit = runBlocking {
        dir.mkdirs()
        File(dir, "catalog.json").writeText(AgentClient.json.encodeToString(AgentCatalog.serializer(), AgentCatalog(loaded = true).withVaults(listOf(Wire.vault("v1", "Files")))))
        kept("v1").writeText("{}")
        active.value = false
        val session = cloud()
        eventually({ session.vaultList.value["v1"] != null }) { it }
        session.refreshVaults()
        assertEquals("Files", session.vaultList.value["v1"]?.name)
        assertTrue(kept("v1").exists())
    }

    // A local daemon

    @Test
    fun aLocalDaemonsPoliciesAndMembersReadNothingAgain(): Unit = runBlocking {
        agent.bootstrap = bootstrap("vaultsApi" to true)
        val session = local()
        connect()
        eventually({ session.vaultList.value.vaults.map { it.id } }) { it == listOf("v1") }
        kotlinx.coroutines.delay(400)
        val before = agent.calls.count { "bootstrap" in it || "surfaces" in it || "vaults" in it }
        agent.frames.send(Wire.frame("c1", "policies.changed", buildJsonObject {}))
        agent.frames.send(Wire.frame("c2", "member.updated", buildJsonObject {}))
        eventually({ session.catalog.value.cursor }) { it == "c2" }
        kotlinx.coroutines.delay(600)
        assertEquals(before, agent.calls.count { "bootstrap" in it || "surfaces" in it || "vaults" in it })
    }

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
