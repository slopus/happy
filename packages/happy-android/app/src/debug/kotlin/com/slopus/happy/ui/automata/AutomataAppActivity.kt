package com.slopus.happy.ui.automata

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.content.SharedPreferences
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.core.app.NotificationCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.auth.AndroidKeyStoreKeys
import com.slopus.happy.auth.SecureStoreKeys
import com.slopus.happy.connection.AccessToken
import com.slopus.happy.connection.AgentOrigin
import com.slopus.happy.connection.OAuthCredential
import com.slopus.happy.push.CloudPushNotification
import com.slopus.happy.push.cloudPushTapIntent
import com.slopus.happy.ui.HappyApp
import com.slopus.happy.ui.clienttools.ClientToolsAppServer
import com.slopus.happy.ui.connect.DeepLinks
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import java.io.File
import java.io.IOException

/**
 * The whole app, signed in to a Happy Cloud server in memory ([AutomataAppServer]), to open an automaton from every
 * place that leads to one. It keeps its own accounts and files, apart from the app's, and nothing reaches the network.
 *
 * `--ez app.fresh true` starts signed in anew; without it, a start has what the last one kept. `--ez app.offline true`,
 * `--ez app.automataFail true` and `--el app.automataAfter <ms>` are the server's. `--es app.notify <agentId>` posts
 * the notification a push would, whose tap comes back here. A `happy://` VIEW intent opens as a link.
 *
 * `--es app.tool <name>` with `--es app.arguments <json>` and `--ez app.attended false` has its task's agent call one of the
 * app's client tools ([ClientToolsAppServer]); what the app answers is logged as `ClientToolsFixture`.
 */
class AutomataAppActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val shown = MutableStateFlow(graph)
        settings(intent)
        lifecycleScope.launch {
            val built = graph ?: withContext(Dispatchers.IO) { build(applicationContext, intent.getBooleanExtra(FRESH, false)) }.also { graph = it }
            shown.value = built
            if (savedInstanceState == null) take(intent)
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
        settings(intent)
        take(intent)
    }

    private fun settings(intent: Intent) {
        if (intent.hasExtra(OFFLINE)) server.offline = intent.getBooleanExtra(OFFLINE, false)
        if (intent.hasExtra(FAIL)) server.automataFail = intent.getBooleanExtra(FAIL, false)
        if (intent.hasExtra(AFTER)) server.automataAfter = intent.getLongExtra(AFTER, 0)
    }

    private fun take(intent: Intent) {
        intent.getStringExtra(TOOL)?.let { tool ->
            tools.call(AutomataAppServer.TASK_AGENT, tool, intent.getStringExtra(ARGUMENTS) ?: "{}", intent.getBooleanExtra(ATTENDED, true))
            return
        }
        intent.getStringExtra(NOTIFY)?.let(::notify) ?: DeepLinks.offer(intent)
    }

    /** A push's own tap intent ([cloudPushTapIntent]), sent here instead of to the app. */
    private fun notify(agentId: String) {
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(CHANNEL, "Automata fixture", NotificationManager.IMPORTANCE_HIGH))
        val tap = cloudPushTapIntent(this, CloudPushNotification(AutomataAppServer.INSTANCE, AutomataAppServer.ME, agentId, "n1")).setClass(this, AutomataAppActivity::class.java)
        val pending = PendingIntent.getActivity(this, 1, tap, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        manager.notify(1, NotificationCompat.Builder(this, CHANNEL).setSmallIcon(R.mipmap.ic_launcher).setContentTitle("Ada mentioned you").setContentText("Can you pick the Android track?").setContentIntent(pending).setAutoCancel(true).build())
    }

    /** The app's context with preferences and files of its own, so the fixture never touches a real sign-in. */
    private class Apart(base: Context) : ContextWrapper(base) {
        private val root = File(base.filesDir, "automata-app")
        private val names = File(root, "prefs")
        private fun folder(name: String) = File(root, name).also { it.mkdirs() }

        override fun getApplicationContext(): Context = this
        override fun getSharedPreferences(name: String?, mode: Int): SharedPreferences {
            names.mkdirs()
            File(names, name.orEmpty()).createNewFile()
            return super.getSharedPreferences("automata-app.$name", mode)
        }
        override fun getFilesDir(): File = folder("files")
        override fun getNoBackupFilesDir(): File = folder("no-backup")
        override fun getCacheDir(): File = folder("cache")

        fun clear() {
            names.list()?.forEach { super.getSharedPreferences("automata-app.$it", Context.MODE_PRIVATE).edit().clear().commit() }
            root.deleteRecursively()
        }
    }

    /** Keys under names of their own: the app starts in this process too, and deletes keys it has no use for. */
    private class ApartKeys(private val keys: SecureStoreKeys = AndroidKeyStoreKeys()) : SecureStoreKeys {
        override fun secretKey(alias: String) = keys.secretKey("automata-app.$alias")
        override fun createSecretKey(alias: String) = keys.createSecretKey("automata-app.$alias")
        override fun privateKey(alias: String) = keys.privateKey("automata-app.$alias")
        override fun delete(alias: String) = keys.delete("automata-app.$alias")
    }

    private companion object {
        const val FRESH = "app.fresh"
        const val OFFLINE = "app.offline"
        const val FAIL = "app.automataFail"
        const val AFTER = "app.automataAfter"
        const val NOTIFY = "app.notify"
        const val TOOL = "app.tool"
        const val ARGUMENTS = "app.arguments"
        const val ATTENDED = "app.attended"
        const val CHANNEL = "automata-fixture"

        val server = AutomataAppServer(System.currentTimeMillis())
        val tools = ClientToolsAppServer(server)
        @Volatile var graph: AppGraph? = null

        const val ORIGIN = "https://acme.happy-clusters.com"

        /** The only request answered over HTTP, here and never sent: a new process's access token. */
        fun refreshed(chain: Interceptor.Chain): Response {
            if (server.offline || !chain.request().url.encodedPath.endsWith("token")) throw IOException("The fixture has no network")
            fun part(json: String) = java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(json.toByteArray())
            val token = part("""{"alg":"none"}""") + "." + part("""{"aud":"$ORIGIN/"}""") + ".fixture"
            return Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1).code(200).message("OK")
                .body("""{"access_token":"$token","token_type":"Bearer"}""".toResponseBody("application/json".toMediaType())).build()
        }

        suspend fun build(context: Context, fresh: Boolean): AppGraph {
            val apart = Apart(context)
            if (fresh) apart.clear()
            val http = OkHttpClient.Builder().addInterceptor(::refreshed).build()
            val graph = AppGraph(apart, "android/automata-fixture", "http://127.0.0.1:9", secureStoreKeys = ApartKeys(), databaseName = null, cloudHttp = http, agentTransport = { tools })
            val connections = graph.agentConnections
            val id = connections.accounts.value.firstOrNull()?.id ?: run {
                val origin = AgentOrigin.parse(ORIGIN)
                // Refreshed where Happy Cloud's are: the launch signs any other out (CloudAccount.issued).
                val credential = graph.cloudAccount?.serverCredential(origin, "refresh-1")?.copy(userId = AutomataAppServer.ME)
                    ?: OAuthCredential("jwt", "happy", "$ORIGIN/token", "refresh-1", origin.value, userId = AutomataAppServer.ME)
                connections.addServer(origin, credential, AccessToken("access-1", null), fallbackName = "Acme").id
            }
            graph.open(id)
            return graph
        }
    }
}
