package com.slopus.happy.ui.policies

import android.content.ClipboardManager
import android.content.Context
import android.graphics.Bitmap
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasAnyDescendant
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.navigation.NavHostController
import androidx.navigation.compose.rememberNavController
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.plugins.CustomPlugin
import com.slopus.happy.plugins.InstallationStatus
import com.slopus.happy.plugins.PluginInstallation
import com.slopus.happy.plugins.PluginsSnapshot
import com.slopus.happy.plugins.PluginsState
import com.slopus.happy.policies.PolicyList
import com.slopus.happy.policies.PolicyServer
import com.slopus.happy.policies.SampleServer
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.RetainedNavHost
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.components.GlassSpec
import com.slopus.happy.ui.isOnActivePage
import com.slopus.happy.ui.knowledge.KnowledgeSource
import com.slopus.happy.ui.knowledge.PASSING_RETRY_MS
import com.slopus.happy.ui.node
import com.slopus.happy.ui.plugins.PluginScreen
import com.slopus.happy.ui.plugins.PluginsScreen
import com.slopus.happy.ui.plugins.PluginsTags
import com.slopus.happy.ui.plugins.StoreFixtures
import com.slopus.happy.ui.plugins.StoreTab
import com.slopus.happy.ui.rememberNavMotion
import com.slopus.happy.ui.setHappyContent
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * The policy pages over [PolicyServer]: descriptions first and JSON only
 * when asked for, the server's answers for a plugin's tool, and what each
 * page says when it can't show them. Writes its pictures with HAPPY_SHOTS_DIR.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PolicyScreensTest {
    @get:Rule val rule = createComposeRule()

    private val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 4)
    private lateinit var nav: NavHostController

    private fun show(server: PolicyServer, start: Any, dark: Boolean = false) = show(server::get, start, dark)

    private fun show(get: (String) -> JsonObject, start: Any, dark: Boolean = false) {
        val source = KnowledgeSource(get = { get(it) }, events = events, people = MutableStateFlow(PolicyServer.people))
        rule.setHappyContent(dark) {
            nav = rememberNavController()
            RetainedNavHost(nav, start, rememberNavMotion()) { policyRoutes(nav) { source } }
        }
        settle()
    }

    /** Each read is parsed off the main thread. */
    private fun settle() {
        repeat(4) {
            rule.mainClock.advanceTimeBy(500)
            rule.waitForIdle()
            Thread.sleep(40)
        }
        rule.waitForIdle()
    }

    private fun text(words: String) = rule.onNode(hasText(words) and isOnActivePage, useUnmergedTree = true)
    private fun count(tag: String) = rule.onAllNodes(hasTestTag(tag) and isOnActivePage, useUnmergedTree = true)
    private fun row(tag: String) = rule.onNode(hasTestTag(tag) and isOnActivePage)
    private fun marked(policy: String, mark: String) = rule.onAllNodes(hasTestTag(mark) and hasAnyAncestor(hasTestTag(PolicyTags.policy(policy))) and isOnActivePage, useUnmergedTree = true)
    private fun event(type: String) = AgentEvent(null, type, JsonObject(emptyMap()))

    private fun save(name: String) {
        val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File) ?: return
        dir.mkdirs()
        settle()
        File(dir, "$name.png").outputStream().use { rule.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test
    fun policiesAreDescriptionsGroupedByCategoryWithSmallMarks() {
        show(PolicyServer(), PoliciesRoute("c"))
        val headings = listOf("COMPUTERS", "REPOSITORIES", "PLUGINS", "TELEPORT", "IGNORED").map { text(it).bounds.top }
        assertEquals(headings.sorted(), headings)
        row(PolicyTags.policy("p-merge")).assertTextContains("Agents never merge pull requests.")
        assertDp("the settings card's measure", 379.dp, row(PolicyTags.policy("p-merge")).bounds.width)
        marked("p-merge", PolicyTags.DENY).assertCountEquals(1)
        marked("p-merge", PolicyTags.OFF).assertCountEquals(0)
        marked("p-push", PolicyTags.OFF).assertCountEquals(1)
        marked("p-plugins", PolicyTags.DENY).assertCountEquals(0)
        // Ignored ones say why, one without words included.
        row(PolicyTags.policy("p-gpu")).assertTextContains("The rules are not valid: unknown field `gpus`")
        row(PolicyTags.policy("p-broken")).performScrollTo().assertTextContains("No description")
        // No JSON, and no way to it, on the list.
        rule.onAllNodes(hasText("\"mode\"", substring = true), useUnmergedTree = true).assertCountEquals(0)
        count(PolicyTags.JSON_TOGGLE).assertCountEquals(0)
    }

    @Test
    fun aPolicyKeepsItsJsonClosedUntilAskedAndCopiesItWhole() {
        show(PolicyServer(), PoliciesRoute("c"))
        row(PolicyTags.policy("p-merge")).performScrollTo().performClick()
        settle()
        row(PolicyTags.DESCRIPTION).assertTextContains("Agents never merge pull requests.")
        text("Plugins").assertExists()
        row(PolicyTags.STATE).assertTextContains("On")
        row(PolicyTags.CHANGED).assertTextContains("Steve, through an agent · Dec", substring = true)
        count(PolicyTags.JSON).assertCountEquals(0)
        row(PolicyTags.JSON_TOGGLE).assertTextContains("Show JSON").performClick()
        settle()
        val shown = rule.node(PolicyTags.JSON).fetchSemanticsNode().config[androidx.compose.ui.semantics.SemanticsProperties.Text].single().text
        assertEquals(PolicyServer.DOCUMENT, Json.parseToJsonElement(shown).toString())
        row(PolicyTags.COPY).performScrollTo().performClick()
        rule.waitForIdle()
        val clipboard = ApplicationProvider.getApplicationContext<Context>().getSystemService(ClipboardManager::class.java)
        assertEquals(shown, clipboard.primaryClip!!.getItemAt(0).text.toString())
        // Scrolled to the page's top, so the toggle isn't under the bar.
        row(PolicyTags.DESCRIPTION).performScrollTo()
        row(PolicyTags.JSON_TOGGLE).assertTextContains("Hide JSON").performClick()
        settle()
        count(PolicyTags.JSON).assertCountEquals(0)
    }

    @Test
    fun anUnknownCategoryAndAnIgnoredPolicyHaveTheirPages() {
        show(PolicyServer(), PolicyRoute("c", "p-teleport"))
        text("teleport").assertExists()
        row(PolicyTags.CHANGED).assertTextContains("The server ·", substring = true)
        rule.runOnUiThread { nav.navigate(PolicyRoute("c", "p-gpu")) }
        settle()
        row(PolicyTags.STATE).assertTextContains("Ignored")
        row(PolicyTags.REASON).assertTextContains("The rules are not valid: unknown field `gpus`")
        count(PolicyTags.JSON_TOGGLE).assertCountEquals(1)
        rule.runOnUiThread { nav.navigate(PolicyRoute("c", "p-broken")) }
        settle()
        count(PolicyTags.JSON_TOGGLE).assertCountEquals(0)
        rule.runOnUiThread { nav.navigate(PolicyRoute("c", "p-deleted")) }
        settle()
        row(PolicyTags.STATE).assertTextContains("This policy is no longer there.")
    }

    @Test
    fun anOlderServerShowsDescriptionsWithNoJsonAndNoToolCheck() {
        val server = PolicyServer(older = true)
        show(server, PluginPoliciesRoute("c", "i-github", "GitHub"))
        text("GITHUB").assertExists()
        count(PolicyTags.policy("p-merge")).assertCountEquals(1)
        count(PolicyTags.SEARCH).assertCountEquals(0)
        count(PolicyTags.tool("merge_pull_request")).assertCountEquals(0)
        assertFalse("it is never asked what it can't answer", server.asked.any { "applicable" in it })
        row(PolicyTags.policy("p-merge")).performClick()
        settle()
        row(PolicyTags.DESCRIPTION).assertTextContains("Agents never merge pull requests.")
        text("Plugins").assertExists()
        count(PolicyTags.JSON_TOGGLE).assertCountEquals(0)
    }

    @Test
    fun aPluginsToolIsFoundAndItsOutcomesComeFirst() {
        val server = PolicyServer()
        show(server, PluginPoliciesRoute("c", "i-github", "GitHub"))
        assertDp("the first card starts where every page's does", 64.dp + GlassSpec.feather + 16.dp + 20.dp + 8.dp, row(PolicyTags.SEARCH).bounds.top - 8.dp)
        text("GITHUB · ACME · CHECK A TOOL").assertExists()
        rule.node(PolicyTags.LIST).performScrollToNode(hasTestTag(PolicyTags.tool("beam_up")))
        // A class this app doesn't know is the server's word.
        row(PolicyTags.tool("beam_up")).assertTextContains("teleport")
        rule.node(PolicyTags.LIST).performScrollToNode(hasTestTag(PolicyTags.SEARCH))
        rule.node(PolicyTags.SEARCH_FIELD).performTextInput("Merge pull")
        settle()
        count(PolicyTags.tool("create_issue")).assertCountEquals(0)
        // What it finds stays over the policies.
        assertTrue(row(PolicyTags.tool("merge_pull_request")).bounds.bottom < text("POLICIES THAT APPLY").bounds.top)
        assertTrue(text("POLICIES THAT APPLY").bounds.top < row(PolicyTags.policy("p-plugins")).bounds.top)
        row(PolicyTags.policy("p-hours")).assertTextContains("Checks each call")
        row(PolicyTags.policy("p-merge")).assertTextContains("Not about your agents")
        row(PolicyTags.tool("merge_pull_request")).assertTextContains("Destructive").performClick()
        settle()
        row(PolicyTags.outcome("agents")).assertTextContains("Your agents").assertTextContains("Denied")
        row(PolicyTags.outcome("chief_of_staff")).assertTextContains("Decided on use")
        row(PolicyTags.outcome("visitors")).assertTextContains("postponed")
        assertTrue(row(PolicyTags.outcome("visitors")).bounds.bottom < row(PolicyTags.policy("p-plugins")).bounds.top)
        // A change to the policies is read at once.
        server.merge = "allowed"
        events.tryEmit(event("policies.changed"))
        settle()
        row(PolicyTags.outcome("agents")).assertTextContains("Allowed")
        row(PolicyTags.policy("p-merge")).performScrollTo().performClick()
        settle()
        count(PolicyTags.JSON).assertCountEquals(0)
        count(PolicyTags.JSON_TOGGLE).assertCountEquals(1)
    }

    @Test
    fun aSearchThatFindsNothingSaysSo() {
        show(PolicyServer(), PluginPoliciesRoute("c", "i-github", "GitHub"))
        rule.node(PolicyTags.SEARCH_FIELD).performTextInput("zebra")
        settle()
        assertTrue(text("No tools match “zebra”.").bounds.bottom < row(PolicyTags.policy("p-plugins")).bounds.top)
        assertTrue("merge_pull_request".foundBy(" pull  merge "))
        assertTrue("merge_pull_request".foundBy("merge_pull"))
        assertFalse("merge_pull_request".foundBy("merge issue"))
    }

    @Test
    fun aHiddenPluginIsNotThere() {
        show(PolicyServer(), PluginPoliciesRoute("c", "i-hidden", "GitHub"))
        row(PolicyTags.STATE).assertTextContains("This plugin isn't available to you.")
    }

    @Test
    fun aToolItDoesntKnowIsNotThere() {
        show(PolicyServer(), ToolPoliciesRoute("c", "i-github", "nope"))
        row(PolicyTags.STATE).assertTextContains("This tool isn't available to you.")
    }

    @Test
    fun aPluginThatCantListItsToolsSaysSoAndIsAskedAgainByItself() {
        val server = PolicyServer()
        server.toolsDown = true
        show(server, ToolPoliciesRoute("c", "i-github", "merge_pull_request"))
        row(PolicyTags.STATE).assertTextContains("Can't list this plugin's tools right now. This page tries again by itself.")
        val asked = server.asked.size
        rule.mainClock.advanceTimeBy(PASSING_RETRY_MS)
        settle()
        assertTrue("it asks again", server.asked.size > asked)
        server.toolsDown = false
        rule.mainClock.advanceTimeBy(PASSING_RETRY_MS)
        settle()
        row(PolicyTags.outcome("agents")).assertTextContains("Denied")
        val answered = server.asked.size
        rule.mainClock.advanceTimeBy(PASSING_RETRY_MS * 3)
        settle()
        assertEquals("answered, it stops asking", answered, server.asked.size)
    }

    @Test
    fun aCustomPluginsPoliciesAndACallNoPolicyAllows() {
        show(PolicyServer(), PluginPoliciesRoute("c", "i-custom", "Office lights"))
        count(PolicyTags.policy("p-plugins")).assertCountEquals(1)
        count(PolicyTags.SEARCH).assertCountEquals(0)
        assertTrue(text("There are no tools to check right now.").bounds.bottom < row(PolicyTags.policy("p-plugins")).bounds.top)
        rule.runOnUiThread { nav.navigate(ToolPoliciesRoute("c", "i-custom", "wipe")) }
        settle()
        row(PolicyTags.outcome("agents")).assertTextContains("Denied").assertTextContains("No policy allows `plugin.call`.")
        text("No policies apply to this tool.").assertExists()
    }

    @Test
    fun aRealServersPoliciesShowWithALongReasonCutInTheListAndWholeOnItsPage() {
        show(SampleServer()::get, PoliciesRoute("c"))
        val real = PolicyList.of(SampleServer.read("list"))!!
        for (policy in real.policies) count(PolicyTags.policy(policy.id)).assertCountEquals(1)
        text("TASKS AND BOTS").assertExists()
        val ignored = real.ignored.single()
        val cut = row(PolicyTags.policy(ignored.id)).performScrollTo().bounds
        assertTrue("two lines of the reason at most, not ${cut.height}", cut.height < 100.dp)
        row(PolicyTags.policy(ignored.id)).performClick()
        settle()
        val whole = row(PolicyTags.REASON).assertTextContains(ignored.ignored!!).bounds
        assertTrue("the whole reason, ${whole.height}", whole.height > 200.dp)
    }

    @Test
    fun aRealServersOutcomesAreItsOwnWords() {
        show(SampleServer("owner")::get, PluginPoliciesRoute("c", SampleServer.INSTALLATION, "Forge"))
        rule.node(PolicyTags.LIST).performScrollToNode(hasTestTag(PolicyTags.tool("merge_pull_request")))
        row(PolicyTags.tool("merge_pull_request")).performClick()
        settle()
        row(PolicyTags.outcome("agents")).assertTextContains("Your agents").assertTextContains("Denied").assertTextContains("Ask an owner to merge.")
        row(PolicyTags.outcome("chief_of_staff")).assertTextContains("Chief of Staff, in your own conversation").assertTextContains("Allowed")
    }

    @Test
    fun aPluginMadeOnTheServerHasPoliciesByItsInstallationAndAFeatureHasNone() {
        val lights = CustomPlugin("lights", "i-custom", "Office lights", "Turns the lights on and off.", null, own = true)
        val feature = StoreFixtures.snapshot().plugins.first().copy(key = "handbook", id = "handbook", name = "Handbook", feature = true)
        val has = PluginInstallation("handbook", "handbook", "Handbook", 1, null, InstallationStatus.Active, null, null, available = true, feature = true)
        val snapshot = PluginsSnapshot(listOf(feature), listOf(has), canManage = true, custom = listOf(lights))
        val opened = mutableListOf<String>()
        var page by mutableStateOf<String?>(null)
        rule.setHappyContent {
            when (val key = page) {
                null -> PluginsScreen(PluginsState.Loaded(snapshot), { page = it }, {}, {})
                else -> PluginScreen(PluginsState.Loaded(snapshot), key, {}, {}, onPolicies = { opened += it.id }, onCustomPolicies = { opened += it.installationId })
            }
        }
        rule.node(PluginsTags.tab(StoreTab.Team)).performClick()
        rule.node(PluginsTags.available(lights.key)).performClick()
        rule.waitForIdle()
        rule.onNode(hasText("Turns the lights on and off.")).assertExists()
        rule.onNode(hasText("Just for you. Only your agents use it.")).assertExists()
        rule.node(PolicyTags.entry("i-custom")).performClick()
        assertEquals(listOf("i-custom"), opened)
        page = "handbook"
        rule.waitForIdle()
        rule.onAllNodes(hasTestTag(PolicyTags.entry("handbook"))).assertCountEquals(0)
    }

    @Test
    fun noPermissionNoPoliciesAndNoNetworkAreSaidApart() {
        val server = PolicyServer()
        server.refusals["/v0/policies"] = 403
        show(server, PoliciesRoute("c"))
        row(PolicyTags.STATE).assertTextContains("You don't have permission to see policies.")
        server.refusals["/v0/policies"] = 404
        events.tryEmit(event(AgentEvent.HELLO))
        settle()
        row(PolicyTags.STATE).assertTextContains("This server doesn't have policies.")
        server.refusals["/v0/policies"] = 500
        events.tryEmit(event(AgentEvent.HELLO))
        settle()
        count(PolicyTags.STATE).assertCountEquals(1)
        // Read again on its own once it answers; nothing to press.
        server.refusals.clear()
        events.tryEmit(event(AgentEvent.HELLO))
        settle()
        count(PolicyTags.policy("p-merge")).assertCountEquals(1)
        // A read that fails later keeps what is shown.
        server.offline = true
        events.tryEmit(event("policies.changed"))
        settle()
        count(PolicyTags.policy("p-merge")).assertCountEquals(1)
    }

    @Test
    fun withoutCategoryNamesTheListStillShows() {
        val server = PolicyServer()
        server.refusals["/v0/policies/schema"] = 500
        show(server, PoliciesRoute("c"))
        text("COMPUTE").assertExists()
        count(PolicyTags.policy("p-teleport")).assertCountEquals(1)
    }

    @Test
    fun aPluginsPageOpensThePoliciesOfEachInstallation() {
        val opened = mutableListOf<String>()
        rule.setHappyContent {
            PluginScreen(PluginsState.Loaded(StoreFixtures.several()), "mcp", {}, {}, people = StoreFixtures.people, onPolicies = { opened += it.id })
        }
        for (id in listOf("i-mcp-1", "i-mcp-4")) row(PolicyTags.entry(id)).performScrollTo().performClick()
        assertEquals(listOf("i-mcp-1", "i-mcp-4"), opened)
        // Another member's own is only ever theirs.
        count(PolicyTags.entry("u-ada.0")).assertCountEquals(0)
    }

    @Test
    fun aPluginsPageHasNoPoliciesWhereTheServerHasNoneOrItIsntInstalled() {
        rule.setHappyContent { PluginScreen(PluginsState.Loaded(StoreFixtures.several()), "mcp", {}, {}) }
        rule.onAllNodes(hasAnyDescendant(hasText("Policies")) and hasTestTag(PolicyTags.entry("i-mcp-1")), useUnmergedTree = true).assertCountEquals(0)
    }

    private fun shots(suffix: String, dark: Boolean) {
        show(PolicyServer(), PoliciesRoute("c"), dark)
        save("1-policies-$suffix")
        row(PolicyTags.policy("p-merge")).performScrollTo().performClick()
        save("2-policy-$suffix")
        row(PolicyTags.JSON_TOGGLE).performClick()
        save("3-policy-json-$suffix")
        rule.runOnUiThread { nav.navigate(PluginPoliciesRoute("c", "i-github", "GitHub")) }
        save("4-plugin-$suffix")
        rule.runOnUiThread { nav.navigate(ToolPoliciesRoute("c", "i-github", "merge_pull_request")) }
        save("5-tool-$suffix")
    }

    @Test fun shotsLight() = shots("light", dark = false)

    @Test fun shotsDark() = shots("dark", dark = true)

    private fun sampleShots(suffix: String, dark: Boolean) {
        show(SampleServer()::get, PoliciesRoute("c"), dark)
        row(PolicyTags.policy("sampleignored00000000001")).performScrollTo()
        save("7-real-ignored-$suffix")
        row(PolicyTags.policy("sampleignored00000000001")).performClick()
        save("8-real-ignored-policy-$suffix")
        rule.runOnUiThread { nav.navigate(ToolPoliciesRoute("c", SampleServer.INSTALLATION, "merge_pull_request")) }
        save("9-real-tool-$suffix")
    }

    @Test fun sampleShotsLight() = sampleShots("light", dark = false)

    @Test fun sampleShotsDark() = sampleShots("dark", dark = true)

    private fun downShot(suffix: String, dark: Boolean) {
        show(PolicyServer().apply { toolsDown = true }, ToolPoliciesRoute("c", "i-github", "merge_pull_request"), dark)
        save("10-tools-unavailable-$suffix")
    }

    @Test fun downShotLight() = downShot("light", dark = false)

    @Test fun downShotDark() = downShot("dark", dark = true)

    private fun customShot(suffix: String, dark: Boolean) {
        val lights = CustomPlugin("lights", "i-custom", "Office lights", "Turns the lights in the office on and off, and says which are on.", null, own = false)
        rule.setHappyContent(dark) { PluginScreen(PluginsState.Loaded(StoreFixtures.snapshot().copy(custom = listOf(lights))), lights.key, {}, {}, onCustomPolicies = {}) }
        save("11-custom-plugin-$suffix")
    }

    @Test fun customShotLight() = customShot("light", dark = false)

    @Test fun customShotDark() = customShot("dark", dark = true)

    @Test
    fun aPluginsPoliciesComeAfterWhatAgentsCanDo() {
        rule.setHappyContent { PluginScreen(PluginsState.Loaded(StoreFixtures.snapshot()), "github", {}, {}, onPolicies = {}) }
        val tools = StoreFixtures.github.store!!.toolGroups
        val entry = row(PolicyTags.entry("i-github")).performScrollTo().bounds.top
        assertTrue(rule.node(PluginsTags.group(tools.last().id)).bounds.bottom <= entry)
        assertTrue(entry < text("About").bounds.top)
    }

    private fun entryShot(suffix: String, dark: Boolean) {
        rule.setHappyContent(dark) { PluginScreen(PluginsState.Loaded(StoreFixtures.snapshot()), "github", {}, {}, onPolicies = {}) }
        row(PolicyTags.entry("i-github")).performScrollTo()
        save("6-plugin-page-$suffix")
    }

    @Test fun entryShotLight() = entryShot("light", dark = false)

    @Test fun entryShotDark() = entryShot("dark", dark = true)
}
