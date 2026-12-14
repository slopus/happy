package com.slopus.happy.connection

import com.slopus.happy.agent.HappyShareLinks
import com.slopus.happy.crypto.CanonicalBase64Url
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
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
import java.security.MessageDigest
import java.security.SecureRandom

/**
 * Happy on a computer, signed in to Happy Cloud and set up, offering to
 * sign this phone in to the same account and server:
 * `https://link.happy.page/#1/phone?<code>`, one opaque 32-byte token. It
 * names no host: the phone asks only its own Happy Cloud API about it.
 */
class PhoneCode private constructor(internal val value: String) {
    override fun toString() = "PhoneCode(…)"

    companion object {
        const val PREFIX = "${HappyShareLinks.PREFIX}1/phone?"

        /** Match the raw fragment exactly. No percent decoding, URL parameters, hosts or redirects. */
        fun parse(link: String): PhoneCode? {
            if (!link.startsWith(PREFIX) || link.length != PREFIX.length + 43) return null
            val code = link.substring(PREFIX.length)
            if (CanonicalBase64Url.decode(code)?.size != 32) return null
            return PhoneCode(code)
        }
    }
}

/** This phone's half of one claim: made per scan and kept in memory only. */
internal class PhoneSecret private constructor(val value: String) {
    /** Lowercase hex SHA-256 of the secret's UTF-8: what the claim sends. */
    val hash: String get() = MessageDigest.getInstance("SHA-256").digest(value.toByteArray()).joinToString("") { "%02x".format(it) }
    override fun toString() = "PhoneSecret(…)"

    companion object {
        fun random(): PhoneSecret = PhoneSecret(CanonicalBase64Url.encode(ByteArray(32).also(SecureRandom()::nextBytes)))
        internal fun of(value: String) = PhoneSecret(value)
    }
}

/**
 * The four emoji a pairing shows on both screens, as the server chose them:
 * exactly four short strings, nothing that could reorder or hide a row.
 * Anything else is no answer, and nothing is confirmed or approved on it.
 */
internal fun fourEmoji(value: kotlinx.serialization.json.JsonElement?): List<String>? =
    (value as? JsonArray)?.map { (it as? JsonPrimitive)?.takeIf { e -> e.isString }?.content }
        ?.takeIf { list -> list.size == 4 && list.all { it != null && it.isNotBlank() && it.length <= 16 && it.none { c -> c.isISOControl() || c in '\u2028'..'\u202e' || c in '\u2066'..'\u2069' } } }
        ?.filterNotNull()

/**
 * Who confirms the four emoji: the computer (a code from before, which
 * names no one) or this phone, which then says They match itself
 * ([PhoneSignInApi.confirm]) before anything is redeemed.
 */
internal enum class PhoneConfirmation { Computer, Phone }

/** The four emoji the computer shows too, as the server chose them, who confirms them, and when the code is over. */
internal class PhoneClaim(val emoji: List<String>, val expiresAt: Long, val confirmation: PhoneConfirmation = PhoneConfirmation.Computer)

/** The server session the computer gave this phone: a new family of its own for the same account and server. */
internal class PhoneGrant(val origin: AgentOrigin, val access: AccessToken, val refreshToken: String, val serverName: String) {
    override fun toString() = "PhoneGrant(server=$serverName)"
}

internal enum class PhoneIssue { Invalid, Gone, Denied, Unavailable }
internal class PhoneFailure(val issue: PhoneIssue) : Exception(issue.name)

/**
 * The Happy Cloud API's phone pairing (`/v1/phone-pairing/…`): claim the
 * code with a secret's hash, then redeem it with the secret every couple of
 * seconds until the computer approves. Only the configured API is asked,
 * never a host from a code or a response; no redirect is followed and no
 * credential is logged.
 */
internal class PhoneSignInApi(http: OkHttpClient, private val api: AgentOrigin, private val base: String? = HappyCloud.base, private val now: () -> Long = System::currentTimeMillis) {
    private val client = http.newBuilder().followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false).build()

    suspend fun claim(code: PhoneCode, secret: PhoneSecret): PhoneClaim {
        val (status, body) = post("claim", buildJsonObject { put("code", code.value); put("phoneSecretHash", secret.hash) })
        if (status != 200) throw failure(status)
        val emoji = fourEmoji(body["emoji"]) ?: throw PhoneFailure(PhoneIssue.Invalid)
        val expiresAt = (body["expiresAt"] as? JsonPrimitive)?.takeUnless { it.isString }?.longOrNull ?: throw PhoneFailure(PhoneIssue.Invalid)
        if (expiresAt <= now()) throw PhoneFailure(PhoneIssue.Gone)
        // Absent: a code from before, which the computer confirms. A value this phone doesn't know confirms nothing.
        val confirmation = when (body["confirmation"]) {
            null, JsonNull -> PhoneConfirmation.Computer
            JsonPrimitive("phone") -> PhoneConfirmation.Phone
            else -> throw PhoneFailure(PhoneIssue.Invalid)
        }
        return PhoneClaim(emoji, expiresAt, confirmation)
    }

    /**
     * They match, said on this phone for a claim the phone confirms: only
     * after the person compared the four emoji. Idempotent, so a lost
     * answer is asked again with the same secret.
     */
    suspend fun confirm(code: PhoneCode, secret: PhoneSecret) {
        val (status, body) = post("confirm", buildJsonObject { put("code", code.value); put("phoneSecret", secret.value) })
        if (status != 200) throw failure(status)
        if (body["approved"] != JsonPrimitive(true)) throw PhoneFailure(PhoneIssue.Invalid)
    }

    /** The grant once the computer approved; null while it hasn't yet (202). */
    suspend fun redeem(code: PhoneCode, secret: PhoneSecret): PhoneGrant? {
        val (status, body) = post("redeem", buildJsonObject { put("code", code.value); put("phoneSecret", secret.value) })
        if (status == 202) return null
        if (status != 200) throw failure(status)
        fun text(key: String) = (body[key] as? JsonPrimitive)?.takeIf { it.isString }?.content?.takeIf { it.isNotEmpty() }
        val serverName = text("serverName") ?: throw PhoneFailure(PhoneIssue.Invalid)
        // The server is Happy Cloud's by name: an origin under the build's base, never an address from the answer.
        val origin = base?.let { HappyCloud.serverOf(it, serverName) } ?: throw PhoneFailure(PhoneIssue.Invalid)
        val access = text("access_token") ?: throw PhoneFailure(PhoneIssue.Invalid)
        val refresh = text("refresh_token") ?: throw PhoneFailure(PhoneIssue.Invalid)
        if (!text("token_type").equals("Bearer", ignoreCase = true) || !ServerAuthClient.audienceIs(access, origin)) throw PhoneFailure(PhoneIssue.Invalid)
        val expiresIn = (body["expires_in"] as? JsonPrimitive)?.longOrNull?.takeIf { it > 0 }
        return PhoneGrant(origin, AccessToken(access, expiresIn?.let { now() + it * 1000 }), refresh, serverName)
    }

    /** Best effort and idempotent: the computer stops waiting for this phone. */
    suspend fun cancel(code: PhoneCode, secret: PhoneSecret) {
        runCatching { post("cancel", buildJsonObject { put("code", code.value); put("phoneSecret", secret.value) }) }
    }

    private fun failure(status: Int) = PhoneFailure(when (status) {
        400 -> PhoneIssue.Invalid
        // Not found, someone else's claim (409), over or cancelled (410): a new code is needed.
        404, 409, 410 -> PhoneIssue.Gone
        403 -> PhoneIssue.Denied
        else -> PhoneIssue.Unavailable
    })

    private suspend fun post(action: String, body: JsonObject): Pair<Int, JsonObject> = withContext(Dispatchers.IO) {
        val request = Request.Builder().url("${api.value}/v1/phone-pairing/$action")
            .post(body.toString().toRequestBody("application/json".toMediaType())).build()
        try {
            client.newCall(request).execute().use { response ->
                if (response.code != 200) return@use response.code to JsonObject(emptyMap())
                // A body that stops coming is the network's (IOException, below): only one that came and can't be read is the server's.
                val text = response.peekBody(16_384).string()
                response.code to (runCatching { Json.parseToJsonElement(text) as? JsonObject }.getOrNull() ?: throw PhoneFailure(PhoneIssue.Invalid))
            }
        } catch (_: IOException) {
            throw PhoneFailure(PhoneIssue.Unavailable)
        }
    }
}

/**
 * Keeps [grant] as this phone's connection to its server, as a sign-in from
 * Your servers would, signed in as the member the server says it is. The
 * same member's connection already here, still signed in, is opened as it
 * is, and the new grant let go: nothing of another session changes.
 * Answers the connection to open.
 */
internal suspend fun keepPhoneGrant(grant: PhoneGrant, account: CloudAccount, connections: AgentConnections, auth: ServerAuthClient): String {
    if (auth.access(grant.origin, grant.access.value) != ServerAccess.Active) throw PhoneFailure(PhoneIssue.Denied)
    val (authenticated, userId) = auth.check(grant.origin, grant.access.value)
    if (!authenticated) throw PhoneFailure(PhoneIssue.Denied)
    val credential = account.serverCredential(grant.origin, grant.refreshToken).copy(userId = userId)
    val kept = connections.accounts.value.firstOrNull {
        userId != null && it.server == grant.origin.value && it.userId == userId && !it.revoked && !it.signInRequired && it.access == ServerAccess.Active
    }
    if (kept != null) {
        account.revoke(credential)
        return kept.id
    }
    return connections.keepServer(grant.origin, credential, grant.access, fallbackName = "@${grant.serverName}").account.id
}
