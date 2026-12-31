package com.slopus.happy.agent

import com.slopus.happy.content.ContentKind
import com.slopus.happy.content.ContentOffer
import com.slopus.happy.content.ContentTask
import com.slopus.happy.content.FakeContentServer
import com.slopus.happy.references.References
import com.slopus.happy.ui.connection.AgentSearchSources
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** A task with content in the catalog, home and search: the task it is everywhere, marked where this app knows what it has. */
class ContentCatalogTest {
    private val empty = AgentCatalog(loaded = true, userId = Wire.USER)
    private val joined = Wire.membership("task-a", "1")
    private fun json(text: String) = AgentClient.json.parseToJsonElement(text)
    private fun bootstrap(vararg tasks: JsonObject, memberships: List<JsonObject> = listOf(joined)) =
        empty.withBootstrap(AgentClient.json.decodeFromJsonElement(WireDesktopBootstrap.serializer(), Wire.bootstrap(tasks = tasks.toList(), memberships = memberships)))
    private fun rows(catalog: AgentCatalog, contents: Set<ContentKind> = ContentKind.entries.toSet()) = AgentFeed.derive(catalog, contents = contents, recent = true).conversations

    /** Everything it may come by: the snapshot, an event, a read of it, and a kept catalog read again. */
    private fun brought(task: JsonObject): List<AgentCatalog> = listOf(
        bootstrap(task),
        empty.withTask(task, joined),
        empty.withResource("task", task).copy(memberships = mapOf("task-a" to joined)),
        empty.apply(Wire.event("c1", "task.created", buildJsonObject { put("task", task) })).catalog.copy(memberships = mapOf("task-a" to joined)),
    )

    @Test fun itIsItsTasksRowMarkedWithItsKind() {
        for ((wire, kind) in listOf("document" to ContentKind.Document, "todo_list" to ContentKind.TodoList, "quest" to ContentKind.Quest, "artifact" to ContentKind.Artifact)) {
            for (catalog in brought(FakeContentServer.wire("a", "Launch plan", wire))) {
                val row = rows(catalog).single()
                assertEquals(listOf("Launch plan", "task-a", kind), listOf(row.title, row.taskId, row.content))
                assertEquals(kind, catalog.contentOf("a"))
                assertEquals("its flag off, the plain task", null, rows(catalog, contents = ContentKind.entries.toSet() - kind).single().content)
            }
        }
        // Said on the agent alone, as a tapped notification reads it.
        val agent = FakeContentServer.wire("a", "Launch plan")["agent"] as JsonObject
        assertEquals(ContentKind.Document, empty.withAgent(agent).contentOf("a"))
    }

    /** Made after this app: a kind it doesn't know, a newer format of one it does, and an `about` it can't read at all. */
    @Test fun oneThisAppDoesntKnowIsThePlainTaskEverywhere() {
        val abouts: List<JsonElement> = listOf(
            json("""{"kind":"keynote","id":"a","format":1}"""),
            json("""{"kind":"document","id":"a","format":2}"""),
            json("""{"kind":"document","id":"a"}"""),
            json("""{"kind":"document","id":"a","format":"1.5"}"""),
            json("""{"kind":7,"format":[]}"""),
            json("""{}"""), json("""[]"""), json(""""document""""), json("3"),
        )
        for (about in abouts) {
            val known = FakeContentServer.wire("a", "Launch plan")
            val task = JsonObject(known + ("about" to about) + ("agent" to JsonObject((known["agent"] as JsonObject) + ("about" to about))))
            val other = Wire.task("task-b", "Trip", Wire.agent("b"))
            for (catalog in brought(task) + bootstrap(task, other)) {
                assertNull("$about", catalog.contentOf("a"))
                val row = rows(catalog).first { it.agentId == "a" }
                assertEquals("$about", listOf("Launch plan", null), listOf(row.title, row.content))
                assertNotNull(AgentCatalog.decodeAgent(catalog.agents.getValue("a")))
                assertNull(ContentTask.of(catalog, "a", IntentOverlay.of(emptyList()), emptySet(), true))
                assertTrue("a reference names it", References.entities(catalog).first.values.any { it.label == "Launch plan" })
            }
            assertEquals("and drops nothing beside it", 2, bootstrap(task, other).tasks.size)
            assertEquals("found by those not in it", listOf("Launch plan"), AgentSearchSources.read(empty.withTask(task).copy(memberships = emptyMap())) { null }.tasks.map { it.name })
            // An event that brings it to a task already here keeps the rest of the task.
            val plain = empty.withTask(Wire.task("task-a", "Launch plan", Wire.agent("a")), joined)
            val told = plain.apply(Wire.event("c1", "task.updated", Wire.updated("taskId", "task-a", "01", "02", buildJsonObject { put("about", about) })))
            assertTrue(told.stale.isEmpty())
            assertEquals("Launch plan" to null, rows(told.catalog).single().let { it.title to it.content })
            // New thread doesn't reopen it as an empty one.
            assertNull("$about", empty.withTask(JsonObject(task + draft("New Task")), joined).emptyDraftAgent())
        }
    }

    private fun draft(name: String) = buildJsonObject { put("draft", true); put("name", name); put("createdAt", 1) }

    @Test fun aNewThreadIsNeverAnEmptyDocument() {
        val document = JsonObject(FakeContentServer.wire("a", null) + draft("New Task"))
        assertNull(empty.withTask(document, joined).emptyDraftAgent())
        val thread = JsonObject(Wire.task("task-b", "New Task", Wire.agent("b")) + draft("New Task"))
        assertEquals("b", empty.withTask(document, joined).withTask(thread, Wire.membership("task-b", "2")).emptyDraftAgent())
    }

    /** The empty one left behind is opened again by its own kind alone; one named, private or no longer a draft is not empty. */
    @Test fun anEmptyOneIsReopenedByItsOwnKind() {
        fun empty(extra: JsonObject = JsonObject(emptyMap()), name: String = "New Task") =
            this.empty.withTask(JsonObject(FakeContentServer.wire("a", null) + draft(name) + extra), joined)
        assertEquals("a", empty().emptyDraftAgent(ContentKind.Document))
        assertNull(empty().emptyDraftAgent(ContentKind.TodoList))
        assertNull(empty(name = "Launch plan").emptyDraftAgent(ContentKind.Document))
        assertNull(empty(buildJsonObject { put("private", true) }).emptyDraftAgent(ContentKind.Document))
        assertNull(empty(buildJsonObject { put("draft", false) }).emptyDraftAgent(ContentKind.Document))
    }

    @Test fun withoutANameItHasNoneNotTheServersWord() {
        val catalog = empty.withTask(FakeContentServer.wire("a", null), joined)
        assertEquals("New Task", catalog.tasks.getValue("task-a").string("name"))
        assertEquals(null, rows(catalog).single().title)
        val task = ContentTask.of(catalog, "a", IntentOverlay.of(emptyList()), emptySet(), mayWrite = true)!!
        assertNull(task.title)
        val named = catalog.apply(Wire.event("c1", "task.updated", Wire.updated("taskId", "task-a", "01", "02", buildJsonObject { put("name", "Launch plan") }))).catalog
        assertEquals("Launch plan", ContentTask.of(named, "a", IntentOverlay.of(emptyList()), emptySet(), mayWrite = true)!!.title)
        // An ordinary draft that really is called that is no business of this.
        assertEquals("New Task", rows(empty.withTask(Wire.task("task-a", "New Task", Wire.agent("a")), joined)).single().title)
    }

    /** What the task says decides, with the person's role. */
    @Test fun whoMayWriteIsWhatTheTaskSays() {
        fun writes(extra: JsonObject, role: Boolean = true) =
            ContentTask.of(empty.withTask(FakeContentServer.wire("a", "Plan", extra = extra), joined), "a", IntentOverlay.of(emptyList()), emptySet(), role)!!.writes
        assertTrue(writes(buildJsonObject { put("canEdit", true) }))
        assertFalse(writes(buildJsonObject { put("canEdit", false) }))
        assertTrue("a server that doesn't say", writes(JsonObject(emptyMap())))
        assertFalse(writes(buildJsonObject { put("canEdit", true) }, role = false))
        assertFalse("archived, and not theirs to restore", writes(buildJsonObject { put("status", "archived"); put("archivedAt", 5) }))
    }

    @Test fun takenAwayItGoesWithEverythingUnderIt() {
        val child = Wire.agent("child", title = "Research", subtask = true, parent = "a")
        val task = FakeContentServer.wire("a", "Plan")
        val catalog = empty.withTask(JsonObject(task + ("agent" to JsonObject((task["agent"] as JsonObject) + ("subtasks" to buildJsonArray { add(child) })))), joined)
            .withTask(Wire.task("task-b", "Trip", Wire.agent("b")), Wire.membership("task-b", "2"))
        val (without, gone) = catalog.withoutAgentTask("a")
        assertEquals(setOf("a", "child"), gone)
        assertEquals(setOf("b"), without.agents.keys)
        assertEquals(setOf("task-b"), without.tasks.keys)
        assertEquals(setOf("task-b"), without.memberships.keys)
        assertNull("a subtask is its own conversation", catalog.contentOf("child"))
    }

    /** The config's list: the server's order, only what this app knows, nothing where it isn't said. */
    @Test fun whatIsOfferedIsWhatTheServerSaysAndThisAppKnows() {
        fun offer(config: String) = ContentOffer.of(json(config) as JsonObject)
        val on = """"featureFlags":["documents"]"""
        val shown = setOf(ContentKind.Document, ContentKind.TodoList)
        assertEquals(
            listOf(ContentKind.TodoList, ContentKind.Document),
            offer("""{$on,"taskContentKinds":[{"kind":"keynote","format":1},{"kind":"todo_list","format":1},{"kind":"document","format":1}]}""").kinds,
        )
        assertEquals("not in a format it would damage", listOf(ContentKind.TodoList), offer("""{$on,"taskContentKinds":[{"kind":"document","format":2},{"kind":"todo_list","format":1}]}""").kinds)
        assertEquals("an older server", ContentOffer(shown), offer("{$on}"))
        assertEquals(ContentOffer(shown), offer("""{$on,"taskContentKinds":[]}"""))
        assertEquals("what it can't read is nothing", ContentOffer(shown), offer("""{$on,"taskContentKinds":{"kind":"document"}}"""))
        assertEquals(ContentOffer(shown, listOf(ContentKind.Document)), offer("""{$on,"taskContentKinds":["document",null,{"kind":"document","format":1},{"kind":"document","format":1}]}"""))
        assertEquals("off, whatever it lists", ContentOffer(emptySet()), offer("""{"featureFlags":[],"taskContentKinds":[{"kind":"document","format":1}]}"""))
        // Each flag its own kinds: quests alone, both, and one listed though its flag is off.
        val all = """"taskContentKinds":[{"kind":"document","format":1},{"kind":"todo_list","format":1},{"kind":"quest","format":1}]"""
        assertEquals(ContentOffer(setOf(ContentKind.Quest), listOf(ContentKind.Quest)), offer("""{"featureFlags":["quests"],$all}"""))
        val both = listOf(ContentKind.Document, ContentKind.TodoList, ContentKind.Quest)
        assertEquals(ContentOffer(both.toSet(), both), offer("""{"featureFlags":["quests","documents"],$all}"""))
        // An artifact is shown by its flag alone, and nobody is offered to make one.
        assertEquals(ContentOffer(setOf(ContentKind.Artifact)), offer("""{"featureFlags":["task_artifacts"],$all}"""))
        assertEquals(ContentOffer(shown, listOf(ContentKind.Document, ContentKind.TodoList)), offer("""{$on,$all}"""))
    }
}
