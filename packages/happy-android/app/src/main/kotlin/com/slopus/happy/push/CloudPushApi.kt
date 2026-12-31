package com.slopus.happy.push

import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.connection.AgentConnectionException
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.connection.TransportResponse
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.io.IOException
import java.util.UUID

@Serializable
data class CloudPushRegistration(
    val id: String,
    val version: String,
    val expiresAt: Long,
    /** Whether Happy Calls rings this device by its `callToken`. */
    val calls: Boolean = false,
)

/** Explicit agent notifications have only a per-member/server master switch. */
@Serializable
data class CloudPushSettings(val enabled: Boolean)

class CloudPushException(val status: Int? = null) : IOException("Cloud push request failed")

/**
 * Per-server API, Happy Cloud's and the one a Happy Agent serves at the same
 * paths; authority comes only from the client's bearer, never a supplied
 * member/tenant. [cloudPushAccount] says which connections are asked.
 */
class CloudPushApi(private val client: AgentClient) {
    /**
     * Registers [token] for notices and, as `callToken`, for Happy Calls'
     * ringing (happy-cluster's push routes): Android rings by the device's own
     * installation. A server from before calls refuses the field (400), and
     * is asked again without it.
     */
    suspend fun register(id: String, token: HappyPushToken, appId: String, locale: String?): CloudPushRegistration {
        require(appId in APP_IDS)
        fun body(calls: Boolean) = buildJsonObject {
            put("token", token.value)
            put("platform", "android")
            put("appId", appId)
            locale?.let { require(it.length <= 64 && it.all { c -> !c.isISOControl() }); put("locale", it) }
            if (calls) put("callToken", token.value)
        }
        val response = try {
            request("PUT", path(id), body(calls = true))
        } catch (e: CloudPushException) {
            if (e.status != 400) throw e
            request("PUT", path(id), body(calls = false))
        }
        return decode {
            val root = Json.parseToJsonElement(response.text) as JsonObject
            val registration = Json.decodeFromJsonElement(CloudPushRegistration.serializer(), root.getValue("registration"))
            require(registration.id == id && registration.expiresAt > 0)
            uuid(registration.version)
            registration
        }
    }

    suspend fun unregister(registration: CloudPushRegistration) {
        request("DELETE", path(registration.id), headers = version(registration))
    }

    internal suspend fun report(status: CloudPushStatus, registrationId: String?) {
        request("PUT", "$ROOT/status", buildJsonObject {
            put("platform", "android")
            put("authorization", status.authorization.wire)
            put("urgentChannel", status.urgentChannel.wire)
            put("bypassDnd", status.bypassDnd)
            registrationId?.let { put("registrationId", uuid(it)) }
        })
    }

    suspend fun settings(): CloudPushSettings = readSettings(request("GET", "$ROOT/settings"))

    suspend fun settings(value: CloudPushSettings): CloudPushSettings = readSettings(request(
        "PUT", "$ROOT/settings", Json.encodeToJsonElement(CloudPushSettings.serializer(), value) as JsonObject,
    ))

    private fun readSettings(response: TransportResponse): CloudPushSettings = decode {
        Json.decodeFromString(CloudPushSettings.serializer(), response.text)
    }

    private suspend fun request(method: String, path: String, body: JsonObject? = null, headers: Map<String, String> = emptyMap()): TransportResponse = try {
        client.send(method, path, body, headers)
    } catch (e: CancellationException) {
        throw e
    } catch (e: AgentApiException) {
        // Preserve only the status needed for stale-version handling, never an echoed capability.
        throw CloudPushException(e.status)
    } catch (e: AgentConnectionException) {
        // A pairing whose daemon no longer knows this phone answered too: that is not "could not be reached".
        throw CloudPushException(401.takeIf { e.reason == AgentConnectionException.Reason.Revoked })
    } catch (_: Exception) {
        throw CloudPushException()
    }

    private fun <T> decode(read: () -> T): T = try { read() } catch (_: Exception) { throw CloudPushException() }
    private fun path(id: String) = registrationPath(id)
    private fun version(registration: CloudPushRegistration) = mapOf("If-Match" to uuid(registration.version))

    companion object {
        private const val ROOT = "/v0/cloud/push"
        val APP_IDS = setOf("com.slopus.happy.dev", "com.slopus.happy.preview", "com.ex3ndr.happy")
        private fun uuid(value: String): String = UUID.fromString(value).toString().also { require(it == value) }
        /** One registration's path, for the farewell a forgotten pairing sends without a client of its own. */
        internal fun registrationPath(id: String) = "$ROOT/registrations/${uuid(id)}"
    }
}