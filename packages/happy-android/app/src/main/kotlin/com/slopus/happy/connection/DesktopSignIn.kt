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

internal class DesktopSession(
    val origin: AgentOrigin,
    val token: AccessToken,
    val serverId: String? = null,
    val current: () -> Boolean,
    val close: () -> Unit = {},
)

internal class DesktopPreview(val computerName: String, val accountLabel: String, val serverName: String, val expiresAt: Long)

internal enum class DesktopIssue { Invalid, Expired, SignIn, Denied, Unavailable }
internal class DesktopFailure(val issue: DesktopIssue) : Exception(issue.name)

/** A saved Cloud grant survives process death. A fresh account sign-in can mint a temporary
 * grant without adding an unrelated account to the phone or switching the open one. */
internal class DesktopTenants(private val account: CloudAccount, private val connections: AgentConnections) {
    suspend fun saved(): List<DesktopTenant> = connections.accounts.value.mapNotNull { member ->
        if (member.revoked || member.signInRequired || member.access != ServerAccess.Active || member.userId == null) return@mapNotNull null
        val server = member.server ?: return@mapNotNull null
        val handle = HappyCloud.handle(server) ?: return@mapNotNull null
        val origin = AgentOrigin.parse(server)
        val id = member.id
        val generation = connections.grant(id)
        fun matches(credential: OAuthCredential?) = credential != null && account.issued(credential) &&
            credential.methodId == "happy-accounts" && credential.clientId == CloudAccount.CLIENT_ID &&
            credential.resource == "${origin.value}/" && credential.userId == member.userId
        if (!matches(connections.credentials(id)?.oauth)) return@mapNotNull null
        fun current() = connections.grant(id) == generation && connections.accounts.value.any {
            it.id == id && it.server == member.server && it.userId == member.userId &&
                !it.revoked && !it.signInRequired && it.access == ServerAccess.Active
        }
        DesktopTenant(CloudServer(id = "", name = handle.removePrefix("@"), url = origin.value, displayName = member.name)) {
            if (!current()) throw DesktopFailure(DesktopIssue.SignIn)
            val (grant, credential) = connections.serverGrant(id) ?: throw DesktopFailure(DesktopIssue.SignIn)
            if (!matches(credential)) throw DesktopFailure(DesktopIssue.SignIn)
            DesktopSession(origin, grant.access, current = ::current)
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
                DesktopSession(origin, grant.access, server.id, current = { account.signIn.value == signIn }, close = { account.revoke(credential) })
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
        return DesktopPreview(label("computerName"), label("accountLabel"), serverName, expiresAt)
    }

    suspend fun approve(code: DesktopCode, session: DesktopSession, preview: DesktopPreview) {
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
                runCatching { Json.parseToJsonElement(response.peekBody(16_384).string()) as? JsonObject }.getOrNull()
                    ?: throw DesktopFailure(DesktopIssue.Invalid)
            }
        } catch (_: IOException) {
            throw DesktopFailure(DesktopIssue.Unavailable)
        }
    }
}
