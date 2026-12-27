package com.slopus.happy.clienttools

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.connection.AgentConnectionException
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import java.io.IOException
import kotlin.coroutines.EmptyCoroutineContext

/** When a registration that failed goes again, through the real routes over a transport that answers as told. */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(AndroidJUnit4::class)
class ClientToolsRegistrationTest {
    private var answer: () -> TransportResponse = { registered }
    private val registered = json(200, """{"handle":"android-1","calls":[]}""")
    /** When each registration arrived, in virtual milliseconds. */
    private val sentAt = mutableListOf<Long>()

    private fun json(status: Int, body: String) = TransportResponse(status, mapOf("content-type" to "application/json"), body.toByteArray())
    private fun refusal(status: Int, code: String) = json(status, """{"error":"No.","code":"$code"}""")

    private fun TestScope.tools(): ClientTools {
        val transport = object : Transport {
            override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                assertEquals("PUT", method)
                sentAt += testScheduler.currentTime
                return answer()
            }
            override suspend fun close() = Unit
        }
        val allowances = ClientToolAllowances(ApplicationProvider.getApplicationContext<Context>().getSharedPreferences("client-tools-registration-test", Context.MODE_PRIVATE))
        val process = ClientToolsProcess(allowances) { ClientToolsDevice("device-1", tablet = false, name = "Pixel", appVersion = "1.2.3") }
        // Read on another thread the first time, which virtual time doesn't wait for.
        runBlocking { process.device() }
        return ClientTools(backgroundScope, AgentClientToolsBackend(AgentClient(transport, "token")), process, "c1", main = EmptyCoroutineContext, now = { testScheduler.currentTime })
    }

    private object Screen : ClientToolsScreen {
        override fun currentView() = ClientToolsView("home")
        override suspend fun openLink(url: String) = Unit
        override suspend fun switchTab(tab: String) = Unit
        override suspend fun createDraft(text: String, agentId: String?) = true
        override suspend fun openWebPage(url: String) = Unit
    }

    /** On screen and settled, with [answer] what the server says from the first registration on. */
    private fun TestScope.opened(): ClientTools = tools().also {
        it.show(Screen, listOf("home"), active = true)
        it.served(true)
        advanceTimeBy(1_000)
        it.opened("st1")
        runCurrent()
    }

    /** Refused: silent until the minute is up, a change or a new stream, whichever is first. */
    private fun waits(status: Int, code: String) = runTest {
        answer = { refusal(status, code) }
        val tools = opened()
        assertEquals(listOf(1_000L), sentAt)
        advanceTimeBy(ClientTools.RENEW_MILLIS)
        assertEquals("not before the minute is up", listOf(1_000L), sentAt)
        runCurrent()
        assertEquals(listOf(1_000L, 61_000L), sentAt)
        advanceTimeBy(5_000)
        tools.show(Screen, listOf("home", "files"), active = true)
        advanceTimeBy(ClientTools.SETTLE_MILLIS + 1)
        assertEquals("a change goes", listOf(1_000L, 61_000L, 66_250L), sentAt)
        advanceTimeBy(5_000)
        tools.closed()
        tools.opened("st2")
        runCurrent()
        assertEquals("a new stream goes at once", listOf(1_000L, 61_000L, 66_250L, 71_251L), sentAt)
        advanceTimeBy(ClientTools.RENEW_MILLIS)
        assertEquals(4, sentAt.size)
    }

    @Test fun a400Waits() = waits(400, "invalid_request")
    @Test fun a404Waits() = waits(404, "not_found")
    @Test fun a409Waits() = waits(409, "too_many_clients")

    /** Never answered: again after 1 s, twice as long each time up to 30 s, and from 1 s again once one was answered. */
    private fun retries(failure: () -> TransportResponse) = runTest {
        answer = failure
        val tools = opened()
        advanceTimeBy(95_000)
        val gaps = sentAt.zipWithNext { a, b -> b - a }
        assertEquals(listOf(1_000L, 2_000L, 4_000L, 8_000L, 16_000L, 30_000L, 30_000L), gaps)
        answer = { registered }
        advanceTimeBy(30_000)
        val answered = sentAt.size
        assertEquals(9, answered)
        advanceTimeBy(20_000)
        assertEquals("answered, it waits for the renewal", answered, sentAt.size)
        answer = failure
        tools.show(Screen, listOf("home", "files"), active = true)
        advanceTimeBy(ClientTools.SETTLE_MILLIS + 3_100)
        assertEquals(listOf(1_000L, 2_000L), sentAt.drop(answered).zipWithNext { a, b -> b - a })
    }

    @Test fun aNetworkErrorRetriesWithBackoff() = retries { throw IOException("offline") }
    @Test fun anUnreachableServerRetriesWithBackoff() = retries { throw AgentConnectionException(AgentConnectionException.Reason.Unavailable) }
    @Test fun a503RetriesWithBackoff() = retries { refusal(503, "unavailable") }
    @Test fun a500RetriesWithBackoff() = retries { refusal(500, "internal") }
}
