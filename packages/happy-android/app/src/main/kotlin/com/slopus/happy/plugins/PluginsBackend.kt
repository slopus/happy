package com.slopus.happy.plugins

import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.agent.decode
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.bool
import com.slopus.happy.chat.num
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject

/**
 * One connection's plugin API. A Happy Cloud server and a Happy Agent host
 * speak different wires under the same `/v0/plugins`; each has its own
 * backend and the screens see only this. Every write throws a
 * [PluginsException]; the source reads the list again after it settles.
 */
interface PluginsBackend {
    /** The catalog and installations; null where the connection has no plugins at all (`404`/`501`). */
    suspend fun read(): PluginsSnapshot?

    /** Installs [plugin] and answers the new installation's ID: the person's [own], the team's (false), or as the plugin says (null). */
    suspend fun install(plugin: Plugin, own: Boolean? = null): String

    /** Removes an installation with its secrets; one already gone counts as removed. */
    suspend fun remove(installationId: String)

    /**
     * Signs an installation in with a fields method. Null once it is done;
     * the ID of the OAuth method to go on with when what the form names
     * signs people in (`409 sign_in_required`).
     */
    suspend fun configure(installationId: String, methodId: String, values: Map<String, String>): String?

    /** Starts an OAuth sign-in and answers the `https` page to send the person to. */
    suspend fun connect(installationId: String, methodId: String): String

    /** Forgets [connectionId]'s secret, or every one of the installation's when null. */
    suspend fun disconnect(installationId: String, connectionId: String? = null)

    /** The accounts an installation signed in to; empty where the server doesn't say. */
    suspend fun connections(installationId: String): List<PluginConnection>

    /**
     * How much of each tool group [installationId] lets agents use by
     * default, by group ID; null where the server doesn't say (no store
     * groups, or a host without them).
     */
    suspend fun toolGroups(installationId: String): Map<String, GroupState>? = null

    /** Lets agents use exactly [groupIds]' tools by default. */
    suspend fun setToolGroups(installationId: String, groupIds: List<String>) {
        throw PluginsException(PluginRefusal.Unsupported)
    }

    /** The endpoints a setup may use, for the person's [own] installation or the team's; null where the server doesn't list them. */
    suspend fun endpoints(own: Boolean): List<EndpointOption>? = null

    /** What an installation is set up with now, to start its form from; empty where the server doesn't say. */
    suspend fun currentSetup(installationId: String): CurrentSetup = CurrentSetup()

    /** Whether [event] may have changed what [endpoints] answers. */
    fun changesEndpoints(event: AgentEvent): Boolean = false

    /** Whether [event] may have changed what [read] answers. */
    fun changes(event: AgentEvent): Boolean
}

/**
 * A Happy Cloud server's plugins (happy-cluster API.md, "Plugins"):
 * compiled into the server, installed for the team. Members read the
 * catalog; installations and their writes take `mcp.manage`, which
 * [canManage] answers where the installations list doesn't say itself.
 * A feature plugin (`kind: "feature"`, "Feature plugins") is the person's
 * own: listed with whether they have it (`installed`), its installation's
 * ID the plugin's, installed and uninstalled by any member through the
 * same routes.
 */
class ClusterPlugins(
    private val client: AgentClient,
    private val canManage: () -> Boolean,
) : PluginsBackend {
    override suspend fun read(): PluginsSnapshot? {
        val catalog = try {
            client.decode<JsonObject>("GET", "/v0/plugins")
        } catch (e: AgentApiException) {
            if (e.status == 404 || e.status == 501) return null
            throw e
        }
        val listed = try {
            client.decode<JsonObject>("GET", "/v0/plugins/installations")
        } catch (e: AgentApiException) {
            // A member without mcp.manage on a server that keeps installations to managers.
            if (e.status == 403) null else throw e
        }
        val listing = catalog["plugins"].arr.orEmpty().mapNotNull { it.obj }
        val plugins = listing.mapNotNull(::plugin).sortedWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.name })
        val installations = listed?.get("installations").arr.orEmpty().mapNotNull { it.obj?.let(::installation) }
        return PluginsSnapshot(
            plugins = plugins,
            installations = installations + ownFeatures(listing, installations),
            canManage = listed?.get("canManage").bool ?: canManage(),
            memberInstallations = listed?.get("memberInstallations").arr.orEmpty().mapNotNull { it.obj?.let(::memberInstallation) },
            custom = catalog["customPlugins"].arr.orEmpty().mapNotNull { it.obj?.let(::custom) }.sortedWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.name }),
        )
    }

    override suspend fun install(plugin: Plugin, own: Boolean?): String = refusals {
        val body = buildJsonObject {
            put("plugin", plugin.id)
            own?.let { put("private", it) }
        }
        val answer = client.decode<JsonObject>("POST", INSTALLATIONS, body)
        answer["installation"].obj?.get("id").str ?: throw PluginsException(PluginRefusal.Failed)
    }

    override suspend fun remove(installationId: String) {
        try {
            refusals { client.send("DELETE", installation(installationId)) }
        } catch (e: PluginsException) {
            if (e.refusal != PluginRefusal.NotFound) throw e
        }
    }

    override suspend fun configure(installationId: String, methodId: String, values: Map<String, String>): String? = refusals {
        try {
            client.send(
                "POST",
                "${installation(installationId)}/configure",
                buildJsonObject {
                    put("method", methodId)
                    putJsonObject("values") { values.forEach { (key, value) -> put(key, value) } }
                },
            )
            null
        } catch (e: AgentApiException) {
            e.body.obj?.get("method").str?.takeIf { e.status == 409 && e.code == "sign_in_required" && it.isNotEmpty() } ?: throw e
        }
    }

    override suspend fun connect(installationId: String, methodId: String): String = refusals {
        val answer = client.decode<JsonObject>("POST", "${installation(installationId)}/connect", buildJsonObject { put("method", methodId) })
        answer["authorizeUrl"].str?.takeIf { it.startsWith("https://") } ?: throw PluginsException(PluginRefusal.Failed)
    }

    override suspend fun disconnect(installationId: String, connectionId: String?) {
        refusals {
            client.send("POST", "${installation(installationId)}/disconnect", buildJsonObject { connectionId?.let { put("secretId", it) } })
        }
    }

    override suspend fun connections(installationId: String): List<PluginConnection> = try {
        client.decode<JsonObject>("GET", installation(installationId))["connections"].arr.orEmpty().mapNotNull { element ->
            val entry = element.obj ?: return@mapNotNull null
            val id = entry["id"].str ?: return@mapNotNull null
            PluginConnection(id, entry["name"].str ?: id, entry["description"].str.orEmpty())
        }
    } catch (e: AgentApiException) {
        if (e.status == 404 || e.status == 405 || e.status == 501) emptyList() else throw e
    }

    override suspend fun toolGroups(installationId: String): Map<String, GroupState>? = try {
        val defaults = client.decode<JsonObject>("GET", "${installation(installationId)}/default-tools")["defaults"].obj
        defaults?.get("groups").arr?.mapNotNull { element ->
            val group = element.obj ?: return@mapNotNull null
            val id = group["id"].str ?: return@mapNotNull null
            id to when (group["state"].str) {
                "on" -> GroupState.On
                "off" -> GroupState.Off
                else -> GroupState.Partial
            }
        }?.toMap()?.takeIf { it.isNotEmpty() }
    } catch (e: AgentApiException) {
        if (e.status == 404 || e.status == 405 || e.status == 501) null else throw e
    }

    override suspend fun setToolGroups(installationId: String, groupIds: List<String>) {
        refusals {
            client.send(
                "PUT",
                "${installation(installationId)}/default-tools",
                buildJsonObject { putJsonArray("groups") { groupIds.forEach { add(JsonPrimitive(it)) } } },
            )
        }
    }

    override suspend fun endpoints(own: Boolean): List<EndpointOption>? = try {
        client.decode<JsonObject>("GET", "/v0/plugins/endpoint-options?owner=${if (own) "me" else "team"}")["options"].arr.orEmpty()
            .mapNotNull { it.obj?.let(::endpoint) }.distinctBy { it.secretId }
    } catch (e: AgentApiException) {
        if (e.status == 404 || e.status == 405 || e.status == 501) null else throw e
    }

    override suspend fun currentSetup(installationId: String): CurrentSetup {
        val answer = client.decode<JsonObject>("GET", installation(installationId))
        fun texts(key: String) = answer[key].obj.orEmpty().mapNotNull { (field, value) -> value.str?.takeIf { it.isNotEmpty() }?.let { field to it } }.toMap()
        return CurrentSetup(texts("endpoints"), texts("values"))
    }

    // A change of policy may send none of these: the list is read again whenever it opens too.
    override fun changesEndpoints(event: AgentEvent): Boolean = event.type == AgentEvent.HELLO || event.type == "tunnels.changed" ||
        event.type == "cluster_secrets.changed" || event.type.startsWith("cluster_secret.") || event.type == "policies.changed"

    override fun changes(event: AgentEvent): Boolean = event.type == AgentEvent.HELLO || event.type == "plugins.changed" ||
        event.type.startsWith("team.") || event.type.startsWith("role.") || event.type == "member.updated"

    private fun installation(id: String) = "$INSTALLATIONS/${AgentClient.escape(id)}"

    internal companion object {
        const val INSTALLATIONS = "/v0/plugins/installations"

        /** happy-cluster API.md, "Feature plugins": `kind` of one of Happy's own features; any other is an integration. */
        const val FEATURE = "feature"

        fun image(json: JsonElement?): PluginImage? {
            val image = json.obj ?: return null
            val digest = image["digest"].str?.takeIf { it.isNotEmpty() } ?: return null
            return PluginImage("/v0/plugins/images/${AgentClient.escape(digest)}", image["thumbhash"].str?.takeIf { it.isNotEmpty() })
        }

        fun plugin(json: JsonObject): Plugin? {
            val id = json["id"].str?.takeIf { it.isNotEmpty() } ?: return null
            val auth = json["auth"].obj
            return Plugin(
                key = id,
                id = id,
                name = json["name"].str?.takeIf { it.isNotEmpty() } ?: id,
                description = json["description"].str.orEmpty(),
                version = json["version"].str.orEmpty(),
                image = image(json["image"]),
                tools = json["tools"].arr.orEmpty().mapNotNull { tool ->
                    val name = tool.obj?.get("name").str ?: return@mapNotNull null
                    PluginTool(name, tool.obj?.get("summary").str.orEmpty())
                },
                authRequired = auth?.get("required").bool == true,
                authMethods = auth?.get("methods").arr.orEmpty().mapNotNull { it.obj?.let(::method) },
                installability = Installability.Installable,
                // A feature plugin is the person's own: theirs installed or not, never twice.
                multiInstance = json["kind"].str != FEATURE,
                feature = json["kind"].str == FEATURE,
                store = json["store"].obj?.let(::store),
                install = json["install"].obj?.let(::install),
                sharing = PluginSharing.of(json["sharing"].str).takeIf { json["kind"].str != FEATURE },
            )
        }

        /** One of `customPlugins`; one without an installation ID, from before they had it, is left out. */
        fun custom(json: JsonObject): CustomPlugin? {
            val id = json["id"].str?.takeIf { it.isNotEmpty() } ?: return null
            return CustomPlugin(
                id = id,
                installationId = json["installationId"].str?.takeIf { it.isNotEmpty() } ?: return null,
                name = json["name"].str?.takeIf { it.isNotEmpty() } ?: id,
                description = json["description"].str.orEmpty(),
                image = image(json["image"]),
                own = json["owner"].str == "me",
            )
        }

        fun install(json: JsonObject): PluginInstall? {
            val state = when (json["state"].str) {
                "notInstalled" -> PluginInstall.State.NotInstalled
                "needsSetup" -> PluginInstall.State.NeedsSetup
                "ready" -> PluginInstall.State.Ready
                else -> return null
            }
            return PluginInstall(state, json["installationId"].str?.takeIf { it.isNotEmpty() })
        }

        /** `plugin.store`; one without its tagline or category is no store page. */
        fun store(json: JsonObject): PluginStore? {
            val tagline = json["tagline"].str?.takeIf { it.isNotBlank() } ?: return null
            val category = json["category"].obj ?: return null
            val publisher = json["publisher"].obj
            val pricing = json["pricing"].obj
            return PluginStore(
                tagline = tagline,
                category = StoreCategory(
                    id = category["id"].str ?: return null,
                    title = category["title"].str ?: category["id"].str.orEmpty(),
                    order = category["order"].num?.toInt() ?: Int.MAX_VALUE,
                ),
                publisher = StorePublisher(
                    name = publisher?.get("name").str.orEmpty(),
                    url = publisher?.get("url").str?.takeIf { it.startsWith("https://") },
                    builtIn = publisher?.get("builtIn").bool == true,
                ),
                pricing = StorePricing(
                    kind = when (pricing?.get("kind").str) {
                        "payPerUse" -> StorePricing.Kind.PayPerUse
                        "ownAccount" -> StorePricing.Kind.OwnAccount
                        else -> StorePricing.Kind.Free
                    },
                    note = pricing?.get("note").str?.takeIf { it.isNotBlank() },
                ),
                about = json["about"].str.orEmpty(),
                facts = json["facts"].arr.orEmpty().mapNotNull { element ->
                    val fact = element.obj ?: return@mapNotNull null
                    StoreFact(fact["label"].str ?: return@mapNotNull null, fact["value"].str ?: return@mapNotNull null, fact["detail"].str?.takeIf { it.isNotBlank() })
                },
                previews = json["previews"].arr.orEmpty().mapNotNull { element ->
                    val preview = element.obj ?: return@mapNotNull null
                    StorePreview(preview["platform"].str == "phone", asset(preview["image"]) ?: return@mapNotNull null, preview["caption"].str?.takeIf { it.isNotBlank() })
                },
                featured = json["featured"].obj?.let { featured ->
                    asset(featured["image"])?.let { StoreFeatured(featured["eyebrow"].str.orEmpty(), featured["headline"].str.orEmpty(), it) }
                },
                toolGroups = json["toolGroups"].arr.orEmpty().mapNotNull { element ->
                    val group = element.obj ?: return@mapNotNull null
                    ToolGroup(
                        id = group["id"].str ?: return@mapNotNull null,
                        title = group["title"].str.orEmpty(),
                        description = group["description"].str.orEmpty(),
                        icon = group["icon"].str.orEmpty(),
                        tools = group["tools"].arr.orEmpty().mapNotNull { tool ->
                            val entry = tool.obj ?: return@mapNotNull null
                            val name = entry["name"].str ?: return@mapNotNull null
                            GroupTool(name, entry["title"].str?.takeIf { it.isNotBlank() } ?: name, entry["description"].str?.takeIf { it.isNotBlank() })
                        },
                    )
                },
                methods = json["methods"].arr.orEmpty().mapNotNull { element ->
                    val method = element.obj ?: return@mapNotNull null
                    StoreMethod(
                        id = method["id"].str ?: return@mapNotNull null,
                        summary = method["summary"].str.orEmpty(),
                        recommended = method["recommended"].bool == true,
                        setupGuide = method["setupGuide"].obj?.let { guide ->
                            SetupGuide(
                                markdown = guide["markdown"].str.orEmpty(),
                                link = guide["link"].obj?.let { link ->
                                    val url = link["url"].str?.takeIf { it.startsWith("https://") } ?: return@let null
                                    GuideLink(link["label"].str ?: url, url)
                                },
                                assets = guide["assets"].arr.orEmpty().mapNotNull(::asset),
                            )
                        },
                    )
                },
            )
        }

        /** A store asset, served by digest from the plugin pictures' route. */
        fun asset(json: JsonElement?): StoreAsset? {
            val asset = json.obj ?: return null
            val digest = asset["digest"].str?.takeIf { it.isNotEmpty() } ?: return null
            return StoreAsset(
                name = asset["name"].str.orEmpty(),
                video = asset["kind"].str == "video",
                image = PluginImage("/v0/plugins/images/${AgentClient.escape(digest)}", asset["thumbhash"].str?.takeIf { it.isNotEmpty() }),
                mime = asset["mime"].str.orEmpty(),
                width = asset["width"].num?.toInt()?.takeIf { it > 0 } ?: 1,
                height = asset["height"].num?.toInt()?.takeIf { it > 0 } ?: 1,
                poster = asset(asset["poster"]),
            )
        }

        /**
         * The feature plugins the catalog says the person has (`installed`)
         * that [listed] doesn't hold, as their installations: a member whose
         * role can't read the installations still has their own.
         */
        fun ownFeatures(catalog: List<JsonObject>, listed: List<PluginInstallation>): List<PluginInstallation> = catalog.mapNotNull { json ->
            val plugin = plugin(json)?.takeIf { it.feature && json["installed"].bool == true } ?: return@mapNotNull null
            if (listed.any { it.pluginKey == plugin.key }) return@mapNotNull null
            PluginInstallation(
                id = plugin.id, pluginKey = plugin.key, name = plugin.name, ordinal = 1, label = null,
                status = InstallationStatus.Active, authMethod = null, image = plugin.image, available = true, feature = true,
            )
        }

        fun method(json: JsonObject): PluginAuthMethod? {
            val id = json["id"].str?.takeIf { it.isNotEmpty() } ?: return null
            val label = json["label"].str?.takeIf { it.isNotEmpty() } ?: id
            return when (json["type"].str) {
                "oauth" -> PluginAuthMethod.OAuth(id, label, json["scopes"].arr.orEmpty().mapNotNull { it.str }, json["after"].str?.takeIf { it.isNotEmpty() })
                "fields" -> PluginAuthMethod.Fields(
                    id,
                    label,
                    json["fields"].arr.orEmpty().mapNotNull { element ->
                        val field = element.obj ?: return@mapNotNull null
                        val key = field["key"].str?.takeIf { it.isNotEmpty() } ?: return@mapNotNull null
                        PluginField(
                            key = key,
                            label = field["label"].str?.takeIf { it.isNotEmpty() } ?: key,
                            help = field["help"].str.orEmpty(),
                            required = field["required"].bool == true,
                            secret = field["secret"].bool == true,
                            multiline = field["multiline"].bool == true,
                            kind = if (field["kind"].str == "endpoint") PluginFieldKind.Endpoint else PluginFieldKind.Text,
                        )
                    },
                )
                else -> null
            }
        }

        fun endpoint(json: JsonObject): EndpointOption? {
            val id = json["secretId"].str?.takeIf { it.isNotEmpty() } ?: return null
            val host = json["host"].str.orEmpty()
            return EndpointOption(
                secretId = id,
                name = json["name"].str?.takeIf { it.isNotBlank() } ?: host,
                host = host,
                port = json["port"].num?.toInt() ?: 443,
                tunnel = json["tunnel"].obj?.let { EndpointTunnel(it["name"].str.orEmpty(), it["online"].bool == true) },
                problem = if (json["usable"].bool == true) null else when (json["reason"].str) {
                    "personal" -> EndpointProblem.Personal
                    "several_hosts" -> EndpointProblem.SeveralHosts
                    "tunnel_removed" -> EndpointProblem.TunnelRemoved
                    else -> EndpointProblem.Other
                },
            )
        }

        fun installation(json: JsonObject): PluginInstallation? {
            val id = json["id"].str?.takeIf { it.isNotEmpty() } ?: return null
            val plugin = json["plugin"].str?.takeIf { it.isNotEmpty() } ?: return null
            return PluginInstallation(
                id = id,
                pluginKey = plugin,
                name = json["pluginName"].str?.takeIf { it.isNotEmpty() } ?: plugin,
                ordinal = json["ordinal"].num?.toInt() ?: 1,
                label = json["label"].str?.takeIf { it.isNotEmpty() },
                status = when {
                    json["status"].str == "active" -> InstallationStatus.Active
                    json["reason"].str == "method_unavailable" -> InstallationStatus.MethodUnavailable
                    else -> InstallationStatus.NeedsSetup
                },
                authMethod = json["authMethod"].str?.takeIf { it.isNotEmpty() },
                image = image(json["image"]),
                available = json["available"].bool != false,
                feature = json["kind"].str == FEATURE,
                presentedName = json["presentation"].obj?.get("name").str?.takeIf { it.isNotEmpty() },
                ownerUserId = json["ownerUserId"].str?.takeIf { it.isNotEmpty() },
                enabled = json["enabled"].bool != false,
                connectedTo = connectedTo(json),
                connectedBy = json["connectedBy"].obj?.let { by ->
                    Connector(by["userId"].str?.takeIf { it.isNotEmpty() } ?: return@let null, by["name"].str?.takeIf { it.isNotEmpty() } ?: return@let null)
                },
            )
        }

        private fun connectedTo(json: JsonObject): List<String> = json["connectedTo"].arr.orEmpty().mapNotNull { it.str?.takeIf(String::isNotEmpty) }

        fun memberInstallation(json: JsonObject): MemberInstallation? = MemberInstallation(
            pluginKey = json["plugin"].str?.takeIf { it.isNotEmpty() } ?: return null,
            userId = json["userId"].str?.takeIf { it.isNotEmpty() } ?: return null,
            name = json["name"].str?.takeIf { it.isNotEmpty() },
            status = if (json["status"].str == "active") InstallationStatus.Active else InstallationStatus.NeedsSetup,
            enabled = json["enabled"].bool != false,
            label = json["label"].str?.takeIf { it.isNotEmpty() },
            presentedName = json["presentation"].obj?.get("name").str?.takeIf { it.isNotEmpty() },
            connectedTo = connectedTo(json),
        )

        /** A refusal as a [PluginsException]; an unreachable server or a garbled answer is [PluginRefusal.Failed]. */
        suspend fun <T> refusals(block: suspend () -> T): T = try {
            block()
        } catch (e: CancellationException) {
            throw e
        } catch (e: PluginsException) {
            throw e
        } catch (e: AgentApiException) {
            val fields = e.body.obj?.get("fields").obj?.mapNotNull { (key, value) -> value.str?.let { key to it } }?.toMap()
            throw PluginsException(
                when {
                    e.code == "invalid_fields" && fields != null -> PluginRefusal.Fields(fields)
                    e.status == 403 -> PluginRefusal.Forbidden
                    e.status == 404 -> PluginRefusal.NotFound
                    e.status == 501 -> PluginRefusal.Unsupported
                    // What it was to reach isn't there (a tunnel offline, a service down): the server says which.
                    (e.status in 400..499 || e.code == "provider_unavailable") && !e.message.isNullOrBlank() -> PluginRefusal.Said(e.message!!)
                    else -> PluginRefusal.Failed
                },
            )
        } catch (_: Exception) {
            throw PluginsException(PluginRefusal.Failed)
        }
    }
}
