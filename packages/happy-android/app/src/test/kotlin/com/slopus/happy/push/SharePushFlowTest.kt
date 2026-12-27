package com.slopus.happy.push

import android.app.ActivityManager
import android.app.Notification
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.toRoute
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.R
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.shares.ShareItem
import com.slopus.happy.sidebar.SidebarFixtureServer
import com.slopus.happy.sidebar.SidebarFolder
import com.slopus.happy.sidebar.SidebarLayout
import com.slopus.happy.sidebar.SidebarSpace
import com.slopus.happy.sidebar.SidebarWidget
import com.slopus.happy.sidebar.SidebarWidgetKind
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.automata.AutomataAppServer
import com.slopus.happy.ui.automata.AutomataFixtures
import com.slopus.happy.ui.connect.DeepLinks
import com.slopus.happy.ui.connection.HomeLayoutTags
import com.slopus.happy.ui.conversation.ConversationRoute
import com.slopus.happy.ui.spaces.SpaceRoute
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.util.concurrent.CopyOnWriteArrayList

/** A share's push, to what its tap opens ([CloudPushFlow]): a Space, an automaton, a folder, or the connection's home. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class SharePushFlowTest : CloudPushFlow() {
    override val capabilities = listOf("spaces", "sidebarLayout", "sidebarFolders", "sidebarFolderShares")
    private val sidebar = SidebarFixtureServer(implicit = emptyList()).apply {
        seed(listOf(SidebarSpace("home", "Home", listOf(SidebarWidget("w-home", SidebarWidgetKind.List, SidebarLayout.DEFAULT_PINS)), emptyList())))
    }
    private val folder = SidebarFolder(FOLDER, "Launch", listOf("task:task-checkout"))
    /** What `GET /v0/shares` lists: what was shared and the person still sees. */
    private val listed = CopyOnWriteArrayList(listOf("space:$SPACE", AUTOMATON, "folder:$FOLDER"))
    private val seen = CopyOnWriteArrayList<String>()
    /** The server can't be reached for what is shared. */
    @Volatile private var unreachable = false

    override suspend fun answer(method: String, path: String, body: ByteArray?): TransportResponse? {
        fun ok(text: String) = TransportResponse(200, mapOf("content-type" to "application/json"), text.toByteArray())
        val route = path.substringBefore('?')
        val asked = body?.takeIf { it.isNotEmpty() }?.let { runCatching { Json.parseToJsonElement(it.decodeToString()) }.getOrNull() }
        return when {
            route == "/v0/shares" && unreachable -> TransportResponse(503, body = "{}".toByteArray())
            route == "/v0/shares" -> ok(
                """{"shares":[${listed.joinToString(",") { item -> """{"item":"$item","title":"Shared","byUserId":"u2","at":1000,"new":${item !in seen}${if (item == AUTOMATON) ""","agentId":"${AutomataFixtures.SCOUT_AGENT}"""" else ""}}""" }}]}""",
            )
            route == "/v0/shares/seen" -> ok("{}").also { seen += asked!!.jsonObject["item"].toString().trim('"') }
            route == "/v0/spaces/$SPACE/versions/latest" -> ok(
                """{"space":{"id":"$SPACE","title":"Lunch ballot","type":"html","ownerUserId":"u2","version":"v1","publishedVersion":1,"draftVersion":null},"version":{"spaceId":"$SPACE","number":1,"entryPath":"index.html","title":"Lunch ballot","files":[{"path":"index.html","size":10,"mime":"text/html","digest":"d"}]}}""",
            )
            route.startsWith("/v0/sidebar") -> try {
                ok(sidebar.call(method, path, asked).toString())
            } catch (e: AgentApiException) {
                TransportResponse(e.status, body = "{}".toByteArray())
            }
            else -> null
        }
    }

    private fun share(item: String, message: String? = "Have a look", at: Long = 1, user: String = AutomataAppServer.ME, agent: String? = AutomataFixtures.SCOUT_AGENT.takeIf { item.startsWith("automaton:") }) = receive(
        "$item-$at", "Ada Park shared Launch with you", message,
        """{${agent?.let { """"agentId":"$it",""" }.orEmpty()}"instanceId":"${AutomataAppServer.INSTANCE}","item":"$item","kind":"happy.cloud.share.v1","notificationId":"${AutomataAppServer.INSTANCE}:share:$item:$user:$at","userId":"$user"}""",
    )

    private fun home() = nav!!.currentBackStackEntry!!.destination.hasRoute<HomeRoute>()
    private fun space() = nav!!.currentBackStackEntry!!.takeIf { it.destination.hasRoute<SpaceRoute>() }?.toRoute<SpaceRoute>()

    /** Shown with a message or without, whatever the app is doing, and once for each time it is shared. */
    @Test
    fun aShareIsShownOnceWithTheAppClosedBehindAndInFront() {
        signIn()
        for ((importance, front) in listOf(
            ActivityManager.RunningAppProcessInfo.IMPORTANCE_CACHED to false,
            ActivityManager.RunningAppProcessInfo.IMPORTANCE_SERVICE to false,
            ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND to true,
        )) {
            graph.setForeground(front)
            process(importance)
            for (item in listOf("space:$SPACE", AUTOMATON, "folder:$FOLDER", "whiteboard:w1")) for ((nth, message) in listOf("Have a look", null, "").withIndex()) {
                val at = importance * 10L + nth
                share(item, message, at)
                share(item, message, at)
                assertEquals(item, NotificationChannels.HUMANS, shown().channelId)
                assertEquals("Ada Park shared Launch with you", shown().extras.getString(Notification.EXTRA_TITLE))
                assertEquals(message.orEmpty(), shown().extras.getCharSequence(Notification.EXTRA_TEXT)?.toString().orEmpty())
                manager.cancelAll()
                share(item, message, at)
                assertEquals("shown already", 0, manager.activeNotifications.size)
            }
        }
    }

    /** From a start with nothing on screen, then with it open already: the one window. It says itself that it was seen. */
    @Test
    fun aTapOpensTheSpace() {
        signIn()
        share("space:$SPACE")
        tap(shown())
        manager.cancelAll()
        show()
        waitFor("the Space") { space() == SpaceRoute(connection, SPACE) }
        waitFor("it is seen") { "space:$SPACE" in seen }
        share("space:$SPACE", at = 2)
        tap(shown())
        settle()
        assertEquals(1, nav!!.currentBackStack.value.count { it.destination.hasRoute<SpaceRoute>() })
    }

    /** Its conversation, as its row on home opens it, which says itself that it was seen. */
    @Test
    fun aTapOpensTheAutomatonsConversation() {
        signIn()
        share(AUTOMATON, message = null)
        tap(shown())
        show()
        waitFor("the conversation") { route() == ConversationRoute(connection, AutomataFixtures.SCOUT_AGENT) }
        waitFor("it is seen") { AUTOMATON in seen }
    }

    /** Home, from the page that was open over it, with the folder there open; opened, it is seen. */
    @Test
    fun aTapShowsTheFolderOpenOnHome() {
        sidebar.shareIn(folder, "u2")
        signIn()
        show()
        rule.runOnUiThread { nav!!.navigate(ConversationRoute(connection, AutomataAppServer.TASK_AGENT)) }
        waitFor("a page over home") { route() != null }
        share("folder:$FOLDER")
        assertFalse("folder:$FOLDER" in seen)
        tap(shown())
        waitFor("home") { home() }
        val layout = graph.agentSessions.session(connection)!!.sidebarLayout
        waitFor("the folder, open") { layout.state.value.let { FOLDER in it.expanded && it.shownFolders.any { folder -> folder.id == FOLDER } } }
        waitFor("its row") { rule.onAllNodes(hasTestTag(HomeLayoutTags.folder(FOLDER)), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        waitFor("it is seen") { "folder:$FOLDER" in seen }
    }

    /** From a start with nothing on screen, before the sidebar was ever read. */
    @Test
    fun aTapShowsTheFolderOpenFromAStart() {
        sidebar.shareIn(folder, "u2")
        signIn()
        share("folder:$FOLDER", message = null)
        tap(shown())
        show()
        waitFor("its row") { home() && rule.onAllNodes(hasTestTag(HomeLayoutTags.folder(FOLDER)), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        waitFor("open") { FOLDER in graph.agentSessions.session(connection)!!.sidebarLayout.state.value.expanded }
        waitFor("it is seen") { "folder:$FOLDER" in seen }
    }

    /** Another login on the same server is open: the one it was shared with opens, for an unknown kind too. */
    @Test
    fun aTapOpensItOnTheConnectionItWasSharedWith() {
        signIn()
        val other = signIn("u2")
        show()
        for ((item, there) in listOf<Pair<String, () -> Boolean>>(
            AUTOMATON to { route() == ConversationRoute(connection, AutomataFixtures.SCOUT_AGENT) }, "whiteboard:w1" to { home() },
        )) {
            assertTrue(runBlocking { graph.openSignedIn(other).await() })
            settle()
            share(item)
            tap(shown())
            manager.cancelAll()
            waitFor("$item, there") { open() == connection && there() }
        }
    }

    /** Gone, no longer theirs to see, or of a kind this app doesn't know: home, with nothing opened and nothing seen. */
    @Test
    fun aShareThatCantBeOpenedIsHome() {
        signIn()
        show()
        listed.clear()
        for ((at, item) in listOf("space:$SPACE", AUTOMATON, "folder:$FOLDER", "whiteboard:w1").withIndex()) {
            rule.runOnUiThread { nav!!.navigate(ConversationRoute(connection, AutomataAppServer.TASK_AGENT)) }
            waitFor("a page over home") { route() != null }
            share(item, at = at + 10L)
            tap(shown())
            manager.cancelAll()
            waitFor("$item is home") { home() }
            settle()
            assertTrue(item, home())
        }
        assertEquals(emptyList<String>(), seen.toList())
        assertFalse(asked.any { "/v0/spaces/$SPACE" in it || AutomataFixtures.SCOUT_AGENT in it })
        assertFalse(FOLDER in graph.agentSessions.session(connection)!!.sidebarLayout.state.value.expanded)
    }

    /** The server can't say: what was read here before opens, and anything else is home. */
    @Test
    fun withoutAnAnswerOnlyWhatWasKnownOpens() {
        listed.remove("space:$SPACE")
        signIn()
        show()
        val shares = graph.agentSessions.session(connection)!!.shares
        waitFor("the shares are read") { shares.state.value.entry(ShareItem.Automaton(AutomataFixtures.SCOUT)) != null }
        unreachable = true
        share("space:$SPACE")
        tap(shown())
        manager.cancelAll()
        val until = System.currentTimeMillis() + 7_000
        waitFor("it has given up") { System.currentTimeMillis() > until }
        assertTrue(home())
        share(AUTOMATON)
        tap(shown())
        waitFor("the conversation") { route()?.agentId == AutomataFixtures.SCOUT_AGENT }
    }

    /** The person went elsewhere while the server was asked: they stay there. */
    @Test
    fun aTapDoesNotTakeThePersonFromWhereTheyWent() {
        signIn()
        show()
        unreachable = true
        share("space:$SPACE")
        tap(shown())
        waitFor("it is asked") { DeepLinks.pending.value == null && asked.count { it == "GET /v0/shares" } > 1 }
        rule.runOnUiThread { nav!!.navigate(ConversationRoute(connection, AutomataAppServer.TASK_AGENT)) }
        unreachable = false
        settle()
        assertEquals(AutomataAppServer.TASK_AGENT, route()?.agentId)
    }

    /** Another member's is never shown, and a tap on one shown before the sign-in went opens nothing. */
    @Test
    fun aShareWithoutItsSignInOpensNothing() {
        signIn()
        show()
        for (item in listOf("space:$SPACE", AUTOMATON, "folder:$FOLDER", "whiteboard:w1")) share(item, user = "u2")
        assertEquals(0, manager.activeNotifications.size)
        val left = cloudPushTapIntent(app, CloudPushNotification(AutomataAppServer.INSTANCE, "u2", null, "n1", item = "folder:$FOLDER"))
        rule.runOnUiThread { assertTrue(DeepLinks.offer(left)) }
        waitFor("not connected") { rule.onAllNodes(hasText(app.getString(R.string.happy_link_unknown_title)), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        assertTrue(home())
        assertEquals(emptyList<String>(), seen.toList())
    }

    /** Long enough for anything still on its way to have come. */
    private fun settle() {
        val until = System.currentTimeMillis() + 2_000
        waitFor("a moment") { System.currentTimeMillis() > until }
    }


    private companion object {
        const val SPACE = "launchballot000000000001"
        const val FOLDER = "f0000000000000000000000000000001"
        const val AUTOMATON = "automaton:${AutomataFixtures.SCOUT}"
    }
}
