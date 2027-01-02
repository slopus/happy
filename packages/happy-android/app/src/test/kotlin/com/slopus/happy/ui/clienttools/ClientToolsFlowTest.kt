package com.slopus.happy.ui.clienttools

import android.content.Context
import android.graphics.Bitmap
import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.performClick
import androidx.lifecycle.Lifecycle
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
import com.slopus.happy.ui.SettingsRoute
import com.slopus.happy.ui.connection.offlineTransport
import com.slopus.happy.ui.connection.phoneCloud
import com.slopus.happy.ui.connection.tenantOrigin
import com.slopus.happy.ui.conversation.ConversationRoute
import com.slopus.happy.ui.conversation.shownConversation
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.time.Duration

/** An agent acting in the whole app, over an in-memory server with client tools. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ClientToolsFlowTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val team = ShareTeam()
    private val server = ClientToolsAppServer(team)
    private val graph = AppGraph(
        context, "android/test", "http://127.0.0.1:9", SoftwareKeys(), databaseName = null,
        cloudHttp = phoneCloud(java.util.concurrent.CopyOnWriteArrayList()), agentTransport = { if (it.oauth == null) offlineTransport else server },
    )
    private var nav: NavHostController? = null
    private lateinit var connection: String

    private fun launch() {
        runBlocking {
            connection = graph.agentConnections.addServer(
                tenantOrigin, OAuthCredential("happy-accounts", CloudAccount.CLIENT_ID, "${HappyCloud.api!!.value}/token", "kept-refresh", "${tenantOrigin.value}/", "sam"),
                AccessToken(jwt(tenantOrigin.value, tag = "sam"), System.currentTimeMillis() + 3_600_000), "Acme",
            ).id
            assertTrue(graph.openSignedIn(connection).await())
        }
        graph.setForeground(true)
        rule.setContent { HappyApp(graph, onNavigationReady = { nav = it }) }
        waitFor("it registers its tools") { server.registrations.lastOrNull()?.second == 5 }
    }

    private fun waitFor(what: String, check: () -> Boolean) = try {
        rule.waitUntil(20_000) { rule.waitForIdle(); check() }
    } catch (e: Throwable) {
        throw AssertionError("$what; at ${nav?.currentBackStackEntry?.destination?.route}, said ${server.log}, registered ${server.registrations}", e)
    }

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
    private inline fun <reified T : Any> at() = nav?.currentBackStackEntry?.destination?.hasRoute<T>() == true
    private fun ended(id: String) = server.log.firstOrNull { it.startsWith("$id completed") || it.startsWith("$id failed") || it.startsWith("$id denied") }
    private fun draft() = nav?.currentBackStackEntry?.shownConversation()?.state?.value?.draft

    private fun run(tool: String, arguments: String = "{}", agent: String = "launch"): String {
        val id = server.call(agent, tool, arguments)
        waitFor("$tool ends") { ended(id) != null }
        return ended(id)!!.removePrefix("$id ")
    }

    private fun answer(tag: String) {
        waitFor("it asks") { exists(ClientToolPromptTags.PROMPT) }
        rule.mainClock.advanceTimeBy(ClientToolPromptSpec.ARM_MILLIS + 100)
        rule.onNode(hasTestTag(tag)).performClick()
    }

    @Test
    fun anAgentLooksOpensAndSwitches() {
        launch()
        assertEquals("""completed {"kind":"home"}""", run("get_current_view"))
        assertEquals("""completed {"opened":"happy://agents/launch"}""", run("open_link", """{"url":"happy://agents/launch"}"""))
        assertEquals("launch", nav!!.currentBackStackEntry!!.toRoute<ConversationRoute>().agentId)
        assertEquals("""completed {"url":"happy://agents/launch","kind":"conversation","title":"Plan the launch"}""", run("get_current_view"))
        assertEquals("""completed {"tab":"settings"}""", run("switch_tab", """{"tab":"settings"}"""))
        assertTrue(at<SettingsRoute>())
        assertEquals("""completed {"tab":"home"}""", run("switch_tab", """{"tab":"home"}"""))
        assertTrue(at<HomeRoute>())
        // Another server's link, one with no page here, and one that isn't a link: nothing moves.
        for (url in listOf("happy://aaaabbbbccccddddeeeeffff/agents/launch", "happy://projects/p1", "https://example.com")) assertTrue(run("open_link", """{"url":"$url"}""").startsWith("failed"))
        assertTrue(at<HomeRoute>())
        assertTrue("only results are posted: ${server.log}", server.log.none { it.endsWith(" running") } && server.log.map { it.substringBefore(' ') }.let { it.size == it.toSet().size })
    }

    @Test
    fun aDraftIsAddedToAndNeverSent() {
        launch()
        assertEquals("""completed {"saved":true,"shown":true,"sent":false}""", run("create_draft", """{"text":"First line.","agentId":"launch"}"""))
        assertEquals("First line.", draft())
        run("create_draft", """{"text":"Second line.","agentId":"launch"}""")
        assertEquals("launch", nav!!.currentBackStackEntry!!.toRoute<ConversationRoute>().agentId)
        assertTrue(draft()!!, draft()!!.startsWith("First line.") && draft()!!.endsWith("Second line."))
        assertTrue(run("create_draft", """{"text":"Hi","agentId":"nobody"}""").startsWith("failed"))
        // A new task: opened once, and added to where it is already up.
        run("create_draft", """{"text":"Plan the party."}""")
        assertEquals(null, nav!!.currentBackStackEntry!!.toRoute<ConversationRoute>().agentId)
        assertEquals("Plan the party.", draft())
        run("create_draft", """{"text":"With cake."}""")
        assertTrue(draft()!!, draft()!!.startsWith("Plan the party.") && draft()!!.endsWith("With cake."))
        assertTrue("nothing is sent", team.posted.isEmpty())
    }

    /** The conversation doesn't load in time: the text is kept, and the agent isn't told it is on screen. */
    @Test
    fun aDraftInAConversationThatDoesNotLoadIsSavedButNotShown() {
        launch()
        val gate = CompletableDeferred<Unit>()
        server.holdConversations = gate
        val id = server.call("launch", "create_draft", """{"text":"Later.","agentId":"launch"}""")
        waitFor("its page opens") { at<ConversationRoute>() }
        assertEquals("no answer while the page may still load", null, ended(id))
        // The app waits for the page by the main looper's clock, which Robolectric holds still: real time alone never ends it.
        waitFor("create_draft ends") {
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(100))
            ended(id) != null
        }
        assertEquals("""$id completed {"saved":true,"shown":false,"sent":false}""", ended(id))
        assertEquals("launch", nav!!.currentBackStackEntry!!.toRoute<ConversationRoute>().agentId)
        assertFalse(draft().orEmpty().endsWith("Later."))
        gate.complete(Unit)
        waitFor("it is there once the page has loaded") { draft().orEmpty().endsWith("Later.") }
        assertTrue("nothing is sent", team.posted.isEmpty())
    }

    @Test
    fun aWebPageAsksFirstAndAlwaysAllowIsTakenBackInSettings() {
        launch()
        val url = "https://example.com/launch?ref=plan"
        val denied = server.call("launch", "open_web_page", """{"url":"$url"}""")
        waitFor("it asks") { exists(ClientToolPromptTags.PROMPT) }
        rule.onNode(hasTestTag(ClientToolPromptTags.CONVERSATION) and hasText("Plan the launch")).assertExists()
        rule.onNode(hasTestTag(ClientToolPromptTags.detail(0)) and hasText(url)).assertExists()
        // A tap as it comes up was meant for what was there before.
        answer(ClientToolPromptTags.DONT_ALLOW)
        waitFor("it is denied") { ended(denied) != null }
        assertEquals("$denied denied", ended(denied))
        assertEquals(null, shadowOf(rule.activity.application).nextStartedActivity)
        val allowed = server.call("launch", "open_web_page", """{"url":"$url"}""")
        answer(ClientToolPromptTags.ALWAYS_ALLOW)
        waitFor("it opens") { ended(allowed) != null }
        assertEquals(url, shadowOf(rule.activity.application).nextStartedActivity.dataString)
        run("open_web_page", """{"url":"$url"}""")
        assertFalse(exists(ClientToolPromptTags.PROMPT))
        rule.runOnUiThread { nav!!.navigate(ClientToolSettingsRoute(connection)) }
        waitFor("Settings lists it") { exists(ClientToolSettingsTags.toggle("open_web_page")) }
        rule.onNode(hasTestTag(ClientToolSettingsTags.toggle("open_web_page"))).assertIsOn().performClick()
        rule.waitForIdle()
        rule.onNode(hasTestTag(ClientToolSettingsTags.toggle("open_web_page"))).assertIsOff()
        server.call("launch", "open_web_page", """{"url":"$url"}""")
        waitFor("it asks again") { exists(ClientToolPromptTags.PROMPT) }
    }

    @Test
    fun aCancelledCallsPromptGoes() {
        launch()
        val id = server.call("launch", "open_web_page", """{"url":"https://example.com"}""")
        waitFor("it asks") { exists(ClientToolPromptTags.PROMPT) }
        server.cancel(id)
        waitFor("the prompt goes") { !exists(ClientToolPromptTags.PROMPT) }
        assertEquals(null, ended(id))
    }

    /** Stopped, behind another screen of the app with the stream still up, it offers nothing; behind another app the stream ends too. */
    @Test
    fun aStoppedScreenOffersNoTools() {
        launch()
        rule.activityRule.scenario.moveToState(Lifecycle.State.CREATED)
        val until = System.currentTimeMillis() + 10_000
        while (server.registrations.last().second != 0 && System.currentTimeMillis() < until) { shadowOf(android.os.Looper.getMainLooper()).idle(); Thread.sleep(20) }
        assertEquals(0, server.registrations.last().second)
        val before = server.registrations.last().first
        rule.runOnUiThread { graph.setForeground(false) }
        rule.activityRule.scenario.moveToState(Lifecycle.State.RESUMED)
        rule.runOnUiThread { graph.setForeground(true) }
        waitFor("back, on a new stream, it offers them again") { server.registrations.last().let { it.second == 5 && it.first != before } }
    }

    private fun prompts(name: String, attended: Boolean = true) {
        launch()
        server.call("launch", "open_web_page", """{"url":"https://example.com/launch?ref=plan"}""", attended = attended)
        waitFor("it asks") { exists(ClientToolPromptTags.PROMPT) }
        rule.mainClock.advanceTimeBy(1_000)
        for (tag in listOf(ClientToolPromptTags.ALLOW_ONCE, ClientToolPromptTags.DONT_ALLOW)) rule.onNode(hasTestTag(tag) and hasAnyAncestor(isDialog())).assertExists()
        assertEquals(attended, exists(ClientToolPromptTags.ALWAYS_ALLOW))
        System.getenv("HAPPY_SHOTS_DIR")?.let { dir ->
            val bitmap = rule.onAllNodes(isDialog()).onFirst().captureToImage().asAndroidBitmap()
            File(File(dir).apply { mkdirs() }, "client-tools-$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
        }
    }

    @Test fun anUnattendedRunsPromptHasNoAlwaysAllow() = prompts("prompt-unattended", attended = false)

    @Test fun thePromptInLight() = prompts("prompt-light")

    @Test @Config(qualifiers = "+night") fun thePromptInDark() = prompts("prompt-dark")
}
