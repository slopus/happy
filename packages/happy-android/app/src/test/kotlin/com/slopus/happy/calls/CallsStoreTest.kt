package com.slopus.happy.calls

import com.slopus.happy.agent.AgentEvent
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The calls store's lifecycle over a fake server and fake media (the desktop's `callsStore.test.ts` in kind). */
@OptIn(ExperimentalCoroutinesApi::class)
class CallsStoreTest {
    private val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 16)

    private fun participant(id: String, user: String, left: Long? = null) = CallParticipant(id, user, "calls/k1/$id", 0, left, true)

    private fun call(status: CallStatus = CallStatus.Active, participants: List<CallParticipant> = listOf(participant("pme", "me")), startedBy: String = "me", startedAt: Long = 0, answeredAt: Long? = 0) =
        Call("k1", "c1", status, if (status == CallStatus.Ended) CallEndReason.Hangup else null, startedBy, startedAt, answeredAt, null, emptyList(), true, participants)

    private class Backend(var call: Call, var expiresAt: Long) : CallsBackend {
        val asked = mutableListOf<String>()
        var heartbeatRefusal: CallRefusal? = null
        var tokenRefusal: CallRefusal? = null
        fun session() = CallSession(CallRelay("https://relay/secret", null, listOf("moq-transport-18"), expiresAt), "calls/k1", "calls/k1/pme", "pme", "mp4a.40.2", "opus", ByteArray(32))
        override suspend fun start(channelId: String, mutationId: String): CallJoined { asked += "start $channelId"; return CallJoined(call, session()) }
        override suspend fun join(callId: String, mutationId: String): CallJoined { asked += "join $callId"; return CallJoined(call, session()) }
        override suspend fun token(callId: String): CallSession { asked += "token"; tokenRefusal?.let { throw CallException(it) }; return session() }
        override suspend fun heartbeat(callId: String) { asked += "heartbeat"; heartbeatRefusal?.let { throw CallException(it) } }
        override suspend fun leave(callId: String, mutationId: String): Call { asked += "leave"; return call.copy(status = CallStatus.Ended) }
        override suspend fun decline(callId: String, mutationId: String): Call { asked += "decline"; return call }
        override suspend fun call(callId: String): Call { asked += "get"; return call }
        override suspend fun history(channelId: String, before: String?, limit: Int) = listOf(call) to null
        override suspend fun recording(callId: String): CallRecording? = null
        override suspend fun track(callId: String, participantId: String, track: String, from: Long) = ByteArray(0)
    }

    private class Media : CallMediaControl {
        lateinit var handlers: CallMediaHandlers
        val relays = mutableListOf<CallRelay>()
        val listed = mutableListOf<Map<String, String>>()
        var muted = false
        var closed = false
        override fun relayUpdate(relay: CallRelay) { relays += relay }
        override fun participantsUpdate(broadcasts: Map<String, String>) { listed += broadcasts }
        override fun mutedUpdate(next: Boolean) { muted = next }
        override fun microphoneRetry() {}
        override fun level(participantId: String?) = 0f
        override fun stats() = CallMediaStats(0, 0, 0)
        override fun close() { closed = true }
    }

    private fun TestScope.store(backend: Backend, media: Media, dm: Boolean = false) = CallsStore(
        backend, events, backgroundScope, me = { "me" },
        mediaOpen = { _, handlers, _ -> media.also { it.handlers = handlers } },
        isDm = { dm }, now = { currentTime },
    )

    @Test
    fun aCallStartsConnectsBeatsRenewsAndLeaves() = runTest {
        val backend = Backend(call(), expiresAt = 10 * 60_000L)
        val media = Media()
        val store = store(backend, media)
        store.start("c1")
        assertEquals(CallPhase.Connecting, store.snapshot.value.active?.phase)
        assertEquals("pme", store.snapshot.value.active?.selfParticipantId)
        // Nobody else yet: nothing to follow.
        assertEquals(emptyMap<String, String>(), media.listed.last())
        media.handlers.linkUpdated(CallLinkStatus.Connected)
        runCurrent()
        assertEquals(CallPhase.Live, store.snapshot.value.active?.phase)
        assertEquals(1, backend.asked.count { it == "heartbeat" })
        advanceTimeBy(CallsStore.HEARTBEAT_MS + 1)
        assertEquals(2, backend.asked.count { it == "heartbeat" })
        // Two minutes before the credential expires, a fresh session goes to the media.
        advanceTimeBy(10 * 60_000L - CallsStore.RELAY_RENEW_LEAD_MS - currentTime + 1)
        assertEquals(1, backend.asked.count { it == "token" })
        assertEquals(1, media.relays.size)
        // Someone joins: their broadcast, as the call lists it, is followed.
        backend.call = call(participants = listOf(participant("pme", "me"), participant("pyou", "you")))
        events.emit(AgentEvent(null, CallEvents.CALL_UPDATED, JsonObject(mapOf("call" to JsonObject(mapOf("id" to JsonPrimitive("k1")))))))
        runCurrent()
        assertEquals(mapOf("pyou" to "calls/k1/pyou"), media.listed.last())
        store.leave()
        runCurrent()
        assertNull(store.snapshot.value.active)
        assertTrue(media.closed)
        assertTrue("leave" in backend.asked)
    }

    @Test
    fun aRelayThatDropsReconnectsInPlaceAndOnlyTheServerEndsIt() = runTest {
        val backend = Backend(call(), expiresAt = Long.MAX_VALUE / 2)
        val media = Media()
        val store = store(backend, media)
        store.start("c1")
        media.handlers.linkUpdated(CallLinkStatus.Connected)
        runCurrent()
        media.handlers.linkUpdated(CallLinkStatus.Reconnecting)
        runCurrent()
        assertEquals(CallPhase.Reconnecting, store.snapshot.value.active?.phase)
        // A refused credential asks for a fresh one at once, and hands it over; the call stays.
        media.handlers.linkUpdated(CallLinkStatus.Refused("expired"))
        runCurrent()
        assertEquals(1, backend.asked.count { it == "token" })
        assertEquals(1, media.relays.size)
        assertEquals(CallPhase.Reconnecting, store.snapshot.value.active?.phase)
        // The microphone failing keeps the call too: it listens.
        media.handlers.microphoneUpdated(CallMicrophone.Unavailable(CallRefusal.Microphone))
        assertTrue(store.snapshot.value.active?.microphone is CallMicrophone.Unavailable)
        // The server saying the call ended ends it here.
        media.handlers.linkUpdated(CallLinkStatus.Connected)
        runCurrent()
        backend.heartbeatRefusal = CallRefusal.Ended
        advanceTimeBy(CallsStore.HEARTBEAT_MS + 1)
        assertNull(store.snapshot.value.active)
        assertEquals(CallRefusal.Ended, store.snapshot.value.failure)
        assertTrue(media.closed)
    }

    @Test
    fun aDmRingsUntilAnsweredDeclinedOrMissed() = runTest {
        val ringing = call(CallStatus.Ringing, listOf(participant("pthem", "them")), startedBy = "them", answeredAt = null)
        val backend = Backend(ringing, expiresAt = Long.MAX_VALUE / 2)
        val store = store(backend, Media(), dm = true)
        store.callTake(ringing)
        assertEquals(listOf("k1"), store.snapshot.value.incoming.map { it.id })
        assertEquals(mapOf("c1" to ringing), store.snapshot.value.live)
        // Missed after 45 s.
        advanceTimeBy(CallsStore.RING_MS + 1)
        assertEquals(emptyList<Call>(), store.snapshot.value.incoming)
    }

    @Test
    fun declinedItStopsRingingAndTheServerIsTold() = runTest {
        val ringing = call(CallStatus.Ringing, listOf(participant("pthem", "them")), startedBy = "them", answeredAt = null)
        val backend = Backend(ringing, Long.MAX_VALUE / 2)
        val store = store(backend, Media(), dm = true)
        store.callTake(ringing)
        store.decline("k1")
        runCurrent()
        assertEquals(emptyList<Call>(), store.snapshot.value.incoming)
        assertTrue("decline" in backend.asked)
    }

    @Test
    fun anAnsweredDmIsOverOnceEveryoneElseHungUp() = runTest {
        val both = call(participants = listOf(participant("pme", "me"), participant("pthem", "them")))
        val backend = Backend(both, Long.MAX_VALUE / 2)
        val media = Media()
        val store = store(backend, media, dm = true)
        store.join("k1", "c1")
        backend.call = call(participants = listOf(participant("pme", "me"), participant("pthem", "them", left = 5)))
        store.callRead("k1")
        runCurrent()
        assertNull(store.snapshot.value.active)
        assertTrue("leave" in backend.asked)
    }

    @Test
    fun turnedOffNothingRingsAndNothingStartsButACallGoingOnRunsToItsEnd() = runTest {
        val backend = Backend(call(), Long.MAX_VALUE / 2)
        val media = Media()
        val store = store(backend, media)
        store.start("c1")
        store.availableUpdate(false)
        // The call going on stays.
        assertEquals("k1", store.snapshot.value.active?.callId)
        val ringing = call(CallStatus.Ringing, listOf(participant("pthem", "them")), startedBy = "them", answeredAt = null).copy(id = "k2")
        store.callTake(ringing)
        assertEquals(emptyList<Call>(), store.snapshot.value.incoming)
        store.leave()
        val refused = runCatching { store.start("c1") }.exceptionOrNull()
        assertEquals(CallRefusal.Unavailable, (refused as CallException).refusal)
    }

    @Test
    fun mutingReachesTheMedia() = runTest {
        val media = Media()
        val store = store(Backend(call(), Long.MAX_VALUE / 2), media)
        store.start("c1")
        store.muted(true)
        assertTrue(media.muted)
        assertTrue(store.snapshot.value.active!!.muted)
    }
}
