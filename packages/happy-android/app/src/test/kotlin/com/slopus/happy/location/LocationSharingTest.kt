package com.slopus.happy.location

import android.content.Context
import android.content.SharedPreferences
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.IOException

/** "Share device location": one reading as it is turned on and on a return after 15 minutes, to that server alone, and a DELETE that is never lost. */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(AndroidJUnit4::class)
class LocationSharingTest {
    private val start = 1_798_500_000_000L

    private class Server(served: Boolean = true) : Transport {
        val asked = mutableListOf<Pair<String, JsonObject?>>()
        /** What the next requests answer, 200 once there are none; 0 is no answer. */
        val answers = ArrayDeque<Int>()
        val client = AgentClient(this, "t", cloud = true).also { it.noteHealth(buildJsonObject { put("capabilities", buildJsonObject { if (served) put("userLocation", true) }) }) }

        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
            asked += "$method $path" to body?.let { AgentClient.json.parseToJsonElement(it.decodeToString()) as JsonObject }
            val status = answers.removeFirstOrNull() ?: 200
            if (status == 0) throw IOException("offline")
            return TransportResponse(status, mapOf("content-type" to "application/json"), "{}".toByteArray())
        }

        override suspend fun close() {}
        fun paths() = asked.map { it.first }
    }

    private class Phone(var allowed: Boolean = true) : DeviceLocation {
        var readings = 0
        val notBefore = mutableListOf<Long>()
        override fun allowed() = allowed
        override suspend fun current(notBefore: Long): LocationFix? {
            readings++
            this.notBefore += notBefore
            return LocationFix(52.52, 13.4, 2_000.0, 1_798_500_000_000L + readings)
        }
    }

    private val prefs: SharedPreferences = ApplicationProvider.getApplicationContext<Context>().getSharedPreferences(LocationSharing.PREFS_NAME, Context.MODE_PRIVATE)
    private val open = MutableStateFlow<String?>("a")
    private val front = MutableStateFlow(true)
    private val phone = Phone()
    private val servers = mapOf("a" to Server(), "b" to Server(), "old" to Server(served = false))
    private val a get() = servers.getValue("a")
    private val b get() = servers.getValue("b")
    private var reported = 0

    private fun TestScope.sharing() = LocationSharing(
        prefs, phone, open, front, { servers[it]?.client }, { "device 1" }, { reported++ }, backgroundScope,
        io = StandardTestDispatcher(testScheduler), now = { start + testScheduler.currentTime },
    ).also { it.start(); runCurrent() }

    private val put = "PUT /v0/environment/location"
    private val delete = "DELETE /v0/environment/location?deviceId=device%201"

    @Test
    fun offUntilTurnedOnThenOneReadingToThatServerAlone() = runTest {
        val sharing = sharing()
        advanceTimeBy(60 * 60_000)
        assertEquals("nothing is read before", 0, phone.readings)
        assertTrue(sharing.turnOn("a"))
        runCurrent()
        assertEquals(listOf(put), a.paths())
        assertEquals(
            buildJsonObject { put("deviceId", "device 1"); put("latitude", 52.52); put("longitude", 13.4); put("accuracyMeters", 2000.0); put("observedAt", start + 1) },
            a.asked.single().second,
        )
        // Left open for hours: nothing follows the phone.
        advanceTimeBy(5 * 60 * 60_000)
        assertEquals(1, phone.readings)
        open.value = "b"
        runCurrent()
        assertEquals("another server never hears of it", emptyList<String>(), b.paths())
    }

    @Test
    fun aReturnReadsAgainOnlyAfterFifteenMinutesAndNeverInTheBackground() = runTest {
        val sharing = sharing()
        sharing.turnOn("a")
        runCurrent()
        fun away(millis: Long) { front.value = false; runCurrent(); advanceTimeBy(millis); runCurrent() }
        away(14 * 60_000)
        front.value = true
        runCurrent()
        assertEquals(1, phone.readings)
        away(2 * 60_000)
        assertEquals("not while it is away", 1, phone.readings)
        front.value = true
        runCurrent()
        assertEquals(2, phone.readings)
        assertEquals(listOf(put, put), a.paths())
    }

    @Test
    fun turnedOffIsForgottenAndOnAgainReadsAfresh() = runTest {
        val sharing = sharing()
        sharing.turnOn("a")
        runCurrent()
        sharing.turnOff("a")
        sharing.turnOn("a")
        runCurrent()
        assertEquals("the forgetting goes first", listOf(put, delete, put), a.paths())
        assertEquals("and only a reading after it counts", start, phone.notBefore.last())
        assertEquals(LocationSharing.State(on = setOf("a")), sharing.state.value)
    }

    @Test
    fun aDeleteIsAskedUntilAnsweredAcrossRestarts() = runTest {
        val first = sharing()
        first.turnOn("a")
        runCurrent()
        a.answers += listOf(0, 503, 0)
        first.turnOff("a")
        runCurrent()
        advanceTimeBy(LocationSharing.RETRY_MILLIS + 1)
        assertEquals(listOf(put, delete, delete), a.paths())
        assertEquals(setOf("a"), first.state.value.forget)
        front.value = false
        runCurrent()
        // The app starts again: it still has to.
        val second = sharing()
        assertEquals(setOf("a"), second.state.value.forget)
        a.answers.clear()
        front.value = true
        runCurrent()
        assertEquals(emptySet<String>(), second.state.value.forget)
        assertEquals(delete, a.paths().last())
    }

    @Test
    fun thePermissionGoneTurnsItOffEverywhereAndGivenBackTurnsNothingOn() = runTest {
        val sharing = sharing()
        sharing.turnOn("a")
        sharing.turnOn("b")
        runCurrent()
        front.value = false
        runCurrent()
        phone.allowed = false
        front.value = true
        runCurrent()
        assertEquals(LocationSharing.State(), sharing.state.value)
        assertEquals(delete, a.paths().last())
        assertEquals("one that isn't open too", listOf(delete), b.paths())
        assertFalse("refused, it stays off", sharing.turnOn("a"))
        front.value = false
        runCurrent()
        phone.allowed = true
        advanceTimeBy(60 * 60_000)
        front.value = true
        runCurrent()
        assertEquals(1, phone.readings)
        assertEquals(emptySet<String>(), sharing.state.value.on)
    }

    @Test
    fun aServerThatDoesntKnowThePhoneIsToldOfItFirst() = runTest {
        a.answers += 404
        sharing().turnOn("a")
        runCurrent()
        assertEquals(1, reported)
        assertEquals(listOf(put, put), a.paths())
        assertEquals("the same reading", 1, phone.readings)
    }

    @Test
    fun aServerWithoutTheCapabilityIsToldNothing() = runTest {
        open.value = "old"
        sharing().turnOn("old")
        runCurrent()
        assertEquals(0, phone.readings)
        assertEquals(emptyList<String>(), servers.getValue("old").paths())
    }

    @Test
    fun aServerLeavingThePhoneForgetsItAndIsForgotten() = runTest {
        val sharing = sharing()
        sharing.turnOn("a")
        runCurrent()
        sharing.beforeRemoval("a")
        assertTrue(delete in a.paths())
        assertEquals(LocationSharing.State(), sharing.state.value)
        // One never shared with isn't asked.
        sharing.beforeRemoval("b")
        assertEquals(emptyList<String>(), b.paths())
    }

    @Test
    fun profileLocationIsSavedOnceTheServerSaysSo() = runTest {
        val server = object : Transport {
            var shown = false
            var refuse = false
            val asked = mutableListOf<String>()
            override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                asked += "$method $path ${body?.decodeToString().orEmpty()}".trim()
                if (refuse) return TransportResponse(503)
                if (method == "PUT") shown = (AgentClient.json.parseToJsonElement(body!!.decodeToString()) as JsonObject)["profileLocation"] == JsonPrimitive(true)
                return TransportResponse(200, mapOf("content-type" to "application/json"), """{"environment":null,"devices":[],"profileLocation":$shown}""".toByteArray())
            }

            override suspend fun close() {}
        }
        val source = ProfileLocation(AgentClient(server, "t"))
        source.refresh()
        assertEquals("off by default", ProfileLocation.State.Loaded(false), source.state.value)
        assertTrue(source.set(true))
        assertEquals(ProfileLocation.State.Loaded(true), source.state.value)
        server.refuse = true
        assertFalse(source.set(false))
        assertEquals(ProfileLocation.State.Loaded(true), source.state.value)
        source.refresh()
        assertEquals(ProfileLocation.State.Loaded(true), source.state.value)
        assertEquals(listOf("GET /v0/environment", """PUT /v0/environment/sharing {"profileLocation":true}"""), server.asked.take(2))
    }
}
