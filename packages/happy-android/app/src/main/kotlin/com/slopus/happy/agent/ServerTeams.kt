package com.slopus.happy.agent

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** Someone in a team as its page lists them (`GET /v0/teams/:id`): [via] the direct memberships that put them there, the team itself or a team inside it. */
@Serializable
data class TeamPageMember(
    val accountId: String,
    val userId: String? = null,
    val name: String? = null,
    val via: List<String> = emptyList(),
)

/** A team's page: the team, and everyone in it. */
@Serializable
data class TeamPage(val team: ServerTeam, val members: List<TeamPageMember> = emptyList()) {
    /** Whether [accountId] is in the team directly, and so can be taken out of it here. */
    fun direct(accountId: String): Boolean = members.any { it.accountId == accountId && team.id in it.via }
}

/**
 * Why a team change was refused (happy-cluster API.md, "Teams, members and
 * permissions"), told apart by `code`. [Other] is anything else; its words
 * are the server's when it gave some for a request it couldn't take.
 */
sealed interface TeamRefusal {
    /** `403 forbidden`: the caller lacks `teams.manage` or `members.manage`. */
    data object Forbidden : TeamRefusal
    /** `403 not_held`: the change gives or takes a permission the caller doesn't hold. */
    data object NotHeld : TeamRefusal
    /** `403 not_owner`: only an owner gives the owner flag or invites an owner. */
    data object NotOwner : TeamRefusal
    /** `400` / `409 derived_team`: `owners` and `members` follow the server's people. */
    data object BuiltIn : TeamRefusal
    /** `409 team_taken`: the ID the name makes is taken. */
    data object Taken : TeamRefusal
    /** `409 too_many_teams`. */
    data object TooMany : TeamRefusal
    /** A stale `If-Match` (`409` with `currentVersion`): the team changed meanwhile. */
    data object Stale : TeamRefusal
    /** `404 not_found`: no such team or member any more. */
    data object Gone : TeamRefusal
    /** `400 invalid_request` with the server's words (a bad name, say). */
    data class Invalid(val said: String?) : TeamRefusal
    data object Other : TeamRefusal

    companion object {
        fun of(e: Exception): TeamRefusal {
            if (e !is AgentApiException) return Other
            return when {
                e.code == "forbidden" -> Forbidden
                e.code == "not_held" -> NotHeld
                e.code == "not_owner" -> NotOwner
                e.code == "derived_team" -> BuiltIn
                e.code == "team_taken" -> Taken
                e.code == "too_many_teams" -> TooMany
                e.status == 409 && (e.body as? JsonObject)?.containsKey("currentVersion") == true -> Stale
                e.status == 404 -> Gone
                e.status == 400 -> Invalid(e.message?.takeIf(String::isNotBlank))
                else -> Other
            }
        }
    }
}

/** A Happy Cloud server's teams and who is in them (docs/teams.md), as the Teams pages change them. */
object ServerTeams {
    @Serializable private class Made(val team: ServerTeam)

    private fun path(teamId: String) = "/v0/teams/${AgentClient.escape(teamId)}"

    /** [team]'s version as `If-Match` takes it. */
    private fun match(team: ServerTeam) = mapOf("If-Match" to team.version)

    /** Team [teamId]'s page. */
    suspend fun page(client: AgentClient, teamId: String): TeamPage = client.decode("GET", path(teamId))

    /** Makes a custom team called [name]; its ID is made from the name. */
    suspend fun create(client: AgentClient, name: String): ServerTeam =
        client.decode<Made>("POST", "/v0/teams", buildJsonObject {
            put("name", name)
            put("mutationId", AgentClient.newId())
        }).team

    /** Renames [team], as it was read. */
    suspend fun rename(client: AgentClient, team: ServerTeam, name: String): ServerTeam =
        client.decode<Made>("PATCH", path(team.id), buildJsonObject {
            put("name", name)
            put("mutationId", AgentClient.newId())
        }, match(team)).team

    /** Gives [team] the picture [change] is, or takes its picture away with null (`PUT`/`DELETE /v0/teams/:id/image`, `teams.manage`). */
    suspend fun setImage(client: AgentClient, team: ServerTeam, change: EntityAvatarChange?): ServerTeam =
        AgentClient.json.decodeFromString(Made.serializer(), EntityAvatarChange.send(client, "${path(team.id)}/image", change).text).team

    /** Deletes [team], as it was read; its people stay on the server. */
    suspend fun delete(client: AgentClient, team: ServerTeam) {
        client.send("DELETE", path(team.id), headers = match(team))
    }

    /** Puts [accountId] in team [teamId] directly; the page as it now is. */
    suspend fun add(client: AgentClient, teamId: String, accountId: String): TeamPage =
        client.decode("PUT", "${path(teamId)}/people/${AgentClient.escape(accountId)}")

    /** Takes [accountId] out of team [teamId]; the page as it now is. */
    suspend fun remove(client: AgentClient, teamId: String, accountId: String): TeamPage =
        client.decode("DELETE", "${path(teamId)}/people/${AgentClient.escape(accountId)}")

    /** Whether [event] may change a team or who is in it; a reconnect may have missed any of it. */
    fun changes(event: AgentEvent): Boolean = TeamMembers.changes(event)
}

/**
 * A team's page as a screen shows it: read at once and again on every
 * event that may change it; what a change answers replaces it at once,
 * and an answer to a read overtaken by a newer read or change is dropped.
 * [State.Gone] once the server has no such team (deleted elsewhere).
 */
class TeamPageSource(
    private val read: suspend () -> TeamPage,
    events: SharedFlow<AgentEvent>,
    private val scope: CoroutineScope,
) {
    sealed interface State {
        data object Loading : State
        data class Loaded(val page: TeamPage) : State
        data object Failed : State
        data object Gone : State
    }

    private val state = MutableStateFlow<State>(State.Loading)
    val page: StateFlow<State> = state.asStateFlow()

    /** Bumped by every read started and every change shown: an answer to an older read, overtaken, is dropped. Touched on the scope's one thread. */
    private var generation = 0

    init {
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            events.collect { if (ServerTeams.changes(it)) reload() }
        }
        scope.launch { reload() }
    }

    fun retry() {
        scope.launch { reload() }
    }

    /** What a change answered, shown at once; a read started before it no longer lands. */
    fun show(page: TeamPage) {
        generation++
        state.value = State.Loaded(page)
    }

    private suspend fun reload() {
        val mine = ++generation
        val next = try {
            State.Loaded(read())
        } catch (e: CancellationException) {
            throw e
        } catch (e: AgentApiException) {
            if (e.status == 404) State.Gone else state.value.takeIf { it is State.Loaded } ?: State.Failed
        } catch (_: Exception) {
            state.value.takeIf { it is State.Loaded } ?: State.Failed
        }
        if (mine == generation) state.value = next
    }
}
