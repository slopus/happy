package com.slopus.happy.ui.connection

import android.content.Context
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.AppGraph
import com.slopus.happy.agent.Wire
import com.slopus.happy.connection.AccessToken
import com.slopus.happy.connection.CloudAccount
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.OAuthCredential
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.connection.jwt
import com.slopus.happy.share.ShareTeam
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.HappyApp
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.node
import com.slopus.happy.ui.vaults.VaultFileRoute
import com.slopus.happy.ui.vaults.VaultFolderRoute
import com.slopus.happy.ui.vaults.VaultRoute
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.util.concurrent.CopyOnWriteArrayList

/**
 * Vaults in home's search on a Happy Cloud server, through the whole app:
 * the server is asked for `vault`, a vault, its folder and its file each open
 * and come back to the search as it was, and no Surface is named or asked for.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class HomeSearchVaultsTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val team = ShareTeam()
    private val calls = CopyOnWriteArrayList<String>()
    private val searches = CopyOnWriteArrayList<String>()
    private val server = object : Transport by team {
        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
            calls += "$method $path"
            return when (path.substringBefore('?')) {
                "/v0/health", "/v0/bootstrap/desktop" -> team.request(method, path, credential, body, headers, category)
                    .let { TransportResponse(it.status, it.headers, it.text.replace("\"messageWindow\":true", "\"messageWindow\":true,\"search\":true,\"searchV2\":true,\"vaults\":true,\"vaultsApi\":true").toByteArray()) }
                "/v0/vaults" -> ok(Wire.vaults(Wire.vault("v1", "Launch files")).toString())
                "/v0/search" -> {
                    searches += body!!.decodeToString()
                    ok(FOUND)
                }
                else -> team.request(method, path, credential, body, headers, category)
            }
        }
    }
    private val graph = AppGraph(
        ApplicationProvider.getApplicationContext<Context>(), "android/test", "http://127.0.0.1:9", SoftwareKeys(), databaseName = null,
        cloudHttp = phoneCloud(CopyOnWriteArrayList()), agentTransport = { if (it.oauth == null) offlineTransport else server },
    )
    private var nav: NavHostController? = null

    private fun ok(body: String) = TransportResponse(200, mapOf("content-type" to "application/json"), body.toByteArray())
    private fun waitFor(what: String, condition: () -> Boolean) = rule.waitUntil(what, 20_000) { rule.waitForIdle(); condition() }
    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
    private val destination get() = nav!!.currentBackStackEntry!!.destination

    /** Opens [key]'s result, reads where it went with [check], and comes back to search. */
    private fun opens(key: String, there: () -> Boolean, check: () -> Unit) {
        rule.node(AgentSearchTags.result(key)).performClick()
        waitFor("$key open", there)
        check()
        rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }
        waitFor("search again") { destination.hasRoute<HomeRoute>() && exists(AgentSearchTags.result(key)) }
        rule.node(AgentSearchTags.FIELD).assertTextContains("launch")
    }

    @Test
    fun aVaultItsFolderAndItsFileOpenFromSearchAndNoSurfaceIsAskedFor() {
        runBlocking {
            graph.agentConnections.addServer(
                tenantOrigin, OAuthCredential("happy-accounts", CloudAccount.CLIENT_ID, "${HappyCloud.api!!.value}/token", "kept-refresh", "${tenantOrigin.value}/", "sam"),
                AccessToken(jwt(tenantOrigin.value, tag = "sam"), System.currentTimeMillis() + 3_600_000), "Acme",
            ).id.let { assertTrue(graph.openSignedIn(it).await()) }
        }
        graph.setForeground(true)
        rule.setContent { HappyApp(graph, onNavigationReady = { nav = it }) }
        waitFor("home") { nav?.currentBackStackEntry?.destination?.hasRoute<HomeRoute>() == true && exists(AgentHomeTags.row("agent-launch")) }
        waitFor("the vaults read") { "GET /v0/vaults" in calls }
        rule.node(AgentHomeTags.SEARCH).performClick()
        rule.waitForIdle()
        rule.node(AgentSearchTags.FIELD).performTextInput("launch")
        waitFor("the results") { listOf("vault:v1", "vault:v2", "vault_folder:p1", "vault_file:f1").all { exists(AgentSearchTags.result(it)) } }

        val types = Json.parseToJsonElement(searches.last()).jsonObject.getValue("types").jsonArray.map { it.jsonPrimitive.content }
        assertTrue("$types", types.containsAll(listOf("vault", "vault_file", "vault_folder")) && "surface" !in types)
        assertTrue(rule.onAllNodes(hasText("Vault", substring = true), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty())
        assertEquals(0, rule.onAllNodes(hasText("surface", substring = true, ignoreCase = true), useUnmergedTree = true).fetchSemanticsNodes().size)

        // One the phone holds and one only the server found.
        for (id in listOf("v1", "v2")) opens("vault:$id", { destination.hasRoute<VaultRoute>() }) { assertEquals(id, nav!!.currentBackStackEntry!!.toRoute<VaultRoute>().vaultId) }
        opens("vault_folder:p1", { destination.hasRoute<VaultFolderRoute>() }) { assertEquals("p1", nav!!.currentBackStackEntry!!.toRoute<VaultFolderRoute>().folderId) }
        opens("vault_file:f1", { destination.hasRoute<VaultFileRoute>() }) { assertEquals("f1", nav!!.currentBackStackEntry!!.toRoute<VaultFileRoute>().itemId) }

        assertEquals(emptyList<String>(), calls.filter { "/v0/surfaces" in it })
    }

    private companion object {
        /** The second as a server that also answers older apps says it. */
        const val FOUND = """{"query":"launch","results":[
            {"type":"vault","key":"vault:v1","rank":1,"vaultId":"v1","name":"Launch files"},
            {"type":"surface","key":"surface:v2","rank":2,"surfaceId":"v2","vaultId":"v2","surfaceType":"vault","name":"Launch press"},
            {"type":"vault_folder","key":"vault_folder:p1","rank":3,"vaultId":"v1","folderId":"p1","name":"Launch week","path":"/Launch week","match":"name"},
            {"type":"vault_file","key":"vault_file:f1","rank":4,"vaultId":"v1","fileId":"f1","name":"Launch plan.md","path":"/Launch plan.md","kind":"file","match":"name"}],
            "truncated":false,"partial":false}"""
    }
}
