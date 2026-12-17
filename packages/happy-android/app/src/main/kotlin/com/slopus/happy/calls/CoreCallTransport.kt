package com.slopus.happy.calls

import android.util.Log
import uniffi.happy_calls_core.CallRelayListener
import uniffi.happy_calls_core.PeerTrack
import uniffi.happy_calls_core.RelayDial
import uniffi.happy_calls_core.RelayStatus
import uniffi.happy_calls_core.CallRelay as CoreRelay

/**
 * [CallTransport] over the shared Rust core (`packages/happy-calls-core`,
 * moq-net/hang/moq-json/moq-tokio =0.22.3 over UniFFI 0.32.2), the same
 * one happy-ios runs. Its library is built by `build-android.sh` into the
 * app's jniLibs; without it ([available] false) a call has no media and
 * says so.
 */
class CoreCallTransport private constructor(session: CallSession, listener: CallTransportListener) : CallTransport {
    private val relay: CoreRelay = CoreRelay(dialOf(session.relay), session.namespace, session.publish, Listener(listener))

    override fun update(relay: CallRelay) = this.relay.update(dialOf(relay))

    override fun catalog(json: String) = relay.catalogUpdate(json)

    override fun audio(timestampUs: Long, payload: ByteArray, keyframe: Boolean) = relay.audioWrite(timestampUs.toULong(), payload, keyframe)

    override fun audioCut() = relay.audioCut()

    override fun peers(broadcasts: Map<String, String>) = relay.peersUpdate(broadcasts)

    override fun close() {
        relay.shutdown()
        relay.destroy()
    }

    private class Listener(private val to: CallTransportListener) : CallRelayListener {
        override fun statusUpdated(status: RelayStatus) = to.statusUpdated(
            when (status) {
                RelayStatus.Connecting -> CallLinkStatus.Connecting
                RelayStatus.Connected -> CallLinkStatus.Connected
                RelayStatus.Reconnecting -> CallLinkStatus.Reconnecting
                is RelayStatus.Refused -> CallLinkStatus.Refused(status.reason)
            },
        )

        override fun peerTrack(participantId: String, track: PeerTrack?) = to.peerTrack(participantId, track?.let(::renditionOf))

        override fun peerFrame(participantId: String, track: String, timestampUs: ULong, payload: ByteArray) =
            to.peerFrame(participantId, track, timestampUs.toLong(), payload)
    }

    companion object {
        private const val TAG = "HappyCalls"

        /**
         * Loads the core the JNI way first, so its `JNI_OnLoad` runs and sets
         * up moq-tokio's platform TLS verifier (the OS trust store); UniFFI's
         * JNA then opens the same library. False where the app was built
         * without it.
         */
        val available: Boolean by lazy {
            try {
                System.loadLibrary("happy_calls_core")
                Log.i(TAG, uniffi.happy_calls_core.coreVersion())
                true
            } catch (e: Throwable) {
                Log.w(TAG, "The calls core isn't in this build", e)
                false
            }
        }

        /** Dials through the core, or refuses where this build has none. */
        val factory = CallTransportFactory { session, listener ->
            if (!available) throw CallException(CallRefusal.Unavailable)
            CoreCallTransport(session, listener)
        }

        /** The relay as the session gives it: the real relay is verified against the system's roots, nothing pinned. */
        fun dialOf(relay: CallRelay) = RelayDial(relay.url, relay.token, relay.protocols, relay.fingerprints)

        fun renditionOf(track: PeerTrack) = CallRendition(
            track = track.track,
            codec = track.codec,
            sampleRate = track.sampleRate.toInt(),
            channels = track.channels.toInt(),
            bitrate = null,
            description = track.description,
            // The core reads hang's legacy container alone.
            container = "legacy",
            encryption = track.encryption,
            warmupMs = null,
        )
    }
}
