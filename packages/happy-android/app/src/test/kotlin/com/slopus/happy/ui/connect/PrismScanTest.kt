package com.slopus.happy.ui.connect

import com.slopus.happy.connection.AgentOrigin
import com.slopus.happy.connection.ComputerSignInApi
import com.slopus.happy.connection.FakeComputer
import com.slopus.happy.connection.FakeSignInServers
import com.slopus.happy.connection.PrismPrefix
import java.io.IOException
import java.security.MessageDigest
import java.util.Base64
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.yield
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import okhttp3.Call
import okhttp3.OkHttpClient
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PrismScanTest {
    private val computer = FakeComputer()
    private val relay = AgentOrigin.parse("https://relay.example")
    private val cluster = AgentOrigin.parse("https://cluster.example")
    private val path = "/v2/auth/sign-in-request/lookup"
    private val wakePath = "/v2/auth/sign-in-request/wake"
    private val prefix = Base64.getUrlEncoder().withoutPadding().encodeToString(
        MessageDigest.getInstance("SHA-256").digest("happy-prism:v1\n".toByteArray() + Base64.getUrlDecoder().decode(computer.key)),
    ).take(10)
    private val complete = PrismReading(4, prefix)

    @Test fun onlyAStableFirstViewWakesDesktopAtMostOnceEveryFourSeconds() = runBlocking {
        var now = 1L
        val first = CompletableDeferred<Unit>()
        val servers = FakeSignInServers { _, _ ->
            first.complete(Unit)
            Triple(200, """{"publicKey":"${computer.key}"}""", null)
        }
        val api = ComputerSignInApi(servers.http, relay, cluster)
        var attempts = 0
        val wake = PrismWake({ attempts++; api.wakePrism(it) }, { now })
        val session = ScanSession(this, { error("No full H yet") }, { _, _ -> }, { error("A wake never signs in") }, wake)
        session.prism(PrismReading(0, wakeFace = 7))
        session.prism(PrismReading(1, wakeFace = -1))
        session.prism(PrismReading(1, wakeFace = 524288))
        assertEquals(0, attempts)
        session.prism(PrismReading(1, wakeFace = 0))
        withTimeout(5000) { first.await() }
        assertEquals(listOf(wakePath), servers.paths())
        val asked = servers.asked.single()
        assertEquals(relay.value + wakePath, asked.url)
        assertNull(asked.auth)
        assertTrue(asked.body == buildJsonObject { put("face", 0) })
        now += 3999
        repeat(20) { session.prism(PrismReading(2, wakeFace = 524287)) }
        assertEquals(1, attempts)
        now++
        session.prism(PrismReading(2, wakeFace = 524287))
        assertEquals(2, attempts)
        session.close()
        now += 5000
        session.prism(PrismReading(1, wakeFace = 1))
        assertEquals(2, attempts)
    }

    @Test fun onlyACompleteValidPrefixAsksTheRelayAndReturnsTheOrdinaryComputerQr() = runBlocking {
        val servers = FakeSignInServers { _, _ -> Triple(200, """{"publicKey":"${computer.key}"}""", null) }
        val api = ComputerSignInApi(servers.http, relay, cluster)
        val result = CompletableDeferred<String>()
        var decoded = 0
        var pages = 0
        val session = ScanSession(this, api::resolvePrism, { n, _ -> pages = n }, { decoded++; result.complete(it) })
        for (i in 0..3) {
            session.prism(PrismReading(i, prefix))
            assertEquals(i, pages)
        }
        for (bad in listOf(null, "", prefix.drop(1), prefix + "A", prefix.dropLast(1) + "/", "\n" + prefix.drop(1))) {
            session.prism(PrismReading(4, bad))
        }
        yield()
        assertTrue(servers.asked.isEmpty())
        repeat(3) { session.prism(complete) }
        assertEquals(4, pages)
        val text = withTimeout(5000) { result.await() }
        session.prism(complete)
        session.decoded("other QR")
        assertEquals(1, decoded)
        assertTrue(computer.link == text)
        for (kind in ConnectKind.entries) {
            val route = ScanRoute.of(text, kind) as ScanRoute.ComputerSignIn
            assertTrue(route.code?.key == computer.key)
        }
        val asked = servers.asked.single()
        assertEquals(relay.value + path, asked.url)
        assertNull(asked.auth)
        assertNull(asked.device)
        assertTrue(asked.body == buildJsonObject { put("prefix", prefix) })
        assertFalse(PrismPrefix.parse(prefix).toString().contains(prefix))
        assertFalse(complete.toString().contains(prefix))
    }

    @Test fun anUnverifiedOrUnavailableKeyNeverBecomesAScan() = runBlocking {
        val valid = """{"publicKey":"${computer.key}"}"""
        val other = """{"publicKey":"${FakeComputer(8).key}"}"""
        val parsed = PrismPrefix.parse(prefix)!!
        // The request ID's digest has no Prism domain separator.
        assertNull(PrismPrefix.parse(computer.id.take(10))!!.verify(computer.key))
        for ((status, body) in listOf(
            302 to valid, 404 to valid, 409 to valid, 410 to valid, 429 to valid, 503 to valid,
            200 to "{", 200 to "{}", 200 to other, 200 to (valid + " ".repeat(1024)),
            200 to """{"publicKey":42}""", 200 to """{"publicKey":"${computer.key}="}""",
            200 to """{"publicKey":"${"A".repeat(42)}B"}""",
            200 to """{"publicKey":"${computer.link}"}""",
        )) {
            val servers = FakeSignInServers { _, _ -> Triple(status, body, null) }
            assertNull(ComputerSignInApi(servers.http, relay, cluster).resolvePrism(parsed))
            assertEquals(listOf(path), servers.paths())
        }
    }

    @Test fun aRepeatedExpiredHDoesNotLoopAndQrStillWorks() = runBlocking {
        var count = 0
        var failed = false
        val results = mutableListOf<String>()
        val session = ScanSession(this, { count++; null }, { _, error -> failed = error }, results::add)
        repeat(3) {
            session.prism(complete)
            yield()
            assertTrue(failed)
        }
        assertEquals(1, count)
        assertTrue(results.isEmpty())
        session.decoded("happy://direct?example")
        assertEquals(listOf("happy://direct?example"), results)
    }

    @Test fun eitherQrOrLeavingTheScannerCancelsTheHttpCallAndIgnoresLateFrames() = runBlocking {
        for (qr in listOf(false, true)) {
            val started = CompletableDeferred<Call>()
            val release = CountDownLatch(1)
            val http = OkHttpClient.Builder().addInterceptor { chain ->
                started.complete(chain.call())
                release.await(5, TimeUnit.SECONDS)
                throw IOException("offline")
            }.build()
            val results = mutableListOf<String>()
            val session = ScanSession(this, ComputerSignInApi(http, relay, cluster)::resolvePrism, { _, _ -> }, results::add)
            try {
                session.prism(complete)
                val call = withTimeout(5000) { started.await() }
                assertEquals("POST", call.request().method)
                if (qr) session.decoded("ordinary QR") else session.close()
                assertTrue(call.isCanceled())
                session.prism(complete)
                session.decoded("late QR")
            } finally {
                release.countDown()
            }
            yield()
            assertEquals(if (qr) listOf("ordinary QR") else emptyList(), results)
        }
    }
}
