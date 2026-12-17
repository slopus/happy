package com.slopus.happy.conversation

import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.long
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.onSubscription
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/** How far one member read a conversation (happy-cluster's §5): [readAt] is the read message's time, [seenAt] when they last looked. */
@Immutable
data class ConversationRead(val userId: String, val readMessageId: String?, val readAt: Long?, val seenAt: Long?) {
    companion object {
        fun parse(value: JsonElement?): ConversationRead? {
            val o = value.obj ?: return null
            return ConversationRead(o["userId"].str ?: return null, o["readMessageId"].str, o["readAt"].long, o["seenAt"].long)
        }
    }
}

/**
 * Who has read one conversation how far, under [path] (`/v0/agents/{id}` or
 * `/v0/messaging/channels/{id}`): read while [follow]ed and on every reconnect, then moved by each
 * `conversation.seen` or `messaging.seen.updated` that [names] it.
 */
class ReadBoard(
    private val path: String,
    private val call: suspend (method: String, path: String, body: JsonElement?) -> JsonObject,
    private val events: SharedFlow<AgentEvent>,
    private val names: (AgentEvent) -> Boolean,
    private val now: () -> Long = System::currentTimeMillis,
) {
    private val state = MutableStateFlow<List<ConversationRead>>(emptyList())
    val reads: StateFlow<List<ConversationRead>> = state.asStateFlow()

    suspend fun follow() {
        events.onSubscription { emit(AgentEvent(null, AgentEvent.HELLO, JsonObject(emptyMap()))) }
            .filter { it.type == AgentEvent.HELLO || it.type in MOVED && names(it) }
            .collect { event -> if (event.type == AgentEvent.HELLO) read() else moved(event.data) }
    }

    private fun moved(data: JsonObject) {
        val userId = data["userId"].str ?: return
        // A channel's carries no seenAt: it was seen as it was read, now.
        val read = ConversationRead(userId, data["readMessageId"].str, data["readAt"].long, data["seenAt"].long ?: now())
        state.value = listOf(read) + state.value.filter { it.userId != userId }
    }

    private suspend fun read() {
        try {
            call("GET", "$path/reads", null)["reads"].arr?.let { reads -> state.value = reads.mapNotNull(ConversationRead::parse) }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // Kept as they were: the next reconnect reads them again.
        }
    }

    companion object {
        val MOVED = setOf("conversation.seen", "messaging.seen.updated")
    }
}

/**
 * Who has seen the reader's newest message: [readers] (other members, newest look first) whose read
 * reached [messageId], written at [writtenAt]; null where nobody else has.
 */
@Immutable
data class SeenBy(val messageId: String, val readers: List<ConversationRead>) {
    companion object {
        fun of(reads: List<ConversationRead>, me: String?, messageId: String?, writtenAt: Long): SeenBy? {
            messageId ?: return null
            val readers = reads.filter { it.userId != me && (it.readMessageId == messageId || (it.readAt ?: 0) >= writtenAt) }
                .sortedByDescending { it.seenAt ?: 0 }
            return SeenBy(messageId, readers).takeIf { readers.isNotEmpty() }
        }
    }
}
