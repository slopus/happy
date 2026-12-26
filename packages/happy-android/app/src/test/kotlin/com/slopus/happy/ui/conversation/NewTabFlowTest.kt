package com.slopus.happy.ui.conversation

import android.content.Context
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isEnabled
import androidx.compose.ui.test.isFocused
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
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
import com.slopus.happy.ui.connection.AgentHomeTags
import com.slopus.happy.ui.connection.offlineTransport
import com.slopus.happy.ui.connection.phoneCloud
import com.slopus.happy.ui.connection.tenantOrigin
import com.slopus.happy.ui.isOnActivePage
import com.slopus.happy.ui.messaging.ChannelPagesTags
import com.slopus.happy.ui.messaging.ChannelRoute
import com.slopus.happy.ui.node
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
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
import java.util.concurrent.CopyOnWriteArrayList

/** [team], which also makes the tasks and channels asked of it; [made] holds each ask, a channel's answered once [answers] is. */
private class MakingTeam(private val team: ShareTeam) : Transport by team {
    val made = CopyOnWriteArrayList<String>()
    val answers = CompletableDeferred<Unit>()

    override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
        fun ok(answer: String) = TransportResponse(200, mapOf("content-type" to "application/json"), answer.toByteArray())
        if (path == "/v0/permissions") return ok("""{"owner":false,"granted":["content.write","messaging.channels.create"]}""")
        if (method != "POST") return team.request(method, path, credential, body, headers, category)
        fun sent(key: String) = (Json.parseToJsonElement(body!!.decodeToString()).jsonObject[key] as? JsonPrimitive)?.contentOrNull
        return when (path) {
            "/v0/tasks" -> {
                made += "task"
                val agent = sent("agentId")
                ok("""{"task":{"id":"made","name":"Untitled","status":"active","version":"v1","agent":{"id":"$agent","rootAgentId":"$agent","workspaceId":"w","status":"idle","version":"v1","createdAt":1,"updatedAt":1,"userVisible":true,"subtasks":[]}},"membership":{"taskId":"made","orderKey":"0"}}""")
            }
            "/v0/messaging/channels" -> {
                made += "channel ${sent("name")}"
                answers.await()
                ok("""{"channel":{"id":"new","kind":"channel","name":"${sent("name")}","topic":"","visibility":"public","lastSeq":0,"version":"v1"},"membership":{"role":"admin","notify":"all"},"read":{"readSeq":0,"lastSeq":0}}""")
            }
            else -> team.request(method, path, credential, body, headers, category)
        }
    }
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
    private fun compose() {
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
        waitForNode(AgentHomeTags.COMPOSE)
        rule.node(AgentHomeTags.COMPOSE).performClick()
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
}
