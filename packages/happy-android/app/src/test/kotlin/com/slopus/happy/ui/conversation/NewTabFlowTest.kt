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
import com.slopus.happy.share.ShareTeam
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.HappyApp
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.backStackEntries
import com.slopus.happy.ui.components.HeaderTags
import com.slopus.happy.ui.connection.AgentHomeTags
import com.slopus.happy.ui.connection.offlineTransport
import com.slopus.happy.ui.connection.phoneCloud
import com.slopus.happy.ui.connection.tenantOrigin
import com.slopus.happy.ui.isOnActivePage
import com.slopus.happy.ui.messaging.ChannelPagesTags
import com.slopus.happy.ui.messaging.ChannelRoute
import com.slopus.happy.ui.node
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
    /** What was asked of tasks, and each message sent, in order: method, path and body. */
    val asks = CopyOnWriteArrayList<Triple<String, String, JsonObject>>()

    override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
        fun ok(answer: String) = TransportResponse(200, mapOf("content-type" to "application/json"), answer.toByteArray())
        if (path == "/v0/permissions") return ok("""{"owner":false,"granted":["content.write","messaging.channels.create"]}""")
        if (body != null && (path.startsWith("/v0/tasks") || path.endsWith("/send"))) asks += Triple(method, path, Json.parseToJsonElement(body.decodeToString()).jsonObject)
        if (method == "PATCH" && path.startsWith("/v0/tasks/")) return ok("{}")
        if (path == "/v0/home-cards" && cards) return ok("""{"cards":[{"id":"audit","title":"Audit a dependency","text":"Check one package","emoji":"🔍","action":{"label":"Audit it"}}]}""")
        if (path == "/v0/cloud/providers") return ok("""{"providers":[{"id":"codex","name":"Codex","vendors":["openai"],"models":["openai/gpt-6.2-sol"]}]}""")
        if (method != "POST") {
            val answer = team.request(method, path, credential, body, headers, category)
            if (path.substringBefore('?') !in setOf("/v0/health", "/v0/bootstrap/desktop")) return answer
            // Two teammates Sam has no DM with, what this server can do, and its models, which a bootstrap carries.
            val config = Json.parseToJsonElement(team.request("GET", "/v0/config", credential, null, headers, category).text).jsonObject["config"]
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
                at.hasRoute<ChannelRoute>() -> entry.toRoute<ChannelRoute>().channelId
                else -> at.route.orEmpty()
            }
        }
    }

    private fun assertStack(vararg pages: String) = waitFor("not ${pages.toList()}") { stack() == pages.toList() }

    private fun back() = rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }

    /** Signed in at home, and compose tapped. */
    private fun compose(button: String = AgentHomeTags.COMPOSE) {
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
