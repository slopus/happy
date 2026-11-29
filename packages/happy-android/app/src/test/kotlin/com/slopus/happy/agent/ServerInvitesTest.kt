package com.slopus.happy.agent

import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.onboarding.TeamInvites
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** A Happy Cloud server's invites as the invite sheet lists, makes and revokes them (`/v0/invites`). */
class ServerInvitesTest {
    private class Routes(val answers: Map<String, Pair<Int, String>>) : Transport {
        val asked = mutableListOf<Pair<String, String?>>()
        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
            asked += "$method $path" to body?.decodeToString()
            val (status, text) = answers["$method $path"] ?: (404 to """{"error":"No such invite.","code":"not_found"}""")
            return TransportResponse(status, mapOf("content-type" to "application/json"), text.toByteArray())
        }

        override suspend fun close() {}
    }

    // As the cluster lists them: newest first, ISO times, no link.
    private val listed = """{"invites":[
        {"id":"i1","type":"email","email":"olga@acme.com","status":"pending","deliveryStatus":"sent","createdAt":"2026-11-28T10:00:00.000Z","expiresAt":"2026-12-05T10:00:00.000Z","lastSentAt":"2026-11-28T10:00:00.000Z","uses":0,"maxUses":1,"teams":["design"],"owner":false,"role":"design","createdBy":"a1","usedBy":[]},
        {"id":"i2","type":"link","email":null,"status":"accepted","createdAt":"2026-11-20T10:00:00.000Z","expiresAt":"2026-11-27T10:00:00.000Z","uses":1,"maxUses":null,"teams":[],"owner":false,"role":"member","acceptedBy":"a4"},
        {"id":"i3","type":"link","status":"exhausted","expiresAt":"2026-11-27T10:00:00.000Z","teams":[],"owner":true},
        {"id":"i4","status":"something new"}]}"""

    @Test
    fun theInvitesAreListedWithWhatTheyGiveAndWhereTheyStand() = runBlocking {
        val invites = ServerInvites.list(AgentClient(Routes(mapOf("GET /v0/invites" to (200 to listed))), "t"))
        // One whose status the phone doesn't know is left out.
        assertEquals(listOf("i1", "i2", "i3"), invites.map { it.id })
        val olga = invites[0]
        assertEquals(ServerInvite.Status.Pending, olga.status)
        assertEquals("olga@acme.com", olga.email)
        assertEquals(listOf("design"), olga.teams)
        assertEquals(java.time.Instant.parse("2026-12-05T10:00:00Z").toEpochMilli(), olga.expiresAt)
        assertFalse(olga.link)
        assertTrue(invites[1].link)
        assertEquals(ServerInvite.Status.Accepted, invites[1].status)
        assertEquals("a4", invites[1].acceptedBy)
        assertTrue(invites[2].owner)
        assertEquals(ServerInvite.Status.Exhausted, invites[2].status)
    }

    @Test
    fun anEmailInviteGoesOutAgainOnlyAMinuteAfterItLastWent() = runBlocking {
        val olga = ServerInvites.list(AgentClient(Routes(mapOf("GET /v0/invites" to (200 to listed))), "t"))[0]
        val sent = olga.lastSentAt!!
        assertFalse(olga.resendable(sent + 59_000))
        assertTrue(olga.resendable(sent + 60_000))
        assertFalse(olga.copy(email = null).resendable(sent + 60_000))
        assertFalse(olga.copy(status = ServerInvite.Status.Revoked).resendable(sent + 60_000))
    }

    @Test
    fun anInviteIsMadeIntoTeamsAndRevokedAndResentByItsId() = runBlocking {
        val routes = Routes(
            mapOf(
                "POST /v0/invites" to (201 to """{"invite":{"id":"i9","link":"https://acme.happy-clusters.com/join#t","teams":["design"],"owner":false}}"""),
                "DELETE /v0/invites/i1" to (204 to ""),
                "POST /v0/invites/i1/resend" to (200 to """{"invite":{"id":"i1","deliveryStatus":"sent"}}"""),
                "POST /v0/invites/i5/resend" to (200 to """{"invite":{"id":"i5","deliveryStatus":"failed"}}"""),
            ),
        )
        val client = AgentClient(routes, "t")
        assertEquals("https://acme.happy-clusters.com/join#t", TeamInvites.invite(client, null, listOf("design")).link)
        val body = Json.parseToJsonElement(routes.asked[0].second!!).jsonObject
        assertEquals(listOf("design"), body["teams"]!!.jsonArray.map { it.jsonPrimitive.content })
        assertFalse("email" in body)
        // Members alone sends no teams at all.
        TeamInvites.invite(client, "olga@acme.com")
        assertFalse("teams" in Json.parseToJsonElement(routes.asked[1].second!!).jsonObject)
        ServerInvites.revoke(client, "i1")
        assertTrue(ServerInvites.resend(client, "i1"))
        // The server answers a resend whose email failed all the same.
        assertFalse(ServerInvites.resend(client, "i5"))
        assertEquals(listOf("POST /v0/invites", "POST /v0/invites", "DELETE /v0/invites/i1", "POST /v0/invites/i1/resend", "POST /v0/invites/i5/resend"), routes.asked.map { it.first })
    }

    @Test
    fun invitesAreReadAgainWhenOneIsMadeOrRemovedSomeoneJoinsOrTheLinkReconnects() {
        assertTrue(ServerInvites.changes(AgentEvent(null, AgentEvent.HELLO, JsonObject(emptyMap()))))
        assertTrue(ServerInvites.changes(AgentEvent(null, "invite.created", JsonObject(emptyMap()))))
        assertTrue(ServerInvites.changes(AgentEvent(null, "invite.removed", JsonObject(emptyMap()))))
        assertTrue(ServerInvites.changes(AgentEvent(null, "member.updated", JsonObject(emptyMap()))))
        // A team removed leaves the invites into it.
        assertTrue(ServerInvites.changes(AgentEvent(null, "team.removed", JsonObject(emptyMap()))))
        assertFalse(ServerInvites.changes(AgentEvent(null, "team.updated", JsonObject(emptyMap()))))
    }
}
