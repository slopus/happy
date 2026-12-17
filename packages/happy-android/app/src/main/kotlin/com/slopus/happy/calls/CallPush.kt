package com.slopus.happy.calls

import com.slopus.happy.agent.HappyUrls
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * A Happy Calls push (happy-cluster API.md, "Calls"; the ringing pushes of
 * `calls/voip-push`): a DM's call ringing this device, or that ringing over.
 * Every value is a string in FCM's `data.body`. A server from before the
 * ringing pushes sends the ring without `event`, as an ordinary notice:
 * read as a ring with no caller's name or deadline.
 */
data class CallPush(
    val event: Event,
    val instanceId: String,
    /** The recipient. */
    val userId: String,
    val callId: String,
    val channelId: String,
    val callerName: String? = null,
    /** When it stops ringing, Unix ms; null where the push didn't say. */
    val expiresAt: Long? = null,
) {
    enum class Event { Ring, Ended }

    companion object {
        const val KIND = "happy.cloud.calls.v1"
        private val id = Regex("[A-Za-z0-9_-]{1,128}")

        fun owns(body: String?): Boolean = objectOf(body)?.text("kind") == KIND

        fun parse(body: String?): CallPush? {
            val value = objectOf(body) ?: return null
            if (value.text("kind") != KIND) return null
            val event = when (value.text("event")) {
                null, "ring" -> Event.Ring
                "ended" -> Event.Ended
                else -> return null
            }
            // Only voice: a video call is nothing this app answers.
            if (value.text("isVideo") == "true") return null
            return CallPush(
                event = event,
                instanceId = value.text("instanceId")?.takeIf(HappyUrls::isInstanceId) ?: return null,
                userId = value.text("userId")?.takeIf(::opaque) ?: return null,
                callId = value.text("callId")?.takeIf(id::matches) ?: return null,
                channelId = value.text("channelId")?.takeIf(id::matches) ?: return null,
                callerName = value.text("callerName")?.trim()?.takeIf { it.isNotEmpty() && it.length <= 256 && it.none(Char::isISOControl) },
                expiresAt = value.text("expiresAt")?.toLongOrNull()?.takeIf { it > 0 },
            )
        }

        private fun objectOf(body: String?): JsonObject? = if (body == null || body.length > 4096) null else try {
            Json.parseToJsonElement(body) as? JsonObject
        } catch (_: Exception) { null }

        private fun JsonObject.text(key: String) = (get(key) as? JsonPrimitive)?.takeIf { it.isString }?.content
        private fun opaque(value: String) = value.isNotBlank() && value.length <= 256 && value.none { it.isISOControl() }
    }
}
