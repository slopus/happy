package com.slopus.happy.push

import android.app.NotificationManager
import android.content.Context
import kotlinx.coroutines.flow.first
import android.content.Intent
import android.content.SharedPreferences
import android.net.Uri
import android.os.Bundle
import androidx.core.os.bundleOf
import androidx.core.app.NotificationManagerCompat
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.agent.HappyReferenceKind
import com.slopus.happy.agent.HappyUrls
import com.slopus.happy.connection.AgentConnection
import com.slopus.happy.connection.AgentConnections
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.references.HappyMarkdownLinks
import com.slopus.happy.references.HappyReferences
import com.slopus.happy.shares.ShareItem
import com.slopus.happy.ui.connect.DeepLink
import com.slopus.happy.ui.connect.parseCloudServerLink
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * Navigation identifiers only; title/body are intentionally authored notification copy, kept outside.
 * An agent's push names its [agentId]; a mention's also the [messageId] that mentions the member there; a
 * Happy Messaging push its [channelId] (a channel or DM) instead; a share's the [item] shared with the member.
 */
data class CloudPushNotification(
    val instanceId: String,
    val userId: String,
    val agentId: String?,
    val notificationId: String?,
    val channelId: String? = null,
    val messageId: String? = null,
    val seq: String? = null,
    /** What was shared, as the shares routes name it ([ShareItem.wire]), of a kind this app knows or not. */
    val item: String? = null,
) {
    private val kind: String get() = when {
        item != null -> SHARE_KIND
        channelId != null -> MESSAGING_KIND
        messageId != null -> MENTION_KIND
        else -> KIND
    }

    fun json(): String = buildJsonObject {
        put("kind", kind)
        put("instanceId", instanceId)
        put("userId", userId)
        agentId?.let { put("agentId", it) }
        channelId?.let { put("channelId", it) }
        notificationId?.let { put("notificationId", it) }
        messageId?.let { put("messageId", it) }
        seq?.let { put("seq", it) }
        item?.let { put("item", it) }
    }.toString()

    /** No delimiter ambiguities between members' opaque identifiers. */
    val key: String get() = Json.encodeToString(
        when (kind) {
            MESSAGING_KIND -> listOf(instanceId, userId, MESSAGING_KIND, channelId, messageId)
            MENTION_KIND -> listOf(instanceId, userId, MENTION_KIND, agentId, messageId)
            SHARE_KIND -> listOf(instanceId, userId, SHARE_KIND, item, notificationId)
            else -> listOf(instanceId, userId, notificationId)
        },
    )

    internal val tapUri: Uri get() = Uri.Builder().scheme("happy-push").authority(instanceId).appendPath(userId).apply {
        when (kind) {
            MESSAGING_KIND -> appendPath("messaging").appendPath(channelId).appendPath(messageId.orEmpty())
            MENTION_KIND -> appendPath("mention").appendPath(agentId).appendPath(messageId)
            SHARE_KIND -> appendPath("share").appendPath(item).appendPath(notificationId.orEmpty())
            else -> appendPath(notificationId.orEmpty())
        }
    }.build()

    /** Where a tap goes, on this member's connection to this installation and on no other. */
    internal val deepLink: DeepLink? get() =
        if (item != null) DeepLink.Shared(instanceId, userId, ShareItem.parse(item)) else link?.let { DeepLink.Instance(instanceId, it, userId) }

    /** What a tap opens: the channel, the conversation at the message that mentions the member, or the agent's conversation. */
    private val link: HappyLink? get() = when {
        channelId != null -> HappyLink.Channel(channelId)
        agentId == null -> null
        messageId != null -> HappyLink.Message(HappyLink.MessagePlace.Agent(agentId), messageId)
        else -> HappyLink.Reference(HappyReferenceKind.Agent, agentId)
    }

    companion object {
        const val KIND = "happy.cloud.push.v1"
        /** The person wrote in the agent's chat elsewhere: its alerts here go, and nothing is shown. */
        const val CLEAR_KIND = "happy.cloud.push.clear.v1"
        const val MESSAGING_KIND = "happy.cloud.messaging.v1"
        /** A message in an agent's conversation mentions the member. */
        const val MENTION_KIND = "happy.cloud.mention.v1"
        /** Someone shared a Space, an automaton or a sidebar folder with the member. */
        const val SHARE_KIND = "happy.cloud.share.v1"
        private val fields = setOf("kind", "instanceId", "userId", "agentId", "notificationId")
        private val channelFields = setOf("kind", "instanceId", "userId", "channelId", "messageId", "seq")
        private val agent = Regex("[A-Za-z0-9_-]{1,128}")
        /** `<kind>:<id>`, whatever the kind: a newer server's is still shown, and its tap opens the connection's home. */
        private val shared = Regex("[A-Za-z][A-Za-z0-9_-]{0,63}:[A-Za-z0-9_-]{1,128}")
        /** An unsupported or malformed Cloud payload must never fall through to legacy session routing. */
        fun owns(body: String?): Boolean = objectFrom(body)?.let {
            it.text("kind")?.let { kind -> kind.startsWith("happy.cloud.push.") || kind.startsWith("happy.cloud.messaging.") || kind.startsWith("happy.cloud.mention.") || kind.startsWith("happy.cloud.share.") } == true ||
                it.keys.containsAll(setOf("instanceId", "userId", "agentId")) || it.keys.containsAll(setOf("instanceId", "userId", "channelId"))
        } == true

        fun parse(body: String?): CloudPushNotification? {
            val value = objectFrom(body) ?: return null
            if (value.text("kind") == MESSAGING_KIND) return parseChannel(value)
            if (value.text("kind") == MENTION_KIND) return parseMention(value)
            if (value.text("kind") == SHARE_KIND) return parseShare(value)
            if (value.keys != fields || value.text("kind") != KIND) return null
            val instanceId = value.text("instanceId")?.takeIf(HappyUrls::isInstanceId) ?: return null
            val userId = value.text("userId")?.takeIf(::opaque) ?: return null
            val agentId = value.text("agentId")?.takeIf(agent::matches) ?: return null
            val notificationId = value.text("notificationId")?.takeIf(::opaque) ?: return null
            return CloudPushNotification(instanceId, userId, agentId, notificationId)
        }

        /** A new message's push identifies its channel or DM. The message and seq are navigation hints, not account identifiers. */
        private fun parseChannel(value: JsonObject): CloudPushNotification? {
            // The push relay adds its own identifier. Older taps carry just the message fields.
            if (value.keys != channelFields && value.keys != channelFields + "notificationId") return null
            val notificationId = if ("notificationId" in value) value.text("notificationId")?.takeIf(::opaque) ?: return null else null
            val instanceId = value.text("instanceId")?.takeIf(HappyUrls::isInstanceId) ?: return null
            val userId = value.text("userId")?.takeIf(::opaque) ?: return null
            val channelId = value.text("channelId")?.takeIf(agent::matches) ?: return null
            val messageId = value.text("messageId")?.takeIf(::opaque) ?: return null
            val seq = value.text("seq")?.takeIf { (it.toLongOrNull() ?: 0) > 0 } ?: return null
            return CloudPushNotification(instanceId, userId, null, notificationId, channelId, messageId, seq)
        }

        /**
         * A mention's push: the conversation and the message in it. Only these are read, and strictly; what else it
         * carries (the relay's `notificationId`, a `taskId`, a field a later server adds) is left out, so one
         * mention is one alert whatever comes with it.
         */
        private fun parseMention(value: JsonObject): CloudPushNotification? {
            val instanceId = value.text("instanceId")?.takeIf(HappyUrls::isInstanceId) ?: return null
            val userId = value.text("userId")?.takeIf(::opaque) ?: return null
            val agentId = value.text("agentId")?.takeIf(agent::matches) ?: return null
            val messageId = value.text("messageId")?.takeIf(::opaque) ?: return null
            return CloudPushNotification(instanceId, userId, agentId, null, messageId = messageId)
        }

        /**
         * A share's push: the item, an automaton's conversation, and the push's own identifier, which is new each time
         * the item is shared again. Only these are read, and strictly; what else it carries is left out.
         */
        private fun parseShare(value: JsonObject): CloudPushNotification? {
            val instanceId = value.text("instanceId")?.takeIf(HappyUrls::isInstanceId) ?: return null
            val userId = value.text("userId")?.takeIf(::opaque) ?: return null
            val item = value.text("item")?.takeIf(shared::matches) ?: return null
            val agentId = if (ShareItem.parse(item) is ShareItem.Automaton) value.text("agentId")?.takeIf(agent::matches) ?: return null else null
            val notificationId = if ("notificationId" in value) value.text("notificationId")?.takeIf(::opaque) ?: return null else null
            return CloudPushNotification(instanceId, userId, agentId, notificationId, item = item)
        }

        /** A clear names the chat whose alerts go; its `notificationId` is its own, never one shown. */
        fun parseClear(body: String?): CloudPushNotification? {
            val value = objectFrom(body) ?: return null
            if (value.keys != fields || value.text("kind") != CLEAR_KIND) return null
            val instanceId = value.text("instanceId")?.takeIf(HappyUrls::isInstanceId) ?: return null
            val userId = value.text("userId")?.takeIf(::opaque) ?: return null
            val agentId = value.text("agentId")?.takeIf(agent::matches) ?: return null
            val notificationId = value.text("notificationId")?.takeIf(::opaque) ?: return null
            return CloudPushNotification(instanceId, userId, agentId, notificationId)
        }
    }
}

private fun objectFrom(body: String?): JsonObject? = if (body == null || body.length > 4096) null else try {
    Json.parseToJsonElement(body) as? JsonObject
} catch (_: IllegalArgumentException) { null }
private fun JsonObject.text(key: String) = (get(key) as? JsonPrimitive)?.takeIf { it.isString }?.content
private fun opaque(value: String) = value.isNotBlank() && value.length <= 256 && value.none { it.isISOControl() }

/** The operator's visible notification opens only a named Happy Cloud server. */
internal class CloudLinkPush private constructor(val notificationId: String, val link: DeepLink.CloudServer) {
    companion object {
        const val KIND = "happy.cloud.link.v1"
        private val fields = setOf("kind", "notificationId", "url")

        fun owns(body: String?): Boolean = objectFrom(body)?.text("kind")?.startsWith("happy.cloud.link.") == true

        fun parse(body: String?): CloudLinkPush? {
            val data = objectFrom(body) ?: return null
            if (data.keys != fields || data.text("kind") != KIND) return null
            val id = data.text("notificationId")?.takeIf(::opaque) ?: return null
            val link = data.text("url")?.let(::parseCloudServerLink) ?: return null
            return CloudLinkPush(id, link)
        }
    }
}

internal const val EXTRA_PUSH_CLOUD_LINK = "com.slopus.happy.push.cloudLink"

internal fun presentCloudLinkPush(context: Context, push: RemotePush) {
    val notice = CloudLinkPush.parse(push.body) ?: return
    if (push.title.isNullOrBlank() || push.message.isNullOrBlank()) return
    if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return
    val seen = CloudPushSeen(context.getSharedPreferences("cloud-push-notifications", Context.MODE_PRIVATE))
    val key = "${CloudLinkPush.KIND}:${notice.notificationId}"
    if (!seen.take(key)) return
    val tap = pushTapIntent(context, null)
        .putExtra(EXTRA_PUSH_CLOUD_LINK, push.body)
        .setData(Uri.Builder().scheme("happy-push").authority("link").appendPath(notice.notificationId).build())
    presentNotification(context, push.copy(tag = key), tap)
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
suspend fun presentCloudPush(
    context: Context, push: RemotePush, connections: AgentConnections,
    /** The connection's running session's reader, never one started for this: the names its references read as. */
    references: (connectionId: String) -> com.slopus.happy.references.ReferenceReader? = { null },
) {
    // Only takes away what this installation showed for that member; it never shows anything.
    CloudPushNotification.parseClear(push.body)?.let { clear ->
        clearCloudPushes(context, clear.instanceId, clear.userId, clear.agentId!!)
        return
    }
    if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return
    val notice = CloudPushNotification.parse(push.body)?.let {
        // Nothing in a share's fields but its identifier tells one from the next: without one, the message it came in does.
        if (it.item != null && it.notificationId == null) it.copy(notificationId = push.tag) else it
    } ?: return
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
    // A message from a person goes to their channel, whatever the push names.
    val channel = if (notice.channelId != null || notice.item != null) NotificationChannels.HUMANS else push.channelId
    val mention = notice.agentId != null && notice.messageId != null
    val words = push.message?.let { if (mention) mentionWords(context, it, references(account.id)) else pushWords(context, it, references(account.id)) }
    presentNotification(context, push.copy(tag = cloudPushTag(notice.key), channelId = channel, message = words), cloudPushTapIntent(context, notice), notice.extras())
}

/**
 * A message's words as its notification says them (desktop's
 * `messageReferencesPlainText`): a reference tag (`<happy-artifact id/>`)
 * as the name of what it names, read through [reader] for a moment where
 * the connection's session is running, else as the kind of thing it is;
 * never the tag itself. Everything else is as written. [people] are names,
 * by user ID, for those the session has none for.
 */
internal suspend fun pushWords(
    context: Context, text: String, reader: com.slopus.happy.references.ReferenceReader?, people: Map<String, String> = emptyMap(),
): String {
    if (!text.contains("<happy-")) return text
    val words = com.slopus.happy.ui.references.referenceWords(context.resources)
    val read = reader?.let { session ->
        session.read(text)
        kotlinx.coroutines.withTimeoutOrNull(PUSH_NAMES_MS) { session.references.first { it.unread(text).isEmpty() && it.unknownUsers(text).isEmpty() } }
            ?: session.references.value
    } ?: com.slopus.happy.references.References()
    return com.slopus.happy.references.HappyReferences.plain(text, read.copy(words = words, users = people + read.users))
}

/**
 * [pushWords] for a mention's excerpt, which the server cuts from the message as it was written: its Happy links
 * (`[Ann](happy://users/ann)`) read as the inbox reads them ([HappyReferences.linkTags]), a person nothing here
 * names by the link's own label. A link cut off at the excerpt's end is no link, and stays as sent.
 */
internal suspend fun mentionWords(context: Context, text: String, reader: com.slopus.happy.references.ReferenceReader?): String {
    val named = HappyMarkdownLinks.matches(text).mapNotNull { match ->
        val person = (match.link?.link as? HappyLink.Reference)?.takeIf { it.kind == HappyReferenceKind.User } ?: return@mapNotNull null
        match.label.trim().removePrefix("@").takeIf(String::isNotBlank)?.let { person.id to it }
    }.toMap()
    return pushWords(context, HappyReferences.linkTags(text, null), reader, named)
}

/** How long a notification waits for the names its words need. */
private const val PUSH_NAMES_MS = 1_500L

private fun cloudPushTag(key: String) = "cloud:$key"

private const val EXTRA_INSTANCE = "com.slopus.happy.push.cloud.instanceId"
private const val EXTRA_MEMBER = "com.slopus.happy.push.cloud.userId"
private const val EXTRA_AGENT = "com.slopus.happy.push.cloud.agentId"

/** Which chat a shown alert is from, so a later clear finds it among the active notifications. */
private fun CloudPushNotification.extras(): Bundle? = agentId?.let {
    bundleOf(EXTRA_INSTANCE to instanceId, EXTRA_MEMBER to userId, EXTRA_AGENT to it)
}

/**
 * Takes away every alert shown for [agentId]'s chat on [instanceId] for
 * [userId]: the person wrote there, here or on another device. Alerts shown
 * before they carried their chat are found by [notificationIds] alone.
 */
fun clearCloudPushes(context: Context, instanceId: String, userId: String, agentId: String, notificationIds: Collection<String> = emptyList()) {
    val manager = context.getSystemService(NotificationManager::class.java) ?: return
    val tags = notificationIds.map { cloudPushTag(CloudPushNotification(instanceId, userId, agentId, it).key) }.toSet()
    val active = try { manager.activeNotifications } catch (_: Exception) { return }
    for (shown in active) {
        val extras = shown.notification.extras
        val chat = extras.getString(EXTRA_INSTANCE) == instanceId && extras.getString(EXTRA_MEMBER) == userId && extras.getString(EXTRA_AGENT) == agentId
        if (chat || shown.tag in tags) manager.cancel(shown.tag, shown.id)
    }
}

/** [clearCloudPushes] for [connection]'s chat with [agentId]; nothing for a connection that takes no pushes. */
fun clearCloudPushes(context: Context, connection: AgentConnection, agentId: String, notificationIds: Collection<String> = emptyList()) {
    val instanceId = connection.instanceId ?: return
    val member = connection.pushMember ?: return
    clearCloudPushes(context, instanceId, member, agentId, notificationIds)
}

/**
 * A Happy Calls push ([com.slopus.happy.calls.CallPush]) for an account on
 * this phone, checked as [presentCloudPush] checks a notice's: it rings, or
 * stops ringing, through [com.slopus.happy.calls.CallSystem].
 */
suspend fun receiveCallPush(push: RemotePush, connections: AgentConnections, calls: () -> com.slopus.happy.calls.CallSystem) {
    val call = com.slopus.happy.calls.CallPush.parse(push.body) ?: return
    val account = cloudPushConnection(connections.accounts.value, call.instanceId, call.userId) ?: return
    val credentials = try {
        connections.credentials(account.id) ?: return
    } catch (e: kotlinx.coroutines.CancellationException) {
        throw e
    } catch (_: Exception) { return }
    if (account.server != null && credentials.oauth?.userId != call.userId) return
    if (cloudPushConnection(connections.accounts.value, call.instanceId, call.userId)?.id != account.id) return
    calls().pushed(call, account.id)
}
