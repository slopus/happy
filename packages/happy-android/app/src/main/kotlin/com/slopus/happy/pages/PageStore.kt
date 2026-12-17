package com.slopus.happy.pages

import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.chat.long
import com.slopus.happy.chat.str
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.onSubscription
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * The server's pages (§2), live while [follow]ed: read then and on every reconnect, and again
 * on a `pages.updated` whose revision is any other than the one held. Revisions come from a
 * sequence that may commit out of order, so they are only ever compared for equality. An
 * `artifact.deleted` leaves its page out at once, as the server's reads do.
 *
 * A change made here ([put], [remove]) shows at once and is sent one at a time in the order
 * made, each under one mutation ID for all its tries. Of the reads and the changes' answers, only
 * one sent after the one held is taken, so an answer never undoes a read sent after it; a change
 * whose answer lost that way stays laid over the tree until a read sent after it is held.
 */
class PageStore(
    private val call: suspend (method: String, path: String, body: JsonElement?) -> JsonObject,
    private val events: SharedFlow<AgentEvent>,
    private val scope: CoroutineScope,
    private val now: () -> Long = System::currentTimeMillis,
    private val newId: () -> String = AgentClient::newId,
    private val retryAfter: Long = 1_000,
) {
    /** Why the server didn't take a change made here, said until [dismiss]ed. */
    enum class Failure {
        TooDeep, TooMany, Gone, Failed,
        /** A new page's document wasn't made: nothing was added. */
        NotMade,
    }

    @Immutable
    data class State(
        /** The tree was read: an empty one is empty, not loading. */
        val loaded: Boolean = false,
        /** Every page in tree order, parents first, the changes made here laid over the server's. */
        val nodes: List<PageNode> = emptyList(),
        val failure: Failure? = null,
    )

    private class Queued(val change: PageChange, val mutationId: String)
    private class Settling(val change: PageChange, val after: Long)

    private val stateFlow = MutableStateFlow(State())
    val state: StateFlow<State> = stateFlow.asStateFlow()

    private val lock = Any()
    private var held: PageTree? = null
    /** Requests are stamped as they are sent; only one sent after what is held is taken. */
    private var stamp = 0L
    private var adopted = 0L
    private val queue = ArrayList<Queued>()
    private val settling = ArrayList<Settling>()
    private val deleted = HashSet<String>()
    private var failure: Failure? = null

    private val sends = Channel<Unit>(Channel.CONFLATED)
    private val reads = Channel<Unit>(Channel.CONFLATED)

    init {
        scope.launch { for (ask in sends) drain() }
    }

    /** Follows the tree until cancelled. */
    suspend fun follow() = coroutineScope {
        launch { for (ask in reads) readOnce() }
        events.onSubscription { emit(AgentEvent(null, AgentEvent.HELLO, JsonObject(emptyMap()))) }
            .filter { it.type == AgentEvent.HELLO || it.type == UPDATED || it.type == DELETED }
            .collect { event ->
                when (event.type) {
                    AgentEvent.HELLO -> reads.trySend(Unit)
                    UPDATED -> if (event.data["revision"].long != synchronized(lock) { held?.revision }) reads.trySend(Unit)
                    DELETED -> event.data["artifactId"].str?.let { id ->
                        synchronized(lock) { deleted += id }
                        publish()
                    }
                }
            }
    }

    /** Adds [artifactId] to the tree, or moves it there with its pages: under [parentId] (null: the top level), after [afterId] (null: first). */
    fun put(artifactId: String, parentId: String?, afterId: String?) = change(PageChange.Put(artifactId, parentId, afterId))

    /** Takes [artifactId]'s page out of the tree; its pages move up into its place. */
    fun remove(artifactId: String) = change(PageChange.Remove(artifactId))

    fun dismiss() {
        synchronized(lock) { failure = null }
        publish()
    }

    private fun change(change: PageChange) {
        synchronized(lock) {
            if (change is PageChange.Put) deleted -= change.artifactId
            queue += Queued(change, newId())
        }
        publish()
        sends.trySend(Unit)
    }

    /** Sends what is queued, one at a time in order. */
    private suspend fun drain() {
        while (true) {
            val next = synchronized(lock) { queue.firstOrNull() } ?: return
            var tries = 0
            var refused: Failure? = null
            while (true) {
                val sent = synchronized(lock) { ++stamp }
                try {
                    val answer = when (val change = next.change) {
                        is PageChange.Put -> call("POST", PATH, buildJsonObject {
                            put("artifactId", change.artifactId)
                            put("parentId", change.parentId?.let(::JsonPrimitive) ?: JsonNull)
                            put("afterId", change.afterId?.let(::JsonPrimitive) ?: JsonNull)
                            put("mutationId", next.mutationId)
                        })
                        is PageChange.Remove -> call("DELETE", "$PATH/${AgentClient.escape(change.artifactId)}", buildJsonObject { put("mutationId", next.mutationId) })
                    }
                    val tree = PageTree.parse(answer)
                    val reread = synchronized(lock) {
                        if (tree == null || !adoptLocked(tree, sent)) {
                            // Lost to a read sent after it, which may not hold it: laid over until a later read is held.
                            settling += Settling(next.change, stamp)
                            true
                        } else if (stamp > sent) {
                            // Reads sent while it was out may have read the tree before it: none of them is taken,
                            // and one sent now reads what came meanwhile.
                            adopted = stamp
                            true
                        } else {
                            false
                        }
                    }
                    if (reread) reads.trySend(Unit)
                    break
                } catch (e: CancellationException) {
                    throw e
                } catch (e: AgentApiException) {
                    refused = when {
                        e.code == "too_deep" -> Failure.TooDeep
                        e.code == "too_many_pages" -> Failure.TooMany
                        e.status == 404 -> Failure.Gone
                        // A concurrent move made it a cycle: sent again (§2.2); any other conflict is said.
                        e.status == 409 && ++tries < TRIES -> null
                        e.status >= 500 && ++tries < TRIES -> null
                        else -> Failure.Failed
                    }
                    if (refused != null) break
                } catch (_: Exception) {
                    if (++tries >= TRIES) {
                        refused = Failure.Failed
                        break
                    }
                }
                delay(retryAfter * tries)
            }
            synchronized(lock) {
                queue.remove(next)
                if (refused != null) failure = refused
            }
            // A refused change leaves what the server holds, read again so nothing it moved meanwhile is missed.
            if (refused != null) reads.trySend(Unit)
            publish()
        }
    }

    private suspend fun readOnce() {
        val sent = synchronized(lock) { ++stamp }
        val tree = try {
            PageTree.parse(call("GET", PATH, null))
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // Kept as it was: the next reconnect or change reads it again.
            null
        } ?: return
        synchronized(lock) { adoptLocked(tree, sent) }
        publish()
    }

    private fun adoptLocked(tree: PageTree, sent: Long): Boolean {
        if (sent <= adopted) return false
        adopted = sent
        held = tree
        settling.removeAll { it.after < sent }
        return true
    }

    /** Says [failure] as a change refused would: a new page's document that couldn't be made. */
    fun report(failure: Failure) {
        synchronized(lock) { this.failure = failure }
        publish()
    }

    /** Put together and set under the lock, so a slower thread never sets an older state over a newer. */
    private fun publish() {
        synchronized(lock) {
            var nodes = held?.nodes.orEmpty()
            for (id in deleted) nodes = Pages.without(nodes, id)
            val at = now()
            for (change in settling.map { it.change } + queue.map { it.change }) {
                if (change.artifactId !in deleted) nodes = Pages.apply(nodes, change, at)
            }
            stateFlow.value = State(loaded = held != null, nodes = nodes, failure = failure)
        }
    }

    companion object {
        const val PATH = "/v0/pages"
        const val UPDATED = "pages.updated"
        const val DELETED = "artifact.deleted"
        private const val TRIES = 3
    }
}
