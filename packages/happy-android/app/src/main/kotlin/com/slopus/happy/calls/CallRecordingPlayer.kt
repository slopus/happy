package com.slopus.happy.calls

import android.media.AudioAttributes
import android.media.MediaPlayer
import android.os.SystemClock
import android.util.Log
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

/** Plays one call's recording at a time. */
interface CallRecordingPlayer {
    val playback: StateFlow<CallPlayback?>
    /** Plays [recording] from where it was paused, else from its start; false where it couldn't. */
    suspend fun play(recording: CallRecording): Boolean
    fun pause()
    fun stop()
}

/**
 * A recording as its call was heard: each participant's recorded track (a
 * fragmented MP4 the recorder wrote) downloaded once into [cacheDir] and
 * played by its own [MediaPlayer], started [RecordingTrack.startOffsetMs]
 * after the call's start, so the voices line up as they spoke.
 */
class MediaCallRecordingPlayer(
    /** A recorded track's bytes (`GET /v0/calls/:id/recording/tracks/:participantId/:track`). */
    private val read: suspend (callId: String, participantId: String, track: String) -> ByteArray,
    private val cacheDir: File,
) : CallRecordingPlayer {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val state = MutableStateFlow<CallPlayback?>(null)
    override val playback: StateFlow<CallPlayback?> = state.asStateFlow()

    private class Voice(val track: RecordingTrack, val player: MediaPlayer)

    private var callId: String? = null
    private var voices: List<Voice> = emptyList()
    private var positionMs = 0L
    private var startedAt = 0L
    private var running: Job? = null

    override suspend fun play(recording: CallRecording): Boolean {
        if (callId == recording.callId && voices.isNotEmpty()) {
            resume(recording.playMs)
            return true
        }
        stop()
        callId = recording.callId
        state.value = CallPlayback(recording.callId, CallPlayback.Status.Loading, 0, recording.playMs)
        val prepared = try {
            withContext(Dispatchers.IO) {
                recording.tracks.filter { it.size > 0 }.map { track ->
                    val file = fetch(recording.callId, track)
                    Voice(track, MediaPlayer().apply {
                        setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
                        setDataSource(file.path)
                        prepare()
                    })
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Log.w(TAG, "A recording didn't load", e)
            if (callId == recording.callId) { state.value = null; callId = null }
            return false
        }
        if (callId != recording.callId) {
            prepared.forEach { it.player.release() }
            return true
        }
        voices = prepared
        positionMs = 0
        resume(recording.playMs)
        return true
    }

    /** The track's bytes, kept once finished and whole. */
    private suspend fun fetch(callId: String, track: RecordingTrack): File {
        val dir = File(cacheDir, callId).apply { mkdirs() }
        val file = File(dir, "${track.participantId}-${track.track}.mp4")
        if (track.finished && file.length() == track.size) return file
        val bytes = read(callId, track.participantId, track.track)
        val part = File(dir, file.name + ".part")
        part.writeBytes(bytes)
        if (!part.renameTo(file)) throw java.io.IOException("Couldn't keep the recording")
        return file
    }

    private fun resume(totalMs: Long) {
        val id = callId ?: return
        running?.cancel()
        startedAt = SystemClock.elapsedRealtime() - positionMs
        state.value = CallPlayback(id, CallPlayback.Status.Playing, positionMs, totalMs)
        running = scope.launch {
            val waiting = voices.toMutableList()
            while (isActive) {
                val at = SystemClock.elapsedRealtime() - startedAt
                val due = waiting.filter { at >= it.track.startOffsetMs }
                for (voice in due) {
                    val into = at - voice.track.startOffsetMs
                    if (into < voice.player.duration) {
                        voice.player.seekTo(into.toInt())
                        voice.player.start()
                    }
                    waiting -= voice
                }
                if (at >= totalMs && voices.none { it.player.isPlaying }) {
                    stop()
                    break
                }
                state.value = CallPlayback(id, CallPlayback.Status.Playing, at.coerceAtMost(totalMs), totalMs)
                delay(TICK_MS)
            }
        }
    }

    override fun pause() {
        val current = state.value ?: return
        if (current.status != CallPlayback.Status.Playing) return
        running?.cancel()
        positionMs = SystemClock.elapsedRealtime() - startedAt
        voices.forEach { if (it.player.isPlaying) it.player.pause() }
        state.value = current.copy(status = CallPlayback.Status.Paused, positionMs = positionMs)
    }

    override fun stop() {
        running?.cancel()
        running = null
        voices.forEach { it.player.release() }
        voices = emptyList()
        callId = null
        positionMs = 0
        state.value = null
    }

    private companion object {
        const val TAG = "HappyCalls"
        const val TICK_MS = 100L
    }
}
