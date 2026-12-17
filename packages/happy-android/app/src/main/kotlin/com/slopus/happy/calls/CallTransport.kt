package com.slopus.happy.calls

/** How this phone's connection to the call's relay stands. */
sealed interface CallLinkStatus {
    data object Connecting : CallLinkStatus
    data object Connected : CallLinkStatus
    /** Lost and dialing again, keeping the broadcast and every reader. */
    data object Reconnecting : CallLinkStatus
    /**
     * The relay would not take the session (a refused or expired
     * credential), or can't be dialed at all: nothing more is tried until
     * [CallTransport.update] hands over a renewed one.
     */
    data class Refused(val reason: String) : CallLinkStatus
}

/** What the relay tells the media, from the transport's own threads. Each returns quickly. */
interface CallTransportListener {
    fun statusUpdated(status: CallLinkStatus)
    /** A peer's broadcast offers [rendition], or, null, nothing any more. */
    fun peerTrack(participantId: String, rendition: CallRendition?)
    /** One frame of a peer's current track, as it was sealed. */
    fun peerFrame(participantId: String, track: String, timestampUs: Long, payload: ByteArray)
}

/**
 * One call's MoQ connection (IETF moq-transport draft 18 over QUIC), as the
 * shared Rust core gives it (`packages/happy-calls-core`, [CoreCallTransport]):
 * the relay dialed verbatim, the session's token presented in SETUP only
 * when given, only its protocols offered; this participant's hang broadcast
 * out (its catalog restated every second, its audio in hang's legacy
 * container, a group every 100 ms) and each listed peer's in. It knows
 * nothing of keys or codecs: what goes out is sealed first, what comes in is
 * opened after.
 */
interface CallTransport {
    /** A renewed credential: a new dial where anything changed, keeping everything open; also after [CallLinkStatus.Refused]. */
    fun update(relay: CallRelay)

    /** The catalog's JSON; the first one announces the broadcast. */
    fun catalog(json: String)

    /** One sealed audio frame at [timestampUs]; [keyframe] starts a new group. */
    fun audio(timestampUs: Long, payload: ByteArray, keyframe: Boolean)

    /** Closes the open audio group, before a gap (muted, or the microphone lost). */
    fun audioCut()

    /** Everyone else in the call, participant ID to broadcast path: only these are followed. */
    fun peers(broadcasts: Map<String, String>)

    /** Withdraws the broadcast and closes the connection. Idempotent; the listener hears nothing more. */
    fun close()
}

/** Dials a call's relay for [session], telling [listener]. */
fun interface CallTransportFactory {
    fun connect(session: CallSession, listener: CallTransportListener): CallTransport
}
