package com.slopus.happy.ui.artifacts

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Shader
import android.graphics.pdf.PdfDocument
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.toRoute
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.auth.AndroidKeyStoreKeys
import com.slopus.happy.auth.ExpoSecureStore
import com.slopus.happy.browser.LocalSocket
import com.slopus.happy.connection.AccessToken
import com.slopus.happy.connection.AgentConnections
import com.slopus.happy.connection.AgentOrigin
import com.slopus.happy.connection.ByteSource
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.OAuthCredential
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.connection.TransportSocket
import com.slopus.happy.connection.TransportStream
import com.slopus.happy.conversation.AgentInfo
import com.slopus.happy.conversation.Block
import com.slopus.happy.conversation.ConversationRowBuilder
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.conversation.Message
import com.slopus.happy.ui.content.ContentEffects
import com.slopus.happy.ui.content.ContentPageEntry
import com.slopus.happy.ui.content.ContentPanelsActivity
import com.slopus.happy.ui.content.ContentTags
import com.slopus.happy.ui.content.contentAbout
import com.slopus.happy.ui.conversation.ConversationPlace
import com.slopus.happy.ui.conversation.ConversationRoute
import com.slopus.happy.ui.conversation.ConversationScreen
import com.slopus.happy.ui.conversation.ConversationScreenActions
import com.slopus.happy.ui.conversation.ConversationScreenTags
import com.slopus.happy.ui.conversation.makeConversation
import com.slopus.happy.ui.layout.ProvideWindowLayout
import com.slopus.happy.ui.tablet.TabletShell
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.ThemePreference
import com.slopus.happy.ui.theme.paintWindow
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.concurrent.thread

/**
 * Tasks that hold artifacts, on a device: the app's own page and connection
 * over a server that answers `/v0/task-artifacts/{agentId}` as the contract
 * has it, in this test's memory, its web pages by the real WebView and
 * BrowserProxy. Each type light and dark, a plain chat that turns while it is
 * open, a version that arrives live, a card's button that speaks in the chat, a
 * task lost while it is open, and a type this app doesn't know. Screenshots go to the app's files,
 * `task-artifacts/` (`-e shots tablet` names a device in them).
 */
@RunWith(AndroidJUnit4::class)
class TaskArtifactDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val app = instrumentation.targetContext
    private val device = UiDevice.getInstance(instrumentation)
    private val prefix = InstrumentationRegistry.getArguments().getString("shots") ?: "phone"
    private val dir = File(app.getExternalFilesDir(null), "task-artifacts").apply { mkdirs() }
    private val files = File(app.cacheDir, "task-artifact-${System.nanoTime()}")
    private lateinit var scope: CoroutineScope
    private lateinit var daemon: ServerSocket
    private lateinit var session: AgentSession
    private lateinit var nav: NavHostController
    private var scenario: ActivityScenario<ContentPanelsActivity>? = null

    /** What the fake server was asked, by either way. */
    private val asked = CopyOnWriteArrayList<String>()
    private val frames = Channel<String>(Channel.UNLIMITED)
    private val sent = CopyOnWriteArrayList<String>()
    /** Tasks their reader lost, and whose page's stream ended with it, with a last word or without. */
    private val gone = CopyOnWriteArrayList<String>()
    private val ended = CopyOnWriteArrayList<String>()
    @Volatile private var saysClosed = false
    @Volatile private var turned = false
    private val versions = LinkedHashMap<String, MutableList<Pair<String, List<Pair<String, ByteArray>>>>>()

    /**
     * A web page here says to its server what it shows, once that has been drawn (`drawn()`): the one word on it that
     * depends on nothing between. What UiAutomator has of a web page comes by its accessibility tree, which a busy
     * device may leave as it was long after the page has changed.
     */
    private val drawn = "var drawn=function(){requestAnimationFrame(()=>requestAnimationFrame(()=>fetch('/api/v1/kv/entry?key='+encodeURIComponent('$SHOWN'+document.body.innerText.replace(/\\s+/g,' ')),{cache:'no-store'})))};"

    private fun html(heading: String, color: String, app: Boolean = false) = """
        <!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">${if (app) "<meta name=\"happy-page-mode\" content=\"app\">" else ""}<title>Trip board</title>
        <style>body{font:17px sans-serif;margin:0;padding:24px;background:$color;color:#13233a}.c{background:#fff;border-radius:14px;padding:16px;margin:12px 0}</style></head>
        <body><h1>$heading</h1><div class="c">Lisbon, 3 days</div><div class="c" id="kv">Asking the page API…</div><div class="c" id="ls"></div>
        <script>
        $drawn
        fetch('/api/v1/kv/entry?key=a').then(r=>r.text()).then(t=>{document.getElementById('kv').textContent='Page API answered: '+t;drawn()});
        var was=localStorage.getItem('seen');localStorage.setItem('seen','yes');document.getElementById('ls').textContent=was?'Storage shared':'Storage is new';drawn();
        </script></body></html>
    """.trimIndent().toByteArray()

    /** A page that listens, writes, and reads again what it has: each answer in its own words. */
    private fun board() = """
        <!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Board</title>
        <style>body{font:17px sans-serif;margin:0;padding:24px;background:#f3efff;color:#13233a}.c{background:#fff;border-radius:14px;padding:16px;margin:12px 0}</style></head>
        <body><h1>Team board</h1><div class="c" id="s">Connecting…</div><div class="c" id="w">Writing…</div><div class="c" id="e">Reading…</div>
        <script>
        $drawn
        var put=function(id,t){document.getElementById(id).textContent=t;drawn()};
        fetch('/api/v1/kv/entry?key=a',{method:'PUT',body:'{}'}).then(r=>put('w','Write answered '+r.status));
        fetch('/api/v1/kv/entry?key=a',{cache:'no-store',headers:{'If-None-Match':'"1"'}}).then(r=>put('e','Read again answered '+r.status));
        var es=new EventSource('/api/v1/topics/events');
        es.onmessage=function(m){put('s','Stream says '+JSON.parse(m.data).data)};
        </script></body></html>
    """.trimIndent().toByteArray()

    private fun picture(): ByteArray {
        val bitmap = Bitmap.createBitmap(1200, 800, Bitmap.Config.ARGB_8888)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        Canvas(bitmap).apply {
            paint.shader = LinearGradient(0f, 0f, 0f, 800f, 0xFFFFB36B.toInt(), 0xFF4A6FA5.toInt(), Shader.TileMode.CLAMP)
            drawRect(0f, 0f, 1200f, 800f, paint)
            paint.shader = null
            paint.color = 0xFFFFF1D0.toInt()
            drawCircle(820f, 300f, 110f, paint)
        }
        return ByteArrayOutputStream().also { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
    }

    private fun pdf(): ByteArray = PdfDocument().run {
        val page = startPage(PdfDocument.PageInfo.Builder(595, 842, 1).create())
        page.canvas.drawText("Quarterly report", 72f, 96f, Paint().apply { textSize = 28f })
        finishPage(page)
        ByteArrayOutputStream().also { writeTo(it); close() }.toByteArray()
    }

    private fun mime(path: String) = when (path.substringAfterLast('.')) {
        "html" -> "text/html"; "md" -> "text/markdown"; "png" -> "image/png"; "pdf" -> "application/pdf"; "mp4" -> "video/mp4"; else -> "application/json"
    }

    /** `/v0/task-artifacts/{agentId}` and what is under it: a type and a body; null where there is none. */
    private fun artifact(path: String): Pair<String, ByteArray>? {
        val parts = path.substringBefore('?').removePrefix("/v0/task-artifacts/").split('/')
        val id = parts[0]
        if (id in gone) return null
        val all = synchronized(versions) { versions[id]?.toList() } ?: return null
        fun json(text: String) = "application/json" to text.toByteArray()
        fun manifest(number: Int): String {
            // What a card was compiled to is served and never listed.
            val files = all[number - 1].second.filter { !it.first.startsWith(".genui/") }.map { (name, bytes) -> """{"path":"$name","mimeType":"${mime(name)}","size":${bytes.size}}""" }
            return """{"artifactId":"$id","number":$number,"major":1,"minor":${number - 1},"title":"${TITLES[id]}","createdAt":${System.currentTimeMillis()},"source":null,"background":null,"display":null,"live":null,"cover":null,"summary":null,"createdBy":{"kind":"agent","agentId":"${if (id == "stats") "stranger" else id}","botId":null},"entry":${files.first()},"files":[${files.joinToString(",")}]}"""
        }
        return when {
            parts.size == 1 -> json("""{"artifact":{"id":"$id","type":"${all.last().first}","title":"${TITLES[id]}","status":"active","latestVersion":${all.size},"latestMajor":1,"latestMinor":${all.size - 1},"live":null,"source":null,"updatedSource":null,"deletedAt":null,"image":null,"avatar":null,"cover":null,"summary":null,"version":"0${all.size}","canEdit":${id !in READ}}}""")
            parts[1] == "api" -> json("""{"entry":{"key":"a","value":"hello from the task","deleted":false,"version":"01","updatedBy":"u1","updatedAt":1,"writeId":null},"cursor":"01"}""")
            parts[1] != "versions" -> null
            parts.size == 2 -> json("""{"versions":[${all.indices.reversed().joinToString(",") { manifest(it + 1) }}],"nextPageCursor":null}""")
            else -> {
                val number = if (parts[2] == "latest") all.size else parts[2].toInt()
                if (parts.size == 3) json("""{"version":${manifest(number)}}""")
                else all[number - 1].second.firstOrNull { it.first == parts.drop(4).joinToString("/") }?.let { mime(it.first) to it.second }
            }
        }
    }

    /** The server's sockets, as the page's proxy takes them. */
    private fun serve(socket: Socket) {
        val input = socket.getInputStream()
        while (true) {
            val head = StringBuilder()
            while (!head.endsWith("\r\n\r\n")) {
                val byte = input.read()
                if (byte < 0) return
                head.append(byte.toChar())
            }
            val target = head.toString().substringBefore("\r\n").split(' ')[1]
            asked += "SOCKET $target"
            val id = target.removePrefix("/v0/task-artifacts/").substringBefore('/')
            fun answer(status: String, headers: String = "") = socket.getOutputStream().apply { write("HTTP/1.1 $status\r\nCache-Control: private, no-store\r\n$headers\r\n".toByteArray()); flush() }
            if ("/api/" in target && id !in gone) {
                if (target.substringBefore('?').endsWith("/topics/events")) return stream(socket, id)
                if (!head.startsWith("GET ")) {
                    // Its body, which is one buffer here, goes unread with the connection.
                    val said = if (id in READ) """{"error":"The server's policies let you read this agent but not change it.","code":"forbidden"}""" else """{"entry":{"key":"a","value":{},"deleted":false,"version":"02","updatedBy":"u1","updatedAt":2,"writeId":null},"replayed":false}"""
                    answer(if (id in READ) "403 Forbidden" else "200 OK", "Content-Type: application/json; charset=utf-8\r\nContent-Length: ${said.length}\r\nConnection: close\r\n")
                    socket.getOutputStream().apply { write(said.toByteArray()); flush() }
                    return
                }
                if ("if-none-match" in head.toString().lowercase()) {
                    answer("304 Not Modified", "ETag: \"1\"\r\n")
                    continue
                }
            }
            val (type, body) = artifact(target) ?: ("text/plain" to ByteArray(0))
            socket.getOutputStream().apply {
                write("HTTP/1.1 ${if (body.isEmpty()) "404 Not Found" else "200 OK"}\r\nContent-Type: $type\r\nCache-Control: private, no-store\r\nContent-Length: ${body.size}\r\n\r\n".toByteArray() + body)
                flush()
            }
        }
    }

    /** A `/send`'s body as the message it became. */
    private fun message(body: String) = org.json.JSONObject(body).let { """{"id":"${it.getString("id")}","role":"user","status":"accepted","createdAt":${System.currentTimeMillis()},"delivery":"steer","mode":null,"runId":null,"content":[{"type":"text","text":"${it.getString("text")}"}],"metadata":{"userId":"u1"}}""" }

    /** The page's stream, until its reader loses the task: then a last frame says so, or none does. */
    private fun stream(socket: Socket, id: String) = socket.getOutputStream().run {
        fun chunk(text: String) { write("${text.length.toString(16)}\r\n$text\r\n".toByteArray()); flush() }
        write("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: private, no-store\r\nTransfer-Encoding: chunked\r\n\r\n".toByteArray())
        chunk("event: snapshot\ndata: {\"messages\":[]}\n\n")
        chunk("event: ready\ndata: {\"session\":\"s1\"}\n\n")
        chunk("event: message\ndata: {\"topic\":\"move\",\"data\":\"hello\",\"from\":{\"userId\":\"u1\",\"instance\":null},\"at\":1}\n\n")
        while (id !in gone) Thread.sleep(50)
        if (saysClosed) chunk("event: closed\ndata: {\"reason\":\"artifact_deleted\"}\n\n")
        ended += id
        write("0\r\n\r\n".toByteArray()); flush()
    }

    private inner class Server : Transport {
        private fun about(id: String) = if (id == PLAIN && !turned) "" else ""","about":{"kind":"artifact","id":"$id","format":1}"""
        private fun agent(id: String) = """{"id":"$id","workspaceId":"w$id","version":"01","status":"idle","parentAgentId":null,"rootAgentId":"$id","subtask":false,"userVisible":true,"title":"${TITLES[id]}","titleStatus":"ready","pendingQuestionId":null,"unread":null,"subtasks":[],"orderKey":null,"archivedAt":null,"createdAt":1,"updatedAt":2${about(id)}}"""
        private fun task(id: String) = """{"id":"task-$id","name":"${TITLES[id]}","version":"01","status":"active","archivedAt":null,"agent":${agent(id)},"ownerUserId":"u1","private":false,"draft":false,"canEdit":${id !in READ},"canArchive":true,"createdAt":1,"avatar":null${about(id)}}"""
        private val health = """{"ready":true,"version":{"protocol":30,"daemon":"1.0"},"capabilities":{"entityAvatars":true,"entityIcons":true,"entityCanEdit":true}}"""
        private val config = """{"node":{"name":"Acme","avatar":null},"featureFlags":["task_artifacts"],"taskContentKinds":[]}"""

        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
            asked += "$method $path"
            fun ok(text: String) = TransportResponse(200, mapOf("content-type" to "application/json"), text.toByteArray())
            val route = path.substringBefore('?')
            if (method == "GET" && route.startsWith("/v0/task-artifacts/")) artifact(route)?.let { (type, bytes) ->
                val (from, to) = headers["Range"]?.removePrefix("bytes=")?.split('-')?.map { it.toIntOrNull() ?: Int.MAX_VALUE } ?: return TransportResponse(200, mapOf("content-type" to type), bytes)
                val end = minOf(to, bytes.size - 1)
                return TransportResponse(206, mapOf("content-type" to type, "content-range" to "bytes $from-$end/${bytes.size}"), bytes.copyOfRange(from, end + 1))
            }
            return when {
                route == "/v0/health" -> ok(health)
                route == "/v0/config" -> ok("""{"config":$config}""")
                route == "/v0/permissions" -> ok("""{"owner":false,"granted":["content.write"],"known":["content.write"]}""")
                gone.any { route.startsWith("/v0/agents/$it") } -> TransportResponse(403, mapOf("content-type" to "application/json"), """{"error":"No.","code":"no_access"}""".toByteArray())
                method == "POST" && route.endsWith("/send") -> { sent += body!!.decodeToString(); ok("""{"message":${message(sent.last())}}""") }
                route.startsWith("/v0/agents/") && route.endsWith("/bootstrap") -> ok("""{"agent":${agent(route.split('/')[3])},"mode":{"providerId":"codex","modelId":"openai/gpt-5.6-sol","effort":"medium","serviceTier":null,"permissionMode":"auto"},"pending":[${if (route.split('/')[3] == "stats") sent.joinToString(",", transform = ::message) else ""}],"cursor":"c0"}""")
                route.startsWith("/v0/agents/") && route.endsWith("/messages") -> ok("""{"runs":[],"hasMore":false,"cursor":"c0"}""")
                route == "/v0/bootstrap/desktop" -> ok(
                    """{"health":$health,"config":$config,"projects":[],"workspaces":[],"bots":[],"tasks":[${(TITLES.keys - gone).joinToString(",", transform = ::task)}],"taskMemberships":[${(TITLES.keys - gone).mapIndexed { index, id -> """{"taskId":"task-$id","orderKey":"$index"}""" }.joinToString(",")}],"cursor":"c0","profile":{"userId":"u1"}}""",
                )
                route.startsWith("/v0/agents/") && route.count { it == '/' } == 3 -> ok("""{"agent":${agent(route.substringAfterLast('/'))}}""")
                else -> TransportResponse(404, mapOf("content-type" to "application/json"), """{"error":"Not found.","code":"not_found"}""".toByteArray())
            }
        }

        override suspend fun stream(path: String, credential: String, headers: Map<String, String>, silenceMillis: Long): TransportStream {
            var started = false
            return TransportStream.open(object : ByteSource {
                override suspend fun read(): ByteArray {
                    if (!started) {
                        started = true
                        return "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ntransfer-encoding: chunked\r\n\r\n".toByteArray()
                    }
                    val bytes = (frames.receiveCatching().getOrNull() ?: return ByteArray(0)).toByteArray()
                    return "${bytes.size.toString(16)}\r\n".toByteArray() + bytes + "\r\n".toByteArray()
                }

                override fun close() {}
            })
        }

        override suspend fun socket(): TransportSocket = LocalSocket(Socket(InetAddress.getLoopbackAddress(), daemon.localPort))
        override suspend fun close() {}
    }

    private var cursor = 0
    private fun tell(type: String, payload: String) {
        val at = "c%05d".format(++cursor)
        frames.trySend("id: $at\nevent: $type\ndata: {\"cursor\":\"$at\",\"type\":\"$type\",\"occurredAt\":1,\"payload\":$payload}\n\n")
    }

    private fun publish(id: String, type: String, vararg files: Pair<String, ByteArray>) {
        val number = synchronized(versions) { versions.getOrPut(id) { ArrayList() }.also { it += type to files.toList() }.size }
        if (number > 1) tell("taskArtifact.updated", """{"taskArtifactId":"$id","agentId":"$id","previousVersion":"0${number - 1}","version":"0$number","changes":{"latestVersion":$number,"latestMajor":1,"latestMinor":${number - 1},"title":"${TITLES[id]}","live":null,"updatedSource":null,"summary":null}}""")
    }

    @Before fun setUp() {
        scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        daemon = ServerSocket(0, 50, InetAddress.getLoopbackAddress())
        thread(isDaemon = true) {
            while (true) {
                val socket = runCatching { daemon.accept() }.getOrNull() ?: return@thread
                thread(isDaemon = true) { runCatching { serve(socket) }; runCatching { socket.close() } }
            }
        }
        publish("page", "html", "index.html" to html("Trip board", "#eef4ff"))
        publish("game", "html", "index.html" to html("Runs as an app", "#e9f7ec", app = true))
        publish("notes", "markdown", "index.md" to "# Launch plan\n\nShip on **Friday**.\n\n![Sunset](sunset.png)\n\n- Write the notes\n- Tell the team\n\nSee [the details](details.md).".toByteArray(), "sunset.png" to picture(), "details.md" to "# The details\n\nAll of them.".toByteArray())
        publish("stats", "gen_ui", "index.genui.json" to "{}".toByteArray(), ".genui/render.json" to app.assets.open("genui/fixtures/01-stats.json").use { it.readBytes() })
        publish("facts", "gen_ui", "index.genui.json" to "{}".toByteArray(), ".genui/render.json" to app.assets.open("genui/fixtures/01-stats.json").use { it.readBytes() })
        publish("board", "html", "index.html" to board())
        publish("clip", "video", "clip.mp4" to instrumentation.context.assets.open("sample.mp4").use { it.readBytes() })
        publish("series", "image_series", "1-dusk.png" to picture(), "2-later.png" to picture(), "3-night.png" to picture())
        publish("hologram", "hologram", "index.holo" to ByteArray(3))
        publish("sunset", "image", "sunset.png" to picture())
        publish("report", "document", "Quarterly report.pdf" to pdf())
        publish(PLAIN, "markdown", "index.md" to "# Packing list\n\n1. Sun cream\n2. Passport".toByteArray())
        val prefs = { name: String -> app.getSharedPreferences("task-artifact-$name", Context.MODE_PRIVATE).also { it.edit().clear().commit() } }
        val connections = AgentConnections(ExpoSecureStore(prefs("secrets"), AndroidKeyStoreKeys(strongBox = false), keychainService = "task-artifacts"), prefs("registry"), makeTransport = { Server() })
        val origin = AgentOrigin.parse("https://acme.${HappyCloud.base ?: "happy-clusters.com"}")
        val id = runBlocking { connections.addServer(origin, OAuthCredential("jwt", "happy", "${origin.value}/refresh", "refresh", origin.value, userId = "u1"), AccessToken("access", null), fallbackName = "Acme").id }
        session = AgentSession(id, connections, File(files, "catalog.json"), MutableStateFlow(true), scope, { Server() })
        frames.trySend("event: hello\ndata: {\"cursor\":\"c0\",\"gap\":false,\"resumed\":true,\"daemonId\":\"d1\"}\n\n")
        val end = System.currentTimeMillis() + 20_000
        while (!session.catalog.value.loaded || session.contents!!.offer.value == null) {
            check(System.currentTimeMillis() < end) { "no server: $asked" }
            Thread.sleep(50)
        }
    }

    @After fun tearDown() {
        scenario?.close()
        scope.cancel()
        daemon.close()
        files.deleteRecursively()
    }

    private fun open(id: String, dark: Boolean, shell: Boolean = false) {
        // The app's own window, its home list beside the page where there is room; else the page alone.
        val graph = if (shell) AppGraph(app, clientId = "android/test", defaultServerUrl = "http://127.0.0.1:1", databaseName = null) else null
        scenario?.close()
        val rows = listOf("user" to "Turn this into something we can keep.", "agent" to "Done: it opens in the middle, and this chat stays beside it.")
            .flatMapIndexed { index, (role, text) -> ConversationRowBuilder.build(Message("m$index", role, index * 1_000L, listOf(Block.Text(text))), id, null, false) }.asReversed()
        scenario = ActivityScenario.launch(ContentPanelsActivity::class.java).also {
            it.onActivity { activity ->
                activity.paintWindow(dark)
                activity.setContent {
                    HappyTheme(preference = if (dark) ThemePreference.Dark else ThemePreference.Light) {
                        nav = rememberNavController()
                        Window(graph) {
                            NavHost(nav, startDestination = "home") {
                                // Clear of the status bar, under which nothing is found.
                                composable("home") { Text("home", Modifier.safeDrawingPadding()) }
                                composable<ConversationRoute> { entry ->
                                    val route = entry.toRoute<ConversationRoute>()
                                    ContentPageEntry(session, nav, entry, route) { place ->
                                        if (id in TALKS) Talk(id, place)
                                        else ConversationScreen(
                                            ConversationState(created = true, loaded = true, rows = rows, agent = AgentInfo(id, "w1", null, TITLES.getValue(id), "idle", null, null, 1, 1, 0, 2)),
                                            ConversationScreenActions(onBack = place.onBack), about = place.content?.let { content -> contentAbout(content) }, beside = place.beside, bubbles = true,
                                        )
                                    }
                                }
                            }
                            ContentEffects(nav, session)
                        }
                    }
                }
            }
            it.onActivity { nav.navigate(ConversationRoute("c", id)) }
        }
    }

    @OptIn(ExperimentalComposeUiApi::class)
    @Composable
    private fun Window(graph: AppGraph?, pages: @Composable () -> Unit) {
        val tagged = Modifier.fillMaxSize().semantics { testTagsAsResourceId = true }
        if (graph == null) ProvideWindowLayout(tagged) { pages() }
        else Box(tagged) { TabletShell(graph, nav, hasHome = true, sidebar = { Text("The list", Modifier.safeDrawingPadding()) }, content = pages) }
    }

    /** The conversation the session holds, as the app's page has it. */
    @Composable
    private fun Talk(id: String, place: ConversationPlace) {
        val hold = remember(id) { session.conversations.hold(id) { session.makeConversation(id, null) } }
        DisposableEffect(hold) { onDispose { hold.release() } }
        val state by hold.conversation.state.collectAsState()
        ConversationScreen(state, ConversationScreenActions(onBack = place.onBack), about = place.content?.let { contentAbout(it) }, beside = place.beside, bubbles = true, sent = place.sent)
    }

    /** Looks again with nothing remembered: a web page's words can be on the screen and never reach what UiAutomator has kept of it. */
    private fun sees(what: BySelector, words: String) {
        val end = System.currentTimeMillis() + 30_000
        while (System.currentTimeMillis() < end) {
            if (device.wait(Until.hasObject(what), 3_000) == true) return
            val dropped = instrumentation.uiAutomation.clearCache()
            android.util.Log.i("task-artifacts", "not yet: $words; what was kept is dropped: $dropped")
        }
        throw AssertionError("never came: $words; asked ${asked.takeLast(25)}")
    }
    private fun text(words: String) = By.textContains(words)

    /** What [id]'s web page has said it shows ([drawn]), each time, since [from] of what was asked. */
    private fun shown(id: String, from: Int = 0) = asked.drop(from).filter { it.startsWith("SOCKET /v0/task-artifacts/$id/") }
        .mapNotNull { java.net.URLDecoder.decode(it, "UTF-8").substringAfter("key=$SHOWN", "").ifEmpty { null } }

    /** [id]'s web page drew [words]. */
    private fun draws(id: String, words: String, from: Int = 0) = comes("$id shows: $words") { shown(id, from).any { words in it } }
    private fun comes(what: String, check: () -> Boolean) {
        val end = System.currentTimeMillis() + 30_000
        while (!check()) {
            if (System.currentTimeMillis() > end) throw AssertionError("never came: $what; asked ${asked.takeLast(25)}")
            Thread.sleep(50)
        }
    }

    private fun shot(name: String, dark: Boolean) {
        device.waitForIdle()
        Thread.sleep(900)
        device.takeScreenshot(File(dir, "$prefix-$name-${if (dark) "dark" else "light"}.png"))
    }

    /** Nothing was asked of the catalog, whose artifact of the same ID would be another. */
    private fun nothingOfTheCatalog() = assertFalse("$asked", asked.any { it.substringAfter(' ').startsWith("/v0/artifacts/") })

    private fun types(dark: Boolean) {
        for ((id, words) in listOf("page" to null, "notes" to "Ship on", "stats" to null, "sunset" to null, "report" to "Quarterly report.pdf", "clip" to null, "series" to null)) {
            open(id, dark)
            sees(By.res(ContentTags.SIDEBAR), "$id's page")
            if (words != null) sees(text(words), words)
            if (id == "page") {
                draws(id, "Trip board")
                draws(id, "hello from the task")
                draws(id, "Storage is new")
            }
            assertTrue("${asked.takeLast(10)}", asked.any { "/v0/task-artifacts/$id/versions/" in it })
            shot(id, dark)
        }
        nothingOfTheCatalog()
    }
    @Test fun typesLight() = types(dark = false)
    @Test fun typesDark() = types(dark = true)

    /** An app has the page under the task's bar, whose back and conversation are never covered. */
    private fun appPage(dark: Boolean) {
        open("game", dark)
        draws("game", "Runs as an app")
        sees(By.res(ContentTags.SIDEBAR), "the task's bar over it")
        shot("app", dark)
    }
    @Test fun appLight() = appPage(false)
    @Test fun appDark() = appPage(true)

    private fun turns(dark: Boolean) {
        open(PLAIN, dark)
        sees(text("something we can keep"), "the chat")
        assertFalse(device.hasObject(By.res(ContentTags.SIDEBAR)))
        shot("turn-1-chat", dark)
        turned = true
        for ((of, id) in listOf("agent" to PLAIN, "task" to "task-$PLAIN")) tell("$of.updated", """{"${of}Id":"$id","previousVersion":"01","version":"02","changes":{"about":{"kind":"artifact","id":"$PLAIN","format":1}}}""")
        sees(By.res(ContentTags.SIDEBAR_COLUMN), "the chat in the sidebar")
        shot("turn-2-turned", dark)
        // On a phone the chat lies over it: back shuts that. On a tablet they are side by side.
        if (!device.hasObject(text("Packing list"))) device.findObject(By.res(ConversationScreenTags.BACK)).click()
        sees(text("Sun cream"), "the artifact")
        shot("turn-3-artifact", dark)
        nothingOfTheCatalog()
    }
    @Test fun aChatTurnsLight() = turns(false)
    @Test fun aChatTurnsDark() = turns(true)

    private fun live(dark: Boolean) {
        open("page", dark)
        draws("page", "Trip board")
        shot("live-1-before", dark)
        publish("page", "html", "index.html" to html("Trip board, day two", "#fff3e0"))
        draws("page", "day two")
        shot("live-2-after", dark)
        device.findObject(By.res(ContentTags.MORE)).click()
        // The menu and the sheet are windows of their own, which the tags don't reach: by their words.
        val history = By.text(app.getString(R.string.artifact_history))
        sees(history, "History")
        shot("menu", dark)
        device.findObject(history).click()
        val rows = By.textStartsWith(app.getString(R.string.artifact_history_version, ""))
        sees(rows, "its versions")
        shot("history", dark)
        val listed = device.findObjects(rows)
        assertEquals(2, listed.size)
        val from = asked.size
        listed.last().click()
        sees(By.res(ArtifactHistoryTags.BANNER), "the older version")
        draws("page", "Trip board", from)
        assertFalse("the older version's own page: ${shown("page", from)}", "day two" in shown("page", from).last())
        shot("older", dark)
    }
    @Test fun aVersionArrivesLight() = live(false)
    @Test fun aVersionArrivesDark() = live(true)

    /** A card's button speaks in the task's conversation, which comes to show it; who only reads has it off. */
    private fun buttonSpeaks(dark: Boolean) {
        val words = "Compare to Q2"
        open("facts", dark)
        sees(text(words), "the reader's card")
        assertFalse("off", device.wait(Until.findObject(By.clickable(true).enabled(true).hasDescendant(text(words))), 1_000) != null)
        device.findObject(text(words)).click()
        shot("button-reader", dark)
        open("stats", dark)
        sees(text(words), "the card")
        device.findObject(text(words)).click()
        sees(By.res(ContentTags.SIDEBAR_COLUMN), "its conversation")
        val end = System.currentTimeMillis() + 15_000
        while (sent.isEmpty() && System.currentTimeMillis() < end) Thread.sleep(50)
        shot("button-sent", dark)
        assertEquals("$sent; asked ${asked.takeLast(25)}", 1, sent.count { "\"text\":\"$words\"" in it })
        assertTrue("to its own task", asked.count { it.endsWith("/send") } == 1 && "POST /v0/agents/stats/send" in asked)
        assertFalse("$asked", asked.any { "stranger" in it })
        nothingOfTheCatalog()
    }
    @Test fun aButtonSpeaksLight() = buttonSpeaks(false)
    @Test fun aButtonSpeaksDark() = buttonSpeaks(true)

    /** The app asked whether [id] is still the person's, heard that it isn't, and let go of it: then its page closes. */
    private fun asksWhy(id: String) {
        comes("the question of $id") { "GET /v0/agents/$id" in asked }
        comes("$id gone from this phone") { id !in session.catalog.value.agents }
    }

    /** A reader's page reads and listens, and is told 403 when it writes; losing the task ends its stream, and the page closes and says so. */
    private fun loses(dark: Boolean, closed: Boolean) {
        saysClosed = closed
        open("board", dark)
        draws("board", "Stream says hello")
        draws("board", "Write answered 403")
        draws("board", "Read again answered 304")
        shot("reader", dark)
        gone += "board"
        val end = System.currentTimeMillis() + 15_000
        while ("board" !in ended && System.currentTimeMillis() < end) Thread.sleep(50)
        assertTrue("the stream ended", "board" in ended)
        shot("lost-1-stream-ended", dark)
        assertTrue("an ended stream closes nothing by itself", device.hasObject(By.res(ContentTags.SIDEBAR)))
        if (closed) tell("task.left", """{"membership":{"taskId":"task-board","orderKey":"1"}}""") else tell("policies.changed", "{}")
        asksWhy("board")
        sees(text("no longer available"), "why it closed")
        shot("lost-2-closed", dark)
        // The alert is a window of its own: what is under it is found once it is gone.
        device.findObject(By.text(app.getString(R.string.common_ok))).click()
        sees(By.text("home"), "the page before")
        assertFalse(device.hasObject(text("Team board")))
        nothingOfTheCatalog()
    }
    @Test fun losingItWithALastWordLight() = loses(false, closed = true)
    @Test fun losingItWithNoneDark() = loses(true, closed = false)

    private fun bounds(tag: String) = device.wait(Until.findObject(By.res(tag)), 30_000)?.visibleBounds ?: throw AssertionError("never came: $tag")

    /** In the app's window, a card's button with its conversation already [beside] it, where nothing moves, or shut, where it comes. Said once either way. */
    private fun buttonInTheShell(beside: Boolean) {
        val words = "Compare to Q2"
        open("stats", dark = false, shell = true)
        sees(text(words), "the card")
        if (beside) {
            device.findObject(By.res(ContentTags.SIDEBAR)).click()
            sees(By.res(ContentTags.SIDEBAR_COLUMN), "its conversation")
            assumeTrue("both have room", device.wait(Until.hasObject(text(words)), 3_000) == true && device.hasObject(By.res(ContentTags.SIDEBAR)))
            device.waitForIdle()
        }
        val tags = listOf(ContentTags.SIDEBAR, ContentTags.SIDEBAR_COLUMN)
        val before = if (beside) tags.map(::bounds) else null
        device.findObject(text(words)).click()
        val said = By.res(ContentTags.SIDEBAR_COLUMN).hasDescendant(text(words))
        sees(said, "the words in the conversation")
        shot(if (beside) "shell-button-beside" else "shell-button-shut", false)
        if (before != null) assertEquals("nothing moves", before, tags.map(::bounds))
        assertEquals("said once", 1, device.findObject(By.res(ContentTags.SIDEBAR_COLUMN)).findObjects(text(words)).size)
        assertEquals("sent once", 1, sent.size)
        assertEquals("to its own task", 1, asked.count { it == "POST /v0/agents/stats/send" })
    }
    @Test fun inTheShellAButtonSpeaksBesideItsChat() = buttonInTheShell(beside = true)
    @Test fun inTheShellAButtonBringsItsChat() = buttonInTheShell(beside = false)

    /** In the app's window, a task lost with its page and its conversation both open: both go, once, and home is as it was. */
    private fun losesBoth(dark: Boolean) {
        open("board", dark, shell = true)
        draws("board", "Stream says hello")
        device.findObject(By.res(ContentTags.SIDEBAR)).click()
        sees(By.res(ContentTags.SIDEBAR_COLUMN), "its conversation")
        shot("shell-lost-1-both", dark)
        gone += "board"
        tell("policies.changed", "{}")
        asksWhy("board")
        sees(text("no longer available"), "why it closed")
        shot("shell-lost-2-closed", dark)
        device.findObject(By.text(app.getString(R.string.common_ok))).click()
        sees(By.text("home"), "the page before")
        for (tag in listOf(ContentTags.SIDEBAR_COLUMN, ContentTags.SIDEBAR, ContentTags.DIVIDER)) assertFalse(tag, device.hasObject(By.res(tag)))
        assertFalse(device.hasObject(text("Team board")) || device.hasObject(text("no longer available")))
        shot("shell-lost-3-home", dark)
    }
    @Test fun inTheShellLosingItClosesBothLight() = losesBoth(false)
    @Test fun inTheShellLosingItClosesBothDark() = losesBoth(true)

    private fun unknown(dark: Boolean) {
        open("hologram", dark)
        sees(text("something we can keep"), "its conversation")
        assertTrue("no page of its own", device.wait(Until.gone(By.res(ContentTags.SIDEBAR)), 10_000))
        shot("unknown-type", dark)
        assertTrue(asked.any { "/v0/task-artifacts/hologram" in it })
    }
    @Test fun anUnknownTypeIsAPlainTaskLight() = unknown(false)
    @Test fun anUnknownTypeIsAPlainTaskDark() = unknown(true)

    private companion object {
        const val PLAIN = "trip"
        /** Before what a web page says it shows. */
        const val SHOWN = "shown: "
        /** Those the person only reads, and those whose conversation is a real one. */
        val READ = setOf("facts", "board")
        val TALKS = setOf("facts", "stats")
        val TITLES = linkedMapOf("page" to "Lisbon trip", "game" to "Paddle", "notes" to "Launch plan", "stats" to "This week", "sunset" to "Sunset", "report" to "Quarterly report",
            "facts" to "Third quarter", "board" to "Team board", "clip" to "Demo clip", "series" to "Dusk to night", "hologram" to "Hologram", PLAIN to "Pack for Lisbon")
    }
}
