package com.slopus.happy.agent

import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/** A Happy Cloud server's members on the server itself (docs/teams.md §7, `/v0/members`), as the Members page reads them. */
@OptIn(ExperimentalCoroutinesApi::class)
class AgentMembersTest {
    private class Routes(val answers: Map<String, Pair<Int, String>>) : Transport {
        val asked = mutableListOf<String>()
        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
            asked += "$method $path"
            val (status, text) = answers["$method $path"] ?: (404 to """{"error":"Not found","code":"not_found"}""")
            return TransportResponse(status, mapOf("content-type" to "application/json"), text.toByteArray())
        }

        override suspend fun close() {}
    }

    private val teamed = """{"members":[
        {"accountId":"a1","userId":"u1","name":"QA android","teams":[],"owner":true,"role":"owner","joinedAt":"2026-11-27T14:07:45Z"},
        {"accountId":"a2","userId":"u2","name":"Bo","teams":["design","ops"],"owner":false,"role":"member","joinedAt":"2026-11-27T14:07:47Z"},
        {"accountId":"a3","userId":null,"name":null,"teams":["design"],"owner":false,"role":"design","joinedAt":"2026-11-27T14:07:48Z"}]}"""
    private val teams = """{"teams":[
        {"id":"owners","kind":"owners","name":"Owners","description":"","color":"gray","image":null,"permissions":[],"people":["a1"],"teams":[],"memberCount":1,"version":"1","createdAt":0,"updatedAt":0},
        {"id":"members","kind":"members","name":"Members","description":"","color":"gray","image":null,"permissions":["content.write"],"people":null,"teams":[],"memberCount":3,"version":"1","createdAt":0,"updatedAt":0},
        {"id":"design","kind":"custom","name":"Design","description":"","color":"pink","image":null,"permissions":["secrets.manage"],"people":["a2","a3"],"teams":[],"memberCount":2,"version":"1","createdAt":0,"updatedAt":0}]}"""

    @Test
    fun theServerReadsItsMembersTheirTeamsAndWhatItCallsThem() = runBlocking {
        val routes = Routes(mapOf("GET /v0/members" to (200 to teamed), "GET /v0/teams" to (200 to teams)))
        val team = TeamMembers.read(AgentClient(routes, "t"))
        assertEquals(TeamMember("a2", "u2", "Bo", "member", "2026-11-27T14:07:47Z", listOf("design", "ops"), false), team.members[1])
        assertTrue(team.members[0].isOwner)
        assertFalse(team.members[1].isOwner)
        assertEquals("Design", team.teamName("design"))
        assertEquals(null, team.teamName("ops"))
        assertEquals("a2", team.member("u2")?.accountId)
        assertEquals(null, team.member("u9"))
        // A server with teams is never asked for its roles.
        assertFalse(routes.asked.any { it.endsWith("/v0/roles") })
        // Teams that can't be named still list the members.
        val bare = TeamMembers.read(AgentClient(Routes(mapOf("GET /v0/members" to (200 to teamed))), "t"))
        assertEquals(3, bare.members.size)
        assertEquals(emptyList<ServerTeam>(), bare.teams)
    }

    @Test
    fun picturesAreReadApartAHundredUsersARead() = runBlocking {
        val ids = (1..150).map { "u$it" }
        val routes = object : Transport {
            val asked = mutableListOf<String>()
            override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                asked += path
                val text = if (path.contains("u1%2C") || path.contains("u1,")) """{"users":[{"id":"u1","name":"Ada","photo":{"thumbhash":"h1"}},{"id":"u2","name":"Bo","photo":null}]}""" else """{"users":[]}"""
                return TransportResponse(200, mapOf("content-type" to "application/json"), text.toByteArray())
            }

            override suspend fun close() {}
        }
        val photos = TeamMembers.photos(AgentClient(routes, "t"), ids)
        assertEquals(mapOf("u1" to "h1"), photos)
        assertEquals(2, routes.asked.size)
        assertTrue(routes.asked.all { it.startsWith("/v0/users?ids=") })
    }

    @Test
    fun namesAreReadForAnyoneOnTheServerAndAFailedReadThrows() = runBlocking {
        val routes = Routes(mapOf("GET /v0/users?ids=u9,ext_k2m4,u-gone" to (200 to """{"users":[{"id":"u9","name":"Bo","photo":null},{"id":"ext_k2m4","name":"Cy"}]}""")))
        assertEquals(mapOf("u9" to "Bo", "ext_k2m4" to "Cy"), TeamMembers.names(AgentClient(routes, "t"), listOf("u9", "ext_k2m4", "u-gone")))
        try {
            TeamMembers.names(AgentClient(routes, "t"), listOf("u1"))
            fail("a refused read names nobody, and says so")
        } catch (e: AgentApiException) {
            assertEquals(404, e.status)
        }
    }

    private val members = """{"members":[
        {"accountId":"a1","userId":"u1","name":"QA android","role":"owner","joinedAt":"2026-11-07T14:07:45.077367Z"},
        {"accountId":"a2","userId":null,"name":null,"role":"reviewer","joinedAt":"2026-11-07T14:07:47Z"}]}"""
    private val roles = """{"roles":[{"builtIn":true,"id":"owner","name":"Owner","permissions":[]},{"builtIn":false,"id":"reviewer","name":"Reviewers","permissions":["content.write"]}]}"""

    @Test
    fun aServerBeforeTeamsReadsItsMembersAndWhatItCallsItsRoles() = runBlocking {
        val team = TeamMembers.read(AgentClient(Routes(mapOf("GET /v0/members" to (200 to members), "GET /v0/roles" to (200 to roles))), "t"))
        assertEquals(listOf(TeamMember("a1", "u1", "QA android", "owner", "2026-11-07T14:07:45.077367Z"), TeamMember("a2", null, null, "reviewer", "2026-11-07T14:07:47Z")), team.members)
        assertTrue(team.members[0].isOwner)
        assertEquals(null, team.members[1].teams)
        assertEquals("Reviewers", team.roleName("reviewer"))
        assertEquals(null, team.roleName("viewer"))
        // A server whose roles can't be read still lists its members.
        val bare = TeamMembers.read(AgentClient(Routes(mapOf("GET /v0/members" to (200 to members), "GET /v0/roles" to (403 to """{"error":"x","code":"forbidden"}"""))), "t"))
        assertEquals(2, bare.members.size)
        assertEquals(emptyList<TeamRole>(), bare.roles)
    }

    @Test
    fun leavingAsksTheServerAndItsLastOwnerIsTold() = runBlocking {
        val routes = Routes(mapOf("POST /v0/members/leave" to (204 to "")))
        TeamMembers.leave(AgentClient(routes, "t"))
        assertEquals(listOf("POST /v0/members/leave"), routes.asked)
        try {
            TeamMembers.leave(AgentClient(Routes(mapOf("POST /v0/members/leave" to (409 to """{"code":"last_owner","error":"The team needs another owner first."}"""))), "t"))
            fail("the last owner left")
        } catch (e: AgentApiException) {
            assertTrue(TeamMembers.lastOwner(e))
        }
        assertFalse(TeamMembers.lastOwner(AgentApiException(409, "conflict", null)))
    }

    @Test
    fun theMembersAreReadAgainOnEveryConnectAndMemberTeamRoleOrNameChange() = runTest {
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 16)
        val answers = ArrayDeque<() -> Team>()
        var reads = 0
        answers += { Team(listOf(TeamMember("a1", role = "owner"))) }
        val source = TeamSource({ reads += 1; answers.removeFirst()() }, events, backgroundScope)
        assertEquals(TeamSource.State.Loading, source.team.value)
        runCurrent()
        assertEquals(1, (source.team.value as TeamSource.State.Loaded).team.members.size)
        for (type in listOf("member.updated", "member.removed", "team.created", "team.updated", "team.removed", "role.updated", "profile.updated", AgentEvent.HELLO)) {
            answers += { Team(listOf(TeamMember("a1", role = "owner"), TeamMember("a2", role = "viewer"))) }
            events.emit(AgentEvent(null, type, JsonObject(emptyMap())))
            runCurrent()
        }
        events.emit(AgentEvent(null, "agent.updated", JsonObject(emptyMap())))
        runCurrent()
        assertEquals(9, reads)
        // A failed read keeps what was shown; failing before anything was, it says so.
        answers += { throw AgentApiException(500, "internal", null) }
        source.retry()
        runCurrent()
        assertEquals(2, (source.team.value as TeamSource.State.Loaded).team.members.size)
        val failing = TeamSource({ throw AgentApiException(503, "unavailable", null) }, events, backgroundScope)
        runCurrent()
        assertEquals(TeamSource.State.Failed, failing.team.value)
    }
}
