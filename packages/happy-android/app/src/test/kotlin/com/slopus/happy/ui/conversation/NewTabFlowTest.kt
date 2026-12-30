package com.slopus.happy.ui.conversation

import android.content.Context
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotFocused
import androidx.compose.ui.test.doubleClick
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isEnabled
import androidx.compose.ui.test.isFocused
import androidx.compose.ui.test.isNotEnabled
import androidx.compose.ui.test.isSelected
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavGraph
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import androidx.navigationevent.NavigationEvent
import androidx.navigationevent.NavigationEventDispatcher
import androidx.navigationevent.NavigationEventInput
import androidx.navigationevent.compose.LocalNavigationEventDispatcherOwner
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.AppGraph
import com.slopus.happy.connection.AccessToken
import com.slopus.happy.connection.CloudAccount
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.OAuthCredential
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.connection.jwt
import com.slopus.happy.agent.FakeAgent
import com.slopus.happy.agent.Wire
import com.slopus.happy.content.ContentKind
import com.slopus.happy.content.ContentOffer
import com.slopus.happy.content.DOCUMENTS_FEATURE_FLAG
import com.slopus.happy.content.FakeContentServer
import com.slopus.happy.quests.QUESTS_FEATURE_FLAG
import com.slopus.happy.share.ShareTeam
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.HappyApp
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.backStackEntries
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.components.HeaderTags
import com.slopus.happy.ui.connection.AgentHomeTags
import com.slopus.happy.ui.connection.offlineTransport
import com.slopus.happy.ui.connection.phoneCloud
import com.slopus.happy.ui.connection.tenantOrigin
import com.slopus.happy.ui.content.ContentTags
import com.slopus.happy.ui.isOnActivePage
import com.slopus.happy.ui.messaging.ChannelPagesTags
import com.slopus.happy.ui.messaging.ChannelRoute
import com.slopus.happy.ui.node
import com.slopus.happy.ui.quests.QuestTags
import com.slopus.happy.ui.quests.QuestsRoute
import com.slopus.happy.ui.quests.QuestsTags
import com.slopus.happy.ui.tablet.MainPanelTags
import com.slopus.happy.ui.tablet.SidebarTags
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** From a server whose quests were no tasks yet: it has no conversation. */
private const val BRIDGE = """{"id":"q1","name":"Bridge","ownerUserId":"sam","createdAt":1,"updatedAt":1,"version":1}"""
private const val TOWER = """{"id":"q2","name":"Tower","ownerUserId":"bo","createdAt":2,"updatedAt":2,"version":1,"taskId":"task-q2","agentId":"q2","private":false,"taskVersion":"v1"}"""
private const val NOBODYS = """{"id":"q3","name":"Harbour","ownerUserId":null,"version":1,"taskId":"t3","agentId":"q3","private":false,"taskVersion":"v1"}"""
private const val TABLET = "w1280dp-h800dp-xhdpi"

/** [team], which also makes the tasks, channels and DMs asked of it; [made] holds each ask, a channel's or DM's answered once [answers] is. */
private class MakingTeam(val team: ShareTeam) : Transport by team {
    val made = CopyOnWriteArrayList<String>()
    val answers = CompletableDeferred<Unit>()
    /** The server makes a draft task as a thread opens, and has a home card. */
    var drafts = false
    var cards = false
    /** The server makes private tasks. */
    var privates = false
    /** The server's tasks have content, and those it holds; it offers [kinds], and [refuses] makes none. */
    var contents: FakeContentServer? = null
    var documents = true
    var kinds: String? = """[{"kind":"document","format":1},{"kind":"todo_list","format":1}]"""
    /** Its live events, for a test that sends some; else [team]'s, which sends none. */
    var events: FakeAgent? = null
    var refuses = false
    /** Its quests as the wire has them (its `quests` flag on); null where it shows none. */
    @Volatile var quests: String? = null
    /** It refuses to list them. */
    @Volatile var questsFail = false
    /** The IDs they were asked to be made under. */
    val ids = CopyOnWriteArrayList<String>()
    var permissions = """{"owner":false,"granted":["content.write","messaging.channels.create"]}"""
    /** What was asked of tasks, and each message sent, in order: method, path and body. */
    val asks = CopyOnWriteArrayList<Triple<String, String, JsonObject>>()

    override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
        fun ok(answer: String) = TransportResponse(200, mapOf("content-type" to "application/json"), answer.toByteArray())
        if (path == "/v0/permissions") return ok(permissions)
        if (method == "GET" && path == "/v0/quests") quests?.let { return if (questsFail) TransportResponse(500, body = "{}".toByteArray()) else ok("{\"quests\":$it}") }
        contents?.let { server ->
            val about = if (method == "POST" && path == "/v0/tasks") Json.parseToJsonElement(body!!.decodeToString()).jsonObject.let { it["about"]?.jsonObject?.to(it) } else null
            if (about != null) {
                made += (about.first["kind"] as JsonPrimitive).content
                ids += about.second["agentId"].toString()
                answers.await()
                server.refuses = refuses
                return server.request(method, path, credential, body, headers, category)
            }
            val at = path.substringBefore('?').split('/')
            if (at.getOrNull(2) in setOf("agents", "tasks", "documents", "todo-lists") && at.getOrNull(3)?.removePrefix("task-") in server.agents()) return server.request(method, path, credential, body, headers, category)
        }
        if (path == "/v0/config") return ok(config(credential, headers, category).toString())
        if (body != null && (path.startsWith("/v0/tasks") || path.endsWith("/send"))) asks += Triple(method, path, Json.parseToJsonElement(body.decodeToString()).jsonObject)
        if (method == "PATCH" && path.startsWith("/v0/tasks/")) return ok("{}")
        if (path == "/v0/home-cards" && cards) return ok("""{"cards":[{"id":"audit","title":"Audit a dependency","text":"Check one package","emoji":"🔍","action":{"label":"Audit it"}}]}""")
        if (path == "/v0/cloud/providers") return ok("""{"providers":[{"id":"codex","name":"Codex","vendors":["openai"],"models":["openai/gpt-6.2-sol"]}]}""")
        if (method != "POST") {
            val answer = team.request(method, path, credential, body, headers, category)
            if (path.substringBefore('?') !in setOf("/v0/health", "/v0/bootstrap/desktop")) return answer
            // Two teammates Sam has no DM with, what this server can do, and its models, which a bootstrap carries.
            val config = config(credential, headers, category)["config"]
            return ok(
                answer.body.decodeToString()
                    .replace("\"channelReplies\":true", "\"channelReplies\":true,\"taskDrafts\":$drafts,\"privateTasks\":$privates,\"homeCards\":$cards")
                    .replace("\"projects\":[]", "\"projects\":[],\"config\":$config")
                    .replace("\"teammates\":[", "\"teammates\":[{\"id\":\"bo\",\"name\":\"Bo Hall\"},{\"id\":\"cy\",\"name\":\"Cy Park\"},"),
            )
        }
        fun sent(key: String) = (Json.parseToJsonElement(body!!.decodeToString()).jsonObject[key] as? JsonPrimitive)?.contentOrNull
        return when (path) {
            "/v0/tasks" -> {
                made += "task"
                ok("{${task(sent("id")!!, sent("agentId")!!, draft = sent("draft") == "true")}}")
            }
            "/v0/home-cards/audit/start" -> {
                made += "card"
                ok("""{"agentId":"audits",${task(sent("id")!!, "audits", draft = false)}}""")
            }
            "/v0/messaging/dms" -> {
                val others = (Json.parseToJsonElement(body!!.decodeToString()).jsonObject["userIds"] as JsonArray).map { (it as JsonPrimitive).content }
                made += "dm ${others.sorted()}"
                answers.await()
                ok("""{"channel":{"id":"dm-new","kind":"dm","visibility":"private","lastSeq":0,"version":"v1","dmUserIds":${JsonArray((others + "sam").map(::JsonPrimitive))}},"membership":{"role":"member","notify":"all"},"read":{"readSeq":0,"lastSeq":0}}""")
            }
            "/v0/messaging/channels" -> {
                made += "channel ${sent("name")}"
                answers.await()
                ok("""{"channel":{"id":"new","kind":"channel","name":"${sent("name")}","topic":"","visibility":"public","lastSeq":0,"version":"v1"},"membership":{"role":"admin","notify":"all"},"read":{"readSeq":0,"lastSeq":0}}""")
            }
            else -> team.request(method, path, credential, body, headers, category)
        }
    }

    override suspend fun stream(path: String, credential: String, headers: Map<String, String>, silenceMillis: Long) =
        (events ?: team).stream(path, credential, headers, silenceMillis)

    private suspend fun config(credential: String, headers: Map<String, String>, category: RequestCategory): JsonObject {
        val answer = Json.parseToJsonElement(team.request("GET", "/v0/config", credential, null, headers, category).text).jsonObject
        val flags = listOfNotNull(DOCUMENTS_FEATURE_FLAG.takeIf { contents != null && documents }, QUESTS_FEATURE_FLAG.takeIf { quests != null })
        if (flags.isEmpty()) return answer
        return JsonObject(answer + ("config" to JsonObject(answer["config"]!!.jsonObject + ("featureFlags" to JsonArray(flags.map(::JsonPrimitive))) + (kinds?.takeIf { contents != null }?.let { mapOf(ContentOffer.KINDS to Json.parseToJsonElement(it)) } ?: emptyMap()))))
    }

    private fun task(id: String, agent: String, draft: Boolean) =
        """"task":{"id":"$id","name":"New task","draft":$draft,"status":"active","version":"v1","createdAt":1,"agent":{"id":"$agent","rootAgentId":"$agent","workspaceId":"w","status":"idle","version":"v1","createdAt":1,"updatedAt":1,"userVisible":true,"subtasks":[]}},"membership":{"taskId":"$id","orderKey":"0"}"""
}

/** The New Tab in the whole app, over an in-memory server with channels: where each pick goes, and Back from it. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class NewTabFlowTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val team = MakingTeam(ShareTeam())
    private val graph = AppGraph(
        ApplicationProvider.getApplicationContext<Context>(), "android/test", "http://127.0.0.1:9", SoftwareKeys(), databaseName = null,
        cloudHttp = phoneCloud(CopyOnWriteArrayList()), agentTransport = { if (it.oauth == null) offlineTransport else team },
    )
    private lateinit var nav: NavHostController
    private lateinit var events: NavigationEventDispatcher
    private lateinit var connection: String

    private fun waitFor(what: String, met: () -> Boolean) = try {
        rule.waitUntil(20_000) { rule.waitForIdle(); met() }
    } catch (e: androidx.compose.ui.test.ComposeTimeoutException) {
        throw AssertionError("$what; the stack is ${stack()}", e)
    }

    private fun waitForNode(tag: String, matcher: androidx.compose.ui.test.SemanticsMatcher = isEnabled()) = waitFor(tag) {
        rule.onAllNodes(hasTestTag(tag) and isOnActivePage and matcher, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
    }

    private fun stack() = rule.runOnUiThread<List<String>> {
        nav.backStackEntries.value.filter { it.destination !is NavGraph }.map { entry ->
            val at = entry.destination
            when {
                at.hasRoute<HomeRoute>() -> "home"
                at.hasRoute<NewTabRoute>() -> "list"
                at.hasRoute<NewTabChannelRoute>() -> "channels"
                at.hasRoute<NewTabDmRoute>() -> "dms"
                at.hasRoute<ConversationRoute>() -> "thread"
                at.hasRoute<QuestsRoute>() -> "quests"
                at.hasRoute<ChannelRoute>() -> entry.toRoute<ChannelRoute>().channelId
                else -> at.route.orEmpty()
            }
        }
    }

    private fun assertStack(vararg pages: String) = waitFor("not ${pages.toList()}") { stack() == pages.toList() }

    private fun back() = rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }

    /** Signed in at home. */
    private fun connect() {
        connection = runBlocking {
            graph.agentConnections.addServer(
                tenantOrigin, OAuthCredential("happy-accounts", CloudAccount.CLIENT_ID, "${HappyCloud.api!!.value}/token", "kept-refresh", "${tenantOrigin.value}/", "sam"),
                AccessToken(jwt(tenantOrigin.value, tag = "sam"), System.currentTimeMillis() + 3_600_000), "Acme",
            ).id.also { assertTrue(graph.openSignedIn(it).await()) }
        }
        graph.setForeground(true)
        rule.setContent {
            events = checkNotNull(LocalNavigationEventDispatcherOwner.current).navigationEventDispatcher
            HappyApp(graph, onNavigationReady = { nav = it })
        }
        waitFor("home") { ::nav.isInitialized && rule.runOnUiThread<Boolean> { nav.currentBackStackEntry != null } }
    }

    /** Signed in at home, and compose tapped. */
    private fun compose(button: String = AgentHomeTags.COMPOSE) {
        connect()
        waitForNode(button)
        rule.node(button).performClick()
        waitForNode(NewTabTags.CHANNEL)
        assertStack("home", "list")
    }

    private fun sendAThread() {
        rule.node(NewTabTags.THREAD).performClick()
        waitForNode(ConversationComposerTags.INPUT, isFocused())
        assertStack("home", "list", "thread")
        assertEquals("nothing made before it is sent", emptyList<String>(), team.made)
        rule.node(ConversationComposerTags.INPUT).performTextInput("Look into the slow build")
        rule.waitForIdle()
        rule.node(ConversationComposerTags.PRIMARY).performClick()
        waitFor("the task") { team.made == listOf("task") }
        waitFor("the first message drawn") { rule.runOnUiThread<Boolean> { nav.currentBackStackEntry?.shownConversation()?.state?.value?.rows?.isNotEmpty() == true } }
    }

    @Test fun `compose, Thread, send, and system Back lands on home`() {
        compose()
        sendAThread()
        back()
        assertStack("home")
    }

    @Test fun `compose, Thread, send, and the header's Back lands on home`() {
        compose()
        sendAThread()
        rule.node(ConversationScreenTags.BACK).performClick()
        assertStack("home")
    }

    @Test fun `compose, Thread, send, and the Back gesture lands on home`() {
        compose()
        sendAThread()
        val input = object : NavigationEventInput() {
            fun swipe() {
                dispatchOnBackStarted(NavigationEvent(swipeEdge = NavigationEvent.EDGE_LEFT))
                dispatchOnBackProgressed(NavigationEvent(swipeEdge = NavigationEvent.EDGE_LEFT, progress = 0.5f))
            }
            fun complete() = dispatchOnBackCompleted()
        }
        rule.runOnUiThread { events.addInput(input); input.swipe() }
        rule.waitForIdle()
        rule.runOnUiThread { input.complete() }
        assertStack("home")
        waitForNode(AgentHomeTags.COMPOSE)
    }

    @Test fun `Back from a thread not sent is the list, and Back again home`() {
        compose()
        rule.node(NewTabTags.THREAD).performClick()
        assertStack("home", "list", "thread")
        back()
        assertStack("home", "list")
        assertEquals(emptyList<String>(), team.made)
        back()
        assertStack("home")
    }

    @Test fun `compose, Channel, pick, and Back lands on home`() {
        compose()
        rule.node(NewTabTags.CHANNEL).performClick()
        waitForNode(NewTabTags.item("channel-general"))
        assertStack("home", "list", "channels")
        rule.node(NewTabTags.item("channel-general")).performClick()
        assertStack("home", "general")
        back()
        assertStack("home")
    }

    @Test fun `compose, DM, pick, and Back lands on home`() {
        compose()
        rule.node(NewTabTags.DM).performClick()
        waitForNode(NewTabTags.item("dm-dm-ann"))
        rule.node(NewTabTags.item("dm-dm-ann")).performClick()
        assertStack("home", "dm-ann")
        back()
        assertStack("home")
    }

    /** A server with documents and todo lists; the list is composed and has them. */
    private fun composeWithContents(): FakeContentServer {
        val server = FakeContentServer("sam", rest = team.team).apply { emptyDocuments = true }
        team.contents = server
        compose()
        waitForNode(NewTabTags.make(ContentKind.Document))
        return server
    }

    /** [row] tapped twice makes one, opened in the list's place with its title taken up. */
    private fun assertMakes(row: String, kind: ContentKind, back: () -> Unit) {
        val server = composeWithContents()
        rule.node(row).performTouchInput { doubleClick() }
        rule.node(row).performClick()
        assertStack("home", "list")
        team.answers.complete(Unit)
        assertStack("home", "thread")
        waitForNode(ContentTags.TITLE, isFocused())
        assertEquals("one made", listOf(kind.wire), team.made)
        assertEquals("a draft of its own", 1, server.calls.count { it == "POST /v0/tasks" })
        back()
        assertStack("home")
    }

    @Test fun `Document makes one, its title to type, and Back lands on home`() = assertMakes(NewTabTags.make(ContentKind.Document), ContentKind.Document) { back() }

    @Test fun `Todo list makes one, its title to type, and the header's Back lands on home`() =
        assertMakes(NewTabTags.make(ContentKind.TodoList), ContentKind.TodoList) { rule.node(ConversationScreenTags.BACK).performClick() }

    @Test fun `one that can't be made is said over the list, which stays`() {
        team.refuses = true
        team.answers.complete(Unit)
        composeWithContents()
        rule.node(NewTabTags.make(ContentKind.Document)).performClick()
        waitFor("why") { rule.onAllNodes(hasText("Couldn't create it")).fetchSemanticsNodes().isNotEmpty() }
        assertStack("home", "list")
        rule.onNodeWithText("OK").performClick()
        // And it can be asked again, as the same one.
        team.refuses = false
        rule.node(NewTabTags.make(ContentKind.Document)).performClick()
        assertStack("home", "thread")
        assertEquals(listOf("document", "document"), team.made)
        assertEquals("one ID", 1, team.ids.distinct().size)
    }

    @Test fun `left while it is made, nothing opens over where the person went`() {
        val server = composeWithContents()
        rule.node(NewTabTags.make(ContentKind.Document)).performClick()
        waitFor("asked") { team.made.isNotEmpty() }
        back()
        assertStack("home")
        team.answers.complete(Unit)
        rule.waitForIdle()
        assertStack("home")
        assertTrue("${server.calls}", server.calls.none { it.endsWith("/state") })
    }

    private fun assertOffersNothing() {
        waitFor("what it offers") { graph.agentSessions.session(connection)!!.contents!!.offer.value != null }
        for (kind in ContentKind.entries) rule.node(NewTabTags.make(kind)).assertDoesNotExist()
    }

    @Test fun `without documents the list has neither`() {
        compose()
        assertOffersNothing()
    }

    @Test fun `a server that doesn't say what it makes offers nothing`() {
        team.contents = FakeContentServer("sam", rest = team.team)
        team.kinds = null
        compose()
        assertOffersNothing()
    }

    @Test fun `the list has the kinds this app knows, in the server's order, between DM and the places to go`() {
        team.kinds = """[{"kind":"keynote","format":1},{"kind":"todo_list","format":1},{"kind":"document","format":1},{"kind":"document","format":9}]"""
        composeWithContents()
        val rows = listOf(NewTabTags.DM, NewTabTags.make(ContentKind.TodoList), NewTabTags.make(ContentKind.Document), NewTabTags.goTo("spaces")).map { rule.node(it).bounds }
        rows.zipWithNext { above, below -> assertEquals(above.bottom.value, below.top.value, 1f) }
    }

    /** The thread's agent makes it a document while the next message is being typed: the page turns, the words stay, and Back is home. */
    @Test fun `a thread that becomes a document keeps the message being typed`() {
        val events = FakeAgent().also { team.events = it }
        val server = FakeContentServer("sam", rest = team.team)
        team.contents = server
        events.frames.trySend(Wire.hello("c0"))
        compose()
        sendAThread()
        val agent = rule.runOnUiThread<String> { nav.currentBackStackEntry!!.shownConversation()!!.agentId }
        rule.node(ConversationComposerTags.INPUT).performTextInput("And the tests")
        rule.waitForIdle()
        server.put(ContentKind.Document, agent, "Slow build", owner = "sam")
        val about = Json.parseToJsonElement("""{"kind":"document","id":"$agent","format":1}""")
        events.frames.trySend(Wire.frame("c1", "agent.updated", Wire.updated("agentId", agent, "v1", "v2", JsonObject(mapOf("about" to about)))))
        waitForNode(ContentTags.SIDEBAR_COLUMN, hasTestTag(ContentTags.SIDEBAR_COLUMN))
        waitForNode(ConversationComposerTags.INPUT, hasText("And the tests"))
        assertStack("home", "list", "thread")
        back()
        waitForNode(ContentTags.SIDEBAR)
        assertStack("home", "list", "thread")
        rule.node(ContentTags.SIDEBAR).performClick()
        waitForNode(ConversationComposerTags.INPUT, hasText("And the tests"))
        back()
        waitForNode(ContentTags.SIDEBAR)
        back()
        assertStack("home")
    }

    /** The page follows `quests.changed`, a row opens its quest with its chat, documents off or not, and the page leaves with the server's flag. */
    @Test fun `Quests lists the server's quests, opens one, and goes when the server turns them off`() {
        val events = FakeAgent().also { team.events = it }
        team.quests = "[$BRIDGE]"
        val server = FakeContentServer("sam", rest = team.team).apply { flags = listOf(QUESTS_FEATURE_FLAG); put(ContentKind.Quest, "q2", "Tower", owner = "bo", member = false) }
        team.contents = server
        team.documents = false
        team.kinds = """[{"kind":"quest","format":1}]"""
        events.frames.trySend(Wire.hello("c0"))
        compose()
        waitForNode(NewTabTags.goTo("quests"))
        for (kind in ContentKind.entries) rule.node(NewTabTags.make(kind)).assertDoesNotExist()
        rule.node(NewTabTags.goTo("quests")).performClick()
        waitForNode(QuestsTags.quest("q1"))
        assertStack("home", "quests")
        team.quests = "[$TOWER,$BRIDGE]"
        events.frames.trySend(Wire.frame("c1", "quests.changed", Json.parseToJsonElement("""{"questId":"q2"}""").jsonObject))
        waitForNode(QuestsTags.quest("q2"))
        assertTrue("the server's order", rule.node(QuestsTags.quest("q2")).bounds.top < rule.node(QuestsTags.quest("q1")).bounds.top)
        // One with no task opens nothing.
        rule.node(QuestsTags.quest("q1")).performClick()
        rule.waitForIdle()
        assertStack("home", "quests")
        rule.node(QuestsTags.quest("q2")).performClick()
        assertStack("home", "quests", "thread")
        waitForNode(QuestTags.NAME, hasText("Tower"))
        waitForNode(QuestTags.OWNER, hasText("Owned by Bo Hall"))
        rule.node(ContentTags.SIDEBAR).performClick()
        waitForNode(ConversationComposerTags.INPUT)
        assertTrue("${server.calls}", server.calls.none { "/documents" in it || "/todo-lists" in it })
        back()
        waitForNode(QuestTags.NAME, hasTestTag(QuestTags.NAME))
        back()
        assertStack("home", "quests")
        // Named by no quest, a change is the whole list's: one gone leaves the page, and one with no owner is a row still.
        team.quests = "[$NOBODYS,$BRIDGE]"
        events.frames.trySend(Wire.frame("c2", "quests.changed", JsonObject(emptyMap())))
        waitForNode(QuestsTags.quest("q3"))
        rule.node(QuestsTags.quest("q2")).assertDoesNotExist()
        rule.node(QuestsTags.quest("q1")).assertExists()
        rule.node(QuestsTags.FAILED).assertDoesNotExist()
        team.quests = null
        events.frames.trySend(Wire.frame("c3", "config.updated", JsonObject(emptyMap())))
        assertStack("home")
    }

    @Test fun `Quests that can't be read say so, and Retry reads them`() {
        team.quests = "[$BRIDGE]"
        team.questsFail = true
        FakeAgent().also { team.events = it }.frames.trySend(Wire.hello("c0"))
        compose()
        rule.node(NewTabTags.goTo("quests")).performClick()
        waitForNode(QuestsTags.FAILED, hasTestTag(QuestsTags.FAILED))
        team.questsFail = false
        rule.onNodeWithText("Retry").performClick()
        waitForNode(QuestsTags.quest("q1"))
    }

    @Test fun `a server without quests has no Quests row`() {
        compose()
        rule.node(NewTabTags.goTo("handbook")).assertExists()
        rule.node(NewTabTags.goTo("quests")).assertDoesNotExist()
    }

    @Test fun `someone who may not write has them dimmed`() {
        team.permissions = """{"owner":false,"granted":[],"known":["content.write"]}"""
        team.contents = FakeContentServer("sam", rest = team.team)
        connect()
        rule.runOnUiThread { nav.openNewTab(connection) }
        waitForNode(NewTabTags.make(ContentKind.Document), isNotEnabled())
        waitForNode(NewTabTags.make(ContentKind.TodoList), isNotEnabled())
    }

    @Test fun `Back from a picker lands on the list`() {
        compose()
        for ((row, page) in listOf(NewTabTags.CHANNEL to "channels", NewTabTags.DM to "dms")) {
            rule.node(row).performClick()
            waitForNode(NewTabTags.FIELD)
            assertStack("home", "list", page)
            back()
            assertStack("home", "list")
            waitForNode(row)
        }
    }

    @Test fun `a channel made from a typed name is made once, and Back from it lands on home`() {
        compose()
        rule.node(NewTabTags.CHANNEL).performClick()
        waitForNode(NewTabTags.FIELD)
        rule.node(NewTabTags.FIELD).performTextInput("launch")
        waitForNode(NewTabTags.CREATE)
        rule.node(NewTabTags.CREATE).performClick()
        waitForNode(NewTabTags.WORKING)
        rule.node(NewTabTags.CREATE).performClick()
        team.answers.complete(Unit)
        assertStack("home", "new")
        assertEquals(listOf("channel launch"), team.made)
        back()
        assertStack("home")
    }

    @Test fun `a channel made on New channel's page takes the list's place too`() {
        team.answers.complete(Unit)
        compose()
        rule.node(NewTabTags.CHANNEL).performClick()
        waitForNode(NewTabTags.NEW)
        rule.node(NewTabTags.NEW).performClick()
        waitForNode(ChannelPagesTags.NAME)
        rule.node(ChannelPagesTags.NAME).performTextInput("launch")
        rule.waitForIdle()
        rule.onNode(hasText("Create") and hasClickAction() and isOnActivePage).performClick()
        assertStack("home", "new")
        back()
        assertStack("home")
    }

    @Test fun `a new thread opened without the list goes back home before and after it is sent`() {
        compose()
        back()
        assertStack("home")
        rule.runOnUiThread { nav.composeConversation(connection) }
        waitForNode(ConversationComposerTags.INPUT)
        assertStack("home", "thread")
        back()
        assertStack("home")
    }

    @Test fun `a home card started from the list's thread takes the list's place, and Back lands on home`() {
        team.cards = true
        compose()
        waitFor("the cards read") { graph.agentSessions.session(connection)!!.homeCards.cards.value.isNotEmpty() }
        rule.node(NewTabTags.THREAD).performClick()
        waitForNode(HomeCardsTags.STACK)
        rule.node(ConversationComposerTags.INPUT).assertIsNotFocused()
        rule.node(HomeCardsTags.STACK).performClick()
        waitForNode(HomeCardsTags.action("audit"))
        rule.node(HomeCardsTags.action("audit")).performClick()
        assertStack("home", "thread")
        assertEquals("audits", rule.runOnUiThread<String?> { nav.currentBackStackEntry!!.toRoute<ConversationRoute>().agentId })
        assertEquals(listOf("card"), team.made)
        back()
        assertStack("home")
    }

    @Test fun `a double tap on someone new opens one DM, and Back from it lands on home`() {
        compose()
        rule.node(NewTabTags.DM).performClick()
        waitForNode(NewTabTags.item("person-bo"))
        rule.node(NewTabTags.item("person-bo")).performTouchInput { doubleClick() }
        waitForNode(NewTabTags.WORKING)
        rule.node(NewTabTags.item("person-cy")).performClick()
        team.answers.complete(Unit)
        assertStack("home", "dm-new")
        assertEquals(listOf("dm [bo]"), team.made)
        back()
        assertStack("home")
    }

    @Test fun `a group DM takes the list's place, and Back from it lands on home`() {
        team.answers.complete(Unit)
        compose()
        rule.node(NewTabTags.DM).performClick()
        waitForNode(NewTabTags.NEW)
        rule.node(NewTabTags.NEW).performClick()
        waitForNode(ChannelPagesTags.person("bo"))
        rule.node(ChannelPagesTags.person("bo")).performClick()
        rule.node(ChannelPagesTags.person("cy")).performClick()
        waitForNode(ChannelPagesTags.DONE)
        rule.node(ChannelPagesTags.DONE).performClick()
        assertStack("home", "dm-new")
        assertEquals(listOf("dm [bo, cy]"), team.made)
        back()
        assertStack("home")
    }

    private fun openAPrivateThreadForADay() {
        team.privates = true
        compose()
        waitFor("private tasks") { graph.agentSessions.session(connection)!!.privateTasksAvailable.value }
        rule.node(NewTabTags.THREAD).performClick()
        waitForNode(PrivateTaskTags.mode(true))
        rule.node(PrivateTaskTags.TIMER).assertDoesNotExist()
        rule.node(PrivateTaskTags.mode(true)).performClick()
        waitForNode(PrivateTaskTags.TIMER)
        rule.node(PrivateTaskTags.TIMER).performClick()
        rule.onNodeWithText("1 day").performClick()
        waitFor("1 day picked") { rule.onAllNodes(hasText("1 day") and hasAnyAncestor(hasTestTag(PrivateTaskTags.TIMER)), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
    }

    private fun send() {
        rule.node(ConversationComposerTags.INPUT).performTextInput("Look into the slow build")
        rule.waitForIdle()
        rule.node(ConversationComposerTags.PRIMARY).performClick()
        waitFor("the send") { team.asks.any { it.second.endsWith("/send") } }
    }

    @Test fun `a private thread is made private with its timer, before its words go`() {
        openAPrivateThreadForADay()
        send()
        val (method, path, made) = team.asks.first()
        assertEquals("POST /v0/tasks", "$method $path")
        assertEquals(JsonPrimitive(true), made["private"])
        assertEquals(JsonPrimitive(86_400_000L), made["selfDestructAfterMs"])
        assertTrue("the words after it: ${team.asks}", team.asks[1].second.endsWith("/send"))
        back()
        assertStack("home")
    }

    @Test fun `where a thread is a draft at once, private and its timer are told before its words go`() {
        team.drafts = true
        openAPrivateThreadForADay()
        send()
        val before = team.asks.takeWhile { !it.second.endsWith("/send") }.flatMap { it.third.entries }.map { it.key to it.value }
        assertTrue("$before", ("private" to JsonPrimitive(true)) in before && ("selfDestructAfterMs" to JsonPrimitive(86_400_000L)) in before)
    }

    @Test fun `Shared picked again hides the timer, and the thread goes shared`() {
        openAPrivateThreadForADay()
        rule.node(PrivateTaskTags.mode(false)).performClick()
        waitFor("the timer gone") { rule.onAllNodes(hasTestTag(PrivateTaskTags.TIMER), useUnmergedTree = true).fetchSemanticsNodes().isEmpty() }
        send()
        assertTrue("${team.asks}", team.asks.none { "private" in it.third || "selfDestructAfterMs" in it.third })
    }

    @Test fun `an unsent draft reopened from home is its thread at once, its words kept, and Back is home`() {
        team.drafts = true
        compose()
        waitFor("drafts") { graph.agentSessions.session(connection)!!.taskDraftsAvailable.value }
        assertEquals("the list makes none", emptyList<String>(), team.made)
        rule.node(NewTabTags.THREAD).performClick()
        waitForNode(ConversationComposerTags.INPUT, isFocused())
        waitFor("the draft task") { team.made == listOf("task") }
        rule.node(ConversationComposerTags.INPUT).performTextInput("Look into the slow build")
        val agent = rule.runOnUiThread<String> { nav.currentBackStackEntry!!.shownConversation()!!.agentId }
        waitFor("the draft saved") { "slow build" in team.team.drafts[agent].orEmpty() }
        back()
        assertStack("home", "list")
        back()
        assertStack("home")
        waitForNode(AgentHomeTags.row("agent-$agent"))
        rule.node(AgentHomeTags.row("agent-$agent")).performClick()
        assertStack("home", "thread")
        waitForNode(ConversationComposerTags.INPUT, hasText("Look into the slow build"))
        rule.node(NewTabTags.THREAD).assertDoesNotExist()
        rule.node(ConversationComposerTags.INPUT).assertIsNotFocused()
        assertEquals("the same draft", listOf("task"), team.made)
        back()
        assertStack("home")
    }

    @Test @Config(qualifiers = TABLET)
    fun `beside the sidebar the list has its toggle, a thread Back to the list, and once sent Back is the empty panel`() {
        compose(SidebarTags.COMPOSE)
        rule.node(SidebarTags.SIDEBAR).assertIsDisplayed()
        rule.node(MainPanelTags.TOGGLE).assertExists()
        rule.node(NewTabTags.THREAD).performClick()
        waitForNode(ConversationScreenTags.BACK)
        assertStack("home", "list", "thread")
        rule.node(MainPanelTags.TOGGLE).assertDoesNotExist()
        rule.node(ConversationScreenTags.BACK).performClick()
        assertStack("home", "list")
        waitForNode(MainPanelTags.TOGGLE)
        sendAThread()
        rule.node(ConversationScreenTags.BACK).assertIsDisplayed()
        rule.node(ConversationScreenTags.BACK).performClick()
        assertStack("home")
        waitForNode(MainPanelTags.PLACEHOLDER)
        rule.node(SidebarTags.COMPOSE).assertIsDisplayed()
    }

    @Test @Config(qualifiers = TABLET)
    fun `beside the sidebar a channel picked is the panel's root, its row selected`() {
        compose(SidebarTags.COMPOSE)
        rule.node(NewTabTags.CHANNEL).performClick()
        waitForNode(NewTabTags.item("channel-general"))
        assertStack("home", "list", "channels")
        rule.node(HeaderTags.LEFT).performClick()
        assertStack("home", "list")
        rule.node(NewTabTags.CHANNEL).performClick()
        waitForNode(NewTabTags.item("channel-general"))
        rule.node(NewTabTags.item("channel-general")).performClick()
        assertStack("home", "general")
        waitForNode(MainPanelTags.TOGGLE)
        rule.node(ConversationScreenTags.BACK).assertDoesNotExist()
        waitForNode(AgentHomeTags.row("channel-general"), isSelected())
        back()
        assertStack("home")
        waitForNode(MainPanelTags.PLACEHOLDER)
    }
}
