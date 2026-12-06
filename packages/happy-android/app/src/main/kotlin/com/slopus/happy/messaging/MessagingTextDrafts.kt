package com.slopus.happy.messaging

import com.slopus.happy.chat.str
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** Unsent words are local to the connection and channel, not to the page on the stack. */
internal class MessagingTextDrafts(
    scope: CoroutineScope,
    kept: suspend () -> JsonObject?,
    keep: suspend (JsonObject) -> Unit,
) {
    private val state = MutableStateFlow<Map<String, String>>(emptyMap())
    val text = state.asStateFlow()
    private val changes = Channel<Unit>(Channel.CONFLATED)
    private val changedWhileLoading = mutableSetOf<String>()
    private var loaded = false

    init {
        scope.launch {
            val saved = kept()?.mapNotNull { (id, value) -> value.str?.let { id to it } }?.toMap().orEmpty()
            synchronized(this@MessagingTextDrafts) {
                state.value = saved.filterKeys { it !in changedWhileLoading } + state.value
                loaded = true
                changedWhileLoading.clear()
            }
            for (change in changes) keep(JsonObject(state.value.mapValues { JsonPrimitive(it.value) }))
        }
    }

    @Synchronized
    fun change(id: String, words: String) {
        if (!loaded) changedWhileLoading += id
        state.value = if (words.isEmpty()) state.value - id else state.value + (id to words)
        changes.trySend(Unit)
    }

    companion object { const val RESOURCE = "messagingDrafts" }
}
