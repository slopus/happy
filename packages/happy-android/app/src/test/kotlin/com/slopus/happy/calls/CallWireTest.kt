package com.slopus.happy.calls

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The wire every client of a call shares: happy-cluster's frame-v1 vectors
 * (crates/hc-calls/vectors/frame-v1.json, one of them the desktop's own
 * sample) and the recorder's desktop fixtures
 * (crates/hc-calls-recorder/tests/fixtures: the desktop's catalog and audio
 * frames read raw off a draft-18 relay, participant `p1`, key 32 × 0x07).
 */
class CallWireTest {
    private fun resource(path: String): String = checkNotNull(javaClass.classLoader?.getResourceAsStream("calls/$path")) { path }
        .use { it.readBytes().toString(Charsets.UTF_8) }

    private fun hex(text: String) = checkNotNull(Hex.read(text)) { text }

    @Test
    fun everyFrameV1VectorSealsAndOpensByteForByte() {
        val vectors = Json.parseToJsonElement(resource("frame-v1.json")).jsonObject
        assertEquals("happy-calls-frame-v1", vectors["scheme"]!!.jsonPrimitive.content)
        val cases = vectors["cases"]!!.jsonArray.map { it.jsonObject }
        assertEquals(5, cases.size)
        for (case in cases) {
            val name = case.text("name")
            val callKey = hex(case.text("callKey"))
            val senderKey = CallFrameCrypto.senderKey(callKey, case.text("participantId"), case.text("track"))
            assertEquals(name, case.text("senderKey"), Hex.of(senderKey))
            val key = CallFrameCrypto.TrackKey(senderKey)
            val counter = case["counter"]!!.jsonPrimitive.long
            val timestamp = case["timestampUs"]!!.jsonPrimitive.long
            val plaintext = hex(case.text("plaintext"))
            assertEquals(name, case.text("frame"), Hex.of(key.seal(counter, timestamp, plaintext)))
            val opened = checkNotNull(key.open(timestamp, hex(case.text("frame"))))
            assertEquals(name, counter, opened.counter)
            assertArrayEquals(name, plaintext, opened.payload)
        }
    }

    @Test
    fun theDesktopSampleOpensToItsWords() {
        val case = Json.parseToJsonElement(resource("frame-v1.json")).jsonObject["cases"]!!.jsonArray.first().jsonObject
        val key = CallFrameCrypto.TrackKey(CallFrameCrypto.senderKey(hex(case.text("callKey")), "participant_7", "audio"))
        assertEquals("hello, frame", key.open(1_234_567, hex(case.text("frame")))!!.payload.toString(Charsets.UTF_8))
    }

    @Test
    fun aFrameThatDoesNotOpenIsDroppedNotThrown() {
        val case = Json.parseToJsonElement(resource("frame-v1.json")).jsonObject["cases"]!!.jsonArray.first().jsonObject
        val frame = hex(case.text("frame"))
        val key = CallFrameCrypto.TrackKey(CallFrameCrypto.senderKey(hex(case.text("callKey")), "participant_7", "audio"))
        // The timestamp is the AAD: moved, the frame does not open.
        assertNull(key.open(1_234_568, frame))
        // A flipped bit anywhere, the wrong version, or too few bytes.
        assertNull(key.open(1_234_567, frame.copyOf().also { it[frame.size - 1] = (it[frame.size - 1].toInt() xor 1).toByte() }))
        assertNull(key.open(1_234_567, frame.copyOf().also { it[0] = 2 }))
        assertNull(key.open(1_234_567, frame.copyOf(20)))
        assertNull(key.open(1_234_567, ByteArray(0)))
        // Another participant's key, as a frame published under someone else's name would be.
        val other = CallFrameCrypto.TrackKey(CallFrameCrypto.senderKey(hex(case.text("callKey")), "participant_8", "audio"))
        assertNull(other.open(1_234_567, frame))
    }

    @Test
    fun theCallKeyIs32BytesOfBase64() {
        assertEquals(32, CallFrameCrypto.callKey(java.util.Base64.getEncoder().encodeToString(ByteArray(32) { 7 }))!!.size)
        assertNull(CallFrameCrypto.callKey(java.util.Base64.getEncoder().encodeToString(ByteArray(16))))
        assertNull(CallFrameCrypto.callKey("not base64!"))
    }

    @Test
    fun countersStartAtZeroPerTrackAndCarryOnForTheSameParticipant() {
        val id = "counter-test-${System.nanoTime()}"
        assertEquals(0, CallFrameCrypto.counterNext(id, "audio"))
        assertEquals(1, CallFrameCrypto.counterNext(id, "audio"))
        assertEquals(0, CallFrameCrypto.counterNext(id, "audio2"))
        assertEquals(2, CallFrameCrypto.counterNext(id, "audio"))
    }

    @Test
    fun theCatalogIsTheDesktopsByteForByte() {
        // The desktop on macOS: AAC-LC from the platform encoder, its AudioSpecificConfig `1188`.
        assertEquals(resource("desktop-aac/catalog.json"), CallCatalog.aac(hex("1188")))
        // What the AAC encoder's config would be, were none stated.
        assertEquals("1188", Hex.of(CallCatalog.audioSpecificConfig(48_000, 1)))
    }

    @Test
    fun bothDesktopCatalogsReadAsTheirRendition() {
        val aac = CallCatalog.rendition(resource("desktop-aac/catalog.json"))!!
        assertEquals("audio", aac.track)
        assertEquals("mp4a.40.2", aac.codec)
        assertEquals(48_000, aac.sampleRate)
        assertEquals(1, aac.channels)
        assertEquals("1188", Hex.of(aac.description!!))
        assertTrue(aac.aac)
        val opus = CallCatalog.rendition(resource("desktop-opus/catalog.json"))!!
        assertEquals("opus", opus.codec)
        assertEquals(80, opus.warmupMs)
        assertEquals("OpusHead", opus.description!!.copyOf(8).toString(Charsets.US_ASCII))
        assertTrue(opus.opus)
    }

    @Test
    fun audioThatIsNotSealedWithTheCallsSchemeIsRefused() {
        val clear = resource("desktop-aac/catalog.json").replace(",\"encryption\":\"happy-calls-frame-v1\"", "")
        assertNull(CallCatalog.rendition(clear))
        assertNull(CallCatalog.rendition(clear.replace("}}}}", ",\"encryption\":\"other\"}}}}")))
        assertNull(CallCatalog.rendition(resource("desktop-aac/catalog.json").replace("legacy", "cmaf")))
        assertNull(CallCatalog.rendition("not json"))
        assertNull(CallCatalog.rendition("{}"))
    }

    @Test
    fun theDesktopsFramesOpenAndRebuildByteForByte() {
        for (kind in listOf("aac", "opus")) {
            val callKey = ByteArray(32) { 7 }
            val key = CallFrameCrypto.TrackKey(CallFrameCrypto.senderKey(callKey, "p1", "audio"))
            val groups = resource("desktop-$kind/frames.hex").lines().filter(String::isNotBlank).map { line -> line.trim().split(' ').map(::hex) }
            assertEquals(20, groups.size)
            var expected = 0L
            var lastTimestamp = -1L
            for (group in groups) for (wire in group) {
                val (timestamp, sealed) = Hang.frameRead(wire)!!
                assertTrue("$kind timestamps rise", timestamp > lastTimestamp)
                lastTimestamp = timestamp
                val opened = checkNotNull(key.open(timestamp, sealed)) { "$kind frame opens" }
                assertEquals("$kind counter", expected++, opened.counter)
                assertTrue(opened.payload.isNotEmpty())
                // What this phone writes for the same frame is the desktop's, byte for byte.
                assertArrayEquals(wire, Hang.frame(timestamp, key.seal(opened.counter, timestamp, opened.payload)))
            }
            // A group is about 100 ms of audio: the desktop's GROUP_MICROS.
            val spans = groups.map { group -> Hang.frameRead(group.last())!!.first - Hang.frameRead(group.first())!!.first }
            assertTrue("$kind groups", spans.all { it < Hang.GROUP_US })
        }
    }

    @Test
    fun varintsAreQuics() {
        for ((value, encoded) in listOf(0L to "00", 37L to "25", 15_293L to "7bbd", 494_878_333L to "9d7f3e7d", 151_288_809_941_952_652L to "c2197c5eff14e88c")) {
            assertEquals(encoded, Hex.of(Varint.encode(value)))
            assertEquals(value to encoded.length / 2, Varint.decode(hex(encoded), 0))
        }
        assertNull(Varint.decode(hex("9d7f"), 0))
    }

    @Test
    fun aCallAndItsSessionReadFromTheWire() {
        val answer = Json.parseToJsonElement(
            """{"call":{"id":"k1","channelId":"c1","status":"ringing","endReason":null,"startedBy":"u1","startedAt":1765900000000,
            "answeredAt":null,"endedAt":null,"declinedBy":[],"recording":true,"participants":[{"participantId":"0123456789abcdef0123456789abcdef",
            "userId":"u1","broadcast":"calls/k1/0123456789abcdef0123456789abcdef","joinedAt":1765900000000,"leftAt":null,"connected":true}]},
            "session":{"relay":{"url":"https://draft-18.cloudflare.mediaoverquic.com/secret","protocols":["moq-transport-18"],"expiresAt":1765903600000},
            "namespace":"calls/k1","publish":"calls/k1/0123456789abcdef0123456789abcdef","participantId":"0123456789abcdef0123456789abcdef",
            "codecs":{"preferred":"mp4a.40.2","fallback":"opus"},"media":{"scheme":"happy-calls-frame-v1","key":"${java.util.Base64.getEncoder().encodeToString(ByteArray(32) { 1 })}"}}}""",
        ).jsonObject
        val call = Call.parse(answer["call"])!!
        assertEquals(CallStatus.Ringing, call.status)
        assertEquals(1, call.present.size)
        val session = CallSession.parse(answer["session"])!!
        assertNull(session.relay.token)
        assertEquals(listOf("moq-transport-18"), session.relay.protocols)
        // The credential in the URL is never printed.
        assertTrue("secret" !in session.toString())
        // A session sealed another way is not one this phone can take part in.
        val other = Json.parseToJsonElement(answer["session"].toString().replace("happy-calls-frame-v1", "other")).jsonObject
        assertNull(CallSession.parse(other))
    }

    @Test
    fun anEndedCallSaysHowItWent() {
        val base = Call("k", CallChannel("c"), CallStatus.Ended, CallEndReason.Hangup, "u1", 1_000, 1_500, 60_000, emptyList(), true, emptyList())
        assertEquals(CallOutcome.Connected, base.outcome)
        assertEquals(CallOutcome.Missed, base.copy(answeredAt = null).outcome)
        assertEquals(CallOutcome.Missed, base.copy(endReason = CallEndReason.Timeout).outcome)
        assertEquals(CallOutcome.Declined, base.copy(endReason = CallEndReason.Declined).outcome)
        assertEquals(CallOutcome.NotConnected, base.copy(endedAt = 1_500).outcome)
        assertNull(base.copy(status = CallStatus.Active).outcome)
    }

    @Test
    fun callsAreOfferedOnlyWithTheCapabilityAndTheFlag() {
        val flagged = Json.parseToJsonElement("""{"featureFlags":["gen_ui_forms","voice_calls"]}""").jsonObject
        val unflagged = Json.parseToJsonElement("""{"featureFlags":["gen_ui_forms"]}""").jsonObject
        assertTrue(callsOffered(true, flagged))
        assertEquals(false, callsOffered(false, flagged))
        assertEquals(false, callsOffered(true, unflagged))
        assertEquals(false, callsOffered(true, JsonObject(emptyMap())))
        assertEquals(false, callsOffered(true, null))
    }

    private fun JsonObject.text(key: String) = this[key]!!.jsonPrimitive.content
}
