package com.slopus.happy.agent

import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/** A Happy Cloud server's teams as the Teams pages change them (happy-cluster API.md, "Teams, members and permissions"). */
class ServerTeamsTest {
    private class Asked(val method: String, val path: String, val body: String?, val headers: Map<String, String>)

    private class Routes(val answers: Map<String, Pair<Int, String>>) : Transport {
        val asked = mutableListOf<Asked>()
        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
            asked += Asked(method, path, body?.decodeToString(), headers)
            val (status, text) = answers["$method $path"] ?: (404 to """{"error":"No such team.","code":"not_found"}""")
            return TransportResponse(status, mapOf("content-type" to "application/json"), text.toByteArray())
        }

        override suspend fun close() {}
    }

    private val design = """{"id":"design","kind":"custom","name":"Design","description":"Pixels","color":"pink","image":null,"permissions":["secrets.manage"],"people":["a2"],"teams":["contractors"],"memberCount":3,"version":"0190a0b2-0000-7000-8000-000000000001","createdAt":0,"updatedAt":0}"""
    private val page = """{"team":$design,"members":[
        {"accountId":"a2","userId":"u2","name":"Bo","via":["design"]},
        {"accountId":"a3","userId":null,"name":null,"via":["contractors"]}]}"""

    @Test
    fun aTeamsPageSaysWhoIsInItDirectlyAndWhoThroughATeamInsideIt() = runBlocking {
        val routes = Routes(mapOf("GET /v0/teams/design" to (200 to page)))
        val read = ServerTeams.page(AgentClient(routes, "t"), "design")
        assertEquals("Design", read.team.name)
        assertEquals("pink", read.team.color)
        assertEquals(listOf("secrets.manage"), read.team.permissions)
        assertEquals(3, read.team.memberCount)
        assertFalse(read.team.builtIn)
        assertTrue(read.direct("a2"))
        assertFalse(read.direct("a3"))
        assertEquals(listOf("contractors"), read.members[1].via)
    }

    @Test
    fun theBuiltInTeamsAreOwnersAndMembers() {
        val teams = Json { ignoreUnknownKeys = true }.decodeFromString<List<ServerTeam>>(
            """[{"id":"owners","kind":"owners","name":"Owners","people":["a1"]},{"id":"members","kind":"members","name":"Members","people":null},$design]""",
        )
        assertEquals(listOf(true, true, false), teams.map { it.builtIn })
        assertEquals(null, teams[1].people)
    }

    @Test
    fun makingATeamSendsItsNameAndRenamingAndDeletingSendTheVersionRead() = runBlocking {
        val routes = Routes(
            mapOf(
                "POST /v0/teams" to (201 to """{"team":$design}"""),
                "PATCH /v0/teams/design" to (200 to """{"team":${design.replace("\"Design\"", "\"Brand\"")}}"""),
                "DELETE /v0/teams/design" to (204 to ""),
            ),
        )
        val client = AgentClient(routes, "t")
        val made = ServerTeams.create(client, "Design")
        val made1 = Json.parseToJsonElement(routes.asked[0].body!!).jsonObject
        assertEquals("Design", made1["name"]?.jsonPrimitive?.content)
        assertTrue("mutationId" in made1)
        assertEquals("Brand", ServerTeams.rename(client, made, "Brand").name)
        assertEquals(made.version, routes.asked[1].headers["If-Match"])
        assertEquals("Brand", Json.parseToJsonElement(routes.asked[1].body!!).jsonObject["name"]?.jsonPrimitive?.content)
        ServerTeams.delete(client, made)
        assertEquals("DELETE /v0/teams/design", routes.asked[2].let { "${it.method} ${it.path}" })
        assertEquals(made.version, routes.asked[2].headers["If-Match"])
    }

    @Test
    fun peopleArePutInATeamAndTakenOutOneByOne() = runBlocking {
        val routes = Routes(mapOf("PUT /v0/teams/design/people/a9" to (200 to page), "DELETE /v0/teams/design/people/a2" to (200 to page)))
        val client = AgentClient(routes, "t")
        ServerTeams.add(client, "design", "a9")
        ServerTeams.remove(client, "design", "a2")
        assertEquals(listOf("PUT /v0/teams/design/people/a9", "DELETE /v0/teams/design/people/a2"), routes.asked.map { "${it.method} ${it.path}" })
    }

    @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
    @Test
    fun aReadStartedBeforeAChangeNeverPutsTheOldTeamBack() = kotlinx.coroutines.test.runTest {
        val first = kotlinx.coroutines.CompletableDeferred<TeamPage>()
        val decoded = Json { ignoreUnknownKeys = true }.decodeFromString<TeamPage>(page)
        val events = kotlinx.coroutines.flow.MutableSharedFlow<AgentEvent>()
        val source = TeamPageSource({ first.await() }, events, backgroundScope)
        testScheduler.runCurrent()
        // An add lands while the first read is still out; then the read answers with the team as it was.
        val changed = decoded.copy(members = decoded.members + TeamPageMember("a9", "u9", "Cy", listOf("design")))
        source.show(changed)
        first.complete(decoded)
        testScheduler.runCurrent()
        assertEquals(TeamPageSource.State.Loaded(changed), source.page.value)
    }

    private suspend fun refusal(status: Int, body: String): TeamRefusal = try {
        ServerTeams.create(AgentClient(Routes(mapOf("POST /v0/teams" to (status to body))), "t"), "X")
        fail("made")
        error("unreachable")
    } catch (e: Exception) {
        TeamRefusal.of(e)
    }

    @Test
    fun refusalsAreToldApartByTheirCode() = runBlocking {
        assertEquals(TeamRefusal.Forbidden, refusal(403, """{"error":"This needs the teams.manage permission.","code":"forbidden"}"""))
        assertEquals(TeamRefusal.NotHeld, refusal(403, """{"error":"…","code":"not_held"}"""))
        assertEquals(TeamRefusal.BuiltIn, refusal(409, """{"error":"…","code":"derived_team"}"""))
        assertEquals(TeamRefusal.Taken, refusal(409, """{"error":"…","code":"team_taken"}"""))
        assertEquals(TeamRefusal.TooMany, refusal(409, """{"error":"…","code":"too_many_teams"}"""))
        assertEquals(TeamRefusal.Stale, refusal(409, """{"error":"Stale","code":"conflict","currentVersion":"v2","team":$design}"""))
        assertEquals(TeamRefusal.Invalid("Bad name."), refusal(400, """{"error":"Bad name.","code":"invalid_request"}"""))
        assertEquals(TeamRefusal.Gone, refusal(404, """{"error":"No such team.","code":"not_found"}"""))
    }

    @Test
    fun aTeamsPictureIsPutAsItsBytesAndTakenAway() = runBlocking {
        val pictured = design.replace("\"image\":null", "\"image\":{\"url\":\"/v0/teams/design/image\",\"digest\":\"d1\"}")
        val routes = Routes(mapOf("PUT /v0/teams/design/image" to (200 to """{"team":$pictured}"""), "DELETE /v0/teams/design/image" to (200 to """{"team":$design}""")))
        val client = AgentClient(routes, "t")
        val team = ServerTeams.setImage(client, ServerTeam("design", "Design"), EntityAvatarChange.Image("jpeg".toByteArray()))
        assertEquals("d1", team.image?.digest)
        assertEquals("jpeg", routes.asked.single().body)
        assertEquals(null, ServerTeams.setImage(client, team, null).image)
        assertEquals(listOf("PUT /v0/teams/design/image", "DELETE /v0/teams/design/image"), routes.asked.map { "${it.method} ${it.path}" })
    }
}
