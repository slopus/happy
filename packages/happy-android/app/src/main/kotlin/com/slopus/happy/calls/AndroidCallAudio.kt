package com.slopus.happy.calls

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.media.MediaFormat
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.AutomaticGainControl
import android.media.audiofx.AudioEffect
import android.media.audiofx.NoiseSuppressor
import android.os.Build
import android.os.Process
import android.util.Log
import androidx.core.content.ContextCompat
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.max
import kotlin.math.min

/**
 * A call's audio on a phone. Capture is the voice-communication source with
 * the platform's echo canceller, noise suppressor and gain control on (where
 * the source doesn't already apply them); the voice is encoded to AAC-LC at
 * 48 kHz mono, 64 kb/s by MediaCodec, preferring a hardware encoder; voices
 * in are decoded by MediaCodec (AAC or Opus) and mixed into one
 * voice-communication AudioTrack.
 */
class AndroidCallAudio(private val context: Context) : CallAudio {
    override fun capture(onSamples: (ShortArray, Int) -> Unit, onLost: () -> Unit): CallCapture {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            throw CallException(CallRefusal.Microphone)
        }
        return Microphone(onSamples, onLost)
    }

    override fun encoder(codecs: List<String>): CallEncoder? = codecs.firstNotNullOfOrNull { codec ->
        // Every Android phone has an AAC-LC encoder; Opus is only ever the fallback, and AAC always comes first.
        if (codec == "mp4a.40.2") runCatching { AacEncoder() }.onFailure { Log.w(TAG, "AAC encoder failed to open", it) }.getOrNull() else null
    }

    override fun decoder(rendition: CallRendition): CallDecoder? = runCatching { MediaDecoder(rendition) }
        .onFailure { Log.w(TAG, "No decoder for ${rendition.codec}", it) }.getOrNull()

    override fun playout(): CallPlayout = Mixer()

    /** The microphone on its own thread, at urgent audio priority. */
    @SuppressLint("MissingPermission")
    private class Microphone(private val onSamples: (ShortArray, Int) -> Unit, private val onLost: () -> Unit) : CallCapture {
        private val record: AudioRecord
        private val effects = ArrayList<AudioEffect>()
        @Volatile private var running = true
        private val thread: Thread

        init {
            val minimum = AudioRecord.getMinBufferSize(CALL_SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
            if (minimum <= 0) throw CallException(CallRefusal.Microphone)
            record = try {
                AudioRecord(
                    MediaRecorder.AudioSource.VOICE_COMMUNICATION, CALL_SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT, max(minimum, CALL_CAPTURE_SAMPLES * 2 * 4),
                )
            } catch (e: Exception) {
                throw CallException(CallRefusal.Microphone)
            }
            if (record.state != AudioRecord.STATE_INITIALIZED) {
                record.release()
                throw CallException(CallRefusal.Microphone)
            }
            val session = record.audioSessionId
            if (AcousticEchoCanceler.isAvailable()) AcousticEchoCanceler.create(session)?.let { it.enabled = true; effects += it }
            if (NoiseSuppressor.isAvailable()) NoiseSuppressor.create(session)?.let { it.enabled = true; effects += it }
            if (AutomaticGainControl.isAvailable()) AutomaticGainControl.create(session)?.let { it.enabled = true; effects += it }
            try {
                record.startRecording()
            } catch (e: Exception) {
                release()
                throw CallException(CallRefusal.Microphone)
            }
            if (record.recordingState != AudioRecord.RECORDSTATE_RECORDING) {
                release()
                throw CallException(CallRefusal.Microphone)
            }
            thread = Thread({ loop() }, "happy-call-mic").apply { start() }
        }

        private fun loop() {
            Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
            val buffer = ShortArray(CALL_CAPTURE_SAMPLES)
            while (running) {
                var filled = 0
                while (filled < buffer.size && running) {
                    val read = record.read(buffer, filled, buffer.size - filled)
                    if (read < 0) {
                        if (running) {
                            running = false
                            onLost()
                        }
                        return
                    }
                    filled += read
                }
                if (running) onSamples(buffer, filled)
            }
        }

        private fun release() {
            effects.forEach { runCatching { it.release() } }
            effects.clear()
            runCatching { record.stop() }
            record.release()
        }

        override fun close() {
            if (!running && !thread.isAlive) return
            running = false
            // A read in progress returns once stopped; the thread then exits.
            runCatching { record.stop() }
            if (Thread.currentThread() !== thread) runCatching { thread.join(500) }
            release()
        }
    }

    /** AAC-LC, 48 kHz mono, 64 kb/s, 1024 samples a frame. Raw access units; the AudioSpecificConfig rides the catalog. */
    private class AacEncoder : CallEncoder {
        override val codec = "mp4a.40.2"
        @Volatile override var description: ByteArray? = null
            private set
        private val codecName: String = pick()
        private val coder: MediaCodec = MediaCodec.createByCodecName(codecName)
        private val info = MediaCodec.BufferInfo()

        init {
            val format = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, CALL_SAMPLE_RATE, 1).apply {
                setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC)
                setInteger(MediaFormat.KEY_BIT_RATE, 64_000)
                setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, CALL_CAPTURE_SAMPLES * 2 * 4)
            }
            coder.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            coder.start()
            Log.i(TAG, "AAC encoder: $codecName")
        }

        override fun encode(samples: ShortArray, count: Int, timestampUs: Long): List<EncodedAudio> {
            val index = coder.dequeueInputBuffer(INPUT_WAIT_US)
            if (index >= 0) {
                val input = coder.getInputBuffer(index)!!
                input.clear()
                input.order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().put(samples, 0, count)
                coder.queueInputBuffer(index, 0, count * 2, timestampUs, 0)
            }
            return drain()
        }

        private fun drain(): List<EncodedAudio> {
            var out: ArrayList<EncodedAudio>? = null
            while (true) {
                val index = coder.dequeueOutputBuffer(info, 0)
                if (index < 0) break
                val buffer = coder.getOutputBuffer(index)
                if (buffer != null && info.size > 0) {
                    val bytes = ByteArray(info.size)
                    buffer.position(info.offset)
                    buffer.get(bytes)
                    if (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0) description = bytes
                    else (out ?: ArrayList<EncodedAudio>().also { out = it }) += EncodedAudio(info.presentationTimeUs, bytes)
                }
                coder.releaseOutputBuffer(index, false)
            }
            return out ?: emptyList()
        }

        override fun reset() {
            runCatching { coder.flush() }
        }

        override fun close() {
            runCatching { coder.stop() }
            coder.release()
        }

        companion object {
            /** A hardware AAC encoder where the phone has one, for the power it saves; else the platform's. */
            fun pick(): String {
                val encoders = MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos.filter { info ->
                    info.isEncoder && info.supportedTypes.any { it.equals(MediaFormat.MIMETYPE_AUDIO_AAC, ignoreCase = true) }
                }
                val hardware = if (Build.VERSION.SDK_INT >= 29) encoders.firstOrNull { it.isHardwareAccelerated && !it.isSoftwareOnly } else null
                return (hardware ?: encoders.firstOrNull())?.name ?: error("No AAC encoder")
            }
        }
    }

    /** AAC or Opus, as the catalog states, out as mono 16-bit PCM at the call's rate. */
    private class MediaDecoder(rendition: CallRendition) : CallDecoder {
        private val coder: MediaCodec
        private val info = MediaCodec.BufferInfo()
        private var outRate = rendition.sampleRate
        private var outChannels = rendition.channels

        init {
            val format = when {
                rendition.aac -> MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, rendition.sampleRate, rendition.channels).apply {
                    val asc = rendition.description ?: CallCatalog.audioSpecificConfig(rendition.sampleRate, rendition.channels)
                    setByteBuffer("csd-0", ByteBuffer.wrap(asc))
                    setInteger(MediaFormat.KEY_IS_ADTS, 0)
                }
                rendition.opus -> MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_OPUS, rendition.sampleRate, rendition.channels).apply {
                    val head = rendition.description ?: opusHead(rendition.channels, rendition.sampleRate)
                    val preSkip = if (head.size >= 12) (head[10].toInt() and 0xFF) or ((head[11].toInt() and 0xFF) shl 8) else 312
                    setByteBuffer("csd-0", ByteBuffer.wrap(head))
                    setByteBuffer("csd-1", nanos(preSkip * 1_000_000_000L / 48_000))
                    setByteBuffer("csd-2", nanos(80_000_000L))
                }
                else -> throw IllegalArgumentException("codec ${rendition.codec}")
            }
            coder = MediaCodec.createDecoderByType(format.getString(MediaFormat.KEY_MIME)!!)
            coder.configure(format, null, null, 0)
            coder.start()
        }

        override fun decode(payload: ByteArray, timestampUs: Long): ShortArray {
            val index = coder.dequeueInputBuffer(INPUT_WAIT_US)
            if (index >= 0) {
                val input = coder.getInputBuffer(index)!!
                input.clear()
                input.put(payload)
                coder.queueInputBuffer(index, 0, payload.size, timestampUs, 0)
            }
            var out: ShortArray? = null
            while (true) {
                val at = coder.dequeueOutputBuffer(info, 0)
                if (at == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    val format = coder.outputFormat
                    outRate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE)
                    outChannels = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
                    continue
                }
                if (at < 0) break
                val buffer = coder.getOutputBuffer(at)
                if (buffer != null && info.size > 0) {
                    buffer.position(info.offset)
                    buffer.limit(info.offset + info.size)
                    val pcm = ShortArray(info.size / 2)
                    buffer.order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().get(pcm)
                    val mono = resample(downmix(pcm, outChannels), outRate)
                    out = out?.plus(mono) ?: mono
                }
                coder.releaseOutputBuffer(at, false)
            }
            return out ?: EMPTY
        }

        override fun close() {
            runCatching { coder.stop() }
            coder.release()
        }

        private fun nanos(value: Long): ByteBuffer = ByteBuffer.allocate(8).order(ByteOrder.LITTLE_ENDIAN).putLong(value).also { it.flip() }

        companion object {
            fun opusHead(channels: Int, rate: Int): ByteArray = ByteBuffer.allocate(19).order(ByteOrder.LITTLE_ENDIAN)
                .put("OpusHead".toByteArray()).put(1).put(channels.toByte()).putShort(312).putInt(rate).putShort(0).put(0).array()

            fun downmix(pcm: ShortArray, channels: Int): ShortArray {
                if (channels <= 1) return pcm
                return ShortArray(pcm.size / channels) { frame ->
                    var sum = 0
                    for (c in 0 until channels) sum += pcm[frame * channels + c]
                    (sum / channels).toShort()
                }
            }

            /** Linear resampling to the call's rate; voices arrive at 48 kHz in practice. */
            fun resample(pcm: ShortArray, rate: Int): ShortArray {
                if (rate == CALL_SAMPLE_RATE || rate <= 0 || pcm.isEmpty()) return pcm
                val ratio = rate.toDouble() / CALL_SAMPLE_RATE
                return ShortArray((pcm.size / ratio).toInt()) { i ->
                    val position = i * ratio
                    val left = position.toInt()
                    val right = min(pcm.size - 1, left + 1)
                    val weight = position - left
                    (pcm[left] * (1 - weight) + pcm[right] * weight).toInt().toShort()
                }
            }
        }
    }

    /**
     * Everyone's voices, mixed 10 ms at a time into one voice-communication
     * track. Each voice is held back 40 ms before it starts (and again after
     * it runs dry), and a voice more than 250 ms behind live is cut back to
     * 60 ms, so a late burst is skipped rather than heard late.
     */
    private class Mixer : CallPlayout {
        private class Voice {
            val queue = ArrayDeque<ShortArray>()
            var head = 0
            var held = 0
            var started = false
        }

        private val voices = HashMap<String, Voice>()
        private val lock = Object()
        @Volatile private var running = true
        private val track: AudioTrack
        private val thread: Thread

        init {
            val minimum = AudioTrack.getMinBufferSize(CALL_SAMPLE_RATE, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT)
            val builder = AudioTrack.Builder()
                .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
                .setAudioFormat(AudioFormat.Builder().setSampleRate(CALL_SAMPLE_RATE).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).setEncoding(AudioFormat.ENCODING_PCM_16BIT).build())
                .setTransferMode(AudioTrack.MODE_STREAM)
                .setBufferSizeInBytes(max(minimum, CHUNK * 2 * 4))
            if (Build.VERSION.SDK_INT >= 26) builder.setPerformanceMode(AudioTrack.PERFORMANCE_MODE_LOW_LATENCY)
            track = builder.build()
            track.play()
            thread = Thread({ loop() }, "happy-call-out").apply { start() }
        }

        override fun push(participantId: String, samples: ShortArray) {
            synchronized(lock) {
                val voice = voices.getOrPut(participantId) { Voice() }
                voice.queue.addLast(samples)
                voice.held += samples.size
                if (voice.held > MAX_HELD) {
                    while (voice.held > TRIM_TO && voice.queue.isNotEmpty()) {
                        val first = voice.queue.removeFirst()
                        voice.held -= first.size - voice.head
                        voice.head = 0
                    }
                }
            }
        }

        override fun remove(participantId: String) {
            synchronized(lock) { voices.remove(participantId) }
        }

        private fun loop() {
            Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
            val mix = IntArray(CHUNK)
            val out = ShortArray(CHUNK)
            while (running) {
                mix.fill(0)
                synchronized(lock) {
                    for (voice in voices.values) {
                        if (!voice.started) {
                            if (voice.held < START_AFTER) continue
                            voice.started = true
                        }
                        var filled = 0
                        while (filled < CHUNK && voice.queue.isNotEmpty()) {
                            val first = voice.queue.first()
                            val take = min(CHUNK - filled, first.size - voice.head)
                            for (i in 0 until take) mix[filled + i] += first[voice.head + i]
                            filled += take
                            voice.head += take
                            voice.held -= take
                            if (voice.head == first.size) { voice.queue.removeFirst(); voice.head = 0 }
                        }
                        // Ran dry: it is held back again before it is heard.
                        if (filled < CHUNK) voice.started = false
                    }
                }
                for (i in 0 until CHUNK) out[i] = mix[i].coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt()).toShort()
                // Blocks for the track's room: this is the loop's clock.
                if (track.write(out, 0, CHUNK) < 0) break
            }
        }

        override fun close() {
            running = false
            runCatching { thread.join(200) }
            runCatching { track.stop() }
            track.release()
        }

        companion object {
            const val CHUNK = CALL_SAMPLE_RATE / 100
            const val START_AFTER = CALL_SAMPLE_RATE * 40 / 1000
            const val MAX_HELD = CALL_SAMPLE_RATE * 250 / 1000
            const val TRIM_TO = CALL_SAMPLE_RATE * 60 / 1000
        }
    }

    companion object {
        private const val TAG = "HappyCalls"
        private const val INPUT_WAIT_US = 10_000L
        private val EMPTY = ShortArray(0)
    }
}
