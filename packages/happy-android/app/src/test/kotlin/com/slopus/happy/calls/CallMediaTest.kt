package com.slopus.happy.calls

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.CopyOnWriteArrayList

/**
 * The media engine over a fake relay and fake audio: what it publishes is
 * the desktop's broadcast (catalog, then sealed legacy frames in ~100 ms
 * groups), and what it reads of a listed participant (the desktop's own
 * captured AAC broadcast) is opened, decoded and played, while frames that
 * don't open, replays and unlisted participants are dropped and counted.
 */
class CallMediaTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    @After fun tearDown() = scope.cancel()

    private fun resource(path: String) = checkNotNull(javaClass.classLoader?.getResourceAsStream("calls/$path")).use { it.readBytes().toString(Charsets.UTF_8) }

    private class Written(val timestampUs: Long, val payload: ByteArray, val newGroup: Boolean)

    /** The relay as the core is to the media: callbacks for peers' renditions and frames, from its own thread. */
    private inner class FakeTransport : CallTransport {
        lateinit var listener: CallTransportListener
        val catalogs = CopyOnWriteArrayList<String>()
        val audio = CopyOnWriteArrayList<Written>()
        val cuts = java.util.concurrent.atomic.AtomicInteger()
        val followed = CopyOnWriteArrayList<Map<String, String>>()
        /** What a peer's broadcast at a path offers, and its frames. */
        val broadcasts = HashMap<String, Pair<String, List<CallTrackFrame>>>()
        val relays = CopyOnWriteArrayList<CallRelay>()
        override fun update(relay: CallRelay) { relays += relay }
        override fun catalog(json: String) { catalogs += json }
        override fun audio(timestampUs: Long, payload: ByteArray, keyframe: Boolean) { audio += Written(timestampUs, payload, keyframe) }
        override fun audioCut() { cuts.incrementAndGet() }
        override fun peers(broadcasts: Map<String, String>) {
            val before = followed.lastOrNull().orEmpty()
            followed += broadcasts
            for ((id, path) in broadcasts) if (id !in before) {
                val (catalog, frames) = this.broadcasts[path] ?: continue
                Thread {
                    listener.peerTrack(id, CallCatalog.rendition(catalog))
                    for (frame in frames) { listener.peerFrame(id, "audio", frame.timestampUs, frame.payload); Thread.sleep(2) }
                }.start()
            }
        }
        override fun close() {}
    }

    private class CallTrackFrame(val timestampUs: Long, val payload: ByteArray)

    private class FakeAudio : CallAudio {
        var onSamples: ((ShortArray, Int) -> Unit)? = null
        val decoded = CopyOnWriteArrayList<ByteArray>()
        val pushed = CopyOnWriteArrayList<String>()
        var clock = 0L
        override fun capture(onSamples: (ShortArray, Int) -> Unit, onLost: () -> Unit): CallCapture {
            this.onSamples = onSamples
            return object : CallCapture { override fun close() { this@FakeAudio.onSamples = null } }
        }
        override fun encoder(codecs: List<String>) = object : CallEncoder {
            override val codec = "mp4a.40.2"
            override var description: ByteArray? = byteArrayOf(0x11, 0x88.toByte())
            private var pending = 0
            private var next = 0L
            override fun encode(samples: ShortArray, count: Int, timestampUs: Long): List<EncodedAudio> {
                // AAC takes 1024 samples a frame.
                if (pending == 0) next = timestampUs
                pending += count
                val out = ArrayList<EncodedAudio>()
                while (pending >= 1024) {
                    out += EncodedAudio(next, byteArrayOf(0x21, out.size.toByte(), 0x42))
                    next += 1024L * 1_000_000 / CALL_SAMPLE_RATE
                    pending -= 1024
                }
                return out
            }
            override fun reset() { pending = 0 }
            override fun close() {}
        }
        override fun decoder(rendition: CallRendition) = object : CallDecoder {
            override fun decode(payload: ByteArray, timestampUs: Long): ShortArray { decoded += payload; return ShortArray(1024) { 3000 } }
            override fun close() {}
        }
        override fun playout() = object : CallPlayout {
            override fun push(participantId: String, samples: ShortArray) { pushed += participantId }
            override fun remove(participantId: String) {}
            override fun close() {}
        }
        override fun nowMs() = clock
    }

    private class Heard : CallMediaHandlers {
        val links = CopyOnWriteArrayList<CallLinkStatus>()
        val microphones = CopyOnWriteArrayList<CallMicrophone>()
        val peers = CopyOnWriteArrayList<Pair<String, CallPeerMedia?>>()
        override fun linkUpdated(status: CallLinkStatus) { links += status }
        override fun microphoneUpdated(microphone: CallMicrophone) { microphones += microphone }
        override fun peerUpdated(participantId: String, peer: CallPeerMedia?) { peers += participantId to peer }
        override fun selfSpeakingUpdated(speaking: Boolean) {}
    }

    private val key = ByteArray(32) { 7 }
    private fun session(participant: String) = CallSession(
        CallRelay("https://relay.example/secret", null, listOf("moq-transport-18"), Long.MAX_VALUE),
        "calls/c1", "calls/c1/$participant", participant, "mp4a.40.2", "opus", key,
    )

    private fun connect(transport: FakeTransport) = CallTransportFactory { _, listener -> transport.also { it.listener = listener } }

    private fun waitFor(what: String, check: () -> Boolean) {
        val until = System.currentTimeMillis() + 5_000
        while (!check()) {
            check(System.currentTimeMillis() < until) { "timed out: $what" }
            Thread.sleep(10)
        }
    }

    @Test
    fun theVoiceGoesOutAsTheDesktopsBroadcast() {
        val transport = FakeTransport()
        val audio = FakeAudio()
        val heard = Heard()
        val participant = "me${System.nanoTime()}"
        val media = CallMedia(session(participant), connect(transport), audio, heard, scope)
        waitFor("microphone") { heard.microphones.lastOrNull() == CallMicrophone.On }
        // 2 s of the microphone, 20 ms at a time.
        repeat(100) { audio.onSamples!!(ShortArray(CALL_CAPTURE_SAMPLES) { 1000 }, CALL_CAPTURE_SAMPLES) }
        // Said once: the core restates it every second.
        assertEquals(listOf(resource("desktop-aac/catalog.json")), transport.catalogs.toList())
        val frames = transport.audio
        assertEquals(93, frames.size)
        val opener = CallFrameCrypto.TrackKey(CallFrameCrypto.senderKey(key, participant, "audio"))
        frames.forEachIndexed { index, frame ->
            val opened = checkNotNull(opener.open(frame.timestampUs, frame.payload)) { "frame $index opens" }
            assertEquals(index.toLong(), opened.counter)
        }
        // The first frame opens a group; the core opens one every 100 ms after it.
        assertTrue(frames.first().newGroup)
        assertEquals(1, frames.count { it.newGroup })
        assertEquals(93L, media.stats().framesSent)

        // Muted, nothing goes out; back, it goes on with later counters and timestamps.
        media.mutedUpdate(true)
        repeat(50) { audio.onSamples!!(ShortArray(CALL_CAPTURE_SAMPLES), CALL_CAPTURE_SAMPLES) }
        assertEquals(93, frames.size)
        // The open group is closed before the gap.
        assertEquals(1, transport.cuts.get())
        media.mutedUpdate(false)
        repeat(10) { audio.onSamples!!(ShortArray(CALL_CAPTURE_SAMPLES) { 1000 }, CALL_CAPTURE_SAMPLES) }
        val after = frames.drop(93)
        assertTrue(after.isNotEmpty())
        assertTrue(after.first().newGroup)
        assertTrue(after.first().timestampUs >= 3_000_000)
        assertEquals(93L, opener.open(after.first().timestampUs, after.first().payload)!!.counter)
        media.close()
    }

    @Test
    fun aListedParticipantsVoiceIsOpenedDecodedAndPlayed() {
        val transport = FakeTransport()
        val groups = resource("desktop-aac/frames.hex").lines().filter(String::isNotBlank).map { line -> line.trim().split(' ').map { Hex.read(it)!! } }
        val frames = groups.flatten().map { wire -> Hang.frameRead(wire)!!.let { (ts, payload) -> CallTrackFrame(ts, payload) } }
        // A replay of the first frame, and a frame that does not open, among the desktop's own.
        val tampered = CallTrackFrame(frames[3].timestampUs, frames[3].payload.copyOf().also { it[20] = (it[20] + 1).toByte() })
        val replayed = listOf(frames[0], tampered) + frames + frames[5]
        transport.broadcasts["calls/c1/p1"] = resource("desktop-aac/catalog.json") to replayed
        transport.broadcasts["calls/c1/stranger"] = resource("desktop-aac/catalog.json") to frames
        val audio = FakeAudio()
        val heard = Heard()
        val media = CallMedia(session("me"), connect(transport), audio, heard, scope)
        media.participantsUpdate(mapOf("me" to "calls/c1/me", "p1" to "calls/c1/p1"))
        waitFor("every frame") { audio.decoded.size >= frames.size }
        Thread.sleep(50)
        // Every one of the desktop's frames, in order, and nothing else.
        assertEquals(frames.size, audio.decoded.size)
        val opener = CallFrameCrypto.TrackKey(CallFrameCrypto.senderKey(key, "p1", "audio"))
        frames.forEachIndexed { index, frame -> assertArrayEquals(opener.open(frame.timestampUs, frame.payload)!!.payload, audio.decoded[index]) }
        assertEquals(frames.size.toLong(), media.stats().framesReceived)
        // The first frame is replayed after the tampered one, the 6th at the end, the tampered one doesn't open.
        assertEquals(3L, media.stats().framesDropped)
        assertTrue(audio.pushed.all { it == "p1" })
        assertTrue(heard.peers.any { it.first == "p1" && it.second?.heard == true })
        // Only listed participants' broadcasts are followed, by the paths the call lists, never this phone's own.
        assertEquals(mapOf("p1" to "calls/c1/p1"), transport.followed.first())
        // A frame from someone the call doesn't list is dropped, whatever the relay says.
        val before = media.stats().framesDropped
        transport.listener.peerFrame("stranger", "audio", frames[0].timestampUs, frames[0].payload)
        assertEquals(before + 1, media.stats().framesDropped)
        // Taken off the list, they are let go.
        media.participantsUpdate(mapOf("me" to "calls/c1/me"))
        waitFor("peer gone") { heard.peers.lastOrNull() == ("p1" to null) }
        media.close()
    }

    @Test
    fun aMicrophoneThatWontOpenLeavesTheCallListening() {
        val transport = FakeTransport()
        val heard = Heard()
        val audio = object : CallAudio by FakeAudio() {
            var tries = 0
            override fun capture(onSamples: (ShortArray, Int) -> Unit, onLost: () -> Unit): CallCapture {
                tries++
                throw CallException(CallRefusal.Microphone)
            }
        }
        val media = CallMedia(session("me"), connect(transport), audio, heard, scope)
        waitFor("unavailable") { heard.microphones.lastOrNull() is CallMicrophone.Unavailable }
        // Still in the call: it reads others, and asking again asks the microphone again.
        media.microphoneRetry()
        waitFor("asked again") { audio.tries == 2 }
        transport.listener.statusUpdated(CallLinkStatus.Connected)
        waitFor("connected") { heard.links.lastOrNull() == CallLinkStatus.Connected }
        media.close()
    }

    @Test
    fun aLostRelayBeforeTheFirstConnectionIsStillConnecting() {
        val transport = FakeTransport()
        val heard = Heard()
        val media = CallMedia(session("me"), connect(transport), FakeAudio(), heard, scope)
        transport.listener.statusUpdated(CallLinkStatus.Reconnecting)
        waitFor("connecting") { heard.links.lastOrNull() == CallLinkStatus.Connecting }
        transport.listener.statusUpdated(CallLinkStatus.Connected)
        waitFor("connected") { heard.links.lastOrNull() == CallLinkStatus.Connected }
        transport.listener.statusUpdated(CallLinkStatus.Reconnecting)
        waitFor("reconnecting") { heard.links.lastOrNull() == CallLinkStatus.Reconnecting }
        val renewed = CallRelay("https://relay.example/next", "t", listOf("moq-transport-18"), 1)
        media.relayUpdate(renewed)
        assertEquals(listOf(renewed), transport.relays.toList())
        media.close()
    }

}
