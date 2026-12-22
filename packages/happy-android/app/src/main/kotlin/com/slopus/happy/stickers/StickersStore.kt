package com.slopus.happy.stickers

import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.chat.obj
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.onSubscription
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject

/**
 * The stickers the member may send, followed while health says
 * `capabilities.stickers`: read on every connect and on `stickers.updated`
 * and `stickers.recents.updated`, kept in memory. A read that fails keeps
 * what was read before, but a 404 (the server's stickers turned off); null until the first one lands. The phone only
 * reads: stickers and packs are made, added and ordered by the member's own
 * Chief of Staff.
 */
class StickersStore(
    private val request: suspend (method: String, path: String, body: JsonObject?) -> JsonObject,
    private val events: SharedFlow<AgentEvent>,
    private val log: (String) -> Unit = { android.util.Log.w(TAG, it) },
) {
    private val state = MutableStateFlow<StickerLibrary?>(null)
    val library: StateFlow<StickerLibrary?> = state.asStateFlow()
    private val failedState = MutableStateFlow(false)
    /** The last read didn't work: the picker, with nothing to show, offers to try again. */
    val failed: StateFlow<Boolean> = failedState.asStateFlow()
    private val reads = Channel<Unit>(Channel.CONFLATED)

    /** Follows the stickers until cancelled; cancelled (the capability gone), there are none. */
    suspend fun follow() = try {
        coroutineScope {
            launch { for (ask in reads) read() }
            events.onSubscription { emit(AgentEvent(null, AgentEvent.HELLO, JsonObject(emptyMap()))) }
                .filter { it.type == AgentEvent.HELLO || it.type == UPDATED || it.type == RECENTS_UPDATED }
                .collect { reads.trySend(Unit) }
        }
    } finally {
        state.value = null
    }

    /** Reads again: the picker opened on nothing. */
    fun refresh() {
        failedState.value = false
        reads.trySend(Unit)
    }

    private suspend fun read() {
        try {
            state.value = StickerLibrary.parse(request("GET", PATH, null))
            failedState.value = false
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            // The server has none any more: nothing here can be sent.
            if ((e as? AgentApiException)?.status == 404) state.value = null
            failedState.value = true
            log("Couldn't read the stickers: ${e.javaClass.simpleName} ${e.message.orEmpty()}")
        }
    }

    /** The member sent [sticker]: first of their recent ones at once. */
    fun used(sticker: Sticker) = state.update { it?.used(sticker) }

    /** One pack the member may see, for the page a sent sticker opens. */
    suspend fun pack(id: String): StickerPack {
        val body = request("GET", "$PATH/packs/${AgentClient.escape(id)}", null)
        return StickerPack.parse(body["pack"].obj ?: body) ?: throw IllegalStateException("no pack in the answer")
    }

    companion object {
        const val PATH = "/v0/stickers"
        /** The member's own: their packs, stickers or recent ones changed. */
        const val UPDATED = "stickers.updated"
        /** Shared: what was used last on the server changed. */
        const val RECENTS_UPDATED = "stickers.recents.updated"
        /** A send's refusal: the sticker is gone, or no longer the member's to send. */
        const val GONE = "sticker_not_found"
        /** A send's refusal: its bytes went while it was sent. Sent again once, by itself. */
        const val CHANGED = "sticker_changed"
        private const val TAG = "Stickers"
    }
}
