package com.slopus.happy.agent

import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.presence.UserStatus
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The reader's own status, set and cleared from Settings › Profile (`/v0/profile/status`). */
@OptIn(ExperimentalCoroutinesApi::class)
class ProfileStatusTest {
    private var gate: CompletableDeferred<Unit>? = null
    private var refuse = false
    private val asked = mutableListOf<Pair<String, String?>>()
    private val client = AgentClient(object : Transport {
        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
            asked += "$method $path" to body?.decodeToString()
            gate?.await()
            if (refuse && method != "GET") return TransportResponse(500, body = """{"error":"No.","code":"internal"}""".toByteArray())
            val answer = when ("$method $path") {
                "GET /v0/profile" -> """{"profile":{"userId":"me","name":"Ada","version":"1","status":{"emoji":"🎧","text":"Heads down","updatedAt":1}}}"""
                "PUT /v0/profile/status" -> """{"status":{"emoji":"🌴","text":"Away","updatedAt":9}}"""
                "DELETE /v0/profile/status" -> """{"status":null}"""
                else -> error("Unexpected $method $path")
            }
            return TransportResponse(200, body = answer.toByteArray())
        }
        override suspend fun close() {}
    }, "token", cloud = true)

    @Test
    fun theProfileReadsItsStatus() = runTest {
        val source = AgentProfileSource(client, MutableSharedFlow(), backgroundScope)
        source.refresh()
        runCurrent()
        assertEquals(UserStatus("🎧", "Heads down", 1), source.state.value.status)
    }

    @Test
    fun aNewStatusShowsAtOnceAndIsTheServersOnceSaved() = runTest {
        val source = AgentProfileSource(client, MutableSharedFlow(), backgroundScope)
        gate = CompletableDeferred()
        val save = async { source.setStatus(UserStatus("🌴", "Away")) }
        runCurrent()
        assertEquals("🌴 Away", source.state.value.status?.line)
        gate!!.complete(Unit)
        save.await()
        assertEquals(UserStatus("🌴", "Away", 9), source.state.value.status)
        val (path, body) = asked.single()
        assertEquals("PUT /v0/profile/status", path)
        val sent = AgentClient.json.parseToJsonElement(body!!) as JsonObject
        assertEquals(setOf("emoji", "text", "mutationId"), sent.keys)

        // Words alone send the emoji as null, not left out.
        source.setStatus(UserStatus(text = "Away"))
        assertEquals(JsonNull, (AgentClient.json.parseToJsonElement(asked.last().second!!) as JsonObject)["emoji"])
        source.setStatus(null)
        assertEquals("DELETE /v0/profile/status", asked.last().first)
        assertNull(source.state.value.status)
    }

    @Test
    fun aRefusedStatusShowsTheOneBeforeAgain() = runTest {
        val source = AgentProfileSource(client, MutableSharedFlow(), backgroundScope)
        source.refresh()
        runCurrent()
        refuse = true
        assertTrue(runCatching { source.setStatus(null) }.isFailure)
        assertEquals("🎧 Heads down", source.state.value.status?.line)
    }
}
