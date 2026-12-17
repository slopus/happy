package com.slopus.happy.calls

import java.nio.ByteBuffer
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicLong
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * happy-calls-frame-v1 (happy-cluster crates/hc-calls/README.md, "Media
 * keys"): every media frame sealed end to end with the call's key, which the
 * relay never holds. The desktop's `callFrameCrypto.ts`, on javax.crypto.
 *
 * - Each sender's key is HKDF-SHA256 of the call key, with an empty salt and
 *   info `happy-calls-frame-v1/<participantId>/<track>`, 32 bytes, AES-256-GCM.
 * - The nonce is 4 zero bytes and the frame's counter, 8 bytes big-endian,
 *   from 0 for each participant's track and one more each frame.
 * - The additional data is the frame's hang timestamp in microseconds, 8
 *   bytes big-endian, which stays in the clear.
 * - A sealed frame is `0x01 || counter || ciphertext || tag`.
 */
object CallFrameCrypto {
    const val SCHEME = "happy-calls-frame-v1"
    private const val VERSION: Byte = 0x01
    private const val COUNTER_BYTES = 8
    private const val TAG_BYTES = 16
    private const val HEADER_BYTES = 1 + COUNTER_BYTES
    const val KEY_BYTES = 32

    /** The call key from the session's base64, or null when it is not 32 bytes of base64. */
    fun callKey(base64: String): ByteArray? = try {
        java.util.Base64.getDecoder().decode(base64.trim()).takeIf { it.size == KEY_BYTES }
    } catch (_: IllegalArgumentException) { null }

    /** One sender's track key: HKDF-SHA256(ikm = call key, salt = empty, info = scheme/participant/track). */
    fun senderKey(callKey: ByteArray, participantId: String, track: String): ByteArray {
        require(callKey.size == KEY_BYTES) { "A call key is 32 bytes" }
        val info = "$SCHEME/$participantId/$track".toByteArray(Charsets.UTF_8)
        // Extract: an empty salt is a hash's length of zeros (RFC 5869 §2.2).
        val extract = Mac.getInstance("HmacSHA256")
        extract.init(SecretKeySpec(ByteArray(32), "HmacSHA256"))
        val prk = extract.doFinal(callKey)
        // Expand: one block is all 32 bytes need.
        val expand = Mac.getInstance("HmacSHA256")
        expand.init(SecretKeySpec(prk, "HmacSHA256"))
        expand.update(info)
        expand.update(1)
        return expand.doFinal()
    }

    private fun nonce(counter: Long): ByteArray = ByteBuffer.allocate(12).putInt(0).putLong(counter).array()
    private fun aad(timestampUs: Long): ByteArray = ByteBuffer.allocate(8).putLong(timestampUs).array()

    /** A frame opened: its [counter] and the codec [payload] it carried. */
    class Opened(val counter: Long, val payload: ByteArray)

    /**
     * One sender track's key, ready for frames: [seal] for the reader's own,
     * [open] for someone else's. Not thread-safe; one per track.
     */
    class TrackKey(senderKey: ByteArray) {
        private val key = SecretKeySpec(senderKey, "AES")
        private val cipher: Cipher = Cipher.getInstance("AES/GCM/NoPadding")

        fun seal(counter: Long, timestampUs: Long, payload: ByteArray): ByteArray {
            cipher.init(Cipher.ENCRYPT_MODE, key, GCMParameterSpec(TAG_BYTES * 8, nonce(counter)))
            cipher.updateAAD(aad(timestampUs))
            val sealed = cipher.doFinal(payload)
            return ByteBuffer.allocate(HEADER_BYTES + sealed.size).put(VERSION).putLong(counter).put(sealed).array()
        }

        /** The frame's payload, or null for one that does not open: wrong version, too short, wrong key, tampered or timestamp moved. */
        fun open(timestampUs: Long, frame: ByteArray): Opened? {
            if (frame.size < HEADER_BYTES + TAG_BYTES || frame[0] != VERSION) return null
            val counter = ByteBuffer.wrap(frame, 1, COUNTER_BYTES).long
            return try {
                cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_BYTES * 8, nonce(counter)))
                cipher.updateAAD(aad(timestampUs))
                Opened(counter, cipher.doFinal(frame, HEADER_BYTES, frame.size - HEADER_BYTES))
            } catch (_: AEADBadTagException) {
                null
            } catch (_: java.security.GeneralSecurityException) {
                null
            }
        }
    }

    private val counters = ConcurrentHashMap<String, AtomicLong>()

    /**
     * The next counter for this participant's track, from 0 and never
     * repeated for as long as the process lives: a participant who
     * reconnects (the same participant ID) carries on where it was, and a
     * new join is a new participant ID with its own count.
     */
    fun counterNext(participantId: String, track: String): Long =
        counters.getOrPut("$participantId/$track") { AtomicLong() }.getAndIncrement()
}
