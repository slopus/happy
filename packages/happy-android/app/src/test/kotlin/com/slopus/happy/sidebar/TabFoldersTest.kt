package com.slopus.happy.sidebar

import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentFeedSection
import com.slopus.happy.agent.ConversationKind
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.agent.HappyShareLinks
import com.slopus.happy.agent.HappyUrls
import com.slopus.happy.ui.connection.AgentHomeItem
import com.slopus.happy.ui.connection.HomeLanding
import com.slopus.happy.ui.connection.HomeLayoutBlocks
import com.slopus.happy.ui.connection.HomeLayoutChange
import com.slopus.happy.ui.connection.HomeLayoutSection
import com.slopus.happy.ui.connection.homeLayoutLanded
import com.slopus.happy.ui.connection.homeLayoutItems
import com.slopus.happy.ui.connection.homeLayoutSections
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/** Tab folders (happy-cluster docs/sidebar-layout.md, "Folders"): read, laid over, sent, drawn and linked. */
@OptIn(ExperimentalCoroutinesApi::class)
class TabFoldersTest {
    private val launch = SidebarFolder("f1", "Launch", listOf("task:2", "channel:c"))

    private fun layout(
        widgets: List<SidebarWidget> = listOf(
            SidebarWidget("w1", SidebarWidgetKind.List, listOf("nav:activity", "folder:f1")),
            SidebarWidget("w2", SidebarWidgetKind.Icons, listOf("bot:b")),
        ),
        recents: List<String> = listOf("task:1", "bot:a", "task:3"),
        folders: List<SidebarFolder> = listOf(launch),
        splits: List<SidebarSplit> = emptyList(),
    ) = SidebarLayout(listOf(SidebarSpace("s1", "Home", widgets, recents, splits = splits)), 5, folders)

    private val SidebarLayout.home get() = spaces[0]
    private fun SidebarLayout.folder(id: String) = folders.first { it.id == id }

    @Test fun readsFoldersAndLeavesOutAnEntryWhoseFolderIsNotListed() {
        val wire = Json.parseToJsonElement(
            """
            {"spaces":[{"id":"s1","name":"Home","orderKey":"a","widgets":[{"id":"w1","kind":"list","orderKey":"a"}]}],
             "entries":[
               {"spaceId":"s1","item":"folder:f1","widgetId":"w1","orderKey":"a"},
               {"spaceId":"s1","item":"folder:gone","widgetId":null,"orderKey":"a"},
               {"spaceId":"s1","item":"task:1","widgetId":null,"orderKey":"b"}],
             "folders":[{"id":"f1","name":"Launch","items":["task:2","nav:settings","split:x","channel:c"],"createdBy":"u1","revision":3,"shared":true}],
             "revision":9}
            """,
        )
        val read = SidebarLayout.parse(wire)!!
        assertEquals(listOf("folder:f1"), read.home.widgets[0].items)
        assertEquals(listOf("task:1"), read.home.recents)
        // What the app can't name, and a split, are left out of it.
        assertEquals(listOf(SidebarFolder("f1", "Launch", listOf("task:2", "channel:c"), "u1", 3, shared = true)), read.folders)
        assertEquals(launch.copy(createdBy = "u1", revision = 3, shared = true), read.folderOf(read.home, "channel:c"))
    }

    @Test fun aFolderStandsInAListOrTheRecentsNeverAmongIconsOrAvatars() {
        assertFalse(SidebarWidget("w", SidebarWidgetKind.Icons, emptyList()).admits("folder:f1"))
        assertFalse(SidebarWidget("w", SidebarWidgetKind.Avatars, emptyList()).admits("folder:f1"))
        assertTrue(SidebarWidget("w", SidebarWidgetKind.List, emptyList()).admits("folder:f1"))
        val start = layout()
        assertSame(start, start.apply(SidebarOp.MoveItem("s1", "folder:f1", "w2", null, placed = true)))
        val unpinned = start.apply(SidebarOp.MoveItem("s1", "folder:f1", null, null, placed = true))
        assertEquals(listOf("folder:f1", "task:1", "bot:a", "task:3"), unpinned.home.recents)
        assertEquals(listOf("nav:activity"), unpinned.home.widgets[0].items)
    }

    @Test fun aNewFolderStandsWhereItsFirstItemStoodAndItsItemsLeaveTheirPlaces() {
        val made = layout().apply(SidebarOp.CreateFolder("s1", "f2", "Ideas", listOf("bot:a", "task:3", "channel:c")))
        assertEquals(listOf("task:1", "folder:f2"), made.home.recents)
        assertEquals(listOf("bot:a", "task:3", "channel:c"), made.folder("f2").items)
        // An item in another folder here leaves it.
        assertEquals(listOf("task:2"), made.folder("f1").items)
        // The first among icons: on top of the recents; none at all, too.
        assertEquals("folder:f3", layout().apply(SidebarOp.CreateFolder("s1", "f3", "Bots", listOf("bot:b"))).home.recents.first())
        assertEquals("folder:f4", layout().apply(SidebarOp.CreateFolder("s1", "f4", "Empty")).home.recents.first())
        // A split's half: the folder takes the split's place, the other half right after it.
        val split = layout(recents = listOf("task:1", "split:x"), splits = listOf(SidebarSplit("x", "bot:a", "task:3")))
            .apply(SidebarOp.CreateFolder("s1", "f5", "F", listOf("bot:a")))
        assertEquals(listOf("task:1", "task:3", "folder:f5"), split.home.recents)
        assertTrue(split.home.splits.isEmpty())
        // A first item in another folder here: on top of the recents.
        assertEquals(listOf("folder:f7", "task:1", "bot:a", "task:3"), layout().apply(SidebarOp.CreateFolder("s1", "f7", "F", listOf("task:2"))).home.recents)
        // No folder or split goes in.
        val start = layout()
        assertSame(start, start.apply(SidebarOp.CreateFolder("s1", "f6", "F", listOf("folder:f1"))))
    }

    @Test fun itemsMoveInReorderAndLeaveForEveryone() {
        val start = layout()
        // From the recents, last; reordered within; out by a move in the space, which places it.
        val moved = start.apply(SidebarOp.MoveFolderItem("s1", "f1", "bot:a"))
        assertEquals(listOf("task:2", "channel:c", "bot:a"), moved.folder("f1").items)
        assertEquals(listOf("task:1", "task:3"), moved.home.recents)
        assertSame(moved, moved.apply(SidebarOp.MoveFolderItem("s1", "f1", "bot:a")))
        val reordered = moved.apply(SidebarOp.MoveFolderItem("s1", "f1", "bot:a", null, placed = true))
        assertEquals(listOf("bot:a", "task:2", "channel:c"), reordered.folder("f1").items)
        assertSame(reordered, reordered.apply(SidebarOp.MoveFolderItem("s1", "f1", "bot:a", "nope", placed = true)))
        val out = reordered.apply(SidebarOp.MoveItem("s1", "channel:c", null, "task:1", placed = true))
        assertEquals(listOf("bot:a", "task:2"), out.folder("f1").items)
        assertEquals(listOf("task:1", "channel:c", "task:3"), out.home.recents)
        // Taken out with items/remove it stands right after the folder; removed from the sidebar, it is hidden.
        val removed = start.apply(SidebarOp.RemoveFolderItem("s1", "f1", "task:2"))
        assertEquals(listOf("nav:activity", "folder:f1", "task:2"), removed.home.widgets[0].items)
        val hidden = start.apply(SidebarOp.RemoveItem("s1", "task:2"))
        assertEquals(listOf("channel:c"), hidden.folder("f1").items)
        assertEquals(listOf("task:2"), hidden.home.hidden)
        // Opening an item in a folder standing here places it nowhere else.
        assertSame(start, start.apply(SidebarOp.OpenItem("s1", "task:2")))
    }

    @Test fun ungroupingPutsItsItemsInItsPlaceAndRenamingRenames() {
        val start = layout()
        val ungrouped = start.apply(SidebarOp.DeleteFolder("s1", "f1"))
        assertEquals(listOf("nav:activity", "task:2", "channel:c"), ungrouped.home.widgets[0].items)
        assertTrue(ungrouped.folders.isEmpty())
        assertEquals("Ship", start.apply(SidebarOp.RenameFolder("s1", "f1", "Ship")).folder("f1").name)
        // Removed from the sidebar, it is hidden here and kept; opened from its link, it is back on top.
        val gone = start.apply(SidebarOp.RemoveItem("s1", "folder:f1"))
        assertEquals(listOf("folder:f1"), gone.home.hidden)
        assertEquals("folder:f1", gone.apply(SidebarOp.OpenItem("s1", "folder:f1")).home.recents.first())
    }

    @Test fun requestsSayWhatChangesAndNameWhatTheServerNamed() {
        val named = mapOf("local-f" to "f9")
        fun request(op: SidebarOp) = op.request("m1") { named[it] ?: it }
        val create = request(SidebarOp.CreateFolder("s1", "local-f", "Ideas", listOf("bot:a")))
        assertEquals("POST" to "/v0/sidebar/folders", create.method to create.path)
        assertEquals(JsonArray(listOf(JsonPrimitive("bot:a"))), create.body["items"])
        assertEquals("PATCH" to "/v0/sidebar/folders/f9", request(SidebarOp.RenameFolder("s1", "local-f", "X")).let { it.method to it.path })
        val move = request(SidebarOp.MoveFolderItem("s1", "local-f", "bot:a", null, placed = true))
        assertEquals("/v0/sidebar/folders/f9/items/move", move.path)
        assertEquals(JsonNull, move.body["afterItem"])
        assertEquals(JsonPrimitive("s1"), move.body["spaceId"])
        assertFalse(request(SidebarOp.MoveFolderItem("s1", "f1", "bot:a")).body.containsKey("afterItem"))
        assertEquals("/v0/sidebar/folders/f1/items/remove", request(SidebarOp.RemoveFolderItem("s1", "f1", "bot:a")).path)
        assertEquals("DELETE" to "/v0/sidebar/folders/f9", request(SidebarOp.DeleteFolder("s1", "local-f")).let { it.method to it.path })
        assertEquals(JsonPrimitive("folder:f9"), request(SidebarOp.MoveItem("s1", "folder:local-f", null)).body["item"])
        assertTrue(SidebarOp.MoveItem("s1", "folder:local-f", null).unnamed)
        assertTrue(SidebarOp.DeleteFolder("s1", "local-f").unnamed)
        assertEquals(SidebarOp.DeleteFolder("s1", "f9"), SidebarOp.DeleteFolder("s1", "local-f").renamed { named[it] ?: it })
    }

    private val feed = AgentFeed(
        loaded = true,
        rows = listOf(
            AgentFeedRow.Section(AgentFeedSection.Places),
            AgentFeedRow.Feed(0),
            AgentFeedRow.Inbox(0),
            AgentFeedRow.Section(AgentFeedSection.Channels),
            AgentFeedRow.Channel("c", "general"),
            AgentFeedRow.Section(AgentFeedSection.Bots),
            AgentFeedRow.Conversation("a-a", "Ada", ConversationKind.Bot, 0, botId = "a", picture = "/v0/bots/a/avatar"),
            AgentFeedRow.Conversation("a-b", "Bea", ConversationKind.Bot, 0, botId = "b"),
            AgentFeedRow.Section(AgentFeedSection.Tasks),
            AgentFeedRow.Conversation("a-1", "One", ConversationKind.Task, 0, taskId = "1"),
            AgentFeedRow.Conversation("a-2", "Two", ConversationKind.Task, 0, taskId = "2"),
            AgentFeedRow.Conversation("a-3", "Three", ConversationKind.Task, 0, taskId = "3"),
        ),
    )

    @Test fun anOpenFolderDrawsItsItemsUnderItALevelInAndTheyStandNowhereElse() {
        val start = layout()
        val folders = start.foldersIn(start.home)
        val closed = homeLayoutSections(start.home, HomeLayoutBlocks.of(feed).withFolders(folders, emptySet()), folders)
        assertEquals(listOf("nav:activity", "folder:f1"), closed[0].keys)
        // Listed on its own, an item in the folder is not drawn in the recents.
        assertEquals(listOf("task:1", "bot:a", "task:3"), closed[2].keys)
        val blocks = HomeLayoutBlocks.of(feed).withFolders(folders, setOf("f1"))
        val open = homeLayoutSections(start.home, blocks, folders, setOf("f1"))
        assertEquals(listOf("nav:activity", "folder:f1", "task:2", "channel:c"), open[0].keys)
        assertEquals(mapOf("task:2" to "folder:f1", "channel:c" to "folder:f1"), open[0].nested)
        val rows = homeLayoutItems(open, blocks).filterIsInstance<AgentHomeItem.Row>()
        assertEquals(listOf(false, false, true, true), rows.take(4).map { it.nested })
        val row = blocks.blocks.getValue("folder:f1").single() as AgentFeedRow.TabFolder
        assertEquals(AgentFeedRow.TabFolder("f1", "Launch", null, expanded = true, count = 2), row)
        // Its mark is its first item's own picture: a bot's avatar, not a task's placeholder.
        val pictured = HomeLayoutBlocks.of(feed).withFolders(listOf(launch.copy(items = listOf("bot:a", "task:2"))), emptySet())
        assertEquals("a-a", ((pictured.blocks.getValue("folder:f1").single() as AgentFeedRow.TabFolder).mark as AgentFeedRow.Conversation).agentId)
    }

    private val emoji = """{"kind":"emoji","emoji":"🚀","thumbhash":"t1"}"""
    private val rocket = com.slopus.happy.agent.EntityIcon("/v0/sidebar/folders/f1/avatar", "t1", com.slopus.happy.agent.EntityIconLook.Emoji("🚀"))

    @Test fun aFoldersPictureIsReadOfEveryKindAndNoneOtherwise() {
        fun read(avatar: String?) = SidebarFolder.of(Json.parseToJsonElement("""{"id":"f1","name":"Launch","items":[]${avatar?.let { ",\"avatar\":$it" }.orEmpty()}}"""))!!.icon
        assertEquals(rocket, read(emoji))
        assertEquals(com.slopus.happy.agent.EntityIcon("/v0/sidebar/folders/f1/avatar", "t2"), read("""{"kind":"image","thumbhash":"t2","source":"upload"}"""))
        assertEquals(com.slopus.happy.agent.EntityIconLook.Catalog("rocket", "#ff0000"), read("""{"kind":"icon","source":"catalog","name":"rocket","color":"#ff0000","thumbhash":"t3"}""")!!.look)
        assertEquals(com.slopus.happy.agent.EntityIconLook.Art("boat"), read("""{"kind":"art","name":"boat","thumbhash":"t4"}""")!!.look)
        assertNull(read("null"))
        // An older server says nothing of one, and a kind of the future is none.
        assertNull(read(null))
        assertNull(read("""{"kind":"hologram"}"""))
    }

    @Test fun itsOwnPictureComesBeforeItsFirstItems() {
        val folder = launch.copy(items = listOf("bot:a", "task:2"), icon = rocket)
        val row = HomeLayoutBlocks.of(feed).withFolders(listOf(folder), emptySet()).blocks.getValue("folder:f1").single() as AgentFeedRow.TabFolder
        assertEquals(rocket, row.icon)
        // Its first item's stays known, for when its own is taken away.
        assertEquals("a-a", (row.mark as AgentFeedRow.Conversation).agentId)
    }

    @Test fun aPictureIsPutAndTakenAwayAndReachesEveryoneLive() = runTest {
        val rig = Rig(this)
        rig.server.seed(listOf(SidebarSpace("home", "Home", listOf(SidebarWidget("w", SidebarWidgetKind.List, listOf("folder:f1"))), emptyList())), listOf(launch))
        settle()
        val rocket = com.slopus.happy.agent.EntityIconLook.Emoji("🚀")
        rig.store.setFolderAvatar("f1", com.slopus.happy.agent.EntityAvatarChange.Icon(rocket))
        // Its answer is the sidebar, taken at once.
        assertEquals(rocket, rig.store.state.value.folders.single().icon?.look)
        assertEquals("PUT" to "/v0/sidebar/folders/f1/avatar", rig.server.asked.last().let { it.first to it.second })
        // Someone else changes it: `sidebar.updated` alone brings it here.
        rig.server.avatar("f1", com.slopus.happy.agent.EntityAvatarChange.Image(ByteArray(3)))
        settle()
        assertEquals(com.slopus.happy.agent.EntityIcon("/v0/sidebar/folders/f1/avatar", "jpeg-3"), rig.store.state.value.folders.single().icon)
        // A rename waiting for its answer keeps the picture.
        rig.store.renameFolder("f1", "Ship")
        assertEquals("Ship" to "jpeg-3", rig.store.state.value.folders.single().let { it.name to it.icon?.thumbhash })
        settle()
        rig.store.setFolderAvatar("f1", null)
        assertNull(rig.store.state.value.folders.single().icon)
        assertEquals("DELETE", rig.server.asked.last().first)
        // Refused, it is thrown to who asked, and nothing changes.
        rig.server.refuseNext = "nope"
        val refused = runCatching { rig.store.setFolderAvatar("f1", com.slopus.happy.agent.EntityAvatarChange.Icon(rocket)) }.exceptionOrNull()
        assertTrue(refused is com.slopus.happy.agent.AgentApiException)
        assertNull(rig.store.state.value.folders.single().icon)
        assertFalse(rig.store.state.value.failed)
        // One that stands nowhere here is read by its ID.
        assertEquals("Ship", rig.store.readFolder("f1")?.name)
    }

    @Test fun aCarriedEntryLandsInAFolderWhereItIsDroppedAmongItsItems() {
        val start = layout()
        val folders = start.foldersIn(start.home)
        val blocks = HomeLayoutBlocks.of(feed).withFolders(folders, setOf("f1"))
        val open = homeLayoutSections(start.home, blocks, folders, setOf("f1"))
        fun land(key: String, landing: HomeLanding.Landing, sections: List<HomeLayoutSection> = open) = homeLayoutLanded(start.home, sections, key, landing, "local-w")
        // Between its items: in, after the one above; at its head, first.
        val (between, change) = land("bot:a", HomeLanding.Landing.Place("folder:f1", 1))
        assertEquals(HomeLayoutChange.Item("bot:a", "folder:f1", "task:2"), change)
        assertEquals("folder:f1", between.first { "bot:a" in it.keys }.nested["bot:a"])
        assertEquals(HomeLayoutChange.Item("bot:a", "folder:f1", null), land("bot:a", HomeLanding.Landing.Place("folder:f1", 0)).second)
        // On its row: last in it, drawn there while it is open.
        val (into, last) = land("bot:a", HomeLanding.Landing.Into("folder:f1"))
        assertEquals(HomeLayoutChange.Item("bot:a", "folder:f1", null, placed = false), last)
        val card = into.first { "folder:f1" in it.keys }
        assertEquals(listOf("task:2", "channel:c", "bot:a"), card.keys.filter { card.nested[it] == "folder:f1" })
        // Closed, it is nowhere to be seen.
        val closed = homeLayoutSections(start.home, HomeLayoutBlocks.of(feed).withFolders(folders, emptySet()), folders)
        assertTrue(land("bot:a", HomeLanding.Landing.Into("folder:f1"), closed).first.none { "bot:a" in it.keys })
        // Out of it, into the recents.
        assertEquals(HomeLayoutChange.Item("task:2", null, null), land("task:2", HomeLanding.Landing.Place(null, 0)).second)
        // A folder goes into none, and is no icon.
        assertNull(land("folder:f1", HomeLanding.Landing.Into("folder:f1")).second)
        assertNull(land("folder:f1", HomeLanding.Landing.Apart(HomeLanding.Shape.Icon, null)).second)
    }

    @Test fun folderLinksParseAndShareAsTheirInstanceLink() {
        val id = "fabcdefghijklmnopqrstuvwxyz01234"
        assertEquals(HappyLink.Folder(id), HappyUrls.parse("happy://folders/$id")?.link)
        assertEquals("happy://folders/$id", HappyUrls.format(HappyLink.Folder(id)))
        assertNull(HappyUrls.parse("happy://folders/Not_A_Folder"))
        assertTrue(HappyUrls.owns("happy://folders/"))
        val instance = "a23456789012345678901234"
        val share = HappyShareLinks.format(HappyLink.Folder(id), instance)
        assertEquals("https://link.happy.page/#1/$instance/folders/$id", share)
        val target = HappyShareLinks.parse(share!!)!!
        assertEquals("happy://$instance/folders/$id", target.url)
        assertEquals(HappyLink.Folder(id), HappyUrls.parse(target.url)?.link)
    }

    @Test fun aFolderIsSharedWithPeopleAsAShareItem() = runTest {
        assertEquals(com.slopus.happy.shares.ShareItem.Folder("f1x"), com.slopus.happy.shares.ShareItem.parse("folder:f1x"))
        assertNull(com.slopus.happy.shares.ShareItem.parse("folder:Not_One"))
        val body = com.slopus.happy.shares.SharesClient.body(com.slopus.happy.shares.ShareItem.Folder("f1"), listOf("u1", "u1", "u2"), "  look  ", "m1")
        assertEquals(JsonPrimitive("folder:f1"), body["item"])
        assertEquals(JsonArray(listOf(JsonPrimitive("u1"), JsonPrimitive("u2"))), body["userIds"])
        assertEquals(JsonPrimitive("look"), body["message"])
        // The fixture server takes it from someone who has it standing, and refuses what the server would.
        val server = SidebarFixtureServer(emptyList()).apply {
            seed(listOf(SidebarSpace("s1", "Home", emptyList(), listOf("folder:f1"))), listOf(launch, SidebarFolder("f2", "Gone", emptyList())))
            members = setOf("u1", "u2")
        }
        val client = com.slopus.happy.shares.SharesClient(server::call)
        val shared = client.share(com.slopus.happy.shares.ShareItem.Folder("f1"), listOf("u1"), "hi", "m1")
        assertEquals(com.slopus.happy.shares.ShareOutcome.Shared(listOf("u1"), emptyList()), shared)
        assertEquals(Triple("folder:f1", listOf("u1"), "hi"), server.sharedOut.single())
        assertTrue(server.held.folders.first { it.id == "f1" }.shared)
        assertEquals(com.slopus.happy.shares.ShareOutcome.Refused(com.slopus.happy.shares.ShareRefusal.NotVisible), client.share(com.slopus.happy.shares.ShareItem.Folder("f2"), listOf("u1"), null, "m2"))
        assertEquals(com.slopus.happy.shares.ShareOutcome.Refused(com.slopus.happy.shares.ShareRefusal.BadUsers), client.share(com.slopus.happy.shares.ShareItem.Folder("f1"), listOf("nobody"), null, "m3"))
        // Shared with this member: on top of the recents, and listed as new.
        server.shareIn(SidebarFolder("f9", "Plans", listOf("task:1")), by = "u2")
        assertEquals("folder:f9", server.held.spaces[0].recents.first())
        val entry = client.list().single()
        assertEquals(com.slopus.happy.shares.ShareItem.Folder("f9"), entry.item)
        assertTrue(entry.new)
        client.seen(entry.item, "m4")
        assertFalse(client.list().single().new)
    }

    @Test fun aFolderSharedWithThePersonIsNewWithWhoSharedIt() {
        val start = layout()
        val shared = AgentFeed(loaded = true, rows = feed.rows + AgentFeedRow.Shared(com.slopus.happy.shares.ShareItem.Folder("f1"), "Launch", "u2", "Ada", at = 1, new = true))
        val row = HomeLayoutBlocks.of(shared).withFolders(start.foldersIn(start.home), emptySet()).blocks.getValue("folder:f1").single() as AgentFeedRow.TabFolder
        assertTrue(row.new)
        assertEquals("Ada", row.sharedBy)
    }

    // The store over the server in memory.

    private fun TestScope.settle() {
        advanceTimeBy(10_000)
        runCurrent()
    }

    private class Rig(scope: TestScope) {
        val server = SidebarFixtureServer(listOf("bot:a", "task:1", "task:2", "task:3"))
        var ids = 0
        val store = SidebarLayoutStore(server::call, server.events, scope.backgroundScope, newId = { "id${++ids}" }, retryAfter = 100, avatar = server::avatar)
        val following = scope.backgroundScope.launch { store.follow() }
    }

    @Test fun aFolderMadeHereShowsAtOnceOpenAndFollowsWhatTheServerNamedIt() = runTest {
        val rig = Rig(this)
        runCurrent()
        rig.server.latency = 500
        val local = rig.store.createFolder("Ideas", listOf("task:1", "task:2"))!!
        assertTrue(local.startsWith(SidebarOp.LOCAL))
        assertTrue(rig.store.moveIntoFolder(local, "bot:a", "task:1", placed = true))
        val shown = rig.store.state.value
        assertEquals(listOf("task:1", "bot:a", "task:2"), shown.shownFolders.single().items)
        assertEquals(setOf(local), shown.expanded)
        settle()
        val held = rig.server.held
        val folder = held.folders.single()
        assertEquals(listOf("task:1", "bot:a", "task:2"), folder.items)
        assertEquals(listOf(folder.key, "task:3"), held.spaces[0].recents)
        assertEquals("/v0/sidebar/folders/${folder.id}/items/move", rig.server.asked.last().second)
        assertEquals(setOf(folder.id), rig.store.state.value.expanded)
        // Ungrouped, its items take its place for everyone.
        rig.store.ungroup(folder.id)
        settle()
        assertEquals(listOf("task:1", "bot:a", "task:2", "task:3"), rig.server.held.spaces[0].recents)
        assertTrue(rig.store.state.value.folders.isEmpty())
    }

    @Test fun aFolderLinkJoinsTheSpaceShownOnTopOfItsRecents() = runTest {
        val rig = Rig(this)
        rig.server.seed(
            listOf(SidebarSpace("home", "Home", listOf(SidebarWidget("w", SidebarWidgetKind.List, emptyList())), listOf("task:3"), hidden = listOf("folder:f1"))),
            listOf(SidebarFolder("f1", "Shared", listOf("task:1", "task:2"))),
        )
        // Opened before anything was read, it waits for the read.
        rig.store.openFolder("f1")
        settle()
        val state = rig.store.state.value
        assertEquals(listOf("folder:f1", "task:3", "bot:a"), state.space.recents)
        assertEquals(listOf("task:1", "task:2"), state.shownFolders.single().items)
        assertTrue("f1" in state.expanded)
        assertEquals("/v0/sidebar/entries/open", rig.server.asked.last().second)
        // Home brings it on screen where it stands; nothing else is opened.
        assertEquals("f1", state.revealing)
        rig.store.revealed()
        assertNull(rig.store.state.value.revealing)
    }
}
