package com.slopus.happy.push

import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.net.Uri
import androidx.core.app.NotificationManagerCompat
import com.slopus.happy.agent.HappyUrls
import com.slopus.happy.connection.AgentConnection
import com.slopus.happy.connection.AgentConnections
import com.slopus.happy.connection.HappyCloud
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * Navigation identifiers only; title/body are intentionally authored notification copy, kept outside.
 * An agent's push names its [agentId]; a Happy Messaging push its [channelId] (a channel or DM) instead.
 */
data class CloudPushNotification(
    val instanceId: String,
    val userId: String,
    val agentId: String?,
    val notificationId: String?,
    val channelId: String? = null,
    val messageId: String? = null,
    val seq: String? = null,
) {
    fun json(): String = buildJsonObject {
        put("kind", if (channelId != null) MESSAGING_KIND else KIND)
        put("instanceId", instanceId)
        put("userId", userId)
        agentId?.let { put("agentId", it) }
        channelId?.let { put("channelId", it) }
        notificationId?.let { put("notificationId", it) }
        messageId?.let { put("messageId", it) }
        seq?.let { put("seq", it) }
    }.toString()

    /** No delimiter ambiguities between members' opaque identifiers. */
    val key: String get() = Json.encodeToString(
        if (channelId == null) listOf(instanceId, userId, notificationId) else listOf(instanceId, userId, MESSAGING_KIND, channelId, messageId),
    )

    internal val tapUri: Uri get() = Uri.Builder().scheme("happy-push").authority(instanceId).appendPath(userId).apply {
        if (channelId == null) appendPath(notificationId.orEmpty())
        else appendPath("messaging").appendPath(channelId).appendPath(messageId.orEmpty())
    }.build()

    companion object {
        const val KIND = "happy.cloud.push.v1"
        const val MESSAGING_KIND = "happy.cloud.messaging.v1"
        private val fields = setOf("kind", "instanceId", "userId", "agentId", "notificationId")
        private val channelFields = setOf("kind", "instanceId", "userId", "channelId", "messageId", "seq")
        private val agent = Regex("[A-Za-z0-9_-]{1,128}")
        private fun objectFrom(body: String?): JsonObject? = if (body == null || body.length > 4096) null else try {
            Json.parseToJsonElement(body) as? JsonObject
        } catch (_: Exception) { null }
        private fun JsonObject.text(key: String) = (get(key) as? JsonPrimitive)?.takeIf { it.isString }?.content
        private fun opaque(value: String) = value.isNotBlank() && value.length <= 256 && value.none { it.isISOControl() }

        /** An unsupported or malformed Cloud payload must never fall through to legacy session routing. */
        fun owns(body: String?): Boolean = objectFrom(body)?.let {
            it.text("kind")?.let { kind -> kind.startsWith("happy.cloud.push.") || kind.startsWith("happy.cloud.messaging.") } == true ||
                it.keys.containsAll(setOf("instanceId", "userId", "agentId")) || it.keys.containsAll(setOf("instanceId", "userId", "channelId"))
        } == true

        fun parse(body: String?): CloudPushNotification? {
            val value = objectFrom(body) ?: return null
            if (value.text("kind") == MESSAGING_KIND) return parseChannel(value)
            if (value.keys != fields || value.text("kind") != KIND) return null
            val instanceId = value.text("instanceId")?.takeIf(HappyUrls::isInstanceId) ?: return null
            val userId = value.text("userId")?.takeIf(::opaque) ?: return null
            val agentId = value.text("agentId")?.takeIf(agent::matches) ?: return null
            val notificationId = value.text("notificationId")?.takeIf(::opaque) ?: return null
            return CloudPushNotification(instanceId, userId, agentId, notificationId)
        }

        /** A new message's push identifies its channel or DM. The message and seq are navigation hints, not account identifiers. */
        private fun parseChannel(value: JsonObject): CloudPushNotification? {
            if (value.keys != channelFields) return null
            val instanceId = value.text("instanceId")?.takeIf(HappyUrls::isInstanceId) ?: return null
            val userId = value.text("userId")?.takeIf(::opaque) ?: return null
            val channelId = value.text("channelId")?.takeIf(agent::matches) ?: return null
            val messageId = value.text("messageId")?.takeIf(::opaque) ?: return null
            val seq = value.text("seq")?.takeIf { (it.toLongOrNull() ?: 0) > 0 } ?: return null
            return CloudPushNotification(instanceId, userId, null, null, channelId, messageId, seq)
        }
    }
}

/**
 * A push never chooses another login merely because it shares the server or
 * is currently open: the installation and the member both have to be the
 * connection's. A server says its own installation id, so another can claim
 * a Happy Cloud server's: among connections that match, Happy Cloud's win
 * over any that is not, then the open one, then the first (iOS's rule too).
 */
fun cloudPushConnection(accounts: List<AgentConnection>, instanceId: String, userId: String, open: String? = null): AgentConnection? {
    val matching = accounts.filter { it.takesPushes && it.instanceId == instanceId && it.pushMember == userId }
    val candidates = matching.filter { HappyCloud.isServer(it.server) }.ifEmpty { matching }
    return candidates.firstOrNull { it.id == open } ?: candidates.firstOrNull()
}

const val EXTRA_PUSH_CLOUD = "com.slopus.happy.push.cloud"

internal fun cloudPushTapIntent(context: Context, notice: CloudPushNotification): Intent = pushTapIntent(context, null)
    .putExtra(EXTRA_PUSH_CLOUD, notice.json())
    // PendingIntent equality ignores extras. A distinct data URI prevents hash collisions retargeting another alert.
    .setData(notice.tapUri)

/** Bounded, process-restart-safe deduplication. No push capability or displayed message content is stored. */
class CloudPushSeen(private val prefs: SharedPreferences) {
    fun take(key: String): Boolean = synchronized(lock) {
        val previous = try { prefs.getString(KEY, null)?.let { Json.decodeFromString<List<String>>(it) }.orEmpty() } catch (_: Exception) { emptyList() }
        if (key in previous) return@synchronized false
        // Persist before posting: do not replay an alert after a process restart.
        prefs.edit().putString(KEY, Json.encodeToString((previous + key).takeLast(256))).commit()
    }
    companion object {
        private const val KEY = "seen"
        private val lock = Any()
    }
}

/** Data-only FCM lets Android discard an alert whose exact account is no longer signed in or paired. No network calls. */
suspend fun presentCloudPush(context: Context, push: RemotePush, connections: AgentConnections) {
    if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return
    val notice = CloudPushNotification.parse(push.body) ?: return
    val account = cloudPushConnection(connections.accounts.value, notice.instanceId, notice.userId) ?: return
    val credentials = try {
        connections.credentials(account.id) ?: return
    } catch (e: kotlinx.coroutines.CancellationException) {
        throw e
    } catch (_: Exception) { return }
    // A sign-in's kept credential says who signed in; a pairing has its device token and nothing to compare.
    if (account.server != null && credentials.oauth?.userId != notice.userId) return
    // Credentials can disappear while read from Keystore; check the registry again before showing anything.
    if (cloudPushConnection(connections.accounts.value, notice.instanceId, notice.userId)?.id != account.id) return
    val seen = CloudPushSeen(context.getSharedPreferences("cloud-push-notifications", Context.MODE_PRIVATE))
    if (!seen.take(notice.key)) return
    presentNotification(context, push.copy(tag = "cloud:${notice.key}"), cloudPushTapIntent(context, notice))
}
