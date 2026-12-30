package com.slopus.happy.content

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentLinkStatus
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.auth.ExpoSecureStore
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import com.slopus.happy.connection.AccessToken
import com.slopus.happy.connection.AgentConnectionException
import com.slopus.happy.connection.AgentConnections
import com.slopus.happy.connection.AgentOrigin
import com.slopus.happy.connection.ByteSource
import com.slopus.happy.connection.OAuthCredential
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.TailcatHttp
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.connection.TransportStream
import com.slopus.happy.testing.SoftwareKeys
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.junit.Assume.assumeTrue
import java.io.File
import java.net.InetSocketAddress
import java.net.Socket
import java.net.URI
import java.util.concurrent.TimeUnit

/**
 * A person's phone on a real happy-cluster, one that runs on this machine
 * alone (its `scripts/onboarding-gym/start-cluster.sh`, with the `documents`
 * flag on): an [AgentSession], as the app makes one, but over plain
 * loopback HTTP. Skipped unless `HAPPY_LIVE_CLUSTER` names the server
 * (`http://127.0.0.1:<port>`) and `HAPPY_LIVE_TOKENS` two members' access
 * tokens, a comma between. The conversation's test needs its fake model connected
 * (`HAPPY_LIVE_MODEL`); it never reaches a real one.
 */
class LivePhone private constructor(name: String, val token: String, base: URI, private val scope: CoroutineScope) {
    private val context = ApplicationProvider.getApplicationContext<Context>()
    val wire = Loopback(base)
    /** The app is in front; behind, its link stops as the app's does. */
    val front = MutableStateFlow(true)
    val files = File(context.cacheDir, "live-$name-${System.nanoTime()}")
    lateinit var session: AgentSession
    lateinit var me: String
    val contents get() = session.contents!!

    private suspend fun start(name: String): LivePhone {
        val secrets = context.getSharedPreferences("$name-secrets", Context.MODE_PRIVATE)
        val registry = context.getSharedPreferences("$name-registry", Context.MODE_PRIVATE)
        val client = AgentClient(wire, token)
        me = AgentClient.json.parseToJsonElement(client.send("GET", "/v0/profile").text).obj!!["profile"].obj!!["userId"].str!!
        val connections = AgentConnections(ExpoSecureStore(secrets, SoftwareKeys(), keychainService = "$name.keys"), registry, makeTransport = { wire })
        val origin = AgentOrigin.parse("https://acme.happy-clusters.com")
        val id = connections.addServer(origin, OAuthCredential("jwt", "happy", "https://acme.happy-clusters.com/refresh", "none", origin.value, userId = me), AccessToken(token, null), fallbackName = name).id
        session = AgentSession(id, connections, File(files, "catalog.json"), front, scope, { wire })
        eventually("$name's server") { contents.offer.value != null && session.catalog.value.loaded && session.status.value == AgentLinkStatus.Connected }
        return this
    }

    /** What the page of [agentId] shows of its task; null for a conversation, or one this phone doesn't have. */
    fun shown(agentId: String) = (session.contentShownNow(agentId) as? ContentShown.Content)?.task
    fun lost(agentId: String) = contents.lost.value.any { it.agentId == agentId } && agentId !in session.catalog.value.agents
    /** Whether anything this phone keeps on disk holds [words]. */
    fun keeps(words: String) = keeping(words).isNotEmpty()
    /** The files that hold any of [words], by name. */
    fun keeping(vararg words: String): List<String> = files.walk().filter { it.isFile }.mapNotNull { file ->
        // One may go as it is read.
        val text = runCatching { file.readBytes().toString(Charsets.ISO_8859_1) }.getOrDefault("")
        words.filter { it in text }.takeIf { it.isNotEmpty() }?.let { "${file.relativeTo(files)}: $it" }
    }.toList()

    val client get() = AgentClient(wire, token)

    /** [base] over HTTP/1.1, while not [offline]. */
    class Loopback(private val base: URI) : Transport {
        /** Every request answered, `METHOD path status`, and every stream. */
        val asked = java.util.concurrent.CopyOnWriteArrayList<String>()
        @Volatile var offline = false
            set(value) {
                field = value
                if (value) synchronized(streams) { streams.forEach { runCatching { it.close() } }; streams.clear() }
            }
        private val streams = ArrayList<Socket>()
        /** An event stream is open. */
        val linked get() = synchronized(streams) { streams.any { !it.isClosed } }
        private val http = OkHttpClient.Builder().readTimeout(30, TimeUnit.SECONDS).build()

        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse = withContext(Dispatchers.IO) {
            if (offline) throw AgentConnectionException(AgentConnectionException.Reason.Unavailable)
            val sent = body?.toRequestBody((headers["Content-Type"] ?: "application/json").toMediaType()) ?: if (method == "GET") null else ByteArray(0).toRequestBody()
            val request = Request.Builder().url("$base$path").header("Authorization", "Bearer $credential").method(method, sent)
            headers.forEach { (name, value) -> request.header(name, value) }
            http.newCall(request.build()).execute().use { answer ->
                asked += "$method $path ${answer.code}"
                TransportResponse(answer.code, answer.headers.toMap().mapKeys { it.key.lowercase() }, answer.body.bytes())
            }
        }

        override suspend fun stream(path: String, credential: String, headers: Map<String, String>, silenceMillis: Long): TransportStream = withContext(Dispatchers.IO) {
            if (offline) throw AgentConnectionException(AgentConnectionException.Reason.Unavailable)
            val socket = Socket().apply { connect(InetSocketAddress(base.host, base.port), 5_000) }
            synchronized(streams) { streams += socket }
            socket.getOutputStream().write(TailcatHttp.requestHead("GET", path, base.port, credential, null, headers, base.authority))
            asked += "STREAM $path"
            TransportStream.open(object : ByteSource {
                private val buffer = ByteArray(65536)
                override suspend fun read(): ByteArray = withContext(Dispatchers.IO) {
                    val count = try { socket.getInputStream().read(buffer) } catch (_: java.io.IOException) { -1 }
                    if (count < 0) ByteArray(0) else buffer.copyOf(count)
                }
                override fun close() = socket.close()
            }).also { asked += "stream ${it.status}" }
        }

        // Signing in and the session share it, and each lets go of it in its turn.
        override suspend fun close() {}
    }

    companion object {
        /** The server is one test's at a time: another's, in a JVM beside this one, are the same two people, who would open its empty draft or hear of its tasks. */
        private suspend fun alone(scope: CoroutineScope) {
            val file = java.io.RandomAccessFile(File("build", "live-server.lock").also { it.absoluteFile.parentFile?.mkdirs() }, "rw")
            var lock: java.nio.channels.FileLock? = null
            // Held in this JVM is not waited for but refused: the last test's phones are still going.
            while (lock == null) lock = try { file.channel.tryLock() } catch (_: java.nio.channels.OverlappingFileLockException) { null } ?: run { delay(20); null }
            scope.coroutineContext[kotlinx.coroutines.Job]!!.invokeOnCompletion { lock.release(); file.close() }
        }

        /** [word] as no other test has it, to look for what is left of this one's alone. */
        fun only(word: String) = word + System.nanoTime().toString(36)

        /** Two members', connected; the test is skipped where there is no server. It has the server to itself until [scope] ends. */
        suspend fun two(scope: CoroutineScope): Pair<LivePhone, LivePhone> {
            val base = System.getenv("HAPPY_LIVE_CLUSTER")
            val tokens = System.getenv("HAPPY_LIVE_TOKENS")?.split(",").orEmpty()
            assumeTrue("no local server", base != null && tokens.size == 2)
            val uri = URI(base!!)
            require(uri.host == "127.0.0.1") { "a server on this machine alone" }
            withContext(Dispatchers.IO) { alone(scope) }
            return LivePhone("ann", tokens[0], uri, scope).start("ann") to LivePhone("bob", tokens[1], uri, scope).start("bob")
        }

        suspend fun eventually(what: String, seen: () -> String = { "" }, check: suspend () -> Boolean) {
            val end = System.currentTimeMillis() + 20_000
            while (System.currentTimeMillis() < end) {
                // The test holds the main thread, where some of the session's own work waits for it.
                org.robolectric.shadows.ShadowLooper.idleMainLooper()
                if (check()) return
                delay(25)
            }
            throw AssertionError("never came: $what; ${seen()}")
        }
    }
}
