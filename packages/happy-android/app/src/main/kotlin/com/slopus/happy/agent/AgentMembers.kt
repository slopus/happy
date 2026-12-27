package com.slopus.happy.agent

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject

/**
 * Someone on a Happy Cloud server (`GET /v0/members`): [teams] the custom
 * teams they are directly in and [owner] their owner flag (docs/teams.md);
 * [name] null until they give one. [role] is the field a server from before
 * teams sends alone (`owner`, `member` or a custom role's id), kept by newer
 * ones for compatibility.
 */
@Serializable
data class TeamMember(
    val accountId: String,
    val userId: String? = null,
    val name: String? = null,
    val role: String? = null,
    val joinedAt: String? = null,
    val teams: List<String>? = null,
    val owner: Boolean? = null,
) {
    /** Whether they own the server: the flag, or before teams the owner role. */
    val isOwner: Boolean get() = owner ?: (role == "owner")
}

/**
 * One of the server's teams (`GET /v0/teams`): the derived `owners` and
 * `members`, or one its people made. [people] are the accounts directly in
 * a custom team (the owners for `owners`, null for `members`), [teams] the
 * teams directly inside it, [memberCount] everyone in it, nested ones
 * included; [version] goes in `If-Match` when it is renamed or deleted.
 */
@Serializable
data class ServerTeam(
    val id: String,
    val name: String,
    val kind: String = CUSTOM,
    val description: String = "",
    val color: String = "gray",
    val image: TeamImage? = null,
    /** What being directly in it holds; `owners` hold everything whatever it lists. */
    val permissions: List<String> = emptyList(),
    val people: List<String>? = null,
    val teams: List<String> = emptyList(),
    val memberCount: Int = 0,
    val version: String = "",
) {
    /** `owners` and `members`: they follow the server's people, and nobody renames, deletes or changes who is in them. */
    val builtIn: Boolean get() = kind != CUSTOM

    companion object {
        const val CUSTOM = "custom"
        const val OWNERS = "owners"
        const val MEMBERS = "members"
    }
}

/**
 * A shared bot or an automaton on the server (`GET /v0/members`' `bots` and `automata`): its [id],
 * [name] and avatar ([icon], the union every entity's is), null without one.
 */
data class TeamAgent(val id: String, val name: String, val automaton: Boolean, val icon: EntityIcon? = null) {
    companion object {
        fun bot(o: JsonObject): TeamAgent? {
            val id = o.string("botId") ?: return null
            return TeamAgent(id, o.string("name").orEmpty(), false, EntityIcon.pictured(EntityIcon.botPath(id), o["avatar"]))
        }

        fun automaton(o: JsonObject): TeamAgent? {
            val id = o.string("automatonId") ?: return null
            return TeamAgent(id, o.string("name").orEmpty(), true, EntityIcon.pictured(EntityIcon.automatonPath(id), o["avatar"]))
        }
    }
}

/** A team's picture, at [url] on the server; [digest] changes with it. */
@Serializable
data class TeamImage(val url: String, val digest: String)

/** One of a pre-teams server's roles (`GET /v0/roles`): the built-in owner, admin, member and viewer, or one the server made. */
@Serializable
data class TeamRole(val id: String, val name: String, val builtIn: Boolean = false)

/**
 * Who is on the server, and what its teams (or, before teams, its roles)
 * are called; [photos] the ThumbHash of each user's picture that has one
 * ([TeamMembers.photos]), by user ID, once read.
 */
data class Team(
    val members: List<TeamMember>,
    val teams: List<ServerTeam> = emptyList(),
    val roles: List<TeamRole> = emptyList(),
    val photos: Map<String, String> = emptyMap(),
    /** The shared bots and automata, in the server's order. */
    val agents: List<TeamAgent> = emptyList(),
) {
    /** Team [id]'s name; null for one the server didn't list. */
    fun teamName(id: String): String? = teams.firstOrNull { it.id == id }?.name

    /** Role [id]'s name as a pre-teams server calls it; null for a role it didn't list. */
    fun roleName(id: String): String? = roles.firstOrNull { it.id == id }?.name

    /** The member whose user is [userId]; null for someone not on the server (or not arrived). */
    fun member(userId: String): TeamMember? = members.firstOrNull { it.userId == userId }
}

/** The Happy Cloud server's members, held by the cluster (docs/teams.md §7, `/v0/members`). */
object TeamMembers {
    @Serializable private class Members(val members: List<TeamMember>, val bots: List<JsonObject> = emptyList(), val automata: List<JsonObject> = emptyList())
    @Serializable private class Teams(val teams: List<ServerTeam>)
    @Serializable private class Roles(val roles: List<TeamRole>)

    /**
     * The members and their teams' names; the names are a nicety, so a
     * server that can't list them still lists its members. A server from
     * before teams has no `/v0/teams`, and its roles' names stand in. Their
     * pictures are read apart ([photos]), so they never hold the list back.
     */
    suspend fun read(client: AgentClient): Team = coroutineScope {
        val names = async {
            val teams = quietly { teams(client) }
            teams to if (teams == null) quietly { roles(client) } else null
        }
        val read = client.decode<Members>("GET", "/v0/members")
        val (teams, roles) = names.await()
        Team(read.members, teams.orEmpty(), roles.orEmpty(), agents = read.bots.mapNotNull(TeamAgent::bot) + read.automata.mapNotNull(TeamAgent::automaton))
    }

    /**
     * Each of [userIds]' picture's ThumbHash, for those with one, a hundred
     * users a read (`GET /v0/users?ids=`; `/v0/members` carries none). A
     * read that fails leaves its users without one.
     */
    suspend fun photos(client: AgentClient, userIds: Collection<String>): Map<String, String> = buildMap {
        for (chunk in userIds.distinct().sorted().chunked(100)) {
            val answer = quietly { client.decode<JsonObject>("GET", "/v0/users?ids=" + chunk.joinToString(",") { AgentClient.escape(it) }) } ?: continue
            TeamUser.parse(answer["users"] as? JsonArray).forEach { user -> user.photo?.let { put(user.id, it) } }
        }
    }

    /**
     * [userIds]' names, at most a hundred a read (`GET /v0/users?ids=`):
     * every member and external user of the server, shared tasks or not, ""
     * for one without a name. An ID the answer leaves out is nobody's; a
     * read that fails throws, so nobody is taken for missing by it.
     */
    suspend fun names(client: AgentClient, userIds: List<String>): Map<String, String> {
        val answer = client.decode<JsonObject>("GET", "/v0/users?ids=" + userIds.joinToString(",") { AgentClient.escape(it) })
        return TeamUser.parse(answer["users"] as? JsonArray).associate { it.id to it.name }
    }

    /** The server's teams (`GET /v0/teams`). */
    suspend fun teams(client: AgentClient): List<ServerTeam> = client.decode<Teams>("GET", "/v0/teams").teams

    /** A pre-teams server's roles (`GET /v0/roles`, deprecated since teams). */
    suspend fun roles(client: AgentClient): List<TeamRole> = client.decode<Roles>("GET", "/v0/roles").roles

    private suspend fun <T> quietly(read: suspend () -> T): T? = try {
        read()
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        null
    }

    /** Leaves the server; its last owner can't ([lastOwner]). */
    suspend fun leave(client: AgentClient) {
        client.send("POST", "/v0/members/leave", JsonObject(emptyMap()))
    }

    /** `409 last_owner`: the server needs another owner before this one goes. */
    fun lastOwner(e: AgentApiException): Boolean = e.status == 409 && e.code == "last_owner"

    /**
     * Whether [event] may change who is on the server, their teams or owner
     * flag, what teams (or a pre-teams server's roles) are called, or a
     * member's name (it is their profile's, and `member.*` carries none); a
     * reconnect may have missed any of it.
     */
    fun changes(event: AgentEvent): Boolean =
        event.type == AgentEvent.HELLO || event.type.startsWith("member.") || event.type.startsWith("team.") ||
            event.type.startsWith("role.") || event.type == "profile.updated"
}

/**
 * The server's members as a screen shows them: read at once, and again on
 * every event that may change them ([TeamMembers.changes]): `member.*`,
 * `team.*`, `role.*`, `profile.updated` and every reconnect. There is no `member.added`, so a
 * join shows on the next read.
 */
class TeamSource(
    private val read: suspend () -> Team,
    events: SharedFlow<AgentEvent>,
    private val scope: CoroutineScope,
) {
    sealed interface State {
        data object Loading : State
        data class Loaded(val team: Team) : State
        data object Failed : State
    }

    private val state = MutableStateFlow<State>(State.Loading)
    val team: StateFlow<State> = state.asStateFlow()

    /** Bumped by every read started: an answer to an older read, overtaken, is dropped. Touched on the scope's one thread. */
    private var generation = 0

    init {
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            events.collect { if (TeamMembers.changes(it)) reload() }
        }
        scope.launch { reload() }
    }

    /** Reads them again; what was shown stays until the new read is in, and a failed read keeps members already shown. */
    fun retry() {
        scope.launch { reload() }
    }

    private suspend fun reload() {
        val mine = ++generation
        val next = try {
            State.Loaded(read())
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            state.value.takeIf { it is State.Loaded } ?: State.Failed
        }
        if (mine == generation) state.value = next
    }
}
