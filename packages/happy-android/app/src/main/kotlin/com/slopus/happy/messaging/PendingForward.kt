package com.slopus.happy.messaging

import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** Where a message to forward is, as a send names it (`forward`): the server posts it as it reads there then. */
@Immutable
sealed interface ForwardSource {
    val messageId: String

    /** A channel's or a DM's message. */
    data class Channel(val channelId: String, override val messageId: String) : ForwardSource

    /** A message of an agent's conversation: a bot's, a task's, a subtask's or an automaton's (`capabilities.agentMessageForwards`). */
    data class Agent(val agentId: String, override val messageId: String) : ForwardSource

    fun toJson(): JsonObject = buildJsonObject {
        when (val source = this@ForwardSource) {
            is Channel -> put("channelId", source.channelId)
            is Agent -> put("agentId", source.agentId)
        }
        put("messageId", messageId)
    }

    /** The link that opens it, in its own chat. */
    val link: HappyLink.Message get() = when (this) {
        is Channel -> HappyLink.Message(HappyLink.MessagePlace.Channel(channelId), messageId)
        is Agent -> HappyLink.Message(HappyLink.MessagePlace.Agent(agentId), messageId)
    }

    companion object {
        fun parse(value: JsonElement?): ForwardSource? {
            val o = value.obj ?: return null
            val id = o["messageId"].str ?: return null
            return o["channelId"].str?.let { Channel(it, id) } ?: o["agentId"].str?.let { Agent(it, id) }
        }
    }
}

/**
 * A message waiting over a chat's composer to be forwarded there with the
 * next send ([MessagingTextDrafts.forwards]): the [message] as it read when
 * it was picked, which draws the bar and the forward on its way (the server
 * posts it as it reads then), whose words it holds, as the forward will say
 * ([from]), and where it is ([source]). An agent's message is drawn as the
 * channel message it will make
 * ([com.slopus.happy.conversation.AgentForwards]).
 */
@Immutable
data class PendingForward(
    val message: ChannelMessage,
    val from: ForwardedFrom,
    val source: ForwardSource = ForwardSource.Channel(message.channelId, message.id),
) {
    /** Its files are read from the chat it is in until the forward is posted: [digest] is one of them. */
    fun holds(digest: String): Boolean =
        message.attachments.any { it.digest == digest } || message.embeds.any { embed -> embed is MessageEmbed.GenUi && embed.media.any { it.digest == digest } }

    internal fun toJson(): JsonObject = buildJsonObject {
        put("message", message.toJson())
        put("from", from.toJson())
        put("source", source.toJson())
    }

    companion object {
        /** [message] of a channel that is [public] (which a forward names) or not. One already forwarded keeps whose it was. */
        fun of(message: ChannelMessage, public: Boolean): PendingForward = PendingForward(
            message.copy(reactions = null),
            message.forwardedFrom ?: ForwardedFrom(
                message.authorUserId, message.agent, message.createdAt, message.channelId.takeIf { public }, message.id.takeIf { public }, message.viaAgent,
                ForwardedOrigin(ForwardedOrigin.Type.Channel, message.channelId, message.id),
            ),
        )

        /** One kept without its [source], as versions before agents' messages wrote it, is a channel's. */
        internal fun parse(value: JsonElement?): PendingForward? {
            val o = value.obj ?: return null
            val message = ChannelMessage.parse(o["message"]) ?: return null
            val from = ForwardedFrom.parse(o["from"]) ?: return null
            val source = if (o["source"] == null) ForwardSource.Channel(message.channelId, message.id) else ForwardSource.parse(o["source"]) ?: return null
            return PendingForward(message, from, source)
        }
    }
}
