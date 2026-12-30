package com.slopus.happy.content

import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentLinkStatus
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
import com.slopus.happy.ui.conversation.makeConversation
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.buildJsonObject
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
            assertEquals(ContentTask(kind, id, ids.taskId, null, made.icon, writes = true, private = false, draft = true), made)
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
        eventually("nothing left on his phone") { !bob.keeps("Aardvark") && !bob.keeps("on the plane") }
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
        eventually("nothing left on his phone") { !bob.keeps("Aardvark") && !bob.keeps("on the plane") }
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
        // Agents alone make an artifact.
        for (kind in ContentKind.entries - ContentKind.Artifact) {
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
            eventually("nothing left on his phone") { listOf("Numbat answer", "Aardvark question", "Wombat answer").none(bob::keeps) }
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
}
