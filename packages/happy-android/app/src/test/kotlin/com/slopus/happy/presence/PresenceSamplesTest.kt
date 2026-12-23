package com.slopus.happy.presence

import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.agent.MemberProfiles
import com.slopus.happy.agent.ServerSentEventParser
import com.slopus.happy.agent.WireProfile
import com.slopus.happy.agent.toAgentEvent
import com.slopus.happy.conversation.ConversationFeatures
import com.slopus.happy.messaging.ChannelMessage
import com.slopus.happy.messaging.ViaAgent
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The server's real answers and events (`presence/samples.json`, written by happy-cluster), read as the app reads them. */
class PresenceSamplesTest {
    private val samples = AgentClient.json.parseToJsonElement(javaClass.getResource("/presence/samples.json")!!.readText()) as JsonObject
    private fun sample(name: String) = samples.getValue(name) as JsonObject
    private val status = UserStatus("🌴", "On vacation", 1798066007408)
    private val bob = "rudx0jaszcy909ggtfhlasdz"
    private val alice = "do6xxrtabombxmmxhvey5j4a"
    private val via = ViaAgent("intpvx85865rtxrqe8em05id")

    /** Off the wire, through the stream's own parser. */
    private fun event(name: String): AgentEvent {
        val body = sample(name)
        val frames = ServerSentEventParser().append("event: ${body.getValue("type").toString().trim('"')}\ndata: $body\n\n".toByteArray())
        return frames.single().toAgentEvent()!!
    }

    @Test
    fun presenceEventsCarryThemselvesInTheirPayload() {
        val came = event("event: presence.updated (came online)")
        assertEquals(PeopleNow.UPDATED, came.type)
        assertEquals(Presence(true, 1798066007374), Presence.parse(came.data))
        assertEquals(Presence(false, 1798065977488), Presence.parse(event("event: presence.updated (went offline)").data))
        val changed = event("event: profile.updated (status set)")
        assertEquals("profile.updated", changed.type)
        assertTrue(bob in changed.data["userId"].toString())
    }

    @Test
    fun peopleAndProfilesReadTheirPresenceAndStatus() {
        assertEquals(
            mapOf(bob to PersonNow(Presence(true, 1798066007374), status), alice to PersonNow(Presence(false, null))),
            PeopleNow.parse(sample("GET /v0/users?ids=")),
        )
        val profile = MemberProfiles.parse(JsonObject(mapOf("user" to sample("GET /v0/users/{id}/profile (its `user`)"))))!!
        assertEquals(PersonNow(Presence(true, 1798066007374), status), profile.user.now)
        assertEquals(status, AgentClient.json.decodeFromJsonElement(WireProfile.serializer(), sample("GET /v0/profile").getValue("profile")).status)
        assertEquals(status, UserStatus.parse(sample("PUT /v0/profile/status {emoji, text, mutationId}")["status"]))
        assertNull(UserStatus.parse(sample("DELETE /v0/profile/status")["status"]))
    }

    @Test
    fun onlyWhatAnAgentSentAsAPersonIsMarkedAndAForwardMarksItsOriginal() {
        fun created(name: String) = ChannelMessage.parse(event(name).data["message"] as JsonObject)!!
        val asHappy = created("event: messaging.message.created (sampleashappy)")
        assertTrue(asHappy.isAgent)
        assertNull(asHappy.viaAgent)
        val asUser = created("event: messaging.message.created (sampleasuser)")
        assertEquals(via, asUser.viaAgent)
        assertEquals(alice, asUser.authorUserId)
        val read = (sample("GET /v0/messaging/channels/{id}/messages")["messages"] as JsonArray).map { ChannelMessage.parse(it as JsonObject)!! }
        assertEquals(listOf(null, via, null), read.map { it.viaAgent })
        assertEquals(listOf(null, null, via), read.map { it.forwardedFrom?.viaAgent })
        assertEquals(via, ChannelMessage.parse(sample("a forward of sampleasuser")["message"] as JsonObject)!!.forwardedFrom?.viaAgent)
    }

    @Test
    fun healthSaysBoth() {
        val features = ConversationFeatures.of(JsonObject(mapOf("capabilities" to sample("GET /v0/health (two of its capabilities)"))))
        assertTrue(features.presence && features.userStatus)
    }
}
