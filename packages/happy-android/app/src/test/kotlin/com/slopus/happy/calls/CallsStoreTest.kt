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
    private val quote = VoicePlugin("elevenlabs_voice", "ElevenLabs Voice", "ElevenLabs", true, 120000)

    private val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 16)

    private fun participant(id: String, user: String, left: Long? = null) = CallParticipant(id, CallUser(user), "calls/k1/$id", 0, left, true)

    private fun call(status: CallStatus = CallStatus.Active, participants: List<CallParticipant> = listOf(participant("pme", "me")), startedBy: String = "me", startedAt: Long = 0, answeredAt: Long? = 0) =
        Call("k1", CallChannel("c1"), status, if (status == CallStatus.Ended) CallEndReason.Hangup else null, startedBy, startedAt, answeredAt, null, emptyList(), true, participants)

    private class Backend(var call: Call, var expiresAt: Long) : CallsBackend {
        val asked = mutableListOf<String>()
        var agentRefusal: CallRefusal? = null
        val agentRates = mutableListOf<Long>()
        var heartbeatRefusal: CallRefusal? = null
        var tokenRefusal: CallRefusal? = null
        var focusDelay = 0L
        /** Calls the server has no more. */
        val missing = mutableSetOf<String>()
        var recording: CallRecording? = null
        fun session() = CallSession(CallRelay("https://relay/secret", null, listOf("moq-transport-18"), expiresAt), "calls/k1", "calls/k1/pme", "pme", "mp4a.40.2", "opus", ByteArray(32))
        override suspend fun start(channelId: String, mutationId: String): CallJoined { asked += "start $channelId"; return CallJoined(call, session()) }
        override suspend fun startAgent(agentId: String?, sidebarSpaceId: String?, mutationId: String, quote: VoicePlugin): CallJoined {
            asked += "agent $agentId $sidebarSpaceId"
            agentRates += quote.pricePerMinuteMicros
            agentRefusal?.let { throw CallException(it) }
            return CallJoined(call, session())
        }
        override suspend fun join(callId: String, mutationId: String): CallJoined { asked += "join $callId"; return CallJoined(call, session()) }
        override suspend fun token(callId: String): CallSession { asked += "token"; tokenRefusal?.let { throw CallException(it) }; return session() }
        override suspend fun heartbeat(callId: String) { asked += "heartbeat"; heartbeatRefusal?.let { throw CallException(it) } }
        override suspend fun focus(callId: String, focus: AgentCallFocus) {
            asked += "focus ${focus.agentId} ${focus.sidebarSpaceId}"
            kotlinx.coroutines.delay(focusDelay)
            if (focus.agentId == "b") throw CallException(CallRefusal.Forbidden)
        }
        override suspend fun leave(callId: String, mutationId: String): Call { asked += "leave"; return call.copy(status = CallStatus.Ended) }
        override suspend fun decline(callId: String, mutationId: String): Call { asked += "decline"; return call }
        override suspend fun call(callId: String): Call? { asked += "get $callId"; return if (callId in missing) null else call.copy(id = callId) }
        override suspend fun history(channelId: String, before: String?, limit: Int): Pair<List<Call>, String?> { asked += "list $channelId $limit"; return listOf(call) to null }
        override suspend fun recording(callId: String): CallRecording? = recording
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

    private fun direct() = call(participants = listOf(
        CallParticipant("q", CallAgent("a", "Trip planning"), "calls/k1/q", 0, null, false), participant("pme", "me"),
    )).copy(destination = CallAgent("a", "Trip planning"), recording = false)

    @Test fun fastDoubleTapStartsOnlyOnceEvenWhenTheServerAnswersImmediately() = runTest {
        val backend = Backend(direct(), Long.MAX_VALUE / 2).apply { agentRefusal = CallRefusal.VoicePayment }
        val store = store(backend, Media())
        store.availableUpdate(true, AgentVoiceConfig(offer = quote))
        repeat(2) { store.placeAgentCall(CallAgent(null, null), null, quote) }
        assertEquals(listOf(120000L), backend.agentRates)
        assertEquals(CallRefusal.VoicePayment, store.snapshot.value.agentFailure)
        store.close()
    }

    @Test fun priceConflictRefreshesOnceAndStopsUntilAnotherDialUsesTheNewRate() = runTest {
        val backend = Backend(direct(), Long.MAX_VALUE / 2).apply { agentRefusal = CallRefusal.VoiceChanged }
        val updated = quote.copy(pricePerMinuteMicros = 145000)
        var reads = 0
        val store = CallsStore(backend, events, backgroundScope, me = { "me" }, mediaOpen = { _, _, _ -> Media() },
            refreshVoiceOffer = { reads++; updated })
        val agent = CallAgent("a", "Trip planning")
        store.availableUpdate(true, AgentVoiceConfig(offer = quote))
        store.placeAgentCall(agent, "work", quote)
        runCurrent()
        assertNull(store.snapshot.value.active)
        assertEquals(1, reads)
        assertEquals(CallRefusal.VoiceRate(updated), store.snapshot.value.agentFailure)
        assertEquals(updated, store.snapshot.value.voice.offer)
        assertEquals(listOf(120000L), backend.agentRates)
        backend.agentRefusal = null
        store.startAgent(agent, "work", checkNotNull(store.snapshot.value.voice.offer))
        assertEquals(listOf(120000L, 145000L), backend.agentRates)
        assertEquals(1, reads)
        store.close()
    }

    @Test fun staleOrRevokedTermsCannotStartAndDoNotDisableHumanCalls() = runTest {
        val backend = Backend(direct(), Long.MAX_VALUE / 2)
        val store = store(backend, Media())
        val agent = CallAgent(null, null)
        store.availableUpdate(true, AgentVoiceConfig(offer = quote))
        store.placeAgentCall(agent, null, quote.copy(pricePerMinuteMicros = 300_000))
        assertEquals(CallRefusal.VoiceRate(quote), store.snapshot.value.agentFailure)
        store.availableUpdate(true, AgentVoiceConfig())
        store.placeAgentCall(agent, null, quote)
        assertEquals(CallRefusal.VoiceDisabled, store.snapshot.value.agentFailure)
        assertTrue(backend.asked.isEmpty())
        backend.call = call()
        store.start("c1")
        assertEquals(listOf("start c1"), backend.asked)
        store.close()
    }

    @Test fun focusBelongsToTheCurrentCallerAndOnlyTheLatestForegroundViewIsSent() = runTest {
        val backend = Backend(direct(), Long.MAX_VALUE / 2).apply { focusDelay = 100 }
        val store = store(backend, Media())
        store.availableUpdate(true, AgentVoiceConfig(listOf(quote), quote))
        store.startAgent(CallAgent("a", null), "s", quote)
        fun view(id: String?) { store.viewChanged("k1", AgentCallFocus(id, "s")); runCurrent() }
        store.viewChanged("different", AgentCallFocus("wrong", "s"))
        runCurrent()
        view("a") // The start already carries this view.
        view("b") // In flight. Its refusal must not end the call.
        view("c")
        view("d")
        assertEquals(listOf("agent a s", "focus b s"), backend.asked)
        advanceTimeBy(101)
        assertEquals("focus d s", backend.asked.last())
        view("e")
        store.viewChanged("k1", null) // Locked. Discard the pending intermediate view.
        advanceTimeBy(101)
        view("d") // Same view on resuming.
        assertEquals(3, backend.asked.size)
        view(null) // Home explicitly clears focus.
        assertEquals("focus null s", backend.asked.last())
        store.leave()
        view("after")
        assertEquals("leave", backend.asked.last())
        backend.call = call()
        store.start("c1")
        view("other")
        assertEquals("start c1", backend.asked.last())
        store.close()
    }

    @Test
    fun anAgentCallDoesNotRingOrBecomeAChannelAndNeverRestartsOnReconnect() = runTest {
        val backend = Backend(direct(), Long.MAX_VALUE / 2)
        val media = Media()
        val store = store(backend, media, dm = true)
        store.availableUpdate(true, AgentVoiceConfig(listOf(quote), quote))
        store.startAgent(CallAgent(null, null), "plans", quote)
        store.startAgent(CallAgent("a", null), null, quote)
        assertEquals(listOf("agent null plans"), backend.asked)
        assertEquals(mapOf("q" to "calls/k1/q"), media.listed.last())
        assertTrue(store.snapshot.value.live.isEmpty())
        assertTrue(store.snapshot.value.incoming.isEmpty())
        assertNull(store.snapshot.value.active?.channelId)
        media.handlers.linkUpdated(CallLinkStatus.Connected)
        store.muted(true)
        store.speaker(true)
        runCurrent()
        assertTrue(media.muted && store.snapshot.value.active?.speaker == true)
        assertEquals(1, backend.asked.count { it == "heartbeat" })
        events.emit(AgentEvent(null, AgentEvent.HELLO, JsonObject(emptyMap())))
        runCurrent()
        assertEquals(1, backend.asked.count { it == "token" })
        assertEquals(1, backend.asked.count { it == "get k1" })
        assertEquals(1, backend.asked.count { it.startsWith("agent") })
        store.callTake(direct().copy(id = "unrelated", status = CallStatus.Ended))
        assertTrue(store.snapshot.value.active != null)
        store.callTake(direct().copy(status = CallStatus.Ended, endReason = CallEndReason.Failed))
        assertEquals(CallRefusal.Failed, store.snapshot.value.agentFailure)
        assertNull(store.snapshot.value.active)
        assertTrue(media.closed)
    }

    @Test
    fun anEndedHeartbeatStopsAudioBeforeFetchingTheReason() = runTest {
        val backend = Backend(direct(), Long.MAX_VALUE / 2)
        val media = Media()
        val store = store(backend, media)
        store.availableUpdate(true, AgentVoiceConfig(listOf(quote), quote))
        store.startAgent(CallAgent("a", null), null, quote)
        backend.heartbeatRefusal = CallRefusal.NotInCall
        backend.call = direct().copy(status = CallStatus.Ended, endReason = CallEndReason.Failed)
        media.handlers.linkUpdated(CallLinkStatus.Connected)
        runCurrent()
        assertTrue(media.closed)
        assertEquals(listOf("heartbeat", "get k1"), backend.asked.takeLast(2))
        assertEquals(CallRefusal.Failed, store.snapshot.value.agentFailure)
        assertNull(store.snapshot.value.active)
    }

    @Test
    fun noCallIsPlacedWithoutTheFlagAndLocalDialFailureLeavesOnce() = runTest {
        val backend = Backend(direct(), Long.MAX_VALUE / 2)
        val store = CallsStore(backend, events, backgroundScope, me = { "me" }, mediaOpen = { _, _, _ -> throw CallException(CallRefusal.NoCodec) })
        val agent = CallAgent("a", "Trip planning")
        assertTrue(runCatching { store.startAgent(agent, null, quote) }.isFailure)
        store.availableUpdate(false, AgentVoiceConfig(listOf(quote), quote))
        assertTrue(runCatching { store.startAgent(agent, null, quote) }.isFailure)
        assertTrue(backend.asked.isEmpty())
        store.availableUpdate(true, AgentVoiceConfig(listOf(quote), quote))
        store.placeAgentCall(agent, null, quote)
        runCurrent()
        assertEquals(listOf("agent a null", "leave"), backend.asked)
        assertNull(store.snapshot.value.active)
        assertEquals(CallRefusal.NoCodec, store.snapshot.value.agentFailure)
    }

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

    private class Player : CallRecordingPlayer {
        override val playback = kotlinx.coroutines.flow.MutableStateFlow<CallPlayback?>(null)
        override suspend fun play(recording: CallRecording): Boolean { playback.value = CallPlayback(recording.callId, CallPlayback.Status.Playing, 0, 1000); return true }
        override fun pause() {}
        override fun stop() { playback.value = null }
    }

    private fun deleted(callId: String) = AgentEvent(null, CallEvents.CALL_DELETED, JsonObject(mapOf("callId" to JsonPrimitive(callId), "channelId" to JsonPrimitive("c1"))))

    @Test
    fun aCallDeletedWithItsMessageEndsItHere() = runTest {
        val media = Media()
        val store = store(Backend(call(), Long.MAX_VALUE / 2), media)
        store.start("c1")
        runCurrent()
        events.emit(deleted("k1"))
        runCurrent()
        assertNull(store.snapshot.value.active)
        assertTrue(media.closed)
        assertEquals(emptyMap<String, Call>(), store.snapshot.value.live)
    }

    @Test
    fun aChannelsCallsAreReadByIdAsTheirCardsShowAndNothingIsListed() = runTest {
        val backend = Backend(call(CallStatus.Ended), Long.MAX_VALUE / 2)
        backend.missing += "old"
        val history = store(backend, Media()).history("c1", backgroundScope, null)
        runCurrent()
        assertEquals("nothing is read before a card asks", emptyList<String>(), backend.asked)
        history.want("k1")
        history.want("k1")
        history.want("old")
        runCurrent()
        assertEquals(listOf("get k1", "get old"), backend.asked)
        assertEquals(setOf("k1"), history.snapshot.value.calls.keys)
        assertEquals(setOf("old"), history.snapshot.value.gone)
        // Held or gone: never asked again.
        history.want("k1")
        history.want("old")
        runCurrent()
        assertEquals(2, backend.asked.size)
        // An update to a call held reads it again.
        events.emit(AgentEvent(null, CallEvents.CALL_UPDATED, JsonObject(mapOf("call" to JsonObject(mapOf("id" to JsonPrimitive("k1"), "channelId" to JsonPrimitive("c1")))))))
        runCurrent()
        assertEquals("get k1", backend.asked.last())
    }

    @Test
    fun aDeletedCallIsGoneAndItsRecordingStops() = runTest {
        val backend = Backend(call(CallStatus.Ended), Long.MAX_VALUE / 2)
        backend.recording = CallRecording("k1", RecordingStatus.Ready, 1000, listOf(RecordingTrack("pme", "me", "audio", "mp4a.40.2", "audio/mp4", 0, 1000, 10, true)))
        val player = Player()
        val history = store(backend, Media()).history("c1", backgroundScope, player)
        history.want("k1")
        runCurrent()
        history.play("k1")
        runCurrent()
        assertEquals("k1", history.snapshot.value.playback?.callId)
        events.emit(deleted("k1"))
        runCurrent()
        assertNull(player.playback.value)
        assertNull(history.snapshot.value.playback)
        assertEquals(emptyMap<String, Call>(), history.snapshot.value.calls)
        assertEquals(setOf("k1"), history.snapshot.value.gone)
        assertNull(history.snapshot.value.recordings["k1"])
    }

    @Test
    fun anOpenChannelsCallGoingOnIsHeldOnOpeningAndAfterAReconnect() = runTest {
        val backend = Backend(call(CallStatus.Ended), Long.MAX_VALUE / 2)
        val store = store(backend, Media())
        val close = store.channelOpen("c1")
        runCurrent()
        assertEquals(listOf("list c1 1"), backend.asked)
        assertEquals("an ended call is no channel's current one", emptyMap<String, Call>(), store.snapshot.value.live)
        // One started while the phone was away is read on the reconnect.
        backend.call = call(CallStatus.Active, startedBy = "them")
        events.emit(AgentEvent(null, AgentEvent.HELLO, JsonObject(emptyMap())))
        runCurrent()
        assertEquals("k1", store.snapshot.value.live["c1"]?.id)
        // Closed, it isn't read again.
        close()
        backend.asked.clear()
        events.emit(AgentEvent(null, AgentEvent.HELLO, JsonObject(emptyMap())))
        runCurrent()
        assertTrue(backend.asked.none { it.startsWith("list") })
    }
}
