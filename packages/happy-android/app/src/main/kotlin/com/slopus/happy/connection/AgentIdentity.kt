package com.slopus.happy.connection

import kotlinx.coroutines.CancellationException
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject

/** A paired agent as the phone shows it: its own name and avatar, and how it answers now. */
data class AgentInfo(
    val name: String,
    val thumbhash: String? = null,
    val daemonVersion: String? = null,
    val protocol: Int? = null,
    val avatar: NodeAvatar = NodeAvatar.Unchanged,
    /**
     * `config.node.avatar` where it is an icon, art or emoji (`capabilities.entityAvatarsEverywhere`):
     * how it stands on its tile; null for a picture or none.
     */
    val face: JsonObject? = null,
    /** `config.node.canEdit`: the person may change the server's picture; null from an older server. */
    val canEdit: Boolean? = null,
    /** Health's `capabilities.webSocketTunnels` (edge SSO): tunnels go over WebSockets instead of CONNECT. */
    val webSocketTunnels: Boolean = false,
    /** Health's `instanceId`: the installation's, which external links are locked to (edge SSO §7). Null from an older daemon. */
    val instanceId: String? = null,
    /** Health's `capabilities.search`: `POST /v0/search` answers; an older daemon's search is the phone's alone. */
    val search: Boolean = false,
    /** Health's `capabilities.plugins`: the connection has plugins to list. */
    val plugins: Boolean = false,
    /** Whether this server advertises Spaces. */
    val spaces: Boolean = false,
    /** Health's `capabilities.pipelines`: a Happy Cloud server with pipelines to list. */
    val pipelines: Boolean = false,
    /** Health's `capabilities.features`: feature plugins, `GET /v0/features` and `features.updated`; without it every feature is available. */
    val features: Boolean = false,
    /** Health's `capabilities.providerSignIn`: accounts sign in to a credential the agent owns (Settings › Inference). */
    val providerSignIn: Boolean = false,
    /** Health's `capabilities.artifactImages`: an artifact may carry a picture of its own, set and removed from its page. */
    val artifactImages: Boolean = false,
    /** Health's `capabilities.systemMonitorSurfaces`: the agent serves a System Monitor (Settings › System monitor). */
    val systemMonitorSurfaces: Boolean = false,
    /** Health's `capabilities.hostSystemMonitor`: `GET /v0/system-monitor` reads the machine with no Surface. */
    val hostSystemMonitor: Boolean = false,
    /** Health's `capabilities.taskDrafts`: `POST /v0/tasks` takes `draft: true`, a private task made before its first message. */
    val taskDrafts: Boolean = false,
    /** Health's `capabilities.privateTasks`: new work may be made private, its owner's alone, with a self-destruct timer. */
    val privateTasks: Boolean = false,
    /** Health's `capabilities.pushRegistrations`; null when health wasn't read, and what is known stays. */
    val pushRegistrations: Boolean? = null,
    /** Health's `capabilities.calls`: the server has Happy Calls (shown only with `voice_calls` among the config's `featureFlags` too). */
    val calls: Boolean = false,
    val agentCalls: Boolean = false,
)

/** What `/v0/node/avatar` answered. The ETag, not the ThumbHash, says which bytes these are. */
sealed interface NodeAvatar {
    /** The agent has none (no `config.node.avatar`, or a 404). */
    data object None : NodeAvatar
    /** The bytes the phone holds are still the agent's (a 304), or nothing was asked. */
    data object Unchanged : NodeAvatar
    class Picture(val bytes: ByteArray, val etag: String?) : NodeAvatar
}

/**
 * Health, then `config.node` (happy-agent API.md, "Node configuration"),
 * and the node's picture when it has one, with the paired device token. 401
 * or 403 means the phone was removed on the agent:
 * [AgentConnectionException.Reason.Revoked].
 */
/** Whether [avatar], an entity's `avatar`, is an icon, art or emoji rather than a picture. */
internal fun isFace(avatar: JsonObject): Boolean =
    (avatar["kind"] as? kotlinx.serialization.json.JsonPrimitive)?.content in setOf("icon", "art", "emoji")

object AgentIdentity {
    /** The oldest daemon protocol the phone talks to. */
    const val MIN_PROTOCOL = 27

    /** The largest picture kept, as iOS's AgentIdentity. */
    private const val MAX_AVATAR_BYTES = 8 * 1024 * 1024

    @Serializable private class Version(val protocol: Int, val daemon: String? = null)
    @Serializable private class Capabilities(val webSocketTunnels: Boolean = false, val search: Boolean = false, val plugins: Boolean = false, val spaces: Boolean = false, val pipelines: Boolean = false, val features: Boolean = false, val providerSignIn: Boolean = false, val artifactImages: Boolean = false, val systemMonitorSurfaces: Boolean = false, val hostSystemMonitor: Boolean = false, val pushRegistrations: Boolean = false, val taskDrafts: Boolean = false, val privateTasks: Boolean = false, val calls: Boolean = false, val agentCalls: Boolean = false)
    @Serializable private class Health(val ready: Boolean, val version: Version, val capabilities: Capabilities? = null, val instanceId: String? = null)
    @Serializable private class Node(val name: String, val avatar: JsonObject? = null, val canEdit: Boolean? = null) {
        val thumbhash: String? get() = (avatar?.get("thumbhash") as? kotlinx.serialization.json.JsonPrimitive)?.takeIf { it.isString }?.content
        /** An icon, art or emoji, as [AgentInfo.face] keeps it. */
        val face: JsonObject? get() = avatar?.takeIf(::isFace)
        /** An emoji has no picture to read: `GET /v0/node/avatar` answers 404. */
        val emoji: Boolean get() = face?.let { (it["kind"] as? kotlinx.serialization.json.JsonPrimitive)?.content } == "emoji"
    }
    @Serializable private class Config(val node: Node? = null)
    @Serializable private class ConfigResponse(val config: Config)

    private val json = Json { ignoreUnknownKeys = true }

    /** One request to the agent, authorized: what [refresh] reads with. */
    fun interface Requester {
        suspend fun request(method: String, path: String, headers: Map<String, String>, category: RequestCategory): TransportResponse
    }

    /**
     * [etag] is the picture's the phone holds, asked with `If-None-Match` so
     * unchanged bytes aren't sent again. An [oauth] team server's refusals
     * follow [SignInRule]: SignInRequired, never Revoked.
     */
    suspend fun refresh(transport: Transport, token: String, fallbackName: String, etag: String? = null, oauth: Boolean = false): AgentInfo =
        refresh(Requester { method, path, headers, category -> transport.request(method, path, token, headers = headers, category = category) }, fallbackName, etag, oauth)

    suspend fun refresh(requester: Requester, fallbackName: String, etag: String? = null, oauth: Boolean = false): AgentInfo {
        fun checked(response: TransportResponse) = check(response, oauth)
        val health = json.decodeOrInvalid<Health>(checked(requester.request("GET", "/v0/health", emptyMap(), RequestCategory.Query)))
        if (health.version.protocol < MIN_PROTOCOL) throw AgentConnectionException(AgentConnectionException.Reason.UpdateRequired)
        if (!health.ready) throw AgentConnectionException(AgentConnectionException.Reason.Unavailable)
        val config = requester.request("GET", "/v0/config", emptyMap(), RequestCategory.Query)
        // A team member may not read the node's configuration: the server goes by the name it was added under.
        val node = if (oauth && config.status != 200 && !SignInRule.requiresSignIn(config)) null
            else json.decodeOrInvalid<ConfigResponse>(checked(config)).config.node
        val name = node?.name?.takeIf { it.isNotEmpty() && it.codePointCount(0, it.length) <= 128 && it.none(Char::isISOControl) }
        if (node != null && name == null) throw AgentConnectionException(AgentConnectionException.Reason.InvalidResponse)
        return AgentInfo(
            name = name ?: fallbackName,
            thumbhash = node?.thumbhash,
            face = node?.face,
            canEdit = node?.canEdit,
            daemonVersion = health.version.daemon,
            protocol = health.version.protocol,
            avatar = when {
                node == null -> NodeAvatar.Unchanged
                node.avatar == null || node.emoji -> NodeAvatar.None
                else -> avatar(requester, etag, oauth)
            },
            webSocketTunnels = health.capabilities?.webSocketTunnels == true,
            // Anything but a well-formed id is as good as none: no external link is offered.
            instanceId = health.instanceId?.takeIf(com.slopus.happy.agent.HappyUrls::isInstanceId),
            search = health.capabilities?.search == true,
            plugins = health.capabilities?.plugins == true,
            spaces = health.capabilities?.spaces == true,
            pipelines = health.capabilities?.pipelines == true,
            features = health.capabilities?.features == true,
            providerSignIn = health.capabilities?.providerSignIn == true,
            artifactImages = health.capabilities?.artifactImages == true,
            systemMonitorSurfaces = health.capabilities?.systemMonitorSurfaces == true,
            hostSystemMonitor = health.capabilities?.hostSystemMonitor == true,
            taskDrafts = health.capabilities?.taskDrafts == true,
            privateTasks = health.capabilities?.privateTasks == true,
            pushRegistrations = health.capabilities?.pushRegistrations == true,
            calls = health.capabilities?.calls == true,
            agentCalls = health.capabilities?.agentCalls == true,
        )
    }

    /**
     * The node's picture. Only a refusal (401/403) fails the refresh: a
     * picture that can't be read, or isn't one, leaves the kept one as it is.
     */
    internal suspend fun avatar(requester: Requester, etag: String?, oauth: Boolean): NodeAvatar {
        val image = try {
            requester.request("GET", "/v0/node/avatar", etag?.let { mapOf("If-None-Match" to it) } ?: emptyMap(), RequestCategory.Picture)
        } catch (e: CancellationException) {
            throw e
        } catch (e: AgentConnectionException) {
            if (e.reason == AgentConnectionException.Reason.SignInRequired) throw e
            return NodeAvatar.Unchanged
        } catch (_: Exception) {
            return NodeAvatar.Unchanged
        }
        if (oauth && SignInRule.requiresSignIn(image)) throw AgentConnectionException(AgentConnectionException.Reason.SignInRequired)
        return when (image.status) {
            401, 403 -> if (oauth) NodeAvatar.Unchanged else throw AgentConnectionException(AgentConnectionException.Reason.Revoked)
            200 -> if (image.body.size <= MAX_AVATAR_BYTES && image.headers["content-type"]?.lowercase()?.startsWith("image/") == true) {
                NodeAvatar.Picture(image.body, image.headers["etag"])
            } else {
                NodeAvatar.Unchanged
            }
            404 -> NodeAvatar.None
            else -> NodeAvatar.Unchanged
        }
    }

    /** The live session gets identity from the same snapshot as home. */
    internal fun bootstrap(health: JsonObject?, config: JsonObject?, fallbackName: String): AgentInfo {
        val state = health?.let { json.decodeFromString<Health>(it.toString()) }
        if (state != null && state.version.protocol < MIN_PROTOCOL) throw AgentConnectionException(AgentConnectionException.Reason.UpdateRequired)
        if (state != null && !state.ready) throw AgentConnectionException(AgentConnectionException.Reason.Unavailable)
        val node = config?.let { json.decodeFromString<Config>(it.toString()).node }
        val name = node?.name?.takeIf { it.isNotEmpty() && it.codePointCount(0, it.length) <= 128 && it.none(Char::isISOControl) }
        if (node != null && name == null) throw AgentConnectionException(AgentConnectionException.Reason.InvalidResponse)
        return AgentInfo(
            name = name ?: fallbackName,
            thumbhash = node?.thumbhash,
            face = node?.face,
            canEdit = node?.canEdit,
            daemonVersion = state?.version?.daemon,
            protocol = state?.version?.protocol,
            avatar = if (node != null && (node.avatar == null || node.emoji)) NodeAvatar.None else NodeAvatar.Unchanged,
            webSocketTunnels = state?.capabilities?.webSocketTunnels == true,
            instanceId = state?.instanceId?.takeIf(com.slopus.happy.agent.HappyUrls::isInstanceId),
            search = state?.capabilities?.search == true,
            plugins = state?.capabilities?.plugins == true,
            spaces = state?.capabilities?.spaces == true,
            pipelines = state?.capabilities?.pipelines == true,
            features = state?.capabilities?.features == true,
            providerSignIn = state?.capabilities?.providerSignIn == true,
            artifactImages = state?.capabilities?.artifactImages == true,
            systemMonitorSurfaces = state?.capabilities?.systemMonitorSurfaces == true,
            hostSystemMonitor = state?.capabilities?.hostSystemMonitor == true,
            taskDrafts = state?.capabilities?.taskDrafts == true,
            privateTasks = state?.capabilities?.privateTasks == true,
            pushRegistrations = state?.let { it.capabilities?.pushRegistrations == true },
            calls = state?.capabilities?.calls == true,
            agentCalls = state?.capabilities?.agentCalls == true,
        )
    }

    private fun check(response: TransportResponse, oauth: Boolean): TransportResponse {
        if (oauth && SignInRule.requiresSignIn(response)) throw AgentConnectionException(AgentConnectionException.Reason.SignInRequired)
        if (!oauth && (response.status == 401 || response.status == 403)) throw AgentConnectionException(AgentConnectionException.Reason.Revoked)
        if (response.status != 200) throw AgentConnectionException(AgentConnectionException.Reason.Unavailable)
        return response
    }

    private inline fun <reified T> Json.decodeOrInvalid(response: TransportResponse): T = try {
        decodeFromString<T>(response.text)
    } catch (_: Exception) {
        throw AgentConnectionException(AgentConnectionException.Reason.InvalidResponse)
    }
}
