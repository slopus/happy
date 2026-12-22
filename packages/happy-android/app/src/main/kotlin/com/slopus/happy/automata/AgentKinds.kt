package com.slopus.happy.automata

import com.slopus.happy.chat.arr
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import com.slopus.happy.inbox.InboxEntry
import com.slopus.happy.inbox.InboxPlace
import com.slopus.happy.search.SearchHit
import com.slopus.happy.shares.ShareItem
import com.slopus.happy.shares.SharedEntry
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** Whose conversation an agent's is, for good: an agent never changes owners. */
sealed interface AgentKind {
    /** An automaton's own conversation, its root agent's. */
    data class Automaton(val id: String, val name: String) : AgentKind

    /** An automaton's own conversation or a subtask's under it, which isn't said: only its record, whose parent it names, can. */
    data class Within(val automatonId: String) : AgentKind
    data object Ordinary : AgentKind
}

/**
 * What the server has said of agents' kinds anywhere but in the automata's list and the catalog: a share, an inbox
 * entry or a search result that names an automaton, and the ordinary chats opened here once verified. Kept on the
 * phone, so a chat opened before is known for what it is offline ([AutomatonLookup]). The newest [MAX] are kept.
 */
class AgentKinds(
    private val kept: suspend () -> JsonObject? = { null },
    private val keep: suspend (JsonObject) -> Unit = {},
) {
    private val known = MutableStateFlow<Map<String, AgentKind>>(emptyMap())
    val state: StateFlow<Map<String, AgentKind>> = known.asStateFlow()
    private val changed = Channel<Unit>(Channel.CONFLATED)

    /** Restores what was kept, then keeps every change, until cancelled. */
    suspend fun follow() {
        val before = parse(kept())
        known.update { now -> bounded(now.entries.fold(before) { all, (agentId, kind) -> all.with(agentId, kind) }) }
        for (change in changed) keep(json(known.value))
    }

    fun note(kinds: Map<String, AgentKind>) {
        val before = known.value
        known.update { now -> bounded(kinds.entries.fold(now) { all, (agentId, kind) -> all.with(agentId, kind) }) }
        if (known.value != before) changed.trySend(Unit)
    }

    /** Said to be an automaton's, it is one, whatever was made of it before its list was up to date. */
    private fun Map<String, AgentKind>.with(agentId: String, kind: AgentKind): Map<String, AgentKind> {
        val have = this[agentId]
        if (have == kind || (have != null && kind is AgentKind.Within) || (have is AgentKind.Automaton && kind !is AgentKind.Automaton)) return this
        return this - agentId + (agentId to kind)
    }

    private fun bounded(all: Map<String, AgentKind>) =
        if (all.size <= MAX) all else all.entries.drop(all.size - MAX).associate { it.toPair() }

    companion object {
        /** What they are kept under, beside the connection's catalog. */
        const val RESOURCE = "agentKinds"
        const val MAX = 1_000

        fun ofShares(entries: List<SharedEntry>): Map<String, AgentKind> = buildMap {
            for (entry in entries) if (entry.item is ShareItem.Automaton && entry.agentId != null) put(entry.agentId, AgentKind.Automaton(entry.item.id, entry.title))
        }

        fun ofInbox(entries: List<InboxEntry>): Map<String, AgentKind> = buildMap {
            for (entry in entries) {
                val place = entry.place as? InboxPlace.Agent ?: continue
                // The server names the owner of the conversation's root agent, for a subtask's mention too.
                if (place.automatonId != null) put(place.agentId, AgentKind.Within(place.automatonId))
                else if (place.taskId != null || place.botId != null) put(place.agentId, AgentKind.Ordinary)
            }
        }

        fun ofSearch(hits: List<SearchHit>): Map<String, AgentKind> = buildMap {
            for (hit in hits) when (hit) {
                is SearchHit.Automaton -> hit.agentId?.let { put(it, AgentKind.Automaton(hit.automatonId, hit.name)) }
                is SearchHit.Task -> put(hit.agentId, AgentKind.Ordinary)
                is SearchHit.Bot -> hit.agentId?.let { put(it, AgentKind.Ordinary) }
                else -> Unit
            }
        }

        private fun parse(value: JsonObject?): Map<String, AgentKind> = buildMap {
            for (entry in value?.get("agents").arr.orEmpty()) {
                val o = entry.obj ?: continue
                val agentId = o["agentId"].str ?: continue
                put(agentId, o["automatonId"].str?.let { AgentKind.Automaton(it, o["name"].str.orEmpty()) } ?: o["within"].str?.let(AgentKind::Within) ?: AgentKind.Ordinary)
            }
        }

        private fun json(all: Map<String, AgentKind>) = buildJsonObject {
            put("agents", JsonArray(all.map { (agentId, kind) ->
                buildJsonObject {
                    put("agentId", agentId)
                    when (kind) {
                        is AgentKind.Automaton -> {
                            put("automatonId", kind.id)
                            put("name", kind.name)
                        }
                        is AgentKind.Within -> put("within", kind.automatonId)
                        AgentKind.Ordinary -> Unit
                    }
                }
            }))
        }
    }
}
