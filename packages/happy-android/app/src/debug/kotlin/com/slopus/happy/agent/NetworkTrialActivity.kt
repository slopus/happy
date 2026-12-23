package com.slopus.happy.agent

import android.app.Activity
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.util.Log
import com.slopus.happy.auth.AndroidKeyStoreKeys
import com.slopus.happy.auth.ExpoSecureStore
import com.slopus.happy.connection.*
import com.slopus.happy.ui.conversation.makeConversation
import java.io.File
import java.security.KeyStore
import java.security.cert.CertificateFactory
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLSocketFactory
import javax.net.ssl.TrustManagerFactory
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import okhttp3.OkHttpClient
import okhttp3.Request

/** Debug only. Synthetic state in disposable preferences, one explicit loopback trust root. */
class NetworkTrialActivity : Activity() {
    private val job = SupervisorJob()
    private val workers = CoroutineScope(job + Dispatchers.IO)
    private fun tick() = SystemClock.elapsedRealtime()
    private fun log(text: String) { Log.i("HappyNetTrial", "${tick()} $text") }
    override fun onDestroy() { job.cancel(); super.onDestroy() }
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        val trials = intent.getStringExtra("trials").orEmpty()
        // Run alone, once per launch. No loopback trust, account setup or other public probes.
        if (trials == "quic") {
            if (savedInstanceState == null) workers.launch {
                log("start")
                if (Build.VERSION.SDK_INT >= 34) QuicTrial.run(applicationContext, ::log)
                else log("quic unsupported")
                log("complete")
            }
            return
        }
        val anchor = intent.getStringExtra("anchor").orEmpty()
        workers.launch {
            log("start")
            supervisorScope {
                for (arg in trials.split(',')) launch {
                    val args = arg.split(':')
                    val name = args[0].takeIf { it.matches(Regex("[a-zA-Z0-9]{1,24}")) } ?: return@launch
                    try {
                        if (name == "public") publicChecks() else {
                            val port = args[1].toInt().also { require(it in 1024..65535) }
                            local(name, port, args[2].toLong().coerceIn(4, 100), loopbackTrust(anchor))
                        }
                    } catch (e: Exception) { log("$name error=${e.javaClass.simpleName} at=${e.stackTrace.firstOrNull()?.lineNumber}") }
                }
            }
            log("complete")
        }
    }

    private fun loopbackTrust(anchor: String): SSLSocketFactory {
        val pem = android.util.Base64.decode(anchor, android.util.Base64.URL_SAFE)
        val cert = CertificateFactory.getInstance("X.509").generateCertificate(pem.inputStream())
        val local = KeyStore.getInstance(KeyStore.getDefaultType()).apply { load(null, null); setCertificateEntry("trial", cert) }
        val tm = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm()).apply { init(local) }
        return SSLContext.getInstance("TLS").apply { init(null, tm.trustManagers, null) }.socketFactory
    }

    private suspend fun local(name: String, port: Int, seconds: Long, factory: SSLSocketFactory) = coroutineScope {
        val trial = "net-$name-${tick()}"
        val disk = File(cacheDir, "$trial/catalog.json")
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val active = MutableStateFlow(true)
        val target = AgentOrigin.parse("https://127.0.0.1:$port")
        fun transport(): Transport {
            val base = HttpsTransport(target, socketFactory = factory)
            return object : Transport by base {
                override suspend fun stream(path: String, credential: String, headers: Map<String, String>, silenceMillis: Long): TransportStream {
                    log("$name open resume=${headers.containsKey("Last-Event-ID")} deadline=$silenceMillis")
                    val t = tick()
                    return base.stream(path, credential, headers, silenceMillis).also { log("$name head status=${it.status} ms=${tick()-t}") }
                }
                override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                    val label = when {
                        path == "/v0/bootstrap/desktop" -> "home"
                        path.endsWith("/send") -> "send"
                        path.startsWith("/v0/agents/") && path.endsWith("/bootstrap") -> "chat"
                        path.startsWith("/v0/agents/") && path.substringBefore('?').endsWith("/messages") -> "messages"
                        else -> "other"
                    }
                    val t = tick()
                    if (label != "other") log("$name ask $label")
                    suspend fun requestBase() = base.request(method, path, credential, body, headers, category)
                    val response = if (label == "send") {
                        try {
                            requestBase()
                        } catch (e: Exception) {
                            val type = (e as? AgentConnectionException)?.reason?.name ?: "-"
                            log("$name failed send class=${e.javaClass.simpleName} type=$type ms=${tick()-t}")
                            throw e
                        }
                    } else requestBase()
                    if (label != "other") log("$name answer $label status=${response.status} ms=${tick()-t}")
                    return response
                }
            }
        }
        val connections = AgentConnections(ExpoSecureStore(getSharedPreferences("$trial-store", MODE_PRIVATE), AndroidKeyStoreKeys(), keychainService = "net-trial"),
            getSharedPreferences("$trial-reg", MODE_PRIVATE), makeTransport = { transport() })
        val origin = AgentOrigin.parse("https://acme.happy-clusters.com")
        val credential = OAuthCredential("jwt", "happy", origin.value + "/refresh", "fixture", origin.value, userId = "u1")
        val id = connections.addServer(origin, credential, AccessToken("fixture", null), fallbackName = "acme").id
        log("$name begin")
        val session = AgentSession(id, connections, disk, active, scope, { transport() }, random = kotlin.random.Random(831),
            openChat = { if (name.startsWith("sendVisible")) "at" else null })
        val chat = if (name.startsWith("send")) session.makeConversation("at", null) else null
        var connected = false
        var sent = 0
        val watch = launch {
            session.phase.collect { phase ->
                log("$name phase=$phase")
                if (phase == SyncPhase.Verified) connected = true
                if (phase == SyncPhase.Offline && connected) {
                    connected = false
                    if (chat != null) {
                        val n = ++sent
                        log("$name queue $n")
                        launch {
                            if (chat.submit("synthetic-$n", emptyList(), emptyList())) {
                                val box = requireNotNull(session.cloudOutbox)
                                log("$name committed $n")
                                box.pending.first { rows -> rows.none { it.text == "synthetic-$n" } }
                                log("$name ack $n")
                            } else log("$name commit-failed $n")
                        }
                    }
                }
            }
        }
        val controls = launch {
            session.phase.first { it == SyncPhase.Verified }
            if (chat != null) {
                chat.start()
                chat.state.first { it.synced }
                log("$name chat-synced")
            }
            if (name == "move" || name == "switch") {
                delay(2500)
                if (name == "move") { log("$name change"); session.networkMoved() }
                else {
                    log("$name background"); session.backgrounded(); active.value = false
                    delay(1000); log("$name foreground"); session.foregrounded(); active.value = true
                }
            }
        }
        try { delay(seconds * 1000) } finally {
            log("$name end pending=${session.cloudOutbox?.pending?.value?.size}")
            watch.cancelAndJoin(); controls.cancelAndJoin(); chat?.close(); session.close(); scope.cancel()
            disk.parentFile?.deleteRecursively()
            deleteSharedPreferences("$trial-store"); deleteSharedPreferences("$trial-reg")
        }
    }

    private suspend fun publicChecks() {
        fun protocol(body: String) = body.lineSequence().firstOrNull { it in listOf("http=http/1.1", "http=http/2", "http=http/3") } ?: "-"
        val host = "admin.happy-clusters.com"
        val direct = HttpsTransport(AgentOrigin.parse("https://$host"))
        repeat(4) { i ->
            val t = tick()
            val s = direct.socket()
            try {
                val tls = tick() - t
                for (path in listOf("/cdn-cgi/trace", if (i % 2 == 0) "/readyz" else "/livez", "/cdn-cgi/trace")) {
                    val start = tick()
                    s.write("GET $path HTTP/1.1\r\nHost: $host\r\nAccept: */*\r\n\r\n".toByteArray())
                    val parser = HttpResponseParser()
                    while (true) {
                        val bytes = s.read()
                        val response = parser.append(bytes, eof = bytes.isEmpty())
                        if (response != null) {
                            log("public raw pair=$i route=$path connect=$tls ms=${tick()-start} status=${response.status} ${protocol(response.body.decodeToString())}")
                            break
                        }
                        if (bytes.isEmpty()) break
                    }
                }
            } finally { s.close() }
            delay(350)
        }
        direct.close()
        val http = OkHttpClient.Builder().followRedirects(false).followSslRedirects(false).build()
        for (label in listOf("admin", "api")) repeat(4) { i ->
            val t = tick()
            val request = Request.Builder().url("https://$label.happy-clusters.com/cdn-cgi/trace").build()
            http.newCall(request).execute().use { response ->
                log("public control host=$label trial=$i status=${response.code} proto=${response.protocol} tls=${response.handshake?.tlsVersion} ${protocol(response.body.string())} ms=${tick()-t}")
            }
            delay(350)
        }
        http.connectionPool.evictAll()
    }
}
