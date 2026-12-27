package com.slopus.happy.presence

import com.slopus.happy.agent.AgentClient
import com.slopus.happy.messaging.ChannelMessage
import com.slopus.happy.messaging.ViaAgent
import com.slopus.happy.messaging.toJson
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.ZoneId
import java.time.ZonedDateTime

/** Presence, statuses and the mark on an agent's message as the server sends them, and how a last-seen time reads. */
class PresenceTest {
    private fun json(text: String) = AgentClient.json.parseToJsonElement(text) as JsonObject

    @Test
    fun peopleReadWithTheirPresenceAndStatusAndWithoutOnAnOlderServer() {
        val people = PeopleNow.parse(json("""{"users":[
            {"id":"u1","name":"Ada","presence":{"online":true,"lastSeenAt":5},"status":{"emoji":"🌴","text":"On vacation","updatedAt":7}},
            {"id":"u2","name":"Grace","presence":{"online":false,"lastSeenAt":null},"status":null},
            {"id":"b1","name":"Bot","presence":null},
            {"id":"u3","name":"Old"},
            {"id":"u4","presence":{"online":false,"lastSeenAt":9},"status":{"emoji":null,"text":"Heads down","updatedAt":1}},
            {"name":"nobody"}
        ]}"""))
        assertEquals(
            mapOf(
                "u1" to PersonNow(Presence(true, 5), UserStatus("🌴", "On vacation", 7)),
                "u2" to PersonNow(Presence(false, null)),
                "b1" to PersonNow(),
                "u3" to PersonNow(),
                "u4" to PersonNow(Presence(false, 9), UserStatus(null, "Heads down", 1)),
            ),
            people,
        )
    }

    @Test
    fun aStatusIsOneLineOfWhatItHas() {
        assertEquals("🌴 On vacation", UserStatus("🌴", "On vacation").line)
        assertEquals("🌴", UserStatus("🌴").line)
        assertEquals("Away", UserStatus(text = "Away").line)
        assertNull("neither is none", UserStatus.parse(json("""{"emoji":null,"text":" ","updatedAt":1}""")))
    }

    @Test
    fun whatIsTypedStaysOneLineOfAHundredCharacters() {
        assertEquals("a b", UserStatus.typed("a\r\nb"))
        assertEquals("x".repeat(100), UserStatus.typed("x".repeat(140)))
        // 100 characters outside the BMP are 200 units: kept whole, never half of one.
        assertEquals("🌴".repeat(100), UserStatus.typed("🌴".repeat(101)))
    }

    private val message = """{"id":"m1","channelId":"c","seq":3,"authorUserId":"u1","kind":"user","text":"Hi","createdAt":1"""

    @Test
    fun anAgentsMessageIsMarkedAndSoIsItsForwardAndTheCacheKeepsBoth() {
        val sent = ChannelMessage.parse(json("$message,\"viaAgent\":{\"agentId\":\"a1\"}}"))!!
        assertEquals(ViaAgent("a1"), sent.viaAgent)
        assertEquals(sent, ChannelMessage.parse(sent.toJson()))
        val forward = ChannelMessage.parse(json("$message,\"viaAgent\":null,\"forwardedFrom\":{\"authorUserId\":\"u2\",\"createdAt\":1,\"viaAgent\":{\"agentId\":\"a2\"}}}"))!!
        assertNull(forward.viaAgent)
        assertEquals(ViaAgent("a2"), forward.forwardedFrom?.viaAgent)
        assertEquals(forward, ChannelMessage.parse(forward.toJson()))
    }

    @Test
    fun aMessageWithoutTheFieldIsUnmarkedAndAnUnreadableAgentStillMarks() {
        assertNull(ChannelMessage.parse(json("$message}"))!!.viaAgent)
        val odd = ChannelMessage.parse(json("$message,\"viaAgent\":{}}"))!!
        assertEquals(ViaAgent(null), odd.viaAgent)
        assertEquals(odd, ChannelMessage.parse(odd.toJson()))
    }

    private val zone = ZoneId.of("America/New_York")
    private fun at(day: Int, hour: Int, minute: Int = 0, second: Int = 0, month: Int = 12, year: Int = 2026) =
        ZonedDateTime.of(year, month, day, hour, minute, second, 0, zone).toInstant().toEpochMilli()

    @Test
    fun lastSeenGoesFromMinutesToTheReadersOwnDays() {
        val now = at(23, 15)
        fun seen(at: Long) = LastSeen.of(at, now, zone)
        assertEquals(LastSeen.JustNow, seen(now - 59_999))
        assertEquals("a clock ahead of ours", LastSeen.JustNow, seen(now + 5_000))
        assertEquals(LastSeen.Minutes(1), seen(now - 60_000))
        assertEquals(LastSeen.Minutes(59), seen(now - 3_599_999))
        assertEquals(LastSeen.Today, seen(now - 3_600_000))
        assertEquals(LastSeen.Today, seen(at(23, 0)))
        assertEquals(LastSeen.Yesterday, seen(at(22, 23, 59)))
        assertEquals(LastSeen.Yesterday, seen(at(22, 0)))
        assertEquals(LastSeen.Date(thisYear = true), seen(at(21, 23, 59)))
        assertEquals(LastSeen.Date(thisYear = false), seen(at(31, 12, year = 2025)))
        // Minutes win over the day just after midnight.
        assertEquals(LastSeen.Minutes(20), LastSeen.of(at(22, 23, 50), at(23, 0, 10), zone))
    }

    @Test
    fun itIsSaidAgainExactlyWhenItReadsDifferently() {
        val then = at(23, 15)
        assertEquals(then + 60_000, LastSeen.nextChange(then, then + 10_000, zone))
        assertEquals(then + 6 * 60_000, LastSeen.nextChange(then, then + 5 * 60_000 + 1, zone))
        assertEquals("the next midnight", at(24, 0), LastSeen.nextChange(then, then + 3_600_000, zone))
        // The clocks go back on this day: midnight is 25 hours after midnight.
        assertEquals(at(2, 0, month = 11), LastSeen.nextChange(at(1, 0, month = 11), at(1, 8, month = 11), zone))
    }
}
