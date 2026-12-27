package com.slopus.happy.ui.live

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.util.Log
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import com.slopus.happy.AppGraph
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.decode
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import com.slopus.happy.connection.AccessToken
import com.slopus.happy.connection.AgentConnectionException
import com.slopus.happy.connection.AgentOrigin
import com.slopus.happy.connection.ByteSource
import com.slopus.happy.connection.HttpResponseParser
import com.slopus.happy.connection.OAuthCredential
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.TailcatHttp
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.connection.TransportStream
import com.slopus.happy.ui.ApartContext
import com.slopus.happy.ui.ApartKeys
import com.slopus.happy.ui.HappyApp
import com.slopus.happy.ui.connect.DeepLinks
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.serialization.json.JsonObject
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import java.io.IOException
import java.net.InetSocketAddress
import java.net.Socket
import java.net.URI
import java.util.concurrent.ConcurrentHashMap
import kotlin.coroutines.resumeWithException

/**
 * Debug builds only: the whole app over a live Happy Cluster on the computer, such as happy-cluster's
 * `scripts/onboarding-gym`, whose API is plain HTTP on a loopback port reached with `adb reverse tcp:<port> tcp:<port>`:
 * `adb shell am start -n com.slopus.happy.dev/com.slopus.happy.ui.live.LiveAppActivity --es live.url http://127.0.0.1:<port>
 * --es live.token <access token>`.
 *
 * It keeps its own accounts and files, apart from the app's, and starts as a new phone, unless `--ez live.keep true` opens
 * what the last run left, as a killed app reopened does: the same device, conversations and queued messages, signed in again
 * with the token given, as the token is never refreshed. `--ez live.drop true` cuts every connection it has open, as a
 * network that changed does. Requests are logged as `LiveApp` by method, path, status, and the client and device they
 * named, never their bodies or token. The plain sockets are this fixture's alone, to a loopback address only; the app's
 * transports stay TLS-only.
 */
class LiveAppActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val shown = MutableStateFlow(graph)
        lifecycleScope.launch {
            val built = graph ?: withContext(Dispatchers.IO) { build(applicationContext, intent) }.also { graph = it }
            shown.value = built
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                built.setForeground(true)
                try {
                    awaitCancellation()
                } finally {
                    built.setForeground(false)
                }
            }
        }
        setContent {
            val app by shown.collectAsState()
            app?.let { HappyApp(it) }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (intent.getBooleanExtra(DROP, false)) transport?.drop() else DeepLinks.offer(intent)
    }

    private companion object {
        const val URL = "live.url"
        const val TOKEN = "live.token"
        const val DROP = "live.drop"
        const val KEEP = "live.keep"
        /** What the app takes the server for: Happy Cloud's servers are recognized by their address. */
        const val ORIGIN = "https://live-fixture.happy-clusters.com"

        @Volatile var graph: AppGraph? = null
        @Volatile var transport: LoopbackHttpTransport? = null

        suspend fun build(context: Context, intent: Intent): AppGraph {
            val url = URI(requireNotNull(intent.getStringExtra(URL)) { "$URL is missing" })
            val token = requireNotNull(intent.getStringExtra(TOKEN)) { "$TOKEN is missing" }
            require(url.scheme == "http" && url.host == "127.0.0.1" && url.port > 0) { "$URL must be http://127.0.0.1:<port>" }
            val live = LoopbackHttpTransport(url.port).also { transport = it }
            val apart = ApartContext(context, "live-app").also { if (!intent.getBooleanExtra(KEEP, false)) it.clear() }
            // The accounts service, and a refresh, which would go to Happy Cloud's own: neither is this server's.
            val http = OkHttpClient.Builder().addInterceptor { throw IOException("The live fixture has only its own server") }.build()
            val graph = AppGraph(apart, "android/live-fixture", "http://127.0.0.1:9", secureStoreKeys = ApartKeys("live-app"), databaseName = null, cloudHttp = http, agentTransport = { live })
            val me = AgentClient(live, token, cloud = true).decode<JsonObject>("GET", "/v0/profile")["profile"].obj?.get("userId").str
            val origin = AgentOrigin.parse(ORIGIN)
            // Refreshed where Happy Cloud's are: the launch signs any other out (CloudAccount.issued).
            val credential = graph.cloudAccount?.serverCredential(origin, "none")?.copy(userId = me)
                ?: OAuthCredential("jwt", "happy", "$ORIGIN/token", "none", origin.value, userId = me)
            graph.open(graph.agentConnections.addServer(origin, credential, AccessToken(token, null), fallbackName = "Live").id)
            return graph
        }
    }
}

/** HTTP/1.1 in clear to a loopback [port], one socket per request. */
internal class LoopbackHttpTransport(private val port: Int) : Transport {
    private val open = ConcurrentHashMap.newKeySet<Socket>()

    /** Ends every request and stream under way, as a lost network does. */
    fun drop() {
        Log.i(TAG, "dropping ${open.size} connections")
        open.forEach(::end)
    }

    private fun end(socket: Socket) {
        open.remove(socket)
        runCatching { socket.close() }
    }

    /** Closing the socket is what ends a blocked read when the caller is cancelled. */
    private suspend fun <T> io(socket: Socket, block: () -> T): T = suspendCancellableCoroutine { continuation ->
        continuation.invokeOnCancellation { end(socket) }
        Dispatchers.IO.dispatch(continuation.context) {
            val result = runCatching(block)
            result.exceptionOrNull()?.let {
                end(socket)
                continuation.resumeWithException(if (it is IOException) AgentConnectionException(AgentConnectionException.Reason.Unavailable).initCause(it) else it)
            } ?: continuation.resumeWith(result)
        }
    }

    private suspend fun connect(silenceMillis: Int, head: ByteArray, body: ByteArray?): Socket {
        val socket = Socket().also(open::add)
        io(socket) {
            socket.connect(InetSocketAddress("127.0.0.1", port), 10_000)
            socket.soTimeout = silenceMillis
            socket.getOutputStream().run { write(head); body?.let(::write); flush() }
        }
        return socket
    }

    private suspend fun read(socket: Socket): ByteArray = io(socket) {
        val buffer = ByteArray(65536)
        val size = socket.getInputStream().read(buffer)
        if (size > 0) buffer.copyOf(size) else ByteArray(0)
    }

    override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
        val route = path.substringBefore('?')
        val device = body?.takeIf { it.size < 65536 }?.decodeToString()?.let(DEVICE::find)?.groupValues?.get(1)
        val from = "client=${headers[AgentClient.CLIENT_ID_HEADER]?.take(8)} device=${device?.take(8)}"
        try {
            val socket = connect(35_000, TailcatHttp.requestHead(method, path, port, credential, body, headers, "127.0.0.1:$port"), body)
            try {
                val parser = HttpResponseParser()
                while (true) {
                    val bytes = read(socket)
                    parser.append(bytes, eof = bytes.isEmpty())?.let {
                        Log.i(TAG, "$method $route ${it.status} $from")
                        return it
                    }
                }
            } finally {
                end(socket)
            }
        } catch (e: AgentConnectionException) {
            Log.i(TAG, "$method $route ${e.reason} $from")
            throw e
        }
    }

    override suspend fun stream(path: String, credential: String, headers: Map<String, String>, silenceMillis: Long): TransportStream {
        val head = TailcatHttp.requestHead("GET", path, port, credential, null, headers + ("Accept" to "text/event-stream"), "127.0.0.1:$port")
        val socket = connect(silenceMillis.coerceIn(1, Int.MAX_VALUE.toLong()).toInt(), head, null)
        Log.i(TAG, "stream opened client=${headers[AgentClient.CLIENT_ID_HEADER]?.take(8)}")
        return TransportStream.open(object : ByteSource {
            override suspend fun read(): ByteArray = this@LoopbackHttpTransport.read(socket)
            override fun close() {
                Log.i(TAG, "stream closed")
                end(socket)
            }
        })
    }

    override suspend fun reset() {
        open.forEach(::end)
    }

    override suspend fun close() {
        reset()
    }

    private companion object {
        const val TAG = "LiveApp"
        val DEVICE = Regex("\"deviceId\":\"([^\"]+)\"")
    }
}
