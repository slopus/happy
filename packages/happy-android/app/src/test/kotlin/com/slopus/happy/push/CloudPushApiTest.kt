package com.slopus.happy.push

import com.slopus.happy.agent.AgentClient
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.test.runTest
import org.junit.Assert.*
import org.junit.Test

class CloudPushApiTest {
    private val id = "4470b26d-5c8b-4921-9aad-b0a9a62a17a3"
    private val version = "24e65a60-b9a8-4ba4-9605-05d942595948"
    private val token = "HappyPushToken[0123456789ABCDEFGHIJKL]"
    private val settings = """{"enabled":true}"""
    private val registration = CloudPushRegistration(id, version, 1_796_688_000_000)
    private fun registered() = """{"registration":{"id":"$id","version":"$version","expiresAt":1796688000000}}"""

    private data class Asked(val method: String, val path: String, val body: String?, val headers: Map<String, String>)
    private class Server : Transport {
        val asked = mutableListOf<Asked>()
        var status = 200
        var body = "{}"
        var cancel = false
        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
            assertEquals("server-bearer", credential)
            asked += Asked(method, path, body?.decodeToString(), headers)
            if (cancel) throw CancellationException()
            return TransportResponse(status, mapOf("content-type" to "application/json"), this.body.toByteArray())
        }
        override suspend fun close() {}
    }
    private fun api(server: Server) = CloudPushApi(AgentClient(server, "server-bearer", cloud = true))

    @Test fun statusIsAuthenticatedAndCarriesOnlyOsFactsAndOptionalRegistration() = runTest {
        val server = Server()
        val status = CloudPushStatus(CloudPushStatus.Authorization.Denied, CloudPushStatus.Channel.Unknown, null)
        api(server).report(status, null)
        assertEquals(Asked("PUT", "/v0/cloud/push/status", """{"platform":"android","authorization":"denied","urgentChannel":"unknown","bypassDnd":null}""", emptyMap()), server.asked.single())
        api(server).report(CloudPushStatus(CloudPushStatus.Authorization.Authorized, CloudPushStatus.Channel.Disabled, false), id)
        assertEquals("""{"platform":"android","authorization":"authorized","urgentChannel":"disabled","bypassDnd":false,"registrationId":"$id"}""", server.asked.last().body)
    }

    @Test fun registrationExposesOnlyWrapperAndContractMetadata() = runTest {
        val server = Server().apply { body = registered() }
        assertEquals(registration, api(server).register(id, HappyPushToken.parse(token)!!, "com.slopus.happy.dev", "en-US"))
        assertEquals(Asked("PUT", "/v0/cloud/push/registrations/$id", """{"token":"$token","platform":"android","appId":"com.slopus.happy.dev","locale":"en-US","callToken":"$token"}""", emptyMap()), server.asked.single())
    }

    @Test fun callsRingByTheDevicesOwnTokenAndAServerBeforeCallsIsAskedWithout() = runTest {
        val server = Server().apply { body = registered().replace("1796688000000", "1796688000000,\"calls\":true") }
        assertEquals(registration.copy(calls = true), api(server).register(id, HappyPushToken.parse(token)!!, "com.slopus.happy.dev", null))
        // An older server refuses the unknown field: the same registration again, without it.
        val older = object : Transport {
            val asked = mutableListOf<String?>()
            override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                val text = body?.decodeToString()
                asked += text
                return if (text?.contains("callToken") == true) TransportResponse(400, mapOf("content-type" to "application/json"), """{"error":{"code":"invalid_request","message":"bad"}}""".toByteArray())
                else TransportResponse(200, mapOf("content-type" to "application/json"), registered().toByteArray())
            }
            override suspend fun close() {}
        }
        assertEquals(registration, CloudPushApi(AgentClient(older, "server-bearer", cloud = true)).register(id, HappyPushToken.parse(token)!!, "com.slopus.happy.dev", null))
        assertEquals(listOf(true, false), older.asked.map { it!!.contains("callToken") })
    }

    @Test fun unregisterUsesExactOpaqueVersion() = runTest {
        val server = Server().apply { status = 204 }
        val api = api(server)
        api.unregister(registration)
        assertEquals(listOf("DELETE"), server.asked.map { it.method })
        assertNull(server.asked.single().body)
        assertTrue(server.asked.all { it.headers == mapOf("If-Match" to version) })
        assertEquals("/v0/cloud/push/registrations/$id", server.asked.single().path)
    }

    @Test fun settingsRequireOnlyMasterSwitchAndRoundTripUnchanged() = runTest {
        val server = Server().apply { body = settings }
        val api = api(server)
        val result = api.settings()
        assertEquals(CloudPushSettings(true), result)
        assertEquals(result, api.settings(result))
        assertEquals(settings, server.asked.last().body)
        for (invalid in listOf("{}", """{"enabled":null}""", """{"enabled":true,"hideMessageContent":true}""")) {
            server.body = invalid
            assertThrows(CloudPushException::class.java) { kotlinx.coroutines.runBlocking { api.settings() } }
        }
    }

    @Test fun mismatchedOrMalformedRegistrationIsRejectedWithoutEchoingBody() = runTest {
        val server = Server()
        for (body in listOf(registered().replace(id, version), registered().replace(version, "bad-version"), registered().replace("1796688000000", "0"), """{"token":"$token"}""")) {
            server.body = body
            val error = assertThrows(CloudPushException::class.java) {
                kotlinx.coroutines.runBlocking { api(server).register(id, HappyPushToken.parse(token)!!, "com.slopus.happy.preview", null) }
            }
            assertEquals("Cloud push request failed", error.message)
            assertNull(error.cause)
        }
    }

    @Test fun failedCleanupIsExposedWithoutBlindRetryOrServerErrorBody() = runTest {
        val server = Server().apply { status = 503; body = """{"error":{"code":"unavailable","message":"$token"}}""" }
        val error = assertThrows(CloudPushException::class.java) { kotlinx.coroutines.runBlocking { api(server).unregister(registration) } }
        assertEquals(503, error.status)
        assertEquals("Cloud push request failed", error.message)
        assertNull(error.cause)
        assertEquals(1, server.asked.size)
    }

    @Test fun invalidIdsCannotRegister() = runTest {
        val server = Server()
        assertThrows(IllegalArgumentException::class.java) {
            kotlinx.coroutines.runBlocking { api(server).register("../other", HappyPushToken.parse(token)!!, "com.slopus.happy.dev", null) }
        }
        assertTrue(server.asked.isEmpty())
    }

    @Test fun cancellationRemainsCancellation() = runTest {
        val server = Server().apply { cancel = true }
        assertThrows(CancellationException::class.java) { kotlinx.coroutines.runBlocking { api(server).settings() } }
    }
}