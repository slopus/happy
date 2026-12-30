package com.slopus.happy.ui.content

import android.view.View
import android.view.ViewGroup
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.toRoute
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.chat.str
import com.slopus.happy.content.ContentKind
import com.slopus.happy.content.LivePhone
import com.slopus.happy.conversation.NewTask
import com.slopus.happy.documents.DocumentBlock
import com.slopus.happy.documents.DocumentEditor
import com.slopus.happy.documents.DocumentFixtures
import com.slopus.happy.documents.DocumentHome
import com.slopus.happy.documents.DocumentLine
import com.slopus.happy.documents.DocumentOpening
import com.slopus.happy.documents.DocumentRoutes
import com.slopus.happy.documents.DocumentRun
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.conversation.ConversationComposerTags
import com.slopus.happy.ui.conversation.ConversationPlace
import com.slopus.happy.ui.conversation.ConversationRoute
import com.slopus.happy.ui.conversation.ConversationScreen
import com.slopus.happy.ui.conversation.ConversationScreenActions
import com.slopus.happy.ui.conversation.ConversationScreenTags
import com.slopus.happy.ui.conversation.makeConversation
import com.slopus.happy.ui.documents.DocumentScreenTags
import com.slopus.happy.ui.documents.DocumentTextView
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The page of a task with content on a real happy-cluster ([LivePhone]), as its agent and other people change it while it is on screen. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ContentLiveScreensTest {
    @get:Rule val rule = createComposeRule()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private lateinit var ann: LivePhone
    private lateinit var bob: LivePhone
    /** Whose screen it is. */
    private lateinit var shown: LivePhone
    private lateinit var nav: NavHostController
    private lateinit var root: View

    @Before fun setUp() = runBlocking {
        val (hers, his) = LivePhone.two(scope)
        ann = hers
        bob = his
        shown = ann
        assumeTrue("no fake model", System.getenv("HAPPY_LIVE_MODEL") != null)
    }

    @After fun tearDown() = scope.cancel()

    private fun until(what: String, seen: () -> String = { "" }, millis: Long = 20_000, check: () -> Boolean) {
        val end = System.currentTimeMillis() + millis
        while (System.currentTimeMillis() < end) {
            org.robolectric.shadows.ShadowLooper.idleMainLooper()
            rule.waitForIdle()
            if (check()) return
            Thread.sleep(15)
        }
        throw AssertionError("never came: $what; the page has ${editing()?.text}, asked ${shown.wire.asked.takeLast(25)} ${seen()}")
    }

    private fun aWhile(millis: Long) {
        val end = System.currentTimeMillis() + millis
        until("a while") { System.currentTimeMillis() > end }
    }

    /** [phone] at [agentId]'s page. */
    private fun show(agentId: String, fresh: Boolean = false, phone: LivePhone = ann) {
        shown = phone
        rule.setHappyContent {
            root = LocalView.current
            nav = rememberNavController()
            com.slopus.happy.ui.layout.ProvideWindowLayout {
                NavHost(nav, startDestination = ConversationRoute("c", agentId, keyboard = fresh)) {
                    composable<ConversationRoute> { entry ->
                        ContentPageEntry(phone.session, nav, entry, entry.toRoute<ConversationRoute>()) { place -> Chat(agentId, place) }
                    }
                }
                ContentEffects(nav, phone.session)
            }
        }
    }

    @Composable
    private fun Chat(agentId: String, place: ConversationPlace) = Box(Modifier.testTag("chat $agentId")) {
        val conversation = remember(agentId) { shown.session.conversations.hold(agentId) { shown.session.makeConversation(agentId, null) }.conversation }
        val state by conversation.state.collectAsStateWithLifecycle()
        ConversationScreen(state, ConversationScreenActions(onBack = place.onBack), about = place.content?.let { contentAbout(it) }, beside = place.beside)
    }

    private fun shows(tag: String) = rule.onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().any { it.layoutInfo.isPlaced }
    private fun says(words: String) = rule.onAllNodesWithText(words, substring = true, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
    private fun titled(words: String) = rule.onAllNodes(hasTestTag(ContentTags.TITLE) and hasText(words), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    /** The document's own text on screen. */
    private fun editing(): DocumentTextView? {
        fun find(view: View): DocumentTextView? = view as? DocumentTextView ?: (view as? ViewGroup)?.let { group -> (0 until group.childCount).firstNotNullOfOrNull { find(group.getChildAt(it)) } }
        return if (::root.isInitialized) find(root.rootView) else null
    }
    private fun reads(words: String) = editing()?.text?.contains(words) == true
    private fun updates(id: String) = ann.wire.asked.filter { "/v0/documents/$id/updates" in it }

    private fun ids() = NewTask(AgentClient.newId(), AgentClient.newId(), AgentClient.newId(), AgentClient.newId())

    /** [phone]'s person, Bob unless said, writes to [agentId], whose agent then makes [calls]; full access, as the fake model gives no verdict as Auto's reviewer. */
    private fun ask(agentId: String, calls: String, phone: LivePhone = bob) = runBlocking {
        val chat = phone.session.conversations.hold(agentId) { phone.session.makeConversation(agentId, null) }.conversation
        LivePhone.eventually("their chat") { chat.state.value.synced && chat.state.value.canSend }
        if (chat.state.value.mode == null) {
            chat.send("Hello\n#fake: say Hello back")
            LivePhone.eventually("its first answer") { "Hello back" in chat.state.value.rows.toString() && chat.state.value.mode != null }
        }
        chat.setMode(chat.state.value.mode!!.copy(permissionMode = "full_access"))
        chat.send("Go on\n#fake: say Done now; $calls")
    }

    /** Her ordinary conversation turns into a document as its agent makes it one: the same page and conversation, her unsent words kept; then the agent's edit comes in on screen. */
    @Test fun aTaskTurnsWhileOpenAndItsAgentsEditComesInLive() {
        val ids = ids()
        runBlocking {
            ann.client.send("POST", "/v0/tasks", buildJsonObject { put("id", ids.taskId); put("agentId", ids.agentId); put("mutationId", ids.mutationId); put("name", "Trip") })
            LivePhone.eventually("both have it") { listOf(ann, bob).all { ids.taskId in it.session.catalog.value.tasks } }
        }
        val id = ids.agentId
        show(id)
        until("her conversation") { shows("chat $id") && shows(ConversationComposerTags.INPUT) }
        assertTrue("an ordinary one", !shows(ContentTags.SIDEBAR_COLUMN))
        rule.node(ConversationComposerTags.INPUT).performClick()
        rule.node(ConversationComposerTags.INPUT).performTextInput("Add sun cream")

        ask(id, """call turn_task_into {"kind":"document","text":"Packing list\n\nPassport"}""")
        until("it turned") { shows(ContentTags.SIDEBAR_COLUMN) && ann.shown(id)?.kind == ContentKind.Document }
        until("the answer, in the same conversation") { says("Done now") }
        assertTrue("open", shows("chat $id"))
        rule.node(ConversationComposerTags.INPUT).assertTextContains("Add sun cream").assertIsFocused()
        assertEquals("the task's name", "Trip", ann.shown(id)!!.title)
        rule.node(ConversationScreenTags.BACK).performClick()
        until("the document") { shows(DocumentScreenTags.TEXT) && !shows("chat $id") && reads("Passport") }

        ask(id, """call edit_document {"documentId":"$id","old_string":"Passport","new_string":"Passport and visa"}""")
        until("the agent's edit, live") { reads("Passport and visa") && reads("Packing list") }
        assertTrue("she wrote nothing", updates(id).isEmpty())
        rule.node(ContentTags.SIDEBAR).performClick()
        until("the conversation again") { shows("chat $id") }
        rule.node(ConversationComposerTags.INPUT).assertTextContains("Add sun cream")
    }

    /** An untitled one is named by the server from what is written in it, while her cursor is in the empty title: the name comes in there, and nothing else moves. */
    @Test fun itsAutomaticNameComesInUnderTheCursor() {
        val id = runBlocking { ann.session.createContent(ContentKind.Document, ids()) }
        show(id, fresh = true)
        until("the title") { says("Untitled document") && shows(DocumentScreenTags.TEXT) }
        rule.node(ContentTags.TITLE).assertIsFocused()
        runBlocking {
            // Written on another of her devices, as far as this page knows.
            val sync = ann.session.ownDocuments.document(id)
            assertEquals(DocumentOpening.Ready, sync.start())
            val editor = sync.editor()!!
            editor.onLocalUpdate = { sync.local(it) }
            editor.startLine(DocumentLine(DocumentBlock(DocumentEditor.newID(), "paragraph", content = DocumentBlock.Content.Inline(emptyList()))))
            editor.setRuns(editor.lines.last().id, listOf(DocumentRun("Quokka habitats of Rottnest Island")))
        }
        until("its words share it") { ann.shown(id)?.draft == false && bob.shown(id) != null }
        until("shown as saved") { says("Saved") && !shows(ContentTags.PRIVACY) }
        assertEquals(null, ann.shown(id)!!.title)
        val at = rule.node(ContentTags.TITLE).bounds
        val words = rule.node(DocumentScreenTags.TEXT).bounds
        until("its name", millis = 40_000) { ann.shown(id)?.title != null && !says("Untitled document") }
        val name = ann.shown(id)!!.title!!
        assertTrue(name, titled(name))
        rule.node(ContentTags.TITLE).assertIsFocused()
        assertEquals("nothing moved", at to words, rule.node(ContentTags.TITLE).bounds to rule.node(DocumentScreenTags.TEXT).bounds)
        until("his too") { bob.shown(id)?.title == name }
        aWhile(500)
        assertTrue("never sent back as hers", ann.wire.asked.none { it.startsWith("PATCH /v0/tasks/") })
    }

    /** Blocks another editor wrote without IDs: opened, and with the cursor in them, nothing is written; the first words are one change, to that line. */
    @Test fun openingBlocksWithoutIDsWritesNothing() {
        val id = runBlocking {
            val id = ann.session.createContent(ContentKind.Document, ids())
            DocumentRoutes.sendUpdate(ann.client, id, AgentClient.newId(), DocumentFixtures.withoutIDs("One", "Two", "Three"), DocumentHome.Own)
            LivePhone.eventually("shared") { bob.shown(id) != null && ann.shown(id)?.draft == false }
            id
        }
        val before = updates(id).size
        show(id)
        until("the document") { shows(DocumentScreenTags.TEXT) && reads("Three") }
        rule.runOnIdle { editing()!!.requestFocus(); editing()!!.setSelection(3) }
        aWhile(1_500)
        assertTrue(editing()!!.isFocused)
        assertEquals("opened and focused, nothing sent", before, updates(id).size)
        rule.runOnIdle { editing()!!.text.insert(3, " more") }
        until("saved") { updates(id).size > before && says("Saved") }
        aWhile(500)
        assertEquals("once", before + 1, updates(id).size)
        val (text, _) = runBlocking { DocumentRoutes.markdown(bob.client, id, home = DocumentHome.Own) }
        assertEquals(listOf("One more", "Two", "Three"), text.lines().filter { it.isNotBlank() })
    }

    /** A policy takes only the writing away from someone who has it open: they read on, at once; what they typed offline meanwhile is handed back, never saved; and they write again as it is lifted. */
    private fun writingComesAndGoes(kind: ContentKind) {
        val document = kind == ContentKind.Document
        val (id, taskId) = runBlocking {
            val id = ann.session.createContent(kind, ids())
            ann.session.retitle(ann.shown(id)!!, "Offsite")
            LivePhone.eventually("his") { bob.shown(id)?.writes == true }
            if (document) DocumentRoutes.sendUpdate(ann.client, id, AgentClient.newId(), DocumentFixtures.withoutIDs("Venue"), DocumentHome.Own)
            else ann.session.todoLists.add(id, "Venue")
            id to ann.shown(id)!!.taskId!!
        }
        show(id, phone = bob)
        fun fields() = rule.onAllNodes(hasSetTextAction(), useUnmergedTree = true).fetchSemanticsNodes().count { it.layoutInfo.isPlaced }
        fun editable() = !says("View only") && fields() > 0 && (!document || editing()!!.isFocusableInTouchMode)
        fun readOnly() = says("View only") && fields() == 0 && (!document || !editing()!!.isFocusableInTouchMode)
        fun has(words: String) = if (document) reads(words) else says(words)
        until("open to write") { has("Venue") && editable() }

        // Turned off and on again by the owner, as in Settings.
        var policy = runBlocking {
            val body = """{"targets":{"kind":"agent","ids":["$taskId"]},"mode":"deny","description":"Read only.","rules":{"rules":[{"users":["${bob.me}"],"actions":["write"]}]}}"""
            policyOf(ann.client.send("POST", "/v0/policies", AgentClient.json.parseToJsonElement(body).jsonObject).text)
        }
        until("he only reads", millis = PROMPT) { has("Venue") && readOnly() }
        policy = enable(policy, false)
        until("he writes again", millis = PROMPT) { has("Venue") && editable() }

        // Typed with no connection, while it is taken away again.
        bob.wire.offline = true
        if (document) rule.runOnIdle { editing()!!.text.let { it.insert(it.length, " typed on the plane") } }
        else runBlocking { bob.session.todoLists.add(id, "typed on the plane") }
        until("on his screen") { has("typed on the plane") }
        policy = enable(policy, true)
        bob.wire.offline = false
        until("said, with his words") { says("Changes not saved") && says("typed on the plane") && says("Copy my text") }
        rule.onNodeWithText("Copy my text").performClick()
        val clipboard = root.context.getSystemService(android.content.ClipboardManager::class.java)
        until("copied") { "typed on the plane" in clipboard.primaryClip?.getItemAt(0)?.text.toString() }
        until("he only reads, the server's") { !says("Changes not saved") && has("Venue") && !has("typed on the plane") && readOnly() }
        enable(policy, false)
        until("he writes once more", millis = PROMPT) { editable() }

        if (document) rule.runOnIdle { editing()!!.text.let { it.insert(it.length, " booked") } }
        else runBlocking { bob.session.todoLists.add(id, "booked") }
        fun stored() = runBlocking { if (document) DocumentRoutes.markdown(ann.client, id, home = DocumentHome.Own).first else ann.client.send("GET", "/v0/todo-lists/$id/todos").text }
        until("saved") { "booked" in stored() }
        assertTrue("never sent", "plane" !in stored())
    }

    /** [id]'s page on Bob's screen, home behind it. */
    private fun openFromHome(id: String) {
        shown = bob
        rule.setHappyContent {
            root = LocalView.current
            nav = rememberNavController()
            com.slopus.happy.ui.layout.ProvideWindowLayout {
                NavHost(nav, startDestination = "home") {
                    composable("home") { androidx.compose.material3.Text("at home") }
                    composable<ConversationRoute> { entry -> ContentPageEntry(bob.session, nav, entry, entry.toRoute<ConversationRoute>()) { place -> Chat(id, place) } }
                }
                ContentEffects(nav, bob.session)
            }
        }
        rule.runOnIdle { nav.navigate(ConversationRoute("c", id)) }
    }

    private enum class Away { No, Offline, Behind }

    /** A policy takes the reading away from someone who has it open, as they look, with no connection, or with the app behind: the page closes, home has it no more, and nothing of it is left on the phone. */
    private fun readingGoes(kind: ContentKind, away: Away) {
        val document = kind == ContentKind.Document
        val (name, words, chat) = listOf("Quokka", "Aardvark", "Numbat").map(LivePhone::only)
        val (id, taskId) = runBlocking {
            val id = ann.session.createContent(kind, ids())
            ann.session.retitle(ann.shown(id)!!, "$name offsite")
            LivePhone.eventually("his") { bob.shown(id)?.writes == true }
            if (document) DocumentRoutes.sendUpdate(ann.client, id, AgentClient.newId(), DocumentFixtures.withoutIDs("$words venue"), DocumentHome.Own)
            else ann.session.todoLists.add(id, "$words venue")
            // Its conversation is on his phone too.
            val hers = ann.session.conversations.hold(id) { ann.session.makeConversation(id, null) }
            LivePhone.eventually("her chat") { hers.conversation.state.value.let { it.synced && it.canSend } }
            hers.conversation.send("$chat question\n#fake: say $chat answer")
            val his = bob.session.conversations.hold(id) { bob.session.makeConversation(id, null) }
            LivePhone.eventually("the answer, kept", { "he has ${his.conversation.state.value.rows}, kept ${bob.keeping(chat)}, asked ${bob.wire.asked.takeLast(25)}; hers ${hers.conversation.state.value.rows}" }) { "$chat answer" in his.conversation.state.value.rows.toString() && bob.keeps("$chat answer") }
            his.release()
            id to ann.shown(id)!!.taskId!!
        }
        openFromHome(id)
        fun has(words: String) = if (document) reads(words) else says(words)
        until("open") { has("$words venue") && !says("at home") }
        fun listed() = bob.session.feed.value.conversations.any { it.agentId == id }
        assertTrue(listed())
        // A document is kept as its update, whose words are in it as they are.
        until("kept to read offline") { bob.keeps(words) }

        assertTrue("live", bob.wire.linked)
        when (away) {
            Away.No -> Unit
            Away.Offline -> bob.wire.offline = true
            Away.Behind -> {
                bob.front.value = false
                until("its link stopped") { !bob.wire.linked }
            }
        }
        val from = bob.wire.asked.size
        runBlocking {
            val body = """{"targets":{"kind":"agent","ids":["$taskId"]},"mode":"deny","description":"Not his.","rules":{"rules":[{"users":["${bob.me}"],"actions":["read","write"]}]}}"""
            ann.client.send("POST", "/v0/policies", AgentClient.json.parseToJsonElement(body).jsonObject)
        }
        if (away != Away.No) {
            aWhile(500)
            assertTrue("it can't know yet", has("$words venue"))
        }
        bob.wire.offline = false
        bob.front.value = true
        until("it closed, and says so", { bob.wire.asked.drop(from).toString() }) { says("at home") && says("“$name offsite” is no longer available") }
        assertTrue("the agent says why: ${bob.wire.asked.drop(from)}", bob.wire.asked.drop(from).any { it == "GET /v0/agents/$id 403" })
        until("home has it no more") { !listed() && taskId !in bob.session.catalog.value.tasks && id !in bob.session.catalog.value.agents }
        until("nothing left on his phone", { "kept ${bob.keeping(name, words, chat)}, ${bob.wire.asked.drop(from)}" }) { bob.keeping(name, words, chat).isEmpty() }
        assertTrue("hers goes on", ann.shown(id)!!.writes)
    }
    @Test fun aPolicyTakesAnOpenDocument() = readingGoes(ContentKind.Document, Away.No)
    @Test fun aPolicyTakesAnOpenTodoList() = readingGoes(ContentKind.TodoList, Away.No)
    @Test fun aPolicyTakesADocumentWhileOffline() = readingGoes(ContentKind.Document, Away.Offline)
    @Test fun aPolicyTakesATodoListWhileOffline() = readingGoes(ContentKind.TodoList, Away.Offline)
    @Test fun aPolicyTakesADocumentWhileBehind() = readingGoes(ContentKind.Document, Away.Behind)
    @Test fun aPolicyTakesATodoListWhileBehind() = readingGoes(ContentKind.TodoList, Away.Behind)

    /** A task he has open turns into an artifact under his eyes, a new version takes the first one's place, he may only read it, and as its owner makes it private the page closes (`task_artifacts` on). */
    @Test fun anArtifactComesInLiveAndClosesOnceItIsPrivate() {
        assumeTrue("task_artifacts is off", bob.contents.shows(ContentKind.Artifact))
        val ids = ids()
        val (name, one, two) = listOf("Quokka", "Aardvark", "Numbat").map(LivePhone::only)
        val id = ids.agentId
        runBlocking {
            ann.client.send("POST", "/v0/tasks", buildJsonObject { put("id", ids.taskId); put("agentId", id); put("mutationId", ids.mutationId); put("name", "$name launch") })
            LivePhone.eventually("both have it") { listOf(ann, bob).all { ids.taskId in it.session.catalog.value.tasks } }
        }
        openFromHome(id)
        until("his conversation") { shows("chat $id") && !shows(ContentTags.SIDEBAR_COLUMN) }
        ask(id, """call turn_task_into {"kind":"artifact","artifact":{"type":"markdown","content":"$one one"}}""", phone = ann)
        until("it turned") { shows(ContentTags.SIDEBAR_COLUMN) && bob.shown(id)?.kind == ContentKind.Artifact }
        rule.node(ConversationScreenTags.BACK).performClick()
        until("its first version") { shows(ContentTags.SCREEN) && !shows("chat $id") && says("$one one") && titled("$name launch") }
        ask(id, """call write_artifact_file {"taskArtifactId":"$id","path":"index.md","content":"$one one\n\n$two two"}""", phone = ann)
        until("the second, live") { says("$two two") }

        runBlocking {
            val body = """{"targets":{"kind":"agent","ids":["${ids.taskId}"]},"mode":"deny","description":"Read only.","rules":{"rules":[{"users":["${bob.me}"],"actions":["write"]}]}}"""
            ann.client.send("POST", "/v0/policies", AgentClient.json.parseToJsonElement(body).jsonObject)
        }
        until("he only reads", millis = PROMPT) { says("View only") && says("$two two") }

        runBlocking { ann.session.setTaskPrivate(ids.taskId, true) }
        until("it closed, and says so") { says("at home") && says("“$name launch” is no longer available") }
        until("nothing left of it", { "kept ${bob.keeping(one, name, two)}" }) { !says(one) && !says(two) && id !in bob.session.catalog.value.agents && bob.keeping(one, name, two).isEmpty() }
    }

    @Test fun aPolicyTakesOnlyTheWritingOfADocument() = writingComesAndGoes(ContentKind.Document)
    @Test fun aPolicyTakesOnlyTheWritingOfATodoList() = writingComesAndGoes(ContentKind.TodoList)

    private fun policyOf(answer: String) = AgentClient.json.parseToJsonElement(answer).jsonObject.getValue("policy").jsonObject
    private fun enable(policy: JsonObject, enabled: Boolean) = runBlocking {
        policyOf(ann.client.send("PUT", "/v0/policies/${policy["id"].str}/enabled", buildJsonObject { put("enabled", enabled); put("version", policy.getValue("version")) }).text)
    }

    private companion object {
        /** How soon a page shows what a policy changed. */
        const val PROMPT = 5_000L
    }
}
