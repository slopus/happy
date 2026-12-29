package com.slopus.happy.quests

import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.agent.EntityIcon
import com.slopus.happy.agent.decode
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.long
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import com.slopus.happy.chat.strings
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/*
 * A Happy Cloud server's quests (prototype; happy-cluster `/v0/quests`,
 * docs/quests.md): a cluster entity an agent creates, with a name and
 * an avatar, owned by the member the agent acts for. Unrelated to Happy
 * Agent's projects (a registered folder or repository: `projects/`,
 * [com.slopus.happy.agent.AgentCatalog.projects], [com.slopus.happy.agent.AgentFeedSection.Projects]).
 * Shown only on a Happy Cloud server whose
 * `GET /v0/config` `featureFlags` hold `quests`.
 */

/** The external flag that shows a server's quests, among `GET /v0/config`'s `featureFlags`. */
const val QUESTS_FEATURE_FLAG = "quests"

/** Whether [config] (`GET /v0/config`'s `config`) turns the server's quests on. */
fun questsOffered(config: JsonObject?): Boolean =
    config?.get("featureFlags").strings?.contains(QUESTS_FEATURE_FLAG) == true

/** One quest of a Happy Cloud server, as `GET /v0/quests` sends it. [avatar] is the shared entity avatar, or null. */
@Immutable
data class Quest(
    val id: String,
    val name: String,
    val avatar: JsonObject? = null,
    val ownerUserId: String? = null,
    val creatorAgentId: String? = null,
    val createdAt: Long = 0,
    val updatedAt: Long = 0,
    val version: Long = 0,
) {
    /** What it wears: its photo, icon, art or emoji, read from `GET /v0/quests/:id/avatar`; null for its placeholder. */
    val icon: EntityIcon? get() = EntityIcon.of(path(id), avatar)

    fun toJson(): JsonObject = buildJsonObject {
        put("id", id)
        put("name", name)
        avatar?.let { put("avatar", it) }
        ownerUserId?.let { put("ownerUserId", it) }
        creatorAgentId?.let { put("creatorAgentId", it) }
        put("createdAt", createdAt)
        put("updatedAt", updatedAt)
        put("version", version)
    }

    companion object {
        fun path(id: String) = "/v0/quests/${AgentClient.escape(id)}/avatar"

        /** One quest of the wire; null for one without an ID. */
        fun of(element: JsonElement?): Quest? {
            val o = element.obj ?: return null
            val id = o["id"].str?.takeIf { it.isNotBlank() } ?: return null
            return Quest(
                id = id,
                name = o["name"].str.orEmpty(),
                avatar = o["avatar"].obj,
                ownerUserId = o["ownerUserId"].str,
                creatorAgentId = o["creatorAgentId"].str,
                createdAt = o["createdAt"].long ?: 0,
                updatedAt = o["updatedAt"].long ?: 0,
                version = o["version"].long ?: 0,
            )
        }

        fun list(element: JsonElement?): List<Quest> = element.arr.orEmpty().mapNotNull(::of)
    }
}

/** The server's `/v0/quests` routes: read only, as quests are made by agents. */
class QuestsClient(private val client: AgentClient) {
    /** Every quest, newest first. */
    suspend fun list(): List<Quest> = Quest.list(client.decode<JsonObject>("GET", "/v0/quests")["quests"])

    /** Renames the quest (`PATCH /v0/quests/:id`, its owner's): the quest as it now stands. */
    suspend fun rename(id: String, name: String): Quest? =
        Quest.of(client.decode<JsonObject>("PATCH", "/v0/quests/${AgentClient.escape(id)}", buildJsonObject { put("name", name) })["quest"])

    /**
     * Puts [change] (a photo, or a built-in icon, art or emoji) on the quest, or takes its avatar away with
     * null (`PUT`/`DELETE /v0/quests/:id/avatar`, its owner's): the quest as it now stands, where the answer says it.
     */
    suspend fun setAvatar(id: String, change: com.slopus.happy.agent.EntityAvatarChange?): Quest? {
        val answer = com.slopus.happy.agent.EntityAvatarChange.send(client, Quest.path(id), change)
        return runCatching { Quest.of((AgentClient.json.parseToJsonElement(answer.text) as? JsonObject)?.get("quest")) }.getOrNull()
    }

    /** One quest; null where the server has none by [id] (`404`). */
    suspend fun quest(id: String): Quest? = try {
        Quest.of(client.decode<JsonObject>("GET", "/v0/quests/${AgentClient.escape(id)}")["quest"])
    } catch (e: AgentApiException) {
        if (e.status == 404) null else throw e
    }
}

/**
 * A Happy Cloud server's quests, live: null while the server's config
 * doesn't turn them on ([questsOffered]), else the list as last read,
 * newest first. The list is kept on the phone ([kept], [keep]) so home draws it
 * offline; it is read again on every connect, on `config.updated`, and on
 * `quests.changed`, a hint that says only which quest changed. A failed
 * read keeps what is shown. [ordered] is the Quests section's order, the
 * person's own (Steve: "reorderable by client"), kept on this phone alone:
 * quests not in it yet first, newest first, then the saved order without
 * those that are gone.
 */
class QuestsStore(
    private val read: suspend () -> List<Quest>,
    private val readOne: suspend (String) -> Quest?,
    /** `PATCH /v0/quests/:id` and `PUT|DELETE …/avatar` ([QuestsClient]); each answers the quest as it stands, where it says. */
    private val renameOne: suspend (String, String) -> Quest?,
    private val avatarOne: suspend (String, com.slopus.happy.agent.EntityAvatarChange?) -> Quest?,
    /** The person reading: only a quest's owner renames it or changes its icon. */
    private val me: () -> String?,
    events: SharedFlow<AgentEvent>,
    config: Flow<JsonObject?>,
    private val scope: CoroutineScope,
    kept: suspend () -> JsonObject?,
    private val keep: suspend (JsonObject) -> Unit,
) {
    private val questsState = MutableStateFlow<List<Quest>?>(null)
    val quests: StateFlow<List<Quest>?> = questsState.asStateFlow()
    private val orderState = MutableStateFlow<List<String>>(emptyList())
    /** [quests] in the person's order for the Quests section; null while they are off. */
    val ordered: StateFlow<List<Quest>?> = combine(questsState, orderState) { list, order -> list?.let { inOrder(it, order) } }
        .stateIn(scope, SharingStarted.Eagerly, null)

    /** Whether the server's config turns quests on; null until read on this run. */
    @Volatile private var offered: Boolean? = null
    private val lock = Mutex()

    init {
        scope.launch {
            // What was kept, until the first read: kept only while the server had them on.
            val kept = kept()
            val list = kept?.let { it[QUESTS] as? JsonArray }?.let(Quest::list)
            lock.withLock {
                if (questsState.value == null && offered != false) questsState.value = list
                if (orderState.value.isEmpty()) orderState.value = kept?.get(ORDER).strings.orEmpty()
            }
        }
        scope.launch {
            config.map { it?.let(::questsOffered) }.distinctUntilChanged().collect { on ->
                if (on == null) return@collect
                offered = on
                if (on) refresh() else lock.withLock {
                    questsState.value = null
                    orderState.value = emptyList()
                    keep(JsonObject(emptyMap()))
                }
            }
        }
        scope.launch {
            events.collect { event ->
                if (offered == true && (event.type == AgentEvent.HELLO || event.type == CHANGED)) refresh()
            }
        }
    }

    /** Reads the list again; a failure keeps what is shown. */
    suspend fun refresh() = lock.withLock {
        try {
            val list = read()
            if (offered == false) return@withLock
            questsState.value = list
            keepAll()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // Offline or refused: what was read last stays.
        }
    }

    private suspend fun keepAll() {
        val list = questsState.value ?: return
        keep(buildJsonObject {
            put(QUESTS, JsonArray(list.map { it.toJson() }))
            put(ORDER, JsonArray(orderState.value.map(::JsonPrimitive)))
        })
    }

    /**
     * Moves [id] [by] places in the Quests section (-1 up, 1 down), as the
     * person orders it on this phone; the order is kept with the list. Gone
     * quests leave the saved order.
     */
    fun move(id: String, by: Int) {
        scope.launch {
            lock.withLock {
                val ids = inOrder(questsState.value ?: return@withLock, orderState.value).map { it.id }.toMutableList()
                val at = ids.indexOf(id)
                val to = at + by
                if (at < 0 || to !in ids.indices) return@withLock
                ids.add(to, ids.removeAt(at))
                orderState.value = ids
                keepAll()
            }
        }
    }

    /** Whether the person reading owns [id], and so may rename it and change its icon (the server refuses anyone else). */
    fun editable(id: String): Boolean {
        val owner = questsState.value?.firstOrNull { it.id == id }?.ownerUserId ?: return false
        return owner == me()
    }

    /** Renames [id]; the list takes the answer at once, and `quests.changed` reads it again. A refusal throws. */
    suspend fun rename(id: String, name: String) = took(renameOne(id, name.trim()))

    /** Changes [id]'s avatar, or takes it away with null; as [rename]. */
    suspend fun setAvatar(id: String, change: com.slopus.happy.agent.EntityAvatarChange?) = took(avatarOne(id, change))

    private suspend fun took(quest: Quest?) {
        if (quest == null) return refresh()
        lock.withLock {
            val list = questsState.value ?: return@withLock
            questsState.value = list.map { if (it.id == quest.id) quest else it }
            keepAll()
        }
    }

    /** The quest [id] as the list has it, else read on its own (a link to one the list hasn't read yet); null where there is none. */
    suspend fun quest(id: String): Quest? {
        questsState.value?.firstOrNull { it.id == id }?.let { return it }
        // One the list hasn't read yet (made a moment ago): the list is read again, so its tab and row show too.
        return readOne(id)?.also { if (questsState.value != null) scope.launch { refresh() } }
    }

    /** Reads the list again where [ids] (the sidebar's `quest:<id>` items) name a quest it doesn't hold yet. */
    fun want(ids: Collection<String>) {
        val held = questsState.value ?: return
        if (ids.any { id -> held.none { it.id == id } }) scope.launch { refresh() }
    }

    companion object {
        /** The event that says a quest was made or changed (`{ questId }`). */
        const val CHANGED = "quests.changed"
        /** Where the list is kept beside the catalog. */
        const val RESOURCE = "quests"
        private const val QUESTS = "quests"
        private const val ORDER = "order"

        /** [list] (newest first) in [order]: those it doesn't name yet first, as the server sends them, then the rest as ordered. */
        fun inOrder(list: List<Quest>, order: List<String>): List<Quest> {
            val known = order.toHashSet()
            val byId = list.associateBy { it.id }
            return list.filter { it.id !in known } + order.mapNotNull(byId::get)
        }

        /** The names [quests] read as in a message's links, by ID. */
        fun names(quests: Flow<List<Quest>?>): Flow<Map<String, String>> =
            quests.map { list -> list.orEmpty().associate { it.id to it.name } }.distinctUntilChanged()
    }
}
