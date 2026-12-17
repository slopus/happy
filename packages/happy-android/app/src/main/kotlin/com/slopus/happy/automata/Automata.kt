package com.slopus.happy.automata

import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.agent.decode
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.long
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject

/*
 * Automata on a Happy Cloud server (happy-cluster API.md, "Automata"): an
 * identity like a bot whose chat is its root agent's own conversation, shown
 * with people's messages, its `automaton_reply` calls and its `gen_ui` cards
 * alone ([com.slopus.happy.conversation.TranscriptDisplay.AutomatonReplies]),
 * and beside it a canvas its agent lays out ([AutomatonCanvas]). iOS's
 * `AutomataWire`, `AutomataLibrary`.
 */

/** Where an automaton stands, as its agent last wrote it: an activity's states, outcomes and pill words. */
@Immutable
data class AutomatonStatus(
    /** `ongoing`, `paused`, `blocked` or `completed`. */
    val state: String,
    /** `success`, `failure` or `canceled`; null unless completed. */
    val outcome: String? = null,
    val title: String = "",
    val summary: String = "",
    /** The agent's own words and glyph for the pill. */
    val label: String? = null,
    val icon: String? = null,
    val updatedAt: Long = 0,
) {
    companion object {
        fun parse(value: JsonElement?): AutomatonStatus? {
            val o = value.obj ?: return null
            val state = o["state"].str ?: return null
            val pill = o["status"].obj
            return AutomatonStatus(
                state, o["outcome"].str, o["title"].str.orEmpty(), o["summary"].str.orEmpty(),
                pill?.get("label").str, pill?.get("icon").str, o["updatedAt"].long ?: 0,
            )
        }
    }
}

@Immutable
data class Automaton(
    val id: String,
    val name: String,
    val username: String = "",
    /** Its root agent, whose conversation is its chat. */
    val agentId: String,
    val status: AutomatonStatus,
    /** Its picture's ThumbHash (or digest), which tells its versions apart; null while it has none. */
    val avatar: String? = null,
    val hasAvatar: Boolean = avatar != null,
    /** Its picture's ThumbHash alone, drawn while the picture loads. */
    val avatarThumbhash: String? = null,
    /** Since when a person's message waits for its reply (ms); null while nothing waits, or on a server that doesn't say. */
    val replyPendingSince: Long? = null,
    val version: String = "",
    val createdAt: Long = 0,
    val archivedAt: Long? = null,
) {
    val archived: Boolean get() = archivedAt != null

    /** Its picture's route (`GET /v0/automata/{id}/avatar`). */
    val avatarPath: String get() = "${AutomataPaths.automaton(id)}/avatar"

    /** [avatarPath] while it has a picture; null draws its placeholder. */
    val picture: String? get() = avatarPath.takeIf { hasAvatar }

    companion object {
        fun parse(value: JsonElement?): Automaton? {
            val o = value.obj ?: return null
            val id = o["id"].str ?: return null
            val avatar = o["avatar"].obj
            return Automaton(
                id = id,
                name = o["name"].str ?: return null,
                username = o["username"].str.orEmpty(),
                agentId = o["agentId"].str ?: return null,
                status = AutomatonStatus.parse(o["status"]) ?: return null,
                avatar = avatar?.let { it["thumbhash"].str ?: it["digest"].str ?: "" },
                hasAvatar = avatar != null,
                avatarThumbhash = avatar?.get("thumbhash").str,
                replyPendingSince = o["replyPending"].obj?.get("since").long,
                version = o["version"].str.orEmpty(),
                createdAt = o["createdAt"].long ?: 0,
                archivedAt = o["archivedAt"].long,
            )
        }
    }
}

/** The server's automata as home lists them; [available] null until the server has said whether it has them. */
@Immutable
data class AutomataList(
    val available: Boolean? = null,
    /** Every one, archived ones too, oldest first. */
    val automata: List<Automaton> = emptyList(),
    val loaded: Boolean = false,
) {
    /** The ones home lists. */
    val live: List<Automaton> get() = automata.filter { !it.archived }

    operator fun get(id: String): Automaton? = automata.firstOrNull { it.id == id }

    fun byAgent(agentId: String): Automaton? = automata.firstOrNull { it.agentId == agentId }
}

object AutomataPaths {
    const val ROOT = "/v0/automata"
    fun automaton(id: String) = "$ROOT/${AgentClient.escape(id)}"
    fun canvas(id: String) = "${automaton(id)}/canvas"
    fun widget(id: String, widgetId: String) = "${canvas(id)}/widgets/${AgentClient.escape(widgetId)}"
    fun media(id: String, widgetId: String, index: Int) = "${widget(id, widgetId)}/media/$index"
    fun html(id: String, widgetId: String) = "${widget(id, widgetId)}/html"
    fun file(id: String, widgetId: String) = "${widget(id, widgetId)}/file"
    fun form(id: String, widgetId: String) = "${widget(id, widgetId)}/form"
    fun activity(activityId: String) = "/v0/activities/${AgentClient.escape(activityId)}"
    fun activityMedia(activityId: String, index: Int) = "${activity(activityId)}/media/$index"
}

/** What automata read on the server; a fixture stands in for it. */
interface AutomataBackend {
    /** Every automaton; null on a server without them (`404`, `405`, `501`). */
    suspend fun automata(): List<Automaton>?
    suspend fun automaton(id: String): Automaton?
    suspend fun canvas(automatonId: String): CanvasSnapshot?
    /** One widget whole: a `genui` widget's render, a `markdown` one's text. */
    suspend fun widget(automatonId: String, widgetId: String): CanvasWidget?
    /** Answers a `genui` widget's form; the status and body as the server answered. */
    suspend fun submitForm(automatonId: String, widgetId: String, body: JsonObject): Pair<Int, JsonElement?>
    suspend fun html(automatonId: String, widgetId: String): String
    suspend fun file(automatonId: String, widgetId: String): ByteArray
    suspend fun media(automatonId: String, widgetId: String, index: Int): ByteArray
    /** An activity of the automaton's tree, which an `activity` widget shows. */
    suspend fun activity(activityId: String): JsonObject?
    suspend fun activityMedia(activityId: String, index: Int): ByteArray
}

class ClusterAutomata(private val client: AgentClient) : AutomataBackend {
    override suspend fun automata(): List<Automaton>? = try {
        client.decode<JsonObject>("GET", AutomataPaths.ROOT)["automata"].arr.orEmpty().mapNotNull(Automaton::parse)
    } catch (e: AgentApiException) {
        if (e.status == 404 || e.status == 405 || e.status == 501) null else throw e
    }

    override suspend fun automaton(id: String): Automaton? = try {
        Automaton.parse(client.decode<JsonObject>("GET", AutomataPaths.automaton(id))["automaton"])
    } catch (e: AgentApiException) {
        if (e.status == 404) null else throw e
    }

    override suspend fun canvas(automatonId: String): CanvasSnapshot? = try {
        CanvasSnapshot.parse(client.decode<JsonObject>("GET", AutomataPaths.canvas(automatonId)))
    } catch (e: AgentApiException) {
        if (e.status == 404) null else throw e
    }

    override suspend fun widget(automatonId: String, widgetId: String): CanvasWidget? = try {
        CanvasWidget.parse(client.decode<JsonObject>("GET", AutomataPaths.widget(automatonId, widgetId))["widget"])
    } catch (e: AgentApiException) {
        if (e.status == 404) null else throw e
    }

    override suspend fun submitForm(automatonId: String, widgetId: String, body: JsonObject): Pair<Int, JsonElement?> = try {
        val answer = client.send("POST", AutomataPaths.form(automatonId, widgetId), body)
        answer.status to runCatching { AgentClient.json.parseToJsonElement(answer.text) }.getOrNull()
    } catch (e: AgentApiException) {
        e.status to e.body
    }

    override suspend fun html(automatonId: String, widgetId: String): String =
        client.send("GET", AutomataPaths.html(automatonId, widgetId), category = com.slopus.happy.connection.RequestCategory.File).text

    override suspend fun file(automatonId: String, widgetId: String): ByteArray =
        client.send("GET", AutomataPaths.file(automatonId, widgetId), category = com.slopus.happy.connection.RequestCategory.File).body

    override suspend fun media(automatonId: String, widgetId: String, index: Int): ByteArray =
        client.send("GET", AutomataPaths.media(automatonId, widgetId, index), category = com.slopus.happy.connection.RequestCategory.File).body

    override suspend fun activity(activityId: String): JsonObject? = try {
        client.decode<JsonObject>("GET", AutomataPaths.activity(activityId)).let { it["activity"].obj ?: it }
    } catch (e: AgentApiException) {
        if (e.status == 404) null else throw e
    }

    override suspend fun activityMedia(activityId: String, index: Int): ByteArray =
        client.send("GET", AutomataPaths.activityMedia(activityId, index), category = com.slopus.happy.connection.RequestCategory.File).body
}

/**
 * One server's automata, followed for as long as the session is: read on
 * every connect (its `hello`), then kept current by `automaton.*` events.
 * An event that names one not held, or a change it can't lay over, reads
 * that one again. `automaton.canvas` goes to the canvases held open
 * ([canvas]).
 */
class AutomataSource(
    internal val backend: AutomataBackend,
    events: SharedFlow<AgentEvent>?,
    internal val scope: CoroutineScope,
) {
    private val state = MutableStateFlow(AutomataList())
    val list: StateFlow<AutomataList> = state.asStateFlow()

    private val asks = Channel<Unit>(Channel.CONFLATED)
    private val canvases = HashMap<String, AutomatonCanvasSource>()
    @Volatile private var generation = 0L

    init {
        if (events != null) scope.launch(start = CoroutineStart.UNDISPATCHED) { events.collect(::receive) }
        scope.launch { for (ask in asks) read() }
    }

    fun refresh() {
        asks.trySend(Unit)
    }

    /** One automaton's canvas, followed while a screen holds it. */
    @Synchronized
    fun canvas(automatonId: String): AutomatonCanvasSource =
        canvases.getOrPut(automatonId) { AutomatonCanvasSource(automatonId, backend, scope) }

    private suspend fun read() {
        val started = generation
        val answer = try {
            backend.automata()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // Offline or refused: what showed stays.
            if (!state.value.loaded) state.update { it.copy(loaded = true) }
            return
        }
        // A change that came while this was read is newer than it: read again rather than undo it.
        if (started != generation) return refresh()
        state.value = if (answer == null) AutomataList(available = false, loaded = true) else AutomataList(true, answer, true)
    }

    private fun receive(event: AgentEvent) {
        if (event.type == AgentEvent.HELLO) {
            generation++
            refresh()
            synchronized(this) { canvases.values.toList() }.forEach { it.refresh() }
            return
        }
        if (event.type.startsWith("activity.")) {
            synchronized(this) { canvases.values.toList() }.forEach { it.activityChanged(event) }
            return
        }
        if (!event.type.startsWith(PREFIX)) return
        if (event.type == CANVAS) {
            val change = CanvasChange.parse(event.data) ?: return
            synchronized(this) { canvases[change.automatonId] }?.receive(change)
            return
        }
        val (next, again) = reduce(state.value.automata, event.type, event.data)
        if (next != null) {
            generation++
            state.update { it.copy(automata = next, available = true, loaded = true) }
        }
        if (again != null) scope.launch { readOne(again) }
    }

    private suspend fun readOne(id: String) {
        val one = try { backend.automaton(id) } catch (e: CancellationException) { throw e } catch (_: Exception) { null } ?: return
        generation++
        state.update { list ->
            val at = list.automata.indexOfFirst { it.id == one.id }
            list.copy(automata = if (at < 0) list.automata + one else list.automata.toMutableList().also { it[at] = one })
        }
    }

    /** A fixture's list, shown as if read. */
    internal fun seed(automata: List<Automaton>) {
        generation++
        state.value = AutomataList(true, automata, true)
    }

    companion object {
        const val PREFIX = "automaton."
        const val CANVAS = "automaton.canvas"

        /**
         * [automata] after one event: the list as it now is (null for no
         * change), and one to read again where the event says too little.
         */
        fun reduce(automata: List<Automaton>, type: String, data: JsonObject): Pair<List<Automaton>?, String?> {
            val list = automata.toMutableList()
            fun at(id: String) = list.indexOfFirst { it.id == id }
            when (type) {
                "automaton.created" -> {
                    val one = Automaton.parse(data["automaton"]) ?: return null to null
                    val i = at(one.id)
                    if (i < 0) list += one else list[i] = one
                    return list to null
                }
                "automaton.archived", "automaton.unarchived" -> {
                    val id = data["automatonId"].str ?: return null to null
                    val i = at(id).takeIf { it >= 0 } ?: return null to id
                    list[i] = list[i].copy(archivedAt = if (type == "automaton.archived") data["archivedAt"].long ?: System.currentTimeMillis() else null)
                    return list to null
                }
                "automaton.status" -> {
                    val id = data["automatonId"].str ?: return null to null
                    val i = at(id).takeIf { it >= 0 } ?: return null to id
                    val status = AutomatonStatus.parse(data["changes"].obj?.get("status")) ?: return null to id
                    list[i] = list[i].copy(status = status, version = data["version"].str ?: list[i].version)
                    return list to null
                }
                "automaton.updated" -> {
                    val id = data["automatonId"].str ?: return null to null
                    val i = at(id).takeIf { it >= 0 } ?: return null to id
                    val changes = data["changes"].obj ?: return null to id
                    var one = list[i]
                    var again: String? = null
                    changes["name"].str?.let { one = one.copy(name = it) }
                    if ("replyPending" in changes) one = one.copy(replyPendingSince = changes["replyPending"].obj?.get("since").long)
                    if ("archivedAt" in changes) one = one.copy(archivedAt = changes["archivedAt"].long)
                    if ("avatar" in changes) {
                        val avatar = changes["avatar"]
                        one = when {
                            avatar == null || avatar is JsonNull -> one.copy(avatar = null, hasAvatar = false, avatarThumbhash = null)
                            avatar.obj != null -> one.copy(avatar = avatar.obj!!["thumbhash"].str ?: avatar.obj!!["digest"].str ?: "", hasAvatar = true, avatarThumbhash = avatar.obj!!["thumbhash"].str)
                            else -> one.also { again = id }
                        }
                    }
                    one = one.copy(version = data["version"].str ?: one.version)
                    list[i] = one
                    return list to again
                }
            }
            return null to null
        }
    }
}
