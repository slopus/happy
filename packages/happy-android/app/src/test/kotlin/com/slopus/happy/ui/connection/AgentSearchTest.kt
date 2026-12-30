package com.slopus.happy.ui.connection

import androidx.compose.ui.unit.dp
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.Wire
import com.slopus.happy.agent.with
import com.slopus.happy.search.SearchAnswer
import com.slopus.happy.search.SearchHit
import com.slopus.happy.search.SearchScope
import com.slopus.happy.ui.connection.AgentHomeLayoutTest.Companion.NOW
import com.slopus.happy.ui.connection.AgentHomeLayoutTest.Companion.big
import com.slopus.happy.ui.connection.AgentHomeLayoutTest.Companion.catalog
import com.slopus.happy.ui.connection.AgentHomeLayoutTest.Companion.sample
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import com.slopus.happy.agent.SurfaceType
import org.junit.Assume.assumeFalse
import org.junit.Assume.assumeTrue

/**
 * Home's search: what an empty search shows (happy-ios SearchTests), the
 * phone's half of search ranked as the daemon ranks, its fusion with
 * the daemon's, and the pull that closes search.
 */
class AgentSearchTest {
    @Test
    fun policyVaultLockReachesSearchEvenForWriters() {
        val state = catalog(Wire.bootstrap(surfaces = listOf(
            Wire.surface("policy", "Company policy", "vault").with("policyVault", true).with("access", "write"),
            Wire.surface("ordinary", "Policy", "vault").with("policyVault", false).with("access", "write"),
        )))
        val search = AgentSearchSources.read(state, { null })
        assertEquals(mapOf("policy" to true, "ordinary" to false), search.surfaces.associate { it.row.id to it.row.locked })
    }

    private val feed = AgentFeed.derive(catalog(sample))

    private val label = { row: AgentFeedRow ->
        when (row) {
            is AgentFeedRow.Conversation -> row.title ?: "New chat"
            is AgentFeedRow.Folder -> row.name
            is AgentFeedRow.Surface -> row.name
            is AgentFeedRow.Vault -> row.name
            AgentFeedRow.Artifacts -> "Artifacts"
            is AgentFeedRow.OpenSpace -> null
            AgentFeedRow.Plugins -> "Plugins"
            AgentFeedRow.Pipelines -> "Pipelines"
            AgentFeedRow.Automations -> "Automations"
            AgentFeedRow.Widgets -> "Widgets"
            AgentFeedRow.Quests -> "Quests"
            AgentFeedRow.Handbook -> "Handbook"
            AgentFeedRow.Memory -> "Memory"
            AgentFeedRow.Files -> "Files"
            is AgentFeedRow.Widget -> row.widget.name
            is AgentFeedRow.Split, is AgentFeedRow.TabFolder -> null
            is AgentFeedRow.Artifact, AgentFeedRow.SpacesCatalog, is AgentFeedRow.AgentEntry, is AgentFeedRow.Link -> null
            is AgentFeedRow.Feed -> "Activity"
            is AgentFeedRow.Inbox -> "Inbox"
            is AgentFeedRow.Channel -> "#${row.name}"
            is AgentFeedRow.DirectMessage -> row.people.joinToString(", ") { it.name }.ifBlank { null }
            is AgentFeedRow.Shared -> null
            is AgentFeedRow.Section -> null
        }
    }

    private val words = AgentSearchWords(
        actions = "Quick actions",
        settings = "Settings",
        surfaceType = { if (it == "todo") "Todo list" else it.replaceFirstChar(Char::uppercase) },
        artifactType = {
            when (it) {
                "html" -> "Web page"
                "rich_document" -> "Document"
                "todo" -> "Todo list"
                "calendar" -> "Calendar"
                else -> it
            }
        },
        day = { millis, time, utc -> "day $millis${if (time) " at" else ""}${if (utc) " utc" else ""}" },
    )

    private fun keys(rows: List<AgentFeedRow>) = rows.map { it.key }

    @Test
    fun emptyShowsTheBotsAndTasksLastActiveNewestFirstABotByItsSubtasks() {
        // The Happy bot's own activity is 20 minutes ago, its subtask's 5: it stands second, after the task a minute ago, alone.
        assertEquals(listOf("agent-at1", "agent-ab1", "agent-ab2", "agent-at2", "agent-at3"), keys(AgentSearch.recent(feed)))
    }

    @Test
    fun emptyShowsEightAmongEqualsInHomesOrderAndNoneNeverActive() {
        val many = AgentFeed.derive(catalog(big(40)))
        assertEquals((0 until 8).map { "agent-at$it" }, keys(AgentSearch.recent(many)))
        val idle = AgentFeed.derive(
            catalog(
                Wire.bootstrap(
                    bots = listOf(
                        Wire.bot("b1", "Never", Wire.agent("ab1", updatedAt = 0)),
                        Wire.bot("b2", "Once", Wire.agent("ab2", updatedAt = NOW), orderKey = "2"),
                    ),
                ),
            ),
        )
        assertEquals(listOf("agent-ab2"), keys(AgentSearch.recent(idle)))
    }

    private fun found(query: String, sources: AgentSearchSources = AgentSearchSources.None, remote: SearchAnswer? = null) =
        agentSearchResults(feed, query, label, words, emptyList(), emptyList(), sources, remote).map { it.key }

    @Test
    fun aQueryFindsHomesThingsFlatUnderTheDaemonsKeys() {
        // A worktree's chat stands alone, without what it nests under on home.
        assertEquals(listOf("agent:aw1"), found("scroll"))
        // The worktree named for it too opens nothing on the phone, so isn't offered.
        assertTrue(found("happy").none { it.startsWith("project:") })
        assertEquals(listOf("agent:at3"), found("plan"))
        // Home's own pages, which only the phone has.
        assertEquals(listOf("page:artifacts"), found("artif"))
        assertTrue(found("zzzz").isEmpty())
    }

    /**
     * The app's own pages (`page`): home's row for one and the daemon's are one result, drawn as home's row, with
     * no lead of their own; one home has no row of draws as the daemon's, named in the person's language.
     */
    @Test
    fun aPageIsHomesOwnRowAndTheDaemonsPageIsTheSameResult() {
        val artifacts = SearchHit.Page("page:artifacts", 2, "artifacts", "Artifacts")
        val chat = SearchHit.Agent("agent:z9", 1, "z9", "Artifact review", workspaceId = "w1")
        val fused = agentSearchResults(feed, "artif", label, words, emptyList(), emptyList(), remote = SearchAnswer("artif", listOf(chat, artifacts)))
            .filterIsInstance<AgentSearchResult.Found>()
        // Found by both, it is one result, ranked by the fusion alone.
        assertEquals(listOf("page:artifacts", "agent:z9"), fused.map { it.key })
        val page = fused.first()
        assertEquals(artifacts, page.hit)
        assertEquals(AgentFeedRow.Artifacts, (page.drawn as AgentSearchResult.Home).item.row)
        // A page home has no row of: the daemon's, in the person's language.
        val named = AgentSearchWords("Quick actions", "Settings", { it }, { it }, page = { if (it == "spaces") "Espacios" else null })
        val spaces = agentSearchResults(feed, "spa", label, named, emptyList(), emptyList(), remote = SearchAnswer("spa", listOf(SearchHit.Page("page:spaces", 1, "spaces", "Spaces"))))
            .filterIsInstance<AgentSearchResult.Found>().single()
        assertEquals("Espacios" to null, spaces.title to spaces.detail)
        assertNull(spaces.local)
        // The Spaces catalog the phone finds itself fuses with the daemon's.
        val entry = AgentSearchEntry("spaces", "Spaces", com.slopus.happy.ui.components.Ionicon.LayersOutline) {}
        val both = agentSearchResults(feed, "spa", label, words, emptyList(), emptyList(), remote = SearchAnswer("spa", listOf(SearchHit.Page("page:spaces", 1, "spaces", "Spaces"))), places = listOf(entry))
            .filterIsInstance<AgentSearchResult.Found>().single()
        assertEquals("page:spaces", both.key)
        assertTrue(both.local is AgentSearchResult.Entry && both.hit != null)
    }

    /** Desktop's `workOffers`: a subtask isn't found apart, its title finds its bot or task, under every title match. */
    @Test
    fun aSubtasksTitleFindsItsBotOrTask() {
        assertEquals(listOf("agent:ab1"), found("review"))
        val bot = agentSearchResults(feed, "review", label, words, emptyList(), emptyList()).single() as AgentSearchResult.Found
        val row = (bot.local as AgentSearchResult.Home).item.row as AgentFeedRow.Conversation
        assertEquals("ab1" to 0, row.agentId to row.depth)
        assertEquals("Bot", bot.detail)
        // Under a title that answers as well.
        val settings = listOf(AgentSearchEntry("review", "Review", com.slopus.happy.ui.components.Ionicon.SettingsOutline) {})
        assertEquals(listOf("heading-Settings", "entry-review", "agent:ab1"), agentSearchResults(feed, "review", label, words, emptyList(), settings).map { it.key })
    }

    @Test
    fun resultsAreOneCardThenActionsAndSettingsUnderHeadings() {
        val action = AgentSearchEntry("new-work", "New task", com.slopus.happy.ui.components.Ionicon.CreateOutline) {}
        val setting = AgentSearchEntry("prefs", "Preferences", com.slopus.happy.ui.components.Ionicon.SettingsOutline) {}
        val found = agentSearchResults(feed, "re", label, words, listOf(action), listOf(setting))
        val card = found.takeWhile { it is AgentSearchResult.Found }.map { (it as AgentSearchResult.Found).place }
        assertTrue(card.size > 1)
        assertTrue(card.first().first && card.drop(1).none { it.first })
        assertTrue(card.last().last && card.dropLast(1).none { it.last })
        assertEquals(listOf("heading-Settings", "entry-prefs"), found.drop(card.size).map { it.key })
        // Nothing typed: the recent ones alone, no heading, no action.
        val empty = agentSearchResults(feed, " ", label, words, listOf(action), listOf(setting))
        assertTrue(empty.all { it is AgentSearchResult.Home })
    }

    @Test
    fun severalWordsAnswerInAnyOrderAndWhatIsNotTheTitleRanksUnderIt() {
        // desktop's rowRank (28342477): a word's start, never a prefix, for words out of order; case and accents don't count.
        assertEquals(1, AgentSearch.rank("Fix login redirect", "redirect fix"))
        assertEquals(2, AgentSearch.rank("Fix login redirect", "direct login"))
        assertEquals(0, AgentSearch.rank("Fix login redirect", "fix LOGIN"))
        assertEquals(1, AgentSearch.rank("Café menu", "menu cafe"))
        assertEquals(null, AgentSearch.rank("Fix login redirect", "fix logout"))
        // The kind's name is found three below the title, and the words may be split between the two.
        assertEquals(3, AgentSearch.rank("Team", "calendar", listOf("Calendar")))
        assertEquals(4, AgentSearch.rank("Team", "calendar team", listOf("Calendar")))
        assertEquals(0, AgentSearch.rank("Calendar sync", "calendar", listOf("Calendar")))
        // Among equals, the lower tier, then the given order.
        assertEquals(listOf("b", "a", "c"), AgentSearch.ranked(listOf("a", "b", "c"), "x", tier = { if (it == "b") 0 else 1 }) { "x $it" })
    }

    private val sources = AgentSearchSources(
        surfaces = listOf(
            AgentSearchSources.Surface(AgentFeedRow.Surface("v2", "Plan vault", "vault"), joined = false),
            AgentSearchSources.Surface(AgentFeedRow.Surface("v1", "Team", "vault"), joined = true),
        ),
        artifacts = listOf(
            AgentSearchSources.Artifact(com.slopus.happy.artifacts.ArtifactRef("d1", 1, "rich_document", "Plans archive", followsLatest = true), 50),
            AgentSearchSources.Artifact(com.slopus.happy.artifacts.ArtifactRef("l1", 1, "todo", "Planning", followsLatest = true), 40),
            AgentSearchSources.Artifact(com.slopus.happy.artifacts.ArtifactRef("s1", 1, "rich_document", "Launch plan", followsLatest = true)),
            AgentSearchSources.Artifact(com.slopus.happy.artifacts.ArtifactRef("a1", 2, "html", "Sprint plan", followsLatest = true)),
            AgentSearchSources.Artifact(com.slopus.happy.artifacts.ArtifactRef("a2", 1, "markdown", "Notes", followsLatest = true)),
            AgentSearchSources.Artifact(com.slopus.happy.artifacts.ArtifactRef("c1", 1, "calendar", "Week", followsLatest = true)),
        ),
    )

    /** A quest in no row of home is found from the list the feed carries, one home has as its row, each under its conversation's key; and their page. */
    @Test
    fun aServersQuestsAndTheirPageAreFoundByName() {
        val quests = listOf(com.slopus.happy.quests.Quest("q1", "Bridge", taskId = "t1"), com.slopus.happy.quests.Quest("q2", "Tower", taskId = "t2"), com.slopus.happy.quests.Quest("q3", "Old tower"))
        val shown = AgentFeed.derive(catalog(sample), quests = true, questList = quests)
        fun found(feed: AgentFeed, query: String) = agentSearchResults(feed, query, label, words, emptyList(), emptyList()).map { it.key }
        assertEquals("one with no task opens nothing", listOf("agent:q2"), found(shown, "tower"))
        // The daemon's is the same one, and one the phone doesn't hold is a quest by what it says it is.
        fun hit(agent: String, title: String) = com.slopus.happy.search.SearchHit.parse(
            kotlinx.serialization.json.Json.parseToJsonElement("""{"type":"task","key":"task:t-$agent","rank":1,"taskId":"t-$agent","agentId":"$agent","title":"$title","archived":true,"about":{"kind":"quest","id":"$agent","format":1},"avatar":{"kind":"emoji","emoji":"🚀"}}"""), cloud = true,
        )!!
        fun drawn(feed: AgentFeed) = agentSearchResults(feed, "tower", label, words, emptyList(), emptyList(), remote = com.slopus.happy.search.SearchAnswer("tower", listOf(hit("q2", "Tower"), hit("q9", "Tower 9"))), cloud = true)
            .filterIsInstance<AgentSearchResult.Found>().map { found ->
                Triple(found.key, found.detail, ((found.local as? AgentSearchResult.Home)?.item as? AgentHomeItem.Row)?.row?.let { (it as AgentFeedRow.Conversation).content?.wire })
            }
        assertEquals(listOf(Triple("agent:q2", "Quest", "quest"), Triple("agent:q9", "Quest · Archived", "quest")), drawn(shown))
        assertEquals(listOf(null, null), drawn(AgentFeed.derive(catalog(sample))).map { it.third })
        assertEquals("home:quests", found(shown, "quests").first())
        val off = AgentFeed.derive(catalog(sample), quests = false, questList = quests)
        assertEquals(emptyList<String>(), found(off, "tower") + found(off, "quests"))
    }

    @Test
    fun aQueryFindsArtifactsAndSurfacesRankedAsDesktopRanksThem() {
        // Searches chats and vaults, hidden for now (desktop ce24ec454 skips its own).
        assumeTrue(SurfaceType.VAULTS_ENABLED)
        assertEquals(
            listOf(
                // Names that start with it: the person's own, the latest changed first; then a Surface they aren't in.
                "document:d1", "artifact:l1", "agent:at3", "surface:v2",
                // A word in the name starts with it. A document is under the key the daemon finds it by too.
                "document:s1", "artifact:a1",
            ),
            found("plan", sources),
        )
        val lines = agentSearchResults(feed, "plan", label, words, emptyList(), emptyList(), sources).filterIsInstance<AgentSearchResult.Found>().associate { it.key to it.detail }
        // Desktop's meta: an artifact's type, a Surface the person isn't in.
        assertEquals("Todo list", lines["artifact:l1"])
        assertEquals("Document", lines["document:d1"])
        assertEquals("Vault · not joined", lines["surface:v2"])
        // The kind's name finds a Surface, below a name that holds the word; an artifact by its type too.
        assertEquals(listOf("surface:v2", "surface:v1"), found("vault", sources))
        assertEquals(listOf("artifact:c1"), found("calendar", sources))
        assertEquals(listOf("artifact:a1"), found("web page", sources))
        // Nothing typed: none of it.
        assertTrue(agentSearchResults(feed, "", label, words, emptyList(), emptyList(), sources).all { it is AgentSearchResult.Home })
    }

    /**
     * Chats and vaults are hidden for now, and a system monitor is in
     * Settings (desktop ce24ec454): none is found, nor any vault's files
     * and folders the daemon finds.
     */
    @Test
    fun chatsVaultsAndSystemMonitorsAreNotFound() {
        assumeFalse(SurfaceType.VAULTS_ENABLED)
        val hidden = AgentSearchSources(
            surfaces = listOf(
                AgentSearchSources.Surface(AgentFeedRow.Surface("v1", "Plan vault", "vault"), joined = true),
                AgentSearchSources.Surface(AgentFeedRow.Surface("c1", "Plan chat", "chat"), joined = true),
                AgentSearchSources.Surface(AgentFeedRow.Surface("m1", "Plan monitor", "system_monitor"), joined = true),
            ),
        )
        val remote = SearchAnswer(
            "plan",
            listOf(
                SearchHit.VaultFile("vault_file:f1", 1, "v1", "f1", "Launch plan.md", "/Docs/Launch plan.md"),
                SearchHit.VaultFolder("vault_folder:p1", 2, "v1", "p1", "Plans", "/Plans"),
                SearchHit.Surface("surface:c1", 3, "c1", "chat", "Plan chat"),
                SearchHit.Surface("surface:m1", 4, "m1", "system_monitor", "Plan monitor"),
                SearchHit.Agent("agent:at3", 5, "at3", "Plan the launch", "task", workspaceId = "wt3"),
            ),
        )
        assertEquals(listOf("agent:at3"), found("plan", hidden, remote))
        assertEquals(emptyList<String>(), found("vault", hidden))
        assertFalse(SurfaceType.shown("system_monitor"))
        assertTrue(SurfaceType.shown("artifact"))
    }

    @Test
    fun theDaemonsResultsFuseWithThePhonesByKey() {
        // Searches chats and vaults, hidden for now (desktop ce24ec454 skips its own).
        assumeTrue(SurfaceType.VAULTS_ENABLED)
        val remote = SearchAnswer(
            "plan",
            listOf(
                SearchHit.VaultFile("vault_file:f1", 1, "v1", "f1", "Launch plan.md", "/Docs/Launch plan.md", match = "content", line = 4, snippet = "The launch   plan moves"),
                SearchHit.Document("document:s1", 2, "s1", "Launch plan", match = "content", line = 2, snippet = "Plan the quarter"),
                SearchHit.Agent("agent:at3", 3, "at3", "Plan the launch", "task", workspaceId = "wt3"),
            ),
        )
        val results = agentSearchResults(feed, "plan", label, words, emptyList(), emptyList(), sources, remote).map { it as AgentSearchResult.Found }
        // agent:at3 and document:s1 are in both lists, their scores added: 1/63 + 1/63 over 1/62 + 1/65.
        // Then 1/61 each, the daemon's before the phone's.
        assertEquals(listOf("agent:at3", "document:s1", "vault_file:f1", "document:d1"), results.take(4).map { it.key })
        val byKey = results.associateBy { it.key }
        // A thing both found is the phone's, with the words the daemon found it by under it, as on desktop.
        assertEquals("Launch plan", byKey.getValue("document:s1").title)
        assertEquals("Plan the quarter", byKey.getValue("document:s1").detail)
        assertTrue(byKey.getValue("document:s1").local is AgentSearchResult.Artifact)
        // Otherwise the line says what it is: the phone's task a task, its document a document.
        assertEquals("Task", byKey.getValue("agent:at3").detail)
        assertEquals("Document", byKey.getValue("document:d1").detail)
        assertEquals(null, byKey.getValue("agent:at3").drawn)
        assertEquals("The launch plan moves", byKey.getValue("vault_file:f1").detail)
        assertEquals("Launch plan", searchHitTitle(SearchHit.VaultFile("vault_file:f2", 1, "v1", "f2", "Launch plan.artifact", "/Apps/Launch plan.artifact", kind = "artifact")))
        // Home's own pages draw as home draws them.
        assertTrue(agentSearchResults(feed, "artif", label, words, emptyList(), emptyList()).filterIsInstance<AgentSearchResult.Found>().single().drawn is AgentSearchResult.Home)
        // What the daemon found only for an earlier query isn't the caller's to fuse in: nothing else changes.
        assertEquals(found("plan", sources), agentSearchResults(feed, "plan", label, words, emptyList(), emptyList(), sources).map { it.key })
    }

    @Test
    fun aMessageIsFoundUnderItsConversation() {
        val at3 = feed.rows.filterIsInstance<AgentFeedRow.Conversation>().single { it.agentId == "at3" }
        val remote = SearchAnswer(
            "launch",
            listOf(
                SearchHit.Message("message:m1", 1, "at3", "m1", "user", "when is the   launch?", 1, "w9", null),
                SearchHit.Message("message:m2", 2, "gone", "m2", "agent", snippet = "launch day", createdAt = 2, workspaceId = "w9"),
                // In no workspace, as desktop leaves it out.
                SearchHit.Message("message:m3", 3, "at3", "m3", snippet = "launch", workspaceId = null),
            ),
        )
        val found = agentSearchResults(feed, "launch", label, words, emptyList(), emptyList(), remote = remote).filterIsInstance<AgentSearchResult.Found>().associateBy { it.key }
        // Its words are its title, its conversation as home names it and its day under them (desktop's `remoteRow`).
        assertEquals("when is the launch?", found.getValue("message:m1").title)
        assertEquals("${label(at3)} · day 1", found.getValue("message:m1").detail)
        assertEquals(null, found.getValue("message:m1").drawn)
        // One the phone doesn't hold is a chat; an agent's says so.
        assertEquals("Chat · Agent · day 2", found.getValue("message:m2").detail)
        assertFalse("message:m3" in found)
    }

    @Test
    fun theDaemonsResultsSayWhatAndWhereTheyAreAsOnDesktop() {
        // Searches chats and vaults, hidden for now (desktop ce24ec454 skips its own).
        assumeTrue(SurfaceType.VAULTS_ENABLED)
        val remote = SearchAnswer(
            "launch",
            listOf(
                SearchHit.VaultFolder("vault_folder:f3", 1, "v1", "f3", "Old", "/Apps/Old.artifact"),
                SearchHit.Todo("todo:t1", 2, "l1", "t1", "Book the launch venue", "completed"),
                SearchHit.CalendarEvent("calendar_event:e1", 3, "c1", "e1", "Launch", allDay = true, start = 5),
                SearchHit.CalendarEvent("calendar_event:e2", 4, "c1", "e2", "Launch party", start = 6, match = "content", snippet = "Bring the banner"),
                SearchHit.Document("document:z9", 11, "z9", "Launch notes"),
                SearchHit.Surface("surface:x1", 5, "x1", "whiteboard", "Launch sketches"),
                SearchHit.Agent("agent:ap9", 6, "ap9", "Launch chat", "chat", workspaceId = "p1", projectId = "p1"),
                SearchHit.Artifact("artifact:r1", 7, "r1", "Launch site", "html"),
                // What the phone has nowhere to open.
                SearchHit.Agent("agent:old", 8, "old", "Launch retro", "task", archived = true, workspaceId = "w"),
                SearchHit.Project("project:p1", 9, "p1", "launch"),
                SearchHit.Workspace("workspace:w1", 10, "w1", "p1", "launch-fix"),
            ),
        )
        val found = agentSearchResults(feed, "launch", label, words, emptyList(), emptyList(), sources, remote).filterIsInstance<AgentSearchResult.Found>()
        val lines = found.filter { it.hit != null && it.local == null }.associate { it.key to (it.title to it.detail) }
        assertEquals("Old" to "Team · /Apps/Old", lines["vault_folder:f3"])
        assertEquals("Book the launch venue" to "Done · Planning", lines["todo:t1"])
        // A todo's and an event's place is the artifact that holds it.
        assertEquals("Launch" to "Week · day 5 utc", lines["calendar_event:e1"])
        assertEquals("Launch notes" to "Document", lines["document:z9"])
        assertEquals("Launch party" to "Bring the banner", lines["calendar_event:e2"])
        assertEquals("Launch sketches" to "Shared", lines["surface:x1"])
        assertEquals("Launch chat" to "Chat · happy", lines["agent:ap9"])
        assertEquals("Launch site" to "Web page", lines["artifact:r1"])
        assertEquals(emptyList<String>(), found.map { it.key }.filter { it in setOf("agent:old", "project:p1", "workspace:w1") })
    }

    @Test
    fun eachSectionStandsWhereItsBestAnswerPutsIt() {
        val setting = AgentSearchEntry("theme", "Theme", com.slopus.happy.ui.components.Ionicon.SettingsOutline) {}
        val held = AgentSearchSources(artifacts = listOf(AgentSearchSources.Artifact(com.slopus.happy.artifacts.ArtifactRef("z2", 1, "rich_document", "Rethemed notes", followsLatest = true))))
        // "theme" is inside a word of a title the phone holds, but starts the setting: the settings come first, as on desktop.
        assertEquals(listOf("heading-Settings", "entry-theme", "document:z2"), agentSearchResults(feed, "theme", label, words, emptyList(), listOf(setting), held).map { it.key })
        // Once the daemon has answered with anything, what was found comes first: nothing has been chosen yet.
        val answered = SearchAnswer("theme", listOf(SearchHit.Document("document:z1", 1, "z1", "Themes", match = "name")))
        assertEquals(
            listOf("document:z1", "document:z2", "heading-Settings", "entry-theme"),
            agentSearchResults(feed, "theme", label, words, emptyList(), listOf(setting), held, answered).map { it.key },
        )
    }

    /** A Happy Cloud server's people (`type: "user"`): under People after what was found, six at most in the daemon's order; elsewhere none. */
    @Test
    fun peopleTheDaemonFoundStandUnderTheirOwnHeadingOnHappyCloud() {
        val setting = AgentSearchEntry("theme", "Plan settings", com.slopus.happy.ui.components.Ionicon.SettingsOutline) {}
        val remote = SearchAnswer(
            "plan",
            listOf(SearchHit.Agent("agent:at3", 1, "at3", "Plan the launch", "task", workspaceId = "wt3")) +
                (0 until 8).map { SearchHit.User("user:u$it", it + 2, "u$it", "Planner $it") } +
                SearchHit.User("user:u0", 10, "u0", "Planner 0"),
        )
        val results = agentSearchResults(feed, "plan", label, words, emptyList(), listOf(setting), remote = remote, people = true)
        val keys = results.map { it.key }
        val people = keys.indexOf("heading-People")
        // What was found, then People, then the settings.
        assertTrue(keys.take(people).all { it.startsWith("agent:") || it.startsWith("document:") })
        assertEquals(listOf("heading-People") + (0 until 6).map { "user:u$it" } + listOf("heading-Settings", "entry-theme"), keys.drop(people))
        val first = results[people + 1] as AgentSearchResult.Person
        assertEquals(Triple("u0", "Planner 0", true), Triple(first.userId, first.name, first.place.first))
        assertTrue((results[people + 6] as AgentSearchResult.Person).place.last)
        // People alone are an answer too: they come before the settings.
        val alone = agentSearchResults(feed, "zed", label, words, emptyList(), listOf(AgentSearchEntry("z", "Zed", com.slopus.happy.ui.components.Ionicon.SettingsOutline) {}),
            remote = SearchAnswer("zed", listOf(SearchHit.User("user:z", 1, "z", "Zed"))), people = true)
        assertEquals(listOf("heading-People", "user:z", "heading-Settings", "entry-z"), alone.map { it.key })
        // Any other server has no profiles: no people, and none in the found card either.
        assertTrue(agentSearchResults(feed, "plan", label, words, emptyList(), emptyList(), remote = remote).none { it.key.startsWith("user:") || it.key == "heading-People" })
    }

    @Test
    fun theCardHoldsTwelveAndEachSectionSix() {
        val many = AgentSearchSources(artifacts = (0 until 15).map { AgentSearchSources.Artifact(com.slopus.happy.artifacts.ArtifactRef("a$it", 1, "html", "Chart $it", followsLatest = true)) })
        val found = agentSearchResults(feed, "chart", label, words, emptyList(), emptyList(), many)
        assertEquals((0 until 12).map { "artifact:a$it" }, found.map { it.key })
        val places = found.filterIsInstance<AgentSearchResult.Found>().map { it.place }
        assertTrue(places.first().first && places.last().last && places.drop(1).dropLast(1).none { it.first || it.last })
        val entries = (0 until 9).map { AgentSearchEntry("e$it", "Chart setting $it", com.slopus.happy.ui.components.Ionicon.SettingsOutline) {} }
        val settings = agentSearchResults(feed, "chart setting", label, words, emptyList(), entries)
        assertEquals(listOf("heading-Settings") + (0 until 6).map { "entry-e$it" }, settings.map { it.key })
    }

    @Test
    fun theSourcesAreTheCatalogsSurfacesAndWhatThePhoneKept() {
        val bootstrap = Wire.bootstrap(
            surfaces = listOf(
                Wire.surface("s1", "Drive", "vault"),
                Wire.surface("s2", "Theirs", "vault", mapOf("u2" to "1")),
                Wire.surface("s3", "Old", "vault", archived = true),
                Wire.surface("s4", "A bot", "bot"),
            ),
        )
        val current = catalog(bootstrap)
        val kept = mapOf(
            com.slopus.happy.artifacts.ArtifactCatalogFeed.RESOURCE to kotlinx.serialization.json.buildJsonObject {
                put("artifacts", kotlinx.serialization.json.buildJsonArray {
                    add(kotlinx.serialization.json.buildJsonObject { put("id", kotlinx.serialization.json.JsonPrimitive("a1")); put("title", kotlinx.serialization.json.JsonPrimitive("Chart")); put("type", kotlinx.serialization.json.JsonPrimitive("image")) })
                })
            },
        )
        val read = AgentSearchSources.read(current, kept::get)
        assertEquals(listOf("s1" to true, "s2" to false), read.surfaces.map { it.row.id to it.joined }.sortedBy { it.first })
        assertEquals(listOf("a1"), read.artifacts.map { it.ref.id })
    }

    /**
     * Desktop's ⌘K for "launch" on a computer with a Launch FAQ, a Launch
     * countdown page and a Launch checklist (happy-desktop e8bf9931,
     * `commandPaletteResults`): equally good names, the latest changed
     * first, then the computer's, fused.
     */
    @Test
    fun launchListsAsDesktopListsIt() {
        // Searches chats and vaults, hidden for now (desktop ce24ec454 skips its own).
        assumeTrue(SurfaceType.VAULTS_ENABLED)
        val launch = AgentSearchSources(
            surfaces = listOf(
                AgentSearchSources.Surface(AgentFeedRow.Surface("drive", "Company Drive", "vault"), joined = true, updatedAt = 1_794_160_538_338),
            ),
            artifacts = listOf(
                AgentSearchSources.Artifact(com.slopus.happy.artifacts.ArtifactRef("faq", 1, "rich_document", "Launch FAQ", followsLatest = true), 1_794_160_538_666),
                AgentSearchSources.Artifact(com.slopus.happy.artifacts.ArtifactRef("list", 1, "todo", "Launch checklist", followsLatest = true), 1_794_160_514_714),
                AgentSearchSources.Artifact(com.slopus.happy.artifacts.ArtifactRef("cd", 1, "html", "Launch countdown", followsLatest = true), 1_794_160_515_695),
            ),
        )
        val remote = SearchAnswer(
            "launch",
            listOf(
                SearchHit.VaultFolder("vault_folder:lm", 1, "drive", "lm", "Launch materials", "/Launch materials"),
                SearchHit.Document("document:faq", 2, "faq", "Launch FAQ"),
                SearchHit.Artifact("artifact:cd", 3, "cd", "Launch countdown", "html"),
                SearchHit.Artifact("artifact:list", 4, "list", "Launch checklist", "todo"),
                SearchHit.VaultFile("vault_file:lp", 5, "drive", "lp", "Launch plan.md", "/Launch materials/Launch plan.md"),
                SearchHit.VaultFile("vault_file:b", 6, "drive", "b", "Budget 2027.md", "/Budget 2027.md", match = "content", snippet = "Marketing spend for the launch week is capped at \$40k."),
                SearchHit.VaultFile("vault_file:pk", 7, "drive", "pk", "Press kit.md", "/Launch materials/Press kit.md", match = "path"),
            ),
        )
        // That computer's home holds nothing else that says launch.
        val home = AgentFeed(loaded = true)
        assertEquals(listOf("document:faq", "artifact:cd", "artifact:list"), agentSearchResults(home, "launch", label, words, emptyList(), emptyList(), launch).map { it.key })
        val results = agentSearchResults(home, "launch", label, words, emptyList(), emptyList(), launch, remote).filterIsInstance<AgentSearchResult.Found>()
        assertEquals(
            listOf(
                "Launch FAQ" to "Document",
                "Launch countdown" to "Web page",
                "Launch checklist" to "Todo list",
                "Launch materials" to "Company Drive · /Launch materials",
                "Launch plan.md" to "Company Drive · /Launch materials/Launch plan.md",
                "Budget 2027.md" to "Marketing spend for the launch week is capped at \$40k.",
                "Press kit.md" to "Company Drive · /Launch materials/Press kit.md",
            ),
            results.map { it.title to it.detail },
        )
    }

    /**
     * A task the person isn't in isn't on home, but search finds it, after
     * the ones they are in, and opens its conversation without joining it
     * (desktop c6982095).
     */
    @Test
    fun aTaskThePersonIsntInIsFoundAfterTheirOwn() {
        val current = catalog(
            Wire.bootstrap(
                tasks = listOf(
                    Wire.task("t1", "Plan the launch", Wire.agent("at1", updatedAt = 5)),
                    Wire.task("t2", "Plan the retro", Wire.agent("at2", updatedAt = 9)),
                    Wire.task("t3", "Plan the old one", Wire.agent("at3"), archived = true),
                ),
                memberships = listOf(Wire.membership("t1", "1")),
            ),
        )
        val home = AgentFeed.derive(current)
        val read = AgentSearchSources.read(current, { null })
        assertEquals(listOf("t2" to "at2"), read.tasks.map { it.id to it.agentId })
        val found = agentSearchResults(home, "plan", label, words, emptyList(), emptyList(), read).filterIsInstance<AgentSearchResult.Found>()
        assertEquals(listOf("agent:at1" to "Task", "agent:at2" to "Task you have not joined"), found.map { it.key to it.detail })
        val row = (found[1].local as AgentSearchResult.Home).item.row as AgentFeedRow.Conversation
        assertEquals("at2" to "Plan the retro", row.agentId to row.title)
    }

    /** What search reads from the computer as it opens: only what the phone hasn't kept, and never what failed. */
    @Test
    fun searchReadsWhatThePhoneHasntKept() {
        val asked = java.util.Collections.synchronizedList(ArrayList<String>())
        val read = kotlinx.coroutines.runBlocking {
            AgentSearchSources.reads({ null }) { path ->
                asked += path
                kotlinx.serialization.json.buildJsonObject { put("path", kotlinx.serialization.json.JsonPrimitive(path)) }
            }
        }
        assertEquals(listOf("/v0/artifacts?limit=100"), asked)
        assertEquals(setOf(com.slopus.happy.artifacts.ArtifactCatalogFeed.RESOURCE), read.keys)
        val kept = kotlinx.coroutines.runBlocking { AgentSearchSources.reads({ kotlinx.serialization.json.JsonObject(emptyMap()) }) { error("not asked") } }
        assertTrue(kept.isEmpty())
        val offline = kotlinx.coroutines.runBlocking { AgentSearchSources.reads({ null }) { error("offline") } }
        assertTrue(offline.isEmpty())
    }

    @Test
    fun aPullClosesFarOrFlung() {
        assertTrue(AgentSearch.pullCloses(100.dp, 0.dp))
        assertTrue(AgentSearch.pullCloses(24.dp, 700.dp))
        assertFalse(AgentSearch.pullCloses(99.dp, 699.dp))
        assertFalse(AgentSearch.pullCloses(23.dp, 2000.dp))
    }

    /** searchV2 (§4): a task, bot or automaton is its conversation, one result with home's row; the rest each open where they live. */
    @Test
    fun searchV2sTypesFuseWithHomesRowsAndSayWhatTheyAre() {
        fun hit(json: String) = SearchHit.parse(kotlinx.serialization.json.Json.parseToJsonElement(json))!!
        val remote = SearchAnswer(
            "review",
            listOf(
                hit("""{"type":"bot","key":"bot:b1","rank":1,"botId":"b1","name":"Review bot","username":"reviewer","avatar":null,"archived":false,"agentId":"ab1"}"""),
                hit("""{"type":"task","key":"task:t9","rank":2,"taskId":"t9","agentId":"at9","title":"Review the launch","joined":false,"left":true,"archived":false,"draft":false,"inFolder":false}"""),
                hit("""{"type":"channel","key":"channel:c1","rank":3,"channelId":"c1","kind":"channel","name":"review","joined":false,"archived":false}"""),
                hit("""{"type":"channel","key":"channel:c2","rank":4,"channelId":"c2","kind":"channel","name":"reviews-old","joined":false,"archived":true}"""),
                hit("""{"type":"automaton","key":"automaton:a1","rank":6,"automatonId":"a1","name":"Reviewer","username":null,"avatar":null,"archived":false,"agentId":null}"""),
                hit("""{"type":"message","key":"message:at9:m1","rank":7,"agentId":"at9","messageId":"m1","role":"user","snippet":"review it","createdAt":5,"projectId":null}"""),
                // A channel's message: no agent, its channel instead.
                hit("""{"type":"message","key":"message:c1:m2","rank":8,"agentId":null,"channelId":"c1","messageId":"m2","role":"user","authorUserId":"u2","snippet":"review the copy","createdAt":0}"""),
            ),
        )
        // Folders are gone: a folder the server still finds is no result.
        assertNull(SearchHit.parse(kotlinx.serialization.json.Json.parseToJsonElement("""{"type":"folder","key":"folder:f1","rank":5,"folderId":"f1","name":"Reviews","parentId":null}""")))
        val results = agentSearchResults(feed, "review", label, words, emptyList(), emptyList(), AgentSearchSources.None, remote, cloud = true)
            .filterIsInstance<AgentSearchResult.Found>()
        // The bot found by the server and by home are one: home's row.
        assertEquals(listOf("agent:ab1", "agent:at9", "channel:c1", "message:at9:m1", "message:c1:m2"), results.map { it.key })
        assertTrue(results[0].local is AgentSearchResult.Home)
        assertEquals(listOf("Review the launch", "#review", "review it", "review the copy"), results.drop(1).map { it.title })
        assertEquals(listOf("Task · not joined", "Channel · not joined"), results.drop(1).take(2).map { it.detail })
        // Named by where it is; a channel home doesn't list says Channel.
        assertEquals("Channel", results.last().detail)
        // Only Happy Cloud searches channels: elsewhere one opens nowhere.
        assertFalse(searchHitOpens(remote.hits.last(), cloud = false))
    }

    /**
     * Spaces the phone holds (open, or shared with the person) and the automata they see are found
     * on the phone too, drawn and opened as the daemon's own results, and fused with them: an
     * automaton under its conversation. A Space only where the server has Spaces.
     */
    @Test
    fun loadedSpacesAndAutomataAreFoundLocallyAndFuseWithTheDaemons() {
        val space = SearchHit.Space("space:abcdefghijklmnopqrstuvwx", 1, "abcdefghijklmnopqrstuvwx", "Roadmap board", "html", publishedVersion = 1, joined = true)
        val automaton = SearchHit.Automaton("automaton:au1", 1, "au1", "Roadmap digest", username = "digest", agentId = "aa1")
        val hidden = SearchHit.Automaton("automaton:au2", 1, "au2", "Roadmap old", archived = true, agentId = "aa2")
        val sources = AgentSearchSources(spaces = listOf(space), automata = listOf(automaton, hidden))
        val spaced = feed.copy(spaces = true)
        val results = agentSearchResults(spaced, "roadmap", label, words, emptyList(), emptyList(), sources).filterIsInstance<AgentSearchResult.Found>()
        assertEquals(listOf("space:abcdefghijklmnopqrstuvwx", "agent:aa1"), results.map { it.key })
        assertEquals(space, results[0].hit)
        assertEquals(null, results[0].local)
        assertEquals("Space", results[0].detail)
        assertEquals("Automaton · @digest", results[1].detail)
        // The daemon's answer for the same automaton is one result.
        val remote = SearchAnswer("roadmap", listOf(automaton.copy(rank = 1)))
        assertEquals(1, agentSearchResults(spaced, "roadmap", label, words, emptyList(), emptyList(), sources, remote).count { it.key == "agent:aa1" })
        // Without Spaces on the server, none is found.
        assertEquals(listOf("agent:aa1"), agentSearchResults(feed, "roadmap", label, words, emptyList(), emptyList(), sources).map { it.key })
        // Both are asked of the daemon under searchV2.
        val types = com.slopus.happy.search.SearchClient.request("q", v2 = true)["types"].toString()
        assertTrue("\"space\"" in types && "\"automaton\"" in types)
    }

    // The narrowed scopes.

    private val scopeSources = AgentSearchSources(
        artifacts = listOf(
            AgentSearchSources.Artifact(com.slopus.happy.artifacts.ArtifactRef("r1", 1, "html", "Release page", true), updatedAt = 1),
            AgentSearchSources.Artifact(com.slopus.happy.artifacts.ArtifactRef("r2", 1, "rich_document", "Launch notes", true), updatedAt = 2),
        ),
        channels = listOf(
            AgentSearchSources.Channel(AgentFeedRow.Channel("c1", "general"), updatedAt = 5),
            AgentSearchSources.Channel(AgentFeedRow.Channel("c2", "release", private = true), topic = "What ships next", updatedAt = 9),
            AgentSearchSources.Channel(AgentFeedRow.DirectMessage("d1", listOf(com.slopus.happy.agent.TeamUser("u1", "Ann Release"))), updatedAt = 7),
        ),
        automata = listOf(SearchHit.Automaton("automaton:au1", 1, "au1", "Release digest", agentId = "aa1")),
        spaces = listOf(SearchHit.Space("space:abcdefghijklmnopqrstuvwx", 1, "abcdefghijklmnopqrstuvwx", "Release board", "html", 1, true)),
    )
    private val team = listOf(com.slopus.happy.agent.TeamUser("u1", "Ann Release"), com.slopus.happy.agent.TeamUser("u2", "bea"), com.slopus.happy.agent.TeamUser("u3", ""))
    private val scopeHits = listOf(
        SearchHit.Message("message:c9:m1", 1, channelId = "c9", messageId = "m1", role = "user", snippet = "the release is out"),
        SearchHit.Message("message:at1:m2", 2, agentId = "at1", messageId = "m2", snippet = "release it"),
        SearchHit.User("user:u1", 3, "u1", "Ann Release"),
        SearchHit.User("user:u9", 4, "u9", "Rele Ase"),
        SearchHit.Channel("channel:c2", 5, "c2", name = "release"),
        SearchHit.Channel("channel:c8", 6, "c8", name = "releases", joined = false),
        SearchHit.Task("task:t2", 7, "t2", "at2", "Write release notes"),
        SearchHit.Bot("bot:b9", 8, "b9", "Release bot", agentId = "ab9"),
        SearchHit.Document("document:r2", 9, "r2", "Launch notes", match = "content", snippet = "the release on Friday"),
        SearchHit.Todo("todo:t1", 10, "r7", "t1", "Release the app"),
        SearchHit.Page("page:files", 11, "files", "Files"),
        SearchHit.Space("space:bbcdefghijklmnopqrstuvwx", 12, "bbcdefghijklmnopqrstuvwx", "Release", "html", 1, true),
    )
    private val anEntry = AgentSearchEntry("e", "Release", com.slopus.happy.ui.components.Ionicon.SettingsOutline) {}

    private fun scoped(scope: SearchScope, query: String, hits: List<SearchHit> = scopeHits, people: Boolean = true) =
        agentSearchResults(feed.copy(spaces = true), query, label, words, listOf(anEntry), listOf(anEntry), scopeSources, SearchAnswer(query, hits), people = people, cloud = true, places = listOf(anEntry), scope = scope, team = team)

    /** Each scope is its own kind: the phone's first, then the server's by name and by words; no actions, settings, pages or Spaces. */
    @Test
    fun aNarrowedScopeShowsOnlyItsKind() {
        fun keys(scope: SearchScope) = scoped(scope, "release").map { it.key }
        assertEquals(listOf("channel:c2", "channel:d1", "channel:c8", "message:c9:m1"), keys(SearchScope.Channels))
        assertEquals(listOf("user:u1", "user:u9"), keys(SearchScope.People))
        assertEquals(listOf("agent:aa1", "agent:at2", "agent:ab9", "message:at1:m2"), keys(SearchScope.Agents))
        // One the phone finds only by the server's words keeps the server's words under it.
        assertEquals(listOf("artifact:r1", "todo:t1", "document:r2"), keys(SearchScope.Artifacts))
        assertEquals("the release on Friday", (scoped(SearchScope.Artifacts, "release").last() as AgentSearchResult.Found).detail)
        val channels = scoped(SearchScope.Channels, "release")
        assertEquals(listOf("release", "Ann Release", "releases", "the release is out"), channels.map { (it as AgentSearchResult.Found).title })
        assertEquals(listOf("Channel", "Direct message", "Channel · not joined", "Channel"), channels.map { (it as AgentSearchResult.Found).detail })
        assertEquals(listOf(true, false, false, false) to listOf(false, false, false, true), channels.map { (it as AgentSearchResult.Found).place.first } to channels.map { (it as AgentSearchResult.Found).place.last })
    }

    /** Nothing typed: all the phone holds of the kind, the latest first, and nothing of a server's stale answer. */
    @Test
    fun anUntypedScopeListsWhatThePhoneHolds() {
        fun keys(scope: SearchScope) = scoped(scope, " ").map { it.key }
        assertEquals(listOf("channel:c2", "channel:d1", "channel:c1"), keys(SearchScope.Channels))
        assertEquals(listOf("user:u1", "user:u2"), keys(SearchScope.People))
        assertEquals(listOf("document:r2", "artifact:r1"), keys(SearchScope.Artifacts))
        // Home's own bots, tasks and chats, subtasks under theirs; a project's chats last.
        assertEquals(listOf("agent:at1", "agent:ab1", "agent:ab2"), keys(SearchScope.Agents).take(3))
        assertEquals(listOf("agent:ap1", "agent:aw1"), keys(SearchScope.Agents).takeLast(2))
        assertFalse("agent:as1" in keys(SearchScope.Agents))
        // Everything still shows recents.
        assertEquals(keys(AgentSearch.recent(feed)), scoped(SearchScope.Everything, " ").map { it.key })
    }

    /** A # typed before a channel's name names it all the same. */
    @Test
    fun aChannelIsFoundWithItsHash() {
        assertEquals(listOf("channel:c1"), scoped(SearchScope.Channels, "#gen", emptyList()).map { it.key })
        assertEquals(3, scoped(SearchScope.Channels, "#", emptyList()).size)
    }

    /** Only Happy Cloud has profiles: elsewhere the scope has nobody. */
    @Test
    fun peopleAreHappyClouds() = assertTrue(scoped(SearchScope.People, "release", people = false).isEmpty() && scoped(SearchScope.People, "", people = false).isEmpty())

    /** Everything takes nothing from the scopes: the phone's own channels and people stay out of it, as they were. */
    @Test
    fun everythingIsAsItWas() {
        val shown = agentSearchResults(feed, "release", label, words, emptyList(), emptyList(), scopeSources, null, people = true, cloud = true, team = team).map { it.key }
        assertEquals(agentSearchResults(feed, "release", label, words, emptyList(), emptyList(), scopeSources.copy(channels = emptyList()), null, people = true, cloud = true).map { it.key }, shown)
        assertTrue(shown.none { it.startsWith("channel:") || it.startsWith("user:") })
    }

    /** Fifty of the phone's, and up to fifty more of the server's under them: its answer moves none of the phone's. */
    @Test
    fun aScopeListsFiftyAndTheServersFiftyUnderThem() {
        val many = AgentFeed.derive(catalog(big(70)))
        val hits = (0 until 60).map { SearchHit.Message("message:at1:m$it", it + 1, agentId = "at1", messageId = "m$it", snippet = "number $it") }
        fun shown(remote: SearchAnswer?) = agentSearchResults(many, "number", label, words, emptyList(), emptyList(), remote = remote, cloud = true, scope = SearchScope.Agents).map { it.key }
        val alone = shown(null)
        assertEquals(50, alone.size)
        val both = shown(SearchAnswer("number", hits))
        assertEquals(alone, both.take(50))
        assertEquals(100, both.size)
    }
}
