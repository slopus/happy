package com.slopus.happy.calls

import com.slopus.happy.agent.AgentEvent
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** A call's recording as a channel's page holds it. */
sealed interface RecordingState {
    data object Loading : RecordingState
    data class Loaded(val recording: CallRecording) : RecordingState
    data object Missing : RecordingState
}

/** The one recording a channel's page plays, or has paused. */
data class CallPlayback(val callId: String, val status: Status, val positionMs: Long, val totalMs: Long) {
    enum class Status { Loading, Playing, Paused }
}

data class CallHistorySnapshot(
    /** The calls the channel's `call` messages stand for, read so far, by ID. */
    val calls: Map<String, Call> = emptyMap(),
    /** Calls the server has no more: deleted, or never found. Their messages say "Call unavailable". */
    val gone: Set<String> = emptySet(),
    val recordings: Map<String, RecordingState> = emptyMap(),
    val playback: CallPlayback? = null,
    /** The call whose recording last failed to play. */
    val playbackFailed: String? = null,
)

/**
 * The calls one channel's `call` messages stand for, and their recordings,
 * for its page's cards. Nothing lists them: each is read by its ID when its
 * message's card first shows ([want]), then kept by the `calls.*` events,
 * each a hint to read that call, or its recording, again; `hello` reads
 * every one held again. A call deleted with its message is gone, and its
 * recording stops if it played. Its [player] plays one recording at a time.
 */
class CallHistory internal constructor(
    private val backend: CallsBackend,
    events: SharedFlow<AgentEvent>,
    private val channelId: String,
    private val scope: CoroutineScope,
    private val player: CallRecordingPlayer?,
) {
    private val state = MutableStateFlow(CallHistorySnapshot())
    val snapshot: StateFlow<CallHistorySnapshot> = state.asStateFlow()
    private val job: Job
    /** Calls asked for and not yet answered. */
    private val reading = HashSet<String>()

    init {
        job = scope.launch {
            events.collect { event ->
                when (event.type) {
                    AgentEvent.HELLO -> state.value.calls.keys.forEach { scope.launch { callRead(it) } }
                    CallEvents.CALL_UPDATED -> CallEvents.callId(event.type, event.data)?.let { id ->
                        if (CallEvents.channelId(event.data) == channelId || id in state.value.calls) callRead(id)
                    }
                    CallEvents.RECORDING_UPDATED -> CallEvents.callId(event.type, event.data)?.let { id ->
                        if (id in state.value.calls) recordingRead(id)
                    }
                    CallEvents.CALL_DELETED -> CallEvents.callId(event.type, event.data)?.let(::drop)
                }
            }
        }
        player?.let { p -> scope.launch { p.playback.collect { playback -> state.update { it.copy(playback = playback?.takeIf { pb -> pb.callId in it.calls }) } } } }
    }

    /** Reads [callId] once, as its message's card shows: a call held, gone or being read is left as it is. */
    fun want(callId: String) {
        val snap = state.value
        if (callId in snap.calls || callId in snap.gone) return
        synchronized(reading) { if (!reading.add(callId)) return }
        scope.launch {
            try { callRead(callId) } finally { synchronized(reading) { reading.remove(callId) } }
        }
    }

    private suspend fun callRead(callId: String) {
        val call = try {
            backend.call(callId)
        } catch (e: CancellationException) {
            throw e
        } catch (e: CallException) {
            // Refused (no longer the reader's to see) is as gone as not found; anything else is asked again later.
            if (e.refusal == CallRefusal.Forbidden) drop(callId)
            return
        } catch (_: Exception) {
            return
        }
        if (call == null) return drop(callId)
        take(call)
        if (call.outcome == CallOutcome.Connected) recordingRead(callId)
    }

    /** Takes a call as the server last said it, from the page's own store too. */
    fun take(call: Call) {
        if (call.channelId != channelId) return
        state.update { old -> old.copy(calls = old.calls + (call.id to call), gone = old.gone - call.id) }
    }

    /** Forgets a call the server has no more, and stops its recording if it plays. */
    private fun drop(callId: String) {
        if (state.value.playback?.callId == callId) player?.stop()
        state.update { old ->
            old.copy(
                calls = old.calls - callId, gone = old.gone + callId, recordings = old.recordings - callId,
                playback = old.playback?.takeUnless { it.callId == callId }, playbackFailed = old.playbackFailed?.takeUnless { it == callId },
            )
        }
    }

    private suspend fun recordingRead(callId: String) {
        if (state.value.recordings[callId] == null) state.update { it.copy(recordings = it.recordings + (callId to RecordingState.Loading)) }
        val recording = try {
            backend.recording(callId)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            null
        }
        // Deleted meanwhile: nothing to keep.
        state.update { if (callId in it.gone) it else it.copy(recordings = it.recordings + (callId to (recording?.let(RecordingState::Loaded) ?: RecordingState.Missing))) }
    }

    /** Plays a ready recording, every voice at its offset; another one stops. Playing the one paused resumes it. */
    fun play(callId: String) {
        val recording = (state.value.recordings[callId] as? RecordingState.Loaded)?.recording?.takeIf { it.playable } ?: return
        val player = player ?: return
        state.update { it.copy(playbackFailed = null) }
        scope.launch {
            if (!player.play(recording)) state.update { it.copy(playbackFailed = callId) }
        }
    }

    fun pause() {
        player?.pause()
    }

    fun close() {
        job.cancel()
        player?.stop()
    }
}
