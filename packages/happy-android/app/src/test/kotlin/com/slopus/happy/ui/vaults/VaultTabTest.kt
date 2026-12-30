package com.slopus.happy.ui.vaults

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.height
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentFeedSection
import com.slopus.happy.agent.AgentLinkStatus
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.ConversationKind
import com.slopus.happy.agent.FakeAgent
import com.slopus.happy.agent.Vault
import com.slopus.happy.agent.VaultAccess
import com.slopus.happy.agent.VaultList
import com.slopus.happy.agent.Wire
import com.slopus.happy.auth.ExpoSecureStore
import com.slopus.happy.connection.AccessToken
import com.slopus.happy.connection.AgentConnections
import com.slopus.happy.connection.AgentOrigin
import com.slopus.happy.connection.OAuthCredential
import com.slopus.happy.sidebar.SidebarFixtureServer
import com.slopus.happy.sidebar.SidebarLayoutStore
import com.slopus.happy.sidebar.SidebarSpace
import com.slopus.happy.sidebar.SidebarWidget
import com.slopus.happy.sidebar.SidebarWidgetKind
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.connection.AgentHomeActions
import com.slopus.happy.ui.connection.AgentHomeScreen
import com.slopus.happy.ui.connection.EntityAvatarEdits
import com.slopus.happy.ui.connection.EntryEdits
import com.slopus.happy.ui.connection.HomeLayoutBlocks
import com.slopus.happy.ui.connection.LocalTeamPageOpener
import com.slopus.happy.ui.connection.rememberHomeLayout
import com.slopus.happy.ui.connection.sidebarEntryRows
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.home.AccountMenuEntry
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.spaces.SpaceEdits
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * A Happy Cloud vault as an ordinary sidebar item and tab: its row and what
 * holding it offers, its page over a cluster's `/v0/vaults` and that page's
 * menu. Written as pictures too when HAPPY_SHOTS_DIR is set.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class VaultTabTest {
    @get:Rule val rule = createComposeRule()

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val opened = ArrayList<Any>()
    private val vaults = VaultList(
        listOf(Vault("v1", "Design files"), Vault("v2", "Contracts", access = VaultAccess.Read), Vault("p1", "Policy")), loaded = true,
    )
    private val server by lazy {
        SidebarFixtureServer(emptyList()).apply {
            seed(listOf(SidebarSpace("home", "Home", listOf(SidebarWidget("w", SidebarWidgetKind.List, listOf("nav:files", "vault:v1"))), listOf("task:t1", "vault:v2", "vault:gone", "task:t2"))))
        }
    }
    private val feed = AgentFeed(
        loaded = true,
        rows = listOf(
            AgentFeedRow.Section(AgentFeedSection.Places),
            AgentFeedRow.Files,
            AgentFeedRow.Section(AgentFeedSection.Tasks),
            AgentFeedRow.Conversation("a-t1", "Fix the login redirect", ConversationKind.Task, 0, taskId = "t1", seed = "t1"),
            AgentFeedRow.Conversation("a-t2", "Ship the Android sidebar", ConversationKind.Task, 0, taskId = "t2", seed = "t2"),
        ),
    )

    @After fun tearDown() = scope.cancel()

    @Composable
    private fun Home(session: AgentSession? = null) {
        val here = rememberCoroutineScope()
        val store = remember { SidebarLayoutStore(server::call, server.events, here) }
        LaunchedEffect(store) { store.follow() }
        val list = rememberLazyListState()
        val entries = remember {
            session?.let {
                val edits = EntityAvatarEdits(here)
                EntryEdits(it, edits, SpaceEdits(com.slopus.happy.spaces.SpacesClient(it.client), here, edits) {}, "Edit")
            }
        }
        val blocks = remember { HomeLayoutBlocks.of(feed, entries = sidebarEntryRows(listOf("vault:v1", "vault:v2", "vault:gone"), emptyMap(), vaults, { null }, feed)) }
        CompositionLocalProvider(LocalTeamPageOpener provides { opened += it }) {
            AgentHomeScreen(
                "Acme", feed, AgentLinkStatus.Connected, AccountMenu(listOf(AccountMenuEntry("cloud", "Acme", agent = true, active = true))),
                AgentHomeActions({ opened += it }, {}, {}, {}, {}, {}, onOpenTeamPage = { opened += it }),
                listState = list,
                layout = rememberHomeLayout(store, true, list, blocks, separates = true).also { layout ->
                    layout?.entryActions = { key -> entries?.actions(key).orEmpty() }
                },
            )
        }
    }

    private fun shot(name: String) {
        val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File) ?: return
        dir.mkdirs()
        rule.waitForIdle()
        val main = rule.onAllNodes(isRoot()).fetchSemanticsNodes()[0].size
        val page = Bitmap.createBitmap(main.width, main.height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(page)
        // Each window's own view: under Robolectric a capture of a popup's root reads the activity's pixels.
        for (view in windows()) {
            val at = IntArray(2).also(view::getLocationOnScreen)
            canvas.save()
            canvas.translate(at[0].toFloat(), at[1].toFloat())
            view.draw(canvas)
            canvas.restore()
        }
        File(dir, "$name.png").outputStream().use { page.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    /** Every window's root view, bottom first. */
    @Suppress("UNCHECKED_CAST")
    private fun windows(): List<android.view.View> {
        val global = Class.forName("android.view.WindowManagerGlobal")
        val views = global.getDeclaredField("mViews").apply { isAccessible = true }.get(global.getMethod("getInstance").invoke(null)) as List<android.view.View>
        return views.filter { it.isShown && it.width > 0 }
    }

    @Test fun aVaultIsARowLikeAnyOtherAndOneThatIsNotThereIsNotDrawn() {
        rule.setHappyContent { Home() }
        rule.waitForIdle()
        shot("vault-row")
        assertDp("as tall as a task's", 48, rule.onNodeWithText("Design files").bounds.height)
    }

    @Test fun aTapOpensTheVaultsOwnTab() {
        rule.setHappyContent { Home() }
        rule.onNodeWithText("Design files").performClick()
        assertEquals(listOf<Any>("v1"), opened.map { (it as AgentFeedRow.Vault).id })
        rule.onNodeWithText("Contracts").assertExists()
    }

    private fun held(): AgentSession {
        val session = cluster(FakeAgent(Wire.bootstrap(capabilities = mapOf("vaults" to true, "vaultsApi" to true))))
        rule.waitUntil(10_000) { session.vaultList.value["v1"] != null && session.permissions.value.gated && session.permissions.value.canWrite }
        return session
    }

    /** One the person only reads: its Edit is greyed. */
    @Test fun aReadOnlyVaultsEditIsGreyed() {
        val session = held()
        rule.setHappyContent { Home(session) }
        rule.onNodeWithText("Contracts").performTouchInput { longClick() }
        rule.onNodeWithText("Pin").assertExists()
        rule.onNodeWithText("Edit").assertIsNotEnabled()
    }

    @Test fun holdingItOffersWhatAnyTabHasAndItsEdit() {
        val session = held()
        rule.setHappyContent { Home(session) }
        // The one the person writes in, which is pinned.
        rule.onNodeWithText("Design files").performTouchInput { longClick() }
        rule.waitForIdle()
        rule.onNodeWithText("Unpin").assertExists()
        rule.onNodeWithText("Edit").assertIsEnabled()
        rule.onNodeWithText("Leave").assertDoesNotExist()
        shot("vault-row-menu")
    }

    @Test fun darkRow() {
        rule.setHappyContent(dark = true) { Home() }
        shot("vault-row-dark")
    }

    /** A cluster's session holding the vaults, and what the design one's root has. */
    private fun cluster(agent: FakeAgent): AgentSession = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        agent.resources["/v0/vaults"] = Wire.vaults(Wire.vault("v1", "Design files"), Wire.vault("v2", "Contracts", access = "read"))
        fun entry(id: String, name: String, kind: String, size: Long? = null) = buildJsonObject {
            put("id", id); put("vaultId", "v1"); put("name", name); put("kind", kind); put("version", "01"); put("latestVersion", 1); put("updatedAt", 1_766_000_000_000)
            if (size != null) put("size", size)
        }
        val items = buildJsonObject {
            putJsonArray("items") {
                add(entry("f1", "Brand", "folder")); add(entry("f2", "Screens", "folder"))
                add(entry("e1", "Launch plan.md", "file", 4_210)); add(entry("e2", "Pricing.pdf", "file", 812_400)); add(entry("e3", "Roadmap.xlsx", "file", 48_900))
                add(entry("e4", "Launch.artifact", "artifact", 90_000))
            }
        }
        agent.resources["/v0/permissions"] = buildJsonObject {
            putJsonArray("granted") { add("content.write") }
            putJsonArray("permissions") { add(buildJsonObject { put("id", "content.write") }) }
        }
        agent.resources["/v0/vaults/v1/items?sort=name&limit=500"] = items
        agent.resources["/v0/vaults/v1/files/e4"] = buildJsonObject { put("file", entry("e4", "Launch.artifact", "artifact", 90_000)); put("path", "/Launch.artifact") }
        val secrets = context.getSharedPreferences(AgentConnections.SECRETS_PREFS, Context.MODE_PRIVATE).also { it.edit().clear().commit() }
        val registry = context.getSharedPreferences(AgentConnections.REGISTRY_PREFS, Context.MODE_PRIVATE).also { it.edit().clear().commit() }
        val connections = AgentConnections(ExpoSecureStore(secrets, SoftwareKeys(), keychainService = AgentConnections.KEYCHAIN_SERVICE), registry, makeTransport = { agent })
        val origin = AgentOrigin.parse("https://acme.happy-clusters.com")
        val credential = OAuthCredential("jwt", "happy", "https://acme.happy-clusters.com/refresh", "refresh-1", origin.value, userId = Wire.USER)
        val id = connections.addServer(origin, credential, AccessToken("access-1", null), fallbackName = "acme").id
        agent.frames.send(Wire.hello("c0"))
        AgentSession(id, connections, File(context.cacheDir, "vault-tab-${System.nanoTime()}/catalog.json"), MutableStateFlow(true), scope, { agent })
    }

    @Test fun aVaultsPageIsItsRootAndItsMenuHasNothingOfASurface() {
        val agent = FakeAgent(Wire.bootstrap(capabilities = mapOf("vaults" to true, "vaultsApi" to true)))
        val session = cluster(agent)
        rule.waitUntil(10_000) { session.vaultList.value["v1"] != null && session.permissions.value.gated }
        rule.setHappyContent { VaultFolderScreen(session, "v1", null, "Design files", {}, { opened += it }) }
        try {
            rule.waitUntil(10_000) { rule.onAllNodes(androidx.compose.ui.test.hasText("Launch plan.md")).fetchSemanticsNodes().isNotEmpty() }
        } catch (e: Throwable) {
            throw AssertionError("asked ${agent.calls}", e)
        }
        shot("vault-tab")
        rule.node(VaultFolderTags.MORE).performClick()
        rule.waitForIdle()
        rule.node(VaultFolderTags.EDIT).assertIsEnabled()
        for (gone in listOf("Leave", "Chat", "Nobody has joined")) rule.onNodeWithText(gone).assertDoesNotExist()
        shot("vault-tab-menu")
        assertEquals(emptyList<String>(), agent.calls.filter { "/v0/surfaces" in it })
    }

    /** A server may still mark one `policyVault`: no lock, no label, and its places and settings are the person's to change. */
    @Test fun oneMarkedThePolicyVaultIsAVaultLikeAnyOther() {
        val agent = FakeAgent(Wire.bootstrap(capabilities = mapOf("vaults" to true, "vaultsApi" to true)))
        val session = cluster(agent)
        val global = buildJsonObject { put("id", "g1"); put("vaultId", "p1"); put("name", "Global"); put("kind", "folder"); put("version", "01"); put("updatedAt", 1_766_000_000_000) }
        agent.resources["/v0/vaults"] = Wire.vaults(Wire.vault("p1", "Policy", policy = true), Wire.vault("v3", "Payroll", access = "none"))
        agent.resources["/v0/vaults/p1/items?sort=name&limit=500"] = buildJsonObject { putJsonArray("items") { add(global) } }
        runBlocking { session.refreshVaults() }
        rule.waitUntil(10_000) { session.vaultList.value["p1"] != null && session.permissions.value.gated && session.permissions.value.canWrite }
        assertEquals(listOf("Payroll" to true, "Policy" to false), session.vaultList.value.vaults.map { it.name to it.showsLock })
        var page by androidx.compose.runtime.mutableStateOf(false)
        rule.setHappyContent {
            if (page) VaultFolderScreen(session, "p1", null, "Policy", {}, { opened += it })
            else FilesScreen(session.vaultList.value.vaults, {}, {}, onEdit = {}, editable = { vaultEditable(it, writes = true) })
        }
        rule.onNodeWithText("Policy vault").assertDoesNotExist()
        rule.onNodeWithText("Policy").performTouchInput { longClick() }
        rule.onNodeWithText("Edit").assertIsEnabled()
        page = true
        rule.waitUntil(10_000) { rule.onAllNodes(androidx.compose.ui.test.hasText("Global")).fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithText("Global").performTouchInput { longClick() }
        rule.waitForIdle()
        for (offered in listOf("Rename", "Move", "Delete")) rule.onNodeWithText(offered, substring = true).assertExists()
        // The page anew, its menus closed.
        page = false
        rule.waitForIdle()
        page = true
        rule.waitUntil(10_000) { rule.onAllNodes(androidx.compose.ui.test.hasText("Global")).fetchSemanticsNodes().isNotEmpty() }
        rule.node(VaultFolderTags.MORE).performClick()
        rule.waitForIdle()
        rule.onNodeWithText(ApplicationProvider.getApplicationContext<Context>().getString(com.slopus.happy.R.string.vaults_settings)).assertExists()
    }

    /** One made while vaults had apps, its page and its menu: a file's, that nothing here opens. */
    @Test fun aFormerAppIsAFileToKeepNotToOpen() {
        val agent = FakeAgent(Wire.bootstrap(capabilities = mapOf("vaults" to true, "vaultsApi" to true)))
        val session = cluster(agent)
        rule.waitUntil(10_000) { session.vaultList.value["v1"] != null && session.permissions.value.gated }
        var page by androidx.compose.runtime.mutableStateOf(false)
        rule.setHappyContent {
            if (page) VaultFileScreen(session, "v1", "e4", null, "Launch.artifact", "", {}, { opened += it }) else VaultFolderScreen(session, "v1", null, "Design files", {}, { opened += it })
        }
        rule.waitUntil(10_000) { rule.onAllNodes(androidx.compose.ui.test.hasText("Launch.artifact")).fetchSemanticsNodes().isNotEmpty() }
        shot("former-app-row")
        rule.onNodeWithText("Launch.artifact").performClick()
        assertEquals(listOf<Any>(VaultFileRoute(session.connectionId, "v1", "e4", name = "Launch.artifact")), opened)
        page = true
        rule.waitUntil(10_000) { rule.onAllNodes(androidx.compose.ui.test.hasTestTag(VaultFileTags.OTHER)).fetchSemanticsNodes().isNotEmpty() }
        shot("former-app-page")
        rule.node(VaultFolderTags.MORE).performClick()
        rule.waitForIdle()
        for (offered in listOf("Rename", "Move", "Delete")) rule.onNodeWithText(offered, substring = true).assertExists()
        rule.onNodeWithText("Upload new version").assertDoesNotExist()
        rule.onAllNodes(androidx.compose.ui.test.hasText("App", substring = false)).fetchSemanticsNodes().let { assertEquals(0, it.size) }
        shot("former-app-menu")
        assertEquals(emptyList<String>(), agent.calls.filter { "/artifact/" in it || "/v0/surfaces" in it })
    }

    @Test fun anOpenPageInALostVaultIsNotAvailableWithWhatWasNotSaved() {
        val agent = FakeAgent(Wire.bootstrap(capabilities = mapOf("vaults" to true, "vaultsApi" to true)))
        val session = cluster(agent)
        rule.waitUntil(10_000) { session.vaultList.value["v1"] != null }
        rule.setHappyContent { VaultHeld(session, "v1", {}) { androidx.compose.material3.Text("A page inside") } }
        rule.onNodeWithText("A page inside").assertExists()
        // Its upload can't go: the fake has no upload route.
        session.vaults.uploads.add("v1", null, object : com.slopus.happy.vaults.VaultUploadSource {
            override val name = "Budget.xlsx"
            override val size = 3L
            override fun open() = java.io.ByteArrayInputStream(byteArrayOf(1, 2, 3))
        })
        agent.resources["/v0/vaults"] = Wire.vaults(Wire.vault("v2", "Contracts", access = "read"))
        runBlocking { agent.frames.send(Wire.frame("c1", "policies.changed", buildJsonObject {})) }
        rule.waitUntil(10_000) { rule.onAllNodes(androidx.compose.ui.test.hasTestTag(VaultPageTags.NOT_AVAILABLE)).fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithText("A page inside").assertDoesNotExist()
        rule.onNodeWithText("Budget.xlsx").assertExists()
        rule.onNodeWithText("You don't have permission to do that.").assertExists()
        shot("vault-lost")
        agent.resources["/v0/vaults"] = Wire.vaults(Wire.vault("v1", "Design files"))
        runBlocking { agent.frames.send(Wire.frame("c2", "policies.changed", buildJsonObject {})) }
        rule.waitUntil(10_000) { rule.onAllNodes(androidx.compose.ui.test.hasText("A page inside")).fetchSemanticsNodes().isNotEmpty() }
    }

    @Test fun filesOnlyListsTheVaultsAndEachOpensItsOwnTab() {
        rule.setHappyContent { FilesScreen(vaults.vaults, {}, { opened += it.id }, onEdit = {}) }
        shot("files-page")
        rule.onNodeWithText("Contracts").performClick()
        assertEquals(listOf<Any>("v2"), opened)
    }
}
