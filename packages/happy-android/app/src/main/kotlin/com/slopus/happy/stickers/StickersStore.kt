package com.slopus.happy.stickers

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
 * and `stickers.recents.updated`, kept in memory; null until the first read
 * lands. A read that fails changes nothing. Whether there are any to send
 * ([available]) is also kept on the phone ([kept], [keep]), for the start of
 * the next run. The phone only reads: stickers and packs are made, added and
 * ordered by the member's own Chief of Staff, and turned off by the server's
 * owners.
 */
class StickersStore(
    private val request: suspend (method: String, path: String, body: JsonObject?) -> JsonObject,
    private val events: SharedFlow<AgentEvent>,
    private val kept: suspend () -> Boolean? = { null },
    private val keep: suspend (Boolean) -> Unit = {},
    private val log: (String) -> Unit = { android.util.Log.w(TAG, it) },
) {
    private val state = MutableStateFlow<StickerLibrary?>(null)
    val library: StateFlow<StickerLibrary?> = state.asStateFlow()
    private val availableState = MutableStateFlow(false)
    /**
     * The member has a sticker to send, as the last read said (`available`);
     * until one lands, as the last run's did, and false where none was kept.
     * No smiley, panel or offers without it (docs/stickers.md §8).
     */
    val available: StateFlow<Boolean> = availableState.asStateFlow()
    /** What the phone keeps of [available]; null while nothing is, or it isn't read yet. */
    private var stored: Boolean? = null
    private val failedState = MutableStateFlow(false)
    /** The last read didn't work: the picker, with nothing to show, offers to try again. */
    val failed: StateFlow<Boolean> = failedState.asStateFlow()
    private val reads = Channel<Unit>(Channel.CONFLATED)

    /** Follows the stickers until cancelled; cancelled (the capability gone), there are none. */
    suspend fun follow() = try {
        coroutineScope {
            launch {
                // Before the first read, so an answer is never put back to what was kept.
                if (stored == null) stored = kept()?.also { availableState.value = it }
                for (ask in reads) read()
            }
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
            val read = StickerLibrary.parse(request("GET", PATH, null))
            // Gone before the lists empty and back after they fill, so an open panel never shows itself empty.
            if (!read.available) availableState.value = false
            state.value = read
            availableState.value = read.available
            failedState.value = false
            if (read.available != stored) {
                keep(read.available)
                stored = read.available
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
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
        /** The member's own: their packs, stickers or recent ones changed. To everyone when an owner turns packs, or all, off or on. */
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
