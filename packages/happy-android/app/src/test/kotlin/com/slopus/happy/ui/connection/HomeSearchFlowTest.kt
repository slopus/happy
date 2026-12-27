package com.slopus.happy.ui.connection

import android.content.Context
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.AppGraph
import com.slopus.happy.connection.AccessToken
import com.slopus.happy.connection.CloudAccount
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.OAuthCredential
import com.slopus.happy.connection.jwt
import com.slopus.happy.share.ShareTeam
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.HappyApp
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.conversation.ConversationRoute
import com.slopus.happy.ui.conversation.ConversationScreenTags
import com.slopus.happy.ui.conversation.NewTabRoute
import com.slopus.happy.ui.conversation.NewTabTags
import com.slopus.happy.ui.node
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.util.concurrent.CopyOnWriteArrayList

/** A search result opened and come back from, through the whole app and its own navigation. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class HomeSearchFlowTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val graph = AppGraph(
        ApplicationProvider.getApplicationContext<Context>(), "android/test", "http://127.0.0.1:9", SoftwareKeys(), databaseName = null,
        cloudHttp = phoneCloud(CopyOnWriteArrayList()), agentTransport = ShareTeam().let { team -> { if (it.oauth == null) offlineTransport else team } },
    )
    private var nav: NavHostController? = null

    private fun waitFor(what: String, condition: () -> Boolean) = rule.waitUntil(what, 20_000) { rule.waitForIdle(); condition() }
    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
    private fun back() = rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }
    private fun atHome() = nav?.currentBackStackEntry?.destination?.hasRoute<HomeRoute>() == true

    @Test
    fun aResultOpensAndComingBackSearchIsAsItWas() {
        runBlocking {
            graph.agentConnections.addServer(
                tenantOrigin, OAuthCredential("happy-accounts", CloudAccount.CLIENT_ID, "${HappyCloud.api!!.value}/token", "kept-refresh", "${tenantOrigin.value}/", "sam"),
                AccessToken(jwt(tenantOrigin.value, tag = "sam"), System.currentTimeMillis() + 3_600_000), "Acme",
            ).id.let { assertTrue(graph.openSignedIn(it).await()) }
        }
        graph.setForeground(true)
        rule.setContent { HappyApp(graph, onNavigationReady = { nav = it }) }
        waitFor("home") { atHome() && exists(AgentHomeTags.row("agent-launch")) }
        rule.waitForIdle()
        val bar = rule.node(AgentHomeTags.BAR).bounds
        val title = rule.node(AgentHomeTags.TITLE).bounds
        val rest = rule.node(AgentHomeTags.SEARCH).bounds

        rule.node(AgentHomeTags.SEARCH).performClick()
        rule.waitForIdle()
        rule.node(AgentSearchTags.FIELD).performTextInput("launch")
        waitFor("the result") { exists(AgentSearchTags.result("agent:launch")) }
        rule.waitForIdle()
        val open = rule.node(AgentSearchTags.PILL).bounds
        rule.node(AgentSearchTags.result("agent:launch")).performClick()

        // The chat, under its own header.
        waitFor("the chat") { nav!!.currentBackStackEntry!!.destination.hasRoute<ConversationRoute>() && exists(ConversationScreenTags.TITLE) }
        rule.waitForIdle()
        assertEquals("launch", nav!!.currentBackStackEntry!!.toRoute<ConversationRoute>().agentId)
        rule.node(ConversationScreenTags.TITLE).assertExists()
        rule.node(AgentSearchTags.PILL).assertDoesNotExist()
        rule.node(AgentSearchTags.CLOSE).assertDoesNotExist()

        // Back: search as it was left, in home's header.
        back()
        waitFor("home again") { atHome() }
        rule.waitForIdle()
        rule.node(ConversationScreenTags.TITLE).assertDoesNotExist()
        rule.node(AgentSearchTags.FIELD).assertTextContains("launch")
        rule.node(AgentSearchTags.result("agent:launch")).assertExists()
        assertEquals(open, rule.node(AgentSearchTags.PILL).bounds)
        rule.node(AgentSearchTags.CLOSE).assertExists()

        // Closed: home's own header, and search back at the top of the list.
        rule.node(AgentSearchTags.CLOSE).performClick()
        rule.waitForIdle()
        assertTrue(atHome())
        assertFalse(exists(AgentSearchTags.PILL))
        assertFalse(exists(AgentSearchTags.RESULTS))
        assertEquals(bar, rule.node(AgentHomeTags.BAR).bounds)
        assertEquals(title, rule.node(AgentHomeTags.TITLE).bounds)
        assertEquals(rest, rule.node(AgentHomeTags.SEARCH).bounds)

        // Compose from home is its list; back from it, home and its search are as they were.
        rule.node(AgentHomeTags.COMPOSE).performClick()
        waitFor("compose's list") { nav!!.currentBackStackEntry!!.destination.hasRoute<NewTabRoute>() && exists(NewTabTags.THREAD) }
        rule.node(AgentHomeTags.SEARCH).assertDoesNotExist()
        back()
        waitFor("home from compose") { atHome() }
        rule.waitForIdle()
        assertEquals(rest, rule.node(AgentHomeTags.SEARCH).bounds)
        rule.node(AgentHomeTags.SEARCH).performClick()
        rule.waitForIdle()
        assertEquals(open, rule.node(AgentSearchTags.PILL).bounds)
    }
}
