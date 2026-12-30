package com.slopus.happy.quests

import androidx.compose.runtime.Immutable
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
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/*
 * A Happy Cloud server's quests (prototype; happy-cluster `/v0/quests`,
 * docs/quests.md): tasks whose content is a quest
 * ([com.slopus.happy.content.ContentKind.Quest]), so its name, picture, owner,
 * chat and tab are its task's and nothing of it is changed here. This is the
 * list of them the Quests page shows. Unrelated to Happy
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

/**
 * One quest of a Happy Cloud server, as `GET /v0/quests` sends it, joined or
 * not: its [id] is its task's agent's. [avatar] is the shared entity avatar,
 * or null. [taskId] is null from a server whose quests were no tasks yet:
 * such a one is listed and opens nothing.
 */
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
    val taskId: String? = null,
) {
    /** What it wears: its task's photo, icon, art or emoji (`GET /v0/tasks/:id/avatar`); null for its placeholder. */
    val icon: EntityIcon? get() = taskId?.let { EntityIcon.of(EntityIcon.taskPath(it), avatar) }

    fun toJson(): JsonObject = buildJsonObject {
        put("id", id)
        put("name", name)
        avatar?.let { put("avatar", it) }
        ownerUserId?.let { put("ownerUserId", it) }
        creatorAgentId?.let { put("creatorAgentId", it) }
        put("createdAt", createdAt)
        put("updatedAt", updatedAt)
        put("version", version)
        taskId?.let { put("taskId", it) }
    }

    companion object {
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
                taskId = o["taskId"].str?.takeIf { it.isNotBlank() },
            )
        }

        fun list(element: JsonElement?): List<Quest> = element.arr.orEmpty().mapNotNull(::of)
    }
}

/** The server's `GET /v0/quests`; everything else about one is its task's. */
class QuestsClient(private val client: AgentClient) {
    /** Those the person may read, newest first. */
    suspend fun list(): List<Quest> = Quest.list(client.decode<JsonObject>("GET", "/v0/quests")["quests"])
}

/**
 * A Happy Cloud server's quests, live: null while the server's config
 * doesn't turn them on ([questsOffered]), else the list as last read,
 * newest first. The list is kept on the phone ([kept], [keep]) so home draws it
 * offline; it is read again on every connect, on `config.updated`, and on
 * `quests.changed`, a hint that says only which quest changed. A failed
 * read keeps what is shown, and with nothing to show the page says so ([failed]).
 */
class QuestsStore(
    private val read: suspend () -> List<Quest>,
    events: SharedFlow<AgentEvent>,
    config: Flow<JsonObject?>,
    private val scope: CoroutineScope,
    kept: suspend () -> JsonObject?,
    private val keep: suspend (JsonObject) -> Unit,
) {
    private val questsState = MutableStateFlow<List<Quest>?>(null)
    val quests: StateFlow<List<Quest>?> = questsState.asStateFlow()
    private val shownState = MutableStateFlow<Boolean?>(null)
    /**
     * Whether the server shows its quests, so their page and its entries stand: what its config
     * says, and until that is read on this run, true where a list was kept; null until known.
     */
    val shown: StateFlow<Boolean?> = shownState.asStateFlow()
    private val failedState = MutableStateFlow(false)
    /** The last read failed; the page says so where it has no list ([refresh] is its Retry). */
    val failed: StateFlow<Boolean> = failedState.asStateFlow()

    /** Whether the server's config turns quests on; null until read on this run. */
    @Volatile private var offered: Boolean? = null
    private val lock = Mutex()

    init {
        scope.launch {
            // What was kept, until the first read: kept only while the server had them on.
            // An older build kept the person's order beside it, which nothing reads now.
            val list = kept()?.let { it[QUESTS] as? JsonArray }?.let(Quest::list)
            lock.withLock {
                if (list != null && offered != false) {
                    if (questsState.value == null) questsState.value = list
                    shownState.value = true
                }
            }
        }
        scope.launch {
            config.map { it?.let(::questsOffered) }.distinctUntilChanged().collect { on ->
                if (on == null) return@collect
                offered = on
                shownState.value = on
                if (on) refresh() else lock.withLock {
                    questsState.value = null
                    failedState.value = false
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
        failedState.value = false
        try {
            val list = read()
            if (offered == false) return@withLock
            questsState.value = list
            keepAll()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // Offline or refused: what was read last stays.
            failedState.value = offered != false
        }
    }

    private suspend fun keepAll() {
        val list = questsState.value ?: return
        keep(buildJsonObject { put(QUESTS, JsonArray(list.map { it.toJson() })) })
    }

    companion object {
        /** The event that says a quest was made or changed (`{ questId }`), or that the list may have (`{}`). */
        const val CHANGED = "quests.changed"
        /** Where the list is kept beside the catalog. */
        const val RESOURCE = "quests"
        private const val QUESTS = "quests"

        /** The names [quests] read as in a message's links, by ID; one with no task opens nothing, so its link is none. */
        fun names(quests: Flow<List<Quest>?>): Flow<Map<String, String>> =
            quests.map { list -> list.orEmpty().filter { it.taskId != null }.associate { it.id to it.name } }.distinctUntilChanged()
    }
}
