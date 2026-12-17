package com.slopus.happy.agent

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import com.slopus.happy.ui.connection.withoutPlaces
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Folders (happy-cluster docs/sidebar-folders-mentions-presence.md §1): the wire, changes made here, events and home's rows. */
class FoldersTest {
    private fun item(kind: String, id: String) = buildJsonObject { put("kind", kind); put("id", id) }

    private fun folder(
        id: String, name: String, vararg items: JsonObject, version: Long = 1_000_000_000, collapsed: Boolean = false,
        audience: String = "private", canManage: Boolean = true,
    ) = buildJsonObject {
        put("id", id); put("name", name); put("icon", JsonNull); put("ownerUserId", Wire.USER)
        put("audience", buildJsonObject { put("kind", audience) })
        put("collapsed", collapsed); put("canManage", canManage); put("version", version.toString())
        put("createdAt", 1L); put("updatedAt", 1L); put("items", JsonArray(items.toList()))
    }

    /** Two tasks (t1 unread), a bot, and the person's [folders]; [reads] their conversation reads. */
    private fun catalog(vararg folders: JsonObject, reads: List<JsonObject> = emptyList()): AgentCatalog {
        val bootstrap = Wire.bootstrap(
            bots = listOf(Wire.bot("b1", "Scout", Wire.agent("ab1", unread = true))),
            tasks = listOf(Wire.task("t1", "One", Wire.agent("a1")), Wire.task("t2", "Two", Wire.agent("a2"))),
            memberships = listOf(
                Wire.membership("t1", "1").with("unread", buildJsonObject { put("reason", "mention"); put("since", 5L) }),
                Wire.membership("t2", "2"),
            ),
        ).with("folders", JsonArray(folders.toList())).with("conversationReads", JsonArray(reads))
        return AgentCatalog().withBootstrap(AgentClient.json.decodeFromJsonElement(WireDesktopBootstrap.serializer(), bootstrap))
    }

    private fun read(agentId: String, taskId: String?, mentions: Int) = buildJsonObject {
        put("agentId", agentId); put("taskId", taskId); put("userId", Wire.USER); put("mentions", mentions)
    }

    private fun derive(catalog: AgentCatalog) = AgentFeed.derive(catalog, folders = catalog.folderList(), reads = catalog.reads())

    @Test
    fun readsTheWire() {
        val read = Folder.of(folder("f1", "Work", item("task", "t1"), item("space", "s1"), item("nonsense", "x"), audience = "everyone"))!!
        assertEquals(listOf(FolderItemRef(FolderItemKind.Task, "t1"), FolderItemRef(FolderItemKind.Space, "s1")), read.items)
        assertEquals(FolderAudience.Everyone, read.audience)
        assertEquals(1_000_000_000L, read.version)
        assertTrue(read.audience.shared)
    }

    @Test
    fun foldersTakeTheirItemsOutOfTheirSectionsAndAnItemInTwoIsARowInEach() {
        val feed = derive(catalog(folder("f1", "Work", item("task", "t1"), item("bot", "b1")), folder("f2", "Team", item("task", "t1"))))
        val keys = feed.rows.map { it.key }
        assertEquals(
            listOf(
                "section-folders", "section-pinned-f1", "pin-group-f1", "agent-a1|in:f1", "agent-ab1|in:f1",
                "section-pinned-f2", "pin-group-f2", "agent-a1|in:f2", "section-bots", "section-tasks", "agent-a2",
            ),
            keys.filterNot { it == "section-places" || it == "artifacts" },
        )
        // Pins are folders' projection: none while folders are shown.
        assertNull(feed.pins)
    }

    @Test
    fun aFoldedFolderCountsItsUnreadItemsAndMentions() {
        val catalog = catalog(
            folder("f1", "Work", item("task", "t1"), item("bot", "b1"), item("task", "t2"), collapsed = true),
            reads = listOf(read("a1", "t1", 2), read("as1", "t1", 1), read("ab1", null, 1)),
        )
        val feed = derive(catalog)
        val header = feed.rows.filterIsInstance<AgentFeedRow.PinGroupHeader>().single()
        // t1 (its membership unread) and b1 (its agent unread); t1's mentions are its conversations' together.
        assertEquals(Triple(2, 4, 3), Triple(header.unread, header.mentions, header.count))
        assertTrue(header.folder)
        assertTrue(feed.rows.none { it is AgentFeedRow.Conversation })
        // Unfolded, a task's own row carries its mentions.
        val open = derive(catalog.copy(folders = listOf(folder("f1", "Work", item("task", "t1")))))
        assertEquals(3, open.conversations.single { it.taskId == "t1" }.mentions)
    }

    @Test
    fun changesMadeHereShowAtOnce() {
        val start = catalog(folder("f1", "Work", item("task", "t1")), folder("f2", "Team")).folderList()!!
        val t1 = FolderItemRef(FolderItemKind.Task, "t1")
        val t2 = FolderItemRef(FolderItemKind.Task, "t2")
        val moved = FolderChange.Add("f2", t1, null, fromFolderId = "f1", mutationId = "m").apply(start)
        assertEquals(listOf(emptyList(), listOf(t1)), moved.map { it.items })
        // An empty folder stays: only an explicit delete takes it away.
        assertEquals(listOf("f1", "f2"), moved.map { it.id })
        val after = FolderChange.Add("f1", t2, t1, mutationId = "m").apply(start)
        assertEquals(listOf(t1, t2), after.first().items)
        val made = FolderChange.Create("f3", "New", null, FolderAudience.Private, "f1", listOf(t2), "m").apply(start)
        assertEquals(listOf("f1", "f3", "f2"), made.map { it.id })
        assertEquals(made, FolderChange.Create("f3", "New", null, FolderAudience.Private, "f1", listOf(t2), "m").apply(made))
        assertEquals(listOf("f2", "f1"), FolderChange.Place("f1", move = true, afterFolderId = "f2", mutationId = "m").apply(start).map { it.id })
        // A fold alone leaves the order.
        val folded = FolderChange.Place("f2", collapsed = true, mutationId = "m").apply(start)
        assertEquals(listOf("f1", "f2"), folded.map { it.id })
        assertTrue(folded[1].collapsed)
        assertEquals(listOf("f2"), FolderChange.Delete("f1", "m").apply(start).map { it.id })
    }

    @Test
    fun requestsSayOnlyWhatChanges() {
        val (method, path, body) = FolderChange.Place("f1", collapsed = true, mutationId = "m").request()
        assertEquals("PATCH" to "/v0/folders/f1/place", method to path)
        // A fold is no move: afterFolderId is left out, which the server reads as "stay".
        assertFalse(body!!.containsKey("afterFolderId"))
        assertEquals(JsonNull, FolderChange.Place("f1", move = true, mutationId = "m").request().third!!["afterFolderId"])
        assertEquals("/v0/folders/f1/items/channel/c1", FolderChange.Remove("f1", FolderItemRef(FolderItemKind.Channel, "c1"), "m").request().second)
        val add = FolderChange.Add("f2", FolderItemRef(FolderItemKind.Bot, "b1"), null, fromFolderId = "f1", mutationId = "m").request().third!!
        assertEquals("f1", add.string("fromFolderId"))
    }

    @Test
    fun eventsKeepTheLargerVersionAndHiddenFoldersGo() {
        var catalog = catalog(folder("f1", "Work", version = 1_000_000_005), folder("f2", "Team"))
        // An event at the version held reads nothing; a newer one reads the folder.
        fun event(type: String, data: JsonObject) = catalog.apply(AgentEvent("c", type, data))
        assertTrue(event("folder.updated", buildJsonObject { put("folderId", "f1"); put("version", "1000000005") }).stale.isEmpty())
        assertEquals(listOf(AgentCatalog.Stale("folder", "f1")), event("folder.updated", buildJsonObject { put("folderId", "f1"); put("version", "1000000006") }).stale)
        // An older answer never replaces a newer copy: versions compare as integers, not text.
        assertEquals("Work", catalog.withFolder(folder("f1", "Old", version = 999_999_999)).folderList()!!.first().name)
        assertEquals("New", catalog.withFolder(folder("f1", "New", version = 1_000_000_010)).folderList()!!.first().name)
        catalog = event("folders.place.updated", buildJsonObject {
            put("folders", JsonArray(listOf(
                buildJsonObject { put("id", "f2"); put("collapsed", true); put("orderKey", "a") },
                buildJsonObject { put("id", "f1"); put("collapsed", false); put("orderKey", "b") },
            )))
        }).catalog
        assertEquals(listOf("f2" to true, "f1" to false), catalog.folderList()!!.map { it.id to it.collapsed })
        catalog = event("folder.hidden", buildJsonObject { put("folderId", "f2") }).catalog
        assertEquals(listOf("f1"), catalog.folderList()!!.map { it.id })
        // What the person may see changed: the whole list is read again.
        assertEquals(listOf(AgentCatalog.Stale(AgentCatalog.Stale.FOLDERS, "")), event("messaging.member.updated", buildJsonObject {}).stale)
    }

    @Test
    fun withNoFoldersTheTitleStaysForItsPlus() {
        val feed = derive(catalog())
        // The phone's home with the drawer keeps a heading with nothing under it when its + makes the first.
        val phone = feed.withoutPlaces()
        assertTrue(feed.rows.any { it is AgentFeedRow.Section && it.section == AgentFeedSection.Folders })
        assertTrue(phone.rows.any { it is AgentFeedRow.Section && it.section == AgentFeedSection.Folders })
        // Bots too while a folder holds every bot (even folded): its + still makes one.
        val held = derive(catalog(folder("f1", "Crew", item("bot", "b1"), collapsed = true))).withoutPlaces()
        assertTrue(held.rows.any { it is AgentFeedRow.Section && it.section == AgentFeedSection.Bots })
    }

    @Test
    fun readsComeWithTheBootstrapAndTheirEvent() {
        var catalog = catalog(reads = listOf(read("a1", "t1", 2)))
        assertEquals(2, catalog.reads()["a1"]?.mentions)
        catalog = catalog.apply(AgentEvent("c", "conversation.read.updated", buildJsonObject { put("agentId", "a1"); put("read", read("a1", "t1", 0)) })).catalog
        assertEquals(0, catalog.reads()["a1"]?.mentions)
    }

    @Test
    fun lateAnswersNeitherBringBackAHiddenFolderNorUndoAFoldNorANewerRead() {
        var catalog = catalog(folder("f1", "Work", item("task", "t1"), collapsed = true))
        // An answer carries shared state only: the fold held stays.
        catalog = catalog.withFolder(folder("f1", "Renamed", version = 1_000_000_001))
        assertEquals("Renamed" to true, catalog.folderList()!!.single().let { it.name to it.collapsed })
        // f2 asked for, then hidden before its answer: the answer is older than the hiding.
        val asked = catalog.folderPlaces
        catalog = catalog.withoutFolder("f9")
        assertEquals(listOf("f1"), catalog.withFolder(folder("f2", "Late"), asked).folderList()!!.map { it.id })
        assertEquals(listOf("f1", "f2"), catalog.withFolder(folder("f2", "Fresh")).folderList()!!.map { it.id })
        // A page of reads asked for before an event changed one keeps the event's.
        val asOf = catalog.conversationReads
        catalog = catalog.withReads(listOf(read("a1", "t1", 3)))
        catalog = catalog.withReads(listOf(read("a1", "t1", 1), read("a2", "t2", 1)), asOf)
        assertEquals(3 to 1, catalog.reads()["a1"]?.mentions to catalog.reads()["a2"]?.mentions)
    }

    @Test
    fun aMoveIntoANewFolderTakesTheItemOutOfTheOldOne() {
        val t1 = FolderItemRef(FolderItemKind.Task, "t1")
        val folders = catalog(folder("f1", "Work", item("task", "t1"), item("task", "t2"))).folderList()!!
        val made = FolderChange.Create("f2", "New", null, FolderAudience.Private, "f1", listOf(t1), "m1", from = "f1").apply(folders)
        assertEquals(listOf("f1" to listOf("t2"), "f2" to listOf("t1")), made.map { f -> f.id to f.items.map { it.id } })
        // Its request makes the folder only; the item leaves the old one once it exists.
        val body = FolderChange.Create("f2", "New", null, FolderAudience.Private, "f1", listOf(t1), "m1", from = "f1").request().third!!
        assertEquals(setOf("id", "name", "audience", "afterFolderId", "items", "mutationId"), body.keys)
    }
}
