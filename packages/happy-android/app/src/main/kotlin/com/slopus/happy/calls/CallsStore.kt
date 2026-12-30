package com.slopus.happy.calls

import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentEvent
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlin.math.max
import kotlin.math.min
import kotlin.time.Duration.Companion.milliseconds
import kotlin.time.TimeMark
import kotlin.time.TimeSource

/**
 * Where this phone's own call stands (the desktop's `HappyCallActivePhase`).
 * [Reconnecting]: the media lost the relay and dials it again, or waits for a
 * credential the relay will take. The call goes on meanwhile: it ends here
 * only when the reader hangs up or the server ends it.
 */
enum class CallPhase { Starting, Connecting, Live, Reconnecting }

/** Only an agent conversation and the current sidebar space are shared. Home has no agent. */
data class AgentCallFocus(val agentId: String?, val sidebarSpaceId: String?)

@Immutable
data class ActiveCall(
    val destination: CallDestination,
    /** null while starting a new call, whose ID the server hasn't said. */
    val callId: String? = null,
    val phase: CallPhase = CallPhase.Starting,
    /** The call as the server last said, once it has. */
    val call: Call? = null,
    val selfParticipantId: String? = null,
    val muted: Boolean = false,
    val microphone: CallMicrophone = CallMicrophone.Opening(),
    /** When the media first connected, epoch ms. */
    val since: Long? = null,
    val peers: Map<String, CallPeerMedia> = emptyMap(),
    val selfSpeaking: Boolean = false,
    /** Whether the voice comes out of the loudspeaker rather than the earpiece or headset. */
    val speaker: Boolean = false,
) {
    val channelId: String? get() = (destination as? CallChannel)?.id
    val agent: CallAgent? get() = (call?.destination ?: destination) as? CallAgent
}

@Immutable
data class CallsSnapshot(
    /** The one call this phone is in, or joining. */
    val active: ActiveCall? = null,
    /** DM calls ringing for the reader, newest first. */
    val incoming: List<Call> = emptyList(),
    /** Every call not yet ended the server told of, by channel: a channel's "call in progress". */
    val live: Map<String, Call> = emptyMap(),
    /** Why the last start, join, leave or decline failed, or why the call dropped. */
    val failure: CallRefusal? = null,
    /** Whether calls are offered here: off, every way into one hides (a call going on keeps its own). */
    val offered: Boolean = true,
    val voice: AgentVoiceConfig = AgentVoiceConfig(),
    /** Shown at account level. A channel screen must never claim an agent failure. */
    val agentFailure: CallRefusal? = null,
)

/** Opens a call's media; the store closes what it returns. */
fun interface CallMediaOpen {
    fun open(session: CallSession, handlers: CallMediaHandlers, scope: CoroutineScope): CallMediaControl
}

/**
 * One connection's calls (the desktop's `callsStore.ts`): the one call this
 * phone is in, with its media, and the DM calls ringing for the reader.
 * `calls.*` events are hints to read a call again; every `hello` reads every
 * call held again. Heartbeats go every 15 s while the media is connected,
 * and the relay's credential is renewed 2 minutes before it expires.
 */
class CallsStore(
    private val backend: CallsBackend,
    events: SharedFlow<AgentEvent>,
    private val scope: CoroutineScope,
    /** The reader's user ID. */
    private val me: () -> String?,
    private val mediaOpen: CallMediaOpen,
    /** Whether a channel is a DM, where known. */
    private val isDm: (channelId: String) -> Boolean? = { null },
    private val now: () -> Long = System::currentTimeMillis,
    private val newId: () -> String = AgentClient::newId,
    /** Whether calls are offered from the start ([availableUpdate]). */
    offered: Boolean = true,
    private val refreshVoiceOffer: suspend () -> VoicePlugin? = { null },
) {
    private val state = MutableStateFlow(CallsSnapshot(offered = offered))
    private val events = events
    val snapshot: StateFlow<CallsSnapshot> = state.asStateFlow()

    private val lock = Any()
    private val calls = LinkedHashMap<String, Call>()
    private val declined = HashSet<String>()
    private val reading = HashMap<String, Boolean>()
    @Volatile private var attempt: Attempt? = null
    private var ringTimer: Job? = null
    private var lastAgentDial: TimeMark? = null
    @Volatile private var available = offered
    @Volatile private var closed = false

    /** The call this phone is in, with everything it holds for it. */
    private inner class Attempt(val destination: CallDestination) {
        val job = SupervisorJob(this@CallsStore.scope.coroutineContext[Job])
        val work = CoroutineScope(this@CallsStore.scope.coroutineContext + job)
        var callId: String? = null
        var session: CallSession? = null
        var media: CallMediaControl? = null
        var heartbeat: Job? = null
        var renew: Job? = null
        val view = MutableStateFlow<AgentCallFocus?>(null)
        /** Credentials asked for in a row without the relay taking one; reset once connected. */
        var retries = 0
    }

    init {
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            events.collect { event ->
                when (event.type) {
                    AgentEvent.HELLO -> reconcile()
                    CallEvents.CALL_UPDATED -> {
                        val call = Call.parse(event.data["call"])
                        if (call?.destination is CallAgent) {
                            // The caller alone follows its agent call. End takes effect without waiting for a GET.
                            if (attempt?.callId == call.id) callTake(call)
                        } else CallEvents.callId(event.type, event.data)?.let(::callRead)
                    }
                    CallEvents.CALL_DELETED -> CallEvents.callId(event.type, event.data)?.let(::callDrop)
                }
            }
        }
    }

    /** Forgets a call deleted with its message: it rings no more, and the phone is out of it if it was in. */
    private fun callDrop(callId: String) {
        val current = synchronized(lock) {
            calls.remove(callId)
            attempt?.takeIf { it.callId == callId }
        }
        if (current != null) attemptEnd(current) else incomingUpdate()
    }

    // --- Reading ---------------------------------------------------------

    /** Reads the call again; a read asked for while one runs runs once more after it. */
    fun callRead(callId: String) {
        synchronized(lock) {
            if (callId in reading) { reading[callId] = true; return }
            reading[callId] = false
        }
        scope.launch {
            try {
                val call = backend.call(callId)
                if (call == null) agentGone(callId, CallRefusal.NotFound) else if (call.id == callId) callTake(call)
            } catch (e: CancellationException) {
                throw e
            } catch (e: CallException) {
                agentGone(callId, e.refusal)
            } catch (_: Exception) {
            } finally {
                val again = synchronized(lock) { reading.remove(callId) == true }
                if (again && !closed) callRead(callId)
            }
        }
    }

    private fun agentGone(callId: String, refusal: CallRefusal) {
        val current = attempt ?: return
        if (current.destination is CallAgent && current.callId == callId && refusal.terminal) {
            attemptEnd(current, refusal)
        }
    }

    private val CallRefusal.terminal: Boolean get() = moot || this == CallRefusal.Forbidden || this == CallRefusal.NotFound

    /** Server removed this participation. Stop audio first. A final GET can distinguish a spoken hangup from a failure. */
    private fun agentEnded(current: Attempt, refusal: CallRefusal) {
        val id = current.callId ?: return
        attemptEnd(current, refusal.takeUnless { it.moot })
        if (refusal.moot) scope.launch {
            val final = try { backend.call(id) } catch (_: CallException) { null }
            if (final?.id == id && final.endReason == CallEndReason.Failed) {
                state.update { if (it.active == null) it.copy(agentFailure = CallRefusal.Failed) else it }
            }
        }
    }

    /** A recorded track's bytes, for [MediaCallRecordingPlayer]. */
    suspend fun recordingTrack(callId: String, participantId: String, track: String): ByteArray = backend.track(callId, participantId, track)

    /** A channel's calls and recordings for its page; the page closes it. */
    fun history(channelId: String, scope: CoroutineScope, player: CallRecordingPlayer?): CallHistory =
        CallHistory(backend, events, channelId, scope, player)

    /** Reads [callId] now and takes it, as a ringing push arrives; null where the server has no such call. Throws where it couldn't be read. */
    suspend fun callFetch(callId: String): Call? = backend.call(callId)?.also(::callTake)

    /** The channels whose pages are open, each with how many: read again on every `hello`. */
    private val open = HashMap<String, Int>()

    /**
     * A channel's page is open until the returned close: whether a call goes
     * on there is read now and on every reconnect, so its banner shows before
     * any card or event does. Only for that: its history is its messages'.
     */
    fun channelOpen(channelId: String): () -> Unit {
        synchronized(lock) { open[channelId] = (open[channelId] ?: 0) + 1 }
        channelRead(channelId)
        var closed = false
        return {
            synchronized(lock) {
                if (!closed) {
                    closed = true
                    val left = (open[channelId] ?: 1) - 1
                    if (left > 0) open[channelId] = left else open.remove(channelId)
                }
            }
        }
    }

    /** Reads the newest call in [channelId] (`limit=1`; a channel has at most one going on) and holds it as its current one unless it ended. */
    fun channelRead(channelId: String) {
        if (!available) return
        scope.launch {
            val newest = try { backend.history(channelId, limit = 1).first.firstOrNull() } catch (e: CancellationException) { throw e } catch (_: Exception) { null }
            newest?.let(::callTake)
        }
    }

    private fun reconcile() {
        val (ids, channels) = synchronized(lock) { calls.keys.toMutableSet().also { set -> attempt?.callId?.let(set::add) } to open.keys.toList() }
        ids.forEach(::callRead)
        attempt?.takeIf { it.destination is CallAgent && it.session != null }?.let { renewAfter(it, 0) }
        channels.forEach(::channelRead)
    }

    /** Takes a call as the server answered it. */
    fun callTake(call: Call) {
        if (closed) return
        val current: Attempt?
        synchronized(lock) {
            current = attempt
            if (call.destination is CallAgent) {
                if (current?.destination !is CallAgent || current.callId != call.id) return
            } else {
                if (current?.callId == call.id && current.destination is CallAgent) return
                if (call.status == CallStatus.Ended) calls.remove(call.id) else calls[call.id] = call
            }
        }
        val active = state.value.active
        if (current != null && current.callId == call.id && active != null) {
            val self = call.participants.firstOrNull { it.participantId == active.selfParticipantId }
            // Ended, or left from somewhere else: over here too.
            if (call.status == CallStatus.Ended || (self != null && self.leftAt != null)) {
                attemptEnd(current, if (call.endReason == CallEndReason.Failed) CallRefusal.Failed else null)
                return
            }
            // An answered DM call is over for the reader once everyone else hung up; the server keeps it until they do.
            val viewer = me()
            if (call.answeredAt != null && call.destination is CallChannel && isDm(call.destination.id) == true && call.present.none { it.userId != viewer }) {
                attemptEnd(current)
                leaveSend(call.id)
                return
            }
            activeUpdate { it.copy(call = call) }
            current.media?.participantsUpdate(othersOf(call, active.selfParticipantId))
        }
        incomingUpdate()
    }

    // --- Ringing ---------------------------------------------------------

    /** Until when the call rings for the reader, null where it doesn't. */
    private fun ringsUntil(call: Call): Long? {
        val viewer = me() ?: return null
        if (!available || call.status != CallStatus.Ringing || call.startedBy == viewer || call.id in declined ||
            viewer in call.declinedBy || call.id == attempt?.callId || call.present.any { it.userId == viewer }
        ) return null
        val until = call.startedAt + RING_MS
        return until.takeIf { it > now() }
    }

    private fun incomingUpdate() {
        val (ringing, next, live) = synchronized(lock) {
            var next: Long? = null
            val ringing = calls.values.mapNotNull { call -> ringsUntil(call)?.let { until -> next = min(next ?: until, until); call } }
                .sortedByDescending { it.startedAt }
            val live = if (available || attempt != null) calls.values.mapNotNull { call -> call.channelId?.let { it to call } }.toMap() else emptyMap()
            Triple(ringing, next, live)
        }
        state.update { it.copy(incoming = ringing, live = live) }
        ringTimer?.cancel()
        ringTimer = next?.let { at -> scope.launch { delay(max(0, at - now())); incomingUpdate() } }
    }

    // --- The call this phone is in --------------------------------------

    private fun activeUpdate(change: (ActiveCall) -> ActiveCall) = state.update { snap -> snap.active?.let { snap.copy(active = change(it)) } ?: snap }

    private fun attemptEnd(current: Attempt, failure: CallRefusal? = null) {
        synchronized(lock) {
            if (attempt !== current) return
            attempt = null
        }
        current.heartbeat?.cancel()
        current.renew?.cancel()
        current.media?.close()
        current.job.cancel()
        state.update {
            if (current.destination is CallAgent) it.copy(active = null, agentFailure = failure)
            else it.copy(active = null, failure = failure ?: it.failure)
        }
        incomingUpdate()
    }

    private fun leaveSend(callId: String) {
        scope.launch {
            try {
                backend.leave(callId, newId())?.let(::callTake)
            } catch (e: CancellationException) {
                throw e
            } catch (e: CallException) {
                if (!closed && !e.refusal.moot) state.update { it.copy(failure = e.refusal) }
            }
        }
    }

    /** Tells the server this phone is still in its call; the relay reports no presence, so these are it. */
    private fun heartbeatStart(current: Attempt) {
        if (current.heartbeat != null) return
        current.heartbeat = current.work.launch {
            while (isActive) {
                val callId = current.callId ?: break
                try {
                    backend.heartbeat(callId)
                } catch (e: CancellationException) {
                    throw e
                } catch (e: CallException) {
                    // The server no longer has this phone in the call: it is over here.
                    if (current.destination is CallAgent && e.refusal.terminal) { agentEnded(current, e.refusal); break }
                    if (e.refusal.moot) { attemptEnd(current, e.refusal); break }
                    // A server without heartbeats stops being told; any other miss waits for the next.
                    if (e.refusal == CallRefusal.NotFound) break
                }
                delay(HEARTBEAT_MS)
            }
        }
    }

    private fun heartbeatStop(current: Attempt) {
        current.heartbeat?.cancel()
        current.heartbeat = null
    }

    /**
     * Asks for the relay's next credential after [delayMs], for as long as
     * the call lasts, and hands it to the media, which dials again where it
     * must. No longer in the call: over here. Any other miss asks again.
     */
    private fun renewAfter(current: Attempt, delayMs: Long) {
        current.renew?.cancel()
        current.renew = current.work.launch {
            delay(delayMs)
            val callId = current.callId ?: return@launch
            try {
                val renewed = backend.token(callId)
                if (attempt !== current) return@launch
                val previous = current.session ?: return@launch
                if (renewed.participantId != previous.participantId || !renewed.key.contentEquals(previous.key)) {
                    attemptEnd(current, CallRefusal.Failed)
                    leaveSend(callId)
                    return@launch
                }
                current.session = renewed
                current.media?.relayUpdate(renewed.relay)
                renewSchedule(current)
            } catch (e: CancellationException) {
                throw e
            } catch (e: CallException) {
                if (attempt !== current) return@launch
                if (current.destination is CallAgent && e.refusal.terminal) agentEnded(current, e.refusal)
                else if (e.refusal.moot) attemptEnd(current, e.refusal) else renewRetry(current)
            }
        }
    }

    private fun renewSchedule(current: Attempt) {
        val session = current.session ?: return
        renewAfter(current, max(5_000, session.relay.expiresAt - RELAY_RENEW_LEAD_MS - now()))
    }

    private fun renewRetry(current: Attempt) {
        val delayMs = if (current.retries == 0) 0 else min(RENEW_RETRY_MAX_MS, RENEW_RETRY_MIN_MS shl (current.retries - 1).coerceAtMost(10))
        current.retries += 1
        renewAfter(current, delayMs)
    }

    private fun handlersOf(current: Attempt) = object : CallMediaHandlers {
        override fun linkUpdated(status: CallLinkStatus) {
            if (attempt !== current) return
            when (status) {
                CallLinkStatus.Connected -> {
                    current.retries = 0
                    heartbeatStart(current)
                    activeUpdate { it.copy(phase = CallPhase.Live, since = it.since ?: now()) }
                }
                CallLinkStatus.Connecting -> activeUpdate { it.copy(phase = if (it.since == null) CallPhase.Connecting else CallPhase.Reconnecting) }
                CallLinkStatus.Reconnecting -> {
                    if (current.destination is CallAgent && state.value.active?.phase != CallPhase.Reconnecting) renewAfter(current, 0)
                    activeUpdate { it.copy(phase = CallPhase.Reconnecting) }
                }
                is CallLinkStatus.Refused -> {
                    // The call goes on: a fresh credential, or the server saying it's over, decides what's next.
                    activeUpdate { it.copy(phase = if (it.since == null) CallPhase.Connecting else CallPhase.Reconnecting) }
                    renewRetry(current)
                }
            }
            // Presence is said only while the relay has this phone.
            if (status != CallLinkStatus.Connected) heartbeatStop(current)
        }

        override fun microphoneUpdated(microphone: CallMicrophone) {
            if (attempt !== current) return
            activeUpdate { it.copy(microphone = microphone, selfSpeaking = if (microphone == CallMicrophone.On) it.selfSpeaking else false) }
        }

        override fun peerUpdated(participantId: String, peer: CallPeerMedia?) {
            if (attempt !== current) return
            activeUpdate { active ->
                if (active.peers[participantId] == peer) active
                else active.copy(peers = if (peer == null) active.peers - participantId else active.peers + (participantId to peer))
            }
        }

        override fun selfSpeakingUpdated(speaking: Boolean) {
            if (attempt !== current) return
            activeUpdate { if (it.selfSpeaking == speaking) it else it.copy(selfSpeaking = speaking) }
        }
    }

    /** Joins through [send], which answers the call and this phone's session, then opens the media. */
    /** No view while paused. An explicit view with a null agent clears conversation focus. */
    fun viewChanged(callId: String, view: AgentCallFocus?) {
        val current = attempt ?: return
        if (current.destination is CallAgent && current.callId == callId) current.view.value = view
    }

    private suspend fun join(destination: CallDestination, callId: String?, initialView: AgentCallFocus? = null, send: suspend () -> CallJoined) {
        if (closed) throw CallException(CallRefusal.Failed)
        if (!available) throw CallException(CallRefusal.Unavailable)
        if (destination is CallChannel) leave()
        val current = Attempt(destination)
        synchronized(lock) {
            if (attempt != null) {
                current.job.cancel()
                return
            }
            attempt = current
            callId?.let(declined::remove)
        }
        state.update { it.copy(failure = null, agentFailure = null, active = ActiveCall(destination, callId)) }
        incomingUpdate()
        val joined = try {
            send()
        } catch (e: CancellationException) {
            attemptEnd(current)
            throw e
        } catch (e: CallException) {
            attemptEnd(current, e.refusal)
            throw e
        }
        if (attempt !== current) {
            // Left, or replaced, while the server answered.
            leaveSend(joined.call.id)
            return
        }
        val received = joined.call.destination
        if (when (destination) {
                is CallAgent -> received !is CallAgent || (destination.id != null && received.id != destination.id)
                is CallChannel -> received != destination
            }
        ) {
            attemptEnd(current, CallRefusal.Failed)
            leaveSend(joined.call.id)
            throw CallException(CallRefusal.Failed)
        }
        current.callId = joined.call.id
        current.session = joined.session
        if (initialView != null) current.work.launch {
            // Serial collection of a StateFlow keeps only the newest view while one POST is in flight.
            var last = initialView
            current.view.collect { view ->
                if (view == null || view == last) return@collect
                last = view
                try {
                    backend.focus(joined.call.id, view)
                } catch (_: CallException) {
                    // Best effort. A missed view is independent of call state and media.
                }
            }
        }
        activeUpdate { it.copy(callId = joined.call.id, call = joined.call, selfParticipantId = joined.session.participantId, phase = CallPhase.Connecting) }
        callTake(joined.call)
        if (attempt !== current) return
        renewSchedule(current)
        val media = try {
            mediaOpen.open(joined.session, handlersOf(current), current.work)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            val refusal = (e as? CallException)?.refusal ?: CallRefusal.Failed
            if (attempt === current) {
                attemptEnd(current, refusal)
                leaveSend(joined.call.id)
            }
            throw CallException(refusal)
        }
        if (attempt !== current) {
            media.close()
            return
        }
        current.media = media
        media.mutedUpdate(state.value.active?.muted ?: false)
        state.value.active?.call?.let { media.participantsUpdate(othersOf(it, joined.session.participantId)) }
    }

    /** Starts the channel's call, or joins the one going on there, leaving any other first. Returns once the media is open. */
    suspend fun start(channelId: String) {
        val id = newId()
        join(CallChannel(channelId), null) { backend.start(channelId, id) }
    }

    /** Do not cancel an in-flight start when the user moves to another screen. */
    fun placeAgentCall(agent: CallAgent, sidebarSpaceId: String?, quote: VoicePlugin) {
        // The first refusal can arrive before the second tap or even before the button recomposes.
        synchronized(lock) {
            if (closed || attempt != null) return
            if (state.value.voice.offer == quote) {
                if (lastAgentDial?.elapsedNow()?.let { it < 350.milliseconds } == true) return
                lastAgentDial = TimeSource.Monotonic.markNow()
            }
        }
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            try {
                startAgent(agent, sidebarSpaceId, quote)
            } catch (error: CallException) {
                if (!closed && state.value.active == null) state.update { it.copy(agentFailure = error.refusal) }
            }
        }
    }

    /** One start. This phone never joins, rings, or retries an agent call by starting another. */
    suspend fun startAgent(agent: CallAgent, sidebarSpaceId: String?, quote: VoicePlugin) {
        val offered = state.value.voice.offer ?: throw CallException(CallRefusal.VoiceDisabled)
        if (quote != offered) throw CallException(CallRefusal.VoiceRate(offered))
        join(agent, null, AgentCallFocus(agent.id, sidebarSpaceId)) {
            try {
                backend.startAgent(agent.id, sidebarSpaceId, newId(), quote)
            } catch (error: CallException) {
                if (error.refusal != CallRefusal.VoiceChanged) throw error
                // Keep the attempt reserved while refreshing. Only another tap may issue another POST.
                val fresh = refreshVoiceOffer()
                state.update { snapshot ->
                    if (snapshot.voice.offer != quote) snapshot
                    else snapshot.copy(voice = snapshot.voice.copy(offer = fresh))
                }
                val current = state.value.voice.offer ?: throw CallException(CallRefusal.VoiceDisabled)
                throw CallException(CallRefusal.VoiceRate(current))
            }
        }
    }

    /** Joins a call by its ID, such as one ringing, leaving any other first. */
    suspend fun join(callId: String, channelId: String? = null) {
        val known = synchronized(lock) { calls[callId] }
        val channel = channelId ?: known?.channelId ?: backend.call(callId)?.also(::callTake)?.channelId ?: throw CallException(CallRefusal.Ended)
        val id = newId()
        join(CallChannel(channel), callId) { backend.join(callId, id) }
    }

    /** Leaves at once; the server is told in the background. */
    fun leave() {
        val current = synchronized(lock) { attempt } ?: return
        val callId = current.callId
        attemptEnd(current)
        if (callId != null) leaveSend(callId)
    }

    /** Stops a call ringing for the reader. */
    fun decline(callId: String) {
        if (closed) return
        synchronized(lock) { if (!declined.add(callId)) return }
        state.update { it.copy(failure = null) }
        incomingUpdate()
        scope.launch {
            try {
                backend.decline(callId, newId())?.let(::callTake)
            } catch (e: CancellationException) {
                throw e
            } catch (e: CallException) {
                if (!closed && !e.refusal.moot) state.update { it.copy(failure = e.refusal) }
            }
        }
    }

    fun muted(muted: Boolean) {
        val active = state.value.active ?: return
        if (active.muted == muted) return
        activeUpdate { it.copy(muted = muted, selfSpeaking = if (muted) false else it.selfSpeaking) }
        attempt?.media?.mutedUpdate(muted)
    }

    fun speaker(on: Boolean) = activeUpdate { it.copy(speaker = on) }

    /** Asks for the microphone again while it is unavailable, keeping the call. */
    fun microphoneRetry() {
        val active = state.value.active ?: return
        val microphone = active.microphone as? CallMicrophone.Unavailable ?: return
        val media = attempt?.media ?: return
        activeUpdate { it.copy(microphone = CallMicrophone.Opening(after = microphone.refusal)) }
        media.microphoneRetry()
    }

    /** A voice's level, 0 to 1; null for the reader's own. */
    fun level(participantId: String?): Float = attempt?.media?.level(participantId) ?: 0f

    fun stats(): CallMediaStats? = attempt?.media?.stats()

    fun failureDismiss() = state.update { it.copy(failure = null) }
    fun agentFailureDismiss() = state.update { it.copy(agentFailure = null) }

    /**
     * Whether calls are offered here. Off, nothing rings and nothing new is
     * started or joined; a call going on runs to its end. Back on, the calls
     * it knows are read again.
     */
    fun availableUpdate(next: Boolean, voice: AgentVoiceConfig = AgentVoiceConfig()) {
        if (closed) return
        state.update { it.copy(offered = next, voice = if (next) voice else voice.copy(offer = null)) }
        if (available == next) return
        available = next
        incomingUpdate()
        if (next) reconcile()
    }

    val isAvailable: Boolean get() = available

    /** Ends a call going on and tells the server, as the session closes: [close], waiting for the leave. */
    suspend fun closeLeaving() {
        val current = synchronized(lock) { attempt }
        val callId = current?.callId
        if (current != null) attemptEnd(current)
        close()
        if (callId == null) return
        try {
            backend.leave(callId, newId())
        } catch (e: CancellationException) {
            throw e
        } catch (_: CallException) {
            // The server ends it on missed heartbeats anyway.
        }
    }

    fun close() {
        if (closed) return
        leave()
        closed = true
        ringTimer?.cancel()
    }

    companion object {
        /** How long a DM rings before the server calls it missed. */
        const val RING_MS = 45_000L
        const val HEARTBEAT_MS = 15_000L
        /** How long before the relay's credential expires a new one is asked for. */
        const val RELAY_RENEW_LEAD_MS = 120_000L
        private const val RENEW_RETRY_MIN_MS = 2_000L
        private const val RENEW_RETRY_MAX_MS = 30_000L

        /** Everyone in [call] but [self] who hasn't left, by participant ID, with the broadcast the call lists for them. */
        fun othersOf(call: Call, self: String?): Map<String, String> = call.present.filter { it.participantId != self }.associate { it.participantId to it.broadcast }
    }
}
