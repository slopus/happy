package com.slopus.happy.serverprojects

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
 * A Happy Cloud server's projects (prototype; happy-cluster `/v0/projects`,
 * the Projects contract): a cluster entity an agent creates, with a name and
 * an avatar, owned by the member the agent acts for. Unrelated to Happy
 * Agent's projects (a registered folder or repository: `projects/`,
 * [com.slopus.happy.agent.AgentCatalog.projects], [com.slopus.happy.agent.AgentFeedSection.Projects]),
 * whose names this code never reuses. Shown only on a Happy Cloud server whose
 * `GET /v0/config` `featureFlags` hold `projects`.
 */

/** The external flag that shows a server's projects, among `GET /v0/config`'s `featureFlags`. */
const val SERVER_PROJECTS_FEATURE_FLAG = "projects"

/** Whether [config] (`GET /v0/config`'s `config`) turns the server's projects on. */
fun serverProjectsOffered(config: JsonObject?): Boolean =
    config?.get("featureFlags").strings?.contains(SERVER_PROJECTS_FEATURE_FLAG) == true

/** One project of a Happy Cloud server, as `GET /v0/projects` sends it. [avatar] is the shared entity avatar, or null. */
@Immutable
data class ServerProject(
    val id: String,
    val name: String,
    val avatar: JsonObject? = null,
    val ownerUserId: String? = null,
    val creatorAgentId: String? = null,
    val createdAt: Long = 0,
    val updatedAt: Long = 0,
    val version: Long = 0,
) {
    /** What it wears: its photo, icon, art or emoji, read from `GET /v0/projects/:id/avatar`; null for its placeholder. */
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
        fun path(id: String) = "/v0/projects/${AgentClient.escape(id)}/avatar"

        /** One project of the wire; null for one without an ID. */
        fun of(element: JsonElement?): ServerProject? {
            val o = element.obj ?: return null
            val id = o["id"].str?.takeIf { it.isNotBlank() } ?: return null
            return ServerProject(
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

        fun list(element: JsonElement?): List<ServerProject> = element.arr.orEmpty().mapNotNull(::of)
    }
}

/** The server's `/v0/projects` routes: read only, as projects are made by agents. */
class ServerProjectsClient(private val client: AgentClient) {
    /** Every project, newest first. */
    suspend fun list(): List<ServerProject> = ServerProject.list(client.decode<JsonObject>("GET", "/v0/projects")["projects"])

    /** One project; null where the server has none by [id] (`404`). */
    suspend fun project(id: String): ServerProject? = try {
        ServerProject.of(client.decode<JsonObject>("GET", "/v0/projects/${AgentClient.escape(id)}")["project"])
    } catch (e: AgentApiException) {
        if (e.status == 404) null else throw e
    }
}

/**
 * A Happy Cloud server's projects, live: null while the server's config
 * doesn't turn them on ([serverProjectsOffered]), else the list as last read,
 * newest first. The list is kept on the phone ([kept], [keep]) so home draws it
 * offline; it is read again on every connect, on `config.updated`, and on
 * `projects.changed`, a hint that says only which project changed. A failed
 * read keeps what is shown.
 */
class ServerProjectsStore(
    private val read: suspend () -> List<ServerProject>,
    private val readOne: suspend (String) -> ServerProject?,
    events: SharedFlow<AgentEvent>,
    config: Flow<JsonObject?>,
    scope: CoroutineScope,
    kept: suspend () -> JsonObject?,
    private val keep: suspend (JsonObject) -> Unit,
) {
    private val projectsState = MutableStateFlow<List<ServerProject>?>(null)
    val projects: StateFlow<List<ServerProject>?> = projectsState.asStateFlow()

    /** Whether the server's config turns projects on; null until read on this run. */
    @Volatile private var offered: Boolean? = null
    private val lock = Mutex()

    init {
        scope.launch {
            // What was kept, until the first read: kept only while the server had them on.
            val list = kept()?.let { it[PROJECTS] as? JsonArray }?.let(ServerProject::list)
            lock.withLock { if (projectsState.value == null && offered != false) projectsState.value = list }
        }
        scope.launch {
            config.map { it?.let(::serverProjectsOffered) }.distinctUntilChanged().collect { on ->
                if (on == null) return@collect
                offered = on
                if (on) refresh() else lock.withLock {
                    projectsState.value = null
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
            projectsState.value = list
            keep(buildJsonObject { put(PROJECTS, JsonArray(list.map { it.toJson() })) })
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // Offline or refused: what was read last stays.
        }
    }

    /** The project [id] as the list has it, else read on its own (a link to one the list hasn't read yet); null where there is none. */
    suspend fun project(id: String): ServerProject? {
        projectsState.value?.firstOrNull { it.id == id }?.let { return it }
        return readOne(id)
    }

    companion object {
        /** The event that says a project was made or changed (`{ projectId }`). */
        const val CHANGED = "projects.changed"
        /** Where the list is kept beside the catalog. */
        const val RESOURCE = "server-projects"
        private const val PROJECTS = "projects"

        /** The names [projects] read as in a message's links, by ID. */
        fun names(projects: Flow<List<ServerProject>?>): Flow<Map<String, String>> =
            projects.map { list -> list.orEmpty().associate { it.id to it.name } }.distinctUntilChanged()
    }
}
