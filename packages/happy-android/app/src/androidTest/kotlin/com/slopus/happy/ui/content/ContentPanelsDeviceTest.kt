package com.slopus.happy.ui.content

import android.content.Context
import android.util.Log
import android.webkit.JavascriptInterface
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.viewinterop.AndroidView
import androidx.navigation.NavHostController
import androidx.navigation.compose.rememberNavController
import androidx.navigation.toRoute
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import com.slopus.happy.AppGraph
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentFeedSection
import com.slopus.happy.agent.AgentLinkStatus
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.ConversationKind
import com.slopus.happy.agent.FakeAgent
import com.slopus.happy.agent.Wire
import com.slopus.happy.auth.AndroidKeyStoreKeys
import com.slopus.happy.auth.ExpoSecureStore
import com.slopus.happy.connection.AccessToken
import com.slopus.happy.connection.AgentConnections
import com.slopus.happy.connection.AgentOrigin
import com.slopus.happy.connection.OAuthCredential
import com.slopus.happy.content.ContentKind
import com.slopus.happy.content.FakeContentServer
import com.slopus.happy.conversation.AgentInfo
import com.slopus.happy.conversation.Block
import com.slopus.happy.conversation.ConversationRowBuilder
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.conversation.Message
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.RetainedNavHost
import com.slopus.happy.ui.artifacts.PlaceScaffold
import com.slopus.happy.ui.components.themedWebView
import com.slopus.happy.ui.connection.AgentHomeActions
import com.slopus.happy.ui.connection.AgentHomeScreen
import com.slopus.happy.ui.conversation.ConversationRoute
import com.slopus.happy.ui.conversation.ConversationScreen
import com.slopus.happy.ui.conversation.ConversationScreenActions
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.home.AccountMenuEntry
import com.slopus.happy.ui.home.LocalHomeInSidebar
import com.slopus.happy.ui.layout.LocalPanelWidths
import com.slopus.happy.ui.layout.PanelWidths
import com.slopus.happy.ui.page
import com.slopus.happy.ui.rememberNavMotion
import com.slopus.happy.ui.tablet.MainPanelOpener
import com.slopus.happy.ui.tablet.MainPanelPlaceholder
import com.slopus.happy.ui.tablet.TabletShell
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.ThemePreference
import com.slopus.happy.ui.theme.paintWindow
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/**
 * The app's own shell, home list and task pages over a server in memory, held
 * on a device for someone at `adb` to fold, turn, split and drag:
 *
 *     am instrument -w -e class …ContentPanelsDeviceTest -e hold 60 -e kind document -e chat true -e dark false …
 *
 * `kind` is home, document, todo_list, quest, artifact, or web, a page of
 * JavaScript that logs each load under the tag `content-panels`; `rtl true`
 * mirrors it, `reads true` only reads. Skipped without `hold`.
 */
@RunWith(AndroidJUnit4::class)
class ContentPanelsDeviceTest {
    private val arguments = InstrumentationRegistry.getArguments()
    private val app = InstrumentationRegistry.getInstrumentation().targetContext
    private fun flag(name: String) = arguments.getString(name) == "true"

    @OptIn(ExperimentalComposeUiApi::class)
    @Test fun held() {
        val hold = arguments.getString("hold")?.toLongOrNull() ?: 0
        assumeTrue("held by hand", hold > 0)
        val kind = arguments.getString("kind") ?: "document"
        val dark = flag("dark")
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val agent = FakeAgent()
        val server = FakeContentServer(rest = agent)
        server.flags = ContentKind.entries.map { it.flag }.distinct()
        server.todos = listOf("Book the venue", "Send the invitations", "# Food", "Oat milk", "Bread and butter", "# Travel", "Trains for the team", "Find a hotel near the station, with breakfast", "Pick a date", "Ask who is coming")
        server.done = setOf("Pick a date", "Ask who is coming")
        val kinds = ContentKind.entries.associateBy { it.wire }
        val rocket = buildJsonObject { put("kind", "emoji"); put("emoji", "🚀") }
        for ((id, title) in TITLES) kinds[id]?.let { server.put(it, id, title, owner = "u1", writes = !flag("reads"), avatar = rocket.takeIf { id == "quest" }) }
        server.publish("artifact", FakeContentServer.Version("markdown", "index.md" to "# Packing list\n\n1. Sun cream\n2. Passport\n\nThe train leaves at **nine**.".toByteArray()))
        fun prefs(name: String) = app.getSharedPreferences("content-panels-$name", Context.MODE_PRIVATE).also { it.edit().clear().commit() }
        val connections = AgentConnections(ExpoSecureStore(prefs("secrets"), AndroidKeyStoreKeys(strongBox = false), keychainService = "content-panels"), prefs("registry"), makeTransport = { server })
        val origin = AgentOrigin.parse("https://acme.happy-clusters.com")
        val connection = runBlocking { connections.addServer(origin, OAuthCredential("jwt", "happy", "${origin.value}/refresh", "refresh", origin.value, userId = Wire.USER), AccessToken("access", null), fallbackName = "Acme").id }
        val session = AgentSession(connection, connections, null, MutableStateFlow(true), scope, { server }, stagedFiles = File(app.cacheDir, "content-panels"))
        agent.frames.trySend(Wire.hello("c0"))
        val end = System.currentTimeMillis() + 20_000
        while (!session.catalog.value.loaded || session.contents!!.offer.value == null) {
            check(System.currentTimeMillis() < end) { "no server: ${server.calls}" }
            Thread.sleep(50)
        }
        val feed = AgentFeed(loaded = true, rows = listOf<AgentFeedRow>(AgentFeedRow.Section(AgentFeedSection.Tasks)) + TITLES.map { (id, title) ->
            AgentFeedRow.Conversation(id, title, ConversationKind.Task, 0, taskId = "task-$id", seed = "task-$id", ownIcon = false, icon = null, content = kinds[id])
        })
        val rows = (WORDS + WORDS + WORDS).flatMapIndexed { index, text ->
            ConversationRowBuilder.build(Message("m$index", if (index % 2 == 0) "user" else "agent", index * 60_000L, listOf(Block.Text(text))), "x", null, false)
        }.asReversed()
        val graph = AppGraph(app, clientId = "android/test", defaultServerUrl = "http://127.0.0.1:1", databaseName = null)
        lateinit var nav: NavHostController
        var web: ContentSidebar? = null
        ActivityScenario.launch(ComponentActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                activity.enableEdgeToEdge()
                activity.paintWindow(dark)
                activity.setContent {
                    HappyTheme(preference = if (dark) ThemePreference.Dark else ThemePreference.Light) {
                        nav = rememberNavController()
                        val home: @Composable (MainPanelOpener) -> Unit = { opener ->
                            AgentHomeScreen(
                                "Acme", feed, AgentLinkStatus.Connected, AccountMenu(listOf(AccountMenuEntry("cloud", "Acme", agent = true, active = true))),
                                AgentHomeActions({ id -> opener.open("conversation:$id") { nav.navigate(ConversationRoute("c", id)) } }, {}, {}, {}, {}, {}),
                            )
                        }
                        CompositionLocalProvider(
                            LocalLayoutDirection provides if (flag("rtl")) LayoutDirection.Rtl else LayoutDirection.Ltr,
                            LocalPanelWidths provides remember { PanelWidths(graph.localSettings.values, graph.localSettings::change) },
                        ) {
                            Box(Modifier.fillMaxSize().semantics { testTagsAsResourceId = true }) {
                                TabletShell(graph, nav, hasHome = true, sidebar = home) {
                                    RetainedNavHost(nav, HomeRoute, rememberNavMotion(), Modifier) {
                                        page<HomeRoute> { if (LocalHomeInSidebar.current) MainPanelPlaceholder() else home(MainPanelOpener.Push) }
                                        page<ConversationRoute> { entry ->
                                            val route = entry.toRoute<ConversationRoute>()
                                            val id = route.agentId!!
                                            val state = ConversationState(created = true, loaded = true, rows = rows, agent = AgentInfo(id, "w1", null, TITLES[id], "idle", null, null, 1, 1, 0, 2))
                                            if (id == "web") {
                                                val sidebar = rememberContentSidebar()
                                                web = sidebar
                                                ContentWithSidebar(sidebar, content = { PlaceScaffold(TITLES.getValue(id), { nav.popBackStack() }, ContentTags.SCREEN) { Page(dark) } }) {
                                                    ConversationScreen(state, ConversationScreenActions(onBack = sidebar::close), beside = sidebar.fits, bubbles = true)
                                                }
                                            } else ContentPageEntry(session, nav, entry, route) { place ->
                                                ConversationScreen(state, ConversationScreenActions(onBack = place.onBack), about = place.content?.let { contentAbout(it) }, beside = place.beside, bubbles = true)
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
            if (kind != "home") {
                scenario.onActivity { nav.navigate(ConversationRoute("c", kind)) }
                Thread.sleep(2_000)
                if (flag("chat")) {
                    if (kind == "web") scenario.onActivity { web!!.open() }
                    else UiDevice.getInstance(InstrumentationRegistry.getInstrumentation()).wait(Until.findObject(By.res(ContentTags.SIDEBAR)), 20_000).click()
                }
            }
            Log.i(TAG, "ready")
            Thread.sleep(hold * 1_000)
        }
        scope.cancel()
    }

    /** A page that counts: loaded again, it starts over. */
    @Composable
    private fun Page(dark: Boolean) = AndroidView(
        { context ->
            themedWebView(context, if (dark) Color.Black else Color.White, dark) {
                settings.javaScriptEnabled = true
                addJavascriptInterface(Loads(), "panels")
                loadDataWithBaseURL("https://panels.invalid/", PAGE, "text/html", "utf-8", null)
            }
        }, Modifier.fillMaxSize(),
    )

    private class Loads {
        @JavascriptInterface fun said(what: String) { Log.i(TAG, what) }
    }

    private companion object {
        const val TAG = "content-panels"
        val TITLES = linkedMapOf("document" to "Launch plan", "todo_list" to "Offsite", "quest" to "Website relaunch", "artifact" to "Packing list", "web" to "Trip board")
        val WORDS = listOf(
            "Can we keep this somewhere everyone finds it?", "Done. It opens in the middle, and this chat stays beside it.",
            "What is still open?", "Two things: the hotel near the station, and who brings the projector. I asked Ada about both.",
            "Move the hotel to the top, please.", "Moved. It is the first one now, and I kept the note about breakfast.",
        )
        val PAGE = """
            <!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark">
            <style>body{font:17px sans-serif;margin:0;padding:20px}.c{border:1px solid #8886;border-radius:14px;padding:16px;margin:12px 0}.w{overflow-x:auto;white-space:nowrap}</style></head>
            <body><h1>Trip board</h1><div class="c">On this page for <b id="t">0</b> s</div><div class="c"><input id="i" placeholder="Type here" style="font-size:17px;width:90%"></div>
            <div class="c w">Lisbon, Sintra, Cascais, Setúbal, Évora, Coimbra, Porto, Braga, Guimarães, Aveiro, Faro</div><div id="d"></div>
            <script>for(let i=1;i<30;i++)d.innerHTML+='<div class="c">Day '+i+'</div>';let n=0;setInterval(()=>{t.textContent=++n},1000);panels.said('loaded');
            let r=0;addEventListener('resize',()=>panels.said('resize '+(++r)+' at '+innerWidth+', '+n+' s, scrolled '+Math.round(scrollY)));</script></body></html>
        """.trimIndent()
    }
}
