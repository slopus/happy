package com.slopus.happy.connection

import com.slopus.happy.crypto.CanonicalBase64Url
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

internal val desktopRequestId = CanonicalBase64Url.encode(ByteArray(32) { it.toByte() })
internal val desktopSecret = CanonicalBase64Url.encode(ByteArray(32) { (255 - it).toByte() })
internal val desktopLink = "${DesktopCode.PREFIX}$desktopRequestId.$desktopSecret"
internal const val tenantId = "12345678-1234-5678-9abc-0123456789ab"
internal val tenantOrigin = AgentOrigin.parse("https://acme.happy-clusters.com")
internal fun tenantSession(current: () -> Boolean = { true }) = DesktopSession(tenantOrigin, AccessToken(jwt(tenantOrigin.value), null), tenantId, current)
internal fun desktopPreview(until: Long) = """{"computerName":"Lab Mac","expiresAt":$until,"serverId":"$tenantId","serverName":"acme","accountLabel":"Sam"}"""

internal class DesktopServer {
    val requests = CopyOnWriteArrayList<Request>()
    var result = desktopPreview(System.currentTimeMillis() + 120_000)
    var status = 200
    val client = OkHttpClient.Builder().addInterceptor { chain ->
        val request = chain.request()
        requests += request
        Response.Builder().request(request).protocol(Protocol.HTTP_1_1).message("test").code(status)
            .header("Location", "https://example.invalid/").body(result.toResponseBody()).build()
    }.build()
}

class DesktopSignInTest {
    private val server = DesktopServer()
    private var now = 100L
    private val api = DesktopSignInApi(server.client) { now }
    private val code = DesktopCode.parse(desktopLink)!!

    @Test fun onlyTwoCanonicalKeysOnTheFixedFragment() {
        assertEquals(desktopRequestId, code.requestId)
        assertEquals(desktopSecret, code.qrSecret)
        assertFalse(code.toString().contains(desktopSecret))
        val body = "$desktopRequestId.$desktopSecret"
        for (bad in listOf("", "$body=", body.dropLast(1), body.dropLast(1) + "B", body.replace('.', '/'),
            "${desktopRequestId.dropLast(1)}B.$desktopSecret", "$body#", "$body?", "$body&host=bad", "$body%20", "$body\n")) {
            assertNull(DesktopCode.parse(DesktopCode.PREFIX + bad))
        }
        for (prefix in listOf("http://link.happy.page/#1/signin?", "https://link.happy.page:443/#1/signin?", "https://bad@link.happy.page/#1/signin?",
            "https://link.happy.page.evil.net/#1/signin?", "https://link.happy.page/?host=bad#1/signin?", "https://link.happy.page/#2/signin?", "happy://signin?")) {
            assertNull(DesktopCode.parse(prefix + body))
        }
    }

    @Test fun bothPostsAreBoundToTheLiveTenantAndOnlyTheBodyHasSecrets() = runBlocking {
        val session = tenantSession()
        val preview = api.preview(code, session)
        assertEquals("Lab Mac", preview.computerName)
        assertEquals("Sam", preview.accountLabel)
        assertEquals("acme", preview.serverName)
        assertEquals(1, server.requests.size)
        server.result = """{"approved":true}"""
        api.approve(code, session, preview)
        assertEquals(listOf("preview", "approve"), server.requests.map { it.url.pathSegments.last() })
        for (request in server.requests) {
            assertEquals("POST", request.method)
            assertEquals("${tenantOrigin.value}/v0/desktop-signin/${request.url.pathSegments.last()}", request.url.toString())
            assertEquals("Bearer ${session.token.value}", request.header("Authorization"))
            val body = Buffer().also { request.body!!.writeTo(it) }.readUtf8()
            assertEquals("""{"requestId":"$desktopRequestId","qrSecret":"$desktopSecret"}""", body)
        }
    }

    private suspend fun refused(issue: DesktopIssue, call: suspend () -> Unit) {
        assertEquals(issue, (runCatching { call() }.exceptionOrNull() as? DesktopFailure)?.issue)
    }

    @Test fun onlyAnActiveMatchingCloudSessionCanSendAnything() = runBlocking {
        val other = AgentOrigin.parse("https://outside.example")
        for (session in listOf(DesktopSession(other, AccessToken(jwt(other.value), null), current = { true }),
            DesktopSession(tenantOrigin, AccessToken(jwt(other.value), null), current = { true }),
            DesktopSession(tenantOrigin, AccessToken("device", null), current = { true }), tenantSession { false })) {
            refused(DesktopIssue.SignIn) { api.preview(code, session) }
        }
        assertTrue(server.requests.isEmpty())
        var live = true
        val session = tenantSession { live }
        server.result = desktopPreview(150)
        val preview = api.preview(code, session)
        live = false
        refused(DesktopIssue.SignIn) { api.approve(code, session, preview) }
        live = true
        now = 150
        refused(DesktopIssue.Expired) { api.approve(code, session, preview) }
        assertEquals(1, server.requests.size)
    }

    @Test fun invalidAnswersAndRefusalsNeverBecomeApproval() = runBlocking {
        val session = tenantSession()
        val preview = api.preview(code, session)
        for (answer in listOf("{}", desktopPreview(200).replace("acme", "other"), desktopPreview(200).replace("Lab Mac", "a\\nb"),
            desktopPreview(200).replace(tenantId, "12345678-1234-5678-9abc-0123456789ac"))) {
            server.result = answer
            refused(DesktopIssue.Invalid) { api.preview(code, session) }
        }
        server.result = desktopPreview(now)
        refused(DesktopIssue.Expired) { api.preview(code, session) }
        server.result = """{"approved":"true"}"""
        refused(DesktopIssue.Invalid) { api.approve(code, session, preview) }
        for ((status, issue) in mapOf(307 to DesktopIssue.Unavailable, 400 to DesktopIssue.Invalid, 401 to DesktopIssue.SignIn, 403 to DesktopIssue.Denied,
            404 to DesktopIssue.Expired, 429 to DesktopIssue.Unavailable, 503 to DesktopIssue.Unavailable)) {
            server.status = status
            refused(issue) { api.preview(code, session) }
        }
    }
}
