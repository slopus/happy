package com.slopus.happy.agent

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull

/** The permissions a Happy Cloud server's teams grant (`GET /v0/permissions`), as the apps gate their controls by them. */
object Permission {
    const val CONTENT_WRITE = "content.write"
    /** Reading the server's billing and changing how its existing services renew. */
    const val PAYMENTS_MANAGE = "payments.manage"
    /** Admin bots, the Chief of Staff among them, and messages to them. */
    const val BOTS_MANAGE = "bots.manage"
    /** Adding providers to one's own connection ("My account"). */
    const val PROVIDERS_OWN = "providers.own"
    /** Adding providers to the server's connections. */
    const val PROVIDERS_MANAGE = "providers.manage"
    /** Changing the computer's configuration: the default model. */
    const val CONFIG_MANAGE = "config.manage"
    /** Using machines, and adding a private one of one's own. */
    const val COMPUTE_USE = "compute.use"
    /** Adding machines in any mode, editing any, and freeing a held one. */
    const val POOLS_MANAGE = "pools.manage"
    /** Installing, setting up and removing plugins, as MCP servers take it. */
    const val MCP_MANAGE = "mcp.manage"
    /** Changing the server's instructions and security policy ([PolicyDocument]); owners. */
    const val POLICY_EDIT = "policy.edit"
    /** Inviting people, revoking invites, and removing people from the server. */
    const val MEMBERS_MANAGE = "members.manage"
    /** Making, renaming and deleting teams, and putting people in them and taking them out. */
    const val TEAMS_MANAGE = "teams.manage"
    /** Making Happy Messaging channels; members have it by default. */
    const val MESSAGING_CHANNELS_CREATE = "messaging.channels.create"

    /**
     * A server's refusal for want of a permission (`403 { "error":
     * "This needs the <id> permission.", "code": "forbidden" }`). A
     * computer's own `forbidden`, in words of its own, isn't one.
     */
    fun refused(status: Int, code: String?, message: String?): Boolean =
        status == 403 && code == "forbidden" && message != null && message.startsWith("This needs the ") && message.endsWith(" permission.")
}

/**
 * What the person may do on a connection. A Happy Cloud server [gated]s
 * its controls by the [granted] permissions of the person's teams
 * (docs/teams.md); until they are read, or when reading them failed,
 * nothing is granted, so no control shows only to be refused. Any other
 * server decides for itself: nothing gated. Controls follow [granted],
 * not [owner] or [teams]: owners are granted everything. The one
 * exception is the server's read receipts, which the server lets only
 * its [owner] change (Settings › Server).
 */
data class ServerPermissions(
    val gated: Boolean,
    val granted: Set<String> = emptySet(),
    /** Whether the person owns the server: the owner flag, or before teams the owner role. */
    val owner: Boolean = false,
    /** Every team the person is in, nested ones included (`members` always); empty from a server before teams. */
    val teams: Set<String> = emptySet(),
    /** Every permission the server has (`permissions[].id`, its catalog), granted or not: what it serves. Empty where it doesn't say. */
    val known: Set<String> = emptySet(),
) {
    fun allows(permission: String): Boolean = !gated || permission in granted

    /** Whether the server has [permission] at all, for anyone. */
    fun knows(permission: String): Boolean = permission in known

    val canWrite: Boolean get() = allows(Permission.CONTENT_WRITE)

    companion object {
        val Ungated = ServerPermissions(gated = false)
        val Unknown = ServerPermissions(gated = true)

        /**
         * `{ "granted": [id], "owner"?, "teams"?: [id], "role"?, "permissions": [{ "id" }]? }`;
         * null for anything else. A server before teams sends `role` instead of `owner` and `teams`.
         */
        fun parse(body: JsonObject): ServerPermissions? {
            val granted = body["granted"] as? JsonArray ?: return null
            return ServerPermissions(
                gated = true,
                granted = granted.strings(),
                owner = (body["owner"] as? JsonPrimitive)?.booleanOrNull ?: ((body["role"] as? JsonPrimitive)?.contentOrNull == "owner"),
                teams = (body["teams"] as? JsonArray).orEmpty().strings(),
                known = (body["permissions"] as? JsonArray).orEmpty().mapNotNull { ((it as? JsonObject)?.get("id") as? JsonPrimitive)?.takeIf { p -> p.isString }?.contentOrNull }.toSet(),
            )
        }

        private fun List<JsonElement>.strings(): Set<String> = mapNotNull { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.contentOrNull }.toSet()
    }
}

/**
 * A Happy Cloud server's permissions for this person, read on every
 * connect and on `team.*` and `member.updated` events, and `role.*` from a
 * server before teams.
 */
internal class AgentPermissionsSource(
    private val read: suspend () -> JsonObject,
    events: SharedFlow<AgentEvent>,
    private val scope: CoroutineScope,
    /** A failed read is tried again after this, doubling, up to [retries] times; [ServerPermissions.Unknown] meanwhile. */
    private val retries: Int = 3,
    private val retryMillis: Long = 1_000,
) {
    private val state = MutableStateFlow(ServerPermissions.Unknown)
    val permissions: StateFlow<ServerPermissions> = state.asStateFlow()
    private var revision = 0L

    init {
        // Subscribed before the link's first hello can come.
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            // What a team grants, and who is in it, change with team.*; a person's own teams and owner flag with
            // member.updated. A server before teams changes a role (role.*) or gives a member another (member.updated).
            events.collect { if (it.type == AgentEvent.HELLO || it.type.startsWith("team.") || it.type.startsWith("role.") || it.type == "member.updated") reload() }
        }
    }

    /** Read again now where nothing is known yet (onboarding asks as it opens); a known answer is kept. */
    fun refresh() {
        if (state.value == ServerPermissions.Unknown) scope.launch { reload() }
    }

    /** The snapshot gives current grants and ownership. The hello read also supplies teams and known IDs. */
    @Synchronized
    fun bootstrap(answer: JsonObject) {
        val grants = ServerPermissions.parse(answer) ?: return
        revision++
        state.value = grants
    }

    private suspend fun reload() {
        val started = synchronized(this) { ++revision }
        var wait = retryMillis
        for (attempt in 0..retries) {
            val read = try {
                ServerPermissions.parse(read())
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                null
            }
            synchronized(this) {
                if (revision != started) return
                state.value = read ?: ServerPermissions.Unknown
            }
            if (read != null || attempt == retries) return
            kotlinx.coroutines.delay(wait)
            wait *= 2
        }
    }
}
