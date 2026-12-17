package com.slopus.happy.conversation

import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.long
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.onSubscription
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/** A message pinned in a conversation (happy-cluster's §10), with its first words as they were when pinned. */
@Immutable
data class MessagePin(
    val messageId: String,
    val pinnedBy: Reactor,
    val pinnedAt: Long,
    /** The message's author: an agent's or a person's ID, null where the server names none. */
    val authorAgent: Boolean,
    val authorId: String?,
    val text: String,
    val createdAt: Long,
) {
    companion object {
        fun parse(value: JsonElement?): MessagePin? {
            val o = value.obj ?: return null
            val preview = o["preview"].obj
            return MessagePin(
                messageId = o["messageId"].str ?: return null,
                pinnedBy = Reactor.parse(o["pinnedBy"]) ?: return null,
                pinnedAt = o["pinnedAt"].long ?: 0,
                authorAgent = preview?.get("authorKind").str == "agent",
                authorId = preview?.get("authorId").str,
                text = preview?.get("text").str.orEmpty(),
                createdAt = preview?.get("createdAt").long ?: 0,
            )
        }

        /** An answer's `pins`, newest pin first as the server orders them; null where it has none. */
        fun list(answer: JsonObject): List<MessagePin>? = answer["pins"].arr?.mapNotNull(::parse)
    }
}

/**
 * One conversation's pins as the server says, under [path] (`/v0/agents/{id}` or
 * `/v0/messaging/channels/{id}`): read while [follow]ed, again on each `conversation.pins.updated`
 * that [names] it (an invalidation, nothing more) and on every reconnect. [setPinned] pins or
 * unpins one; its answer is the whole list.
 */
class PinBoard(
    private val path: String,
    private val call: suspend (method: String, path: String, body: JsonElement?) -> JsonObject,
    private val events: SharedFlow<AgentEvent>,
    private val names: (AgentEvent) -> Boolean,
) {
    private val state = MutableStateFlow<List<MessagePin>>(emptyList())
    val pins: StateFlow<List<MessagePin>> = state.asStateFlow()

    /** Reads the pins now and whenever they change, until cancelled. */
    suspend fun follow() {
        // Read first once listening, so no change slips between the two.
        events.onSubscription { emit(AgentEvent(null, AgentEvent.HELLO, JsonObject(emptyMap()))) }
            .filter { it.type == AgentEvent.HELLO || it.type == UPDATED && names(it) }
            .collectLatest { read() }
    }

    /** Pins [messageId] ([pinned]) or unpins it; throws as the server refuses (`409 too_many_pins` past 50). */
    suspend fun setPinned(messageId: String, pinned: Boolean) {
        val answer = call("POST", "$path/messages/${ConversationApi.escape(messageId)}/${if (pinned) "pin" else "unpin"}", if (pinned) JsonObject(emptyMap()) else null)
        MessagePin.list(answer)?.let { state.value = it }
    }

    private suspend fun read() {
        try {
            MessagePin.list(call("GET", "$path/pins", null))?.let { state.value = it }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // Kept as they were: the next change or reconnect reads them again.
        }
    }

    companion object {
        const val UPDATED = "conversation.pins.updated"

        /** The server's refusal of one pin too many. */
        fun tooMany(e: Throwable): Boolean = e is AgentApiException && e.code == "too_many_pins"
    }
}
