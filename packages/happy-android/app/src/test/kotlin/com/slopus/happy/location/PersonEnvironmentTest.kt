package com.slopus.happy.location

import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.MemberProfiles
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Test

/** The server's own answers, as it gave them, not the contract's shapes written out again. */
class PersonEnvironmentTest {
    private fun json(text: String) = AgentClient.json.parseToJsonElement(text) as JsonObject

    private val mine = PersonEnvironment(
        deviceKind = "phone", lastActiveAt = 1798518021153, timeZone = "Europe/Berlin", languages = listOf("de-DE"),
        location = PersonLocation(fromDevice = true, exact = true, accuracyMeters = 12.5, latitude = 48.13743, longitude = 11.57549),
    )

    @Test
    fun onesOwnEnvironmentAndProfileSayTheSame() {
        assertEquals(mine, PersonEnvironment.parse(json(ENVIRONMENT)))
        assertEquals(mine, MemberProfiles.parse(json(OWN))!!.environment)
    }

    @Test
    fun aTeammatesHasPlaceNamesAndNoCoordinates() {
        assertEquals(
            mine.copy(location = PersonLocation(fromDevice = false, city = "Potsdam", region = "Brandenburg", country = "DE")),
            MemberProfiles.parse(json(TEAMMATE))!!.environment,
        )
    }

    private companion object {
        const val ENVIRONMENT = """{"deviceId":"phone","deviceKind":"phone","lastActiveAt":1798518021153,"timeZone":"Europe/Berlin","locale":"de-DE","languages":["de-DE"],"hourCycle":"h23","firstDayOfWeek":null,"calendar":null,"location":{"source":"device","precision":"exact","accuracyMeters":12.5,"latitude":48.13743,"longitude":11.57549,"city":null,"region":null,"country":null,"observedAt":1798518021158}}"""
        const val OWN = """{"user":{"id":"tma27mpkudgpznn7zp4ejrao","name":"alice","photo":null,"version":"01a2c007-1bc2-736c-bed2-01ec3014f4d6","updatedAt":1798518021058,"kind":"member","canLogIn":true,"role":null,"follows":null,"status":null,"presence":{"online":true,"lastSeenAt":1798518021153},"teamRole":"owner"},"stats":{"tasks":{"total":0,"active":0},"lastActivityAt":null,"activeDays":0,"usage":{"hour":{},"day":{},"week":{},"month":{}}},"recentTasks":[],"connections":{"ai":{"claude":{"status":"none"},"chatgpt":{"status":"none"},"apiKey":{"status":"none"}}},"environment":{"deviceId":"phone","deviceKind":"phone","lastActiveAt":1798518021153,"timeZone":"Europe/Berlin","locale":"de-DE","languages":["de-DE"],"hourCycle":"h23","firstDayOfWeek":null,"calendar":null,"location":{"source":"device","precision":"exact","accuracyMeters":12.5,"latitude":48.13743,"longitude":11.57549,"city":null,"region":null,"country":null,"observedAt":1798518021158}}}"""
        const val TEAMMATE = """{"user":{"id":"tma27mpkudgpznn7zp4ejrao","name":"alice","photo":null,"version":"01a2c007-1bc2-736c-bed2-01ec3014f4d6","updatedAt":1798518021058,"kind":"member","canLogIn":true,"role":null,"follows":null,"status":null,"presence":{"online":true,"lastSeenAt":1798518021153},"teamRole":"owner"},"stats":{"tasks":{"total":0,"active":0},"lastActivityAt":null,"activeDays":0,"usage":{"hour":{},"day":{},"week":{},"month":{}}},"recentTasks":[],"connections":{"ai":{"claude":false,"chatgpt":false,"apiKey":false}},"environment":{"deviceKind":"phone","lastActiveAt":1798518021153,"timeZone":"Europe/Berlin","languages":["de-DE"],"location":{"source":"network","precision":"city","accuracyMeters":null,"latitude":null,"longitude":null,"city":"Potsdam","region":"Brandenburg","country":"DE","observedAt":1798518021153}}}"""
    }
}
