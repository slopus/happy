package com.slopus.happy.messaging

import com.slopus.happy.chat.obj
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/*
 * A message as the phone keeps it on disk: the wire's own shape, so
 * [ChannelMessage.parse] reads it back. Its reactions are not kept.
 */

private fun JsonObjectBuilder.maybe(key: String, value: String?) { if (value != null) put(key, value) }
private fun JsonObjectBuilder.maybe(key: String, value: Number?) { if (value != null) put(key, value) }

internal fun ChannelMessage.toJson(): JsonObject = buildJsonObject {
    put("id", id)
    put("channelId", channelId)
    put("seq", seq)
    put("kind", if (service != null) "service" else if (agent != null) "agent" else "user")
    put("authorUserId", authorUserId)
    put("text", text)
    put("mentions", JsonArray(mentions.map(::JsonPrimitive)))
    put("status", if (deleted) "deleted" else "active")
    put("createdAt", createdAt)
    maybe("editedAt", editedAt)
    maybe("deletedAt", deletedAt)
    maybe("version", version)
    put("attachments", JsonArray(attachments.map { it.toJson() }))
    service?.let { put("service", buildJsonObject { maybe("type", it.type); maybe("userId", it.userId) }) }
    agent?.let { put("agent", it.toJson()) }
    maybe("replyToId", replyToId)
    put("embeds", JsonArray(embeds.map { it.toJson() }))
    put("summonsHappy", summonsHappy)
    put("mentionsChannel", mentionsChannel)
    forwardedFrom?.let { put("forwardedFrom", it.toJson()) }
}

/** This message as a list keeps it for its last line: a card's document, which that line never draws, left out. */
internal fun ChannelMessage.forLastLine(): ChannelMessage = copy(
    reactions = null,
    embeds = embeds.map { if (it is MessageEmbed.GenUi) MessageEmbed.GenUi(JsonObject(emptyMap()), emptyList()) else it },
)

private fun MessageAgent.toJson() = buildJsonObject { maybe("agentId", agentId); put("ownerUserId", ownerUserId) }

internal fun ForwardedFrom.toJson(): JsonObject = buildJsonObject {
    put("authorUserId", authorUserId)
    put("agent", agent?.toJson() ?: JsonNull)
    put("createdAt", createdAt)
    maybe("channelId", channelId)
    maybe("messageId", messageId)
}

private fun MessageEmbed.toJson(): JsonObject = buildJsonObject {
    when (this@toJson) {
        is MessageEmbed.Artifact -> { put("type", "artifact"); put("artifactId", artifactId); maybe("version", version); put("title", title); maybe("artifactKind", artifactKind) }
        is MessageEmbed.Space -> { put("type", "space"); put("spaceId", spaceId); put("title", title) }
        is MessageEmbed.GenUi -> {
            put("type", "genui")
            put("document", document)
            put("media", JsonArray(media.map { buildJsonObject { put("index", it.index); put("digest", it.digest); maybe("width", it.width); maybe("height", it.height) } }))
        }
    }
}

private fun MessagingVariant.toJson() = buildJsonObject {
    put("digest", digest); put("mime", mime); put("width", width); put("height", height); put("size", size); maybe("thumbhash", thumbhash)
}

private fun MessagingFile.toJson(): JsonObject = buildJsonObject {
    put("digest", digest)
    put("name", name)
    put("mime", mime)
    put("size", size)
    put("kind", when (kind) { MessagingFileKind.Photo -> "photo"; MessagingFileKind.Video -> "video"; MessagingFileKind.Document -> "document" })
    if (kind == MessagingFileKind.Document) pages?.let { put("document", buildJsonObject { put("pages", it) }) }
    else put(if (kind == MessagingFileKind.Photo) "photo" else "video", buildJsonObject {
        maybe("width", width); maybe("height", height); maybe("thumbhash", thumbhash); maybe("durationMs", durationMs); maybe("codec", codec)
        hasAudio?.let { put("hasAudio", it) }
        preview?.let { put("preview", it.toJson()) }
        poster?.let { put("poster", it.toJson()) }
    })
    if (animated) put("animated", true)
    sticker?.let { put("sticker", it.json()) }
}

/**
 * A message waiting over a chat's composer to be forwarded there with the
 * next send ([MessagingTextDrafts.forwards]): the [message] as it read when
 * it was picked, which draws the bar and the forward on its way (the server
 * posts it as it reads then), and whose words it holds, as the forward will
 * say ([from]).
 */
@androidx.compose.runtime.Immutable
data class PendingForward(val message: ChannelMessage, val from: ForwardedFrom) {
    /** Its files are read from the chat it is in until the forward is posted: [digest] is one of them. */
    fun holds(digest: String): Boolean =
        message.attachments.any { it.digest == digest } || message.embeds.any { embed -> embed is MessageEmbed.GenUi && embed.media.any { it.digest == digest } }

    internal fun toJson(): JsonObject = buildJsonObject { put("message", message.toJson()); put("from", from.toJson()) }

    companion object {
        /** [message] of a channel that is [public] (which a forward names) or not. One already forwarded keeps whose it was. */
        fun of(message: ChannelMessage, public: Boolean): PendingForward = PendingForward(
            message.copy(reactions = null),
            message.forwardedFrom ?: ForwardedFrom(
                message.authorUserId, message.agent, message.createdAt, message.channelId.takeIf { public }, message.id.takeIf { public },
            ),
        )

        internal fun parse(value: JsonElement?): PendingForward? {
            val o = value.obj ?: return null
            return PendingForward(ChannelMessage.parse(o["message"]) ?: return null, ForwardedFrom.parse(o["from"]) ?: return null)
        }
    }
}
