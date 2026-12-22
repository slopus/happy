package com.slopus.happy.calls

import androidx.test.platform.app.InstrumentationRegistry
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import uniffi.happy_calls_core.*

/** Opt-in live check. No credentials, microphone or peer. Auth refusal proves TLS completed. */
class RelayHandshakeTest {
    @Test fun publicRelayReachesAuthentication() {
        assumeTrue(InstrumentationRegistry.getArguments().getString("relaySmoke") == "true")
        assertTrue(CoreCallTransport.available)
        val response = ArrayBlockingQueue<String>(1)
        val relay = uniffi.happy_calls_core.CallRelay(
            RelayDial("https://draft-18.cloudflare.mediaoverquic.com/", null, listOf("moq-transport-18"), emptyList()),
            "probe", "probe/local", object : CallRelayListener {
                override fun statusUpdated(status: RelayStatus) {
                    if (status is RelayStatus.Refused) response.offer(status.reason)
                }
                override fun peerTrack(participantId: String, track: PeerTrack?) = Unit
                override fun peerFrame(participantId: String, track: String, timestampUs: ULong, payload: ByteArray) = Unit
            },
        )
        try {
            assertEquals("unauthorized", response.poll(20, TimeUnit.SECONDS))
        } finally {
            relay.shutdown()
            relay.destroy()
        }
    }
}
