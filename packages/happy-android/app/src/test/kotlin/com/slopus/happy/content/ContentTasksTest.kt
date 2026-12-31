package com.slopus.happy.content

import com.slopus.happy.agent.AgentCatalog
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.agent.Wire
import com.slopus.happy.connection.AgentConnectionException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicInteger

/** [ContentTasks]: what the server offers, and when one is lost and forgotten, and when it is not. */
class ContentTasksTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 16)
    private val config = MutableStateFlow<JsonObject?>(offered("documents"))
    private val catalog = MutableStateFlow(AgentCatalog(loaded = true, userId = Wire.USER))
    private val disk = MutableStateFlow<JsonObject?>(null)
    /** Whether the server lets the person read each; null for no answer. */
    private val theirs = ConcurrentHashMap<String, Boolean>()
    private val asked = CopyOnWriteArrayList<String>()
    private val forgotten = CopyOnWriteArrayList<Pair<String, ContentKind?>>()
    private val rereads = AtomicInteger()
    private var made = 0

    @get:org.junit.Rule val limit: org.junit.rules.Timeout = org.junit.rules.Timeout.seconds(60)

    @After fun tearDown() = scope.cancel()

    private fun offered(vararg flags: String) =
        Json.parseToJsonElement("""{"featureFlags":[${flags.joinToString(",") { "\"$it\"" }}],"taskContentKinds":[{"kind":"document","format":1},{"kind":"todo_list","format":1}]}""").jsonObject

    private fun tasks(retryAfter: Long = 5) = ContentTasks(
        scope, events, config, catalog, kept = { disk.value }, keep = { disk.value = it },
        readable = { id -> asked += id; theirs[id] ?: throw AgentConnectionException(AgentConnectionException.Reason.Unavailable) },
        reread = { rereads.incrementAndGet() },
        forget = { id, kind ->
            forgotten += id to kind
            val (without, gone) = catalog.value.withoutAgentTask(id)
            catalog.value = without
            gone
        },
        retryAfter = retryAfter,
    ).also { made++ }

    private suspend fun eventually(check: suspend () -> Boolean) = withTimeout(10_000) { while (!check()) delay(5) }
    /** Once every one made so far listens, as the session's does before it connects. */
    private suspend fun event(type: String, data: JsonObject = JsonObject(emptyMap())) =
        eventually { events.subscriptionCount.value == made }.also { events.emit(AgentEvent(null, type, data)) }
    private suspend fun left(id: String) = event("task.left", buildJsonObject { put("membership", Wire.membership("task-$id", "1")) })

    private fun has(id: String, title: String? = "Plan", kind: String = "document") {
        catalog.update { it.withTask(FakeContentServer.wire(id, title, kind), Wire.membership("task-$id", "1")) }
        theirs[id] = true
    }
    private suspend fun ContentTasks.reading(id: String, kind: ContentKind = ContentKind.Document) = also { opened(id, kind); eventually { disk.value.toString().contains("\"$id\"") } }

    @Test fun aTaskMadePrivateIsForgottenAndSaid() = runBlocking {
        has("a")
        val tasks = tasks().reading("a")
        theirs["a"] = false
        left("a")
        eventually { forgotten == listOf("a" to ContentKind.Document) }
        eventually { tasks.lost.value.isNotEmpty() }
        assertEquals(LostContent("a", ContentKind.Document, "Plan", setOf("a")), tasks.lost.value.single())
        assertTrue(catalog.value.agents.isEmpty())
        eventually { "\"a\"" !in disk.value.toString() }
        tasks.told(tasks.lost.value.single())
        assertTrue(tasks.lost.value.isEmpty())
    }

    /** Leaving a task is no loss: it is still theirs to read. */
    @Test fun oneTheyLeftIsStillTheirs() = runBlocking {
        has("a")
        val tasks = tasks().reading("a")
        left("a")
        eventually { asked == listOf("a") }
        delay(30)
        assertTrue(forgotten.isEmpty() && tasks.lost.value.isEmpty())
    }

    /** One never opened on this phone is known by its task alone, and goes all the same. */
    @Test fun oneOnlyListedIsForgottenToo() = runBlocking {
        has("l", "Groceries", "todo_list")
        tasks()
        delay(30)
        theirs["l"] = false
        left("l")
        eventually { forgotten == listOf("l" to ContentKind.TodoList) }
    }

    /** One opened from a link before its task was read is known by its agent alone, which its task's leaving doesn't name. */
    @Test fun oneKnownByItsAgentAloneIsForgottenToo() = runBlocking {
        catalog.update { it.withAgent(FakeContentServer.wire("a", "Plan")["agent"]!!.jsonObject) }
        theirs["a"] = false
        val tasks = tasks()
        left("a")
        eventually { tasks.lost.value.any { it.agentId == "a" && it.title == "Plan" } && "a" !in catalog.value.agents }
    }

    /** A policy, a role or a team that takes one says nothing of it: everything is read again, and what isn't there is asked for by itself. */
    @Test fun whatMovesAccessUnsaidIsReadAgain() = runBlocking {
        has("a")
        has("b")
        val tasks = tasks().reading("a").reading("b")
        for ((index, type) in listOf("policies.changed", "member.updated").withIndex()) {
            event(type)
            eventually { rereads.get() == index + 1 }
        }
        // The snapshot lacks them both, and one of them is still theirs.
        catalog.value = AgentCatalog(loaded = true, userId = Wire.USER)
        theirs["a"] = false
        tasks.settled()
        eventually { asked.toSet() == setOf("a", "b") && forgotten == listOf("a" to ContentKind.Document) }
        eventually { tasks.lost.value.isNotEmpty() }
        assertEquals("still called by its name", "Plan", tasks.lost.value.single().title)
        delay(30)
        assertEquals(1, forgotten.size)
    }

    @Test fun aFailedReadForgetsNothingAndIsAskedAgain() = runBlocking {
        has("a")
        val tasks = tasks().reading("a")
        theirs.remove("a")
        left("a")
        eventually { asked.size == 3 }
        delay(50)
        assertTrue(forgotten.isEmpty() && tasks.lost.value.isEmpty())
        // Back online it is asked for again, and only that.
        theirs["a"] = false
        event(AgentEvent.HELLO)
        eventually { forgotten.map { it.first } == listOf("a") }
    }

    /** Lost while the phone was off: known from what it kept, though no task names it any more. */
    @Test fun oneLostWhileTheAppWasGoneIsForgottenAsItComesBack() = runBlocking {
        has("a")
        has("b")
        tasks().reading("a").reading("b")
        catalog.value = AgentCatalog(loaded = true, userId = Wire.USER)
        has("b")
        theirs["a"] = false
        tasks().settled()
        eventually { forgotten == listOf("a" to ContentKind.Document) }
        assertFalse("b" in asked)
    }

    @Test fun oneTheyDeletedGoesWithoutAWord() = runBlocking {
        has("a")
        val tasks = tasks().reading("a")
        event("task.deleted", buildJsonObject { put("taskId", "task-a") })
        eventually { tasks.lost.value.isNotEmpty() }
        assertTrue(tasks.lost.value.single().quiet)
        assertTrue("nobody asks after it", asked.isEmpty())
    }

    /** An ordinary task that is left or lost is none of this. */
    @Test fun anOrdinaryTaskIsLeftAlone() = runBlocking {
        catalog.update { it.withTask(Wire.task("task-t", "Trip", Wire.agent("t")), Wire.membership("task-t", "1")) }
        theirs["t"] = false
        val tasks = tasks()
        left("t")
        tasks.settled()
        event("policies.changed")
        delay(50)
        assertTrue(asked.isEmpty() && forgotten.isEmpty() && rereads.get() == 0)
    }

    @Test fun turningTheFlagOffForgetsNothingAndIsRemembered() = runBlocking {
        has("a")
        val tasks = tasks().reading("a")
        eventually { tasks.shows(ContentKind.Document) }
        assertEquals(listOf(ContentKind.Document, ContentKind.TodoList), tasks.offer.value!!.kinds)
        assertFalse("each by its own flag", tasks.shows(ContentKind.Quest))
        config.value = offered()
        eventually { !tasks.shows(ContentKind.Document) }
        assertEquals(ContentOffer(emptySet()), tasks.offer.value)
        tasks.settled()
        delay(30)
        assertTrue(forgotten.isEmpty())
        // As the phone starts it says what it last knew, before the server does.
        config.value = null
        val again = tasks()
        eventually { again.offer.value == ContentOffer(emptySet()) }
    }

    /** Quests are on by their own flag, remembered as such; what an older build kept says of documents and todo lists alone. */
    @Test fun questsAreOnByTheirOwnFlag() = runBlocking {
        config.value = Json.parseToJsonElement("""{"featureFlags":["quests"],"taskContentKinds":[{"kind":"quest","format":1}]}""").jsonObject
        val quests = ContentOffer(setOf(ContentKind.Quest), listOf(ContentKind.Quest))
        val tasks = tasks()
        eventually { tasks.offer.value == quests }
        eventually { "\"on\":\"false\"" in disk.value.toString() }
        config.value = null
        val again = tasks()
        eventually { again.offer.value == quests }
        disk.value = Json.parseToJsonElement("""{"on":"true","kinds":["document","todo_list"],"held":{"a":"document"}}""").jsonObject
        val updated = tasks()
        eventually { updated.offer.value == ContentOffer(setOf(ContentKind.Document, ContentKind.TodoList), listOf(ContentKind.Document, ContentKind.TodoList)) }
    }

    /** One gone from the server's list of quests is asked for, and only one this phone knows: archived it is still theirs, private it isn't. */
    @Test fun aQuestThatLeftTheListIsAskedFor() = runBlocking {
        has("q", "Bridge", "quest")
        has("z", "Tower", "quest")
        val tasks = tasks()
        theirs["q"] = false
        tasks.unlisted(setOf("q", "z", "never met"))
        eventually { forgotten == listOf("q" to ContentKind.Quest) && asked.toSet() == setOf("q", "z") }
        delay(30)
        assertEquals(1, forgotten.size)
    }

    /** What its content turned out to be is this phone's to know, until it changes or goes. */
    @Test fun oneThisAppCantShowIsPlainUntilItChanges() = runBlocking {
        has("a", "Plan", "artifact")
        val tasks = tasks()
        tasks.plain("a")
        event("taskArtifact.updated", buildJsonObject { put("taskArtifactId", "b") })
        delay(30)
        assertEquals(setOf("a"), tasks.plain.value)
        event("taskArtifact.updated", buildJsonObject { put("taskArtifactId", "a") })
        eventually { tasks.plain.value.isEmpty() }
        // Or may have, unheard: the snapshot was read again.
        tasks.plain("a")
        tasks.settled()
        assertTrue(tasks.plain.value.isEmpty())
        tasks.plain("a")
        theirs["a"] = false
        left("a")
        eventually { forgotten == listOf("a" to ContentKind.Artifact) && tasks.plain.value.isEmpty() }
    }

    /** A refused change turns editing off until its task is read anew, and asks whether it is still theirs. */
    @Test fun aRefusalOnlyReadsUntilItIsReadAnew() = runBlocking {
        has("a")
        val tasks = tasks().reading("a")
        tasks.refused("a")
        assertEquals(setOf("a"), tasks.readOnly.value)
        eventually { asked == listOf("a") }
        assertTrue(forgotten.isEmpty())
        tasks.settled()
        assertTrue(tasks.readOnly.value.isEmpty())
        theirs["a"] = false
        tasks.refused("a")
        eventually { forgotten.map { it.first } == listOf("a") }
        eventually { tasks.readOnly.value.isEmpty() }
    }

    @Test fun aTitleIsOneLineOfAtMostAHundred() {
        assertEquals("Launch plan", ContentTask.title("  Launch\n plan "))
        assertNull(ContentTask.title(" \n "))
        assertEquals(100, ContentTask.title("x".repeat(140))!!.length)
    }

    @Test fun refusedChangesToOneAreToldTogether() {
        val doc = ContentKind.Document
        val board = UnsavedEditsBoard { id -> "Plan $id" }
        board.add(doc, "a", "First ")
        board.add(doc, "a", "")
        board.add(doc, "a", "Second")
        board.add(ContentKind.TodoList, "l", "Milk")
        assertEquals(listOf(UnsavedEdits(doc, "a", "Plan a", "First\nSecond"), UnsavedEdits(ContentKind.TodoList, "l", "Plan l", "Milk")), board.edits.value)
        val told = board.edits.value.first()
        board.add(doc, "a", "Third")
        board.dismiss(told)
        assertEquals("what came after is still to be told", "First\nSecond\nThird", board.edits.value.first().text)
    }
}
