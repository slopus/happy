package com.slopus.happy.calls

import com.slopus.happy.chat.long
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject

/**
 * hang's broadcast as a call publishes it (moq-dev/moq `@moq/hang` 0.22, as
 * happy-desktop's `callMedia.ts` uses it): a `catalog.json` track whose one
 * value names the audio rendition, and an audio track of legacy-container
 * frames. happy-cluster's recorder fixtures (`tests/fixtures/desktop-*`) are
 * the oracle: what is published here is what the desktop publishes, byte for
 * byte.
 */
object Hang {
    const val CATALOG_TRACK = "catalog.json"
    /** The one track a participant's voice goes out on, which is also its rendition's name. */
    const val AUDIO_TRACK = "audio"
    /** hang's PRIORITY.catalog and .audio: higher goes first. */
    const val PRIORITY_CATALOG: Byte = 100
    const val PRIORITY_AUDIO: Byte = 80
    /** hang's container MAX_AGE: how long a superseded media group stays fresh. */
    const val MAX_AGE_MS = 30_000L
    /** The audio a group carries: a late joiner starts within this of live (`GROUP_MICROS`). */
    const val GROUP_US = 100_000L
    /** How often the catalog is said again, in a group of its own, for subscribers that join later (`CATALOG_RESTATE_MS`). */
    const val CATALOG_RESTATE_MS = 1_000L
    /** hang's Opus warmup, said in an Opus rendition's catalog entry. */
    const val OPUS_WARMUP_MS = 80

    /**
     * A legacy-container frame: the timestamp in microseconds as a QUIC
     * varint, then the payload (`hang::container::Frame::encode`).
     */
    fun frame(timestampUs: Long, payload: ByteArray): ByteArray {
        val header = Varint.encode(timestampUs)
        return ByteArray(header.size + payload.size).also {
            header.copyInto(it)
            payload.copyInto(it, header.size)
        }
    }

    /** A legacy-container frame read: its timestamp and payload, or null for bytes that are not one. */
    fun frameRead(bytes: ByteArray): Pair<Long, ByteArray>? {
        val (timestamp, length) = Varint.decode(bytes, 0) ?: return null
        return timestamp to bytes.copyOfRange(length, bytes.size)
    }
}

/** QUIC's variable-length integer (RFC 9000 §16), as moq-net encodes it. */
object Varint {
    const val MAX = (1L shl 62) - 1

    fun encode(value: Long): ByteArray {
        require(value in 0..MAX) { "A varint holds 0 to 2^62-1" }
        return when {
            value < (1L shl 6) -> byteArrayOf(value.toByte())
            value < (1L shl 14) -> byteArrayOf((0x40 or (value shr 8).toInt()).toByte(), value.toByte())
            value < (1L shl 30) -> ByteArray(4) { i -> (value shr (8 * (3 - i))).toByte() }.also { it[0] = (it[0].toInt() or 0x80).toByte() }
            else -> ByteArray(8) { i -> (value shr (8 * (7 - i))).toByte() }.also { it[0] = (it[0].toInt() or 0xC0).toByte() }
        }
    }

    /** The value at [offset] and how many bytes it took, or null where the bytes run out. */
    fun decode(bytes: ByteArray, offset: Int): Pair<Long, Int>? {
        if (offset >= bytes.size) return null
        val first = bytes[offset].toInt() and 0xFF
        val length = 1 shl (first shr 6)
        if (offset + length > bytes.size) return null
        var value = (first and 0x3F).toLong()
        for (i in 1 until length) value = (value shl 8) or (bytes[offset + i].toLong() and 0xFF)
        return value to length
    }
}

/**
 * One audio rendition, as a catalog states it: what a decoder needs, and
 * the frame encryption it is sealed with.
 */
data class CallRendition(
    val track: String,
    val codec: String,
    val sampleRate: Int,
    val channels: Int,
    val bitrate: Long?,
    /** The decoder's configuration: an AAC AudioSpecificConfig, or an OpusHead. */
    val description: ByteArray?,
    val container: String,
    val encryption: String?,
    val warmupMs: Int?,
) {
    val aac: Boolean get() = codec.startsWith("mp4a.40.")
    val opus: Boolean get() = codec == "opus"

    /** What a reader compares to tell a new rendition from a restated one. */
    val key: String get() = "$track:$codec:${description?.let(Hex::of).orEmpty()}"

    override fun equals(other: Any?) = other is CallRendition && key == other.key && sampleRate == other.sampleRate && channels == other.channels && encryption == other.encryption
    override fun hashCode() = key.hashCode()
}

object CallCatalog {
    /**
     * This participant's catalog, exactly as the desktop writes it: hang's
     * audio config (`Catalog.encode`, its keys in hang's order) with
     * `encryption` after it.
     */
    fun aac(audioSpecificConfig: ByteArray, sampleRate: Int = 48_000, channels: Int = 1, bitrate: Int = 64_000): String =
        """{"audio":{"renditions":{"${Hang.AUDIO_TRACK}":{"codec":"mp4a.40.2","container":{"kind":"legacy"},"sampleRate":$sampleRate,"numberOfChannels":$channels,"bitrate":$bitrate,"description":"${Hex.of(audioSpecificConfig)}","encryption":"${CallFrameCrypto.SCHEME}"}}}}"""

    /** An AAC-LC AudioSpecificConfig for [sampleRate] and [channels], where the encoder states none (`Catalog.Aac.audioSpecificConfig`). */
    fun audioSpecificConfig(sampleRate: Int, channels: Int): ByteArray {
        val rates = intArrayOf(96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350)
        val index = rates.indexOf(sampleRate).takeIf { it >= 0 } ?: 3
        val objectType = 2 // AAC-LC
        val bits = (objectType shl 11) or (index shl 7) or (channels shl 3)
        return byteArrayOf((bits shr 8).toByte(), bits.toByte())
    }

    /**
     * The first audio rendition a catalog states that a call may play (the
     * desktop's `renditionOf`): hang's legacy container, and sealed with the
     * call's scheme. Unsealed audio, or audio sealed another way, is refused;
     * null too for a catalog that does not read.
     */
    fun rendition(json: String): CallRendition? {
        val root = try { Json.parseToJsonElement(json) as? JsonObject } catch (_: IllegalArgumentException) { null } ?: return null
        val renditions = root["audio"].obj?.get("renditions").obj ?: return null
        // hang ranks renditions by bitrate, highest first, then by name; one rendition is what every client sends.
        val ranked = renditions.entries.mapNotNull { (name, value) -> renditionOf(name, value.obj ?: return@mapNotNull null) }
            .sortedWith(compareByDescending<CallRendition> { it.bitrate ?: 0 }.thenBy { it.track })
        val first = ranked.firstOrNull() ?: return null
        if (first.container != "legacy" || first.encryption != CallFrameCrypto.SCHEME) return null
        return first
    }

    private fun renditionOf(name: String, value: JsonObject): CallRendition? {
        if (value["enabled"]?.toString() == "false") return null
        val codec = value["codec"].str ?: return null
        val sampleRate = value["sampleRate"].long?.toInt()?.takeIf { it > 0 } ?: return null
        val channels = value["numberOfChannels"].long?.toInt()?.takeIf { it > 0 } ?: return null
        val description = value["description"].str?.let(Hex::read)
        return CallRendition(
            // hang names a rendition's track by its key unless the config names another.
            track = value["track"].str ?: name,
            codec = codec,
            sampleRate = sampleRate,
            channels = channels,
            bitrate = value["bitrate"].long,
            description = description,
            container = value["container"].obj?.get("kind").str ?: "legacy",
            encryption = value["encryption"].str,
            warmupMs = value["warmup"].long?.toInt(),
        )
    }
}

object Hex {
    fun of(bytes: ByteArray): String = buildString(bytes.size * 2) {
        for (byte in bytes) {
            val v = byte.toInt() and 0xFF
            append("0123456789abcdef"[v shr 4]).append("0123456789abcdef"[v and 0xF])
        }
    }

    fun read(text: String): ByteArray? {
        if (text.length % 2 != 0) return null
        return ByteArray(text.length / 2) { i ->
            val hi = Character.digit(text[2 * i], 16)
            val lo = Character.digit(text[2 * i + 1], 16)
            if (hi < 0 || lo < 0) return null
            ((hi shl 4) or lo).toByte()
        }
    }
}
