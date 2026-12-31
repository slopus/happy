package com.slopus.happy.ui.artifacts

import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.artifacts.ArtifactClient
import com.slopus.happy.artifacts.ArtifactFile
import com.slopus.happy.artifacts.ArtifactMedia
import com.slopus.happy.artifacts.ArtifactRef
import com.slopus.happy.artifacts.ArtifactSource
import com.slopus.happy.browser.BrowserPolicy
import com.slopus.happy.browser.BrowserProxy
import com.slopus.happy.browser.HttpHead
import com.slopus.happy.content.ContentKind
import com.slopus.happy.content.FakeContentServer
import com.slopus.happy.content.FakeContentServer.Version
import com.slopus.happy.genui.GenUiActionResult
import com.slopus.happy.genui.GenUiCard
import com.slopus.happy.ui.genui.GenUiState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicInteger

/**
 * The artifact a task holds ([ArtifactSource.Task]): its routes and keys
 * beside a catalog artifact's under the very same ID, its card's results,
 * and its versions as they come ([TaskArtifact]).
 */
@RunWith(AndroidJUnit4::class)
class TaskArtifactTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 16)
    private val server = FakeContentServer()
    private val client = AgentClient(server, "t", cloud = true)
    private val unknown = AtomicInteger()
    private val gone = AtomicInteger()

    private val catalog = ArtifactSource.Catalog(ID)
    private val task = ArtifactSource.Task(ID)

    @get:org.junit.Rule val limit: org.junit.rules.Timeout = org.junit.rules.Timeout.seconds(60)

    @Before fun setUp() {
        server.flags = listOf(ContentKind.Artifact.flag)
        server.put(ContentKind.Artifact, ID, "Launch plan")
        server.tell = { type, payload -> events.tryEmit(AgentEvent(null, type, payload)) }
    }

    @After fun tearDown() = scope.cancel()

    private fun markdown(text: String) = Version("markdown", "index.md" to text.toByteArray())

    private fun artifact(following: Boolean = true): TaskArtifact = TaskArtifact(ID, events, scope, unknown = { unknown.incrementAndGet() }, gone = { gone.incrementAndGet() }) { ref ->
        ArtifactLoader(ArtifactClient(client), client, scope, ref, sizeWait = 100, source = task)
    }.also { made ->
        runBlocking { eventually { events.subscriptionCount.value > 0 } }
        if (following) scope.launch { made.follow() }
    }

    private suspend fun eventually(check: suspend () -> Boolean) = withTimeout(15_000) { while (!check()) delay(5) }
    private fun TaskArtifact.text() = (shown.value.state.value as? ArtifactUi.Document)?.text

    // Whose it is.

    @Test fun oneIdIsTwoArtifactsOnTheWire() = runBlocking {
        server.publish(ID, markdown("# Plan"))
        val files = ArtifactClient(client)
        files.artifact(task)
        val version = files.version(task, null)
        files.versions(task)
        files.bytes(task, 1, "index.md")
        runCatching { files.preview(task, 1, "a b/c.png") }
        assertEquals(
            listOf("", "/versions/latest", "/versions", "/versions/1/files/index.md", "/versions/1/previews/a%20b/c.png").map { "GET /v0/task-artifacts/$ID$it" },
            server.calls.toList(),
        )
        assertEquals("its versions have the agent's ID, which says nothing", ID, version.artifactId)
        server.calls.clear()
        assertTrue("and the catalog has none of it", runCatching { files.version(catalog, null) }.isFailure)
        assertTrue(server.calls.isEmpty())
    }

    /** Whatever is kept, granted or staged of one never meets the other's. */
    @Test fun oneIdIsTwoArtifactsOnThisPhone() {
        assertNotEquals(catalog, task)
        assertEquals("the catalog's files stay where phones have them", "artifact/$ID", catalog.key)
        assertEquals("task-artifact/$ID", task.key)
        assertFalse(task.fileKey.startsWith(catalog.fileKey) || catalog.fileKey.startsWith(task.fileKey))
        val file = ArtifactFile("one.png", "image/png", 1)
        val keys = listOf(catalog, task).map { ArtifactMedia(ArtifactClient(client), it, 1) { null }.resourceId(file) }
        assertEquals(listOf("artifact/$ID/1/one.png", "task-artifact/$ID/1/one.png"), keys)
        // An ID can be chosen, and none makes a catalog artifact's key a task's.
        for (id in listOf("task", "taskartifact$ID", "artifact$ID")) assertNotEquals(task.key, ArtifactSource.Catalog(id).key)
    }

    @Test fun aPagesRequestsGoToItsOwnRoutes() {
        assertEquals("/v0/task-artifacts/$ID/api/v1/kv/entry?key=a%2Fb", BrowserPolicy.artifactPath("/api/v1/kv/entry?key=a%2Fb", task, 2))
        assertEquals("/v0/task-artifacts/$ID/versions/2/files/nested/app.js", BrowserPolicy.artifactPath("/nested/app.js", task, 2))
        for (target in listOf("//other/api/v1", "/api/../artifacts", "/api/%2e%2e/agents", "/api/a%2fb", "/api")) {
            assertTrue(target, runCatching { BrowserPolicy.artifactPath(target, task, 2) }.isFailure)
        }
        assertTrue(runCatching { BrowserPolicy.artifactPath("/a.js", ArtifactSource.Task("../artifacts/x"), 2) }.isFailure)
        val (head) = HttpHead.parse("GET /api/v1/users HTTP/1.1\r\nHost: page\r\nAuthorization: page\r\n\r\n".toByteArray())!!
        val sent = head.artifactRequest(task, 2, "device")
        assertEquals("GET /v0/task-artifacts/$ID/api/v1/users HTTP/1.1", sent.line)
        assertEquals("Bearer device", sent.value("Authorization"))
    }

    /** Each opening of a page has an origin, and so storage, of its own: nothing of it is made from the ID. */
    @Test fun aPagesOriginIsNotItsId() = runBlocking {
        server.publish(ID, Version("html", "index.html" to "<h1>Hi</h1>".toByteArray()))
        val loader = artifact().also { made -> eventually { made.shown.value.settled } }.shown.value
        val pages = List(2) { (loader.state.value as ArtifactUi.Page).prepare() }
        assertNotEquals(pages[0].url, pages[1].url)
        for (page in pages) {
            assertFalse(page.url, ID in page.url)
            assertTrue(page.synthetic)
            assertEquals(task, (page.scope as BrowserProxy.Scope.Artifact).source)
            assertEquals(task.key, page.artifactId)
        }
    }

    @Test fun aCardsChoicesAreItsOwnAndGoWithTheTask() {
        val computer = Any()
        val mine = GenUiState.of(computer, task, 1)
        val catalogs = GenUiState.of(computer, catalog, 1)
        assertNotSame(mine, catalogs)
        assertSame(mine, GenUiState.of(computer, task, 1))
        mine.save("button", "secret")
        GenUiState.forget(computer, task)
        assertNull(GenUiState.of(computer, task, 1).saved("button"))
        assertSame(catalogs, GenUiState.of(computer, catalog, 1))
    }

    /** The contract's rule: a result names exactly one card, by a field for each. */
    @Test fun aResultNamesExactlyOneCard() {
        fun card(names: String) = GenUiActionResult.parse(Json.parseToJsonElement("""{$names"element":"send","kind":"plugin","outcome":{"type":"success"}}"""))?.card
        val call = """"toolCall":{"agentId":"$ID","callId":"c1"},"""
        assertEquals(GenUiCard.Version(task, 2), card(""""taskArtifactId":"$ID","version":2,"""))
        assertEquals(GenUiCard.Version(catalog, 2), card(""""artifactId":"$ID","version":2,"""))
        assertEquals(GenUiCard.ToolCall(ID, "c1"), card(call))
        assertNotEquals(card(""""taskArtifactId":"$ID","version":2,"""), card(""""artifactId":"$ID","version":2,"""))
        for (names in listOf(
            "", """"version":2,""", """"artifactId":"$ID","taskArtifactId":"$ID","version":2,""", """"artifactId":"$ID","version":2,$call""",
            """"taskArtifactId":"$ID","version":2,$call""", """"taskArtifactId":"","version":2,""", """"taskArtifactId":"$ID",""",
        )) assertNull(names, card(names))
        assertEquals("/v0/task-artifacts/$ID/versions/2/actions", GenUiCard.Version(task, 2).actionsPath { it })
    }

    // Its versions.

    @Test fun aNewVersionTakesTheOldOnesPlace() = runBlocking {
        server.publish(ID, markdown("# One"))
        val artifact = artifact()
        eventually { artifact.text() == "# One" }
        assertEquals(1, artifact.shown.value.latest.value)
        val seen = CopyOnWriteArrayList<ArtifactUi>()
        scope.launch { artifact.shown.collect { seen += it.state.value } }
        server.publish(ID, markdown("# Two"))
        eventually { artifact.text() == "# Two" }
        assertEquals(2, artifact.shown.value.latest.value)
        assertTrue("never a loader in between: $seen", seen.all { it is ArtifactUi.Document })
        // Another's news is not its own, though a catalog artifact has its ID.
        server.calls.clear()
        events.emit(AgentEvent(null, "taskArtifact.updated", Json.parseToJsonElement("""{"taskArtifactId":"other"}""") as JsonObject))
        events.emit(AgentEvent(null, "artifact.updated", Json.parseToJsonElement("""{"artifactId":"$ID"}""") as JsonObject))
        delay(100)
        assertTrue(server.calls.isEmpty())
    }

    /** What came while the phone was away is there when it is back. */
    @Test fun aConnectionMadeAnewReadsWhatItMissed() = runBlocking {
        server.publish(ID, markdown("# One"))
        val artifact = artifact()
        eventually { artifact.text() == "# One" }
        server.publish(ID, markdown("# Two"), told = false)
        delay(50)
        assertEquals("# One", artifact.text())
        events.emit(AgentEvent(null, AgentEvent.HELLO, JsonObject(emptyMap())))
        eventually { artifact.text() == "# Two" }
    }

    /** One picked in History stays as newer ones come, and only hears that there are; the latest is followed again. */
    @Test fun aPickedVersionStays() = runBlocking {
        server.publish(ID, markdown("# One"))
        server.publish(ID, markdown("# Two"))
        val artifact = artifact()
        eventually { artifact.text() == "# Two" }
        artifact.pick(1)
        eventually { artifact.text() == "# One" }
        server.publish(ID, markdown("# Three"))
        eventually { artifact.shown.value.latest.value == 3 }
        assertEquals("# One", artifact.text())
        artifact.pick(null)
        eventually { artifact.text() == "# Three" }
        server.publish(ID, markdown("# Four"))
        eventually { artifact.text() == "# Four" }
    }

    /** Nothing is read while the page doesn't show; what came meanwhile is once it does. */
    @Test fun itReadsOnlyWhileItShows() = runBlocking {
        server.publish(ID, markdown("# One"))
        val artifact = artifact(following = false)
        server.publish(ID, markdown("# Two"))
        delay(50)
        assertTrue(server.calls.isEmpty())
        scope.launch { artifact.follow() }
        eventually { artifact.text() == "# Two" }
    }

    /** One that can't be read any more keeps what it shows, and whether its task is theirs is asked. */
    @Test fun aRefusedReadAsksForTheTask() = runBlocking {
        server.publish(ID, markdown("# One"))
        val artifact = artifact()
        eventually { artifact.text() == "# One" }
        server.hide(ID)
        events.emit(AgentEvent(null, AgentEvent.HELLO, JsonObject(emptyMap())))
        eventually { gone.get() == 1 }
        assertEquals("# One", artifact.text())
    }

    /** Another task's agent may write a version, said with no task or bot of its own: what is done on the card is still this task's, never that agent's. */
    @Test fun aCardIsItsTasksWhoeverWroteIt() = runBlocking {
        val render = java.io.File("src/debug/assets/genui/fixtures/01-stats.json").readBytes()
        server.publish(ID, Version("gen_ui", "index.genui.json" to "{}".toByteArray(), ".genui/render.json" to render).by("stranger"))
        val artifact = artifact()
        eventually { artifact.shown.value.state.value is ArtifactUi.GenUi }
        assertEquals(ID, (artifact.shown.value.state.value as ArtifactUi.GenUi).origin)
        val listed = ArtifactClient(client).versions(ArtifactSource.Task(ID)).first.last()
        assertEquals("said as the server has it", "stranger", listed.origin)
        assertEquals(true, listed.byAgent)
        assertEquals(true, listed.createdAt > 0)
    }

    /** A type made after this app is its task's plain page. */
    @Test fun aTypeThisAppDoesntKnowIsSaid() = runBlocking {
        for (type in listOf("hologram", "todo", "rich_document", "calendar", "")) {
            val id = "t" + type.filter(Char::isLetter)
            server.put(ContentKind.Artifact, id, "New")
            server.publish(id, Version(type, "index.html" to ByteArray(1)))
            val loader = ArtifactLoader(ArtifactClient(client), client, scope, ArtifactRef(id, 1, "", "", followsLatest = true), source = ArtifactSource.Task(id))
            loader.open()
            assertEquals(type, ArtifactUi.Unknown, loader.state.value)
        }
        server.publish(ID, Version("hologram", "index.holo" to ByteArray(1)))
        val artifact = artifact()
        eventually { unknown.get() == 1 }
        server.publish(ID, markdown("# Known"))
        eventually { artifact.text() == "# Known" }
        assertEquals(1, unknown.get())
    }

    private companion object {
        const val ID = "abc123"
    }
}
