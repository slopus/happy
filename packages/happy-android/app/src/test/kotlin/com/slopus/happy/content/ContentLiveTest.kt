package com.slopus.happy.content

import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentLinkStatus
import com.slopus.happy.artifacts.ArtifactClient
import com.slopus.happy.artifacts.ArtifactGoneException
import com.slopus.happy.artifacts.ArtifactSource
import com.slopus.happy.chat.obj
import com.slopus.happy.documents.DocumentBlock
import com.slopus.happy.documents.DocumentEditor
import com.slopus.happy.documents.DocumentLine
import com.slopus.happy.documents.DocumentMarkdown
import com.slopus.happy.documents.DocumentOpening
import com.slopus.happy.documents.DocumentRoutes
import com.slopus.happy.documents.DocumentHome
import com.slopus.happy.documents.DocumentRun
import com.slopus.happy.documents.DocumentSaveState
import com.slopus.happy.documents.DocumentSync
import com.slopus.happy.documents.DocumentSyncEvent
import com.slopus.happy.conversation.HeldConversations
import com.slopus.happy.conversation.NewTask
import com.slopus.happy.ui.artifacts.ArtifactUi
import com.slopus.happy.ui.artifacts.TaskArtifact
import com.slopus.happy.ui.artifacts.artifactLoader
import com.slopus.happy.ui.conversation.makeConversation
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** Two people's phones ([LivePhone]) on a real happy-cluster on this machine: tasks with content between them, over the wire. */
@RunWith(AndroidJUnit4::class)
class ContentLiveTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private lateinit var ann: LivePhone
    private lateinit var bob: LivePhone

    @Before fun setUp(): Unit = runBlocking {
        val (hers, his) = LivePhone.two(scope)
        ann = hers
        bob = his
    }

    @After fun tearDown() = scope.cancel()

    private suspend fun eventually(what: String, seen: () -> String = { "" }, check: suspend () -> Boolean) =
        LivePhone.eventually(what, { "asked ${ann.wire.asked.takeLast(30)} ${seen()}" }, check)

    private fun token(of: Int) = System.getenv("HAPPY_LIVE_TOKENS")!!.split(",")[of]
    private fun ids() = NewTask(AgentClient.newId(), AgentClient.newId(), AgentClient.newId(), AgentClient.newId())
    private fun path(kind: ContentKind, id: String) = if (kind == ContentKind.Document) "/v0/documents/$id/content" else "/v0/todo-lists/$id/todos"
    private suspend fun makePrivate(agentId: String, private: Boolean = true) = ann.session.setTaskPrivate(ann.shown(agentId)!!.taskId!!, private)

    /** One of hers, named and so published, once he has it. */
    private suspend fun shared(kind: ContentKind, title: String): String {
        val id = ann.session.createContent(kind, ids())
        ann.session.retitle(ann.shown(id)!!, title)
        eventually("his") { bob.shown(id)?.title == title }
        return id
    }

    @Test fun aNewOneIsHersUntilItIsNamedAndThenTheTeams() = runBlocking {
        // Those with content of their own; a quest has no routes, and agents make it.
        val kinds = listOf(ContentKind.Document, ContentKind.TodoList)
        assertEquals(kinds, ann.contents.offer.value!!.kinds - ContentKind.Quest)
        for (kind in kinds) {
            val other = kinds.first { it != kind }
            // One another test left empty would be opened again.
            ann.session.catalog.value.emptyDraftAgent(kind)?.let { left ->
                ann.session.retitle(ann.shown(left)!!, "Left over")
                eventually("no empty one") { ann.session.catalog.value.emptyDraftAgent(kind) == null }
            }
            val ids = ids()
            val id = ann.session.createContent(kind, ids)
            assertEquals(ids.agentId, id)
            assertEquals("a retry makes no second one", id, ann.session.createContent(kind, ids))
            val made = ann.shown(id)!!
            assertEquals(ContentTask(kind, id, ids.taskId, null, made.icon, writes = true, private = false, draft = true, ownerUserId = ann.me), made)
            assertNull("New task never reopens it", ann.session.catalog.value.emptyDraftAgent())
            assertEquals("its own kind does", id, ann.session.createContent(kind, ids()))
            makePrivate(id)
            assertTrue(ann.shown(id)!!.private)
            makePrivate(id, private = false)
            assertFalse(ann.shown(id)!!.private)
            for (route in listOf("/v0/agents/$id", path(kind, id))) assertEquals(route, 404, status(bob, 1, "GET", route))
            assertNull(bob.shown(id))

            // Its first name publishes it, and either of them may name it.
            ann.session.retitle(ann.shown(id)!!, "Quokka ${kind.wire}")
            eventually("his") { bob.shown(id)?.let { it.title == "Quokka ${kind.wire}" && it.writes && !it.draft } == true }
            eventually("no draft of hers") { ann.shown(id)?.draft == false }
            bob.session.retitle(bob.shown(id)!!, "Bob's")
            eventually("his name for it") { ann.shown(id)?.title == "Bob's" }
            for (phone in listOf(ann, bob)) {
                eventually("its one row") { phone.session.feed.value.conversations.filter { it.agentId == id }.map { it.content } == listOf(kind) }
            }
            assertEquals("the other kind's", 404, status(ann, 0, "GET", path(other, id)))
            val agent = AgentClient.json.parseToJsonElement(AgentClient(bob.wire, token(1)).send("GET", "/v0/agents/$id").text).obj!!["agent"].obj!!
            assertEquals(kind, ContentKind.of(agent["about"]))

            assertTrue("kept to open offline", bob.shown(id) != null)
            makePrivate(id)
            eventually("lost to him", { bob.contents.lost.value.toString() }) { bob.lost(id) }
            assertEquals("Bob's", bob.contents.lost.value.single { it.agentId == id }.title)
            assertNull(bob.shown(id))
            for (route in listOf("/v0/agents/$id", path(kind, id))) assertEquals(route, 404, status(bob, 1, "GET", route))
            assertTrue("hers still", ann.shown(id)!!.let { it.private && it.writes })
        }
    }

    @Test fun todosAreLiveAndNothingIsLeftOnceItIsPrivate() = runBlocking {
        val id = ann.session.createContent(ContentKind.TodoList, ids())
        val hers = MutableStateFlow(emptyList<String>())
        val his = MutableStateFlow(emptyList<String>())
        scope.launch { ann.session.todoLists.states(id).collect { state -> hers.value = state.active.map { it.text } } }
        eventually("opened") { ann.wire.asked.any { it.startsWith("GET ${path(ContentKind.TodoList, id)}") } }
        delay(500)
        assertTrue("opening it shares nothing", ann.shown(id)!!.draft && bob.shown(id) == null)

        ann.session.todoLists.add(id, "Bread")
        eventually("the first todo shares it") { bob.shown(id)?.writes == true && ann.shown(id)?.draft == false }
        val open = scope.launch { bob.session.todoLists.states(id).collect { state -> his.value = state.active.map { it.text } } }
        eventually("his") { his.value == listOf("Bread") }
        bob.session.todoLists.add(id, "Aardvark milk")
        eventually("hers, live") { hers.value.toSet() == setOf("Aardvark milk", "Bread") }
        ann.session.todoLists.add(id, "Cheese")
        eventually("his, live") { his.value.toSet() == setOf("Aardvark milk", "Bread", "Cheese") }
        eventually("kept to read offline") { bob.keeps("Aardvark") }

        bob.wire.offline = true
        bob.session.todoLists.add(id, "Typed on the plane")
        makePrivate(id)
        bob.wire.offline = false
        eventually("handed over") { bob.session.unsavedEdits.edits.value.any { it.id == id && it.text == "Typed on the plane" } }
        eventually("lost") { bob.lost(id) }
        open.cancel()
        eventually("nothing left on his phone", { "kept ${bob.keeping("Aardvark", "on the plane")}" }) { bob.keeping("Aardvark", "on the plane").isEmpty() }
        ann.session.todoLists.add(id, "Zebra")
        eventually("she goes on") { "Zebra" in hers.value }
        delay(500)
        assertFalse("never sent", "Typed on the plane" in hers.value)
        assertFalse("and he hears none of it", bob.keeps("Zebra"))
    }

    /** As the screen opens one: a new one gets its first line to type in. */
    private fun open(editor: DocumentEditor) {
        if (editor.lines.isEmpty()) editor.startLine(DocumentLine(DocumentBlock(DocumentEditor.newID(), "paragraph", content = DocumentBlock.Content.Inline(emptyList()))))
    }

    private fun type(editor: DocumentEditor, text: String) {
        open(editor)
        val block = editor.lines.last().block
        editor.setRuns(block.id, listOf(DocumentRun(block.plainText + text)))
    }

    private suspend fun edit(sync: DocumentSync): DocumentEditor {
        assertEquals(DocumentOpening.Ready, sync.start())
        val events = sync.events()
        val editor = sync.editor()!!
        editor.onLocalUpdate = { sync.local(it) }
        scope.launch { for (event in events) if (event is DocumentSyncEvent.Remote) synchronized(editor) { editor.applyRemote(event.update) } }
        return editor
    }

    private fun words(editor: DocumentEditor) = synchronized(editor) { DocumentMarkdown.markdown(editor.blocks) }
    private suspend fun stored(id: String) = DocumentRoutes.markdown(AgentClient(ann.wire, token(0)), id, home = DocumentHome.Own).first

    /** Opened and closed again, a new one is still the draft it was, and nothing of it was written: its first words publish it. */
    @Test fun openingANewDocumentSharesNothing() = runBlocking {
        val id = ann.session.createContent(ContentKind.Document, ids())
        repeat(2) {
            val sync = ann.session.ownDocuments.document(id)
            val editor = edit(sync)
            synchronized(editor) { open(editor) }
            assertEquals(1, editor.lines.size)
            delay(1_500)
            assertEquals(DocumentSaveState.Saved, sync.saveState())
            sync.release()
        }
        assertTrue("it was read", ann.wire.asked.any { it.startsWith("GET /v0/documents/$id/state") })
        assertEquals("nothing was written", emptyList<String>(), ann.wire.asked.filter { "/v0/documents/$id/updates" in it })
        val (_, seq) = DocumentRoutes.markdown(AgentClient(ann.wire, token(0)), id, home = DocumentHome.Own)
        assertEquals(0, seq ?: 0)
        ann.wire.offline = true
        ann.wire.offline = false
        eventually("read again") { ann.session.status.value == AgentLinkStatus.Connected }
        assertTrue(ann.shown(id)!!.let { it.draft && it.title == null })
        assertEquals(404, status(bob, 1, "GET", "/v0/agents/$id"))

        val editor = edit(ann.session.ownDocuments.document(id))
        synchronized(editor) { type(editor, "Aardvark plan.") }
        eventually("its first words share it") { bob.shown(id) != null && ann.shown(id)?.draft == false }
        assertEquals("Aardvark plan.", stored(id).trim())
    }

    @Test fun aDocumentIsWrittenTogetherAndNothingIsLeftOnceItIsPrivate() = runBlocking {
        val id = shared(ContentKind.Document, "Plan")
        val hers = ann.session.ownDocuments.document(id)
        val his = bob.session.ownDocuments.document(id)
        val annEditor = edit(hers)
        val bobEditor = edit(his)
        synchronized(annEditor) { type(annEditor, "Aardvark plan.") }
        eventually("his, live") { "Aardvark plan." in words(bobEditor) }
        synchronized(bobEditor) { type(bobEditor, " And more.") }
        eventually("hers, live") { "Aardvark plan. And more." in words(annEditor) }
        eventually("saved") { his.saveState() == DocumentSaveState.Saved }

        bob.wire.offline = true
        synchronized(bobEditor) { type(bobEditor, " Typed on the plane.") }
        eventually("waits") { his.saveState() == DocumentSaveState.Waiting }
        makePrivate(id)
        bob.wire.offline = false
        eventually("handed over") { bob.session.unsavedEdits.edits.value.any { it.id == id && "Typed on the plane." in it.text } }
        eventually("lost") { bob.lost(id) }
        eventually("his editor too") { his.isClosed() }
        eventually("nothing left on his phone", { "kept ${bob.keeping("Aardvark", "on the plane")}" }) { bob.keeping("Aardvark", "on the plane").isEmpty() }
        synchronized(annEditor) { type(annEditor, " Zebra.") }
        eventually("she goes on") { "Zebra." in stored(id) }
        delay(500)
        assertFalse("never sent", "plane" in stored(id))
        assertFalse("and he hears none of it", bob.keeps("Zebra") || "Zebra" in words(bobEditor))
    }

    private fun holdChat(phone: LivePhone, agentId: String) = phone.session.conversations.hold(agentId) { phone.session.makeConversation(agentId, null) }
    private fun said(hold: HeldConversations.Hold) = hold.conversation.state.value.rows.toString()
    private suspend fun status(phone: LivePhone, token: Int, method: String, path: String): Int = try {
        AgentClient(phone.wire, token(token)).send(method, path, if (method == "GET") null else buildJsonObject {}).status
    } catch (e: AgentApiException) {
        e.status
    }

    /** Its conversation is its task's own: a first message publishes it, both write there, and losing the task takes it all away. */
    @Test fun itsConversationIsItsTasks() = runBlocking {
        assumeTrue("no fake model", System.getenv("HAPPY_LIVE_MODEL") != null)
        // Those the server makes: agents alone make an artifact, and a quest needs its flag (`quests`).
        val kinds = ann.contents.offer.value!!.kinds
        assertTrue("$kinds", kinds.containsAll(listOf(ContentKind.Document, ContentKind.TodoList)))
        assertEquals("a quest where they are on", ann.contents.shows(ContentKind.Quest), ContentKind.Quest in kinds)
        for (kind in kinds) {
            val id = ann.session.createContent(kind, ids())
            val taskId = ann.shown(id)!!.taskId!!
            val annChat = holdChat(ann, id)
            eventually("hers, read") { annChat.conversation.state.value.let { it.synced && it.canSend } }
            annChat.conversation.send("Aardvark question\n#fake: say Numbat answer")
            eventually("a message shares it", { ann.shown(id).toString() }) { bob.shown(id)?.kind == kind && ann.shown(id)?.draft == false }
            val bobChat = holdChat(bob, id)
            eventually("both read it") { listOf(annChat, bobChat).all { "Aardvark question" in said(it) && "Numbat answer" in said(it) } }
            bobChat.conversation.send("Go on\n#fake: say Wombat answer")
            eventually("his too") { "Wombat answer" in said(annChat) }
            eventually("kept to read offline") { bob.keeps("Numbat answer") }

            makePrivate(id)
            eventually("lost") { bob.lost(id) }
            bobChat.release()
            eventually("nothing left on his phone", { "kept ${bob.keeping("Numbat answer", "Aardvark question", "Wombat answer")}" }) { bob.keeping("Numbat answer", "Aardvark question", "Wombat answer").isEmpty() }
            for (route in listOf("/v0/agents/$id", "/v0/agents/$id/messages", "/v0/tasks/$taskId", path(kind, id))) {
                assertTrue(route, status(bob, 1, "GET", route) in listOf(403, 404))
            }
            annChat.conversation.send("Still here\n#fake: say Bilby answer")
            eventually("she goes on") { "Bilby answer" in said(annChat) }
            delay(500)
            assertFalse("and he hears none of it", bob.keeps("Bilby"))
            annChat.release()
        }
    }

    /** She writes to [chat], whose agent then makes [calls]; full access, as the fake model gives no verdict as Auto's reviewer. */
    private suspend fun ask(chat: HeldConversations.Hold, words: String, calls: String) {
        val conversation = chat.conversation
        eventually("hers, read") { conversation.state.value.let { it.synced && it.canSend } }
        if (conversation.state.value.mode == null) {
            conversation.send("Hello\n#fake: say Hello back")
            eventually("its first answer") { "Hello back" in said(chat) && conversation.state.value.mode != null }
        }
        conversation.setMode(conversation.state.value.mode!!.copy(permissionMode = "full_access"))
        conversation.send("$words\n#fake: $calls")
    }

    /** What the server answers Bob's [method] to [path]: its status and code. */
    private suspend fun answer(method: String, path: String, body: JsonObject? = null): String = try {
        "${bob.client.send(method, path, body).status}"
    } catch (e: AgentApiException) {
        "${e.status} ${e.code}"
    }

    /**
     * A plain task its reader has open turns into an artifact: he follows its versions as they come and reads their files,
     * then may only read it, then loses it, and with it all of it on his phone (`task_artifacts` on).
     */
    @Test fun aTaskBecomesAnArtifactWhichItsReaderFollowsUntilHeLosesIt() = runBlocking {
        assumeTrue("no fake model", System.getenv("HAPPY_LIVE_MODEL") != null)
        assumeTrue("task_artifacts is off", ann.contents.shows(ContentKind.Artifact))
        val ids = ids()
        val (name, mark) = listOf("Quokka", "Aardvark").map(LivePhone::only)
        val id = ids.agentId
        ann.client.send("POST", "/v0/tasks", buildJsonObject { put("id", ids.taskId); put("agentId", id); put("mutationId", ids.mutationId); put("name", "$name launch") })
        eventually("both have it") { listOf(ann, bob).all { ids.taskId in it.session.catalog.value.tasks } }
        val annChat = holdChat(ann, id)
        val bobChat = holdChat(bob, id)
        eventually("he has it open") { bobChat.conversation.state.value.synced }
        assertEquals("a plain task", ContentShown.Plain, bob.session.contentShownNow(id))
        assertEquals("404 not_found", answer("GET", "/v0/task-artifacts/$id"))

        ask(annChat, "Turn", """call turn_task_into {"kind":"artifact","artifact":{"type":"markdown","content":"# $mark one"}}; say Turned now""")
        eventually("it turned, for both") { listOf(ann, bob).all { it.shown(id)?.kind == ContentKind.Artifact } }
        assertEquals(ContentTask(ContentKind.Artifact, id, ids.taskId, "$name launch", bob.shown(id)!!.icon, writes = true, ownerUserId = ann.me), bob.shown(id))
        eventually("in the same conversation") { "Turned now" in said(bobChat) }

        // What his page follows, from its first look.
        val source = ArtifactSource.Task(id)
        val resources = ApplicationProvider.getApplicationContext<android.content.Context>().resources
        val page = TaskArtifact(id, bob.session.events, scope) { ref -> artifactLoader(bob.session, scope, resources, source, ref) }
        val open = scope.launch { page.follow() }
        fun text() = (page.shown.value.state.value as? ArtifactUi.Document)?.text
        fun seen() = "the page has ${page.shown.value.state.value}"
        eventually("its first version", ::seen) { text() == "# $mark one" }
        assertEquals(1, page.shown.value.version?.number)

        ask(annChat, "Next", """call write_artifact_file {"taskArtifactId":"$id","path":"index.md","content":"# $mark two"}""")
        eventually("the second, live", ::seen) { text() == "# $mark two" }
        assertEquals(2, page.shown.value.version?.number)
        val files = ArtifactClient(bob.client)
        assertEquals("# $mark two", files.bytes(source, 2, "index.md").decodeToString())
        assertEquals("and the older one's", "# $mark one", files.bytes(source, 1, "index.md").decodeToString())
        assertEquals(listOf(2, 1), files.versions(source).first.map { it.number })
        assertEquals("the catalog has none", "404 not_found", answer("GET", "/v0/artifacts/$id"))

        // He may only read it.
        val entry = "${source.route}/api/v1/kv/entry?key=score"
        val value = buildJsonObject { put("value", 1) }
        val renamed = buildJsonObject { put("name", "His") }
        val words = buildJsonObject { put("text", "Wombat"); put("delivery", "queue") }
        assertEquals("he writes", "200", answer("PUT", entry, value))
        val policy = """{"targets":{"kind":"agent","ids":["${ids.taskId}"]},"mode":"deny","description":"Read only.","rules":{"rules":[{"users":["${bob.me}"],"actions":["write"]}]}}"""
        ann.client.send("POST", "/v0/policies", AgentClient.json.parseToJsonElement(policy).jsonObject)
        eventually("he only reads", { bob.shown(id).toString() }) { bob.shown(id)?.writes == false }
        assertEquals("403 forbidden", answer("PUT", entry, value))
        assertEquals("403 forbidden", answer("PATCH", "/v0/tasks/${ids.taskId}", renamed))
        assertEquals("403 forbidden", answer("POST", "/v0/agents/$id/send", words))
        assertEquals("he reads on", "# $mark two", files.bytes(source, 2, "index.md").decodeToString())
        ask(annChat, "More", """call write_artifact_file {"taskArtifactId":"$id","path":"index.md","content":"# $mark three"}; say Third now""")
        eventually("and still live", ::seen) { text() == "# $mark three" }
        assertFalse(bob.lost(id))
        eventually("its conversation is on his phone", { said(bobChat) }) { bob.keeps("Third now") }

        // And then not even that.
        makePrivate(id)
        eventually("lost to him", { bob.contents.lost.value.toString() }) { bob.lost(id) }
        assertEquals(LostContent(id, ContentKind.Artifact, "$name launch", setOf(id)), bob.contents.lost.value.single { it.agentId == id })
        assertNull("no page of it", bob.shown(id))
        bobChat.release()
        eventually("nothing left on his phone", { "kept ${bob.keeping(mark, name, "Third now")}" }) { bob.keeping(mark, name, "Third now").isEmpty() }
        for (route in listOf("", "/versions", "/versions/latest", "/versions/3/files/index.md")) assertEquals(route, "404 not_found", answer("GET", source.route + route))
        assertTrue("said as gone", runCatching { files.version(source, null) }.exceptionOrNull() is ArtifactGoneException)
        assertEquals("404 not_found", answer("PUT", entry, value))
        ask(annChat, "Alone", """call write_artifact_file {"taskArtifactId":"$id","path":"index.md","content":"# Zebra four"}; say Bilby answer""")
        eventually("she goes on") { runCatching { ArtifactClient(ann.client).bytes(source, 4, "index.md").decodeToString() }.getOrNull() == "# Zebra four" }
        delay(1_000)
        assertEquals("and he hears none of it", "# $mark three", text())
        assertFalse(bob.keeps("Zebra") || bob.keeps("Bilby"))
        assertNull(bob.shown(id))
        open.cancel()
        page.close()
        annChat.release()
    }
}
