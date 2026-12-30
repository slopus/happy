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
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** What people are added to by `POST /v0/shares`, as the wire names it. */
@Immutable
sealed interface PeopleItem {
    val wire: String

    /** A private document, by its task (`capabilities.privateDocumentShares`): those added read and write it and its conversation. */
    data class Document(val taskId: String) : PeopleItem {
        override val wire get() = "task:$taskId"
    }
}

/**
 * What can be shared with people on the server (`capabilities.shares`): a Space or an automaton, `<type>:<id>` on the
 * wire; a sidebar's tab folder too where health says `capabilities.sidebarFolderShares`.
 */
@Immutable
sealed interface ShareItem : PeopleItem {
    val id: String

    data class Space(override val id: String) : ShareItem {
        override val wire get() = "space:$id"
    }

    data class Automaton(override val id: String) : ShareItem {
        override val wire get() = "automaton:$id"
    }

    /** A tab folder of the new sidebar ([com.slopus.happy.sidebar.SidebarFolder]): shared, it stands on top of each one's recents. */
    data class Folder(override val id: String) : ShareItem {
        override val wire get() = com.slopus.happy.sidebar.SidebarItem.folder(id)
    }

    companion object {
        /** A tab folder's ID, as the server makes one. */
        private val FOLDER_ID = Regex("[a-z][a-z0-9]{1,95}")

        /** `space:<id>`, `automaton:<id>` or `folder:<id>`; null for anything else. */
        fun parse(wire: String?): ShareItem? {
            val type = wire?.substringBefore(':', "") ?: return null
            val id = wire.substringAfter(':').takeIf { it.isNotEmpty() && ':' !in it } ?: return null
            return when (type) {
                "space" -> Space(id).takeIf { com.slopus.happy.spaces.Space.validId(id) }
                "automaton" -> Automaton(id)
                "folder" -> Folder(id).takeIf { FOLDER_ID.matches(id) }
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
    /** Since when a person's message waits for its reply (`replyPending.since`, ms); null while none does. */
    val replyPendingSince: Long? = null,
    val version: String = "",
    /** Its picture, icon, art or emoji (`avatar`, every kind with `capabilities.entityAvatarsEverywhere`); null without one. */
    val icon: com.slopus.happy.agent.EntityIcon? = null,
    /** Whether the person may change its picture (`canEdit`); null where the server doesn't say. */
    val canEdit: Boolean? = null,
    /** Whether the person may change its name (`canRename`); null where the server doesn't say. */
    val canRename: Boolean? = null,
) {
    val picturePath: String? get() = thumbhash?.let { com.slopus.happy.agent.EntityIcon.automatonPath(id) }

    companion object {
        fun parse(element: JsonElement?): AutomatonInfo? {
            val o = element.obj ?: return null
            val id = o["id"].str ?: return null
            return AutomatonInfo(
                id = id,
                name = o["name"].str.orEmpty(),
                agentId = o["agentId"].str,
                username = o["username"].str,
                archived = !o["archivedAt"].isNullOrAbsent,
                canShare = o["canShare"].bool == true,
                restricted = o["audience"].obj?.get("kind").str == "users",
                thumbhash = o["avatar"].obj?.get("thumbhash").str,
                status = AutomatonStatus.parse(o["status"]),
                replyPendingSince = o["replyPending"].obj?.get("since").long,
                version = o["version"].str.orEmpty(),
                icon = com.slopus.happy.agent.EntityIcon.pictured(com.slopus.happy.agent.EntityIcon.automatonPath(id), o["avatar"]),
                canEdit = o["canEdit"].bool,
                canRename = o["canRename"].bool,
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

/**
 * Who has a folder or a private document (`GET /v0/shares/people`, `capabilities.sharePeople`): its [owner] (a folder's
 * maker) and the [people] it was shared with, in the server's order; whether the reader may add someone ([canShare]) and
 * take someone out ([canRemove], never of a folder, whose ID is its access).
 */
@Immutable
data class SharePeople(val owner: String?, val people: List<String>, val canShare: Boolean, val canRemove: Boolean) {
    /** Everyone who has it, the owner first, each once. */
    val everyone: List<String> get() = (listOfNotNull(owner) + people).distinct()

    fun without(userId: String) = copy(people = people - userId)

    companion object {
        fun parse(o: JsonObject): SharePeople = SharePeople(
            o["ownerUserId"].str,
            o["people"].arr.orEmpty().mapNotNull { it.obj?.get("userId").str },
            canShare = o["canShare"].bool == true,
            canRemove = o["canRemove"].bool == true,
        )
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
    suspend fun automata(): List<JsonObject> {
        val out = ArrayList<JsonObject>()
        var cursor: String? = null
        repeat(MAX_PAGES) {
            val answer = call("GET", "/v0/automata" + (cursor?.let { "?pageCursor=${AgentClient.escape(it)}" } ?: ""), null)
            answer["automata"].arr.orEmpty().mapNotNullTo(out) { it.obj }
            cursor = answer["nextPageCursor"].str ?: return out
        }
        return out
    }

    /** Shares [item] with [userIds] (1 to [MAX_PEOPLE]), with [message] where there is one. */
    suspend fun share(item: PeopleItem, userIds: List<String>, message: String?, mutationId: String): ShareOutcome = try {
        val answer = call("POST", PATH, body(item, userIds, message, mutationId))
        ShareOutcome.Shared(
            answer["shared"].arr.orEmpty().mapNotNull { it.obj?.get("userId").str },
            answer["granted"].arr.orEmpty().mapNotNull { it.str },
        )
    } catch (e: CancellationException) {
        throw e
    } catch (e: AgentApiException) {
        ShareOutcome.Refused(refusal(e.status, e.code))
    } catch (_: Exception) {
        ShareOutcome.Refused(ShareRefusal.Failed)
    }

    /** Who has [item]. Throws where it can't be read. */
    suspend fun people(item: PeopleItem): SharePeople = SharePeople.parse(call("GET", "$PEOPLE?item=${AgentClient.escape(item.wire)}", null))

    /** Takes [userId] out of a document: what they could open of it ends at once. Throws where it is refused. */
    suspend fun remove(item: PeopleItem.Document, userId: String, mutationId: String) {
        call("DELETE", PEOPLE, buildJsonObject {
            put("item", item.wire)
            put("userId", userId)
            put("mutationId", mutationId)
        })
    }

    suspend fun seen(item: ShareItem, mutationId: String) {
        call("POST", "$PATH/seen", buildJsonObject {
            put("item", item.wire)
            put("mutationId", mutationId)
        })
    }

    companion object {
        const val PATH = "/v0/shares"
        const val PEOPLE = "$PATH/people"
        const val MAX_PEOPLE = 64
        const val MAX_MESSAGE = 500
        private const val MAX_PAGES = 20

        fun refusal(status: Int, code: String? = null): ShareRefusal = when (status) {
            403 -> ShareRefusal.Forbidden
            404 -> ShareRefusal.NotVisible
            400 -> ShareRefusal.BadUsers
            // The document was made everyone's, or archived, since: nobody is too many.
            409 -> if (code == "not_private_document") ShareRefusal.Failed else ShareRefusal.TooMany
            else -> ShareRefusal.Failed
        }

        fun body(item: PeopleItem, userIds: List<String>, message: String?, mutationId: String): JsonObject = buildJsonObject {
            put("item", item.wire)
            put("userIds", JsonArray(userIds.distinct().take(MAX_PEOPLE).map(::JsonPrimitive)))
            message?.trim()?.take(MAX_MESSAGE)?.takeIf { it.isNotEmpty() }?.let { put("message", it) }
            put("mutationId", mutationId)
        }
    }
}

/**
 * What was shared with the reader, and the automata they see, followed while the server has shares:
 * read on every connect, on `sidebar.updated`, on `spaces.changed` and on [refresh] (home coming back); the automata again
 * on any `automaton.*` event but its canvas's, which the canvas on screen follows itself
 * ([com.slopus.happy.automata.AutomatonCanvasSource]). The automata are kept on the phone ([kept], [keep]), so
 * one is known for what it is before the server answers ([restore]). An item opened here ([seen]) stops being new at once and stays so for
 * what any older read says, until it is shared again (a later [SharedEntry.at]).
 */
class SharesStore(
    private val client: SharesClient,
    private val events: SharedFlow<AgentEvent>,
    private val scope: CoroutineScope,
    private val newId: () -> String = AgentClient::newId,
    private val retryAfter: Long = 1_000,
    private val kept: suspend () -> JsonObject? = { null },
    private val keep: suspend (JsonObject) -> Unit = {},
) {
    @Immutable
    data class State(
        val entries: List<SharedEntry> = emptyList(),
        /** By the automaton's conversation. */
        val automata: Map<String, AutomatonInfo> = emptyMap(),
        /**
         * Every automaton the reader sees, in the server's order, archived ones too: as last kept here, then as
         * read; null until either (no automata here).
         */
        val listed: List<AutomatonInfo>? = null,
        /**
         * The newest ask ([askAutomata]) the server has answered, if only that it has no automata: [automata] was all
         * of them when that was asked. 0 before any answer since the app started.
         */
        val automataAnswered: Int = 0,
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
    private val automataAsks = java.util.concurrent.atomic.AtomicInteger()

    /** Follows the shares until cancelled. */
    suspend fun follow() = coroutineScope {
        launch { for (ask in rereads) retrying { readShares() } }
        // Asked again meanwhile (a reconnect, the person's Retry), a failed read goes again at once.
        launch { for (ask in automataReads) retrying(refused = ::automataRefused, wait = { withTimeoutOrNull(it) { automataReads.receive() } }) { readAutomata() } }
        events.onSubscription { emit(AgentEvent(null, AgentEvent.HELLO, JsonObject(emptyMap()))) }
            .filter { it.type == AgentEvent.HELLO || it.type == SIDEBAR_UPDATED || it.type == SPACES_CHANGED || it.type.startsWith("shares.") || (it.type.startsWith("automaton.") && it.type != AUTOMATON_CANVAS) }
            .collect { event ->
                if (event.type == AgentEvent.HELLO || !event.type.startsWith("automaton.")) rereads.trySend(Unit)
                if (event.type == AgentEvent.HELLO || event.type.startsWith("automaton.")) askAutomata()
            }
    }

    /** Shows the automata as last kept on this phone, until they are read. */
    suspend fun restore() {
        val automata = kept()?.get("automata").arr?.mapNotNull(AutomatonInfo::parse) ?: return
        stateFlow.update { if (it.automataAnswered > 0) it else it.copy(automata = byAgent(automata), listed = automata) }
    }

    /** Reads the automata again; the ask's number, which [State.automataAnswered] reaches once a read begun since is in. */
    fun askAutomata(): Int = automataAsks.incrementAndGet().also { automataReads.trySend(Unit) }

    /** Reads the shares again: home came back. */
    fun refresh() {
        rereads.trySend(Unit)
    }

    /** Shares [item] with [userIds], with [message] where there is one; what was shared is read again. */
    suspend fun share(item: PeopleItem, userIds: List<String>, message: String? = null): ShareOutcome =
        client.share(item, userIds, message, newId()).also { if (it is ShareOutcome.Shared) refresh() }

    /** Who has [item] ([SharesClient.people]). */
    suspend fun people(item: PeopleItem): SharePeople = client.people(item)

    /** Takes [userId] out of a document ([SharesClient.remove]). */
    suspend fun remove(item: PeopleItem.Document, userId: String) = client.remove(item, userId, newId())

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

    private suspend fun retrying(refused: suspend () -> Unit = {}, wait: suspend (Long) -> Unit = { delay(it) }, block: suspend () -> Unit) {
        var tries = 0
        while (true) {
            try {
                block()
                return
            } catch (e: CancellationException) {
                throw e
            } catch (e: AgentApiException) {
                // An older server without the route: nothing to follow.
                if (e.status == 404 || e.status == 403) return refused()
            } catch (_: Exception) {
            }
            wait(minOf(retryAfter shl minOf(tries++, 5), retryAfter * 30))
        }
    }

    private suspend fun readShares() {
        val entries = client.list().sortedByDescending { it.at }
        synchronized(seenAt) { read = entries }
        publish()
    }

    private suspend fun readAutomata() {
        val ask = automataAsks.get()
        val read = client.automata()
        val listed = read.mapNotNull(AutomatonInfo::parse)
        stateFlow.update { it.copy(automata = byAgent(listed), listed = listed, automataAnswered = ask) }
        keep(JsonObject(mapOf("automata" to JsonArray(read))))
    }

    private suspend fun automataRefused() {
        val ask = automataAsks.get()
        stateFlow.update { it.copy(automata = emptyMap(), listed = null, automataAnswered = ask) }
        keep(JsonObject(emptyMap()))
    }

    private fun byAgent(automata: List<AutomatonInfo>) = automata.filter { it.agentId != null }.associateBy { it.agentId!! }

    private fun publish() {
        val entries = synchronized(seenAt) {
            read.map { entry -> if (entry.new && (seenAt[entry.item.wire] ?: Long.MIN_VALUE) >= entry.at) entry.copy(new = false) else entry }
        }
        stateFlow.update { it.copy(entries = entries) }
    }

    companion object {
        const val SIDEBAR_UPDATED = "sidebar.updated"
        /** A Space changed: a shared one may be called something else now. */
        const val SPACES_CHANGED = "spaces.changed"
        /** An automaton's canvas changed: nothing the list says. */
        const val AUTOMATON_CANVAS = "automaton.canvas"
        /** What the automata are kept under, beside the connection's catalog. */
        const val AUTOMATA_RESOURCE = "automata"
        private const val TRIES = 3
    }
}
