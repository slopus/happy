package com.slopus.happy.shares

import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.bool
import com.slopus.happy.chat.isNullOrAbsent
import com.slopus.happy.chat.long
import com.slopus.happy.chat.obj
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
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** What can be shared with people on the server (`capabilities.shares`): a Space or an automaton, `<type>:<id>` on the wire. */
@Immutable
sealed interface ShareItem {
    val id: String
    val wire: String

    data class Space(override val id: String) : ShareItem {
        override val wire get() = "space:$id"
    }

    data class Automaton(override val id: String) : ShareItem {
        override val wire get() = "automaton:$id"
    }

    companion object {
        /** `space:<id>` or `automaton:<id>`; null for anything else. */
        fun parse(wire: String?): ShareItem? {
            val type = wire?.substringBefore(':', "") ?: return null
            val id = wire.substringAfter(':').takeIf { it.isNotEmpty() && ':' !in it } ?: return null
            return when (type) {
                "space" -> Space(id).takeIf { com.slopus.happy.spaces.Space.validId(id) }
                "automaton" -> Automaton(id)
                else -> null
            }
        }
    }
}

/**
 * One thing someone shared with the reader (`GET /v0/shares`): who shared it and when ([at], ms), their
 * [message], and whether the reader hasn't opened it since ([new]). An automaton's [agentId] is its
 * conversation, which is where it opens; [canShare] the reader may share it on.
 */
@Immutable
data class SharedEntry(
    val item: ShareItem,
    val title: String,
    val byUserId: String,
    val at: Long,
    val message: String? = null,
    val new: Boolean = false,
    val agentId: String? = null,
    val canShare: Boolean = false,
) {
    companion object {
        fun parse(element: JsonElement?): SharedEntry? {
            val o = element.obj ?: return null
            val item = ShareItem.parse(o["item"].str) ?: return null
            return SharedEntry(
                item = item,
                title = o["title"].str.orEmpty(),
                byUserId = o["byUserId"].str ?: return null,
                at = o["at"].long ?: return null,
                message = o["message"].str?.takeIf { it.isNotBlank() },
                new = o["new"].bool == true,
                agentId = o["agentId"].str,
                canShare = o["canShare"].bool == true,
            )
        }
    }
}

/**
 * An automaton the reader sees (`GET /v0/automata`): its conversation ([agentId]) is where it opens and is viewed.
 * [restricted]: its audience is named people (`users`), not everyone. [thumbhash]: it has a picture, at [picturePath].
 */
@Immutable
data class AutomatonInfo(
    val id: String,
    val name: String,
    val agentId: String?,
    val username: String? = null,
    val archived: Boolean = false,
    val canShare: Boolean = false,
    val restricted: Boolean = false,
    val thumbhash: String? = null,
    val status: AutomatonStatus? = null,
) {
    val picturePath: String? get() = thumbhash?.let { "/v0/automata/${AgentClient.escape(id)}/avatar" }

    companion object {
        fun parse(element: JsonElement?): AutomatonInfo? {
            val o = element.obj ?: return null
            return AutomatonInfo(
                id = o["id"].str ?: return null,
                name = o["name"].str.orEmpty(),
                agentId = o["agentId"].str,
                username = o["username"].str,
                archived = !o["archivedAt"].isNullOrAbsent,
                canShare = o["canShare"].bool == true,
                restricted = o["audience"].obj?.get("kind").str == "users",
                thumbhash = o["avatar"].obj?.get("thumbhash").str,
                status = AutomatonStatus.parse(o["status"]),
            )
        }
    }
}

/** Where an automaton stands, as an activity's state does: `ongoing`, `blocked`, `paused` or `completed`, the last with how it ended. */
enum class AutomatonState { Ongoing, Blocked, Paused, Completed }

/** How a completed automaton ended. */
enum class AutomatonOutcome { Success, Failure, Canceled }

/** An automaton's `status`: its state, [outcome] once completed, its [title], and the agent's own pill words ([label]); [updatedAt] in ms. */
@Immutable
data class AutomatonStatus(
    val state: AutomatonState,
    val outcome: AutomatonOutcome?,
    val title: String,
    val summary: String,
    val updatedAt: Long,
    val label: String? = null,
) {
    companion object {
        fun parse(element: JsonElement?): AutomatonStatus? {
            val o = element.obj ?: return null
            val state = when (o["state"].str) {
                "ongoing" -> AutomatonState.Ongoing
                "blocked" -> AutomatonState.Blocked
                "paused" -> AutomatonState.Paused
                "completed" -> AutomatonState.Completed
                else -> return null
            }
            val outcome = when (o["outcome"].str) {
                "success" -> AutomatonOutcome.Success
                "failure" -> AutomatonOutcome.Failure
                "canceled" -> AutomatonOutcome.Canceled
                else -> null
            }
            return AutomatonStatus(
                state = state,
                outcome = outcome,
                title = o["title"].str.orEmpty(),
                summary = o["summary"].str.orEmpty(),
                updatedAt = o["updatedAt"].long ?: return null,
                label = o["status"].obj?.get("label").str?.takeIf { it.isNotBlank() },
            )
        }
    }
}

/** Why `POST /v0/shares` didn't share: the server's 403, 404, 400 and 409, or anything else ([Failed]). */
enum class ShareRefusal { Forbidden, NotVisible, BadUsers, TooMany, Failed }

/** What a share came to: [Shared] with how many people, or [Refused] and why. */
@Immutable
sealed interface ShareOutcome {
    data class Shared(val userIds: List<String>, val granted: List<String>) : ShareOutcome
    data class Refused(val reason: ShareRefusal) : ShareOutcome
}

/** The shares routes, over [call] (a path's JSON answer). */
class SharesClient(private val call: suspend (method: String, path: String, body: JsonElement?) -> JsonObject) {
    suspend fun list(): List<SharedEntry> = call("GET", PATH, null)["shares"].arr.orEmpty().mapNotNull(SharedEntry::parse)

    /** Every automaton the reader sees, page by page. */
    suspend fun automata(): List<AutomatonInfo> {
        val out = ArrayList<AutomatonInfo>()
        var cursor: String? = null
        repeat(MAX_PAGES) {
            val answer = call("GET", "/v0/automata" + (cursor?.let { "?pageCursor=${AgentClient.escape(it)}" } ?: ""), null)
            answer["automata"].arr.orEmpty().mapNotNullTo(out, AutomatonInfo::parse)
            cursor = answer["nextPageCursor"].str ?: return out
        }
        return out
    }

    /** Shares [item] with [userIds] (1 to [MAX_PEOPLE]), with [message] where there is one. */
    suspend fun share(item: ShareItem, userIds: List<String>, message: String?, mutationId: String): ShareOutcome = try {
        val answer = call("POST", PATH, body(item, userIds, message, mutationId))
        ShareOutcome.Shared(
            answer["shared"].arr.orEmpty().mapNotNull { it.obj?.get("userId").str },
            answer["granted"].arr.orEmpty().mapNotNull { it.str },
        )
    } catch (e: CancellationException) {
        throw e
    } catch (e: AgentApiException) {
        ShareOutcome.Refused(refusal(e.status))
    } catch (_: Exception) {
        ShareOutcome.Refused(ShareRefusal.Failed)
    }

    suspend fun seen(item: ShareItem, mutationId: String) {
        call("POST", "$PATH/seen", buildJsonObject {
            put("item", item.wire)
            put("mutationId", mutationId)
        })
    }

    companion object {
        const val PATH = "/v0/shares"
        const val MAX_PEOPLE = 64
        const val MAX_MESSAGE = 500
        private const val MAX_PAGES = 20

        fun refusal(status: Int): ShareRefusal = when (status) {
            403 -> ShareRefusal.Forbidden
            404 -> ShareRefusal.NotVisible
            400 -> ShareRefusal.BadUsers
            409 -> ShareRefusal.TooMany
            else -> ShareRefusal.Failed
        }

        fun body(item: ShareItem, userIds: List<String>, message: String?, mutationId: String): JsonObject = buildJsonObject {
            put("item", item.wire)
            put("userIds", JsonArray(userIds.distinct().take(MAX_PEOPLE).map(::JsonPrimitive)))
            message?.trim()?.take(MAX_MESSAGE)?.takeIf { it.isNotEmpty() }?.let { put("message", it) }
            put("mutationId", mutationId)
        }
    }
}

/**
 * What was shared with the reader, and the automata they see, followed while the server has shares:
 * read on every connect, on `sidebar.updated` and on [refresh] (home coming back); the automata again
 * on any `automaton.*` event. An item opened here ([seen]) stops being new at once and stays so for
 * what any older read says, until it is shared again (a later [SharedEntry.at]).
 */
class SharesStore(
    private val client: SharesClient,
    private val events: SharedFlow<AgentEvent>,
    private val scope: CoroutineScope,
    private val newId: () -> String = AgentClient::newId,
    private val retryAfter: Long = 1_000,
) {
    @Immutable
    data class State(
        val entries: List<SharedEntry> = emptyList(),
        /** By the automaton's conversation. */
        val automata: Map<String, AutomatonInfo> = emptyMap(),
        /** Every automaton the reader sees, in the server's order, archived ones too; null until a read succeeded (no automata here). */
        val listed: List<AutomatonInfo>? = null,
    ) {
        fun entry(item: ShareItem): SharedEntry? = entries.firstOrNull { it.item == item }

        /** The automaton whose conversation [agentId] is; null for any other conversation. */
        fun automatonOf(agentId: String): AutomatonInfo? = automata[agentId]
    }

    private val stateFlow = MutableStateFlow(State())
    val state: StateFlow<State> = stateFlow.asStateFlow()

    /** What was opened here, and the share it was opened at. */
    private val seenAt = HashMap<String, Long>()
    private var read: List<SharedEntry> = emptyList()
    private val rereads = Channel<Unit>(Channel.CONFLATED)
    private val automataReads = Channel<Unit>(Channel.CONFLATED)

    /** Follows the shares until cancelled. */
    suspend fun follow() = coroutineScope {
        launch { for (ask in rereads) retrying { readShares() } }
        launch { for (ask in automataReads) retrying { readAutomata() } }
        events.onSubscription { emit(AgentEvent(null, AgentEvent.HELLO, JsonObject(emptyMap()))) }
            .filter { it.type == AgentEvent.HELLO || it.type == SIDEBAR_UPDATED || it.type.startsWith("shares.") || it.type.startsWith("automaton.") }
            .collect { event ->
                if (event.type == AgentEvent.HELLO || !event.type.startsWith("automaton.")) rereads.trySend(Unit)
                if (event.type == AgentEvent.HELLO || event.type.startsWith("automaton.")) automataReads.trySend(Unit)
            }
    }

    /** Reads the shares again: home came back. */
    fun refresh() {
        rereads.trySend(Unit)
    }

    /** [item] opened: no longer new here at once, and told to the server where it was new. */
    fun seen(item: ShareItem) {
        val entry = state.value.entry(item) ?: return
        synchronized(seenAt) {
            if ((seenAt[item.wire] ?: Long.MIN_VALUE) >= entry.at) return
            seenAt[item.wire] = entry.at
        }
        publish()
        if (!entry.new) return
        val mutationId = newId()
        scope.launch {
            repeat(TRIES) { attempt ->
                try {
                    client.seen(item, mutationId)
                    return@launch
                } catch (e: CancellationException) {
                    throw e
                } catch (e: AgentApiException) {
                    // Refused (gone, no longer visible): asking again won't change that.
                    if (e.status in 400..499) return@launch
                } catch (_: Exception) {
                }
                delay(retryAfter shl attempt)
            }
        }
    }

    private suspend fun retrying(block: suspend () -> Unit) {
        var tries = 0
        while (true) {
            try {
                block()
                return
            } catch (e: CancellationException) {
                throw e
            } catch (e: AgentApiException) {
                // An older server without the route: nothing to follow.
                if (e.status == 404 || e.status == 403) return
            } catch (_: Exception) {
            }
            delay(minOf(retryAfter shl minOf(tries++, 5), retryAfter * 30))
        }
    }

    private suspend fun readShares() {
        val entries = client.list().sortedByDescending { it.at }
        synchronized(seenAt) { read = entries }
        publish()
    }

    private suspend fun readAutomata() {
        val listed = client.automata()
        val automata = listed.filter { it.agentId != null }.associateBy { it.agentId!! }
        stateFlow.update { it.copy(automata = automata, listed = listed) }
    }

    private fun publish() {
        val entries = synchronized(seenAt) {
            read.map { entry -> if (entry.new && (seenAt[entry.item.wire] ?: Long.MIN_VALUE) >= entry.at) entry.copy(new = false) else entry }
        }
        stateFlow.update { it.copy(entries = entries) }
    }

    companion object {
        const val SIDEBAR_UPDATED = "sidebar.updated"
        private const val TRIES = 3
    }
}
