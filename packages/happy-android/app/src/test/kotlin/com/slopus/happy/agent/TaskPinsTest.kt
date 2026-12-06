package com.slopus.happy.agent

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Pinned tasks (happy-cluster docs/pinned-tasks.md): the state, changes made here, Recent's order and home's rows. */
class TaskPinsTest {
    private fun group(id: String, name: String, vararg tasks: String, collapsed: Boolean = false, icon: JsonObject? = null) = buildJsonObject {
        put("id", id); put("name", name); put("icon", icon ?: JsonNull); put("collapsed", collapsed)
        put("createdAt", 1L); put("updatedAt", 1L)
        put("tasks", JsonArray(tasks.map { buildJsonObject { put("taskId", it); put("pinnedAt", 10L) } }))
    }

    private fun pins(revision: Long, vararg groups: JsonObject) = buildJsonObject {
        put("revision", revision); put("groups", JsonArray(groups.toList()))
    }

    private fun activeAgent(id: String, at: Long) = Wire.agent(id).with("lastActivityAt", at)

    private fun membership(taskId: String, returnedAt: Long? = null) = Wire.membership(taskId, "1").with("returnedAt", returnedAt)

    /** Four joined tasks, t1 newest active; [taskPins] in the bootstrap when given. */
    private fun catalog(taskPins: JsonObject?, memberships: List<JsonObject> = listOf("t1", "t2", "t3", "t4").map { membership(it) }): AgentCatalog {
        val bootstrap = Wire.bootstrap(
            tasks = listOf(
                Wire.task("t1", "One", activeAgent("a1", 400)),
                Wire.task("t2", "Two", activeAgent("a2", 300)),
                Wire.task("t3", "Three", activeAgent("a3", 200)),
                Wire.task("t4", "Four", activeAgent("a4", 100)),
            ),
            memberships = memberships,
        ).let { if (taskPins != null) it.with("taskPins", taskPins) else it }
        return AgentCatalog().withBootstrap(AgentClient.json.decodeFromJsonElement(WireDesktopBootstrap.serializer(), bootstrap))
    }

    private fun keys(feed: AgentFeed) = feed.rows.map { it.key }.filter { it != "section-places" && it != "artifacts" }

    @Test
    fun readsTheWireState() {
        val read = TaskPins.of(pins(3, group("g1", "Work", "t1", "t2", icon = buildJsonObject { put("kind", "glyph"); put("name", "star-outline") }),
            group("g2", "Art", "t3", collapsed = true, icon = buildJsonObject { put("kind", "image"); put("digest", "d1"); put("mime", "image/png"); put("thumbhash", "th") })))!!
        assertEquals(3L, read.revision)
        assertEquals(listOf("g1", "g2"), read.groups.map { it.id })
        assertEquals(PinIcon.Glyph("star-outline"), read.groups[0].icon)
        assertEquals(PinIcon.Image("d1", "image/png", "th"), read.groups[1].icon)
        assertTrue(read.groups[1].collapsed)
        assertEquals("g1", read.groupOf("t2")?.id)
        assertNull(read.groupOf("t4"))
        assertNull(TaskPins.of(JsonPrimitive("nope")))
    }

    @Test
    fun changesMadeHereMoveTasksAndDropEmptyGroups() {
        val start = TaskPins.of(pins(1, group("g1", "Work", "t1", "t2"), group("g2", "Art", "t3")))!!
        // A move keeps when it was first pinned; the group it leaves empty goes.
        val moved = start.pin("t3", "g1", "t1", now = 99)
        assertEquals(listOf("t1", "t3", "t2"), moved.group("g1")!!.tasks.map { it.taskId })
        assertEquals(10L, moved.group("g1")!!.tasks[1].pinnedAt)
        assertNull(moved.group("g2"))
        // First when after nothing; a new pin's time is now.
        val pinned = start.pin("t4", "g2", null, now = 99)
        assertEquals(listOf(PinnedTask("t4", 99), PinnedTask("t3", 10)), pinned.group("g2")!!.tasks)
        // A new group after another; a retry finds the one the first try made.
        val made = start.pinNew("t4", NewPinGroup("g3", "New", PinIcon.Glyph("flag-outline"), "g1"), now = 50)
        assertEquals(listOf("g1", "g3", "g2"), made.groups.map { it.id })
        assertEquals(made, made.pinNew("t4", NewPinGroup("g3", "New", null, "g1"), now = 60))
        assertEquals(listOf("g2"), start.unpin("t1").unpin("t2").groups.map { it.id })
        assertEquals(listOf("g2", "g1"), start.reorder("g1", "g2").groups.map { it.id })
        assertEquals(listOf("g2", "g1"), start.reorder("g2", null).groups.map { it.id })
        assertEquals(listOf("g2"), start.delete("g1").groups.map { it.id })
        val updated = start.update("g1", "Jobs", IconChange.Set(PinIcon.Glyph("octicons:repo")), collapsed = true).group("g1")!!
        assertEquals(Triple("Jobs", PinIcon.Glyph("octicons:repo"), true), Triple(updated.name, updated.icon, updated.collapsed))
        assertNull(start.update("g1", null, IconChange.Clear, null).group("g1")!!.icon)
    }

    @Test
    fun aDeletedGroupReturnsItsTasksOnTopInItsOrder() {
        val start = TaskPins.of(pins(1, group("g1", "Work", "t1", "t2")))!!
        assertEquals(mapOf("t1" to 1000L, "t2" to 999L), PinChange.Delete("g1", "m").returned(start, 1000))
        assertEquals(mapOf("t2" to 1000L), PinChange.Unpin("t2", "m").returned(start, 1000))
        assertEquals(emptyMap<String, Long>(), PinChange.Unpin("t9", "m").returned(start, 1000))
    }

    @Test
    fun requestsAreTheContractsBodies() {
        val (method, path, body) = PinChange.PinNew("t1", NewPinGroup("g9", "Work", PinIcon.Glyph("star-outline"), null), "m1").request()
        assertEquals("POST" to "/v0/tasks/t1/pin", method to path)
        assertEquals(
            """{"newGroup":{"id":"g9","name":"Work","icon":{"kind":"glyph","name":"star-outline"},"afterGroupId":null},"mutationId":"m1"}""",
            body.toString(),
        )
        assertEquals("""{"groupId":"g1","afterTaskId":"t2","mutationId":"m2"}""", PinChange.Pin("t1", "g1", "t2", "m2").request().third.toString())
        assertEquals("""{"icon":null,"collapsed":true,"mutationId":"m3"}""", PinChange.Update("g1", icon = IconChange.Clear, collapsed = true, mutationId = "m3").request().third.toString())
        assertEquals(Triple("DELETE", "/v0/task-pin-groups/g1", """{"mutationId":"m4"}"""), PinChange.Delete("g1", "m4").request().let { Triple(it.first, it.second, it.third.toString()) })
        assertEquals("PUT" to "/v0/task-pin-groups/g1/image", PinChange.Image("g1", ByteArray(1), "image/jpeg", "m5").request().let { it.first to it.second })
        assertEquals("Work", PinChange.groupName("  Work "))
        assertNull(PinChange.groupName("   "))
        assertNull(PinChange.groupName("x".repeat(65)))
        assertTrue(Regex("^[a-z][a-z0-9]{1,95}$").matches(PinChange.newGroupId()))
    }

    @Test
    fun theHighestRevisionWins() {
        var catalog = catalog(pins(5, group("g1", "Work", "t1")))
        catalog = catalog.apply(Wire.event("c1", "task_pins.updated", buildJsonObject { put("taskPins", pins(4)) })).catalog
        assertEquals(5L, catalog.pins()!!.revision)
        catalog = catalog.apply(Wire.event("c2", "task_pins.updated", buildJsonObject { put("taskPins", pins(7, group("g2", "Art", "t2"))) })).catalog
        assertEquals(listOf("g2"), catalog.pins()!!.groups.map { it.id })
        // A snapshot read before the newer event doesn't undo it.
        val stale = AgentClient.json.decodeFromJsonElement(WireDesktopBootstrap.serializer(), Wire.bootstrap().with("taskPins", pins(6)))
        assertEquals(7L, catalog.withBootstrap(stale).pins()!!.revision)
        // A server without pins has none.
        assertNull(catalog.withBootstrap(AgentClient.json.decodeFromJsonElement(WireDesktopBootstrap.serializer(), Wire.bootstrap())).pins())
        // A membership's returnedAt comes with task.membership.updated.
        catalog = catalog.apply(Wire.event("c3", "task.membership.updated", buildJsonObject { put("membership", membership("t3", 777)) })).catalog
        assertEquals(JsonPrimitive(777), catalog.memberships.getValue("t3")["returnedAt"])
    }

    @Test
    fun homeListsGroupsThenRecentByActivityOrReturn() {
        val feed = AgentFeed.derive(catalog(pins(1, group("g1", "Work", "t3", "t1"), group("g2", "Art", "t4", collapsed = true)), listOf(
            membership("t1"), membership("t2"), membership("t3"), membership("t4"),
        )))
        assertEquals(
            listOf(
                "section-pinned-g1", "pin-group-g1", "agent-a3", "agent-a1",
                "section-pinned-g2", "pin-group-g2",
                "section-tasks", "recent-heading", "agent-a2",
            ),
            keys(feed),
        )
        val header = feed.rows.filterIsInstance<AgentFeedRow.PinGroupHeader>().last()
        assertEquals(AgentFeedRow.PinGroupHeader("g2", "Art", null, collapsed = true, count = 1), header)
        assertEquals("g1", feed.conversations.first { it.agentId == "a3" }.pinGroupId)
        assertEquals("t2", feed.conversations.first { it.agentId == "a2" }.taskId)

        // Recent: newest activity first, a task returned later than any activity on top.
        val recent = AgentFeed.derive(catalog(pins(1), listOf(membership("t1"), membership("t2"), membership("t3"), membership("t4", returnedAt = 500))))
        assertEquals(listOf("section-tasks", "recent-heading", "agent-a4", "agent-a1", "agent-a2", "agent-a3"), keys(recent))
        // A return made here stands in until the server's.
        val here = AgentFeed.derive(catalog(pins(1)), pins = TaskPins(1), returned = mapOf("t3" to 1000L))
        assertEquals("agent-a3", keys(here)[2])
        // Every task pinned: no Recent.
        val all = AgentFeed.derive(catalog(pins(1, group("g1", "Work", "t1", "t2", "t3", "t4"))))
        assertTrue("recent-heading" !in keys(all) && "section-tasks" !in keys(all))
    }

    @Test
    fun withoutPinsHomeKeepsTheListOrder() {
        val feed = AgentFeed.derive(catalog(null, listOf(Wire.membership("t3", "1"), Wire.membership("t1", "2"))))
        assertNull(feed.pins)
        assertEquals(listOf("section-tasks", "agent-a3", "agent-a1"), keys(feed))
    }
}
