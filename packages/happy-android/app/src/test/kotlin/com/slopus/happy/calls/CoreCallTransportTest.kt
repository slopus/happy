package com.slopus.happy.calls

import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith

/**
 * A build or ABI without `libhappy_calls_core.so` (here the JVM, which has
 * none) refuses a call as unavailable instead of crashing on the link: the
 * store builds carry it for every ABI they ship (verify<Variant>CallsCoreAbis).
 */
@RunWith(AndroidJUnit4::class)
class CoreCallTransportTest {
    @Test
    fun withoutTheCoreACallIsRefusedNotCrashed() {
        assertFalse(CoreCallTransport.available)
        try {
            CoreCallTransport.factory.connect(
                CallSession(CallRelay("https://relay", null, listOf("moq-transport-18"), 0), "calls/k1", "calls/k1/pme", "pme", "mp4a.40.2", "opus", ByteArray(32)),
                object : CallTransportListener {
                    override fun statusUpdated(status: CallLinkStatus) = Unit
                    override fun peerTrack(participantId: String, rendition: CallRendition?) = Unit
                    override fun peerFrame(participantId: String, track: String, timestampUs: Long, payload: ByteArray) = Unit
                },
            )
            fail("connected without the core")
        } catch (e: CallException) {
            assertEquals(CallRefusal.Unavailable, e.refusal)
        }
    }
}
