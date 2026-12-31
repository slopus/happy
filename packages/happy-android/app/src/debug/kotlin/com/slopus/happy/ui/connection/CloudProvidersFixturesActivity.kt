package com.slopus.happy.ui.connection

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.navigation.compose.rememberNavController
import androidx.navigation.toRoute
import com.slopus.happy.agent.CloudCapabilities
import com.slopus.happy.agent.CloudConnection
import com.slopus.happy.agent.CloudDestination
import com.slopus.happy.agent.CloudProvidersSource
import com.slopus.happy.ui.RetainedNavHost
import com.slopus.happy.ui.backdrop
import com.slopus.happy.ui.page
import com.slopus.happy.ui.rememberNavMotion
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable

/**
 * Debug builds only: the AI providers list, its add chooser (every choice
 * offered, the team's own endpoint among them), the API key page with Grok,
 * and the own-endpoint form over an in-memory server: the ID `acme` is
 * taken, anything else is added. Happy's and Acme's plugin providers
 * ([PluginProviderFixtures]) are there too: Happy added and listed, Acme in
 * Add's sheet, each with its picture; choosing models keeps them in memory. Start it with
 * `adb shell am start -n com.slopus.happy.dev/com.slopus.happy.ui.connection.CloudProvidersFixturesActivity`.
 * `--es cloudProviders.server http://127.0.0.1:8099` sends an added API key, as the app's own client
 * makes the request, to a server on the computer (`adb reverse tcp:8099 tcp:8099`); without it
 * every key is taken and goes nowhere. The list, what may be added and a removed key are that
 * server's too (`GET /v0/cloud/providers`, `DELETE …/credentials/…`), else this activity's own: a
 * Gemini key of the person's and one of the team's, with Gemini off by `--ez cloudProviders.gemini false`.
 * `--es cloudProviders.vendor gemini` starts on the key page.
 * `--ez cloudProviders.chatgpt true` opens Add's sheet on ChatGPT's sign-in, the
 * real run, listener, service and Custom Tab over [ChatGptFixtureServer]:
 * its "authorize" page is the loopback's own callback, so the browser
 * calls back at once; with `--es cloudProviders.chatgpt.page '/wait?state=fx1'`
 * it opens a 404 instead, and the callback is
 * `adb shell am start -a android.intent.action.VIEW -d 'http://127.0.0.1:1455/auth/callback?code=fixture&state=fx1' com.android.chrome`.
 */
class CloudProvidersFixturesActivity : ComponentActivity() {
    @Serializable private data object FixtureListRoute
    @Serializable private data class FixtureKeyRoute(val vendor: String? = null)
    @Serializable private data object FixtureCustomRoute
    @Serializable private data object FixtureChatGptRoute

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val client = com.slopus.happy.agent.AgentClient(KeyFixtureServer(intent.getStringExtra("cloudProviders.server"), intent.getBooleanExtra("cloudProviders.gemini", true)), "fixture")
        val connections = listOf(
            CloudConnection("operator:openai", "Happy (free)", "team", "operator", listOf("openai"), listOf("m"), 0, emptyList(), true),
            CloudConnection("grok", "Grok", "team", "tenant", listOf("grok"), listOf("m"), 1, emptyList(), true),
            CloudConnection("acme", "Acme vLLM", "team", "tenant", listOf("openai_compatible"), listOf("m"), 1, emptyList(), true),
        )
        val pictures = com.slopus.happy.agent.AgentPictures("fixture") { path -> PluginProviderFixtures.picture(path) }
        setContent {
            HappyTheme {
                val nav = rememberNavController()
                val first: Any = when {
                    intent.getBooleanExtra("cloudProviders.chatgpt", false) -> FixtureChatGptRoute
                    intent.hasExtra("cloudProviders.vendor") -> FixtureKeyRoute(intent.getStringExtra("cloudProviders.vendor"))
                    else -> FixtureListRoute
                }
                RetainedNavHost(nav, first, rememberNavMotion(), modifier = Modifier.backdrop(nav)) {
                    page<FixtureListRoute> {
                        var choosing by rememberSaveable { mutableStateOf(false) }
                        val source = rememberSource(client)
                        val listed by source.connections.collectAsState()
                        val capabilities by source.capabilities.collectAsState()
                        var plugins by remember { mutableStateOf(PluginProviderFixtures.pluginProviders()) }
                        var managing by remember { mutableStateOf<String?>(null) }
                        suspend fun offer(id: String, modelIds: List<String>) {
                            delay(600)
                            plugins = plugins.map { if (it.id == id) it.copy(modelIds = modelIds) else it }
                        }
                        androidx.compose.runtime.CompositionLocalProvider(LocalAgentPictures provides pictures) {
                            CloudProvidersScreen(
                                (listed as? CloudProvidersSource.State.Loaded)?.copy(pluginProviders = plugins) ?: listed, canAdd = true, onAdd = { choosing = true }, onRetry = source::retry, onBack = ::finish,
                                onRemoveKey = { connection, key ->
                                    source.remove(connection.id, key.id) { com.slopus.happy.agent.CloudProviders.removeCredential(client, connection.id, key.id) }
                                },
                                onPluginProvider = { managing = it.id },
                            )
                            plugins.firstOrNull { it.id == managing && it.added }?.let { provider ->
                                PluginModelsSheet(provider, onSave = { offer(provider.id, it) }, onDismiss = { managing = null })
                            }
                            if (choosing) {
                                CloudAddChooser(
                                    capabilities ?: CloudCapabilities.Permissive,
                                    custom = true,
                                    plugins = plugins.filter { !it.added },
                                    savePlugin = { id, modelIds -> offer(id, modelIds) },
                                    onPick = { flow ->
                                        choosing = false
                                        when (flow) {
                                            is CloudProviderFlow.ApiKey -> nav.navigate(FixtureKeyRoute(flow.vendor))
                                            CloudProviderFlow.Custom -> nav.navigate(FixtureCustomRoute)
                                            else -> Unit
                                        }
                                    },
                                    onDismiss = { choosing = false },
                                )
                            }
                        }
                    }
                    page<FixtureKeyRoute> { entry ->
                        val capabilities by rememberSource(client).capabilities.collectAsState()
                        CloudApiKeyFlow(client, listOf(CloudDestination.Private, CloudDestination.Team), null, entry.toRoute<FixtureKeyRoute>().vendor, nav, capabilities)
                    }
                    page<FixtureChatGptRoute> {
                        val context = androidx.compose.ui.platform.LocalContext.current
                        val server = remember { ChatGptFixtureServer(intent.getStringExtra("cloudProviders.chatgpt.page")) }
                        var choosing by rememberSaveable { mutableStateOf(true) }
                        CloudProvidersScreen(CloudProvidersSource.State.Loaded(connections), canAdd = true, onAdd = { choosing = true }, onRetry = {}, onBack = ::finish)
                        if (choosing) {
                            CloudAddChooser(
                                CloudCapabilities(apiKeys = true, claudeSetupToken = true, codexSignIn = true),
                                opened = ProviderFamily.Kind.ChatGpt,
                                chatGpt = {
                                    ChatGptSignIn(listOf(CloudDestination.Private, CloudDestination.Team), null, onDone = { choosing = false }) { destination, scope ->
                                        com.slopus.happy.agent.CloudSignInRun(
                                            com.slopus.happy.agent.AgentClient(server, "fixture"), scope, destination,
                                            pollMillis = 1_000, callbacks = com.slopus.happy.agent.AndroidLoopbackCallbacks(context),
                                        )
                                    }
                                },
                                onPick = { choosing = false },
                                onDismiss = { choosing = false },
                            )
                        }
                    }
                    page<FixtureCustomRoute> {
                        val scope = rememberCoroutineScope()
                        var phase by remember { mutableStateOf<SecretPhase>(SecretPhase.Editing) }
                        CloudCustomScreen(
                            phase = phase,
                            onSubmit = { draft ->
                                phase = SecretPhase.Checking
                                scope.launch {
                                    delay(900)
                                    phase = if (draft.id == "acme") SecretPhase.Failed(getString(com.slopus.happy.R.string.cloud_custom_exists)) else SecretPhase.Done
                                }
                            },
                            onRetry = { phase = SecretPhase.Editing },
                            onBack = { nav.popBackStack() },
                            // River AI's real list; a key starting "bad" is turned away.
                            readModels = { _, key ->
                                delay(600)
                                if (key.startsWith("bad")) com.slopus.happy.agent.EndpointModelList.Refused("unauthorized", "The endpoint refused the API key (HTTP 401). Check the key and try again.")
                                else com.slopus.happy.agent.EndpointModelList.Models(RIVER_MODELS.map { com.slopus.happy.agent.EndpointModel(it) })
                            },
                        )
                    }
                }
            }
        }
    }
}

/** River AI's endpoint's models, as `POST /v0/providers/models` read them (no windows). */
internal val RIVER_MODELS = listOf(
    "GLM-5.3", "Qwen/Qwen3.5-9B", "Qwen/Qwen3.8-27B-FP8", "deepseek-ai/DeepSeek-V4.1-Flash", "deepseek-ai/DeepSeek-V4.1-Flash-1017",
    "moonshotai/Kimi-K3", "moonshotai/Kimi-K3.1-Pro", "nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-NVFP4", "zai-org/GLM-5.3-Flash",
)

/** The list as the app itself reads it, but with no events: a key added here shows once the page is started again. */
@Composable
private fun rememberSource(client: com.slopus.happy.agent.AgentClient): CloudProvidersSource {
    val scope = rememberCoroutineScope()
    return remember(client, scope) { CloudProvidersSource({ com.slopus.happy.agent.CloudProviders.read(client) }, kotlinx.coroutines.flow.MutableSharedFlow(), scope) }
}

/**
 * Sends each request to [server] over plain HTTP, as given; with none, it
 * lists two saved Gemini keys ([gemini]: whether Gemini is on), removes them
 * and takes every key after a moment. Logs nothing.
 */
private class KeyFixtureServer(private val server: String?, private val gemini: Boolean) : com.slopus.happy.connection.Transport {
    private val saved = java.util.concurrent.CopyOnWriteArrayList(listOf("gemini" to "default", "private" to "own-gemini"))

    private fun listing(): String {
        val keys = saved.joinToString("") { (connection, id) ->
            val serving = if (gemini) "\"gemini\"" else ""
            ""","id":"$connection","name":"$connection","scope":"${if (connection == "private") "private" else "team"}","vendors":[$serving],"models":[],"enabled":$gemini,"credentialCount":1,"credentials":[{"id":"$id","vendor":"gemini","kind":"api_key","label":"Google Gemini key","enabled":true,"state":"ready"}]}""".replaceFirst(",", ",{")
        }
        return """{"providers":[{"id":"grok","name":"Grok","vendors":["grok"],"models":["m"],"credentialCount":1},{"id":"acme","name":"Acme vLLM","vendors":["openai_compatible"],"models":["m"],"credentialCount":1}$keys],"capabilities":{"apiKeys":true,"claudeSetupToken":true,"codexSignIn":true,"geminiApiKey":$gemini}}"""
    }

    override suspend fun request(
        method: String,
        path: String,
        credential: String,
        body: ByteArray?,
        headers: Map<String, String>,
        category: com.slopus.happy.connection.RequestCategory,
    ): com.slopus.happy.connection.TransportResponse {
        val json = mapOf("content-type" to "application/json")
        if (server == null) {
            if (method == "GET") return com.slopus.happy.connection.TransportResponse(200, json, listing().toByteArray())
            delay(900)
            if (method == "DELETE") saved.removeIf { (connection, id) -> path == "/v0/cloud/providers/$connection/credentials/$id" }
            return com.slopus.happy.connection.TransportResponse(if (method == "DELETE") 200 else 201, json, "{}".toByteArray())
        }
        return kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
            val call = java.net.URL(server.trimEnd('/') + path).openConnection() as java.net.HttpURLConnection
            try {
                call.requestMethod = method
                headers.forEach(call::setRequestProperty)
                if (body != null) {
                    call.doOutput = true
                    call.outputStream.use { it.write(body) }
                }
                val status = call.responseCode
                val answer = (if (status < 400) call.inputStream else call.errorStream)?.use { it.readBytes() } ?: ByteArray(0)
                com.slopus.happy.connection.TransportResponse(status, json, answer)
            } finally {
                call.disconnect()
            }
        }
    }

    override suspend fun close() {}
}

/**
 * The contract's ChatGPT browser sign-in in memory: the loopback at 1455
 * or 1457, an operation waiting with `state` `fx1` until its callback is
 * forwarded, then succeeded. Logs only that a callback came, never it.
 */
private class ChatGptFixtureServer(private val page: String?) : com.slopus.happy.connection.Transport {
    private var port = 1455
    private var status = "waiting"

    override suspend fun request(
        method: String,
        path: String,
        credential: String,
        body: ByteArray?,
        headers: Map<String, String>,
        category: com.slopus.happy.connection.RequestCategory,
    ): com.slopus.happy.connection.TransportResponse {
        val json = body?.let { kotlinx.serialization.json.Json.parseToJsonElement(it.decodeToString()) as? kotlinx.serialization.json.JsonObject }
        fun text(key: String) = (json?.get(key) as? kotlinx.serialization.json.JsonPrimitive)?.content
        val answer = when ("$method $path") {
            "GET /v0/provider-clis" -> """{"providerClis":[{"id":"codex","signIn":{"methods":["device","browser"],"loopback":{"host":"127.0.0.1","ports":[1455,1457],"path":"/auth/callback"}}}]}"""
            "POST /v0/provider-clis/codex/sign-in" -> {
                port = text("loopbackPort")?.toIntOrNull() ?: port
                status = "waiting"
                operation()
            }
            "GET /v0/provider-clis/codex" -> operation()
            "POST /v0/provider-clis/codex/sign-in/callback" -> {
                val url = text("url").orEmpty()
                if (status != "waiting") return answer(409, """{"error":"Nothing is waiting for a callback.","code":"conflict"}""")
                if (!url.startsWith("http://127.0.0.1:$port/auth/callback?") || !url.contains("state=fx1")) {
                    return answer(400, """{"error":"That address isn't from this sign-in.","code":"invalid_request"}""")
                }
                android.util.Log.i("ChatGptFixture", "A callback was forwarded")
                status = "succeeded"
                operation()
            }
            "POST /v0/provider-clis/codex/cancel" -> {
                status = "cancelled"
                operation()
            }
            else -> return answer(404, """{"error":"Not found","code":"not_found"}""")
        }
        return answer(200, answer)
    }

    private fun operation(): String {
        val url = "http://127.0.0.1:$port${page ?: "/auth/callback?code=fixture&state=fx1"}"
        val authorization = if (status != "waiting") "null"
        else """{"method":"browser","url":"$url","userCode":null,"openedByProgram":false,"acceptsCode":false,"callback":{"url":"http://127.0.0.1:$port/auth/callback"},"expiresAt":${System.currentTimeMillis() + 600_000}}"""
        return """{"providerCli":{"id":"codex","operation":{"id":"fx","kind":"sign_in","status":"$status","authorization":$authorization,"error":null}}}"""
    }

    private fun answer(status: Int, text: String) = com.slopus.happy.connection.TransportResponse(status, mapOf("content-type" to "application/json"), text.toByteArray())

    override suspend fun close() {}
}
