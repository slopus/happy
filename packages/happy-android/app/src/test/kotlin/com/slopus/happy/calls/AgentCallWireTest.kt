package com.slopus.happy.calls

import com.slopus.happy.agent.AgentClient
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AgentCallWireTest {
    private val quote = VoicePlugin("elevenlabs_voice", "ElevenLabs Voice", "ElevenLabs", true, 120000)

    private val response = """{
        "call":{"id":"C","kind":"agent","agentId":"work/a b","agentTitle":"Trip planning","channelId":null,
            "status":"active","startedBy":"U","startedAt":1800000000000,"recording":false,"participants":[
                {"participantId":"Q","role":"agent","agentId":"work/a b","agentTitle":"Trip planning","userId":null,"broadcast":"calls/C/Q","connected":false},
                {"participantId":"P","role":"user","userId":"U","broadcast":"calls/C/P","connected":true},
                {"participantId":"R","role":"user","userId":"visitor","broadcast":"calls/C/R","connected":true}]},
        "session":{"relay":{"url":"https://relay.invalid/opaque","token":"sensitive","protocols":["moq-transport-18"],"expiresAt":1800003600000},
            "namespace":"calls/C","publish":"calls/C/P","participantId":"P","codecs":{"preferred":"mp4a.40.2","fallback":"opus"},
            "media":{"scheme":"happy-calls-frame-v1","key":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="}}
    }""".trimIndent()

    private val asked = mutableListOf<Triple<String, String, String?>>()
    private fun backend(id: String?, error: Boolean = false, refusal: Pair<Int, String>? = null): ClusterCalls {
        val transport = object : Transport {
            override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                assertEquals("POST", method)
                asked += Triple(path, checkNotNull(body).decodeToString(), headers["X-Happy-Client-Id"])
                if (path.endsWith("/focus")) return TransportResponse(204)
                refusal?.let { (status, code) -> return TransportResponse(status, body = """{"code":"$code","error":"Unavailable"}""".toByteArray()) }
                if (error) return TransportResponse(503, body = """{"code":"calls_unavailable","error":"Please try later"}""".toByteArray())
                return TransportResponse(200, body = response.toByteArray())
            }
            override suspend fun close() = Unit
        }
        return ClusterCalls(AgentClient.lazy(cloud = true) { AgentClient.Link(transport, "test", clientId = id) })
    }

    @Test fun homeWithoutAClientOrFocusAndChatWithRegisteredTools() = runTest {
        backend(null).startAgent(null, null, "home", quote)
        assertEquals(Triple("/v0/calls/agent", """{"mutationId":"home","pluginId":"elevenlabs_voice","pricePerMinuteMicros":120000}""", null), asked.single())
        val joined = backend("registered").startAgent("work/a b", "space4", "focus", quote)
        assertEquals(Triple("/v0/agents/work%2Fa%20b/call", """{"mutationId":"focus","pluginId":"elevenlabs_voice","pricePerMinuteMicros":120000,"sidebarSpaceId":"space4"}""", "registered"), asked.last())
        assertNull(joined.call.channelId)
        assertFalse(joined.call.recording)
        assertEquals(CallAgent("work/a b", "Trip planning"), joined.call.destination)
        assertEquals(listOf(joined.call.destination, CallUser("U"), CallUser("visitor")), joined.call.present.map { it.party })
        assertEquals(mapOf("Q" to "calls/C/Q", "R" to "calls/C/R"), CallsStore.othersOf(joined.call, joined.session.participantId))
        assertFalse(joined.session.toString().contains("sensitive"))
        assertFalse(joined.session.toString().contains("opaque"))
    }

    @Test fun focusUsesTheSameClientAndSendsExplicitNullAtHome() = runTest {
        val client = backend("phone")
        client.startAgent(null, null, "once", quote)
        client.focus("C/1", AgentCallFocus("work", "team"))
        assertEquals(Triple("/v0/calls/C%2F1/focus", """{"agentId":"work","sidebarSpaceId":"team"}""", "phone"), asked.last())
        client.focus("C/1", AgentCallFocus(null, null))
        assertEquals(Triple("/v0/calls/C%2F1/focus", """{"agentId":null}""", "phone"), asked.last())
    }

    @Test fun paymentPolicyAndQuoteRefusalsNeverRepeatTheStart() = runTest {
        for ((code, status, expected) in listOf(
            Triple("voice_disabled", 403, CallRefusal.VoiceDisabled),
            Triple("voice_price_changed", 409, CallRefusal.VoiceChanged),
            Triple("voice_payment_required", 402, CallRefusal.VoicePayment),
        )) {
            asked.clear()
            val failure = runCatching { backend("phone", refusal = status to code).startAgent(null, null, "once", quote) }.exceptionOrNull() as CallException
            assertEquals(expected, failure.refusal)
            assertEquals(1, asked.size)
        }
    }

    @Test fun aServerRefusalIsShownOnce() = runTest {
        val failure = runCatching { backend("phone", error = true).startAgent(null, null, "once", quote) }.exceptionOrNull() as CallException
        assertEquals(CallRefusal.Said("Please try later"), failure.refusal)
        assertEquals(1, asked.size)
    }

    @Test fun agentCallsRequireBothCapabilitiesAndBothFlags() {
        val config = Json.parseToJsonElement("""{"featureFlags":["voice_calls","agent_calls"]}""").jsonObject
        assertFalse(agentCallsOffered(false, config))
        assertFalse(agentCallsOffered(true, null))
        assertFalse(agentCallsOffered(true, Json.parseToJsonElement("""{"featureFlags":["voice_calls"]}""").jsonObject))
        assertTrue(agentCallsOffered(true, config))
        assertFalse(callsOffered(false, config))
        assertTrue(callsOffered(true, config))
    }
}
