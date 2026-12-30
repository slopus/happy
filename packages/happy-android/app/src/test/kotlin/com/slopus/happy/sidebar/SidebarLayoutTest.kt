package com.slopus.happy.sidebar

import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentFeedSection
import com.slopus.happy.agent.ConversationKind
import com.slopus.happy.ui.connection.AgentHomeItem
import com.slopus.happy.ui.connection.HomeLanding.Landing
import com.slopus.happy.ui.connection.HomeLanding.Shape
import com.slopus.happy.ui.connection.HomeLayoutBlocks
import com.slopus.happy.ui.connection.HomeLayoutChange
import com.slopus.happy.ui.connection.HomeLayoutSection
import com.slopus.happy.ui.connection.homeLayoutAgrees
import com.slopus.happy.ui.connection.homeLayoutItems
import com.slopus.happy.ui.connection.homeLayoutLanded
import com.slopus.happy.ui.connection.homeLayoutSections
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class SidebarLayoutTest {
    private fun space(
        widgets: List<SidebarWidget> = listOf(SidebarWidget("w1", SidebarWidgetKind.List, listOf("nav:activity", "bot:a"))),
        recents: List<String> = listOf("task:1", "task:2", "channel:c"),
        hidden: List<String> = emptyList(),
    ) = SidebarSpace("s1", "Home", widgets, recents, hidden)

    private fun layout(vararg spaces: SidebarSpace) = SidebarLayout(spaces.toList(), 5)

    @Test fun readsTheServersOrderAndLeavesOutWhatItCannotPlace() {
        val wire = Json.parseToJsonElement(
            """
            {"spaces":[
               {"id":"s2","name":"Work","orderKey":"b","widgets":[]},
               {"id":"s1","name":"Home","orderKey":"a","widgets":[
                  {"id":"w2","kind":"icons","orderKey":"b"},{"id":"w1","kind":"list","orderKey":"a"},{"id":"w9","kind":"shelf","orderKey":"c"}]}],
             "entries":[
               {"spaceId":"s1","item":"task:2","widgetId":null,"orderKey":"b"},
               {"spaceId":"s1","item":"task:1","widgetId":null,"orderKey":"a"},
               {"spaceId":"s1","item":"bot:a","widgetId":"w1","orderKey":"a"},
               {"spaceId":"s1","item":"nav:settings","widgetId":"w1","orderKey":"b"},
               {"spaceId":"s1","item":"bot:b","widgetId":"w9","orderKey":"a"},
               {"spaceId":"s2","item":"bot:a","widgetId":"w1","orderKey":"a"},
               {"spaceId":"s1","item":"channel:c","widgetId":"w2","orderKey":"a"}],
             "hidden":[{"spaceId":"s1","item":"task:3"}],
             "revision":12,"cursor":"x"}
            """,
        )
        val read = SidebarLayout.parse(wire)!!
        assertEquals(12L, read.revision)
        assertEquals(listOf("s1", "s2"), read.spaces.map { it.id })
        val home = read.spaces[0]
        assertEquals(listOf("w1", "w2"), home.widgets.map { it.id })
        assertEquals(listOf("bot:a"), home.widgets[0].items)
        assertEquals(listOf("channel:c"), home.widgets[1].items)
        assertEquals(listOf("task:1", "task:2"), home.recents)
        assertEquals(listOf("task:3"), home.hidden)
        // An entry naming a widget of another space stands nowhere.
        assertEquals(emptyList<String>(), read.spaces[1].recents)
        assertNull(SidebarLayout.parse(JsonPrimitive("no")))
    }

    @Test fun itemKeysAreTheServersGrammarAlone() {
        assertEquals("bot:a1", SidebarItem.read("bot:a1"))
        assertEquals("nav:pipelines", SidebarItem.read("nav:pipelines"))
        assertEquals("quest:q1", SidebarItem.read("quest:q1"))
        assertEquals("nav:quests", SidebarItem.read("nav:quests"))
        // A quest's keys before the rename, as this phone may still hold them, name nothing.
        assertNull(SidebarItem.read("project:q1"))
        assertNull(SidebarItem.read("nav:projects"))
        assertNull(SidebarItem.read("nav:settings"))
        assertNull(SidebarItem.read("shelf:x"))
        assertEquals("folder:x1", SidebarItem.read("folder:x1"))
        assertNull(SidebarItem.read("task:"))
        assertNull(SidebarItem.read(":x"))
    }

    @Test fun movesLandAfterTheItemNamedOrFirst() {
        val start = layout(space())
        val after = start.apply(SidebarOp.MoveItem("s1", "task:1", null, "channel:c", placed = true))
        assertEquals(listOf("task:2", "channel:c", "task:1"), after.spaces[0].recents)
        val first = start.apply(SidebarOp.MoveItem("s1", "channel:c", null, null, placed = true))
        assertEquals(listOf("channel:c", "task:1", "task:2"), first.spaces[0].recents)
        // Across: from the recents into a widget, after one of its items.
        val pinned = start.apply(SidebarOp.MoveItem("s1", "task:2", "w1", "nav:activity", placed = true))
        assertEquals(listOf("nav:activity", "task:2", "bot:a"), pinned.spaces[0].widgets[0].items)
        assertEquals(listOf("task:1", "channel:c"), pinned.spaces[0].recents)
        // After something that isn't there: refused, as the server's 409.
        assertSame(start, start.apply(SidebarOp.MoveItem("s1", "task:1", "w1", "task:9", placed = true)))
    }

    @Test fun pinningGoesLastUnpinningFirstAndAMoveInPlaceIsNothing() {
        val start = layout(space())
        val pinned = start.apply(SidebarOp.MoveItem("s1", "task:2", "w1"))
        assertEquals(listOf("nav:activity", "bot:a", "task:2"), pinned.spaces[0].widgets[0].items)
        val unpinned = pinned.apply(SidebarOp.MoveItem("s1", "bot:a", null))
        assertEquals(listOf("bot:a", "task:1", "channel:c"), unpinned.spaces[0].recents)
        assertSame(start, start.apply(SidebarOp.MoveItem("s1", "task:1", null)))
    }

    @Test fun removingHidesUntilOpenedOrMoved() {
        val start = layout(space())
        val removed = start.apply(SidebarOp.RemoveItem("s1", "bot:a"))
        assertEquals(listOf("nav:activity"), removed.spaces[0].widgets[0].items)
        assertEquals(listOf("bot:a"), removed.spaces[0].hidden)
        assertSame(removed, removed.apply(SidebarOp.RemoveItem("s1", "bot:a")))
        val opened = removed.apply(SidebarOp.OpenItem("s1", "bot:a"))
        assertEquals("bot:a", opened.spaces[0].recents.first())
        assertTrue(opened.spaces[0].hidden.isEmpty())
        // Opening what stands in the space moves nothing.
        assertSame(start, start.apply(SidebarOp.OpenItem("s1", "task:2")))
        // A move shows a hidden one where it is put.
        val moved = removed.apply(SidebarOp.MoveItem("s1", "bot:a", null))
        assertEquals("bot:a", moved.spaces[0].recents.first())
        assertTrue(moved.spaces[0].hidden.isEmpty())
    }

    @Test fun aVisitOpensInEverySpaceAndIsSentWithoutOne() {
        val removed = layout(space()).apply(SidebarOp.RemoveItem("s1", "bot:a"))
        val visited = removed.apply(SidebarOp.VisitItem("bot:a"))
        assertEquals("bot:a", visited.spaces[0].recents.first())
        assertTrue(visited.spaces[0].hidden.isEmpty())
        // What can't be an item here waits for the server's answer.
        assertSame(removed, removed.apply(SidebarOp.VisitItem("unknown:x")))
        val request = SidebarOp.VisitItem("nav:plugins").request("m1") { it }
        assertEquals("/v0/sidebar/entries/open", request.path)
        assertEquals(setOf("item", "mutationId"), request.body.keys)
    }

    @Test fun artifactsVaultsAndSubtasksAreEntriesWhereTheirDataIs() {
        val artifact = com.slopus.happy.artifacts.ArtifactSummary("x", "markdown", "Plan", 1, null, createdAt = 0, updatedAt = 0)
        val vaults = com.slopus.happy.agent.VaultList(listOf(com.slopus.happy.agent.Vault("v", "Files")), loaded = true)
        val placed = listOf("artifact:x", "artifact:gone", "vault:v", "vault:gone", "agent:ag-a1", "agent:private", "nav:inbox", "nav:spaces")
        val rows = com.slopus.happy.ui.connection.sidebarEntryRows(placed, mapOf("x" to artifact), vaults, { id -> "Sub".takeIf { id == "ag-a1" } }, feed())
        assertEquals(setOf("artifact:x", "vault:v", "agent:ag-a1"), rows.keys)
        assertEquals(0, (rows["agent:ag-a1"] as AgentFeedRow.AgentEntry).conversation!!.depth)
        for (key in placed) assertEquals(key, SidebarItem.read(key))
        val blocks = HomeLayoutBlocks.of(feed().let { it.copy(rows = listOf(AgentFeedRow.Inbox(2)) + it.rows, spaces = true) }, entries = rows)
        assertEquals("feed", blocks.blocks["nav:activity"]!!.single().key)
        assertEquals("inbox", blocks.blocks["nav:inbox"]!!.single().key)
        assertEquals(AgentFeedRow.SpacesCatalog, blocks.blocks["nav:spaces"]!!.single())
        assertEquals("agent-entry-ag-a1", blocks.blocks["agent:ag-a1"]!!.single().key)
    }

    @Test fun theQuestsPageIsOneEntryAndAQuestItsOwnTab() {
        val places = feed().let { it.copy(rows = listOf(AgentFeedRow.Section(AgentFeedSection.Places), AgentFeedRow.Quests) + it.rows, quests = true) }
        val quests = listOf(com.slopus.happy.quests.Quest("p1", "One"), com.slopus.happy.quests.Quest("p2", "Two"))
        val blocks = HomeLayoutBlocks.of(places, quests = quests)
        assertEquals(listOf(AgentFeedRow.Quests), blocks.blocks["nav:quests"])
        assertTrue("nav:quests" !in blocks.listed && "quest:p1" !in blocks.listed)
        fun keys(space: SidebarSpace) = homeLayoutItems(homeLayoutSections(space, blocks), blocks).map { it.key }
        // One row, no quest under it; a quest placed is a tab of its own.
        val drawn = keys(space(recents = listOf("nav:quests", "task:1", "quest:p2")))
        assertEquals(listOf("quests", "agent-ag-1", "quest-p2"), drawn.subList(drawn.indexOf("quests"), drawn.indexOf("layout-projects")))
        assertTrue("quest-p1" !in drawn)
        // Pinned as an icon as any other page.
        val tiles = homeLayoutItems(homeLayoutSections(space(widgets = listOf(SidebarWidget("w1", SidebarWidgetKind.Icons, listOf("nav:quests")))), blocks), blocks)
        assertEquals(listOf(AgentFeedRow.Quests), tiles.filterIsInstance<AgentHomeItem.Tiles>().single().rows)
        // Nowhere placed, nowhere drawn; and nowhere where the server shows none.
        assertTrue("quests" !in keys(space()))
        assertNull(HomeLayoutBlocks.of(feed()).blocks["nav:quests"])
    }

    @Test fun aWidgetGoneGivesItsItemsToTheTopOfTheRecents() {
        val gone = layout(space()).apply(SidebarOp.RemoveWidget("s1", "w1"))
        assertTrue(gone.spaces[0].widgets.isEmpty())
        assertEquals(listOf("nav:activity", "bot:a", "task:1", "task:2", "channel:c"), gone.spaces[0].recents)
    }

    private fun split() = layout(
        space(widgets = listOf(SidebarWidget("w1", SidebarWidgetKind.List, listOf("nav:activity", "split:x"))), recents = listOf("task:1", "task:2"))
            .copy(splits = listOf(SidebarSplit("x", "bot:a", "channel:c", 0.4))),
    )

    @Test fun readsSplitsAndLeavesOutAnEntryWhoseSplitIsNotListed() {
        val read = SidebarLayout.parse(
            Json.parseToJsonElement(
                """
                {"spaces":[{"id":"s1","name":"Home","orderKey":"a","widgets":[]}],
                 "entries":[{"spaceId":"s1","item":"split:x","widgetId":null,"orderKey":"a"},{"spaceId":"s1","item":"split:gone","widgetId":null,"orderKey":"b"}],
                 "splits":[{"id":"x","spaceId":"s1","items":["bot:a","task:1"],"ratio":0.4}],"hidden":[],"revision":1}
                """,
            ),
        )!!.spaces.single()
        assertEquals(listOf("split:x"), read.recents)
        assertEquals(listOf(SidebarSplit("x", "bot:a", "task:1", 0.4)), read.splits)
        assertTrue(read.places("task:1"))
    }

    @Test fun aSplitSeparatesMovesAndGoesAsOneAndAHalfTakenOutLeavesTheOther() {
        val start = split()
        val apart = start.apply(SidebarOp.SeparateSplit("s1", "x")).spaces[0]
        assertEquals(listOf("nav:activity", "bot:a", "channel:c"), apart.widgets[0].items)
        assertTrue(apart.splits.isEmpty())
        val moved = start.apply(SidebarOp.MoveItem("s1", "split:x", null, "task:1", placed = true)).spaces[0]
        assertEquals(listOf("task:1", "split:x", "task:2"), moved.recents)
        assertEquals(1, moved.splits.size)
        val out = start.apply(SidebarOp.MoveItem("s1", "bot:a", null)).spaces[0]
        assertEquals(listOf("nav:activity", "channel:c"), out.widgets[0].items)
        assertEquals("bot:a", out.recents.first())
        val hidden = start.apply(SidebarOp.RemoveItem("s1", "split:x")).spaces[0]
        assertEquals(listOf("nav:activity"), hidden.widgets[0].items)
        assertEquals(listOf("bot:a", "channel:c"), hidden.hidden)
        val one = start.apply(SidebarOp.RemoveItem("s1", "channel:c")).spaces[0]
        assertEquals(listOf("nav:activity", "bot:a"), one.widgets[0].items)
        assertEquals(listOf("channel:c"), one.hidden)
        assertSame(start, start.apply(SidebarOp.OpenItem("s1", "bot:a")))
        // Icons and avatars never hold one.
        val icons = start.apply(SidebarOp.CreateWidget("s1", "w2", SidebarWidgetKind.Icons, null))
        assertSame(icons, icons.apply(SidebarOp.MoveItem("s1", "split:x", "w2")))
    }

    @Test fun theLastSpaceStaysAndLimitsHold() {
        val one = layout(space())
        assertSame(one, one.apply(SidebarOp.RemoveSpace("s1")))
        val two = one.apply(SidebarOp.CreateSpace("local-x", "Work"))
        assertEquals(listOf("s1", "local-x"), two.spaces.map { it.id })
        assertEquals(SidebarLayout.DEFAULT_PINS, two.spaces[1].widgets.single().items)
        assertEquals(listOf("s1"), two.apply(SidebarOp.RemoveSpace("local-x")).spaces.map { it.id })
        val full = SidebarLayout(List(24) { space().copy(id = "s$it") }, 1)
        assertSame(full, full.apply(SidebarOp.CreateSpace("local-y", "More")))
    }

    @Test fun requestsSayWhereAndNameWhatTheServerNamed() {
        val idOf = { id: String -> if (id == "local-w") "w7" else id }
        val placed = SidebarOp.MoveItem("s1", "task:1", "local-w", null, placed = true).request("m1", idOf)
        assertEquals("POST", placed.method)
        assertEquals("/v0/sidebar/entries/move", placed.path)
        assertEquals("w7", (placed.body["widgetId"] as JsonPrimitive).content)
        assertEquals(JsonNull, placed.body["afterItem"])
        assertEquals("m1", (placed.body["mutationId"] as JsonPrimitive).content)
        val unpin = SidebarOp.MoveItem("s1", "task:1", null).request("m2", idOf)
        assertEquals(JsonNull, unpin.body["widgetId"])
        assertFalse(unpin.body.containsKey("afterItem"))
        assertEquals("/v0/sidebar/spaces/s1", SidebarOp.RemoveSpace("s1").request("m3", idOf).path)
        assertEquals("DELETE", SidebarOp.RemoveWidget("s1", "local-w").request("m4", idOf).method)
        assertEquals("/v0/sidebar/widgets/w7", SidebarOp.RemoveWidget("s1", "local-w").request("m4", idOf).path)
        assertTrue(SidebarOp.MoveItem("local-s", "task:1", null).unnamed)
        assertFalse(SidebarOp.MoveItem("local-s", "task:1", null).renamed { "s9" }.unnamed)
    }

    private fun feed(): AgentFeed = AgentFeed(
        loaded = true,
        rows = listOf(
            AgentFeedRow.Section(AgentFeedSection.Places),
            AgentFeedRow.Feed(0),
            AgentFeedRow.Artifacts,
            AgentFeedRow.Plugins,
            AgentFeedRow.Section(AgentFeedSection.Channels),
            AgentFeedRow.Channel("c", "general"),
            AgentFeedRow.Section(AgentFeedSection.Bots),
            AgentFeedRow.Conversation("ag-a", "Researcher", ConversationKind.Bot, 0, botId = "a"),
            AgentFeedRow.Conversation("ag-a1", "Sub", ConversationKind.Subtask, 1, parentId = "ag-a"),
            AgentFeedRow.Section(AgentFeedSection.Tasks),
            AgentFeedRow.Conversation("ag-1", "One", ConversationKind.Task, 0, taskId = "1"),
            AgentFeedRow.Conversation("ag-2", "Two", ConversationKind.Task, 0, taskId = "2"),
            AgentFeedRow.Conversation("ag-3", "Three", ConversationKind.Task, 0, taskId = "3"),
            AgentFeedRow.Section(AgentFeedSection.Projects),
            AgentFeedRow.Folder("p", "Project", 0),
        ),
    )

    @Test fun homesRowsAreTheLayoutsEntriesWithTheirNestedRows() {
        val blocks = HomeLayoutBlocks.of(feed())
        assertEquals(listOf("agent-ag-a", "agent-ag-a1"), blocks.blocks["bot:a"]!!.map { it.key })
        assertEquals("feed", blocks.blocks["nav:activity"]!!.single().key)
        assertEquals(listOf("channel:c", "bot:a", "task:1", "task:2", "task:3"), blocks.listed)
        assertEquals("plugins", blocks.blocks["nav:plugins"]!!.single().key)
        assertEquals(2, blocks.projects.size)
        assertEquals("bot:a", blocks.keyOfRow["agent-ag-a1"])
    }

    @Test fun aSharedSpaceOrAutomatonIsAnEntryOfItsOwn() {
        val shared = AgentFeedRow.Shared(com.slopus.happy.shares.ShareItem.Space("sp"), "Plan", "u2", "Ann", at = 1, new = true)
        val automaton = AgentFeedRow.Shared(com.slopus.happy.shares.ShareItem.Automaton("au"), "Digest", "u2", "Ann", at = 1, new = false, agentId = "ag-au")
        val base = feed()
        val blocks = HomeLayoutBlocks.of(base.copy(rows = base.rows.take(11) + shared + automaton + base.rows.drop(11)))
        assertEquals("space:sp", blocks.keyOfRow["shared-space:sp"])
        assertEquals("automaton:au", blocks.keyOfRow["shared-automaton:au"])
        assertEquals(listOf("channel:c", "bot:a", "task:1", "space:sp", "automaton:au", "task:2", "task:3"), blocks.listed)
        // Placed nowhere, they show first in recents, as every unplaced entry does.
        val sections = homeLayoutSections(space(recents = listOf("task:1", "task:2", "task:3", "channel:c")), blocks)
        assertEquals(listOf("space:sp", "automaton:au", "task:1", "task:2", "task:3", "channel:c"), sections.last().keys)
    }

    @Test fun whatTheServerHasNotPlacedComesFirstAndHiddenStaysOut() {
        val blocks = HomeLayoutBlocks.of(feed())
        val space = space(recents = listOf("task:1", "channel:c"), hidden = listOf("task:2"))
        val sections = homeLayoutSections(space, blocks)
        assertEquals(listOf("w1", HomeLayoutSection.RECENTS), sections.map { it.id })
        assertEquals(listOf("nav:activity", "bot:a"), sections[0].keys)
        assertEquals(listOf("task:3", "task:1", "channel:c"), sections[1].keys)
        // Dropped under the unplaced one, the move is said against the placed ones: first.
        val (dropped, first) = homeLayoutLanded(space, sections, "channel:c", Landing.Place(null, 1), "local-w")
        assertEquals(listOf("task:3", "channel:c", "task:1"), dropped[1].keys)
        assertEquals(HomeLayoutChange.Item("channel:c", null, null), first)
        assertEquals(HomeLayoutChange.Item("bot:a", null, "channel:c"), homeLayoutLanded(space, sections, "bot:a", Landing.Place(null, 3), "local-w").second)
    }

    @Test fun aSpacesCardsAreItsWidgetsThenItsRecents() {
        val blocks = HomeLayoutBlocks.of(feed())
        val space = space(
            widgets = listOf(
                SidebarWidget("w1", SidebarWidgetKind.Icons, listOf("bot:a", "channel:c")),
                SidebarWidget("w2", SidebarWidgetKind.List, emptyList()),
            ),
            recents = listOf("task:1", "task:2", "task:3"),
        )
        val items = homeLayoutItems(homeLayoutSections(space, blocks), blocks)
        assertEquals(
            listOf(
                "layout-w1", "layout-tiles-w1",
                "layout-w2", "layout-empty-w2",
                "layout-tasks", "section-tasks", "agent-ag-1", "agent-ag-2", "agent-ag-3",
                "layout-projects", "section-projects", "folder-p",
            ),
            items.map { it.key },
        )
        assertEquals(listOf("agent-ag-a", "channel-c"), (items[1] as AgentHomeItem.Tiles).rows.map { it.key })
        val rows = items.filterIsInstance<AgentHomeItem.Row>().associateBy { it.key }
        assertTrue(rows.getValue("agent-ag-1").first && !rows.getValue("agent-ag-1").last)
        assertTrue(rows.getValue("agent-ag-3").last)
        // Each of the two widgets has a handle, to move it over the other; one alone has none.
        assertTrue(items.filterIsInstance<AgentHomeItem.LayoutGap>().filter { it.sectionId.startsWith("w") }.all { it.handle })
        val alone = homeLayoutItems(homeLayoutSections(space(), blocks), blocks)
        assertFalse(alone.any { (it as? AgentHomeItem.LayoutGap)?.handle == true })
    }

    @Test fun readsAvatarsWidgetsAndTheyTakeThreeOfAnythingButASplitOrAFolder() {
        val wire = Json.parseToJsonElement(
            """
            {"spaces":[{"id":"s1","name":"Home","orderKey":"a","widgets":[
                  {"id":"w1","kind":"list","orderKey":"b"},{"id":"wa","kind":"avatars","orderKey":"a"}]}],
             "entries":[
               {"spaceId":"s1","item":"bot:a","widgetId":"wa","orderKey":"a"},
               {"spaceId":"s1","item":"bot:b","widgetId":"wa","orderKey":"b"},
               {"spaceId":"s1","item":"task:1","widgetId":null,"orderKey":"a"},
               {"spaceId":"s1","item":"bot:c","widgetId":null,"orderKey":"b"},
               {"spaceId":"s1","item":"bot:d","widgetId":null,"orderKey":"c"}],
             "revision":3}
            """,
        )
        val start = SidebarLayout.parse(wire)!!
        val avatars = start.spaces[0].widgets.first()
        assertEquals(SidebarWidget("wa", SidebarWidgetKind.Avatars, listOf("bot:a", "bot:b")), avatars)
        assertTrue(start.spaces[0].pinsAsAvatar("bot:c"))
        assertTrue(start.spaces[0].pinsAsAvatar("task:1"))
        assertEquals(listOf("bot:a", "bot:b", "task:1"), start.apply(SidebarOp.MoveItem("s1", "task:1", "wa")).spaces[0].widgets[0].items)
        // A split or a folder is refused, as the server's not_a_list.
        for (group in listOf("split:x", "folder:f")) {
            assertFalse(start.spaces[0].pinsAsAvatar(group))
            assertFalse(avatars.admits(group))
            assertFalse(avatars.copy(kind = SidebarWidgetKind.Icons).admits(group))
            assertTrue(avatars.copy(kind = SidebarWidgetKind.List).admits(group))
        }
        val full = start.apply(SidebarOp.MoveItem("s1", "bot:c", "wa", "bot:a", placed = true))
        assertEquals(listOf("bot:a", "bot:c", "bot:b"), full.spaces[0].widgets[0].items)
        assertFalse(full.spaces[0].pinsAsAvatar("bot:d"))
        // A fourth is refused, as too_many_avatars; within a full one the order still changes.
        assertSame(full, full.apply(SidebarOp.MoveItem("s1", "bot:d", "wa")))
        val reordered = full.apply(SidebarOp.MoveItem("s1", "bot:b", "wa", null, placed = true))
        assertEquals(listOf("bot:b", "bot:a", "bot:c"), reordered.spaces[0].widgets[0].items)
        // Out of it, there is room again.
        assertTrue(full.apply(SidebarOp.MoveItem("s1", "bot:a", null)).spaces[0].pinsAsAvatar("bot:d"))
    }

    @Test fun aWidgetMadeHereGoesAfterTheOneNamedOrFirst() {
        val start = layout(space())
        val first = start.apply(SidebarOp.CreateWidget("s1", "local-a", SidebarWidgetKind.Avatars, null))
        assertEquals(listOf("local-a", "w1"), first.spaces[0].widgets.map { it.id })
        val after = first.apply(SidebarOp.CreateWidget("s1", "local-b", SidebarWidgetKind.Icons, "local-a"))
        assertEquals(listOf("local-a", "local-b", "w1"), after.spaces[0].widgets.map { it.id })
        assertSame(start, start.apply(SidebarOp.CreateWidget("s1", "local-c", SidebarWidgetKind.List, "w9")))
        val request = SidebarOp.CreateWidget("s1", "local-a", SidebarWidgetKind.Avatars, null).request("m1") { it }
        assertEquals("/v0/sidebar/spaces/s1/widgets", request.path)
        assertEquals("avatars", (request.body["kind"] as JsonPrimitive).content)
        assertTrue(request.body.containsKey("afterWidgetId"))
        assertEquals(JsonNull, request.body["afterWidgetId"])
    }

    @Test fun anAvatarsWidgetsTilesAreLargeAndTheGapsAroundTilesTight() {
        val blocks = HomeLayoutBlocks.of(feed())
        val space = space(
            widgets = listOf(
                SidebarWidget("wa", SidebarWidgetKind.Avatars, listOf("bot:a")),
                SidebarWidget("w1", SidebarWidgetKind.List, listOf("nav:activity")),
            ),
            recents = listOf("task:1"),
        )
        val sections = homeLayoutSections(space, blocks)
        assertTrue(sections[0].tiles && sections[0].large)
        assertFalse(sections[1].tiles)
        val items = homeLayoutItems(sections, blocks)
        assertEquals(listOf("layout-wa", "layout-tiles-wa", "layout-w1", "feed", "layout-tasks", "section-tasks"), items.map { it.key }.take(6))
        val tiles = items[1] as AgentHomeItem.Tiles
        assertTrue(tiles.large)
        assertEquals(listOf("agent-ag-a"), tiles.rows.map { it.key })
        // The first gap is the list's top; the one after the grid is the tiles' own.
        assertTrue((items[0] as AgentHomeItem.LayoutGap).first)
        assertTrue((items[2] as AgentHomeItem.LayoutGap).tight)
        assertFalse((items[4] as AgentHomeItem.LayoutGap).tight)
    }

    /** Nothing where it stands, and the first large one goes into it, wherever it is let go, rather than into a second. */
    @Test fun anEmptyAvatarsWidgetIsDrawnNowhereAndTakesTheFirstLargeOne() {
        val blocks = HomeLayoutBlocks.of(feed())
        val space = space(
            widgets = listOf(
                SidebarWidget("wa", SidebarWidgetKind.Avatars, emptyList()),
                SidebarWidget("w1", SidebarWidgetKind.List, listOf("nav:activity")),
            ),
            recents = listOf("bot:a", "task:1"),
        )
        val sections = homeLayoutSections(space, blocks)
        val rest = homeLayoutItems(sections, blocks)
        assertEquals(listOf("layout-w1", "feed"), rest.map { it.key }.take(2))
        assertTrue((rest[0] as AgentHomeItem.LayoutGap).first)
        assertFalse("nothing to move it among", (rest[0] as AgentHomeItem.LayoutGap).handle)
        assertFalse(rest.any { it.key.endsWith("-wa") })
        val (landed, change) = homeLayoutLanded(space, sections, "bot:a", Landing.Apart(Shape.Avatar, "w1"), "local-w")
        assertEquals(HomeLayoutChange.Apart("bot:a", SidebarWidgetKind.Avatars, "w1", "local-w"), change)
        assertEquals(listOf("w1", "local-w", null), landed.map { it.widget?.id })
        // An empty list or icons widget keeps its hint card.
        val list = space(widgets = listOf(SidebarWidget("w2", SidebarWidgetKind.Icons, emptyList())))
        assertTrue(homeLayoutItems(homeLayoutSections(list, blocks), blocks).any { it.key == "layout-empty-w2" })
    }

    // What letting go does to the cards, and the change it is said as.

    private val pinned = space(
        widgets = listOf(
            SidebarWidget("l", SidebarWidgetKind.List, listOf("nav:activity", "nav:plugins")),
            SidebarWidget("i", SidebarWidgetKind.Icons, listOf("channel:c")),
            SidebarWidget("v", SidebarWidgetKind.Avatars, listOf("bot:a")),
        ),
        recents = listOf("task:1", "task:2", "task:3"),
    )

    /** Lets [key] go at [landing] in [space], and checks that the store's own cards agree with the ones shown, before the server says anything. */
    private fun land(key: String, landing: Landing, space: SidebarSpace = pinned): Pair<List<HomeLayoutSection>, HomeLayoutChange?> {
        val blocks = HomeLayoutBlocks.of(feed())
        val sections = homeLayoutSections(space, blocks)
        val (landed, change) = homeLayoutLanded(space, sections, key, landing, "local-w")
        if (change == null) return (landed to change).also { assertSame(sections, landed) }
        val from = space.widgetOf(key)
        var layout = layout(space)
        when (change) {
            is HomeLayoutChange.Item -> layout = layout.apply(SidebarOp.MoveItem("s1", key, change.place, change.after, placed = true))
            is HomeLayoutChange.Apart -> layout = layout.apply(SidebarOp.CreateWidget("s1", change.widgetId, change.kind, change.after)).apply(SidebarOp.MoveItem("s1", key, change.widgetId, null, placed = true))
            is HomeLayoutChange.Widget -> Unit
        }
        if (from != null && layout.spaces[0].widgets.first { it.id == from.id }.items.isEmpty()) layout = layout.apply(SidebarOp.RemoveWidget("s1", from.id))
        val home = homeLayoutSections(layout.spaces[0], blocks)
        assertEquals(home.map { it.id to it.keys }, landed.map { it.id to it.keys })
        assertTrue(homeLayoutAgrees(landed, home, change))
        assertFalse("not before it is there", homeLayoutAgrees(landed, sections, change))
        return landed to change
    }

    @Test fun lettingGoSaysWhereAndMovesOnlyThat() {
        assertEquals(HomeLayoutChange.Item("task:2", "l", "nav:activity"), land("task:2", Landing.Place("l", 1)).second)
        assertEquals("from the recents into the icons", HomeLayoutChange.Item("task:2", "i", "channel:c"), land("task:2", Landing.Place("i", 1)).second)
        assertEquals("a pinned one down into the list is unpinned", HomeLayoutChange.Item("nav:plugins", null, "task:1"), land("nav:plugins", Landing.Place(null, 1)).second)
        assertEquals("within its own place", HomeLayoutChange.Item("task:3", null, null), land("task:3", Landing.Place(null, 0)).second)
        // Where it stands already, nothing is asked.
        assertNull(land("task:2", Landing.Home).second)
        assertNull(land("task:2", Landing.Place(null, 1)).second)
        assertNull(land("nav:plugins", Landing.Place("l", 1)).second)
    }

    @Test fun theLastOneOutTakesItsWidgetAlong() {
        // The small icon into the avatars' grid, and the large one among the icons.
        assertEquals(listOf("l", "v", "recents"), land("channel:c", Landing.Place("v", 1)).first.map { it.id })
        assertEquals(listOf("l", "i", "recents"), land("bot:a", Landing.Place("i", 0)).first.map { it.id })
        assertEquals(listOf("l", "v", "recents"), land("channel:c", Landing.Place(null, 0)).first.map { it.id })
    }

    @Test fun aFormThatStartsAWidgetPutsItWhereTheLineIs() {
        val (cards, change) = land("task:1", Landing.Apart(Shape.Icon, "l"))
        assertEquals(HomeLayoutChange.Apart("task:1", SidebarWidgetKind.Icons, "l", "local-w"), change)
        assertEquals(listOf("l", "local-w", "i", "v", "recents"), cards.map { it.id })
        assertEquals(listOf("local-w", "l", "i", "v", "recents"), land("task:1", Landing.Apart(Shape.Icon, null)).first.map { it.id })
        assertEquals("after the widget it was the last of", listOf("l", "local-w", "v", "recents"), land("channel:c", Landing.Apart(Shape.Chip, "i")).first.map { it.id })
    }

    @Test fun aWholeWidgetGoesAfterAnotherOrFirst() {
        val blocks = HomeLayoutBlocks.of(feed())
        val sections = homeLayoutSections(pinned, blocks)
        val (cards, change) = homeLayoutLanded(sections, "l", "v")
        assertEquals(HomeLayoutChange.Widget("l", "v"), change)
        assertEquals(listOf("i", "v", "l", "recents"), cards.map { it.id })
        assertEquals(listOf("v", "l", "i", "recents"), homeLayoutLanded(sections, "v", null).first.map { it.id })
        for (stays in listOf("i" to "l", "i" to "i", "l" to null)) assertNull("$stays", homeLayoutLanded(sections, stays.first, stays.second).second)
        val moved = layout(pinned).apply(SidebarOp.MoveWidget("s1", "l", "v")).spaces[0]
        assertTrue(homeLayoutAgrees(cards, homeLayoutSections(moved, blocks), change!!))
        assertFalse(homeLayoutAgrees(cards, sections, change))
    }

    /** What came to the recents meanwhile doesn't keep the cards from agreeing, as long as it stands under the same one. */
    @Test fun othersMayComeMeanwhile() {
        val blocks = HomeLayoutBlocks.of(feed())
        val (landed, change) = land("task:3", Landing.Place(null, 1))
        val raised = pinned.copy(recents = listOf("nav:artifacts", "task:1", "task:3", "task:2"))
        assertTrue(homeLayoutAgrees(landed, homeLayoutSections(raised, blocks), change!!))
        val elsewhere = pinned.copy(recents = listOf("task:3", "task:1", "task:2"))
        assertFalse(homeLayoutAgrees(landed, homeLayoutSections(elsewhere, blocks), change))
    }

    @Test fun theServerRefusesWhatAnAvatarsWidgetCannotTake() = runTest {
        val server = SidebarFixtureServer(listOf("bot:a", "bot:b", "bot:c", "bot:d", "task:1"))
        server.call("GET", SidebarOp.PATH, null)
        val made = server.call("POST", "/v0/sidebar/spaces/home/widgets", Json.parseToJsonElement("""{"kind":"avatars","afterWidgetId":null}"""))
        val widgetId = (made["widgetId"] as JsonPrimitive).content
        assertEquals(widgetId, server.held.spaces[0].widgets.first().id)
        fun move(item: String) = Json.parseToJsonElement("""{"spaceId":"home","item":"$item","widgetId":"$widgetId"}""")
        for (bot in listOf("bot:a", "bot:b", "bot:c")) server.call("POST", "/v0/sidebar/entries/move", move(bot))
        val split = runCatching { server.call("POST", "/v0/sidebar/entries/move", move("split:x")) }.exceptionOrNull() as com.slopus.happy.agent.AgentApiException
        assertEquals(400 to "not_a_list", split.status to split.code)
        val tooMany = runCatching { server.call("POST", "/v0/sidebar/entries/move", move("bot:d")) }.exceptionOrNull() as com.slopus.happy.agent.AgentApiException
        assertEquals(400 to "too_many_avatars", tooMany.status to tooMany.code)
        assertEquals(listOf("bot:a", "bot:b", "bot:c"), server.held.spaces[0].widgets.first().items)
    }

    @Test fun pinningAsALargeAvatarMakesTheWidgetLastAndStopsWhenFull() = runTest {
        val rig = Rig(this, implicit = listOf("bot:a", "bot:b", "bot:c", "bot:d", "task:1"))
        runCurrent()
        for (item in listOf("bot:a", "task:1", "bot:c")) assertTrue(rig.store.pin(item, SidebarWidgetKind.Avatars))
        settle()
        val avatars = rig.server.held.spaces[0].widgets.last()
        assertEquals(2, rig.server.held.spaces[0].widgets.size)
        assertEquals(SidebarWidgetKind.Avatars, avatars.kind)
        assertEquals("each at the end", listOf("bot:a", "task:1", "bot:c"), avatars.items)
        val sent = rig.server.asked.size
        assertFalse(rig.store.pin("bot:d", SidebarWidgetKind.Avatars))
        assertFalse(rig.store.move("bot:d", avatars.id, "bot:a"))
        settle()
        assertEquals(sent, rig.server.asked.size)
        assertFalse(rig.store.state.value.failed)
    }

    // The store over the server in memory.

    /** Background work (the store's reads and writes) runs on its own clock: let it all happen. */
    private fun TestScope.settle() {
        advanceTimeBy(10_000)
        runCurrent()
    }

    private class Rig(scope: TestScope, implicit: List<String> = listOf("bot:a", "task:1", "task:2")) {
        val server = SidebarFixtureServer(implicit)
        var kept: JsonObject? = null
        var ids = 0
        val store = SidebarLayoutStore(server::call, server.events, scope.backgroundScope, kept = { kept }, keep = { kept = it }, newId = { "id${++ids}" }, retryAfter = 100)
        val following = scope.backgroundScope.launch { store.follow() }
    }

    @Test fun readsOnHelloAndKeepsWhatItRead() = runTest {
        val rig = Rig(this)
        runCurrent()
        val state = rig.store.state.value
        assertTrue(state.loaded)
        assertEquals(listOf("bot:a", "task:1", "task:2"), state.space.recents)
        assertEquals(SidebarLayout.DEFAULT_PINS, state.space.widgets.single().items)
        assertEquals(rig.server.held.revision, SidebarLayout.parse(rig.kept!!["sidebar"])!!.revision)
    }

    @Test fun aMoveShowsAtOnceAndTheAnswerMovesNothing() = runTest {
        val rig = Rig(this)
        runCurrent()
        rig.server.latency = 500
        assertTrue(rig.store.move("task:2", null, null))
        val shown = rig.store.state.value.space
        assertEquals(listOf("task:2", "bot:a", "task:1"), shown.recents)
        settle()
        assertEquals(shown, rig.store.state.value.space)
        assertEquals(listOf("task:2", "bot:a", "task:1"), rig.server.held.spaces[0].recents)
        // Moved where it already is, nothing is sent.
        val sent = rig.server.asked.size
        assertFalse(rig.store.move("task:2", null, null))
        assertEquals(sent, rig.server.asked.size)
    }

    @Test fun changesGoInOrderAndFollowWhatTheServerNamed() = runTest {
        val rig = Rig(this)
        runCurrent()
        rig.server.latency = 300
        rig.store.pin("task:1", SidebarWidgetKind.Icons)
        // Made here, a widget goes last.
        val local = rig.store.state.value.space.widgets.last()
        assertTrue(local.id.startsWith(SidebarOp.LOCAL))
        assertEquals(listOf("task:1"), local.items)
        rig.store.move("bot:a", local.id, "task:1")
        settle()
        val icons = rig.server.held.spaces[0].widgets.last()
        assertEquals(SidebarWidgetKind.Icons, icons.kind)
        assertEquals(listOf("task:1", "bot:a"), icons.items)
        assertEquals(icons, rig.store.state.value.space.widgets.last())
        assertEquals(JsonPrimitive("w-home"), rig.server.asked[0].third!!["afterWidgetId"])
        // Each change once, in order, the second naming the server's widget.
        assertEquals(listOf("/v0/sidebar/spaces/home/widgets", "/v0/sidebar/entries/move", "/v0/sidebar/entries/move"), rig.server.asked.map { it.second })
        assertEquals(icons.id, (rig.server.asked[2].third!!["widgetId"] as JsonPrimitive).content)
    }

    @Test fun pinningJoinsTheEnd() = runTest {
        val rig = Rig(this)
        runCurrent()
        for (item in listOf("task:1", "bot:a")) rig.store.pin(item, SidebarWidgetKind.List)
        assertEquals(SidebarLayout.DEFAULT_PINS + listOf("task:1", "bot:a"), rig.store.state.value.space.widgets.single().items)
        settle()
        assertEquals(SidebarLayout.DEFAULT_PINS + listOf("task:1", "bot:a"), rig.server.held.spaces[0].widgets.single().items)
    }

    /** The last item out of a widget takes it along, in one change; put back, the widget is made again where it was. */
    @Test fun theLastItemOutTakesItsWidgetAndUndoMakesItAgain() = runTest {
        val rig = Rig(this)
        runCurrent()
        rig.store.pin("task:1", SidebarWidgetKind.Icons)
        settle()
        val icons = rig.store.state.value.space.widgets.last()
        rig.store.remove("task:1")
        assertEquals(1, rig.store.state.value.space.widgets.size)
        settle()
        assertEquals(1, rig.server.held.spaces[0].widgets.size)
        rig.store.restore("task:1", icons, "w-home", null)
        settle()
        val again = rig.server.held.spaces[0].widgets.last()
        assertEquals(SidebarWidgetKind.Icons to listOf("task:1"), again.kind to again.items)
        assertTrue(rig.server.held.spaces[0].hidden.isEmpty())
    }

    @Test fun aLargeAvatarTakesTheEmptyAvatarsWidget() = runTest {
        val rig = Rig(this)
        runCurrent()
        rig.store.addWidget(SidebarWidgetKind.Avatars)
        rig.store.addWidget(SidebarWidgetKind.Icons)
        settle()
        val avatars = rig.server.held.spaces[0].widgets[1].id
        assertTrue(rig.store.pinApart("bot:a", SidebarWidgetKind.Avatars, null, "local-shown"))
        // It keeps the ID it was let go under, and moves to where it was.
        assertEquals("local-shown", rig.store.state.value.madeAs[avatars])
        settle()
        val widgets = rig.server.held.spaces[0].widgets
        assertEquals(3, widgets.size)
        assertEquals(SidebarWidget(avatars, SidebarWidgetKind.Avatars, listOf("bot:a")), widgets.first())
    }

    /** Named by the server, a widget made here is still drawn under the ID it was first shown by, so its rows stay the same rows. */
    @Test fun aWidgetNamedByTheServerKeepsTheIdItWasDrawnUnder() = runTest {
        val rig = Rig(this)
        runCurrent()
        rig.server.latency = 300
        val local = rig.store.newWidgetId()
        assertTrue(rig.store.pinApart("task:1", SidebarWidgetKind.Icons, "w-home", local))
        fun drawn() = rig.store.state.value.let { state ->
            val blocks = HomeLayoutBlocks(state.space.places().associateWith { listOf(AgentFeedRow.Plugins) }, emptyList())
            homeLayoutSections(state.space, blocks, madeAs = state.madeAs).map { it.id to it.keys }
        }
        val before = drawn()
        assertEquals(local, before[1].first)
        repeat(40) {
            advanceTimeBy(50)
            runCurrent()
            assertEquals("at ${it * 50} ms", before, drawn())
        }
        settle()
        assertFalse(rig.store.state.value.space.widgets[1].id.startsWith(SidebarOp.LOCAL))
        assertEquals(before, drawn())
    }

    private fun SidebarSpace.places() = widgets.flatMap { it.items } + recents

    /** A widget and what goes into it are one change: the second refused, the widget goes too, and what follows still goes out. */
    @Test fun aChangeRefusedInPartIsLetGoWhole() = runTest {
        val rig = Rig(this)
        runCurrent()
        rig.server.latency = 100
        assertTrue(rig.store.pinApart("task:1", SidebarWidgetKind.Icons, null))
        // The creation is answered, the move into it is refused.
        advanceTimeBy(150)
        rig.server.refuseNext = "too_many_pinned"
        settle()
        assertTrue(rig.store.state.value.failed)
        assertEquals(listOf("w-home"), rig.server.held.spaces[0].widgets.map { it.id })
        assertEquals(listOf("w-home"), rig.store.state.value.space.widgets.map { it.id })
        assertTrue("task:1" in rig.store.state.value.space.recents)
        // The creation refused, the move is never sent.
        rig.server.refuseNext = "too_many_widgets"
        val sent = rig.server.asked.size
        assertTrue(rig.store.pinApart("task:1", SidebarWidgetKind.Icons, null))
        settle()
        assertEquals(sent + 1, rig.server.asked.size)
        assertEquals(1, rig.server.held.spaces[0].widgets.size)
    }

    /** Sixteen widgets is all a space takes: one more is refused here, whole. */
    @Test fun pastItsLimitASpaceTakesNoOtherWidget() = runTest {
        val rig = Rig(this)
        runCurrent()
        rig.server.latency = 10
        repeat(SidebarLayout.LIMIT_WIDGETS - 1) { rig.store.addWidget(SidebarWidgetKind.List) }
        val before = rig.store.state.value.space
        assertEquals(SidebarLayout.LIMIT_WIDGETS, before.widgets.size)
        assertFalse(rig.store.pinApart("task:1", SidebarWidgetKind.Icons, null))
        assertEquals(before, rig.store.state.value.space)
    }

    @Test fun offlineAChangeWaitsShownAndGoesOnceUnderItsMutationId() = runTest {
        val rig = Rig(this)
        runCurrent()
        rig.server.offline = true
        rig.store.remove("task:1")
        runCurrent()
        assertEquals(listOf("task:1"), rig.store.state.value.space.hidden)
        advanceTimeBy(5_000)
        assertFalse(rig.store.state.value.failed)
        assertEquals(listOf("task:1"), rig.store.state.value.space.hidden)
        rig.server.offline = false
        rig.server.events.emit(AgentEvent(null, AgentEvent.HELLO, JsonObject(emptyMap())))
        settle()
        assertEquals(listOf("task:1"), rig.server.held.spaces[0].hidden)
        assertEquals(1, rig.server.asked.size)
    }

    /** A drag set down sends one move with its widget and the item above it; refused, it goes back. */
    @Test fun aDroppedEntryShowsAtOnceAndGoesBackWhenRefused() = runTest {
        val rig = Rig(this)
        runCurrent()
        rig.server.latency = 500
        rig.server.refuseNext = "too_many_pinned"
        val pinned = rig.store.state.value.space.widgets.single()
        assertTrue(rig.store.move("task:1", pinned.id, SidebarItem.ACTIVITY))
        assertEquals("shown at once", listOf(SidebarItem.ACTIVITY, "task:1", SidebarItem.ARTIFACTS, SidebarItem.AUTOMATIONS), rig.store.state.value.space.widgets.single().items)
        settle()
        val sent = rig.server.asked.single()
        assertEquals("/v0/sidebar/entries/move", sent.second)
        assertEquals("task:1", (sent.third!!["item"] as JsonPrimitive).content)
        assertEquals(pinned.id, (sent.third!!["widgetId"] as JsonPrimitive).content)
        assertEquals(SidebarItem.ACTIVITY, (sent.third!!["afterItem"] as JsonPrimitive).content)
        assertTrue(rig.store.state.value.failed)
        assertEquals("put back", SidebarLayout.DEFAULT_PINS, rig.store.state.value.space.widgets.single().items)
        assertTrue("task:1" in rig.store.state.value.space.recents)
    }

    @Test fun aRefusalIsSaidAndWhatTheServerHoldsIsReadAgain() = runTest {
        val rig = Rig(this)
        runCurrent()
        rig.store.createSpace("Work")
        settle()
        val work = rig.store.state.value.space
        assertEquals("Work", work.name)
        assertFalse(work.id.startsWith(SidebarOp.LOCAL))
        // Someone else deleted it meanwhile: renaming it is refused, and the store reads again.
        rig.server.call("DELETE", "/v0/sidebar/spaces/${work.id}", null)
        rig.store.renameSpace(work.id, "Play")
        settle()
        assertTrue(rig.store.state.value.failed)
        assertEquals(listOf("home"), rig.store.state.value.spaces.map { it.id })
        rig.store.dismissFailure()
        assertFalse(rig.store.state.value.failed)
    }

    @Test fun anUpdateWithANewerRevisionIsReadAndAnOlderOneIsNot() = runTest {
        val rig = Rig(this)
        runCurrent()
        rig.server.raise("task:2")
        settle()
        assertEquals("task:2", rig.store.state.value.space.recents.first())
        val reads = rig.server.reads
        rig.server.events.emit(AgentEvent(null, SidebarLayoutStore.UPDATED, Json.parseToJsonElement("""{"revision":1}""").jsonObject))
        settle()
        assertEquals(reads, rig.server.reads)
    }

    @Test fun theLastSpaceIsNeverDeletedAndADeletedShownSpaceGivesWayToItsNeighbour() = runTest {
        val rig = Rig(this)
        runCurrent()
        rig.store.removeSpace("home")
        assertTrue(rig.server.asked.isEmpty())
        rig.store.createSpace("Work")
        settle()
        val work = rig.store.state.value.space.id
        rig.store.removeSpace(work)
        assertEquals("home", rig.store.state.value.space.id)
        settle()
        assertEquals(listOf("home"), rig.server.held.spaces.map { it.id })
    }

    @Test fun keptLayoutDrawsBeforeTheFirstRead() = runTest {
        val first = Rig(this)
        runCurrent()
        first.store.move("task:2", null, null)
        settle()
        val kept = first.kept
        val again = SidebarLayoutStore({ _, _, _ -> throw java.io.IOException("offline") }, first.server.events, backgroundScope, kept = { kept })
        runCurrent()
        assertTrue(again.state.value.loaded)
        assertEquals("task:2", again.state.value.space.recents.first())
    }
}
