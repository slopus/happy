package com.slopus.happy.messaging

import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * What is unsent is local to the connection and channel, not to the page on
 * the stack: each channel's words ([text]) and the message they answer
 * ([replies], by its ID), either without the other. On disk a channel with
 * no reply is its words alone, as every version wrote it.
 */
internal class MessagingTextDrafts(
    scope: CoroutineScope,
    kept: suspend () -> JsonObject?,
    keep: suspend (JsonObject) -> Unit,
) {
    private val state = MutableStateFlow<Map<String, String>>(emptyMap())
    val text = state.asStateFlow()
    private val replyState = MutableStateFlow<Map<String, String>>(emptyMap())
    val replies = replyState.asStateFlow()
    private val changes = Channel<Unit>(Channel.CONFLATED)
    private val changedWhileLoading = mutableSetOf<String>()
    private val repliesChangedWhileLoading = mutableSetOf<String>()
    private var loaded = false

    init {
        scope.launch {
            val saved = kept().orEmpty()
            synchronized(this@MessagingTextDrafts) {
                state.value = saved.pick { it.str ?: it.obj?.get(TEXT).str }.filterKeys { it !in changedWhileLoading } + state.value
                replyState.value = saved.pick { it.obj?.get(REPLY).str }.filterKeys { it !in repliesChangedWhileLoading } + replyState.value
                loaded = true
                changedWhileLoading.clear()
                repliesChangedWhileLoading.clear()
            }
            for (change in changes) keep(synchronized(this@MessagingTextDrafts) { toJson(state.value, replyState.value) })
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
        if (!loaded) repliesChangedWhileLoading += id
        if (loaded && replyState.value[id] == messageId) return
        replyState.value = if (messageId == null) replyState.value - id else replyState.value + (id to messageId)
        changes.trySend(Unit)
    }

    companion object {
        const val RESOURCE = "messagingDrafts"
        private const val TEXT = "text"
        private const val REPLY = "replyToId"

        private fun toJson(text: Map<String, String>, replies: Map<String, String>) = JsonObject(
            (text.keys + replies.keys).associateWith { id ->
                val words = text[id].orEmpty()
                val reply = replies[id] ?: return@associateWith JsonPrimitive(words)
                buildJsonObject {
                    put(TEXT, words)
                    put(REPLY, reply)
                }
            },
        )
    }
}
