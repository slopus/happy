package com.slopus.happy.calls

import android.os.SystemClock
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import org.json.JSONArray
import org.json.JSONObject

/** The same emulator monotonic clock on both sides. Never retain the audio, key, URL or credentials. */
internal class CallDeviceTimings {
    private val marks = ConcurrentHashMap<String, Long>()
    private val sent = ConcurrentHashMap<Long, Long>()
    private val returned = ConcurrentHashMap<Long, Long>()
    private val args = InstrumentationRegistry.getArguments()
    val relayPort = args.getString("relayPort")?.toInt()
    val fingerprint = args.getString("relayFingerprint")
    fun mark(name: String) { marks.putIfAbsent(name, SystemClock.elapsedRealtimeNanos()) }
    fun send(time: Long) {
        mark("firstSealedFrame")
        if (sent.size < 1500) sent[time] = SystemClock.elapsedRealtimeNanos()
    }
    fun receive(time: Long) {
        mark("firstReturnedFrame")
        if (sent.containsKey(time)) returned[time] = SystemClock.elapsedRealtimeNanos()
    }
    fun save(file: File) {
        val frames = JSONArray()
        for ((time, start) in sent.toSortedMap()) {
            val end = returned[time] ?: continue
            frames.put(JSONArray().put(time).put(start).put(end))
        }
        file.writeText(JSONObject().put("clock", "Android SystemClock.elapsedRealtimeNanos")
            .put("transport", if (relayPort == null) "In-process echo" else "Two Android Happy Calls core clients over local MoQ relay")
            .put("peer", "Simulated echo. Seeded HTTP. No speech provider.")
            .put("marksNs", JSONObject(marks.toMap()))
            .put("frameColumns", JSONArray(listOf("mediaTimestampUs", "sentNs", "returnedNs")))
            .put("frames", frames).toString())
    }
    fun audio(source: CallAudio): CallAudio = object : CallAudio by source {
        override fun capture(onSamples: (ShortArray, Int) -> Unit, onLost: () -> Unit) = source.capture({ samples, count ->
            mark("firstMicrophonePcm")
            onSamples(samples, count)
        }, onLost)
        override fun playout(): CallPlayout {
            val out = source.playout()
            return object : CallPlayout by out {
                override fun push(participantId: String, samples: ShortArray) {
                    if (samples.isNotEmpty()) mark("firstDecodedPcmToMixer")
                    out.push(participantId, samples)
                }
            }
        }
    }
}

/** An echo participant. With relayPort, both participants use the actual shared core on the emulator.
 * The relay is bound to loopback on the emulator host. Test-only trust stays in the test APK.
 */
internal class CallDevicePeer(session: CallSession, listener: CallTransportListener, private val timing: CallDeviceTimings) : CallTransport {
    private val outgoing = CallFrameCrypto.TrackKey(CallFrameCrypto.senderKey(session.key, "p", Hang.AUDIO_TRACK))
    private val returning = CallFrameCrypto.TrackKey(CallFrameCrypto.senderKey(session.key, "q", Hang.AUDIO_TRACK))
    @Volatile var closed = false
    @Volatile private var listed = false
    @Volatile private var track: CallRendition? = null
    private val receiver = object : CallTransportListener by listener {
        override fun statusUpdated(status: CallLinkStatus) {
            if (status == CallLinkStatus.Connected) timing.mark("connected")
            listener.statusUpdated(status)
        }
        override fun peerFrame(participantId: String, track: String, timestampUs: Long, payload: ByteArray) {
            timing.receive(timestampUs)
            listener.peerFrame(participantId, track, timestampUs, payload)
        }
    }
    private val caller: CallTransport?
    private val echo: CallTransport?

    init {
        val port = timing.relayPort
        if (port == null) {
            caller = null
            echo = null
        } else {
            require(port in 1..65535)
            val pin = timing.fingerprint
            val relay = session.relay.copy(url = "${if (pin == null) "http" else "https"}://10.0.2.2:$port/", fingerprints = listOfNotNull(pin))
            val peer = CallSession(relay, session.namespace, "${session.namespace}/q", "q", session.preferredCodec, session.fallbackCodec, session.key)
            echo = CoreCallTransport.factory.connect(peer, object : CallTransportListener {
                override fun statusUpdated(status: CallLinkStatus) { if (status == CallLinkStatus.Connected) timing.mark("echoConnected") }
                override fun peerTrack(participantId: String, rendition: CallRendition?) = Unit
                override fun peerFrame(participantId: String, track: String, timestampUs: Long, payload: ByteArray) {
                    if (!closed && participantId == "p") reply(timestampUs, payload)
                }
            })
            echo.peers(mapOf("p" to session.publish))
            caller = CoreCallTransport.factory.connect(session.withRelay(relay), receiver)
        }
    }
    override fun update(relay: CallRelay) = Unit
    override fun catalog(json: String) {
        if (caller != null) {
            echo?.catalog(json)
            caller.catalog(json)
        } else {
            track = CallCatalog.rendition(json)
            if (listed) receiver.peerTrack("q", track)
        }
    }
    override fun audio(timestampUs: Long, payload: ByteArray, keyframe: Boolean) {
        timing.send(timestampUs)
        if (caller != null) caller.audio(timestampUs, payload, keyframe) else if (listed) reply(timestampUs, payload)
    }
    private fun reply(timestampUs: Long, payload: ByteArray) {
        val sample = checkNotNull(outgoing.open(timestampUs, payload))
        timing.mark("firstFrameOpenedByEcho")
        val frame = returning.seal(sample.counter, timestampUs, sample.payload)
        if (echo != null) echo.audio(timestampUs, frame, false) else receiver.peerFrame("q", Hang.AUDIO_TRACK, timestampUs, frame)
    }
    override fun audioCut() { caller?.audioCut(); echo?.audioCut() }
    override fun peers(broadcasts: Map<String, String>) {
        listed = broadcasts == mapOf("q" to "calls/c/q")
        if (caller != null) caller.peers(broadcasts) else if (listed) {
            receiver.statusUpdated(CallLinkStatus.Connected)
            track?.let { receiver.peerTrack("q", it) }
        }
    }
    override fun close() {
        closed = true
        caller?.close()
        echo?.close()
    }
}
