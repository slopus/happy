package com.slopus.happy.ui.widgets

import android.content.Intent
import android.content.res.AssetManager
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.util.Base64
import android.util.Log
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.lifecycleScope
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentFeedSection
import com.slopus.happy.agent.AgentLinkStatus
import com.slopus.happy.browser.LocalSocket
import com.slopus.happy.chat.markdown.parseMarkdown
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.connection.TransportSocket
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.Presentation
import com.slopus.happy.conversation.ToolUse
import com.slopus.happy.data.WriteSeal
import com.slopus.happy.media.PictureQueue
import com.slopus.happy.sidebar.SidebarFixtureServer
import com.slopus.happy.sidebar.SidebarItem
import com.slopus.happy.sidebar.SidebarLayoutStore
import com.slopus.happy.sidebar.SidebarSpace
import com.slopus.happy.sidebar.SidebarWidget
import com.slopus.happy.sidebar.SidebarWidgetKind
import com.slopus.happy.ui.chat.MessageCallbacks
import com.slopus.happy.ui.chat.userMessageBubblePalette
import com.slopus.happy.ui.components.Screen
import com.slopus.happy.ui.components.StackHeader
import com.slopus.happy.ui.connection.AgentHomeActions
import com.slopus.happy.ui.connection.AgentHomeScreen
import com.slopus.happy.ui.connection.HomeLayoutBlocks
import com.slopus.happy.ui.connection.rememberHomeLayout
import com.slopus.happy.ui.conversation.ConversationRowActions
import com.slopus.happy.ui.conversation.ConversationRowView
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.home.AccountMenuEntry
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.ThemePreference
import com.slopus.happy.widgets.CoreWidgetInterpreter
import com.slopus.happy.widgets.Widget
import com.slopus.happy.widgets.WidgetFiles
import com.slopus.happy.widgets.WidgetInterpreter
import com.slopus.happy.widgets.WidgetScript
import com.slopus.happy.widgets.WidgetScripts
import com.slopus.happy.widgets.WidgetTexts
import com.slopus.happy.widgets.WidgetsState
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.concurrent.thread
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject

/**
 * Widgets over a server on this phone's loopback, which logs each request it
 * gets (tag `Widgets.fixture`). The four of `assets/widgets/examples.json`,
 * the same in every client: Release (a card and code that changes it), Focus
 * (code alone), Deploys (a card, its chart hidden in the sidebar) and Flight
 * (a web page alone in its card), on the Widgets page or pinned on home. The
 * shared core runs the scripts; the log has each one's time from start and
 * from a tap to its render and to the frame that draws it.
 *
 * `adb shell am start -n com.slopus.happy.dev/com.slopus.happy.ui.widgets.WidgetsFixturesActivity`, with
 * - `--ez widgets.sidebar true`: on home, as the sidebar draws them, with `--ez widgets.rows true` among rows and in the recents;
 * - `--ez widgets.checks true`: the ones for tests instead (`Server.checks`);
 * - `--es widgets.only flight`, `--ei widgets.width 240` (a card's width), `--ei widgets.copies 20` (of Focus);
 * - `--ei widgets.state 12`: that many widgets of `checks/state.html` instead, a page with an ID, counts, a field and a list of its own, which logs them each second;
 * - `--ez widgets.chat true`: presented in a chat's rows, words between them;
 * - `--ez widgets.fresh true`: forget what is on disk first;
 * - `--es widgets.trouble`: `down` (no texts or files), `corrupt` (another preamble's bytes),
 *   `styles` or `files` (those can't be read), `old` (a server that names no hashes).
 *
 * Sent again, `--es widgets.do`: `version` (another of each, with the same files), `deploy` (other
 * hashes under the same versions), `recover` (from the trouble), `delete` (all), `away` (another screen, and `back`), `both` (the chat and the page at once),
 * `dark` or `light`. The server and the pages outlive an activity made anew, as the app's do.
 * The page API's client is a small one, or happy-cluster's own where it was
 * put in the app's files as `client.js`.
 */
class WidgetsFixturesActivity : ComponentActivity() {
    private lateinit var server: Server
    private lateinit var held: Held
    private val widgets get() = held.widgets
    private val shown = mutableStateOf("back")
    private val theme = mutableStateOf(ThemePreference.Adaptive)

    /** What a session keeps through an activity made anew. */
    private class Held(val server: Server) {
        val scope = MainScope()
        val widgets = MutableStateFlow<WidgetsState?>(null)
        var pages: WidgetPages? = null
        /** The latest activity's, so that none before it is held on to. */
        var read: () -> Unit = {}
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        held = kept ?: Held(Server(applicationContext.assets, File(filesDir, "client.js"), intent.getBooleanExtra("widgets.checks", false), intent.getStringExtra("widgets.trouble"), intent.getIntExtra("widgets.state", 0))).also { kept = it }
        server = held.server
        read()
        val directory = noBackupFilesDir.resolve("widget-fixtures")
        if (intent.getBooleanExtra("widgets.fresh", false)) directory.deleteRecursively()
        val client = AgentClient(server, TOKEN)
        val seal = WriteSeal()
        held.read = ::read
        val reread: () -> Unit = { kept?.read?.invoke() }
        val ask: suspend (String) -> ByteArray = { client.send("GET", it).body }
        val warn = { message: String, e: Throwable? -> Log.i(TAG, "$message: $e"); Unit }
        val preambles = WidgetTexts(WidgetTexts.PREAMBLES, directory.resolve("preambles"), seal, ask, ::read, warn)
        val styles = WidgetTexts(WidgetTexts.PAGE_STYLES, directory.resolve("styles"), seal, ask, reread, warn)
        val files = WidgetFiles(directory.resolve("files"), seal, PictureQueue(), ask, reread, log = warn)
        val pages = held.pages ?: WidgetPages(client, styles, widgets, files::read).also { held.pages = it; held.scope.launch { it.follow() } }
        val scripts = WidgetScripts(::timed, widgets, preambles::text)
        lifecycleScope.launch { scripts.follow() }
        val open = { url: String -> Log.i(TAG, "opened $url"); Toast.makeText(this, url, Toast.LENGTH_LONG).show() }
        val host = WidgetHost(widgets, files::read, open, scripts = scripts, pages = pages)
        val width = intent.getIntExtra("widgets.width", 0)
        val sidebar = intent.getBooleanExtra("widgets.sidebar", false)
        setContent {
            HappyTheme(theme.value) {
                HoldsWidgetPages()
                CompositionLocalProvider(LocalWidgetHost provides host) {
                    val all = widgets.collectAsState().value?.widgets.orEmpty()
                    when {
                        shown.value == "away" -> Screen(header = { StackHeader("Elsewhere", ::finish) }) {}
                        shown.value == "both" -> Column {
                            Box(Modifier.weight(1f)) { Chat(all) }
                            Box(Modifier.weight(1f)) { WidgetsScreen(all, null, { false }, onBack = ::finish) }
                        }
                        intent.getBooleanExtra("widgets.chat", false) -> Chat(all)
                        width > 0 -> Narrow(all, width, if (sidebar) Widget.Place.Sidebar else null)
                        sidebar -> Home(all, intent.getBooleanExtra("widgets.rows", false))
                        else -> WidgetsScreen(all, null, { false }, onBack = ::finish)
                    }
                }
            }
        }
    }

    /** Pinned on home, as the server's sidebar layout has them. */
    @Composable
    private fun Home(widgets: List<Widget>, rows: Boolean) {
        val store = remember {
            val items = widgets.map { Widget.item(it.id) }.let { if (rows) listOf(SidebarItem.ARTIFACTS, it[0], SidebarItem.PLUGINS, SidebarItem.FILES) + it.drop(1) else it }
            val recent = if (rows) items.takeLast(1) else emptyList()
            val sidebar = SidebarFixtureServer(items)
            sidebar.seed(listOf(SidebarSpace("home", "Home", listOf(SidebarWidget("pins", SidebarWidgetKind.List, items - recent.toSet())), recent)))
            SidebarLayoutStore(sidebar::call, sidebar.events, lifecycleScope).also { lifecycleScope.launch { it.follow() } }
        }
        val list = rememberLazyListState()
        val feed = remember { AgentFeed(loaded = true, rows = listOf(AgentFeedRow.Section(AgentFeedSection.Places), AgentFeedRow.Artifacts, AgentFeedRow.Plugins, AgentFeedRow.Files)) }
        val layout = rememberHomeLayout(store, true, list, remember(widgets) { HomeLayoutBlocks.of(feed, widgets = widgets) }, folders = true)
        AgentHomeScreen(
            "Acme", feed, AgentLinkStatus.Connected, AccountMenu(listOf(AccountMenuEntry("cloud", "Acme", agent = true, active = true))),
            AgentHomeActions(onOpenConversation = {}, onCompose = {}, onSettings = {}, onSettingsRow = {}, onSwitchAccount = {}, onAdd = {}),
            listState = list, layout = layout,
        )
    }

    /** Each presented in a chat, by the chat's own rows. */
    @Composable
    private fun Chat(widgets: List<Widget>) {
        val rows = remember(widgets) {
            val words = "Words between the widgets, a few lines of them. ".repeat(12)
            widgets.sortedBy { it.id }.flatMap { widget ->
                val presented = Presentation.PresentedWidget(widget.id, widget.name)
                listOf(ConversationRow.GenUi("a${widget.id}:0", widget.document, ToolUse("present_widget", "completed", Presentation.GenUi(null), id = "call${widget.id}"), widget = presented)) +
                    List(3) { ConversationRow.Text("t${widget.id}.$it", words, parseMarkdown(words)) }
            }
        }
        val actions = remember { ConversationRowActions(MessageCallbacks(), onRetryFailure = {}, loadMedia = { ByteArray(0) }) }
        val bubble = userMessageBubblePalette(null, HappyTheme.colors.dark)
        LazyColumn(Modifier.fillMaxSize().background(HappyTheme.colors.surface).windowInsetsPadding(WindowInsets.safeDrawing)) {
            items(rows, key = { it.key }) { row -> ConversationRowView(row, bubble, actions) }
        }
    }

    @Composable
    private fun Narrow(widgets: List<Widget>, width: Int, place: Widget.Place?) = Screen(header = { StackHeader("Widgets", onBack = ::finish) }) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            for (widget in widgets) WidgetCard(widget, Modifier.width(width.dp), place = place)
        }
    }

    private fun read() {
        val copies = intent.getIntExtra("widgets.copies", 0)
        val served = Widget.parseAll(server.list()).filter { it.id == (intent.getStringExtra("widgets.only") ?: it.id) }
        widgets.value = WidgetsState(true, if (copies == 0) served else served.first { it.codeOnly }.let { one -> List(copies) { one.copy(id = "copy$it") } })
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        when (intent.getStringExtra("widgets.do")) {
            "version" -> server.version++
            "deploy" -> server.deploy()
            "recover" -> server.trouble = null
            "dark" -> theme.value = ThemePreference.Dark
            "light" -> theme.value = ThemePreference.Light
            "away", "back", "both" -> shown.value = intent.getStringExtra("widgets.do")!!
            "delete" -> { widgets.value = WidgetsState(true, emptyList()); return }
        }
        read()
    }

    override fun onDestroy() {
        if (!isChangingConfigurations) {
            kept = null
            held.pages?.close()
            held.scope.cancel()
            server.end()
        }
        super.onDestroy()
    }

    private fun timed(preamble: String, script: WidgetScript, listener: WidgetInterpreter.Listener): WidgetInterpreter.Running {
        val started = SystemClock.elapsedRealtimeNanos()
        var tapped = 0L
        var drawn = false
        fun since(from: Long) = "%.1f ms".format((SystemClock.elapsedRealtimeNanos() - from) / 1e6)
        val running = CoreWidgetInterpreter.start(preamble, script, object : WidgetInterpreter.Listener {
            override fun rendered(json: String, sidebar: String?) {
                val tap = tapped
                tapped = 0
                val what = if (!drawn) "start" else if (tap != 0L) "tap" else null
                val from = if (!drawn) started else tap
                drawn = true
                if (what != null) Log.i(TAG, "$what to render ${since(from)}")
                listener.rendered(json, sidebar)
                if (what != null && Build.VERSION.SDK_INT >= 29) window.decorView.post {
                    window.decorView.viewTreeObserver.registerFrameCommitCallback { Log.i(TAG, "$what to frame ${since(from)}") }
                    window.decorView.invalidate()
                }
            }

            override fun failed(message: String) {
                Log.i(TAG, "failed after ${since(started)}: $message")
                listener.failed(message)
            }
        })
        return object : WidgetInterpreter.Running by running {
            override fun tap(handler: Long) {
                tapped = SystemClock.elapsedRealtimeNanos()
                running.tap(handler)
            }
        }
    }

    /** The server, whose requests come in-process from the app's client and through a socket from its page proxy. */
    private class Server(private val assets: AssetManager, private val client: File, private val checks: Boolean, @Volatile var trouble: String?, private val states: Int) : Transport {
        private val listener = ServerSocket(0, 50, InetAddress.getLoopbackAddress())
        private val kept = ConcurrentHashMap<String, String>()
        private var writes = 0
        /** The open change streams, by widget. */
        private val streams = CopyOnWriteArrayList<Pair<String, OutputStream>>()
        @Volatile var version = 1
        private var styles = asset("page.css")
        private var preamble = asset("preamble.py")
        private val still = asset("checks/still.webp")
        private val count = asset("checks/count.webp")
        // The page is the same file wherever it stands, so the ways out it tries are this server's.
        private val counter = "$HEAD<script>window.OUTSIDE = 'http://127.0.0.1:${listener.localPort}/outside'</script>".toByteArray() + asset("checks/counter.html")

        init {
            thread(isDaemon = true) {
                while (true) {
                    val socket = runCatching { listener.accept() }.getOrNull() ?: return@thread
                    thread(isDaemon = true) { runCatching { serve(socket) }; runCatching { socket.close() } }
                }
            }
        }

        private fun asset(name: String) = runCatching { assets.open("widgets/$name").use { it.readBytes() } }.getOrDefault(ByteArray(0))

        private val flight = HEAD.toByteArray() + asset("flight.html").decodeToString().replace("FLIGHT_WEBP", Base64.encodeToString(asset("flight.webp"), Base64.NO_WRAP)).toByteArray()

        /** What a deploy may bring under the same versions: another preamble and other base styles, which say so in a property a page can read. */
        fun deploy() {
            preamble += "\n# Deployed.\n".toByteArray()
            styles += "\n:root { --fixture-styles: deployed; }\n".toByteArray()
        }

        fun end() = listener.close()

        private val state = HEAD.toByteArray() + asset("checks/state.html")

        private fun states() = Json.parseToJsonElement((0 until states).joinToString(",", """{"widgets":[""", "]}") { n ->
            """{"id":"state${"%02d".format(n)}","name":"State $n","version":"$version","ownerAgentId":"a","createdAt":0,"updatedAt":0,"images":[],
                "pages":[{"file":"media/9","name":"state.html","digest":"${WidgetTexts.hashOf(state)}","mimeType":"text/html","size":${state.size}}],
                "render":{"genuiRender":1,"root":"c","elements":{"c":{"type":"box","props":{"role":"card","flush":true},"children":["h"]},"h":{"type":"html","props":{"file":"media/9","title":"State $n","height":"medium"}}}}${hashes().entries.joinToString("") { (name, hash) -> ",\"$name\":$hash" }}}"""
        }).jsonObject

        fun list(): JsonObject = if (states > 0) states() else if (checks) checks() else {
            val page = Json.parseToJsonElement("""[{"file":"media/0","name":"flight.html","digest":"${WidgetTexts.hashOf(flight)}","mimeType":"text/html","size":${flight.size}}]""")
            val served = Json.parseToJsonElement(asset("examples.json").decodeToString()).jsonObject.getValue("widgets").jsonArray.map { widget ->
                JsonObject(widget.jsonObject + hashes() + mapOf("version" to JsonPrimitive("$version")) + if (widget.jsonObject["id"] == JsonPrimitive("flight")) mapOf("pages" to page) else emptyMap())
            }
            JsonObject(mapOf("widgets" to JsonArray(served)))
        }

        private fun hashes(): Map<String, JsonElement> = if (trouble == "old") emptyMap()
        else mapOf("preamble" to JsonPrimitive(WidgetTexts.hashOf(preamble)), "pageStyle" to JsonPrimitive(WidgetTexts.hashOf(styles)))

        /** What no person is shown: each way to play, a page that tries every way out, a script that draws files by name, one whose tree has a picture without one, and one that fails. */
        private fun checks(): JsonObject {
            fun picture(n: Int, name: String, bytes: ByteArray, width: Int, height: Int, animated: Boolean) =
                """{"file":"media/$n","name":"$name","digest":"${WidgetTexts.hashOf(bytes)}","mimeType":"image/webp","size":${bytes.size},"width":$width,"height":$height,"thumbhash":"1QcSHQRnh493V4dIh4eXh1h4kJUI"${if (animated) ",\"animated\":true" else ""}}"""
            fun widget(id: String, body: String) = """{"id":"$id","name":"$id","version":"$version","ownerAgentId":"a","createdAt":0,"updatedAt":0,$body${hashes().entries.joinToString("") { (name, hash) -> ",\"$name\":$hash" }}}"""
            val counted = """{"file":"media/7","name":"counter.html","digest":"${WidgetTexts.hashOf(counter)}","mimeType":"text/html","size":${counter.size}}"""
            val page = """"pages":[$counted]"""
            fun words(text: String, role: String) = """{"type":"text","props":{"spans":[{"text":"$text"}],"role":"$role"}}"""
            val modes = listOf("always", "once", "hover", "once-hover")
            val images = """"images":[${picture(0, "still.webp", still, 400, 250, false)},${picture(1, "count.webp", count, 200, 200, true)}]"""
            val viewer = """{"file":"media/1","width":200,"height":200,"alt":"One to four"}"""
            fun image(file: Int, role: String, more: String = "") = """{"type":"image","props":{"file":"media/$file","width":${if (file == 0) 400 else 200},"height":${if (file == 0) 250 else 200},"thumbhash":"1QcSHQRnh493V4dIh4eXh1h4kJUI","alt":"A picture","role":"$role"$more}}"""
            val pictures = widget("pictures", """$images,"render":{"genuiRender":1,"root":"c","viewers":{"v":[$viewer]},"elements":{
                "c":{"type":"box","props":{"role":"card","gap":"blocks"},"children":["t","s","r"]},"t":${words("Pictures", "title")},
                "s":${image(0, "figure", ",\"maxHeight\":\"short\"")},
                "r":{"type":"box","props":{"direction":"row","gap":"inline","equal":true},"children":[${modes.joinToString { "\"$it\"" }},"none"]},
                ${(modes + "none").joinToString { mode ->
                """"$mode":{"type":"box","props":{"gap":"related"},"children":["$mode.i","$mode.t"]},"$mode.t":${words(mode, "caption")},
                   "$mode.i":${image(1, "tile", ",\"shape\":\"square\",\"viewer\":{\"group\":\"v\",\"index\":0}${if (mode == "none") "" else ",\"animate\":\"$mode\""}")}"""
            }}}}""")
            fun html(height: String) = """{"type":"html","props":{"file":"media/7","title":"Shared counter","height":"$height"}}"""
            val alone = widget("alone", """"images":[],$page,"render":{"genuiRender":1,"root":"c","elements":{"c":{"type":"box","props":{"role":"card","flush":true},"children":["h"]},"h":${html("medium")}}}""")
            val beside = widget("beside", """"images":[],$page,"render":{"genuiRender":1,"root":"c","elements":{"c":{"type":"box","props":{"role":"card","gap":"blocks"},"children":["t","h"]},"t":${words("Beside a title", "title")},"h":${html("medium")}}}""")
            val code = "def main() -> Component:\n    return Card(title=\"From a script\", children=[Image(src=\"count.webp\", alt=\"One to four\", maxHeight=\"short\", animate=\"always\"), Html(src=\"counter.html\", title=\"Shared counter\", height=\"medium\")])\n"
            val script = widget("script", """$images,$page,"script":{"code":${JsonPrimitive(code)},"files":{"count.webp":${picture(1, "count.webp", count, 200, 200, true)},"counter.html":$counted}}""")
            // No name: an attached picture's alone is its `src`.
            val shown = picture(0, "", still, 400, 250, false).replace(""""name":"",""", "")
            val unnamed = widget("unnamed", """"images":[$shown],"render":{"genuiRender":1,"root":"c","elements":{
                "c":{"type":"box","props":{"role":"card","gap":"blocks"},"children":["t","s"]},"t":${words("As served", "title")},"s":${image(0, "figure", ",\"maxHeight\":\"short\"")}}},
                "script":{"code":"ui.root.title = 'From its script'\n","ui":{"type":"card","title":"As served","children":[{"type":"image","src":"media/0","alt":"A picture","maxHeight":"short"}]},"files":{"media/0":$shown}}""")
            val broken = widget("broken", """"images":[],"script":{"code":"def main() -> Component:\\n    return Card(title=missing)\\n"}""")
            return Json.parseToJsonElement("""{"widgets":[$pictures,$alone,$beside,$script,$unnamed,$broken]}""").jsonObject
        }

        private class Answer(val status: Int, val type: String = "application/json", val body: ByteArray = ByteArray(0))

        private fun json(text: String) = Answer(200, body = text.toByteArray())

        private fun answer(method: String, target: String, authorized: Boolean, body: ByteArray): Answer {
            Log.i(TAG, "$method ${target.replace(Regex("[0-9a-f]{56}\\b"), "…")}${if (authorized) "" else " without a token"}")
            val path = target.substringBefore('?')
            val api = path.substringAfter("/api/v1/", "")
            val key = target.substringAfter("key=", "").substringBefore('&')
            val scope = if (path.startsWith("${Widget.PATH}/")) path.removePrefix("${Widget.PATH}/").substringBefore('/') else ""
            return when {
                path == "/outside/frame" -> Answer(200, "text/html", "<script>parent.postMessage('out', '*')</script>".toByteArray())
                path.startsWith("/outside") -> Answer(200, "text/plain", "out".toByteArray())
                !authorized -> Answer(401)
                path == "${WidgetTexts.PREAMBLES}/${WidgetTexts.hashOf(preamble)}" -> when (trouble) {
                    "down" -> Answer(503)
                    "corrupt" -> Answer(200, "text/x-python", preamble.copyOf(preamble.size - 1))
                    else -> Answer(200, "text/x-python", preamble)
                }
                path == "${WidgetTexts.PAGE_STYLES}/${WidgetTexts.hashOf(styles)}" -> if (trouble == "styles" || trouble == "down") Answer(503) else Answer(200, "text/css", styles)
                "/media/" in path -> if (trouble == "files" || trouble == "down") Answer(503) else when (path.substringAfterLast('/')) {
                    "0" -> if (checks) Answer(200, "image/webp", still) else Answer(200, "text/html", flight)
                    "1" -> Answer(200, "image/webp", count)
                    "7" -> Answer(200, "text/html", counter)
                    "9" -> Answer(200, "text/html", state)
                    else -> Answer(404)
                }
                api == "client.js" -> Answer(200, "text/javascript", runCatching { client.readBytes() }.getOrElse { asset("checks/client.js") })
                api == "kv/events" -> Answer(200)
                api == "kv/entry" && method == "PUT" -> {
                    kept["$scope/$key"] = (Json.parseToJsonElement(body.decodeToString()).jsonObject["value"] ?: JsonNull).toString()
                    writes++
                    for ((widget, stream) in streams) if (widget == scope) runCatching { stream.write("event: change\nid: ${stamp()}\ndata: ${entry(scope, key)}\n\n".toByteArray()); stream.flush() }
                    json("""{"entry":${entry(scope, key)},"replayed":false}""")
                }
                api == "me" -> json("""{"user":{"id":"ada","name":"Ada"}}""")
                api == "debug/log" -> json("{}")
                api == "kv/entry" -> json("""{"entry":${entry(scope, key)},"cursor":"${stamp()}"}""")
                else -> Answer(404, body = """{"error":"not in the fixture","code":"not_found"}""".toByteArray())
            }
        }

        private fun stamp() = "0198f000-0000-7000-8000-%012d".format(writes)

        private fun entry(scope: String, key: String) = kept["$scope/$key"]?.let { """{"key":"$key","value":$it,"deleted":false,"version":"${stamp()}","updatedBy":null,"updatedAt":0,"writeId":null}""" } ?: "null"

        private fun serve(socket: Socket) {
            val input = socket.getInputStream().buffered()
            val output = socket.getOutputStream()
            while (true) {
                val head = StringBuilder()
                while (!head.endsWith("\r\n\r\n")) head.append(input.read().also { if (it < 0) return }.toChar())
                val lines = head.toString().split("\r\n")
                fun value(name: String) = lines.firstOrNull { it.startsWith("$name:", ignoreCase = true) }?.substringAfter(':')?.trim()
                val body = ByteArray(value("content-length")?.toInt() ?: 0)
                var read = 0
                while (read < body.size) read += input.read(body, read, body.size - read).also { if (it < 0) return }
                val (method, target) = lines[0].split(' ')
                val answer = answer(method, target, value("authorization") == "Bearer $TOKEN", body)
                if (target.substringBefore('?').endsWith("/api/v1/kv/events")) return changes(target.removePrefix("${Widget.PATH}/").substringBefore('/'), input, output)
                output.write("HTTP/1.1 ${answer.status} OK\r\nContent-Type: ${answer.type}\r\nContent-Length: ${answer.body.size}\r\n\r\n".toByteArray() + answer.body)
                output.flush()
            }
        }

        /** The change stream, for as long as the page keeps it. */
        private fun changes(widget: String, input: InputStream, output: OutputStream) {
            output.write("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\nevent: ready\ndata: {\"cursor\":\"${stamp()}\"}\n\n".toByteArray())
            output.flush()
            val stream = widget to output
            streams += stream
            try { while (input.read() >= 0) Unit } finally { streams -= stream }
        }

        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
            val answer = answer(method, path, credential == TOKEN, body ?: ByteArray(0))
            return TransportResponse(answer.status, mapOf("content-type" to answer.type), answer.body)
        }

        override suspend fun socket(): TransportSocket = LocalSocket(Socket(InetAddress.getLoopbackAddress(), listener.localPort))
        override suspend fun close() {}
    }

    private companion object {
        private var kept: Held? = null
        const val TAG = "Widgets.fixture"
        const val TOKEN = "fixture-token"
        /** What happy-cluster writes before a page it stores (hc-agent's widget_page.rs). */
        const val HEAD = "<!doctype html><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; " +
            "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' data: blob:; style-src 'self' 'unsafe-inline' data: blob:; img-src 'self' data: blob:; font-src data: blob:; media-src data: blob:; " +
            "connect-src 'self' data: blob:; worker-src blob:; form-action 'none'; base-uri 'self'\">\n"
    }
}
