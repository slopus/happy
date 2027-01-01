package com.slopus.happy.agent

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.conflate
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlin.coroutines.CoroutineContext
import kotlin.coroutines.coroutineContext

/**
 * A server's list the app holds only once something names what is in it: an
 * `@` opening, a message with a link. The first [ask] reads it, and from then
 * on it is read again as [changes] says it may have changed (once for a
 * burst), and by an [ask] that finds it [STALE_MILLIS] old, since not every
 * change has an event.
 */
class OnDemandList<T>(
    private val scope: CoroutineScope,
    private val events: SharedFlow<AgentEvent>,
    private val changes: (AgentEvent) -> Boolean,
    private val io: CoroutineContext,
    private val now: () -> Long = { System.nanoTime() / 1_000_000 },
    private val read: suspend () -> List<T>,
) {
    private val held = MutableStateFlow<List<T>?>(null)

    /** What the person sees; empty where they may see none or the server has no such list; null until read. */
    val items: StateFlow<List<T>?> = held.asStateFlow()

    private val reading = Mutex()
    private var following = false
    private var askAgainAt: Long? = null

    /** Reads the list unless it was read or asked for a moment ago. Any thread. */
    fun ask() {
        synchronized(this) {
            if (askAgainAt?.let { now() < it } == true) return
            askAgainAt = now() + STALE_MILLIS
            if (!following) {
                following = true
                scope.launch(io) {
                    events.filter(changes).conflate().collect {
                        delay(BURST_MILLIS)
                        refresh()
                    }
                }
            }
        }
        scope.launch(io) { refresh() }
    }

    private suspend fun refresh() = reading.withLock {
        try {
            held.value = read()
        } catch (e: Exception) {
            coroutineContext.ensureActive()
            // Refused, or a server without the route: none, and what was held is no longer the person's to see.
            if (e is AgentApiException && e.status in REFUSED) held.value = emptyList()
            // Anything else keeps what was read, and is asked again soon.
            else synchronized(this) { askAgainAt = now() + RETRY_MILLIS }
        }
    }

    companion object {
        const val STALE_MILLIS = 30_000L
        const val RETRY_MILLIS = 3_000L
        const val BURST_MILLIS = 250L
        private val REFUSED = setOf(403, 404, 405, 501)

        /** A change to what the person may see on a Happy Cloud server, and every reconnect. */
        fun access(event: AgentEvent): Boolean = event.type == AgentEvent.HELLO || event.type == "policies.changed" || event.type == "member.updated" ||
            event.type.startsWith("team.") || event.type.startsWith("role.")
    }
}
