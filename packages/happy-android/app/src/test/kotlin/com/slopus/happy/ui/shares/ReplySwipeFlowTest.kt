package com.slopus.happy.ui.shares

import android.content.Context
import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavHostController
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
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.HappyApp
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.automata.AutomataAppServer
import com.slopus.happy.ui.automata.AutomataFixtures
import com.slopus.happy.ui.connection.offlineTransport
import com.slopus.happy.ui.connection.phoneCloud
import com.slopus.happy.ui.connection.tenantOrigin
import com.slopus.happy.ui.conversation.ConversationComposerTags
import com.slopus.happy.ui.conversation.ConversationScreenTags
import com.slopus.happy.ui.conversation.openConversation
import com.slopus.happy.ui.messaging.ChannelTags
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** A message swiped to reply through the whole app, over [AutomataAppServer]: a task's chat and an automation's, the bar, and the send with its quote. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ReplySwipeFlowTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val app = AutomataAppServer(System.currentTimeMillis())
    private val server = object : Transport by app {
        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
            if (path.endsWith("/send")) sent += body!!.decodeToString()
            return app.request(method, path, credential, body, headers, category)
        }
    }
    private val graph = AppGraph(
        ApplicationProvider.getApplicationContext<Context>(), "android/test", "http://127.0.0.1:9", SoftwareKeys(), databaseName = null,
        cloudHttp = phoneCloud(java.util.concurrent.CopyOnWriteArrayList()), agentTransport = { if (it.oauth == null) offlineTransport else server },
    )
    private var nav: NavHostController? = null
    private val sent = java.util.concurrent.CopyOnWriteArrayList<String>()

    private fun waitFor(what: String, check: () -> Boolean) = try {
        rule.waitUntil(20_000) { rule.waitForIdle(); check() }
    } catch (e: Throwable) {
        throw AssertionError("$what; at ${nav?.currentBackStackEntry?.destination?.route}", e)
    }

    private fun words(text: String) = rule.onAllNodes(hasText(text, substring = true) and hasAnyAncestor(hasTestTag(ConversationScreenTags.LIST)), useUnmergedTree = true)
    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
    private fun shows(text: String) = rule.onAllNodes(hasText(text, substring = true), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    private val shots = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)?.also { it.mkdirs() }
    private fun shot(name: String, dark: Boolean) {
        val dir = shots ?: return
        repeat(20) { rule.waitForIdle(); Thread.sleep(40) }
        val bitmap = rule.onAllNodes(isRoot()).onFirst().captureToImage().asAndroidBitmap()
        File(dir, "$name${if (dark) "-dark" else ""}.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun swiped(name: String, agent: String, message: String, text: String, author: String, dark: Boolean) {
        val connection = runBlocking {
            graph.agentConnections.addServer(
                tenantOrigin, OAuthCredential("happy-accounts", CloudAccount.CLIENT_ID, "${HappyCloud.api!!.value}/token", "kept-refresh", "${tenantOrigin.value}/", AutomataAppServer.ME),
                AccessToken(jwt(tenantOrigin.value, tag = AutomataAppServer.ME), System.currentTimeMillis() + 3_600_000), "Acme",
            ).id.also { assertTrue(graph.openSignedIn(it).await()) }
        }
        graph.setForeground(true)
        rule.setContent { HappyApp(graph, onNavigationReady = { nav = it }) }
        waitFor("home") { nav?.currentBackStackEntry?.destination?.hasRoute<HomeRoute>() == true }
        rule.runOnUiThread { nav!!.openConversation(connection, agent) }
        waitFor("the message") { words(text).fetchSemanticsNodes().isNotEmpty() }
        val quote = if (message == "t2") "The coupon was taken off after tax" else text
        val page = nav!!.currentBackStackEntry
        words(text).onFirst().performTouchInput { down(center); repeat(20) { moveBy(Offset(-4.dp.toPx(), 0f)) } }
        rule.waitForIdle()
        assertFalse("nothing before the finger lifts", exists(ChannelTags.REPLYING))
        shot("swipe-$name", dark)
        words(text).onFirst().performTouchInput { up() }
        waitFor("the bar") { exists(ChannelTags.REPLYING) && shows("Replying to $author") }
        assertTrue("the same page", page == nav!!.currentBackStackEntry)
        rule.onAllNodes(hasSetTextAction()).onFirst().performTextInput("Thank you")
        shot("swipe-$name-bar", dark)
        rule.onAllNodes(hasTestTag(ConversationComposerTags.PRIMARY), useUnmergedTree = true).onLast().performClick()
        waitFor("sent, naming what it answers") { sent.isNotEmpty() }
        assertTrue(sent.single(), """"replyToId":"$message"""" in sent.single())
        waitFor("it is there") { !exists(ChannelTags.REPLYING) && words("Thank you").fetchSemanticsNodes().isNotEmpty() }
        waitFor("its quote over it, beside the original") { words(quote).fetchSemanticsNodes().size > 1 }
        assertFalse("no marks in the quote", shows("**"))
        shot("swipe-$name-sent", dark)
    }

    private fun task(dark: Boolean) = swiped("task", AutomataAppServer.TASK_AGENT, "t2", "I moved it before tax", "Happy", dark)
    private fun automation(dark: Boolean) = swiped("automation", AutomataFixtures.SCOUT_AGENT, "s6", "Any time.", "Market Scout", dark)

    @Test fun inATasksChat() = task(false)
    @Test @Config(qualifiers = "+night") fun inATasksChatInDark() = task(true)
    @Test fun inAnAutomationsChat() = automation(false)
    @Test @Config(qualifiers = "+night") fun inAnAutomationsChatInDark() = automation(true)
}
