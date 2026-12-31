package com.slopus.happy.ui.artifacts

import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentCatalog
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.agent.IntentOverlay
import com.slopus.happy.agent.string
import com.slopus.happy.artifacts.ArtifactClient
import com.slopus.happy.artifacts.ArtifactGoneException
import com.slopus.happy.artifacts.ArtifactRef
import com.slopus.happy.artifacts.ArtifactSource
import com.slopus.happy.browser.BrowserPolicy
import com.slopus.happy.browser.BrowserProxy
import com.slopus.happy.browser.LocalSocket
import com.slopus.happy.chat.num
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportSocket
import com.slopus.happy.content.ContentKind
import com.slopus.happy.content.ContentTask
import com.slopus.happy.genui.ActionOutcome
import com.slopus.happy.genui.GenUiActionResult
import com.slopus.happy.genui.GenUiCard
import com.slopus.happy.ui.genui.ClusterOwner
import com.slopus.happy.ui.genui.GenUiSecretApi
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import okhttp3.Credentials
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread

/** What a real happy-cluster says of tasks that hold artifacts ([RealServer]), read by the app as it reads it from one. */
@RunWith(AndroidJUnit4::class)
class RealServerTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    @get:org.junit.Rule val limit: org.junit.rules.Timeout = org.junit.rules.Timeout.seconds(60)

    @After fun tearDown() = scope.cancel()

    private suspend fun eventually(check: suspend () -> Boolean) = withTimeout(15_000) { while (!check()) delay(5) }
    private fun client(wire: Transport) = AgentClient(wire, "t", cloud = true)
    private fun idOf(type: String) = RealServer.answer("artifact-$type.json").json!!["artifact"].obj!!["id"].str!!

    private fun loader(wire: Transport, id: String, version: Int? = null) = ArtifactLoader(
        ArtifactClient(client(wire)), client(wire), scope, ArtifactRef(id, version ?: 1, "", "", followsLatest = version == null, pinned = version != null),
        sizeWait = 100, source = ArtifactSource.Task(id),
    )

    @Test fun everyTypeOpensOnItsLatestVersion() = runBlocking {
        for (type in TYPES) {
            val wire = RealServer.Wire("artifact-$type.json", "version-latest-$type.json", "file.json", "file-gen_ui-render.json")
            val id = idOf(type)
            val loader = loader(wire, id)
            loader.open()
            val number = if (type == "image_series") 1 else 2
            assertEquals(type, number, loader.shown.value!!.number)
            assertEquals(type, number, loader.latest.value)
            assertEquals(type, "1.${number - 1}", loader.shown.value!!.label)
            assertNull(type, loader.shown.value!!.liveUrl)
            when (val ui = loader.state.value) {
                is ArtifactUi.Page -> assertEquals("html", type)
                is ArtifactUi.Document -> {
                    assertEquals("markdown", type)
                    assertEquals("# Launch plan\n\nVersion two.\n\n- Shipped\n", ui.text)
                }
                is ArtifactUi.GenUi -> {
                    assertEquals("gen_ui", type)
                    assertEquals("Launch card 2", ui.document.fallback)
                    assertTrue("ask" in ui.document.elements && "add" in ui.document.elements)
                    assertEquals("the task's, though another's agent wrote it", id, ui.origin)
                    assertNotEquals(id, loader.shown.value!!.origin)
                }
                is ArtifactUi.Gallery -> {
                    assertTrue(type, type == "image" || type == "image_series")
                    assertEquals(type, 1, ui.items.size)
                    assertTrue(type, loader.shown.value!!.entry!!.let { it.preview && it.thumbhash != null && it.isVisual })
                }
                is ArtifactUi.Openable -> {
                    assertEquals("document", type)
                    assertEquals("report.pdf", ui.file.path)
                }
                else -> error("$type: $ui")
            }
            loader.close()
        }
    }

    /** History lists each as it reads by itself, and an older one stays what it was. */
    @Test fun historyHasEveryVersion() = runBlocking {
        for (type in TYPES) {
            val source = ArtifactSource.Task(idOf(type))
            val older = if (type == "image_series") emptyArray() else arrayOf("version-1-$type.json")
            val files = ArtifactClient(client(RealServer.Wire("versions-$type.json", "version-latest-$type.json", *older)))
            val (versions, next) = files.versions(source)
            assertNull(type, next)
            assertEquals(type, if (older.isEmpty()) listOf("1.0") else listOf("1.1", "1.0"), versions.map { it.label })
            assertEquals(type, versions.first(), files.version(source, null))
            if (older.isNotEmpty()) assertEquals(type, versions.last(), files.version(source, 1))
            for (version in versions) {
                assertTrue(type, version.createdAt > 1_700_000_000_000 && version.byAgent && version.title.isNotEmpty())
                assertEquals(type, version.entry, version.files.single())
            }
        }
        val writers = ArtifactClient(client(RealServer.Wire("versions-gen_ui.json"))).versions(ArtifactSource.Task(idOf("gen_ui"))).first.map { it.origin }
        assertEquals("another task's agent, then its own", listOf(false, true), writers.map { it == idOf("gen_ui") })
    }

    @Test fun aNewVersionsEventBringsIt() = runBlocking {
        val id = idOf("html")
        val wire = RealServer.Wire("artifact-html.json")
        wire.put("version-1-html.json", "/v0/task-artifacts/$id/versions/latest")
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 4)
        val artifact = TaskArtifact(id, events, scope) { loader(wire, id) }
        eventually { events.subscriptionCount.value > 0 }
        scope.launch { artifact.follow() }
        eventually { artifact.shown.value.latest.value == 1 && artifact.shown.value.settled }
        wire.put("version-latest-html.json")
        events.emit(RealServer.event("taskArtifact.updated.json"))
        eventually { artifact.shown.value.latest.value == 2 && artifact.shown.value.state.value is ArtifactUi.Page }
        artifact.close()
    }

    /** One they may only read opens like any; one that isn't theirs, a server without it and the catalog's route have none. */
    @Test fun refusalsAreReadForWhatTheyAre() = runBlocking {
        val reader = RealServer.Wire("403-artifact-can-still-be-read.json", "version-latest-html.json")
        loader(reader, idOf("html")).also { it.open() }.let { assertTrue(it.state.value is ArtifactUi.Page) }

        for (name in listOf("404-not-a-reader.json", "flag-off-route-404.json")) {
            val id = RealServer.answer(name).path.substringAfterLast('/')
            val gone = AtomicInteger()
            val wire = RealServer.Wire(name)
            val artifact = TaskArtifact(id, MutableSharedFlow(), scope, gone = { gone.incrementAndGet() }) { loader(wire, id) }
            scope.launch { artifact.follow() }
            eventually { gone.get() == 1 }
            assertEquals("$name: not that it was deleted, which nobody said", ArtifactUi.Message(deleted = false), artifact.shown.value.state.value)
        }
        val catalog = ArtifactSource.Catalog(idOf("html"))
        assertTrue(runCatching { ArtifactClient(client(RealServer.Wire("404-catalog-route.json"))).version(catalog, null) }.exceptionOrNull() is ArtifactGoneException)
    }

    // The task.

    private fun task(name: String) = RealServer.answer(name).json!!
    private fun catalog(answer: JsonObject) = AgentCatalog(loaded = true, userId = answer["task"].obj!!.string("ownerUserId")).withTaskRead(answer["task"].obj!!.string("id")!!, answer)
    private fun content(catalog: AgentCatalog, agentId: String) = ContentTask.of(catalog, agentId, IntentOverlay(), emptySet(), mayWrite = true)

    @Test fun aTaskSaysWhatItHoldsWhileTheFlagIsOn() {
        val on = task("task-with-about.json")
        val id = on["task"].obj!!["agent"].obj!!.string("id")!!
        val content = content(catalog(on), id)!!
        assertEquals(ContentKind.Artifact, content.kind)
        assertEquals("Status page", content.title)
        assertTrue(content.writes && !content.private && !content.draft)
        assertNotNull("its agent reads too", catalog(on).agent(id))
        assertEquals(mapOf(id to ContentKind.Artifact), catalog(on).contents())

        val off = task("flag-off-task.json")
        val plain = off["task"].obj!!["agent"].obj!!.string("id")!!
        assertNotNull(catalog(off).agent(plain))
        assertNull(content(catalog(off), plain))
    }

    /** The two events of a plain task becoming one follow on what the phone has, either first, with nothing to read again. */
    @Test fun aPlainTaskBecomesOne() {
        val events = listOf("task.updated-becoming-an-artifact.json", "agent.updated-becoming-an-artifact.json").map(RealServer::event)
        val before = task("task-with-about.json").let { answer ->
            fun JsonObject.at(version: String) = JsonObject(this - "about" + ("version" to JsonPrimitive(version)))
            val task = answer["task"].obj!!
            val agent = task["agent"].obj!!.at(events[1].data.string("previousVersion")!!)
            JsonObject(answer + ("task" to JsonObject(task.at(events[0].data.string("previousVersion")!!) + ("agent" to agent))))
        }
        val id = events[1].agentId!!
        assertNull(content(catalog(before), id))
        for (order in listOf(events, events.reversed())) {
            var now = catalog(before)
            for (event in order) {
                val applied = now.apply(event, cloud = true)
                assertEquals(event.type, emptyList<AgentCatalog.Stale>(), applied.stale)
                now = applied.catalog
                assertEquals("after ${event.type}", ContentKind.Artifact, now.contentOf(id))
            }
            assertEquals("Status page", content(now, id)!!.title)
            assertEquals(events.map { it.data.string("version") }, listOf(now.taskOf(id)!!.string("version"), now.agents.getValue(id).string("version")))
        }
        val told = RealServer.event("taskArtifact.updated.json")
        assertTrue("a new version says nothing of the task", catalog(before).apply(told, cloud = true).stale.isEmpty())
    }

    // Its buttons.

    /** A secret saved from its card: sent as the server took it, and its answer read. */
    @Test fun aSecretsAnswerIsRead() = runBlocking {
        val said = RealServer.answer("action-cluster-secret.json")
        val wire = RealServer.Wire("action-cluster-secret.json")
        val sent = said.asked!!
        val card = GenUiCard.Version(ArtifactSource.Task(idOf("gen_ui")), 2)
        val saved = GenUiSecretApi(client(wire)).saveCluster(card, sent["element"].str!!, sent["id"].str!!, sent["secret"].obj!!, sent["messageId"].str)
        assertEquals("POST ${said.path}", wire.asked.single())
        assertEquals(sent, wire.bodies.single())
        val secret = said.json!!["secretId"].str
        assertEquals(secret, saved.secretId)
        assertEquals(secret, saved.secret!!.id)
        assertEquals("Example API" to ClusterOwner.Team, saved.secret.name to saved.secret.ownedBy)
        assertEquals(listOf("Authorization" to "Bearer "), saved.secret.headers)
        assertEquals(
            GenUiActionResult(card, "add", GenUiActionResult.CLUSTER_SECRET, "Example API", said.json["action"].obj!!["at"].num!!.toLong(), sent["messageId"].str, ActionOutcome.Success(secret)),
            saved.action,
        )
    }

    // What its pages ask, which the app carries and doesn't read.

    @Test fun pagesGetTheServersAnswersAsTheyAre() {
        val server = ServerSocket(0, 50, InetAddress.getLoopbackAddress())
        val answers = PAGES.map { it to RealServer.answer(it) }
        val streams = listOf("kv", "topics", "memory").associate { "/api/v1/$it/events" to RealServer.text("page-stream-$it.txt").substringBefore("(the stream ended)") }
        var now: RealServer.Answer? = null
        val heads = java.util.concurrent.CopyOnWriteArrayList<String>()
        thread(isDaemon = true) {
            while (true) {
                val socket = runCatching { server.accept() }.getOrNull() ?: return@thread
                thread(isDaemon = true) { runCatching { serve(socket, heads, streams) { now!! } }; runCatching { socket.close() } }
            }
        }
        val transport = object : Transport by RealServer.Wire() {
            override suspend fun socket(): TransportSocket = LocalSocket(Socket(InetAddress.getLoopbackAddress(), server.localPort))
        }
        val proxy = BrowserProxy(scope)
        try {
            val origin = "http://arealtest.happy-artifact.invalid"
            for ((name, answer) in answers) {
                now = answer
                val source = ArtifactSource.Task(answer.path.removePrefix("/v0/task-artifacts/").substringBefore('/'))
                val page = proxy.open(BrowserProxy.Scope.Artifact(client(transport), source, 2, BrowserPolicy.Authority.of(origin)!!, network = null), webView = false)
                val http = OkHttpClient.Builder().proxy(Proxy(Proxy.Type.HTTP, InetSocketAddress(BrowserProxy.LOOPBACK, proxy.port)))
                    .proxyAuthenticator { _, response -> response.request.newBuilder().header("Proxy-Authorization", Credentials.basic(page.username, page.password)).build() }.build()
                val path = answer.path.removePrefix(source.route).removePrefix("/versions/2/files")
                val body = answer.asked?.toString()?.toByteArray()?.toRequestBody() ?: if (answer.method == "GET" || answer.method == "DELETE") null else ByteArray(0).toRequestBody()
                val request = Request.Builder().url(origin + path).method(answer.method, body)
                if (answer.status == 304) request.header("If-None-Match", answer.headers.getValue("etag"))
                http.newCall(request.build()).execute().use { got ->
                    assertEquals(name, answer.status, got.code)
                    assertEquals(name, answer.body.decodeToString(), got.body.string())
                    for (header in listOf("content-type", "etag", "cache-control", "x-content-type-options", "content-disposition")) assertEquals("$name $header", answer.headers[header], got.header(header))
                    assertTrue("$name: its own origin", "allow-same-origin" in got.header("content-security-policy")!!.split(' '))
                }
                assertTrue(name, heads.last().startsWith("${answer.method} ${answer.path} HTTP/1.1"))
                if (name == PAGES.first()) for ((stream, frames) in streams) http.newCall(Request.Builder().url(origin + stream).build()).execute().use { got ->
                    assertEquals(stream, "text/event-stream", got.header("content-type"))
                    assertEquals(stream, frames, got.body.string())
                }
                page.close()
            }
        } finally {
            proxy.shutdown()
            server.close()
        }
    }

    private fun serve(socket: Socket, heads: MutableList<String>, streams: Map<String, String>, now: () -> RealServer.Answer) {
        val input = socket.getInputStream()
        while (true) {
            val head = StringBuilder()
            while (!head.endsWith("\r\n\r\n")) head.append(input.read().also { if (it < 0) return }.toChar())
            heads += head.toString()
            input.readNBytes(Regex("(?i)content-length: (\\d+)").find(head)?.groupValues?.get(1)?.toInt() ?: 0)
            val stream = streams.entries.firstOrNull { "${it.key} HTTP" in head }?.value
            val out = socket.getOutputStream()
            if (stream != null) {
                out.write("HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ntransfer-encoding: chunked\r\n\r\n".toByteArray())
                for (frame in stream.split("(?<=\n\n)".toRegex()).filter { it.isNotEmpty() }) out.write("${frame.toByteArray().size.toString(16)}\r\n$frame\r\n".toByteArray())
                out.write("0\r\n\r\n".toByteArray())
            } else now().let { answer ->
                // A body kept as JSON is not laid out as it came.
                val headers = answer.headers - "content-length" + if (answer.status == 304) emptyMap() else mapOf("content-length" to "${answer.body.size}")
                out.write(("HTTP/1.1 ${answer.status} It\r\n" + headers.entries.joinToString("") { "${it.key}: ${it.value}\r\n" } + "\r\n").toByteArray() + answer.body)
            }
            out.flush()
        }
    }

    private companion object {
        val TYPES = listOf("html", "markdown", "gen_ui", "image", "image_series", "document")
        val PAGES = listOf(
            "page-kv-get", "page-kv-list", "page-kv-changes", "page-kv-put", "page-kv-delete", "page-topics-publish", "page-me", "page-users", "page-debug-log",
            "page-memory-access", "page-memory-classes", "page-memory-entities", "page-memory-records", "page-tools", "page-tools-call-undeclared",
            "page-chat", "page-chat-messages", "page-client-js", "page-style-css", "403-kv-put", "403-debug-log", "403-topics-publish", "file", "file-304",
        ).map { "$it.json" }
    }
}
