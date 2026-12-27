package com.slopus.happy.presence

import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.agent.AgentHello
import com.slopus.happy.agent.decode
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonObject

/**
 * The presence and status of the people on screen (`GET /v0/users?ids=`).
 * A page [follow]s who it shows: they are read then, again after a gap in
 * the stream, and one alone when their profile changes. `presence.updated`
 * is applied as it comes, and one that comes while a read is out stands over
 * that read's older answer. What was read stays, so a page opened again
 * starts from it. A read that fails is tried again while anyone follows.
 */
class PeopleNow(
    scope: CoroutineScope,
    events: Flow<AgentEvent>,
    /** Whether the server has either: without it nobody is read. */
    private val served: () -> Boolean,
    private val read: suspend (List<String>) -> Map<String, PersonNow>,
    private val retryMillis: Long = RETRY_MILLIS,
) {
    private val state = MutableStateFlow<Map<String, PersonNow>>(emptyMap())

    /** Everyone read so far, by ID; whoever isn't here isn't known yet. */
    val people: StateFlow<Map<String, PersonNow>> = state.asStateFlow()

    private val lock = Any()
    /** Who is followed, by how many pages. */
    private val followed = HashMap<String, Int>()
    private val wanted = LinkedHashSet<String>()
    /** Whose presence the stream has said since the read that is out began. */
    private val heard = HashSet<String>()
    private val asks = Channel<Unit>(Channel.CONFLATED)

    init {
        scope.launch { events.collect(::take) }
        scope.launch {
            var wait = retryMillis
            while (true) {
                asks.receive()
                while (true) {
                    val ids = synchronized(lock) {
                        wanted.retainAll(followed.keys)
                        heard.clear()
                        wanted.take(MAX_IDS).also(wanted::removeAll)
                    }
                    if (ids.isEmpty() || !served()) break
                    val answer = try {
                        read(ids)
                    } catch (e: CancellationException) {
                        throw e
                    } catch (_: Exception) {
                        null
                    }
                    if (answer == null) {
                        synchronized(lock) { wanted += ids }
                        // A reconnect, or someone new to read, asks sooner.
                        withTimeoutOrNull(wait) { asks.receive() }
                        wait = (wait * 2).coerceAtMost(MAX_RETRY_MILLIS)
                        continue
                    }
                    wait = retryMillis
                    synchronized(lock) {
                        state.value += ids.associateWith { id ->
                            val now = answer[id] ?: PersonNow()
                            val held = state.value[id]
                            if (id in heard && held != null) now.copy(presence = held.presence) else now
                        }
                    }
                }
            }
        }
    }

    /** Keeps [userId] read and current until cancelled. */
    suspend fun follow(userId: String): Nothing {
        synchronized(lock) { followed[userId] = (followed[userId] ?: 0) + 1 }
        ask(listOf(userId))
        try {
            awaitCancellation()
        } finally {
            synchronized(lock) {
                val left = (followed[userId] ?: 1) - 1
                if (left > 0) followed[userId] = left else followed -= userId
            }
        }
    }

    private fun ask(ids: Collection<String>) {
        synchronized(lock) { wanted += ids }
        asks.trySend(Unit)
    }

    private fun take(event: AgentEvent) {
        when (event.type) {
            UPDATED -> {
                val id = event.data["userId"].str ?: return
                val presence = Presence.parse(event.data) ?: return
                synchronized(lock) {
                    heard += id
                    // Someone not read yet is read whole when a page follows them, or their read is out.
                    if (id in state.value || id in followed) state.value += id to (state.value[id] ?: PersonNow()).copy(presence = presence)
                }
            }
            "profile.updated" -> {
                val id = event.data["userId"].str ?: return
                if (synchronized(lock) { id in followed }) ask(listOf(id))
            }
            AgentEvent.HELLO -> {
                val hello = AgentHello.of(event)
                if (!hello.resumed || hello.gap) ask(synchronized(lock) { followed.keys.toList() })
            }
        }
    }

    companion object {
        const val UPDATED = "presence.updated"
        const val MAX_IDS = 100
        const val RETRY_MILLIS = 5_000L
        const val MAX_RETRY_MILLIS = 60_000L

        suspend fun read(client: AgentClient, ids: List<String>): Map<String, PersonNow> =
            parse(client.decode<JsonObject>("GET", "/v0/users?ids=" + ids.joinToString(",") { AgentClient.escape(it) }))

        /** `GET /v0/users`' answer: each user's presence and status. */
        fun parse(body: JsonObject): Map<String, PersonNow> = body["users"].arr.orEmpty().mapNotNull { user ->
            (user.obj?.get("id").str ?: return@mapNotNull null) to PersonNow.parse(user)
        }.toMap()
    }
}
