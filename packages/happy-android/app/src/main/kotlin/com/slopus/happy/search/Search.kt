package com.slopus.happy.search

import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.connection.AgentConnectionException
import kotlinx.serialization.KSerializer
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNames
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject

/**
 * One thing `POST /v0/search` found (happy-agent API.md, "Search" ›
 * Result types): its [key] (`<type>:<id>`, the same one the phone's own
 * search gives it), its 1-based [rank] in the daemon's whole list, and the
 * fields its row shows. Skills (`skill`) have no page on the phone, so
 * they are left out as types it doesn't know are. A document's, todo's or
 * calendar event's `surfaceId` is the artifact that holds it (the wire's
 * `artifactId`, which it repeats).
 */
@Immutable
@OptIn(ExperimentalSerializationApi::class)
sealed interface SearchHit {
    val key: String
    val rank: Int

    @Serializable
    data class VaultFile(
        override val key: String,
        override val rank: Int,
        /** `surfaceId` from a local daemon. */
        @JsonNames("surfaceId") val vaultId: String,
        val fileId: String,
        val name: String,
        val path: String = "",
        /** `file`, or `artifact` for a vault app. */
        val kind: String = "file",
        val match: String = "name",
        val innerPath: String? = null,
        val line: Int? = null,
        val snippet: String? = null,
    ) : SearchHit

    @Serializable
    data class VaultFolder(override val key: String, override val rank: Int, @JsonNames("surfaceId") val vaultId: String, val folderId: String, val name: String, val path: String = "", val match: String = "name") : SearchHit

    @Serializable
    data class Document(override val key: String, override val rank: Int, val surfaceId: String, val name: String, val match: String = "name", val line: Int? = null, val snippet: String? = null) : SearchHit

    @Serializable
    data class Todo(override val key: String, override val rank: Int, val surfaceId: String, val todoId: String, val text: String, val status: String = "active") : SearchHit

    @Serializable
    data class CalendarEvent(
        override val key: String,
        override val rank: Int,
        val surfaceId: String,
        val eventId: String,
        val title: String,
        val allDay: Boolean = false,
        val start: Long = 0,
        /** `name`, or `content` in its notes or location, with [snippet]. */
        val match: String = "name",
        val snippet: String? = null,
    ) : SearchHit

    /**
     * One message, found by its text: a person's (`user`) or an agent's (`agent`), in an agent's
     * conversation ([agentId]) or, where the server searches them, a channel or DM ([channelId]).
     */
    @Serializable
    data class Message(
        override val key: String,
        override val rank: Int,
        val agentId: String? = null,
        val messageId: String,
        val role: String = "agent",
        val snippet: String? = null,
        val createdAt: Long = 0,
        val workspaceId: String? = null,
        val projectId: String? = null,
        val channelId: String? = null,
        val authorUserId: String? = null,
    ) : SearchHit

    @Serializable
    data class Artifact(override val key: String, override val rank: Int, val artifactId: String, val title: String, val artifactType: String = "", val match: String = "name", val snippet: String? = null) : SearchHit

    @Serializable
    data class Space(
        override val key: String,
        override val rank: Int = 1,
        val spaceId: String,
        val title: String,
        val spaceType: String,
        val publishedVersion: Int?,
        val joined: Boolean,
    ) : SearchHit

    /** A local daemon's Surface. */
    @Serializable
    data class Surface(override val key: String, override val rank: Int, val surfaceId: String, val surfaceType: String = "", val name: String) : SearchHit

    /** A vault, on Happy Cloud (`vault`, or `surface` with its `vaultId` from a server that also answers older apps). */
    data class Vault(override val key: String, override val rank: Int, val vaultId: String, val name: String) : SearchHit {
        companion object {
            /** Null for one that says no vault: a Surface that was never one. */
            fun of(obj: JsonObject, rank: Int): Vault? {
                fun string(name: String) = (obj[name] as? JsonPrimitive)?.takeIf { it.isString }?.content?.takeIf { it.isNotBlank() }
                val id = string("vaultId") ?: return null
                return Vault("vault:$id", (obj["rank"] as? JsonPrimitive)?.content?.toIntOrNull() ?: rank, id, string("name").orEmpty())
            }
        }
    }

    /** A conversation: `chat`, `task`, `subtask` or `bot`; [workspaceId] and [projectId] where it is, null where it is in none. */
    @Serializable
    data class Agent(
        override val key: String,
        override val rank: Int,
        val agentId: String,
        val title: String = "",
        val kind: String = "chat",
        val archived: Boolean = false,
        val workspaceId: String? = null,
        val projectId: String? = null,
    ) : SearchHit

    /** A team member, found by name; their profile is on Happy Cloud servers only. Their picture is read apart ([com.slopus.happy.agent.TeamDirectory]). */
    @Serializable
    data class User(override val key: String, override val rank: Int, val userId: String, val name: String = "") : SearchHit

    /** A task the reader may read (`searchV2`): one they joined, left, or archived, or a draft of their own; it opens its conversation. */
    @Serializable
    data class Task(
        override val key: String,
        override val rank: Int,
        val taskId: String,
        val agentId: String,
        val title: String = "",
        val joined: Boolean = true,
        val left: Boolean = false,
        val archived: Boolean = false,
        val draft: Boolean = false,
    ) : SearchHit

    /** A bot the reader sees (`searchV2`), in their sidebar or not; [agentId] their conversation with it, null while they have none. */
    @Serializable
    data class Bot(override val key: String, override val rank: Int, val botId: String, val name: String = "", val username: String? = null, val archived: Boolean = false, val agentId: String? = null) : SearchHit

    /** An automaton the reader sees (`searchV2`), as a bot is found. */
    @Serializable
    data class Automaton(override val key: String, override val rank: Int, val automatonId: String, val name: String = "", val username: String? = null, val archived: Boolean = false, val agentId: String? = null) : SearchHit

    /** A channel or DM (`searchV2`, [kind] `channel` or `dm`): a public one the reader isn't in too; a DM's [name] is the others'. */
    @Serializable
    data class Channel(override val key: String, override val rank: Int, val channelId: String, val kind: String = "channel", val name: String = "", val joined: Boolean = true, val archived: Boolean = false) : SearchHit

    /**
     * One of the app's own pages, the places a New Tab's Go to offers: [pageId] one of [PAGE_IDS], [name] its English
     * name, which the phone says in the person's language. One this build doesn't know never reads.
     */
    @Serializable
    data class Page(override val key: String, override val rank: Int, val pageId: String, val name: String = "") : SearchHit

    @Serializable
    data class Project(override val key: String, override val rank: Int, val projectId: String, val name: String, val archived: Boolean = false) : SearchHit

    /**
     * A Happy Cloud server's quest (prototype), found by name: what a
     * cluster's `quest` result is (`id`, `name`, `avatar`, `ownerUserId`),
     * shown only while the server's `quests` flag is on. Keyed
     * `quest:<id>`, as the phone's own Quests rows are. Happy
     * Agent's own projects are [Project].
     */
    data class Quest(
        override val key: String,
        override val rank: Int,
        val questId: String,
        val name: String,
        val avatar: JsonObject? = null,
        val ownerUserId: String? = null,
    ) : SearchHit {
        val icon: com.slopus.happy.agent.EntityIcon? get() = com.slopus.happy.agent.EntityIcon.of(com.slopus.happy.quests.Quest.path(questId), avatar)

        companion object {
            /** A cluster's `quest` result, its [rank] its place in the list where it says none; null without an ID. */
            fun of(obj: JsonObject, rank: Int): Quest? {
                fun string(name: String) = (obj[name] as? JsonPrimitive)?.takeIf { it.isString }?.content
                val id = (string("id") ?: string("questId"))?.takeIf { it.isNotBlank() } ?: return null
                return Quest(
                    key = "quest:$id",
                    rank = (obj["rank"] as? JsonPrimitive)?.content?.toIntOrNull() ?: rank,
                    questId = id,
                    name = string("name").orEmpty(),
                    avatar = obj["avatar"] as? JsonObject,
                    ownerUserId = string("ownerUserId"),
                )
            }
        }
    }

    @Serializable
    data class Workspace(override val key: String, override val rank: Int, val workspaceId: String, val projectId: String? = null, val name: String, val archived: Boolean = false) : SearchHit

    companion object {
        /** The types in the daemon's provider order, which the phone's own search ranks in too. */
        val TYPES = listOf("page", "vault_file", "vault_folder", "document", "message", "todo", "calendar_event", "artifact", "space", "surface", "agent", "project", "workspace", "user")

        /** The types a server with `capabilities.searchV2` adds (happy-cluster's §4). */
        val V2_TYPES = listOf("task", "bot", "automaton", "channel")

        /** The pages a [Page] can be, in a New Tab's order. */
        val PAGE_IDS = listOf("spaces", "plugins", "automations", "widgets", "artifacts", "activity", "handbook", "memory", "files")

        /**
         * What [hit] fuses under: what it opens, so home's row for it and every result naming it are
         * one. A task, a bot or an automaton is its conversation (`agent:<agentId>`, as the phone's own
         * row is keyed); anything else is its own key.
         */
        fun fusionKey(hit: SearchHit): String = when (hit) {
            is Task -> "agent:${hit.agentId}"
            is Bot -> hit.agentId?.let { "agent:$it" } ?: hit.key
            is Automaton -> hit.agentId?.let { "agent:$it" } ?: hit.key
            else -> hit.key
        }

        /**
         * [value] as the hit its `type` names, any field this phone doesn't
         * know left out ([AgentClient.json] ignores them); null for a type
         * it doesn't know, or one that doesn't read.
         */
        fun parse(value: kotlinx.serialization.json.JsonElement, cloud: Boolean = false, rank: Int = 1): SearchHit? {
            val obj = value as? JsonObject ?: return null
            // A Happy Cloud server's own (prototype), never Happy Agent's `project`.
            if (cloud && (obj["type"] as? JsonPrimitive)?.content == "quest") return Quest.of(obj, rank)
            if (cloud && (obj["type"] as? JsonPrimitive)?.content.let { it == "surface" || it == "vault" }) return Vault.of(obj, rank)
            val serializer: KSerializer<out SearchHit> = when ((obj["type"] as? JsonPrimitive)?.content) {
                "vault_file" -> VaultFile.serializer()
                "vault_folder" -> VaultFolder.serializer()
                "document" -> Document.serializer()
                "message" -> Message.serializer()
                "todo" -> Todo.serializer()
                "calendar_event" -> CalendarEvent.serializer()
                "artifact" -> Artifact.serializer()
                "space" -> Space.serializer()
                "surface" -> Surface.serializer()
                "agent" -> Agent.serializer()
                "project" -> Project.serializer()
                "workspace" -> Workspace.serializer()
                "user" -> User.serializer()
                "task" -> Task.serializer()
                "bot" -> Bot.serializer()
                "automaton" -> Automaton.serializer()
                "channel" -> Channel.serializer()
                "page" -> Page.serializer()
                else -> return null
            }
            return try {
                val hit = AgentClient.json.decodeFromJsonElement(serializer, obj)
                // Happy Cloud's vaults have no apps: one that was is a file like any other.
                (if (cloud && hit is VaultFile) hit.copy(kind = "file") else hit).takeIf {
                    (it !is Space || (it.spaceType == "html" && com.slopus.happy.spaces.Space.validId(it.spaceId))) && (it !is Page || it.pageId in PAGE_IDS)
                }
            } catch (_: Exception) {
                null
            }
        }
    }
}

/** What the daemon found for [query]: [hits] in its fused order; [truncated] more matched; [partial] a provider was too slow. */
@Immutable
data class SearchAnswer(val query: String, val hits: List<SearchHit>, val truncated: Boolean = false, val partial: Boolean = false)

/** `POST /v0/search`, a daemon's half of search. */
class SearchClient(private val client: AgentClient) {
    /**
     * [query]'s results, at most [limit]; null where the daemon has no search (an older one's `404`).
     * With [v2] (`capabilities.searchV2`) every type is named, as the contract asks, so a task comes
     * as a `task` and not as its conversation; a narrowed [scope] names only its own. Without it no
     * type is, and what isn't the scope's is left out as it is shown.
     */
    suspend fun search(query: String, v2: Boolean = false, scope: SearchScope = SearchScope.Everything): SearchAnswer? {
        val q = query.trim().take(MAX_QUERY)
        if (q.isEmpty()) return SearchAnswer(q, emptyList())
        val response = try {
            // A query in the body, never in a URL; searching changes nothing.
            client.send("POST", "/v0/search", request(q, v2, scope, if (client.cloud) client.conversationFeatures.value.vaults else null))
        } catch (e: AgentApiException) {
            if (e.status == 404) return null
            throw e
        }
        val body = try {
            AgentClient.json.parseToJsonElement(response.text).jsonObject
        } catch (e: Exception) {
            throw AgentConnectionException(AgentConnectionException.Reason.InvalidResponse).initCause(e)
        }
        val hits = (body["results"] as? JsonArray).orEmpty().mapIndexedNotNull { index, value -> SearchHit.parse(value, client.cloud, index + 1) }
            // A Happy Cloud server that doesn't serve vaults to this app has nowhere to open one.
            .filterNot { client.cloud && !client.conversationFeatures.value.vaults && (it is SearchHit.Vault || it is SearchHit.VaultFile || it is SearchHit.VaultFolder) }
        fun flag(name: String) = (body[name] as? JsonPrimitive)?.content == "true"
        return SearchAnswer(q, hits, flag("truncated"), flag("partial"))
    }

    companion object {
        const val DEFAULT_LIMIT = 20

        /** What a narrowed scope asks for: desktop's limit, as one chat may answer with many of its messages. */
        const val SCOPE_LIMIT = 50
        const val MAX_QUERY = 256

        /** [vaults]: whether Happy Cloud serves them; null on a local daemon, whose vaults are Surfaces. */
        fun request(query: String, v2: Boolean, scope: SearchScope = SearchScope.Everything, vaults: Boolean? = null): JsonObject = JsonObject(buildMap {
            put("q", JsonPrimitive(query))
            put("limit", JsonPrimitive(if (scope == SearchScope.Everything) DEFAULT_LIMIT else SCOPE_LIMIT))
            if (v2) put("types", JsonArray(types(scope, vaults).map(::JsonPrimitive)))
        })

        private fun types(scope: SearchScope, vaults: Boolean?): List<String> = scope.types.mapNotNull { type ->
            when {
                vaults == null -> type
                type == "surface" -> "vault".takeIf { vaults }
                // Happy Cloud has quests where a computer has projects.
                type == "project" -> "quest"
                type == "vault_file" || type == "vault_folder" -> type.takeIf { vaults }
                else -> type
            }
        }
    }
}

/**
 * Search's fusion (API.md, "Search" › Fusing results; the
 * client package's `fuseSearchResults()`): Reciprocal Rank Fusion of
 * the daemon's list and the phone's own. A remote result scores
 * `1 / (k + rank)`, a local one `1 / (k + p)` at its 1-based position; a
 * key in both is one result scored as the remote term plus the local term,
 * carrying the remote fields. Highest score first; then by remote rank,
 * results the daemon didn't return last; then by local position.
 */
object SearchFusion {
    const val K = 60

    /** One fused result: what the daemon said of it, what the phone holds of it, or both. */
    data class Fused<R, L>(val key: String, val remote: R?, val local: L?)

    fun <R, L> fuse(
        remote: List<R>,
        local: List<L>,
        remoteKey: (R) -> String,
        remoteRank: (R) -> Int,
        localKey: (L) -> String,
        k: Int = K,
    ): List<Fused<R, L>> {
        class Entry(val key: String, var remote: R?, var rank: Int?, var local: L?, var position: Int?, var score: Double)
        val byKey = LinkedHashMap<String, Entry>()
        for (result in remote) {
            val key = remoteKey(result)
            if (key in byKey) continue
            val rank = remoteRank(result)
            byKey[key] = Entry(key, result, rank, null, null, 1.0 / (k + rank))
        }
        local.forEachIndexed { index, result ->
            val key = localKey(result)
            val position = index + 1
            val held = byKey[key]
            when {
                held == null -> byKey[key] = Entry(key, null, null, result, position, 1.0 / (k + position))
                held.position != null -> Unit
                else -> {
                    held.local = result
                    held.position = position
                    held.score = held.score + 1.0 / (k + position)
                }
            }
        }
        return byKey.values
            .sortedWith(
                compareByDescending<Entry> { it.score }
                    .thenBy { it.rank ?: Int.MAX_VALUE }
                    .thenBy { it.position ?: Int.MAX_VALUE },
            )
            .map { Fused(it.key, it.remote, it.local) }
    }
}
