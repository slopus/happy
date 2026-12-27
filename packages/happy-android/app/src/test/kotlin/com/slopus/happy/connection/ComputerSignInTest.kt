package com.slopus.happy.connection

import com.slopus.happy.crypto.CanonicalBase64Url
import com.slopus.happy.crypto.Sodium
import java.security.MessageDigest
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/** A computer as the contract has it: its Ed25519 key, its signed document and the code it shows. */
internal class FakeComputer(seed: Byte = 7, name: String = "Ada's MacBook", platform: String = "macos", version: Int = 1) {
    private val keys = Sodium.signSeedKeypair(ByteArray(32) { seed })
    val key: String = CanonicalBase64Url.encode(keys.publicKey)
    val link = "${ComputerCode.PREFIX}$key"
    val id: String = CanonicalBase64Url.encode(MessageDigest.getInstance("SHA-256").digest(keys.publicKey))
    val documentBytes = """{"v":$version,"encryptionKey":"${CanonicalBase64Url.encode(ByteArray(32) { 3 })}","name":"$name","platform":"$platform","appVersion":"1.2.3"}""".toByteArray()
    val document: String = CanonicalBase64Url.encode(documentBytes)
    val signature: String = CanonicalBase64Url.encode(Sodium.signDetached(SIGN_IN_REQUEST_CONTEXT.toByteArray() + documentBytes, keys.secretKey))
    val emoji get() = signInEmoji(keys.publicKey, documentBytes)

    fun claimed(expiresAt: Long = System.currentTimeMillis() + 120_000, document: String = this.document, signature: String = this.signature, id: String = this.id, key: String = this.key) =
        """{"id":"$id","publicKey":"$key","document":"$document","signature":"$signature","expiresAt":$expiresAt}"""
}

internal val relayOrigin = AgentOrigin.parse("https://auth.happy.engineering")
internal val apiOrigin = AgentOrigin.parse("https://api.happy-clusters.com")

/**
 * The relay and the cluster's account API in memory: every request is
 * recorded (URL, Authorization, body), and [answer] gives each path's
 * status, body and Retry-After.
 */
internal class FakeSignInServers(var answer: (path: String, auth: String?) -> Triple<Int, String, String?>) {
    class Asked(val url: String, val path: String, val auth: String?, val body: JsonObject?, val device: String?, val onboarding: String?)
    val asked = CopyOnWriteArrayList<Asked>()
    fun paths() = asked.map { it.path }
    fun body(path: String) = asked.last { it.path == path }.body!!

    val http: OkHttpClient = OkHttpClient.Builder().addInterceptor { chain ->
        val request = chain.request()
        val text = request.body?.let { body -> okio.Buffer().also(body::writeTo).readUtf8() }
        val auth = request.header("Authorization")
        asked += Asked(request.url.toString(), request.url.encodedPath, auth, text?.let { runCatching { Json.parseToJsonElement(it) as JsonObject }.getOrNull() },
            request.header("Happy-Device"), request.header("Happy-Onboarding"))
        val (code, body, retryAfter) = answer(request.url.encodedPath, auth)
        Response.Builder().request(request).protocol(Protocol.HTTP_1_1).code(code).message("test")
            .apply { if (retryAfter != null) header("Retry-After", retryAfter) }
            .body(body.toResponseBody()).build()
    }.build()

    companion object {
        const val CLAIM = "/v2/auth/sign-in-request/claim"
        const val CANCEL = "/v2/auth/sign-in-request/cancel"
        const val RESULT = "/v2/auth/sign-in-request/result"
        const val GRANTS = "/v1/device-grants"
        val SEALED: String = CanonicalBase64Url.encode(ByteArray(80) { 9 })

        /** Everything goes through: the claim answers [computer]'s request. */
        fun happy(computer: FakeComputer): (String, String?) -> Triple<Int, String, String?> = { path, _ ->
            when (path) {
                CLAIM -> Triple(200, computer.claimed(), null)
                GRANTS -> Triple(200, """{"sealed":"$SEALED","expiresAt":${System.currentTimeMillis() + 60_000}}""", null)
                else -> Triple(204, "", null)
            }
        }
    }
}

class ComputerSignInTest {
    private val computer = FakeComputer()
    private val waits = CopyOnWriteArrayList<Long>()
    private fun api(servers: FakeSignInServers) = ComputerSignInApi(servers.http, relayOrigin, apiOrigin, wait = { waits += it })
    private val tokens = CopyOnWriteArrayList<String?>()
    private val token: suspend (String?) -> String = { stale -> tokens += stale; if (stale == null) "access-1" else "access-2" }

    private fun issue(block: suspend () -> Unit): ComputerIssue {
        try {
            runBlocking { block() }
        } catch (e: ComputerFailure) {
            return e.issue
        }
        fail("no failure")
        throw AssertionError()
    }

    @Test fun theCodeIsReadExactly() {
        val code = ComputerCode.parse(computer.link)
        assertNotNull(code)
        assertEquals(computer.key, code!!.key)
        assertFalse(code.toString().contains(computer.key))
        assertEquals("https://link.happy.page/#1/sign-in?", ComputerCode.PREFIX)
        assertNull(ComputerCode.parse(computer.link + "A"))
        assertNull(ComputerCode.parse(computer.link.dropLast(1)))
        assertNull(ComputerCode.parse(computer.link + "&url=https://evil.net"))
        assertNull(ComputerCode.parse(computer.link.replace("link.happy.page", "link.happy.page.evil.net")))
        assertNull(ComputerCode.parse(computer.link.replace("#1/sign-in?", "#1/signin?")))
        assertNull(ComputerCode.parse(computer.link.replace("#1/sign-in?", "#1/phone?")))
        assertNull(ComputerCode.parse(" " + computer.link))
        // 43 characters that aren't canonical base64url of 32 bytes: the last character's spare bits set, padding, the standard alphabet.
        assertNull(ComputerCode.parse(ComputerCode.PREFIX + "A".repeat(42) + "B"))
        assertNull(ComputerCode.parse(ComputerCode.PREFIX + "A".repeat(42) + "="))
        assertNull(ComputerCode.parse(ComputerCode.PREFIX + "A".repeat(42) + "+"))
        assertNull(ComputerCode.parse(ComputerCode.PREFIX + "%41".repeat(14) + "A"))
    }

    @Test fun theEmojiAreTheContracts() {
        assertEquals(64, SIGN_IN_EMOJI.size)
        assertEquals(64, SIGN_IN_EMOJI.toSet().size)
        assertEquals("\u2744", SIGN_IN_EMOJI[42])
        // Worked out apart from this code (Python's hashlib): SHA-256 of the context, bytes 0..31 and the document; its first bytes 8c aa 52 b4.
        val document = """{"v":1,"encryptionKey":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA","name":"Ada's MacBook","platform":"macos","appVersion":"1.2.3"}"""
        assertEquals(listOf("🐔", "❄", "🦄", "🎂"), signInEmoji(ByteArray(32) { it.toByte() }, document.toByteArray()))
        assertEquals("0f007385b6f9d4b7eeb2748605afe1a984a0a3bfa3f014d09e2a784ce9e5cd1a", ClaimSecret.of("A".repeat(43)).hash)
    }

    @Test fun claimMatchGrantAndResult() = runBlocking {
        val servers = FakeSignInServers(FakeSignInServers.happy(computer))
        val api = api(servers)
        val code = ComputerCode.parse(computer.link)!!
        val secret = ClaimSecret.random()
        val request = api.claim(code, secret)
        assertEquals("Ada's MacBook", request.name)
        assertEquals(ComputerPlatform.MacOS, request.platform)
        assertEquals(computer.emoji, request.emoji)
        assertEquals(4, request.emoji.size)
        val claim = servers.body(FakeSignInServers.CLAIM)
        assertEquals(setOf("publicKey", "claimHash"), claim.keys)
        assertEquals(computer.key, claim["publicKey"]!!.jsonPrimitive.content)
        assertEquals(secret.hash, claim["claimHash"]!!.jsonPrimitive.content)
        val grant = api.grant(request, token)
        val asked = servers.body(FakeSignInServers.GRANTS)
        assertEquals(setOf("requestId", "publicKey", "document", "signature"), asked.keys)
        assertEquals(computer.id, asked["requestId"]!!.jsonPrimitive.content)
        assertEquals(computer.document, asked["document"]!!.jsonPrimitive.content)
        assertEquals(computer.signature, asked["signature"]!!.jsonPrimitive.content)
        assertEquals("Bearer access-1", servers.asked.single { it.path == FakeSignInServers.GRANTS }.auth)
        api.result(request, secret, grant)
        val result = servers.body(FakeSignInServers.RESULT)
        assertEquals(mapOf("id" to computer.id, "claimSecret" to secret.value, "result" to FakeSignInServers.SEALED), result.mapValues { it.value.jsonPrimitive.content })
        // Only the build's hosts, nothing in a URL, and the relay never sees a token.
        assertEquals(
            listOf("https://auth.happy.engineering/v2/auth/sign-in-request/claim", "https://api.happy-clusters.com/v1/device-grants", "https://auth.happy.engineering/v2/auth/sign-in-request/result"),
            servers.asked.map { it.url },
        )
        assertTrue(servers.asked.filter { it.path != FakeSignInServers.GRANTS }.all { it.auth == null })
        assertFalse(request.toString().contains(computer.id) || grant.toString().contains(FakeSignInServers.SEALED) || secret.toString().contains(secret.value))
    }

    @Test fun aGrantRetriesTheRequestedModeAndUsesTheAcceptedOneWithoutChangingTheRelay() = runBlocking {
        val servers = FakeSignInServers { path, auth ->
            when {
                path != FakeSignInServers.GRANTS -> FakeSignInServers.happy(computer)(path, auth)
                auth == "Bearer access-1" -> Triple(401, "{}", null)
                else -> Triple(200, """{"sealed":"${FakeSignInServers.SEALED}","onboarding":"inference","handoffId":"grant","expiresAt":12345}""", null)
            }
        }
        val api = api(servers)
        val secret = ClaimSecret.random()
        val request = api.claim(ComputerCode.parse(computer.link)!!, secret)
        val grant = api.grant(request, token, GrantOnboarding.Pair)
        assertEquals(GrantOnboarding.Inference, grant.onboarding)
        assertEquals("grant", grant.pending?.handoffId)
        assertEquals(12345L, grant.pending?.expiresAt)
        api.result(request, secret, grant)
        assertEquals(listOf(null, "pair", "pair", null), servers.asked.map { it.onboarding })
        assertEquals(setOf("requestId", "publicKey", "document", "signature"), servers.body(FakeSignInServers.GRANTS).keys)
        assertEquals(setOf("id", "claimSecret", "result"), servers.body(FakeSignInServers.RESULT).keys)
    }

    @Test fun anAnswerThatDoesntCheckOutIsCancelled() {
        val other = FakeComputer(seed = 9)
        val cases = listOf(
            "another key" to computer.claimed(key = other.key),
            "another id" to computer.claimed(id = other.id),
            "a signature by another key" to computer.claimed(signature = other.signature, document = other.document),
            "a changed document" to computer.claimed(document = CanonicalBase64Url.encode(computer.documentBytes + ' '.code.toByte())),
            "version 2" to FakeComputer(version = 2).claimed(),
            "an unknown platform" to FakeComputer(platform = "amiga").claimed(),
            "no name" to FakeComputer(name = "").claimed(),
            "a padded document" to computer.claimed(document = computer.document + "="),
        )
        for ((case, body) in cases) {
            // Every fake computer here has the same key, so each answer is for the scanned code.
            val code = ComputerCode.parse(computer.link)!!
            val servers = FakeSignInServers { path, _ -> if (path == FakeSignInServers.CLAIM) Triple(200, body, null) else Triple(204, "", null) }
            val secret = ClaimSecret.random()
            assertEquals(case, ComputerIssue.Unverified, issue { api(servers).claim(code, secret) })
            assertEquals(case, listOf(FakeSignInServers.CLAIM, FakeSignInServers.CANCEL), servers.paths())
            assertEquals(case, secret.value, servers.body(FakeSignInServers.CANCEL)["claimSecret"]!!.jsonPrimitive.content)
        }
    }

    @Test fun everyRefusalSaysWhy() {
        val code = ComputerCode.parse(computer.link)!!
        val relay = listOf(
            Triple(409, """{"code":"conflict","error":"x"}""", ComputerIssue.Claimed),
            Triple(410, """{"code":"expired","error":"x"}""", ComputerIssue.Expired),
            Triple(410, """{"code":"cancelled","error":"x"}""", ComputerIssue.Cancelled),
            Triple(404, """{"code":"not_found","error":"x"}""", ComputerIssue.NotFound),
            Triple(400, """{"code":"invalid","error":"x"}""", ComputerIssue.Invalid),
            Triple(200, "not json", ComputerIssue.Invalid),
        )
        for ((status, body, expected) in relay) {
            val servers = FakeSignInServers { _, _ -> Triple(status, body, null) }
            assertEquals("$status $body", expected, issue { api(servers).claim(code, ClaimSecret.random()) })
        }
        val grants = listOf(
            Triple(400, """{"code":"invalid","error":"x"}""", ComputerIssue.Invalid),
            Triple(400, """{"code":"invalid","error":"Sign-in request already approved."}""", ComputerIssue.AlreadyApproved),
            Triple(429, """{"code":"rate_limited","error":"x"}""", ComputerIssue.RateLimited),
            Triple(403, """{"code":"forbidden","error":"x"}""", ComputerIssue.Forbidden),
            Triple(403, """{"code":"ineligible","error":"x"}""", ComputerIssue.Ineligible),
            Triple(200, """{"sealed":"not base64!","expiresAt":1}""", ComputerIssue.Invalid),
        )
        for ((status, body, expected) in grants) {
            val servers = FakeSignInServers { path, _ -> if (path == FakeSignInServers.CLAIM) Triple(200, computer.claimed(), null) else Triple(status, body, null) }
            val api = api(servers)
            val request = runBlocking { api.claim(code, ClaimSecret.random()) }
            assertEquals("$status $body", expected, issue { api.grant(request, token) })
        }
        val claimedLate = FakeSignInServers { _, _ -> Triple(200, computer.claimed(expiresAt = 1), null) }
        assertEquals(ComputerIssue.Expired, issue { api(claimedLate).claim(code, ClaimSecret.random()) })
    }

    @Test fun a401RefreshesOnceThenSaysTheSignInEnded() = runBlocking {
        var refused = 1
        val servers = FakeSignInServers { path, auth ->
            when {
                path == FakeSignInServers.CLAIM -> Triple(200, computer.claimed(), null)
                path == FakeSignInServers.GRANTS && refused-- > 0 -> Triple(401, """{"code":"unauthorized","error":"x"}""", null)
                else -> Triple(200, """{"sealed":"${FakeSignInServers.SEALED}","expiresAt":1}""", null)
            }
        }
        val api = api(servers)
        val request = api.claim(ComputerCode.parse(computer.link)!!, ClaimSecret.random())
        assertEquals(FakeSignInServers.SEALED, api.grant(request, token).sealed)
        assertEquals(listOf(null, "access-1"), tokens)
        assertEquals(listOf("Bearer access-1", "Bearer access-2"), servers.asked.filter { it.path == FakeSignInServers.GRANTS }.map { it.auth })
        refused = 5
        tokens.clear()
        assertEquals(ComputerIssue.Unauthorized, issue { api.grant(request, token) })
        assertEquals(2, tokens.size)
    }

    @Test fun busyAndRateLimitedAreAskedAgainAfterTheirWait() = runBlocking {
        var busy = 2
        val servers = FakeSignInServers { path, _ ->
            when {
                busy-- > 0 -> if (busy == 1) Triple(429, """{"code":"rate_limited","error":"x"}""", "7") else Triple(503, "", null)
                path == FakeSignInServers.CLAIM -> Triple(200, computer.claimed(), null)
                else -> Triple(204, "", null)
            }
        }
        api(servers).claim(ComputerCode.parse(computer.link)!!, ClaimSecret.random())
        assertEquals(listOf(7_000L, 2_000L), waits)
        assertEquals(3, servers.paths().count { it == FakeSignInServers.CLAIM })
        // Still refused after a few tries: said, for the person to try again.
        waits.clear()
        val always = FakeSignInServers { _, _ -> Triple(429, """{"code":"rate_limited","error":"x"}""", "600") }
        assertEquals(ComputerIssue.RateLimited, issue { api(always).claim(ComputerCode.parse(computer.link)!!, ClaimSecret.random()) })
        assertEquals(listOf(30_000L, 30_000L, 30_000L), waits)
        val down = FakeSignInServers { _, _ -> Triple(503, "", null) }
        assertEquals(ComputerIssue.Unavailable, issue { api(down).claim(ComputerCode.parse(computer.link)!!, ClaimSecret.random()) })
    }

    @Test fun theSameResultAgainIsFine() = runBlocking {
        val servers = FakeSignInServers(FakeSignInServers.happy(computer))
        val api = api(servers)
        val secret = ClaimSecret.random()
        val request = api.claim(ComputerCode.parse(computer.link)!!, secret)
        val grant = api.grant(request, token)
        api.result(request, secret, grant)
        api.result(request, secret, grant)
        assertEquals(2, servers.paths().count { it == FakeSignInServers.RESULT })
    }

    @Test fun onlyTheFirstRejectionOrZeroSubmissionsProvesNonDelivery() = runBlocking {
        for (statuses in listOf(listOf(410), listOf(503, 410), listOf(500, 410), listOf(204))) {
            val happy = FakeSignInServers.happy(computer)
            var attempts = 0
            val servers = FakeSignInServers { path, auth ->
                when (path) {
                    FakeSignInServers.GRANTS -> Triple(200, """{"sealed":"${FakeSignInServers.SEALED}","onboarding":"inference","handoffId":"original"}""", null)
                    FakeSignInServers.RESULT -> Triple(statuses[attempts++], "{}", null)
                    else -> happy(path, auth)
                }
            }
            val api = api(servers)
            val secret = ClaimSecret.random()
            val request = api.claim(ComputerCode.parse(computer.link)!!, secret)
            val delivery = ComputerDelivery()
            val grant = api.grant(request, token, GrantOnboarding.Pair, delivery)
            assertEquals("original", delivery.handoffId)
            assertTrue(delivery.safeToCancel)
            runCatching { api.result(request, secret, grant, delivery) }
            if (statuses.first() == 500) runCatching { api.result(request, secret, grant, delivery) } // Try again
            assertEquals(statuses.size, attempts)
            assertEquals(statuses.toString(), statuses == listOf(410), delivery.safeToCancel)
        }
    }
}
