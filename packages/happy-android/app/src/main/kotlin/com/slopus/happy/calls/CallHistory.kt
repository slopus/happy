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
    /** The channel's calls, newest first, one going on among them. */
    val calls: List<Call> = emptyList(),
    val loaded: Boolean = false,
    val recordings: Map<String, RecordingState> = emptyMap(),
    val playback: CallPlayback? = null,
    /** The call whose recording last failed to play. */
    val playbackFailed: String? = null,
)

/**
 * One channel's calls and their recordings, for its page's cards (desktop's
 * callsHistoryStore): the newest page as it opens, then `calls.*` events,
 * each a hint to read that call, or its recording, again. Its [player]
 * plays one recording at a time.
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

    init {
        job = scope.launch {
            read()
            events.collect { event ->
                when (event.type) {
                    AgentEvent.HELLO -> read()
                    CallEvents.CALL_UPDATED -> if (CallEvents.channelId(event.data) == channelId) {
                        CallEvents.callId(event.type, event.data)?.let { callRead(it) }
                    }
                    CallEvents.RECORDING_UPDATED -> CallEvents.callId(event.type, event.data)?.let { id ->
                        if (state.value.calls.any { it.id == id }) recordingRead(id)
                    }
                }
            }
        }
        player?.let { p -> scope.launch { p.playback.collect { playback -> state.update { it.copy(playback = playback?.takeIf { pb -> it.calls.any { c -> c.id == pb.callId } }) } } } }
    }

    private suspend fun read() {
        try {
            val (calls, _) = backend.history(channelId, limit = PAGE)
            state.update { old -> old.copy(calls = (calls + old.calls.filter { kept -> calls.none { it.id == kept.id } }).sortedByDescending { it.startedAt }, loaded = true) }
            for (call in calls) if (call.outcome == CallOutcome.Connected && state.value.recordings[call.id] !is RecordingState.Loaded) recordingRead(call.id)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            state.update { it.copy(loaded = true) }
        }
    }

    private suspend fun callRead(callId: String) {
        val call = try { backend.call(callId) } catch (e: CancellationException) { throw e } catch (_: Exception) { return } ?: return
        take(call)
        if (call.outcome == CallOutcome.Connected) recordingRead(callId)
    }

    /** Takes a call as the server last said it, from the page's own store too. */
    fun take(call: Call) {
        if (call.channelId != channelId) return
        state.update { old -> old.copy(calls = (old.calls.filter { it.id != call.id } + call).sortedByDescending { it.startedAt }) }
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
        state.update { it.copy(recordings = it.recordings + (callId to (recording?.let(RecordingState::Loaded) ?: RecordingState.Missing))) }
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

    companion object {
        const val PAGE = 20
    }
}
