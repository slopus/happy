package com.slopus.happy.connection

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.UUID

/**
 * A sign-in for one member of one Happy Cloud server. The code names neither.
 * [server] is what the person chooses by: its title, `@name` and picture.
 */
internal class DesktopTenant(val server: CloudServer, val open: suspend () -> DesktopSession)

/**
 * The grant a request is asked about and approved under. [keep] runs when
 * Approve is pressed, before anything is sent: it answers with the grant to
 * approve under, one the phone keeps as its own connection to the server
 * ([connection]), since the server checks that grant's family again when
 * the computer collects its sign-in, seconds later. So a grant something
 * was sent to approve under is never revoked here. [discard] lets go of one
 * nothing was approved under (Cancel, a newer code, a failure before
 * Approve): a kept connection's does nothing.
 */
internal class DesktopSession(
    val origin: AgentOrigin,
    val token: AccessToken,
    val serverId: String? = null,
    val current: () -> Boolean,
    /** The phone's connection this grant is, once it is one. */
    val connection: String? = null,
    /** Whether [keep] added [connection] to the phone, rather than finding it there. */
    val added: Boolean = false,
    val keep: (suspend () -> DesktopSession)? = null,
    val discard: () -> Unit = {},
)

/** What the server says of a computer's sign-in, and the four emoji the computer shows: compared on this phone before anything is approved. */
internal class DesktopPreview(val computerName: String, val accountLabel: String, val serverName: String, val expiresAt: Long, val emoji: List<String>)

internal enum class DesktopIssue { Invalid, Expired, SignIn, Denied, Unavailable }
internal class DesktopFailure(val issue: DesktopIssue) : Exception(issue.name)

/**
 * The servers a request may be approved for. A member's connection already
 * on the phone ([saved]) survives process death and is approved under its
 * own grant, read again (and refreshed) as Approve is pressed. A fresh
 * account sign-in ([signedIn]) asks about the code under a grant of its
 * own, which Approve first makes the phone's connection to that server, as
 * opening it from Your servers would: the person is then signed in there on
 * the phone too, and the computer's sign-in has a live grant behind it.
 */
internal class DesktopTenants(private val account: CloudAccount, private val connections: AgentConnections, private val auth: ServerAuthClient) {
    private fun matches(credential: OAuthCredential?, origin: AgentOrigin, userId: String?) = credential != null && account.issued(credential) &&
        credential.methodId == "happy-accounts" && credential.clientId == CloudAccount.CLIENT_ID &&
        credential.resource == "${origin.value}/" && userId != null && credential.userId == userId

    /** The session of the member's connection [id], as it stands now: null when it is no longer theirs to approve with. */
    private suspend fun kept(id: String, added: Boolean = false): DesktopSession? {
        val member = connections.accounts.value.firstOrNull { it.id == id } ?: return null
        if (member.revoked || member.signInRequired || member.access != ServerAccess.Active || member.userId == null) return null
        val server = member.server ?: return null
        if (HappyCloud.handle(server) == null) return null
        val origin = AgentOrigin.parse(server)
        val generation = connections.grant(id)
        if (!matches(connections.credentials(id)?.oauth, origin, member.userId)) return null
        fun current() = connections.grant(id) == generation && connections.accounts.value.any {
            it.id == id && it.server == member.server && it.userId == member.userId &&
                !it.revoked && !it.signInRequired && it.access == ServerAccess.Active
        }
        val (grant, credential) = connections.serverGrant(id) ?: return null
        if (!current() || !matches(credential, origin, member.userId)) return null
        return DesktopSession(origin, grant.access, current = ::current, connection = id, added = added, keep = { kept(id, added) ?: throw DesktopFailure(DesktopIssue.SignIn) })
    }

    suspend fun saved(): List<DesktopTenant> = connections.accounts.value.mapNotNull { member ->
        val id = member.id
        val server = member.server ?: return@mapNotNull null
        val handle = HappyCloud.handle(server) ?: return@mapNotNull null
        // Read without refreshing anything: only what could approve is offered.
        if (member.revoked || member.signInRequired || member.access != ServerAccess.Active || member.userId == null) return@mapNotNull null
        if (!matches(connections.credentials(id)?.oauth, AgentOrigin.parse(server), member.userId)) return@mapNotNull null
        DesktopTenant(CloudServer(id = "", name = handle.removePrefix("@"), url = server, displayName = member.name)) {
            kept(id) ?: throw DesktopFailure(DesktopIssue.SignIn)
        }
    }

    suspend fun signedIn(): List<DesktopTenant> {
        val signIn = account.signIn.value ?: throw DesktopFailure(DesktopIssue.SignIn)
        return account.servers().mapNotNull { server ->
            val address = server.origin ?: return@mapNotNull null
            val handle = HappyCloud.handle(address) ?: return@mapNotNull null
            if (handle != "@${server.name}" || server.id.isBlank()) return@mapNotNull null
            val origin = AgentOrigin.parse(address)
            DesktopTenant(server) {
                val (grant, credential) = account.serverToken(origin, server.id, signIn)
                fun current() = account.signIn.value == signIn
                // Once the phone keeps the grant, it is its connection's: nothing here may revoke it.
                var keptHere = false
                DesktopSession(
                    origin, grant.access, server.id, current = ::current,
                    keep = {
                        if (!current()) throw DesktopFailure(DesktopIssue.SignIn)
                        // What the server asks of any member signing in: one it keeps waiting, or has banned, approves nothing and is not kept here.
                        if (auth.access(origin, grant.access.value) != ServerAccess.Active) throw DesktopFailure(DesktopIssue.Denied)
                        // Who the server says this is: the connection is kept as that member's, as any sign-in's is.
                        val (authenticated, userId) = auth.check(origin, grant.access.value)
                        if (!authenticated) throw DesktopFailure(DesktopIssue.SignIn)
                        if (userId == null) throw DesktopFailure(DesktopIssue.Denied)
                        keptHere = true
                        val kept = connections.keepServer(origin, credential.copy(userId = userId), grant.access, fallbackName = server.title)
                        kept(kept.account.id, kept.added) ?: throw DesktopFailure(DesktopIssue.SignIn)
                    },
                    discard = { if (!keptHere) account.revoke(credential) },
                )
            }
        }
    }
}

/** The trusted origin is selected from the phone's own Cloud memberships. Only a bearer
 * for that exact tenant can leave the phone. No response, including a redirect, can move it. */
internal class DesktopSignInApi(http: OkHttpClient, private val now: () -> Long = System::currentTimeMillis) {
    private val client = http.newBuilder().followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false).build()

    suspend fun preview(code: DesktopCode, session: DesktopSession): DesktopPreview {
        val result = post(code, session, "preview")
        fun label(key: String): String = (result[key] as? JsonPrimitive)?.takeIf { it.isString }?.content
            ?.takeIf { it.isNotBlank() && it.length <= 512 && it.none { c -> c.isISOControl() || c in '\u2028'..'\u202e' || c in '\u2066'..'\u2069' } }
            ?: throw DesktopFailure(DesktopIssue.Invalid)
        val serverId = label("serverId")
        val serverName = label("serverName")
        if (runCatching { UUID.fromString(serverId).toString() }.getOrNull() != serverId ||
            session.serverId != null && serverId != session.serverId || serverName != HappyCloud.serverName(session.origin.value)) {
            throw DesktopFailure(DesktopIssue.Invalid)
        }
        val expiresAt = (result["expiresAt"] as? JsonPrimitive)?.takeUnless { it.isString }?.longOrNull ?: throw DesktopFailure(DesktopIssue.Invalid)
        if (expiresAt <= now()) throw DesktopFailure(DesktopIssue.Expired)
        // No four emoji, nothing to compare: a computer too old to show them can't be approved from here.
        val emoji = fourEmoji(result["emoji"]) ?: throw DesktopFailure(DesktopIssue.Invalid)
        return DesktopPreview(label("computerName"), label("accountLabel"), serverName, expiresAt, emoji)
    }

    /** Whether [preview]'s code is over by this phone's clock: asked before a grant is kept for it, and again as it is sent. */
    fun expired(preview: DesktopPreview): Boolean = preview.expiresAt <= now()

    /** Only after the person said the four emoji of [preview] match the computer's. */
    suspend fun approve(code: DesktopCode, session: DesktopSession, preview: DesktopPreview) {
        if (preview.emoji.size != 4) throw DesktopFailure(DesktopIssue.Invalid)
        val result = post(code, session, "approve", preview.expiresAt)
        if (result["approved"] != JsonPrimitive(true)) throw DesktopFailure(DesktopIssue.Invalid)
    }

    private suspend fun post(code: DesktopCode, session: DesktopSession, action: String, expiresAt: Long? = null): JsonObject = withContext(Dispatchers.IO) {
        if (!HappyCloud.isServer(session.origin.value) || !session.current() || session.token.expiresAtMillis?.let { it <= now() } == true ||
            !ServerAuthClient.audienceIs(session.token.value, session.origin)) throw DesktopFailure(DesktopIssue.SignIn)
        if (expiresAt != null && expiresAt <= now()) throw DesktopFailure(DesktopIssue.Expired)
        val body = buildJsonObject { put("requestId", code.requestId); put("qrSecret", code.qrSecret) }
        val request = Request.Builder().url("${session.origin.value}/v0/desktop-signin/$action")
            .header("Authorization", "Bearer ${session.token.value}")
            .post(body.toString().toRequestBody("application/json".toMediaType())).build()
        try {
            client.newCall(request).execute().use { response ->
                if (response.code != 200) throw DesktopFailure(when (response.code) {
                    400 -> DesktopIssue.Invalid
                    401 -> DesktopIssue.SignIn
                    403 -> DesktopIssue.Denied
                    404 -> DesktopIssue.Expired
                    else -> DesktopIssue.Unavailable
                })
                // A body that stops coming is the network's (IOException, below): only one that came and can't be read is the server's.
                val text = response.peekBody(16_384).string()
                runCatching { Json.parseToJsonElement(text) as? JsonObject }.getOrNull() ?: throw DesktopFailure(DesktopIssue.Invalid)
            }
        } catch (_: IOException) {
            throw DesktopFailure(DesktopIssue.Unavailable)
        }
    }
}
