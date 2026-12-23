package com.slopus.happy.connection

import com.slopus.happy.agent.HappyShareLinks
import com.slopus.happy.crypto.CanonicalBase64Url
import com.slopus.happy.crypto.Sodium
import com.slopus.happy.onboarding.DesktopHandoff
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import okhttp3.Call
import okhttp3.Callback
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import java.io.IOException
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume

/**
 * Happy on a computer asking to be signed in from this phone:
 * `https://link.happy.page/#1/sign-in?<publicKey>`, the computer's Ed25519
 * public key, exactly 43 characters of canonical unpadded base64url (32
 * bytes). It names no host: the phone asks only the build's Happy Cloud
 * accounts service and API about it.
 */
class ComputerCode private constructor(internal val key: String, internal val raw: ByteArray) {
    override fun toString() = "ComputerCode(…)"

    companion object {
        const val PREFIX = "${HappyShareLinks.PREFIX}1/sign-in?"

        /** Match the raw fragment exactly. No percent decoding, URL parameters, hosts or redirects. */
        fun parse(link: String): ComputerCode? {
            if (!link.startsWith(PREFIX) || link.length != PREFIX.length + 43) return null
            val key = link.substring(PREFIX.length)
            val raw = CanonicalBase64Url.decode(key)?.takeIf { it.size == 32 } ?: return null
            return ComputerCode(key, raw)
        }
    }
}

/** A complete H carries 60 bits of a domain-separated digest, never a host or an approval. */
internal class PrismPrefix private constructor(val value: String) {
    override fun toString() = "PrismPrefix(…)"

    fun verify(key: String): ComputerCode? {
        val code = ComputerCode.parse(ComputerCode.PREFIX + key) ?: return null
        val digest = MessageDigest.getInstance("SHA-256").apply { update("happy-prism:v1\n".encodeToByteArray()) }
        return code.takeIf { CanonicalBase64Url.encode(digest.digest(it.raw)).take(10) == value }
    }

    companion object {
        private val format = Regex("[A-Za-z0-9_-]{10}")
        fun parse(text: String): PrismPrefix? = if (format.matches(text)) PrismPrefix(text) else null
    }
}

/** This phone's half of one claim: made per scan and kept in memory only. */
internal class ClaimSecret private constructor(val value: String) {
    /** Lowercase hex SHA-256 of the secret's UTF-8: what the claim sends. */
    val hash: String get() = hex256(value)
    override fun toString() = "ClaimSecret(…)"

    companion object {
        fun random(): ClaimSecret = ClaimSecret(CanonicalBase64Url.encode(ByteArray(32).also(SecureRandom()::nextBytes)))
        internal fun of(value: String) = ClaimSecret(value)
    }
}

/** The platforms a computer may say it is, by their wire names. */
enum class ComputerPlatform(val wire: String, val title: String) {
    MacOS("macos", "macOS"), Windows("windows", "Windows"), Linux("linux", "Linux"), IOS("ios", "iOS"), Android("android", "Android");

    companion object {
        fun of(wire: String): ComputerPlatform? = entries.firstOrNull { it.wire == wire }
    }
}

/**
 * A claimed request, checked: its id is the key's, the computer's
 * signature over its document verifies with the scanned key, and the
 * document is version 1. [document] and [signature] are as the relay gave
 * them, for the grant; [name] and [platform] are what the person compares.
 */
internal class ComputerRequest(
    val id: String,
    val code: ComputerCode,
    val document: String,
    val signature: String,
    val name: String,
    val platform: ComputerPlatform,
    val emoji: List<String>,
    val expiresAt: Long,
) {
    override fun toString() = "ComputerRequest(…)"
}

/** Only a grant requested by the final phone step carries this header. */
internal enum class GrantOnboarding(val wire: String) { Inference("inference"), Pair("pair") }

/** The grant the server sealed to the computer's encryption key: opaque here, passed on unchanged. */
internal class SealedGrant(
    val sealed: String,
    /** Older clusters do not acknowledge the header. */
    val onboarding: GrantOnboarding? = null,
    val pending: DesktopHandoff? = null,
) {
    override fun toString() = "SealedGrant(…)"
}

/** Why signing a computer in stopped. */
internal enum class ComputerIssue {
    /** 400, or an answer that can't be read. */
    Invalid,
    /** The relay's answer doesn't check out against the scanned key: cancelled, nothing granted. */
    Unverified,
    /** The cluster's `400 invalid` "already approved": another device approved this request, or it was redeemed. */
    AlreadyApproved,
    /** 409: another device claimed the code first. */
    Claimed,
    /** 410 `expired`. */
    Expired,
    /** 410 `cancelled`: cancelled on the computer. */
    Cancelled,
    /** 404. */
    NotFound,
    /** 429, after waiting as asked. */
    RateLimited,
    /** 503 after waiting, or no answer. */
    Unavailable,
    /** 401 again after one refresh: the server's sign-in on this phone has ended. */
    Unauthorized,
    /** 403 `forbidden`: this member may not sign computers in to this server. */
    Forbidden,
    /** 403 `ineligible`: this phone was itself signed in from another device. */
    Ineligible,
    /** No Happy Cloud server is signed in on this phone to sign the computer in to. */
    NoServer,
    /** Only accounts that read the same are signed in here, none of them open: which one is meant can't be said. */
    OpenAccountFirst,
}

internal class ComputerFailure(val issue: ComputerIssue) : Exception(issue.name)

/** One claim, including automatic retries and Try again. Updated on the network thread and read
 * for cleanup only after the claim's job has stopped. A relay cancel can erase a published result. */
internal class ComputerDelivery {
    var handoffId: String? = null
        private set
    private var submissions = 0
    private var rejected = false

    fun issued(id: String) { handoffId = id }
    fun submitting() { submissions++ }
    fun answered(status: Int, followedUp: Boolean) {
        rejected = !followedUp && status in setOf(401, 403, 404, 409, 410)
    }

    val safeToCancel: Boolean get() = submissions == 0 || submissions == 1 && rejected
}

/**
 * The approver's side of a computer's sign-in request: the relay's
 * `/v2/auth/sign-in-request/{claim,cancel,result}` at [relay] and the
 * cluster's `/v1/device-grants` at [api], both the build's own, never a
 * host from a code or an answer. No redirect is followed, and no key,
 * secret, grant or token is logged or put in a URL. A 429 or 503 is asked
 * again after `Retry-After` (else a growing wait), a few times.
 */
internal class ComputerSignInApi(
    http: OkHttpClient,
    private val relay: AgentOrigin,
    private val api: AgentOrigin,
    private val now: () -> Long = System::currentTimeMillis,
    private val wait: suspend (Long) -> Unit = { delay(it) },
) {
    private val client = http.newBuilder().followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false).build()

    private fun prismCall(body: JsonObject, wake: Boolean): Call {
        val path = if (wake) "wake" else "lookup"
        val request = Request.Builder().url("${relay.value}/v2/auth/sign-in-request/$path")
            .header("Accept", "application/json")
            .post(body.toString().toRequestBody("application/json".toMediaType())).build()
        return client.newCall(request).apply { timeout().timeout(if (wake) 3 else 8, TimeUnit.SECONDS) }
    }

    /** Only a hint to start Desktop's motion. Discard any response, even if it contains a key. */
    fun wakePrism(face: Int): Call? {
        if (face !in 0..0x7ffff) return null
        val call = prismCall(buildJsonObject { put("face", face) }, wake = true)
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) = Unit
            override fun onResponse(call: Call, response: Response) = response.close()
        })
        return call
    }

    /** One read-only lookup at the build's relay. QR or leaving the scanner cancels even a pending body read. */
    suspend fun resolvePrism(prefix: PrismPrefix): ComputerCode? = suspendCancellableCoroutine { continuation ->
        val call = prismCall(buildJsonObject { put("prefix", prefix.value) }, wake = false)
        continuation.invokeOnCancellation { call.cancel() }
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) = continuation.resume(null)
            override fun onResponse(call: Call, response: Response) {
                val code = response.use {
                    if (it.code != 200 || it.priorResponse != null) return@use null
                    try {
                        val source = it.body.source()
                        if (source.request(1025)) return@use null
                        val json = Json.parseToJsonElement(source.readUtf8()) as? JsonObject
                        json?.text("publicKey")?.let(prefix::verify)
                    } catch (_: IOException) {
                        null
                    } catch (_: IllegalArgumentException) {
                        null
                    }
                }
                continuation.resume(code)
            }
        })
    }

    /** Claims [code] with [secret]'s hash and checks what comes back; a request that doesn't check out is cancelled. */
    suspend fun claim(code: ComputerCode, secret: ClaimSecret): ComputerRequest {
        val answer = post("${relay.value}/v2/auth/sign-in-request/claim", buildJsonObject { put("publicKey", code.key); put("claimHash", secret.hash) })
        if (answer.status != 200) throw failure(answer)
        val body = answer.body
        val id = body.text("id") ?: throw ComputerFailure(ComputerIssue.Invalid)
        val request = try {
            verify(code, id, body)
        } catch (e: ComputerFailure) {
            cancel(id, secret)
            throw e
        }
        if (request.expiresAt <= now()) throw ComputerFailure(ComputerIssue.Expired)
        return request
    }

    /** "They don't match", or anything that stops before the result: the computer stops waiting. Best effort. */
    suspend fun cancel(id: String, secret: ClaimSecret) {
        runCatching { post("${relay.value}/v2/auth/sign-in-request/cancel", buildJsonObject { put("id", id); put("claimSecret", secret.value) }, backOff = false) }
    }

    /**
     * Asks the server's account API for a grant for [request], with the
     * server's access token from [token] (null: the one it has; then the
     * refused one, for a fresh one). A 401 refreshes once.
     */
    suspend fun grant(
        request: ComputerRequest, token: suspend (stale: String?) -> String, onboarding: GrantOnboarding? = null,
        delivery: ComputerDelivery? = null, current: () -> Boolean = { true },
    ): SealedGrant {
        val body = buildJsonObject {
            put("requestId", request.id)
            put("publicKey", request.code.key)
            put("document", request.document)
            put("signature", request.signature)
        }
        suspend fun issue(bearer: String) = post("${api.value}/v1/device-grants", body, bearer = bearer, onboarding = onboarding,
            beforeSend = { if (!current()) throw ComputerFailure(ComputerIssue.Unauthorized) },
            received = { response ->
                // Capture the exact id before dispatching back to a screen that may have closed.
                if (onboarding != null && response.status == 200 && response.body.text("onboarding") == GrantOnboarding.Inference.wire) {
                    response.body.text("handoffId")?.let { delivery?.issued(it) }
                }
            },
        )
        val first = token(null)
        var answer = issue(first)
        if (answer.status == 401) answer = issue(token(first))
        if (answer.status != 200) throw failure(answer)
        val sealed = answer.body.text("sealed")?.takeIf { CanonicalBase64Url.decode(it) != null } ?: throw ComputerFailure(ComputerIssue.Invalid)
        // The cluster re-evaluates the gate during issuance. Its accepted mode may differ from ours.
        val accepted = if (onboarding == null) null else GrantOnboarding.entries.firstOrNull { it.wire == answer.body.text("onboarding") }
        val pending = if (accepted == GrantOnboarding.Inference) DesktopHandoff(
            DesktopHandoff.State.Pending, required = true,
            expiresAt = (answer.body["expiresAt"] as? JsonPrimitive)?.longOrNull,
            handoffId = answer.body.text("handoffId"),
        ) else null
        return SealedGrant(sealed, accepted, pending)
    }

    /** Gives the computer its sealed grant; the same result again is answered as the first was. */
    suspend fun result(
        request: ComputerRequest, secret: ClaimSecret, grant: SealedGrant,
        delivery: ComputerDelivery? = null, current: () -> Boolean = { true },
    ) {
        val answer = post("${relay.value}/v2/auth/sign-in-request/result", buildJsonObject {
            put("id", request.id)
            put("claimSecret", secret.value)
            put("result", grant.sealed)
        }, beforeSend = {
            if (!current()) throw ComputerFailure(ComputerIssue.Unauthorized)
            delivery?.submitting()
        }, received = { delivery?.answered(it.status, it.followedUp) })
        if (answer.status != 204 && answer.status != 200) throw failure(answer)
    }

    private class Answer(val status: Int, val body: JsonObject, val followedUp: Boolean)

    private fun failure(answer: Answer) = ComputerFailure(when (answer.status) {
        400 -> if (answer.body.text("error")?.contains("already approved", ignoreCase = true) == true) ComputerIssue.AlreadyApproved else ComputerIssue.Invalid
        401 -> ComputerIssue.Unauthorized
        403 -> if (answer.body.text("code") == "ineligible") ComputerIssue.Ineligible else ComputerIssue.Forbidden
        404 -> ComputerIssue.NotFound
        409 -> ComputerIssue.Claimed
        410 -> if (answer.body.text("code") == "cancelled") ComputerIssue.Cancelled else ComputerIssue.Expired
        429 -> ComputerIssue.RateLimited
        else -> ComputerIssue.Unavailable
    })

    private suspend fun post(
        url: String, body: JsonObject, bearer: String? = null, backOff: Boolean = true, onboarding: GrantOnboarding? = null,
        beforeSend: () -> Unit = {}, received: (Answer) -> Unit = {},
    ): Answer {
        var attempt = 0
        while (true) {
            val (answer, retryAfter) = withContext(Dispatchers.IO) {
                currentCoroutineContext().ensureActive()
                beforeSend()
                send(url, body, bearer, onboarding).also { received(it.first) }
            }
            if (!backOff || (answer.status != 429 && answer.status != 503) || attempt >= RETRIES) return answer
            wait(((retryAfter ?: (1L shl attempt)) * 1000).coerceIn(500, MAX_WAIT_MILLIS))
            attempt++
        }
    }

    private fun send(url: String, body: JsonObject, bearer: String?, onboarding: GrantOnboarding?): Pair<Answer, Long?> {
        val request = Request.Builder().url(url)
            .header("Accept", "application/json")
            .apply {
                if (bearer != null) header("Authorization", "Bearer $bearer")
                if (onboarding != null) header("Happy-Onboarding", onboarding.wire)
            }
            .post(body.toString().toRequestBody("application/json".toMediaType())).build()
        return try {
            client.newCall(request).execute().use { response ->
                val retryAfter = response.header("Retry-After")?.trim()?.toLongOrNull()?.takeIf { it >= 0 }
                val text = response.peekBody(BODY_LIMIT).string()
                val json = if (text.isBlank()) null else runCatching { Json.parseToJsonElement(text) as? JsonObject }.getOrNull()
                // Only a 200 must carry a body this side reads; an error's `{code, error}` is read where it is there.
                if (response.code == 200 && json == null) throw ComputerFailure(ComputerIssue.Invalid)
                Answer(response.code, json ?: JsonObject(emptyMap()), response.priorResponse != null) to retryAfter
            }
        } catch (_: IOException) {
            throw ComputerFailure(ComputerIssue.Unavailable)
        }
    }

    companion object {
        private const val RETRIES = 3
        private const val MAX_WAIT_MILLIS = 30_000L
        private const val BODY_LIMIT = 65_536L
    }
}

private fun JsonObject.text(key: String) = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.content?.takeIf { it.isNotEmpty() }

/** The bytes the computer signs before its document. */
internal const val SIGN_IN_REQUEST_CONTEXT = "happy-sign-in-request:v1\n"

/** The bytes the emoji's digest starts with. */
internal const val SIGN_IN_EMOJI_CONTEXT = "happy-sign-in-request:emoji:v1\n"

/** The contract's 64 emoji, in order (❄ is U+2744 with no variation selector). */
internal val SIGN_IN_EMOJI = listOf(
    "🐶", "🐱", "🦊", "🐻", "🐼", "🐨", "🐯", "🦁", "🐮", "🐷", "🐸", "🐵", "🐔", "🐧", "🐦", "🦆",
    "🦉", "🐴", "🦄", "🐝", "🦋", "🐌", "🐢", "🐍", "🐙", "🦀", "🐬", "🐳", "🦈", "🐘", "🦒", "🦓",
    "🌵", "🌲", "🌻", "🌹", "🍀", "🍄", "🌙", "⭐", "🔥", "🌈", "\u2744", "🍎", "🍌", "🍇", "🍓", "🍒",
    "🍕", "🍔", "🍩", "🍪", "🎂", "🍿", "⚽", "🏀", "🎸", "🎲", "🚀", "🚲", "⛵", "🎈", "🔑", "📚",
)

/** The four emoji the computer shows for [publicKey] and [document]: SHA-256 of the emoji context, the key and the document, each of the first four bytes mod 64. */
internal fun signInEmoji(publicKey: ByteArray, document: ByteArray): List<String> {
    val digest = MessageDigest.getInstance("SHA-256").run {
        update(SIGN_IN_EMOJI_CONTEXT.toByteArray())
        update(publicKey)
        update(document)
        digest()
    }
    return (0 until 4).map { SIGN_IN_EMOJI[(digest[it].toInt() and 0xff) % 64] }
}

internal fun hex256(text: String): String = MessageDigest.getInstance("SHA-256").digest(text.toByteArray()).joinToString("") { "%02x".format(it) }

/**
 * The claim's answer checked against [code], the key the camera read: the
 * same key, an id that is that key's hash, a signature by that key over
 * the context and the document, and a version 1 document. Anything else
 * is [ComputerIssue.Unverified].
 */
internal fun verify(code: ComputerCode, id: String, body: JsonObject): ComputerRequest {
    fun refuse(): Nothing = throw ComputerFailure(ComputerIssue.Unverified)
    if (body.text("publicKey") != code.key) refuse()
    if (id != CanonicalBase64Url.encode(MessageDigest.getInstance("SHA-256").digest(code.raw))) refuse()
    val documentText = body.text("document") ?: refuse()
    val signatureText = body.text("signature") ?: refuse()
    val document = CanonicalBase64Url.decode(documentText) ?: refuse()
    val signature = CanonicalBase64Url.decode(signatureText)?.takeIf { it.size == Sodium.SIGN_BYTES } ?: refuse()
    if (!Sodium.signVerifyDetached(signature, SIGN_IN_REQUEST_CONTEXT.toByteArray() + document, code.raw)) refuse()
    val json = runCatching { Json.parseToJsonElement(document.decodeToString(throwOnInvalidSequence = true)) as? JsonObject }.getOrNull() ?: refuse()
    val version = (json["v"] as? JsonPrimitive)?.takeUnless { it.isString }?.longOrNull
    if (version != 1L || json["v"].toString() != "1") refuse()
    if (CanonicalBase64Url.decode(json.text("encryptionKey") ?: refuse())?.size != 32) refuse()
    val name = json.text("name")?.takeIf { it.codePointCount(0, it.length) in 1..100 } ?: refuse()
    val platform = json.text("platform")?.let(ComputerPlatform::of) ?: refuse()
    json["appVersion"]?.let { version -> if ((version as? JsonPrimitive)?.isString != true || version.content.length > 40) refuse() }
    val expiresAt = (body["expiresAt"] as? JsonPrimitive)?.takeUnless { it.isString }?.longOrNull ?: refuse()
    return ComputerRequest(id, code, documentText, signatureText, name, platform, signInEmoji(code.raw, document), expiresAt)
}
