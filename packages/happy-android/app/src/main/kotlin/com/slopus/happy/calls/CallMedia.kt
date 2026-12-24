package com.slopus.happy.calls

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.launch
import java.util.concurrent.atomic.AtomicLong
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

/*
 * A call's media, the desktop's `callMedia.ts` on Android: the microphone
 * (VOICE_COMMUNICATION, with the platform's echo canceller and noise
 * suppressor) encoded to AAC-LC by MediaCodec, sealed and published as this
 * participant's hang broadcast; every other listed participant's broadcast
 * read, opened, decoded and mixed into one voice-call AudioTrack. The
 * platform pieces are behind [CallAudio], so everything else here runs on the
 * JVM in tests.
 */

/** The call's audio runs at this rate, mono. */
const val CALL_SAMPLE_RATE = 48_000
/** One microphone read: 20 ms. */
const val CALL_CAPTURE_SAMPLES = 960

/** One encoded access unit, its timestamp in microseconds. */
class EncodedAudio(val timestampUs: Long, val payload: ByteArray)

/** The microphone, open; [close] releases it. */
interface CallCapture {
    fun close()
}

/** An encoder for the reader's voice. Called from one thread. */
interface CallEncoder {
    /** The codec as the catalog names it: `mp4a.40.2` or `opus`. */
    val codec: String
    /** The decoder's configuration the catalog states (AAC's AudioSpecificConfig), once the encoder has said it. */
    val description: ByteArray?
    /** Takes [samples] of 16-bit PCM at [timestampUs]; returns whatever access units are done. */
    fun encode(samples: ShortArray, count: Int, timestampUs: Long): List<EncodedAudio>
    /** Drops what it holds, after a gap (muted, or the microphone back). */
    fun reset()
    fun close()
}

/** A decoder for someone's voice: access units in, mono 16-bit PCM at [CALL_SAMPLE_RATE] out. */
interface CallDecoder {
    fun decode(payload: ByteArray, timestampUs: Long): ShortArray
    fun close()
}

/** Everyone's voices, mixed and played. Thread-safe. */
interface CallPlayout {
    fun push(participantId: String, samples: ShortArray)
    fun remove(participantId: String)
    fun close()
}

/** The platform's audio: Android's on a phone, fakes in tests. */
interface CallAudio {
    /**
     * Opens the microphone, calling [onSamples] from its own thread with
     * [CALL_CAPTURE_SAMPLES] at a time, and [onLost] once if it stops. Throws
     * a [CallException] ([CallRefusal.Microphone]) where it can't be opened.
     */
    fun capture(onSamples: (ShortArray, Int) -> Unit, onLost: () -> Unit): CallCapture

    /** An encoder for the first of [codecs] this phone can encode, null for none. */
    fun encoder(codecs: List<String>): CallEncoder?

    /** A decoder for [rendition], null where the phone has none. */
    fun decoder(rendition: CallRendition): CallDecoder?

    fun playout(): CallPlayout

    /** The audio clock in ms, for the timeline after a gap. */
    fun nowMs(): Long = System.nanoTime() / 1_000_000
}

/** Whether the microphone feeds the call. Without one the reader listens. */
sealed interface CallMicrophone {
    data class Opening(val after: CallRefusal? = null) : CallMicrophone
    data object On : CallMicrophone
    data class Unavailable(val refusal: CallRefusal) : CallMicrophone
}

/** What the media hears of another person in the call. */
data class CallPeerMedia(val heard: Boolean, val speaking: Boolean)

/** What an open call's media tells its store, on its own schedule and threads. */
interface CallMediaHandlers {
    fun linkUpdated(status: CallLinkStatus)
    fun microphoneUpdated(microphone: CallMicrophone)
    /** null once their broadcast is gone. */
    fun peerUpdated(participantId: String, peer: CallPeerMedia?)
    fun selfSpeakingUpdated(speaking: Boolean)
}

/** Counts of the call's frames. Dropped: failed to open, replayed, or sealed some other way. */
data class CallMediaStats(val framesSent: Long, val framesReceived: Long, val framesDropped: Long)

/** A voice's level, eased, and whether it is speaking, with a short hold (the desktop's `SpeakingMeter`). */
internal class SpeakingMeter {
    @Volatile var level = 0f
        private set
    @Volatile var speaking = false
        private set
    private var heardAt = 0L

    /** Takes a block; true when [speaking] changed. */
    fun take(samples: ShortArray, count: Int, atMs: Long): Boolean {
        val now = levelOf(samples, count)
        level = max(now, level * 0.85f)
        if (now >= SPEAKING_LEVEL) heardAt = atMs
        val next = heardAt != 0L && atMs - heardAt < SPEAKING_HOLD_MS
        if (next == speaking) return false
        speaking = next
        return true
    }

    fun silence(): Boolean {
        level = 0f
        heardAt = 0
        if (!speaking) return false
        speaking = false
        return true
    }

    companion object {
        const val SPEAKING_LEVEL = 0.04f
        const val SPEAKING_HOLD_MS = 400L

        fun levelOf(samples: ShortArray, count: Int): Float {
            if (count <= 0) return 0f
            var sum = 0.0
            for (i in 0 until count) {
                val s = samples[i] / 32768.0
                sum += s * s
            }
            return min(1f, (sqrt(sum / count) * 4).toFloat())
        }
    }
}

/** One call's open media, as the calls store drives it. */
interface CallMediaControl {
    /** A renewed relay credential: presented in band, or dialed again, keeping the call. */
    fun relayUpdate(relay: CallRelay)
    /** Who else is in the call now, participant ID to broadcast path: only their broadcasts are read. */
    fun participantsUpdate(broadcasts: Map<String, String>)
    fun mutedUpdate(next: Boolean)
    /** Asks for the microphone again where it is unavailable, keeping the call. */
    fun microphoneRetry()
    /** A voice's level from 0 to 1; null for the reader's own. */
    fun level(participantId: String?): Float
    fun stats(): CallMediaStats
    /** Releases the microphone, encoder, playback and connection. Idempotent. */
    fun close()
}

/**
 * One call's open media. Made by the calls store once per joined call and
 * closed when the call ends here.
 */
class CallMedia(
    private val session: CallSession,
    transports: CallTransportFactory,
    private val audio: CallAudio,
    private val handlers: CallMediaHandlers,
    parent: CoroutineScope,
) : CallMediaControl, CallTransportListener {
    private val scope = CoroutineScope(parent.coroutineContext + SupervisorJob(parent.coroutineContext[Job]))
    private val ownKey = CallFrameCrypto.TrackKey(CallFrameCrypto.senderKey(session.key, session.participantId, Hang.AUDIO_TRACK))
    private val playout = audio.playout()
    private val self = SpeakingMeter()
    private val startedMs = audio.nowMs()

    private val sent = AtomicLong()
    private val received = AtomicLong()
    private val dropped = AtomicLong()

    @Volatile private var closed = false
    @Volatile private var muted = false
    @Volatile private var catalog: String? = null
    /** Before the first connection anything short of connected is still connecting. */
    @Volatile private var everConnected = false

    // The microphone's pipeline: touched only on the capture thread, and under [captureLock] to open and close it.
    private val captureLock = Any()
    private var capture: CallCapture? = null
    private var captureRequest = 0
    private var encoder: CallEncoder? = null
    private var samplesSent = 0L
    private var keyframeNext = true
    private var lastTimestamp = -1L
    private var wasMuted = false

    /** Who is listed, and each one's voice while their broadcast offers one. */
    private val peers = HashMap<String, Peer>()
    private val transport: CallTransport = transports.connect(session, this)

    init {
        microphoneStart()
    }

    override fun relayUpdate(relay: CallRelay) {
        if (!closed) runCatching { transport.update(relay) }
    }

    override fun participantsUpdate(broadcasts: Map<String, String>) {
        if (closed) return
        val listed = broadcasts.filterKeys { it != session.participantId }
        val gone = synchronized(peers) {
            val gone = peers.keys.filter { it !in listed }.mapNotNull { peers.remove(it)?.let { peer -> it to peer } }
            for (id in listed.keys) if (id !in peers) peers[id] = Peer(id)
            gone
        }
        for ((id, peer) in gone) {
            peer.close()
            handlers.peerUpdated(id, null)
        }
        runCatching { transport.peers(listed) }
    }

    override fun mutedUpdate(next: Boolean) {
        muted = next
        if (next && self.silence()) handlers.selfSpeakingUpdated(false)
    }

    override fun microphoneRetry() {
        if (closed || synchronized(captureLock) { capture != null }) return
        microphoneStart()
    }

    override fun level(participantId: String?): Float = when {
        closed -> 0f
        participantId == null -> if (muted || synchronized(captureLock) { capture == null }) 0f else self.level
        else -> synchronized(peers) { peers[participantId] }?.meter?.level ?: 0f
    }

    override fun stats() = CallMediaStats(sent.get(), received.get(), dropped.get())

    override fun close() {
        if (closed) return
        closed = true
        val all = synchronized(peers) { peers.values.toList().also { peers.clear() } }
        all.forEach { it.close() }
        microphoneRelease()
        scope.cancel()
        runCatching { transport.close() }
        runCatching { playout.close() }
    }

    // --- The relay -------------------------------------------------------

    override fun statusUpdated(status: CallLinkStatus) {
        if (closed) return
        if (status == CallLinkStatus.Connected) everConnected = true
        handlers.linkUpdated(if (!everConnected && status == CallLinkStatus.Reconnecting) CallLinkStatus.Connecting else status)
    }

    override fun peerTrack(participantId: String, rendition: CallRendition?) {
        val peer = synchronized(peers) { peers[participantId] } ?: return
        // Unsealed audio, or audio sealed another way, is never played.
        peer.renditionUpdate(rendition?.takeIf { it.encryption == CallFrameCrypto.SCHEME && it.container == "legacy" })
    }

    override fun peerFrame(participantId: String, track: String, timestampUs: Long, payload: ByteArray) {
        val peer = synchronized(peers) { peers[participantId] }
        // Someone the call doesn't list: never read.
        if (peer == null) { dropped.incrementAndGet(); return }
        peer.frame(track, timestampUs, payload)
    }

    // --- Sending ---------------------------------------------------------

    private fun microphoneStart() {
        val request = synchronized(captureLock) {
            microphoneReleaseLocked()
            ++captureRequest
        }
        handlers.microphoneUpdated(CallMicrophone.Opening())
        scope.launch(Dispatchers.IO) {
            val made = synchronized(captureLock) { encoder } ?: audio.encoder(listOf(session.preferredCodec, session.fallbackCodec))
            if (made == null) {
                handlers.microphoneUpdated(CallMicrophone.Unavailable(CallRefusal.NoCodec))
                return@launch
            }
            val opened = try {
                audio.capture(::onSamples) { microphoneLost(request) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (!closed && request == captureRequest) {
                    handlers.microphoneUpdated(CallMicrophone.Unavailable((e as? CallException)?.refusal ?: CallRefusal.Microphone))
                }
                synchronized(captureLock) { if (encoder == null) encoder = made }
                null
            } ?: return@launch
            val taken = synchronized(captureLock) {
                if (closed || request != captureRequest) false else {
                    encoder = made
                    made.reset()
                    // After a gap the timeline picks up at the call's own clock, so a voice that comes back isn't heard as late.
                    samplesSent = max(samplesSent, (audio.nowMs() - startedMs) * CALL_SAMPLE_RATE / 1000)
                    keyframeNext = true
                    capture = opened
                    true
                }
            }
            if (!taken) opened.close() else handlers.microphoneUpdated(CallMicrophone.On)
        }
    }

    private fun microphoneLost(request: Int) {
        val ours = synchronized(captureLock) {
            if (closed || request != captureRequest) false else { microphoneReleaseLocked(); true }
        }
        if (!ours) return
        runCatching { transport.audioCut() }
        if (self.silence()) handlers.selfSpeakingUpdated(false)
        handlers.microphoneUpdated(CallMicrophone.Unavailable(CallRefusal.Microphone))
    }

    private fun microphoneRelease() = synchronized(captureLock) {
        microphoneReleaseLocked()
        encoder?.close()
        encoder = null
    }

    private fun microphoneReleaseLocked() {
        val held = capture
        capture = null
        held?.close()
    }

    /** The microphone's samples, on its thread: encoded, sealed, written. */
    private fun onSamples(samples: ShortArray, count: Int) {
        if (closed) return
        val timestamp = samplesSent * 1_000_000 / CALL_SAMPLE_RATE
        samplesSent += count
        val coder = encoder ?: return
        if (muted) {
            // Nothing goes out while muted: the recorder keeps the gap in time, and the encoder's held audio is dropped.
            if (!wasMuted) {
                coder.reset()
                runCatching { transport.audioCut() }
            }
            wasMuted = true
            return
        }
        if (wasMuted) {
            wasMuted = false
            keyframeNext = true
        }
        if (self.take(samples, count, audio.nowMs())) handlers.selfSpeakingUpdated(self.speaking)
        val units = try { coder.encode(samples, count, timestamp) } catch (_: Exception) {
            microphoneLost(captureRequest)
            return
        }
        for (unit in units) send(coder, unit)
    }

    private fun send(coder: CallEncoder, unit: EncodedAudio) {
        if (catalog == null) {
            val json = catalogOf(coder) ?: return
            catalog = json
            try { transport.catalog(json) } catch (_: Exception) { catalog = null; return }
        }
        // A frame's timestamp only moves forward on a track.
        val timestamp = max(unit.timestampUs, lastTimestamp + 1)
        lastTimestamp = timestamp
        val keyframe = keyframeNext
        keyframeNext = false
        val counter = CallFrameCrypto.counterNext(session.participantId, Hang.AUDIO_TRACK)
        val sealed = try { ownKey.seal(counter, timestamp, unit.payload) } catch (_: Exception) {
            dropped.incrementAndGet()
            return
        }
        try {
            transport.audio(timestamp, sealed, keyframe)
            sent.incrementAndGet()
        } catch (_: Exception) {
            dropped.incrementAndGet()
        }
    }

    private fun catalogOf(coder: CallEncoder): String? = when (coder.codec) {
        "mp4a.40.2" -> CallCatalog.aac(coder.description ?: CallCatalog.audioSpecificConfig(CALL_SAMPLE_RATE, 1))
        else -> null
    }

    // --- Receiving -------------------------------------------------------

    /**
     * One listed participant. Frames come on the transport's threads and are
     * handed to this peer's own queue, opened and decoded there in order,
     * so the transport is never held up by a decoder.
     */
    private inner class Peer(private val id: String) {
        val meter = SpeakingMeter()
        private val keys = HashMap<String, CallFrameCrypto.TrackKey>()
        /** The highest counter opened per track: anything at or under it is a replay. */
        private val highest = HashMap<String, Long>()
        /** About a second and a half of voice: a burst past it is late anyway, and its oldest frames go, counted. */
        private val work = Channel<Work>(capacity = 64, onBufferOverflow = BufferOverflow.DROP_OLDEST) { if (it is Work.Frame) dropped.incrementAndGet() }
        private var rendition: CallRendition? = null
        private var decoder: CallDecoder? = null
        private var heard = false
        private val job = scope.launch(Dispatchers.Default) {
            try {
                for (item in work) when (item) {
                    is Work.Rendition -> renditionTake(item.rendition)
                    is Work.Frame -> frameTake(item)
                }
            } finally {
                decoder?.close()
                decoder = null
            }
        }

        fun renditionUpdate(next: CallRendition?) {
            work.trySend(Work.Rendition(next))
        }

        fun frame(track: String, timestampUs: Long, payload: ByteArray) {
            if (work.trySend(Work.Frame(track, timestampUs, payload)).isFailure) dropped.incrementAndGet()
        }

        fun close() {
            work.close()
            job.cancel()
            playout.remove(id)
        }

        private fun renditionTake(next: CallRendition?) {
            if (next == rendition) return
            rendition = next
            decoder?.close()
            decoder = next?.let(audio::decoder)
            playout.remove(id)
            if (next == null && (meter.silence() || heard)) {
                heard = false
                handlers.peerUpdated(id, CallPeerMedia(heard = false, speaking = false))
            }
        }

        private fun frameTake(frame: Work.Frame) {
            val current = rendition
            val coder = decoder
            if (current == null || coder == null || frame.track != current.track) {
                dropped.incrementAndGet()
                return
            }
            val key = keys.getOrPut(frame.track) { CallFrameCrypto.TrackKey(CallFrameCrypto.senderKey(session.key, id, frame.track)) }
            val opened = key.open(frame.timestampUs, frame.payload)
            val top = highest[frame.track]
            if (opened == null || (top != null && opened.counter <= top)) {
                dropped.incrementAndGet()
                return
            }
            highest[frame.track] = opened.counter
            received.incrementAndGet()
            val pcm = try { coder.decode(opened.payload, frame.timestampUs) } catch (_: Exception) {
                dropped.incrementAndGet()
                return
            }
            if (pcm.isEmpty()) return
            val changed = meter.take(pcm, pcm.size, audio.nowMs())
            if (!heard || changed) {
                heard = true
                handlers.peerUpdated(id, CallPeerMedia(heard = true, speaking = meter.speaking))
            }
            playout.push(id, pcm)
        }
    }

    private sealed interface Work {
        class Rendition(val rendition: CallRendition?) : Work
        class Frame(val track: String, val timestampUs: Long, val payload: ByteArray) : Work
    }
}
