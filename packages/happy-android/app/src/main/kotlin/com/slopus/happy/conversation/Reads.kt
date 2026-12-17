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

/**
 * How far one member read a conversation (happy-cluster's §5): [readAt] is the read message's time,
 * [seenAt] when they last looked, and in a channel [readSeq] the read message's place.
 */
@Immutable
data class ConversationRead(val userId: String, val readMessageId: String?, val readAt: Long?, val seenAt: Long?, val readSeq: Long? = null) {
    /**
     * Whether this read is past [other]: by place where both have one, else by the read message's time.
     * Two messages may share a millisecond, so an equal time is no proof of either: it isn't past.
     */
    fun passes(other: ConversationRead): Boolean =
        if (readSeq != null && other.readSeq != null) readSeq > other.readSeq else (readAt ?: 0) > (other.readAt ?: 0)

    /**
     * [next] over this one: its position only when it is past this one's (a late or replayed one
     * doesn't undo a newer, and a tie keeps what is held), the latest look kept.
     */
    fun then(next: ConversationRead): ConversationRead {
        val seen = maxOf(seenAt ?: 0, next.seenAt ?: 0).takeIf { seenAt != null || next.seenAt != null }
        return (if (next.passes(this)) next else this).copy(seenAt = seen)
    }

    companion object {
        fun parse(value: JsonElement?): ConversationRead? {
            val o = value.obj ?: return null
            return ConversationRead(o["userId"].str ?: return null, o["readMessageId"].str, o["readAt"].long, o["seenAt"].long, o["readSeq"].long)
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
        val read = ConversationRead(userId, data["readMessageId"].str, data["readAt"].long, data["seenAt"].long ?: now(), data["readSeq"].long)
        val held = state.value.firstOrNull { it.userId == userId }
        state.value = listOf(held?.then(read) ?: read) + state.value.filter { it.userId != userId }
    }

    private suspend fun read() {
        try {
            call("GET", "$path/reads", null)["reads"].arr?.let { reads ->
                // Those it leaves out no longer see the conversation; an event newer than its answer stands.
                val held = state.value.associateBy { it.userId }
                state.value = reads.mapNotNull(ConversationRead::parse).map { read -> held[read.userId]?.let { read.then(it) } ?: read }
            }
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
        /**
         * In a channel a read reaches the message by place ([seq] against [ConversationRead.readSeq]);
         * in an agent chat by where the read message stands among those held ([order], newer is
         * larger). Only a read message held nowhere goes by time, and then only a later one: two
         * messages may share a millisecond, and someone who stopped at the other one hasn't seen it.
         */
        fun of(reads: List<ConversationRead>, me: String?, messageId: String?, writtenAt: Long, seq: Long? = null, order: (String) -> Int? = { null }): SeenBy? {
            messageId ?: return null
            val at = order(messageId)
            fun reached(read: ConversationRead): Boolean {
                if (read.readMessageId == messageId) return true
                if (seq != null && read.readSeq != null) return read.readSeq >= seq
                val place = read.readMessageId?.let(order)
                if (at != null && place != null) return place >= at
                return (read.readAt ?: 0) > writtenAt
            }
            val readers = reads.filter { it.userId != me && reached(it) }
                .sortedByDescending { it.seenAt ?: 0 }
            return SeenBy(messageId, readers).takeIf { readers.isNotEmpty() }
        }
    }
}
