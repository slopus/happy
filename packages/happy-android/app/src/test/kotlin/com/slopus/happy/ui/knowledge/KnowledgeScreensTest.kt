package com.slopus.happy.ui.knowledge

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentApiException

import com.slopus.happy.agent.VaultAccess
import com.slopus.happy.handbook.HandbookItem
import com.slopus.happy.handbook.HandbookSection
import com.slopus.happy.handbook.HandbookText
import com.slopus.happy.handbook.HandbookTree
import com.slopus.happy.memory.MemoryEntityPage
import com.slopus.happy.memory.MemoryGraph
import com.slopus.happy.sidebar.SidebarItem
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.handbook.HandbookItemPage
import com.slopus.happy.ui.handbook.HandbookPageScreen
import com.slopus.happy.ui.handbook.HandbookScreen
import com.slopus.happy.ui.handbook.HandbookTags
import com.slopus.happy.ui.memory.MemoryEntityScreen
import com.slopus.happy.ui.memory.MemoryScreen
import com.slopus.happy.ui.memory.MemoryTags
import com.slopus.happy.ui.memory.MemoryView
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.vaults.FilesScreen
import com.slopus.happy.ui.vaults.FilesTags
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/** The Handbook, Memory and Files pages: what they show, in what order, and their sizes. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class KnowledgeScreensTest {
    @get:Rule val rule = createComposeRule()

    private val tree = HandbookTree.parse(
        Json.parseToJsonElement(
            """
            {"folders":[{"id":"f-eng","name":"Engineering","order":"a0"},{"id":"f-me","name":"Private","order":"a1","private":true}],
             "items":[
              {"id":"core","title":"Core rules","description":"Don't open PRs unless asked.","alwaysInContext":true,"order":"a0"},
              {"id":"sec","folderId":"f-eng","title":"Policies","description":"Default deny","security":true,"order":"a0"},
              {"id":"rel","folderId":"f-eng","title":"Releasing","description":"How we ship","order":"a1","pending":true},
              {"id":"mine","folderId":"f-me","title":"My checklist","order":"a0","private":true}
             ]}
            """,
        ).jsonObject,
    )!!

    @Test fun theHandbookReadsDownLooseThenCategoriesThenPrivate() {
        val opened = mutableListOf<String>()
        rule.setHappyContent { HandbookScreen(Live.Ready(tree, fresh = true), onBack = {}, onOpen = { opened += it.id }) }
        val loose = rule.node(HandbookTags.section("loose")).bounds
        val eng = rule.node(HandbookTags.section("f-eng")).bounds
        val mine = rule.node(HandbookTags.section("f-me")).bounds
        assertTrue(loose.top < eng.top && eng.top < mine.top)
        assertTrue("the search comes first", rule.node(HandbookTags.SEARCH).bounds.top < loose.top)
        rule.onNodeWithText("ENGINEERING").assertIsDisplayed()
        rule.onNodeWithText("PRIVATE").assertIsDisplayed()
        // A row is its title over its description, its flags as badges.
        val title = rule.onNodeWithText("Core rules", useUnmergedTree = true).bounds
        val description = rule.onNodeWithText("Don't open PRs unless asked.", useUnmergedTree = true).bounds
        assertTrue(title.bottom <= description.top)
        assertDp("rows start 16 in the card, 16 + 12 from the edge", 32, title.left)
        rule.node(HandbookTags.badge("core", "context")).assertIsDisplayed()
        rule.node(HandbookTags.badge("sec", "security")).assertIsDisplayed()
        rule.node(HandbookTags.row("rel")).performClick()
        assertEquals(listOf("rel"), opened)
    }

    @Test fun searchingKeepsMatchingPagesAndSaysWhenNoneDo() {
        rule.setHappyContent { HandbookScreen(Live.Ready(tree, fresh = true), onBack = {}, onOpen = {}) }
        rule.node(HandbookTags.SEARCH).performTextInput("ship")
        rule.node(HandbookTags.row("rel")).assertIsDisplayed()
        rule.node(HandbookTags.row("core")).assertDoesNotExist()
        rule.node(HandbookTags.section("f-me")).assertDoesNotExist()
        rule.node(HandbookTags.SEARCH).performTextInput("zzz")
        rule.onNodeWithText("No pages match “shipzzz”").assertIsDisplayed()
        assertTrue(HandbookSection.of(tree, "shipzzz").isEmpty())
    }

    private fun page(publishError: String? = null, pending: Boolean = true) =
        HandbookText(tree.item("rel")!!.copy(pending = pending, publishError = publishError), "# Releasing\n\nShip it.")

    @Test fun aPageAgentsFollowSaysNothingOfIt() {
        rule.setHappyContent { HandbookPageScreen("Releasing", Live.Ready(page(pending = false), fresh = true), onBack = {}) }
        rule.node(HandbookTags.BEHIND).assertDoesNotExist()
        // The page's Markdown is parsed off the main thread: its body is empty until that lands.
        rule.waitUntil(5_000) { rule.onAllNodesWithText("Ship it.", useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        rule.node(HandbookTags.BODY).assertIsDisplayed()
    }

    @Test fun aPageAgentsDoNotFollowYetSaysSoAndWhyWhenKnown() {
        var shown by mutableStateOf(page())
        rule.setHappyContent { HandbookPageScreen("Releasing", Live.Ready(shown, fresh = true), onBack = {}) }
        val note = "Agents don’t follow the latest text of this page yet."
        rule.onNodeWithText(note).assertIsDisplayed()
        shown = page(HandbookItem.CONTEXT_LIMIT)
        rule.onNodeWithText("$note The pages that are always in context are together over their size limit.").assertIsDisplayed()
        shown = page(HandbookItem.SECURITY_LIMIT)
        rule.onNodeWithText("$note The security documents are together over their size limit.").assertIsDisplayed()
        shown = page("a_new_limit")
        rule.onNodeWithText(note).assertIsDisplayed()
    }

    @Test fun aPageReadsItsLatestTextWhereAgentsDoNotFollowIt() {
        val asked = mutableListOf<String>()
        var pending by mutableStateOf(true)
        fun answer(path: String) = Json.parseToJsonElement(
            """{"item":{"id":"rel","title":"Releasing","draftSeq":12,"pending":$pending},"markdown":"${if ("seq=" in path) "The latest." else "What agents follow."}"}""",
        ).jsonObject
        val source = { KnowledgeSource(get = { asked += it; answer(it) }) }
        var from by mutableStateOf(source())
        rule.setHappyContent { HandbookItemPage(from, "rel", "Releasing", onBack = {}) }
        rule.waitUntil(5_000) { rule.onAllNodesWithText("The latest.", useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        assertEquals(listOf("/v0/handbook/rel", "/v0/handbook/rel?seq=12"), asked)
        asked.clear()
        pending = false
        from = source()
        rule.waitUntil(5_000) { rule.onAllNodesWithText("What agents follow.", useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        assertEquals(listOf("/v0/handbook/rel"), asked)
    }

    @Test fun aHandbookTheServerDoesNotKeepSaysSo() {
        rule.setHappyContent { HandbookScreen(Live.Failed(AgentApiException(404, null, null)), onBack = {}, onOpen = {}) }
        rule.onNodeWithText("No handbook here").assertIsDisplayed()
    }

    private val graph = MemoryGraph.parse(
        Json.parseToJsonElement(
            """
            {"entities":[
              {"id":"class:person","baseType":"class","name":"Person","classes":[],"types":[]},
              {"id":"class:company","baseType":"class","name":"Company","classes":[],"types":[]},
              {"id":"p1","name":"Ana","classes":["class:person"],"types":["Person"],"updatedAt":1700000000000},
              {"id":"c1","name":"Acme","classes":["class:company"],"types":["Company"],"updatedAt":1700000000000}
            ],
            "classes":[
              {"id":"class:person","name":"Person","description":"Someone we know","fields":[
                {"predicateId":"crm:email","name":"crm/email","valueType":"text"},
                {"predicateId":"org:works_at","name":"org/works_at","valueType":"entity"}]},
              {"id":"class:company","name":"Company","description":"","fields":[]}
            ],
            "predicates":[],
            "assertions":[
              {"id":"1","subjectId":"p1","predicateId":"core:class","objectId":"class:person","assertedAt":1},
              {"id":"2","subjectId":"c1","predicateId":"core:class","objectId":"class:company","assertedAt":1},
              {"id":"3","subjectId":"p1","predicateId":"org:works_at","objectId":"c1","assertedAt":1},
              {"id":"4","subjectId":"p1","predicateId":"crm:email","value":"ana@acme.dev","assertedAt":1}
            ],"truncated":false}
            """,
        ).jsonObject,
    )!!

    @Test fun theTableHasAColumnPerFieldAndLinksAsChips() {
        val opened = mutableListOf<String>()
        rule.setHappyContent { MemoryScreen(Live.Ready(graph, fresh = true), onBack = {}, onOpen = { opened += it.id }, initialView = MemoryView.Table) }
        rule.node(MemoryTags.VIEWS).assertIsDisplayed()
        // As many companies as people, so the table opens on Company, first by name.
        rule.node(MemoryTags.record("c1")).assertIsDisplayed()
        rule.node(MemoryTags.classChip("class:person")).performClick()
        rule.onNodeWithText("EMAIL").assertIsDisplayed()
        rule.onNodeWithText("ana@acme.dev").assertIsDisplayed()
        // The link is a chip of the company, which opens it; the row opens the person.
        rule.onNodeWithText("Acme").performClick()
        rule.node(MemoryTags.record("p1")).performClick()
        assertEquals(listOf("c1", "p1"), opened)
    }

    @Test fun theGraphShowsItsClassesAndAFitButton() {
        rule.setHappyContent { MemoryScreen(Live.Ready(graph, fresh = true), onBack = {}, onOpen = {}) }
        rule.waitUntil(5_000) { runCatching { rule.node(MemoryTags.GRAPH).assertExists() }.isSuccess }
        rule.node(MemoryTags.LEGEND).assertIsDisplayed()
        rule.node(MemoryTags.FIT).assertIsDisplayed()
        rule.node(MemoryTags.FIT).bounds.let { assertDp("the fit button is 40", 40, it.right - it.left) }
    }

    @Test fun anEntityShowsItsCardLinksAndHistory() {
        val page = MemoryEntityPage.parse(
            Json.parseToJsonElement(
                """
                {"entity":{"id":"p1","name":"Ana","classes":["class:person"],"types":["Person"]},
                 "assertions":[{"id":"3","subjectId":"p1","predicateId":"org:works_at","objectId":"c1","assertedAt":1},
                   {"id":"9","subjectId":"p1","predicateId":"core:role","value":"CTO","assertedAt":1,"retractedAt":2,"evidence":"LinkedIn"}],
                 "incoming":[],"related":[{"id":"c1","name":"Acme","classes":["class:company"]}],
                 "predicates":[{"id":"org:works_at","name":"org/works_at","valueType":"entity"}],
                 "ui":{"genuiRender":1,"fallback":"Ana","root":"t","elements":{"t":{"type":"text","props":{"spans":[{"text":"Card of Ana"}]}}}}}
                """,
            ).jsonObject,
        )!!
        rule.setHappyContent { MemoryEntityScreen("Ana", Live.Ready(page, fresh = true), onBack = {}, onOpen = {}) }
        rule.onNodeWithText("Card of Ana").assertIsDisplayed()
        rule.node(MemoryTags.LINKS).assertIsDisplayed()
        // The link shows under Links, and its assertion again under History.
        assertEquals(2, rule.onAllNodesWithText("Works at").fetchSemanticsNodes().size)
        rule.node(MemoryTags.HISTORY).assertExists()
        rule.onNodeWithText("Evidence: LinkedIn").assertExists()
    }

    @Test fun memoryNotInstalledSaysItIsUnavailable() {
        rule.setHappyContent { MemoryScreen(Live.Failed(AgentApiException(403, "feature_not_installed", null)), onBack = {}, onOpen = {}) }
        rule.onNodeWithText("Memory isn’t available").assertIsDisplayed()
    }

    @Test fun filesListsEveryVaultWithWhatTheReaderMayDo() {
        val opened = mutableListOf<String>()
        val vaults = listOf(
            com.slopus.happy.agent.Vault("v1", "Design"),
            com.slopus.happy.agent.Vault("v2", "Finance", access = VaultAccess.Read),
            com.slopus.happy.agent.Vault("v3", "Legal", access = VaultAccess.None),
        )
        rule.setHappyContent { FilesScreen(vaults, onBack = {}, onOpen = { opened += it.id }) }
        rule.onNodeWithText("View only").assertIsDisplayed()
        rule.onNodeWithText("No access").assertIsDisplayed()
        assertTrue(rule.node(FilesTags.vault("v1")).bounds.top < rule.node(FilesTags.vault("v2")).bounds.top)
        rule.node(FilesTags.vault("v1")).bounds.let { assertTrue("a row is at least 56", it.bottom - it.top >= 55.dp) }
        rule.node(FilesTags.vault("v2")).performClick()
        assertEquals(listOf("v2"), opened)
    }

    @Test fun theSidebarNamesTheThreePages() {
        assertEquals("nav:handbook", SidebarItem.read("nav:handbook"))
        assertEquals("nav:memory", SidebarItem.read("nav:memory"))
        assertEquals("nav:files", SidebarItem.read("nav:files"))
    }

    private val Int.dp get() = androidx.compose.ui.unit.Dp(this.toFloat())
}
