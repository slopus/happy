package com.slopus.happy.conversation

import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.chat.bool
import com.slopus.happy.chat.long
import com.slopus.happy.chat.str
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * Who is typing in one conversation under [path] (`/v0/agents/{id}` or `/v0/messaging/channels/{id}`,
 * happy-cluster's §6), and the reader's own typing told to the others. Another member's
 * `conversation.typing` that [names] this conversation shows them until its `expiresAt` (6 s on, so a
 * lost stop clears itself); the reader's own are not shown. [typed] says `typing: true` at most every
 * 3 s while the reader types, and `false` once the draft is cleared or sent ([stop]). Used from one
 * thread, the page's.
 */
class TypingBoard(
    private val path: String,
    private val call: suspend (method: String, path: String, body: JsonElement?) -> Unit,
    private val events: SharedFlow<AgentEvent>,
    private val names: (AgentEvent) -> Boolean,
    private val self: () -> String?,
    private val scope: CoroutineScope,
    private val now: () -> Long = System::currentTimeMillis,
) {
    private val until = LinkedHashMap<String, Long>()
    private val state = MutableStateFlow<List<String>>(emptyList())

    /** The user IDs typing now, the first to start first. */
    val typing: StateFlow<List<String>> = state.asStateFlow()

    private var toldAt = 0L
    private var told = false

    /** Shows the others' typing until cancelled. */
    suspend fun follow() = coroutineScope {
        var expiring: Job? = null
        events.filter { it.type == EVENT && names(it) }.collect { event ->
            val userId = event.data["userId"].str ?: return@collect
            if (userId == self()) return@collect
            if (event.data["typing"].bool == true) {
                val at = now()
                // Its own clock's expiry, but never past 6 s of this one's: a skewed clock doesn't hold it up.
                until[userId] = (event.data["expiresAt"].long ?: Long.MAX_VALUE).coerceIn(at, at + EXPIRES)
            } else {
                until.remove(userId)
            }
            publish()
            expiring?.cancel()
            expiring = launch {
                while (true) {
                    val next = until.values.minOrNull() ?: break
                    delay((next - now()).coerceAtLeast(0))
                    until.values.removeAll { it <= now() }
                    publish()
                }
            }
        }
    }

    /** The reader's draft is now [text]: they type, or they cleared it. */
    fun typed(text: String) {
        if (text.isBlank()) return stop()
        val at = now()
        if (told && at - toldAt < EVERY) return
        told = true
        toldAt = at
        tell(true)
    }

    /** The reader sent or cleared what they typed. */
    fun stop() {
        if (!told) return
        told = false
        tell(false)
    }

    private fun publish() {
        state.value = until.keys.toList()
    }

    private var telling: Job? = null

    /** One at a time, in order: a slow `true` never lands after the `false` that followed it. */
    private fun tell(typing: Boolean) {
        val before = telling
        telling = scope.launch {
            before?.join()
            try {
                call("POST", "$path/typing", buildJsonObject { put("typing", typing) })
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // Live only: a lost one is mended by the next, or by the others' 6 s.
            }
        }
    }

    companion object {
        const val EVENT = "conversation.typing"
        const val EVERY = 3_000L
        const val EXPIRES = 6_000L
    }
}
