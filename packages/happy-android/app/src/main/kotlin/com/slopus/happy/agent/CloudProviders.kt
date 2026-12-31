package com.slopus.happy.agent

import com.slopus.happy.chat.arr
import com.slopus.happy.chat.bool
import com.slopus.happy.chat.long
import com.slopus.happy.chat.num
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import com.slopus.happy.chat.strings
import com.slopus.happy.connection.AgentConnectionException
import com.slopus.happy.conversation.ProviderGroup
import com.slopus.happy.plugins.ClusterPlugins
import com.slopus.happy.plugins.PluginImage
import kotlinx.coroutines.cancelChildren
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * One credential in a connection, as `GET /v0/cloud/providers` shows it to
 * someone who may see them: its vendor and kind, and whether it serves.
 */
data class CloudCredential(
    val id: String,
    val vendor: String,
    val kind: String,
    val label: String?,
    val enabled: Boolean,
    val state: String?,
    val reason: String? = null,
    val coolingUntil: Long? = null,
    val lastErrorAt: Long? = null,
    val lastErrorKind: ErrorKind? = null,
) {
    enum class ErrorKind { Network, Transient, InvalidResponse }

    val needsAttention: Boolean get() = state == "invalid"
    val isKey: Boolean get() = kind == "api_key" || kind == "aws_keys"
    val disabled: Boolean get() = !enabled || state == "disabled"
}

/**
 * A connection a Happy Cloud server's models run on (onboarding contract,
 * `GET /v0/cloud/providers`): [id] is what a mode sends as its
 * `providerId`, exactly (`operator:<vendor>` for Happy (free), a vendor's id
 * for the team's default, `private` for the person's own, or a named one's).
 */
data class CloudConnection(
    val id: String,
    val name: String,
    /** `team` or `private`. */
    val scope: String,
    /** `operator` (Happy (free)) or `tenant`. */
    val source: String,
    val vendors: List<String>,
    val models: List<String>,
    val credentialCount: Int,
    /** Listed only where the person may see them: their own, or the team's with providers.manage. */
    val credentials: List<CloudCredential>,
    /** Whether it serves at all; a server that doesn't say yet goes by whether it has models. */
    val enabled: Boolean,
    /** The server listed [credentials]: false where only those who manage its providers see them. */
    val credentialsListed: Boolean = true,
    /**
     * The tiers beyond Regular each model runs at here for the reader now
     * (`serviceTiers`, API.md "Speed: Fast and Ultrafast"): a model left out
     * runs at Regular only. Null from a server that predates it, whose
     * models keep their own speed menus.
     */
    val serviceTiers: Map<String, List<String>>? = null,
    /** The model picker's section it goes under, as the server groups it. */
    val group: ProviderGroup? = null,
) {
    val included: Boolean get() = source == "operator"
    val private: Boolean get() = scope == "private"

    companion object {
        const val PRIVATE = "private"

        fun parse(json: JsonObject): CloudConnection? {
            val id = json["id"].str ?: return null
            val models = json["models"].strings.orEmpty()
            return CloudConnection(
                id = id,
                name = json["name"].str.orEmpty(),
                scope = json["scope"].str ?: "team",
                source = json["source"].str ?: "tenant",
                vendors = json["vendors"].strings.orEmpty(),
                models = models,
                credentialCount = json["credentialCount"].num?.toInt() ?: 0,
                credentials = json["credentials"].arr.orEmpty().mapNotNull { it.obj }.mapNotNull { c ->
                    CloudCredential(
                        id = c["id"].str ?: c["credentialId"].str ?: return@mapNotNull null,
                        vendor = c["vendor"].str.orEmpty(),
                        kind = c["kind"].str ?: "api_key",
                        label = c["label"].str,
                        enabled = c["enabled"].bool != false,
                        state = c["state"].str,
                        reason = c["reason"].str,
                        coolingUntil = c["coolingUntil"].long,
                        lastErrorAt = c["lastErrorAt"].long,
                        lastErrorKind = when (c["lastErrorKind"].str) {
                            "network" -> CloudCredential.ErrorKind.Network
                            "transient" -> CloudCredential.ErrorKind.Transient
                            "invalid_response" -> CloudCredential.ErrorKind.InvalidResponse
                            else -> null
                        },
                    )
                },
                // #8: the server will always send it; until then, a connection with nothing to run is off.
                enabled = json["enabled"].bool ?: models.isNotEmpty(),
                credentialsListed = json["credentials"] is kotlinx.serialization.json.JsonArray,
                serviceTiers = json["serviceTiers"].obj?.mapValues { (_, tiers) -> tiers.strings.orEmpty() },
                group = ProviderGroup.parse(json["group"]),
            )
        }
    }
}

/** Why a credential, a sign-in or a code didn't go: the server's own [kind] and words, and its answer's [status]. */
class CloudProviderException(val kind: String, override val message: String, val status: Int? = null) : Exception(message)

/**
 * A subscription sign-in under way (onboarding contract §4/§5, the
 * `/v0/provider-clis` operation): a ChatGPT device code to enter at [url],
 * or ChatGPT's own page at [url] that comes back to this phone's loopback
 * ([method] `browser`). The tokens stay on the server.
 */
data class CloudSignIn(
    val id: String,
    /** `codex` or `claude`. */
    val cli: String,
    val status: Status,
    val url: String? = null,
    val userCode: String? = null,
    val expiresAt: Long? = null,
    val errorCode: String? = null,
    val errorMessage: String? = null,
    /** The authorization's `method`: `device` or `browser`. */
    val method: String? = null,
) {
    enum class Status { Running, Waiting, Succeeded, Failed, Cancelled }

    val finished: Boolean get() = status == Status.Succeeded || status == Status.Failed || status == Status.Cancelled

    /** ChatGPT's page, finished by OpenAI calling this phone back on its loopback. */
    val browser: Boolean get() = cli == CloudProviders.CODEX && method == "browser"

    companion object {
        /** The operation in a `{providerCli}` answer (or the object itself); null when it has none. */
        fun parse(json: JsonObject): CloudSignIn? {
            val cli = json["providerCli"].obj ?: json
            val operation = cli["operation"].obj ?: return null
            val authorization = operation["authorization"].obj
            val error = operation["error"].obj
            return CloudSignIn(
                id = operation["id"].str ?: return null,
                cli = cli["id"].str.orEmpty(),
                status = when (operation["status"].str) {
                    "waiting" -> Status.Waiting
                    "succeeded" -> Status.Succeeded
                    "failed" -> Status.Failed
                    "cancelled" -> Status.Cancelled
                    else -> Status.Running
                },
                url = authorization?.get("url").str,
                userCode = authorization?.get("userCode").str,
                expiresAt = authorization?.get("expiresAt").num?.toLong(),
                errorCode = error?.get("code").str,
                errorMessage = error?.get("message").str ?: operation["message"].str.takeIf { error != null },
                method = authorization?.get("method").str,
            )
        }
    }
}

/**
 * What a server lets people add (contract v1.5, `capabilities` beside the
 * connections). Where a server doesn't say, or can't be read, everything
 * the app knows is offered ([Permissive]): the server refuses what it
 * can't do. Claude connects only through a setup token or an API key.
 * Gemini alone is the other way round ([geminiApiKey]): the operator turns it
 * on server by server, so it is offered only where the server says it is on.
 */
data class CloudCapabilities(
    val apiKeys: Boolean,
    val claudeSetupToken: Boolean,
    val codexSignIn: Boolean,
    /** A Gemini API key may be added: false unless the server says true, [Permissive] included. */
    val geminiApiKey: Boolean = false,
) {
    companion object {
        fun parse(json: JsonObject?): CloudCapabilities? = json?.let {
            CloudCapabilities(
                apiKeys = it["apiKeys"].bool == true,
                claudeSetupToken = it["claudeSetupToken"].bool == true,
                codexSignIn = it["codexSignIn"].bool == true,
                geminiApiKey = it["geminiApiKey"].bool == true,
            )
        }

        /** Every way the app knows but Gemini, until or unless the server says otherwise (Kirill, 2026-12-15). */
        val Permissive = CloudCapabilities(apiKeys = true, claudeSetupToken = true, codexSignIn = true)
    }
}

/**
 * A plugin's models a manager may offer everyone on the server
 * (`pluginProviders[]` of `GET /v0/cloud/providers`): [models] is what the
 * plugin serves, [modelIds] those chosen for the picker; none chosen, it is
 * not added yet.
 */
data class PluginProvider(
    val id: String,
    val name: String,
    val pluginId: String,
    val pluginName: String,
    val models: List<Model>,
    val modelIds: List<String>,
    val canManage: Boolean,
    val image: PluginImage? = null,
    val group: ProviderGroup? = null,
) {
    data class Model(val id: String, val name: String, val contextWindow: Long? = null)

    val added: Boolean get() = modelIds.isNotEmpty()

    companion object {
        fun parse(json: JsonObject): PluginProvider? {
            val id = json["id"].str?.takeIf { it.isNotEmpty() } ?: return null
            val name = json["name"].str?.takeIf { it.isNotBlank() } ?: id
            return PluginProvider(
                id = id,
                name = name,
                pluginId = json["pluginId"].str.orEmpty(),
                pluginName = json["pluginName"].str?.takeIf { it.isNotBlank() } ?: name,
                models = json["models"].arr.orEmpty().mapNotNull { it.obj }.mapNotNull { model ->
                    val modelId = model["id"].str?.takeIf { it.isNotEmpty() } ?: return@mapNotNull null
                    Model(modelId, model["name"].str?.takeIf { it.isNotBlank() } ?: modelId, model["contextWindow"].num?.toLong())
                },
                modelIds = json["modelIds"].strings.orEmpty(),
                canManage = json["canManage"].bool == true,
                image = ClusterPlugins.image(json["image"]),
                group = ProviderGroup.parse(json["group"]),
            )
        }
    }
}

/** `GET /v0/cloud/providers`: the connections, what may be added where the server says, and the plugins' providers. */
data class CloudProviderList(
    val connections: List<CloudConnection>,
    val capabilities: CloudCapabilities?,
    val pluginProviders: List<PluginProvider> = emptyList(),
)

/** Where something added is kept: the person's own connection, or the server's default for its vendor. */
enum class CloudDestination(val id: String) {
    Private("private"),
    Team("team");

    companion object {
        /** `server` is the cluster's newer word for `team` (docs/teams.md §10), which it still answers. */
        fun of(id: String?): CloudDestination? = if (id == "server") Team else entries.firstOrNull { it.id == id }
    }
}

/**
 * A team's own endpoint as the add form holds it (desktop's custom provider
 * dialog, cut to one form): its [name], the [id] that names it in Happy
 * only (never sent to the endpoint), an OpenAI Responses [baseUrl], the
 * models it serves and its key. The models are the names [models] types
 * (comma separated) and those [picked] from the endpoint's own list, each
 * sent to the endpoint exactly as it reads. [problem] is what the server
 * would refuse.
 */
data class CustomProvider(
    val name: String = "",
    val id: String = "",
    val baseUrl: String = "",
    val models: String = "",
    val apiKey: String = "",
    val picked: List<EndpointModel> = emptyList(),
) {
    enum class Problem { Name, Id, BaseUrl, Models, ApiKey }

    val modelIds: List<String> get() = sent.map { it.id }

    /** What goes to the server: the typed names, then the picked ones, each once, a picked one's window with it. */
    val sent: List<EndpointModel> get() = (models.split(',', ' ', '\n').map { EndpointModel(it.trim()) } + picked.map { it.copy(id = it.id.trim()) })
        .filter { it.id.isNotEmpty() }
        .groupBy { it.id }
        .map { (_, same) -> same.firstOrNull { it.contextWindow != null } ?: same.first() }

    /** The first field the server would refuse, by its own rules; null when it may go. */
    fun problem(): Problem? = when {
        name.trim().let { it.isEmpty() || it.length > 80 || it.any(Char::isISOControl) } -> Problem.Name
        !ID.matches(id.trim()) -> Problem.Id
        !URL.matches(baseUrl.trim()) -> Problem.BaseUrl
        modelIds.isEmpty() -> Problem.Models
        apiKey.isBlank() -> Problem.ApiKey
        else -> null
    }

    companion object {
        /** The one protocol Happy Cloud serves; the others are stored but offer nothing. */
        const val PROTOCOL = "openai_responses"
        /** An ID already taken: PUT would replace that provider. */
        const val EXISTS = "provider_exists"
        private val ID = Regex("^[a-z][a-z0-9-]{1,31}$")
        private val URL = Regex("^https://\\S+$")

        /** An https address: enough to read the endpoint's models. */
        fun isAddress(baseUrl: String): Boolean = URL.matches(baseUrl.trim())

        /** The ID [name] suggests: lower case, a-z, 0-9 and -, starting with a letter, at most 32. */
        fun idFor(name: String): String = name.lowercase()
            .replace(Regex("[^a-z0-9]+"), "-")
            .trimStart { it == '-' || it.isDigit() }
            .take(32)
            .trimEnd('-')
    }
}

/** A model an endpoint serves, by the exact name it is sent as, with its window in tokens when the endpoint says. */
data class EndpointModel(val id: String, val contextWindow: Long? = null)

/** What an endpoint's model list said (`POST /v0/providers/models`): its models, sorted, or why it couldn't be read. */
sealed interface EndpointModelList {
    data class Models(val models: List<EndpointModel>) : EndpointModelList
    /** [kind] is `unauthorized`, `not_found`, `unreachable` or `invalid`; [message] is the server's sentence, shown as it is. */
    data class Refused(val kind: String, val message: String) : EndpointModelList

    companion object {
        fun parse(json: JsonObject): EndpointModelList? {
            if (json["ok"].bool == true) {
                return Models(json["models"].arr.orEmpty().mapNotNull { it.obj }.mapNotNull { model ->
                    model["id"].str?.takeIf { it.isNotEmpty() }?.let { EndpointModel(it, model["contextWindow"].num?.toLong()) }
                })
            }
            val error = json["error"].obj ?: return null
            return Refused(error["kind"].str ?: "invalid", error["message"].str ?: return null)
        }
    }
}

/**
 * Adding AI providers to a Happy Cloud server (onboarding contract): the
 * connections, an API key or Claude setup token checked and stored in one,
 * and the subscription sign-ins. Every secret goes to the server once and
 * is never read back.
 */
object CloudProviders {
    const val OPENAI = "openai"
    const val ANTHROPIC = "anthropic"
    /** A Claude subscription's credentials, setup tokens among them. */
    const val CLAUDE_CODE = "claude-code"
    const val GROK = "grok"
    /** Google's Gemini API, by an API key alone. */
    const val GEMINI = "gemini"
    /** Amazon Bedrock: a Bedrock API key, or AWS access keys ([AWS_KEYS]); the team's only. */
    const val BEDROCK = "bedrock"
    /** AWS access keys, sent as the JSON text of `{accessKeyId, secretAccessKey, region?}`. */
    const val AWS_KEYS = "aws_keys"
    const val CODEX = "codex"
    const val CLAUDE = "claude"

    suspend fun list(client: AgentClient): List<CloudConnection> = read(client).connections

    suspend fun read(client: AgentClient): CloudProviderList {
        val answer = client.decode<JsonObject>("GET", "/v0/cloud/providers")
        return CloudProviderList(
            answer["providers"].arr.orEmpty().mapNotNull { it.obj }.mapNotNull(CloudConnection::parse),
            CloudCapabilities.parse(answer["capabilities"].obj),
            answer["pluginProviders"].arr.orEmpty().mapNotNull { it.obj }.mapNotNull(PluginProvider::parse),
        )
    }

    /**
     * Offers plugin provider [id]'s [modelIds] to everyone on the server
     * (`PUT /v0/cloud/providers/plugins/:id`); none takes it out of the
     * picker, the plugin staying installed. The provider as it is now.
     */
    suspend fun setPluginModels(client: AgentClient, id: String, modelIds: List<String>): PluginProvider? = refusals {
        val answer = client.decode<JsonObject>(
            "PUT",
            "/v0/cloud/providers/plugins/${AgentClient.escape(id)}",
            buildJsonObject { put("modelIds", kotlinx.serialization.json.buildJsonArray { modelIds.forEach { add(kotlinx.serialization.json.JsonPrimitive(it)) } }) },
        )
        answer["provider"].obj?.let(PluginProvider::parse)
    }

    /** What this server lets people add: its own word, else [CloudCapabilities.Permissive]. */
    suspend fun capabilities(client: AgentClient): CloudCapabilities =
        read(client).capabilities ?: CloudCapabilities.Permissive

    /**
     * Checks [secret] (an API key, or a Claude setup token as `oauth_token`)
     * and stores it in connection [destination]; a failed check is a
     * [CloudProviderException] in the server's words.
     */
    suspend fun addCredential(client: AgentClient, destination: String, vendor: String, kind: String, secret: String) {
        refusals {
            client.send(
                "POST",
                "/v0/cloud/providers/${AgentClient.escape(destination)}/credentials",
                buildJsonObject {
                    put("vendor", vendor)
                    put("kind", kind)
                    put("secret", secret)
                },
            )
        }
    }

    /**
     * Deletes credential [credentialId] of connection [connectionId] for good
     * (`DELETE …/credentials/:id`): both IDs exactly as the list gives them.
     * A refusal is a [CloudProviderException] in the server's words.
     */
    suspend fun removeCredential(client: AgentClient, connectionId: String, credentialId: String) {
        refusals {
            client.send("DELETE", "/v0/cloud/providers/${AgentClient.escape(connectionId)}/credentials/${AgentClient.escape(credentialId)}")
        }
    }

    /**
     * Which subscription sign-ins this server runs: `codex` and `claude`, as
     * `GET /v0/provider-clis` lists them. None where it answers 404 or 501
     * (not mounted yet, or no Claude service): the buttons are left out.
     */
    suspend fun signIns(client: AgentClient): Set<String> = try {
        client.decode<JsonObject>("GET", "/v0/provider-clis")["providerClis"].arr.orEmpty().mapNotNull { it.obj?.get("id").str }.toSet()
    } catch (e: AgentApiException) {
        if (e.status == 404 || e.status == 501) emptySet() else throw e
    }

    /**
     * Where ChatGPT's browser sign-in comes back to on this phone (contract
     * §1): codex's `signIn.loopback` in `GET /v0/provider-clis`. Null where
     * the server offers only the device code, or answers 404 or 501.
     */
    suspend fun codexLoopback(client: AgentClient): CloudLoopback? = try {
        client.decode<JsonObject>("GET", "/v0/provider-clis")["providerClis"].arr.orEmpty()
            .mapNotNull { it.obj }
            .firstOrNull { it["id"].str == CODEX }
            ?.let(CloudLoopback::parse)
    } catch (e: AgentApiException) {
        if (e.status == 404 || e.status == 501) null else throw e
    }

    /** AWS access keys as a credential's secret: the JSON text Happy Cloud reads them from. */
    fun awsKeys(accessKeyId: String, secretAccessKey: String, region: String?): String = buildJsonObject {
        put("accessKeyId", accessKeyId.trim())
        put("secretAccessKey", secretAccessKey.trim())
        region?.trim()?.takeIf { it.isNotEmpty() }?.let { put("region", it) }
    }.toString()

    /** The region every team Bedrock key routes to (`PATCH /v0/config`, providers.manage): team configuration, not part of a key. */
    suspend fun saveBedrockRegion(client: AgentClient, region: String) {
        refusals {
            client.send("PATCH", "/v0/config", buildJsonObject {
                put("providers", buildJsonObject { put(BEDROCK, buildJsonObject { put("region", region.trim()) }) })
                put("mutationId", AgentClient.newId())
            })
        }
    }

    /**
     * How many endpoints of the team's own the server keeps: the providers
     * in `GET /v0/config` that name the protocol they speak (built-ins and
     * an operator's endpoints name none), as desktop counts them.
     */
    suspend fun customCount(client: AgentClient): Int {
        val providers = client.decode<JsonObject>("GET", "/v0/config")["providers"].obj ?: return 0
        return providers.values.count { it.obj?.get("protocol").str in CUSTOM_PROTOCOLS }
    }

    private val CUSTOM_PROTOCOLS = setOf("openai_responses", "openai_chat", "anthropic_messages")

    /**
     * Starts ChatGPT's sign-in into [destination]: its page, coming back to
     * [loopbackPort] where this phone listens, or a device code without one.
     */
    suspend fun startSignIn(client: AgentClient, destination: CloudDestination, loopbackPort: Int? = null): CloudSignIn = refusals {
        val answer = client.decode<JsonObject>(
            "POST",
            "/v0/provider-clis/$CODEX/sign-in",
            buildJsonObject {
                put("method", if (loopbackPort == null) "device" else "browser")
                if (loopbackPort != null) put("loopbackPort", loopbackPort)
                put("target", buildJsonObject {
                    if (destination == CloudDestination.Private) put("scope", "private")
                    else put("providerId", "codex")
                })
                put("mutationId", AgentClient.newId())
            },
        )
        CloudSignIn.parse(answer) ?: throw AgentConnectionException(AgentConnectionException.Reason.InvalidResponse)
    }

    /** [cli]'s operation as it stands now; null when it has none. */
    suspend fun signIn(client: AgentClient, cli: String): CloudSignIn? = refusals {
        CloudSignIn.parse(client.decode<JsonObject>("GET", "/v0/provider-clis/$cli"))
    }

    /**
     * Hands ChatGPT's callback to the server (contract §4): the whole
     * address the loopback was called at. A secret: never kept or logged.
     * [mutationId] stays the same across retries of one callback. `409
     * conflict` when nothing waits for one, `400 invalid_request` when it
     * isn't this sign-in's, as a [CloudProviderException].
     */
    suspend fun sendCallback(client: AgentClient, url: String, mutationId: String): CloudSignIn? = refusals {
        CloudSignIn.parse(
            client.decode<JsonObject>(
                "POST",
                "/v0/provider-clis/$CODEX/sign-in/callback",
                buildJsonObject {
                    put("url", url.trim())
                    put("mutationId", mutationId)
                },
            ),
        )
    }

    suspend fun cancel(client: AgentClient, cli: String) {
        client.send("POST", "/v0/provider-clis/$cli/cancel", buildJsonObject { put("mutationId", AgentClient.newId()) })
    }

    /** The connection a credential of [vendor] goes to in [destination]: `private`, or the team's container for that vendor. */
    fun container(destination: CloudDestination, vendor: String): String =
        if (destination == CloudDestination.Private) CloudConnection.PRIVATE else vendor

    /** Events after which the connections may have changed: a credential stored or removed, a sign-in done, a plugin changed, and every reconnect. */
    fun changes(event: AgentEvent): Boolean = event.type == AgentEvent.HELLO || event.type == "config.updated" || event.type == "provider_cli.updated" ||
        event.type == "plugins.changed"

    /**
     * Defines the team's own endpoint [draft] with its key (`PUT
     * /v0/providers/:id`, providers.manage), as desktop's custom provider
     * dialog does. PUT replaces, so an ID already taken is refused here
     * first as [CustomProvider.EXISTS] rather than overwritten.
     */
    suspend fun defineCustom(client: AgentClient, draft: CustomProvider) {
        val path = "/v0/providers/${AgentClient.escape(draft.id.trim())}"
        refusals {
            val taken = try {
                client.send("GET", path)
                true
            } catch (e: AgentApiException) {
                if (e.status == 404) false else throw e
            }
            if (taken) throw CloudProviderException(CustomProvider.EXISTS, "")
            client.send(
                "PUT",
                path,
                buildJsonObject {
                    put("name", draft.name.trim())
                    put("baseUrl", draft.baseUrl.trim())
                    put("protocol", CustomProvider.PROTOCOL)
                    put("models", kotlinx.serialization.json.buildJsonArray {
                        for (model in draft.sent) add(buildJsonObject {
                            put("id", model.id)
                            model.contextWindow?.let { put("contextWindow", it) }
                        })
                    })
                    put("apiKey", draft.apiKey.trim())
                    put("mutationId", AgentClient.newId())
                },
            )
        }
    }

    /**
     * The models an endpoint serves, read by the server (providers.manage):
     * an unsaved form's [baseUrl] and [apiKey], or saved provider
     * [providerId]'s, where a typed address or key stands in for its own.
     * The key goes only for this.
     */
    suspend fun endpointModels(client: AgentClient, baseUrl: String?, apiKey: String?, providerId: String? = null): EndpointModelList {
        val answer = client.decode<JsonObject>(
            "POST",
            "/v0/providers/models",
            buildJsonObject {
                providerId?.let { put("providerId", it) }
                baseUrl?.trim()?.takeIf { it.isNotEmpty() }?.let { put("baseUrl", it) }
                apiKey?.trim()?.takeIf { it.isNotEmpty() }?.let { put("apiKey", it) }
            },
        )
        return EndpointModelList.parse(answer) ?: throw AgentConnectionException(AgentConnectionException.Reason.InvalidResponse)
    }

    /** A refusal that names its kind, as a [CloudProviderException]; the rest as they are. */
    private inline fun <T> refusals(block: () -> T): T = try {
        block()
    } catch (e: AgentApiException) {
        val error = (e.body as? JsonObject)?.get("error")
        val kind = (error as? JsonObject)?.get("code").str ?: (error as? JsonObject)?.get("kind").str ?: e.code
        val message = (error as? JsonObject)?.get("message").str ?: e.message
        if (kind != null && !message.isNullOrBlank() && (e.status in 400..499 || e.status == 501)) throw CloudProviderException(kind, message, e.status) else throw e
    }
}

/**
 * A server's connections as a screen shows them: read at once, and again on
 * every event that may change them ([CloudProviders.changes]); a failed
 * read is tried again after [retryMillis], doubling, up to [retries] times.
 * What the server lets people add is its `capabilities` beside them, else
 * [CloudCapabilities.Permissive]: null only before the first answer.
 */
class CloudProvidersSource(
    private val read: suspend () -> CloudProviderList,
    events: kotlinx.coroutines.flow.SharedFlow<AgentEvent>,
    private val scope: kotlinx.coroutines.CoroutineScope,
    /** The team's own endpoints, counted ([CloudProviders.customCount]) with each read; none asked for when null. */
    private val readCustom: (suspend () -> Int)? = null,
    private val retries: Int = 3,
    private val retryMillis: Long = 1_000,
) {
    sealed interface State {
        data object Loading : State
        data class Loaded(val connections: List<CloudConnection>, val pluginProviders: List<PluginProvider> = emptyList()) : State
        data object Failed : State
    }

    private val state = kotlinx.coroutines.flow.MutableStateFlow<State>(State.Loading)
    val connections: kotlinx.coroutines.flow.StateFlow<State> = state

    private val capabilityState = kotlinx.coroutines.flow.MutableStateFlow<CloudCapabilities?>(null)
    /** What may be added here; null until the first answer, [CloudCapabilities.Permissive] where there is none. */
    val capabilities: kotlinx.coroutines.flow.StateFlow<CloudCapabilities?> = capabilityState

    private val customState = kotlinx.coroutines.flow.MutableStateFlow(0)
    /** How many endpoints of its own the team keeps, as last read ([readCustom]). */
    val customCount: kotlinx.coroutines.flow.StateFlow<Int> = customState

    init {
        scope.launch(start = kotlinx.coroutines.CoroutineStart.UNDISPATCHED) {
            events.collect { if (CloudProviders.changes(it)) reload() }
        }
        scope.launch { reload() }
    }

    fun retry() {
        scope.launch { reload() }
    }

    /**
     * Takes credential [credentialId] out of connection [connectionId] with
     * [delete]: it leaves the list once that is done, and the list is read
     * again. A 404 says someone removed it already: the list is read again
     * and nothing is said, unless the credential is still there. Any other
     * failure is thrown and the list stays as it was.
     */
    suspend fun remove(connectionId: String, credentialId: String, delete: suspend () -> Unit) {
        try {
            delete()
        } catch (e: Exception) {
            val status = (e as? CloudProviderException)?.status ?: (e as? AgentApiException)?.status
            if (status != 404) throw e
            reload()
            val listed = (state.value as? State.Loaded)?.connections.orEmpty().any { c -> c.id == connectionId && c.credentials.any { it.id == credentialId } }
            if (listed) throw e
            return
        }
        (state.value as? State.Loaded)?.let { loaded ->
            state.value = loaded.copy(
                connections = loaded.connections.map { connection ->
                    if (connection.id != connectionId || connection.credentials.none { it.id == credentialId }) return@map connection
                    connection.copy(credentials = connection.credentials.filter { it.id != credentialId }, credentialCount = (connection.credentialCount - 1).coerceAtLeast(0))
                },
            )
        }
        retry()
    }

    private suspend fun reload() {
        readCustom?.let { count ->
            scope.launch {
                try {
                    customState.value = count()
                } catch (e: kotlinx.coroutines.CancellationException) {
                    throw e
                } catch (_: Exception) {
                    // Kept as last read.
                }
            }
        }
        var wait = retryMillis
        for (attempt in 0..retries) {
            try {
                val list = read()
                capabilityState.value = list.capabilities ?: CloudCapabilities.Permissive
                state.value = State.Loaded(list.connections, list.pluginProviders)
                return
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (_: Exception) {
                if (attempt < retries) {
                    kotlinx.coroutines.delay(wait)
                    wait *= 2
                }
            }
        }
        if (capabilityState.value == null) capabilityState.value = CloudCapabilities.Permissive
        state.value = state.value.takeIf { it is State.Loaded } ?: State.Failed
    }
}

/** A subscription sign-in as a screen follows it ([CloudSignInRun]; a debug fixture has its own). */
interface CloudSignInHandle {
    val current: kotlinx.coroutines.flow.StateFlow<CloudSignInRun.State>
    fun start()
    /** The app back in front while ChatGPT's page was open: closed without a callback, it is cancelled. */
    fun browserClosed() {}
    /** A failure seen (its dialog closed): ChatGPT's button is back as it was. */
    fun dismissFailure() {}
    fun close()
}

/**
 * One ChatGPT sign-in from start to its end, as its screen follows
 * it: started, then read every [pollMillis] until it succeeds, fails or is
 * cancelled. Left before then, [close] cancels it on the server.
 *
 * ChatGPT signs in on its own page only (no device code on a phone):
 * [callbacks] listens on the first free port of the server's loopback
 * ([CloudProviders.codexLoopback]) before the start, and the callback is
 * forwarded once. No loopback offered, or no port free, fails as
 * [UNAVAILABLE]. The listener closes at every end: success, failure,
 * cancel, expiry or leaving.
 */
class CloudSignInRun(
    private val client: AgentClient,
    private val scope: kotlinx.coroutines.CoroutineScope,
    private val destination: CloudDestination,
    private val pollMillis: Long = 3_000,
    /** Where leaving's cancel is sent from: it outlives [scope], which goes with the page. */
    private val leaving: kotlinx.coroutines.CoroutineScope = LEAVING,
    /** Told once, as the server says the sign-in succeeded: the account is connected. */
    private val signedIn: () -> Unit = {},
    /** Listens for ChatGPT's callback on this phone; without it ChatGPT can't sign in here. */
    private val callbacks: LoopbackCallbacks? = null,
    private val now: () -> Long = System::currentTimeMillis,
    /** How long a callback may still arrive after the app is back in front ([browserClosed]). */
    private val closedGraceMillis: Long = 1_500,
) : CloudSignInHandle {
    sealed interface State {
        /** Not started: ChatGPT's button, before its tap. */
        data object Idle : State
        data object Starting : State
        /** ChatGPT's page at [url] ([browser]), which calls the app back. */
        data class Waiting(
            val url: String?,
            val userCode: String?,
            val browser: Boolean = false,
        ) : State
        data object Done : State
        /** [code] is the server's error code (`expired`, `sign_in_failed`, …) or [UNAVAILABLE], [message] the server's words. */
        data class Failed(val code: String?, val message: String?) : State
    }

    private val state = kotlinx.coroutines.flow.MutableStateFlow<State>(State.Idle)
    override val current: kotlinx.coroutines.flow.StateFlow<State> = state
    private var operation: String? = null
    private var job: kotlinx.coroutines.Job? = null
    private var listener: LoopbackListener? = null
    /** The loopback was called back for this start: the app coming to the front is then no cancel. */
    private var called = false

    /** Starts it, or again after a failure. */
    override fun start() {
        job?.cancel()
        closeListener()
        operation = null
        called = false
        state.value = State.Starting
        job = scope.launch {
            try {
                val bound = listen() ?: throw CloudProviderException(UNAVAILABLE, "")
                val started = CloudProviders.startSignIn(client, destination, bound.port)
                operation = started.id
                val ready = browserReady(started)
                if (!ready.finished) awaitCallback(ready, bound)
                show(ready)
                while (state.value is State.Starting || state.value is State.Waiting) {
                    kotlinx.coroutines.delay(pollMillis)
                    if (state.value !is State.Starting && state.value !is State.Waiting) break
                    try {
                        CloudProviders.signIn(client, CloudProviders.CODEX)?.takeIf { it.id == operation }?.let(::show)
                    } catch (e: kotlinx.coroutines.CancellationException) {
                        throw e
                    } catch (e: CloudProviderException) {
                        throw e
                    } catch (_: Exception) {
                        // The app in the background while its browser is up drops its link; the next read goes on.
                    }
                }
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: CloudProviderException) {
                trace("Sign-in refused or unavailable")
                state.value = State.Failed(e.kind, e.message.takeIf { it.isNotBlank() })
            } catch (e: Exception) {
                trace("Sign-in failed: ${e.javaClass.simpleName}")
                state.value = State.Failed(null, null)
            } finally {
                closeListener()
                // The callback's wait and the expiry's timer end with it.
                coroutineContext.cancelChildren()
            }
        }
    }

    private fun trace(event: String) {
        callbacks?.trace(event)
    }

    /** The start may acknowledge a running operation before it has an authorization.
     * Keep the same socket and poll that operation until we can arm its callback once. */
    private suspend fun browserReady(started: CloudSignIn): CloudSignIn {
        var current = started
        val ready = kotlinx.coroutines.withTimeoutOrNull(30_000L) {
            while (!current.finished && current.url.isNullOrBlank() && (current.method == null || current.browser)) {
                trace("Awaiting authorization: ${current.status}")
                kotlinx.coroutines.delay(pollMillis.coerceAtMost(1_000L))
                val next = try {
                    CloudProviders.signIn(client, CloudProviders.CODEX)
                } catch (e: kotlinx.coroutines.CancellationException) {
                    throw e
                } catch (e: CloudProviderException) {
                    throw e
                } catch (e: Exception) {
                    trace("Startup poll failed: ${e.javaClass.simpleName}")
                    continue
                }
                if (next?.id == started.id) current = next else trace("No matching operation yet")
            }
            current
        }
        if (ready == null || (!ready.finished && (!ready.browser || ready.url?.let(CloudLoopback::stateOf) == null))) {
            trace(if (ready == null) "Startup timed out" else "Invalid authorization: browser=${ready.browser}, url=${ready.url != null}")
            cancelOnServer()
            throw CloudProviderException(UNAVAILABLE, "")
        }
        if (ready.finished) return ready
        trace("Browser authorization ready")
        return ready.copy(status = CloudSignIn.Status.Waiting)
    }

    /** ChatGPT's loopback, bound on the first of its ports that is free; null where there is none. */
    private suspend fun listen(): LoopbackListener? {
        val callbacks = callbacks ?: return null
        trace("Fetching callback configuration")
        val loopback = try {
            CloudProviders.codexLoopback(client)
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            trace("Configuration request failed: ${e.javaClass.simpleName}")
            null
        }
        if (loopback == null) {
            trace("No callback configuration")
            return null
        }
        val bound = callbacks.bind(loopback)
        trace(if (bound == null) "All callback ports unavailable" else "Listening on port ${bound.port}")
        listener = bound
        return bound
    }

    /**
     * Waits, beside the reads, for OpenAI to call [bound] back with this
     * sign-in's `state`, then forwards what it called once; closes it when
     * the authorization expires.
     */
    private fun kotlinx.coroutines.CoroutineScope.awaitCallback(started: CloudSignIn, bound: LoopbackListener) {
        val expected = started.url?.let(CloudLoopback::stateOf)
        if (expected == null) {
            closeListener()
            return
        }
        launch {
            val url = try {
                bound.await(expected)
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (_: Exception) {
                return@launch
            }
            called = true
            trace("Callback received")
            forward(url)
        }
        started.expiresAt?.let { at ->
            launch {
                kotlinx.coroutines.delay((at - now()).coerceAtLeast(0))
                if (listener === bound) closeListener()
            }
        }
    }

    /** The callback to the server, once: its one mutation ID across retries while the link is down. */
    private suspend fun forward(url: String) {
        val mutationId = AgentClient.newId()
        var wait = 1_000L
        while (state.value !is State.Done && state.value !is State.Failed) {
            try {
                CloudProviders.sendCallback(client, url, mutationId)?.takeIf { it.id == operation }?.let(::show)
                return
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: CloudProviderException) {
                // `conflict`: nothing waits for it, and the next read says how it ended. Anything else ends this one.
                if (e.kind != CONFLICT) {
                    closeListener()
                    cancelOnServer()
                    state.value = State.Failed(e.kind, e.message.takeIf { it.isNotBlank() })
                }
                return
            } catch (_: Exception) {
                kotlinx.coroutines.delay(wait)
                wait = (wait * 2).coerceAtMost(10_000)
            }
        }
    }

    /**
     * ChatGPT's page closed: the app came back to the front with no call
     * from it (a moment allowed for one still on its way). Cancelled on
     * the server, and the button is back as before, with nothing said.
     */
    override fun browserClosed() {
        if ((state.value as? State.Waiting)?.browser != true || called) return
        val waiting = job
        scope.launch {
            kotlinx.coroutines.delay(closedGraceMillis)
            if (job !== waiting || called || (state.value as? State.Waiting)?.browser != true) return@launch
            job?.cancel()
            closeListener()
            cancelOnServer()
            state.value = State.Idle
        }
    }

    override fun dismissFailure() {
        if (state.value is State.Failed) state.value = State.Idle
    }

    /** Leaves it: one not yet finished is cancelled on the server. */
    override fun close() {
        job?.cancel()
        closeListener()
        if (state.value !is State.Done && state.value !is State.Failed) cancelOnServer()
    }

    private fun cancelOnServer() {
        if (operation == null) return
        leaving.launch {
            try {
                CloudProviders.cancel(client, CloudProviders.CODEX)
            } catch (e: Exception) {
                android.util.Log.w("CloudSignIn", "Couldn't cancel the ChatGPT sign-in: ${e.javaClass.simpleName}")
            }
        }
    }

    private fun closeListener() {
        listener?.close()
        listener = null
    }

    private fun show(signIn: CloudSignIn) {
        if (signIn.finished) trace("Operation finished: ${signIn.status}")
        if (signIn.status == CloudSignIn.Status.Succeeded && state.value !is State.Done) signedIn()
        val shown = state.value as? State.Waiting
        state.value = when (signIn.status) {
            CloudSignIn.Status.Succeeded -> State.Done
            CloudSignIn.Status.Failed -> State.Failed(signIn.errorCode, signIn.errorMessage)
            // Cancelled is the person's own doing: ChatGPT's button is back as before, with nothing said.
            CloudSignIn.Status.Cancelled -> State.Idle
            // Exchanging the callback: the page stays as it is.
            CloudSignIn.Status.Running -> shown ?: State.Starting
            CloudSignIn.Status.Waiting -> State.Waiting(signIn.url, signIn.userCode, browser = signIn.browser)
        }
        if (signIn.finished) closeListener()
    }

    companion object {
        /** ChatGPT can't sign in on this phone now: the server offers no loopback, or none of its ports is free. */
        const val UNAVAILABLE = "unavailable_on_phone"
        private const val CONFLICT = "conflict"

        /** A page's scope is cancelled as it goes; a sign-in left open would keep waiting on the server. */
        private val LEAVING = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.SupervisorJob() + kotlinx.coroutines.Dispatchers.IO)
    }
}
