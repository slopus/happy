package com.slopus.happy.messaging

import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import com.slopus.happy.conversation.RepliedMessage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * What is unsent is local to the connection and channel, not to the page on
 * the stack: each channel's words ([text]) and the message they answer
 * ([replies], by its ID; [answers] in an agent's conversation, which keeps
 * all its quote reads) or the one that goes with them to be forwarded
 * there ([forwards]), never both: the newer takes the other's place. On disk
 * a channel with neither is its words alone, as every version wrote it.
 */
internal class MessagingTextDrafts(
    private val scope: CoroutineScope,
    kept: suspend () -> JsonObject?,
    /** Whether it is on disk now. */
    private val keep: suspend (JsonObject) -> Boolean,
) {
    private val state = MutableStateFlow<Map<String, String>>(emptyMap())
    val text = state.asStateFlow()
    private val replyState = MutableStateFlow<Map<String, String>>(emptyMap())
    val replies = replyState.asStateFlow()
    private val forwardState = MutableStateFlow<Map<String, PendingForward>>(emptyMap())
    val forwards = forwardState.asStateFlow()
    private val answerState = MutableStateFlow<Map<String, RepliedMessage>>(emptyMap())
    val answers = answerState.asStateFlow()
    private val changes = Channel<Unit>(Channel.CONFLATED)
    private val changedWhileLoading = mutableSetOf<String>()
    /** Whose reply or forward changed before the disk was read. */
    private val attachedWhileLoading = mutableSetOf<String>()
    private var loaded = false
    private val keeping = Mutex()

    private val loading = scope.launch {
        val saved = kept().orEmpty()
        synchronized(this@MessagingTextDrafts) {
            state.value = saved.pick { it.str ?: it.obj?.get(TEXT).str }.filterKeys { it !in changedWhileLoading } + state.value
            replyState.value = saved.pick { it.obj?.get(REPLY).str }.filterKeys { it !in attachedWhileLoading } + replyState.value
            forwardState.value = saved.mapNotNull { (id, value) -> PendingForward.parse(value.obj?.get(FORWARD))?.let { id to it } }.toMap().filterKeys { it !in attachedWhileLoading } + forwardState.value
            answerState.value = saved.mapNotNull { (id, value) -> RepliedMessage.parse(value.obj?.get(ANSWER))?.let { id to it } }.toMap().filterKeys { it !in attachedWhileLoading } + answerState.value
            loaded = true
            changedWhileLoading.clear()
            attachedWhileLoading.clear()
        }
    }

    init {
        scope.launch {
            loading.join()
            for (change in changes) keeping.withLock { keep(synchronized(this@MessagingTextDrafts) { toJson(state.value, replyState.value, forwardState.value, answerState.value) }) }
        }
    }

    /**
     * Puts [words] over what waits for [id], once the disk was read, and keeps
     * both. True once that is on disk; when it can't be, nothing has changed,
     * so asking again never puts them there twice.
     */
    suspend fun prepend(id: String, words: String): Boolean = put(id, words, atEnd = false)

    /** As [prepend], but [words] go after what waits ([after]): a link sent here from the share sheet. */
    suspend fun append(id: String, words: String): Boolean = put(id, words, atEnd = true)

    private suspend fun put(id: String, words: String, atEnd: Boolean): Boolean {
        loading.join()
        return keeping.withLock {
            val kept = synchronized(this) {
                if (!loaded) return false
                toJson(state.value + (id to joined(id, words, atEnd)), replyState.value, forwardState.value, answerState.value)
            }
            // The connection is gone, and its files with it.
            if (!scope.isActive || !keep(kept)) return false
            // With what was typed meanwhile, too, which its own change keeps.
            synchronized(this) { change(id, joined(id, words, atEnd)) }
            true
        }
    }

    private fun joined(id: String, words: String, atEnd: Boolean): String {
        val before = state.value[id].orEmpty()
        return when {
            before.isBlank() -> words
            atEnd -> after(before, words)
            else -> "$words\n\n$before"
        }
    }

    private fun Map<String, JsonElement>.pick(of: (JsonElement) -> String?): Map<String, String> =
        mapNotNull { (id, value) -> of(value)?.takeIf(String::isNotEmpty)?.let { id to it } }.toMap()

    @Synchronized
    fun change(id: String, words: String) {
        if (!loaded) changedWhileLoading += id
        state.value = if (words.isEmpty()) state.value - id else state.value + (id to words)
        changes.trySend(Unit)
    }

    /** What channel [id]'s next message answers: [messageId], or nothing with null. */
    @Synchronized
    fun reply(id: String, messageId: String?) {
        if (!loaded) attachedWhileLoading += id
        if (loaded && replyState.value[id] == messageId) return
        replyState.value = if (messageId == null) replyState.value - id else replyState.value + (id to messageId)
        if (messageId != null) forwardState.value -= id
        changes.trySend(Unit)
    }

    /** What waits to be forwarded to [id], once the disk was read; null for none. */
    suspend fun forwardTo(id: String): PendingForward? {
        loading.join()
        return forwardState.value[id]
    }

    /** What goes to channel [id] with its next message: [forward], or nothing with null. */
    @Synchronized
    fun forward(id: String, forward: PendingForward?) {
        if (!loaded) attachedWhileLoading += id
        forwardState.value = if (forward == null) forwardState.value - id else forwardState.value + (id to forward)
        if (forward != null) {
            replyState.value -= id
            answerState.value -= id
        }
        changes.trySend(Unit)
    }

    /** What the next message to the agent under [id] ([MessagingSource.agentDraft]) answers: [message], or nothing with null. */
    @Synchronized
    fun answer(id: String, message: RepliedMessage?) {
        if (!loaded) attachedWhileLoading += id
        answerState.value = if (message == null) answerState.value - id else answerState.value + (id to message)
        if (message != null) forwardState.value -= id
        changes.trySend(Unit)
    }

    companion object {
        const val RESOURCE = "messagingDrafts"

        /** [words] at the end of [draft]: after a space, or a newline where the draft has lines of its own; never in its place. */
        fun after(draft: String, words: String): String {
            val kept = draft.trimEnd()
            if (kept.isEmpty()) return words
            return kept + (if ('\n' in kept) "\n" else " ") + words
        }
        private const val TEXT = "text"
        private const val REPLY = "replyToId"
        private const val FORWARD = "forward"
        private const val ANSWER = "replyTo"

        private fun toJson(text: Map<String, String>, replies: Map<String, String>, forwards: Map<String, PendingForward>, answers: Map<String, RepliedMessage>) = JsonObject(
            (text.keys + replies.keys + forwards.keys + answers.keys).associateWith { id ->
                val words = text[id].orEmpty()
                val reply = replies[id]
                val forward = forwards[id]
                val answer = answers[id]
                if (reply == null && forward == null && answer == null) return@associateWith JsonPrimitive(words)
                buildJsonObject {
                    put(TEXT, words)
                    reply?.let { put(REPLY, it) }
                    forward?.let { put(FORWARD, it.toJson()) }
                    answer?.let { put(ANSWER, it.toJson()) }
                }
            },
        )
    }
}
