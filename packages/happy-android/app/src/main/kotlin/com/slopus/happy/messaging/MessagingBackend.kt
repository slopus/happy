package com.slopus.happy.messaging

import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.decode
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.long
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import com.slopus.happy.connection.AgentConnectionException
import com.slopus.happy.stickers.StickersStore
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** Why the server refused something done here; [Offline]: it couldn't be asked, so trying again may work. */
sealed interface MessagingRefusal {
    data object Offline : MessagingRefusal
    data object Forbidden : MessagingRefusal
    data object NotFound : MessagingRefusal
    /** A stale version, a name taken, or what a DM can't do. */
    data class Conflict(val code: String?, val said: String?) : MessagingRefusal
    /** The server's own sentence for a 4xx, shown as it came. */
    data class Said(val text: String) : MessagingRefusal
    /** Past the most a [photo] or any other file may be. */
    data class FileTooLarge(val maxBytes: Long, val photo: Boolean) : MessagingRefusal
    /** A recording posted without its poster (`409 poster_required`): [digests], the recordings that lack one. */
    data class PosterRequired(val digests: List<String>) : MessagingRefusal
    /** A sticker sent is gone, or no longer the member's to send (`400 sticker_not_found`). */
    data object StickerGone : MessagingRefusal
    data object Failed : MessagingRefusal
}

class MessagingException(val refusal: MessagingRefusal) : Exception(refusal.toString())

/** A channel's fields to change; null leaves one as it is. */
data class ChannelChange(
    val name: String? = null,
    val topic: String? = null,
    val visibility: ChannelVisibility? = null,
    val archived: Boolean? = null,
    val defaultNotify: NotifyLevel? = null,
)

/**
 * Happy Messaging's routes (happy-cluster `/v0/messaging`). The live
 * client is [ClusterMessaging]; debug fixtures and tests keep one in
 * memory. Every write throws a [MessagingException].
 */
interface MessagingBackend {
    /** The channels and DMs the reader is in, archived ones left out; null where the server has no messaging (`404`/`501`). */
    suspend fun channels(): JoinedChannelsSnapshot?
    /** Public channels the reader isn't in. */
    suspend fun browse(): List<Channel>
    suspend fun channel(channelId: String): JoinedChannel?
    /** A public channel the reader isn't in, to read before joining (`GET /channels/:id` without a membership); null otherwise. */
    suspend fun preview(channelId: String): Channel? = null
    suspend fun create(name: String, topic: String, visibility: ChannelVisibility, userIds: List<String>, mutationId: String): JoinedChannel
    suspend fun update(channelId: String, change: ChannelChange, version: String?, mutationId: String): Channel
    suspend fun members(channelId: String): List<ChannelMember>
    suspend fun addMembers(channelId: String, userIds: List<String>, mutationId: String): List<ChannelMember>
    suspend fun removeMember(channelId: String, userId: String)
    suspend fun join(channelId: String): JoinedChannel
    suspend fun leave(channelId: String)
    suspend fun notify(channelId: String, level: NotifyLevel?): Membership
    /** Hides the channel from the reader's list, or shows it again. */
    suspend fun hide(channelId: String, hidden: Boolean): Membership
    /** The DM of the reader and [userIds], found or made. */
    suspend fun openDm(userIds: List<String>): JoinedChannel
    suspend fun messages(channelId: String, beforeSeq: Long? = null, afterSeq: Long? = null, limit: Int = PAGE): MessagePage
    /** The page around [messageId] (`?aroundId=`, happy-cluster's §3.5); NotFound where it is no message here. */
    suspend fun messagesAround(channelId: String, messageId: String, limit: Int = PAGE): MessagePage = throw MessagingException(MessagingRefusal.NotFound)
    /**
     * [mentionsChannel]: the author picked `@channel` ([ChannelMention]), so every member is mentioned.
     * [replyToId]: the message of this channel it answers (`capabilities.channelReplies`).
     */
    suspend fun send(channelId: String, id: String, text: String, mentions: List<String>, mutationId: String, attachments: List<MessagingFile> = emptyList(), mentionsChannel: Boolean = false, replyToId: String? = null): PostedMessage
    /** Posts the message [source] names in [channelId], as it reads now (`capabilities.channelForwards`, `agentMessageForwards`). */
    suspend fun forward(channelId: String, id: String, source: ForwardSource, mutationId: String): PostedMessage = throw MessagingException(MessagingRefusal.Failed)
    /** Sends one of the member's stickers, a message of its own, in answer to [replyToId]: the server fills in what it is. */
    suspend fun sendSticker(channelId: String, id: String, stickerId: String, mutationId: String, replyToId: String? = null): PostedMessage = throw MessagingException(MessagingRefusal.Failed)
    suspend fun edit(channelId: String, messageId: String, text: String, mentions: List<String>, version: String?, mutationId: String): PostedMessage
    suspend fun delete(channelId: String, messageId: String, version: String?): PostedMessage
    /** Adds ([on]) or takes back the caller's [emoji] on [messageId]: its reactions after, `{reactions, myReactions}`. */
    suspend fun react(channelId: String, messageId: String, emoji: String, on: Boolean): JsonObject = throw MessagingException(MessagingRefusal.NotFound)
    suspend fun read(channelId: String, seq: Long): ReadState
    /** From [seq] on (null: the whole channel, marked with no seq). */
    suspend fun unread(channelId: String, seq: Long?): ReadState
    /** The reader's own @happy agent in [channelId] (`GET …/agent`); null until they first summon it, or where the server has none. */
    suspend fun ownAgent(channelId: String): String? = null
    /**
     * Puts [change] (a picture or a built-in icon) on a channel as its own icon, or takes it away with null
     * (`PUT`/`DELETE …/avatar`, `capabilities.entityAvatars`; a DM has none): the channel as it now stands.
     */
    suspend fun setAvatar(channelId: String, change: com.slopus.happy.agent.EntityAvatarChange?): Channel = throw MessagingException(MessagingRefusal.Failed)

    companion object {
        const val PAGE = 50
    }
}

class ClusterMessaging(private val client: AgentClient) : MessagingBackend {
    override suspend fun channels(): JoinedChannelsSnapshot? {
        val answer = try {
            client.decode<JsonObject>("GET", "$ROOT/channels")
        } catch (e: AgentApiException) {
            if (e.status == 404 || e.status == 501) return null
            throw refusal(e)
        }
        return JoinedChannelsSnapshot(
            channels = answer["channels"].arr.orEmpty().mapNotNull(JoinedChannel::parse).filter { it.channel.archivedAt == null },
            cursor = answer["cursor"].str,
        )
    }

    override suspend fun browse(): List<Channel> = refusals {
        client.decode<JsonObject>("GET", "$ROOT/channels/browse")["channels"].arr.orEmpty().mapNotNull(Channel::parse)
    }

    override suspend fun channel(channelId: String): JoinedChannel? = try {
        val answer = client.decode<JsonObject>("GET", channelPath(channelId))
        val channel = Channel.parse(answer["channel"])
        val membership = channel?.let { Membership.parse(answer["membership"], it.kind) }
        if (channel == null || membership == null) null else JoinedChannel(channel, membership, ReadState.parse(answer["read"]) ?: ReadState())
    } catch (e: AgentApiException) {
        if (e.status == 404) null else throw refusal(e)
    }

    override suspend fun preview(channelId: String): Channel? = try {
        val answer = client.decode<JsonObject>("GET", channelPath(channelId))
        Channel.parse(answer["channel"])?.takeIf { (answer["membership"] == null || answer["membership"] is JsonNull) && !it.isDm && !it.isPrivate && it.archivedAt == null }
    } catch (e: AgentApiException) {
        if (e.status == 404) null else throw refusal(e)
    }

    override suspend fun create(name: String, topic: String, visibility: ChannelVisibility, userIds: List<String>, mutationId: String): JoinedChannel = refusals {
        joined(
            client.decode<JsonObject>(
                "POST", "$ROOT/channels",
                buildJsonObject {
                    put("name", name)
                    put("topic", topic)
                    put("visibility", visibility.wire)
                    put("userIds", JsonArray(userIds.map(::JsonPrimitive)))
                    put("mutationId", mutationId)
                },
            ),
        )
    }

    override suspend fun update(channelId: String, change: ChannelChange, version: String?, mutationId: String): Channel = refusals {
        val body = buildJsonObject {
            change.name?.let { put("name", it) }
            change.topic?.let { put("topic", it) }
            change.visibility?.let { put("visibility", it.wire) }
            change.archived?.let { put("archived", it) }
            change.defaultNotify?.let { put("defaultNotify", it.wire) }
            put("mutationId", mutationId)
        }
        Channel.parse(client.decode<JsonObject>("PATCH", channelPath(channelId), body, ifMatch(version))["channel"]) ?: throw MessagingException(MessagingRefusal.Failed)
    }

    override suspend fun setAvatar(channelId: String, change: com.slopus.happy.agent.EntityAvatarChange?): Channel = refusals {
        val answer = com.slopus.happy.agent.EntityAvatarChange.send(client, "${channelPath(channelId)}/avatar", change)
        Channel.parse((AgentClient.json.parseToJsonElement(answer.text) as? JsonObject)?.get("channel")) ?: throw MessagingException(MessagingRefusal.Failed)
    }

    override suspend fun members(channelId: String): List<ChannelMember> = refusals {
        ChannelMember.list(client.decode<JsonObject>("GET", "${channelPath(channelId)}/members")["members"])
    }

    override suspend fun addMembers(channelId: String, userIds: List<String>, mutationId: String): List<ChannelMember> = refusals {
        val body = buildJsonObject {
            put("userIds", JsonArray(userIds.map(::JsonPrimitive)))
            put("mutationId", mutationId)
        }
        ChannelMember.list(client.decode<JsonObject>("POST", "${channelPath(channelId)}/members", body)["members"])
    }

    override suspend fun removeMember(channelId: String, userId: String) {
        refusals { client.send("DELETE", "${channelPath(channelId)}/members/${AgentClient.escape(userId)}") }
    }

    override suspend fun join(channelId: String): JoinedChannel = refusals {
        joined(client.decode<JsonObject>("POST", "${channelPath(channelId)}/join", JsonObject(emptyMap())))
    }

    override suspend fun leave(channelId: String) {
        refusals { client.send("POST", "${channelPath(channelId)}/leave", JsonObject(emptyMap())) }
    }

    override suspend fun notify(channelId: String, level: NotifyLevel?): Membership = refusals {
        val answer = client.decode<JsonObject>("PATCH", "${channelPath(channelId)}/membership", buildJsonObject { put("notify", level?.wire ?: "default") })
        val saved = Membership.parse(answer["membership"], ChannelKind.Channel)
        // Older servers can omit the effective preference when acknowledging an override.
        if (level != null) (saved ?: Membership()).copy(notify = level, notifyInherited = false)
        else saved ?: throw MessagingException(MessagingRefusal.Failed)
    }

    override suspend fun hide(channelId: String, hidden: Boolean): Membership = refusals {
        val answer = client.decode<JsonObject>("PATCH", "${channelPath(channelId)}/membership", buildJsonObject { put("hidden", hidden) })
        (Membership.parse(answer["membership"], ChannelKind.Channel) ?: throw MessagingException(MessagingRefusal.Failed)).copy(hidden = hidden)
    }

    override suspend fun openDm(userIds: List<String>): JoinedChannel = refusals {
        joined(client.decode<JsonObject>("POST", "$ROOT/dms", buildJsonObject { put("userIds", JsonArray(userIds.map(::JsonPrimitive))) }))
    }

    override suspend fun messages(channelId: String, beforeSeq: Long?, afterSeq: Long?, limit: Int): MessagePage = refusals {
        val query = listOfNotNull(beforeSeq?.let { "beforeSeq=$it" }, afterSeq?.let { "afterSeq=$it" }, "limit=$limit").joinToString("&")
        val answer = client.decode<JsonObject>("GET", "${channelPath(channelId)}/messages?$query")
        MessagePage(
            messages = answer["messages"].arr.orEmpty().mapNotNull(ChannelMessage::parse).sortedBy { it.seq },
            nextBeforeSeq = answer["nextBeforeSeq"].long,
            nextAfterSeq = answer["nextAfterSeq"].long,
            referenced = referenced(answer),
        )
    }

    override suspend fun messagesAround(channelId: String, messageId: String, limit: Int): MessagePage = refusals {
        val answer = client.decode<JsonObject>("GET", "${channelPath(channelId)}/messages?aroundId=${AgentClient.escape(messageId)}&limit=$limit")
        MessagePage(
            messages = answer["messages"].arr.orEmpty().mapNotNull(ChannelMessage::parse).sortedBy { it.seq },
            nextBeforeSeq = answer["nextBeforeSeq"].long,
            nextAfterSeq = answer["nextAfterSeq"].long,
            referenced = referenced(answer),
        )
    }

    override suspend fun send(channelId: String, id: String, text: String, mentions: List<String>, mutationId: String, attachments: List<MessagingFile>, mentionsChannel: Boolean, replyToId: String?): PostedMessage = refusals {
        val body = buildJsonObject {
            put("id", id)
            put("text", text)
            put("mentions", JsonArray(mentions.map(::JsonPrimitive)))
            if (mentionsChannel) put("mentionsChannel", true)
            replyToId?.let { put("replyToId", it) }
            put("mutationId", mutationId)
            if (attachments.isNotEmpty()) put("attachments", JsonArray(attachments.map { file -> buildJsonObject {
                put("digest", file.digest)
                put("name", file.name)
            } }))
        }
        posted(client.decode<JsonObject>("POST", "${channelPath(channelId)}/messages", body))
    }

    override suspend fun forward(channelId: String, id: String, source: ForwardSource, mutationId: String): PostedMessage = refusals {
        val body = buildJsonObject {
            put("id", id)
            put("forward", source.toJson())
            put("mutationId", mutationId)
        }
        posted(client.decode<JsonObject>("POST", "${channelPath(channelId)}/messages", body))
    }

    override suspend fun sendSticker(channelId: String, id: String, stickerId: String, mutationId: String, replyToId: String?): PostedMessage = refusals {
        val body = buildJsonObject {
            put("id", id)
            put("stickerId", stickerId)
            replyToId?.let { put("replyToId", it) }
            put("mutationId", mutationId)
        }
        posted(client.decode<JsonObject>("POST", "${channelPath(channelId)}/messages", body))
    }

    override suspend fun edit(channelId: String, messageId: String, text: String, mentions: List<String>, version: String?, mutationId: String): PostedMessage = refusals {
        val body = buildJsonObject {
            put("text", text)
            put("mentions", JsonArray(mentions.map(::JsonPrimitive)))
            put("mutationId", mutationId)
        }
        posted(client.decode<JsonObject>("PATCH", messagePath(channelId, messageId), body, ifMatch(version)))
    }

    override suspend fun delete(channelId: String, messageId: String, version: String?): PostedMessage = refusals {
        posted(client.decode<JsonObject>("DELETE", messagePath(channelId, messageId), headers = ifMatch(version)))
    }

    override suspend fun react(channelId: String, messageId: String, emoji: String, on: Boolean): JsonObject = refusals {
        val path = "${messagePath(channelId, messageId)}/reactions/${AgentClient.escape(emoji)}"
        if (on) client.decode<JsonObject>("PUT", path, JsonObject(emptyMap())) else client.decode<JsonObject>("DELETE", path)
    }

    override suspend fun read(channelId: String, seq: Long): ReadState = refusals {
        ReadState.parse(client.decode<JsonObject>("POST", "${channelPath(channelId)}/read", buildJsonObject { put("seq", seq) })["read"])
            ?: throw MessagingException(MessagingRefusal.Failed)
    }

    override suspend fun unread(channelId: String, seq: Long?): ReadState = refusals {
        ReadState.parse(client.decode<JsonObject>("POST", "${channelPath(channelId)}/unread", buildJsonObject { seq?.let { put("seq", it) } })["read"])
            ?: throw MessagingException(MessagingRefusal.Failed)
    }

    override suspend fun ownAgent(channelId: String): String? = refusals {
        try {
            client.decode<JsonObject>("GET", "${channelPath(channelId)}/agent")["agentId"].str
        } catch (e: AgentApiException) {
            // A server without channel agents has no such route.
            if (e.status == 404 || e.status == 501) null else throw e
        }
    }

    private fun joined(answer: JsonObject): JoinedChannel = JoinedChannel.parse(answer) ?: throw MessagingException(MessagingRefusal.Failed)

    private fun posted(answer: JsonObject): PostedMessage =
        PostedMessage(ChannelMessage.parse(answer["message"].obj) ?: throw MessagingException(MessagingRefusal.Failed), referenced(answer))

    private fun ifMatch(version: String?): Map<String, String> = version?.let { mapOf("If-Match" to it) }.orEmpty()

    companion object {
        const val ROOT = "/v0/messaging"
        /** The code of a reply whose original is gone (`409`). */
        const val REPLY_DELETED = "reply_deleted"
        /** The code of a forward whose original is gone, or a change to a deleted message (`409`). */
        const val DELETED = "deleted"
        /** What it forwards is still being written (`409`): it can go once that is done. */
        const val UNFINISHED = "unfinished"
        /** The codes of a reply to, or a forward of, a message that never takes one: nothing to see in it, or a service line (`409`). */
        val NOTHING_TO_PASS_ON = setOf("empty", "service_message")
        /** The codes of a forward an agent's folder has no room for (`409`), whose words name the limit: it can go once there is. */
        val NO_ROOM = setOf("too_many_files", "local_full", "local_uploads_not_a_folder")

        /** An answer's or an event's `referencedMessages`; none from a server that sends none. */
        fun referenced(answer: JsonObject): List<ChannelMessage> = answer["referencedMessages"].arr.orEmpty().mapNotNull(ChannelMessage::parse)

        fun channelPath(channelId: String) = "$ROOT/channels/${AgentClient.escape(channelId)}"
        fun messagePath(channelId: String, messageId: String) = "${channelPath(channelId)}/messages/${AgentClient.escape(messageId)}"

        fun refusal(e: AgentApiException): MessagingException = MessagingException(
            when {
                e.code == StickersStore.GONE -> MessagingRefusal.StickerGone
                e.status == 403 -> MessagingRefusal.Forbidden
                e.status == 404 -> MessagingRefusal.NotFound
                e.status == 409 && e.code == "poster_required" -> MessagingRefusal.PosterRequired(
                    (e.body as? JsonObject)?.get("digests").arr.orEmpty().mapNotNull { it.str },
                )
                e.status == 409 || e.status == 412 -> MessagingRefusal.Conflict(e.code, e.message?.takeIf(String::isNotBlank))
                e.status in 400..499 && !e.message.isNullOrBlank() -> MessagingRefusal.Said(e.message)
                e.status >= 500 -> MessagingRefusal.Offline
                else -> MessagingRefusal.Failed
            },
        )

        /** A refusal as a [MessagingException]: one the server gave, else [MessagingRefusal.Offline] for one that couldn't be asked. */
        suspend fun <T> refusals(block: suspend () -> T): T = try {
            block()
        } catch (e: CancellationException) {
            throw e
        } catch (e: MessagingException) {
            throw e
        } catch (e: AgentApiException) {
            throw refusal(e)
        } catch (e: AgentConnectionException) {
            throw MessagingException(if (e.reason == AgentConnectionException.Reason.InvalidResponse) MessagingRefusal.Failed else MessagingRefusal.Offline)
        } catch (_: java.io.IOException) {
            throw MessagingException(MessagingRefusal.Offline)
        } catch (_: Exception) {
            throw MessagingException(MessagingRefusal.Failed)
        }
    }
}
