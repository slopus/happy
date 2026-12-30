package com.slopus.happy.calls

import androidx.compose.runtime.Immutable
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.bool
import com.slopus.happy.chat.long
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import com.slopus.happy.chat.strings
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/*
 * Happy Calls (happy-cluster API.md, "Happy Calls"): audio-only voice calls
 * with people in Messaging, or directly with an agent. These are the
 * phone's own shapes for the server's `/v0/calls` routes, read once here at
 * the boundary, as the desktop's `callsRead.ts` does.
 */

enum class CallStatus(val wire: String) {
    /** Only in a DM, until someone answers or it is missed. */
    Ringing("ringing"),
    Active("active"),
    Ended("ended");

    companion object {
        fun of(wire: String?) = entries.firstOrNull { it.wire == wire }
    }
}

enum class CallEndReason(val wire: String) {
    Hangup("hangup"), Missed("missed"), Declined("declined"), Timeout("timeout"), Failed("failed");

    companion object {
        fun of(wire: String?) = entries.firstOrNull { it.wire == wire }
    }
}

/** A channel is a place to call. A person is a participant. An agent can be both. */
@Immutable
sealed interface CallDestination

@Immutable
sealed interface CallParty

@Immutable
data class CallChannel(val id: String) : CallDestination

@Immutable
data class CallUser(val id: String) : CallParty

/** From Home, the server chooses the member's Happy. Only a focused start supplies an ID. */
@Immutable
data class CallAgent(val id: String?, val title: String?) : CallDestination, CallParty {
    companion object {
        fun parse(json: JsonObject) = CallAgent(json["agentId"].str, json["agentTitle"].str?.takeIf { it.isNotBlank() })
    }
}

@Immutable
data class CallParticipant(
    val participantId: String,
    val party: CallParty,
    /** Where they publish on the relay: `calls/<callId>/<participantId>`. */
    val broadcast: String,
    val joinedAt: Long,
    /** When they left; null while they are in it. */
    val leftAt: Long?,
    /** The server heard from their client within the last 45 s. */
    val connected: Boolean,
) {
    val userId: String? get() = (party as? CallUser)?.id

    companion object {
        fun parse(value: JsonElement?): CallParticipant? {
            val json = value.obj ?: return null
            val id = json["participantId"].str ?: return null
            return CallParticipant(
                participantId = id,
                party = when (json["role"].str) {
                    null, "user" -> CallUser(json["userId"].str ?: return null)
                    "agent" -> CallAgent.parse(json)
                    else -> return null
                },
                broadcast = json["broadcast"].str ?: return null,
                joinedAt = json["joinedAt"].long ?: 0,
                leftAt = json["leftAt"].long,
                connected = json["connected"].bool ?: false,
            )
        }
    }
}

@Immutable
data class Call(
    val id: String,
    val destination: CallDestination,
    val status: CallStatus,
    val endReason: CallEndReason?,
    val startedBy: String,
    val startedAt: Long,
    /** When someone other than the caller joined a DM's call; a channel's call is answered as it starts. */
    val answeredAt: Long?,
    val endedAt: Long?,
    val declinedBy: List<String>,
    /** Only messaging calls are recorded. */
    val recording: Boolean,
    /** Everyone who joined, in the order they did, including those who left. */
    val participants: List<CallParticipant>,
) {
    val channelId: String? get() = (destination as? CallChannel)?.id

    /** Who is in it now. */
    val present: List<CallParticipant> get() = participants.filter { it.leftAt == null }

    companion object {
        fun parse(value: JsonElement?): Call? {
            val json = value.obj ?: return null
            val destination = when (json["kind"].str) {
                null, "messaging" -> CallChannel(json["channelId"].str ?: return null)
                "agent" -> CallAgent.parse(json)
                else -> return null
            }
            return Call(
                id = json["id"].str ?: return null,
                destination = destination,
                status = CallStatus.of(json["status"].str) ?: return null,
                endReason = CallEndReason.of(json["endReason"].str),
                startedBy = json["startedBy"].str ?: return null,
                startedAt = json["startedAt"].long ?: return null,
                answeredAt = json["answeredAt"].long,
                endedAt = json["endedAt"].long,
                declinedBy = json["declinedBy"].strings.orEmpty(),
                recording = destination is CallChannel && json["recording"].bool != false,
                participants = json["participants"].arr.orEmpty().mapNotNull(CallParticipant::parse),
            )
        }
    }
}

/**
 * The relay a call's media goes through, exactly as the server gave it, so
 * the provider can change without the phone changing. [url] is dialed
 * verbatim and may hold the credential: never logged.
 */
data class CallRelay(
    val url: String,
    /** A credential presented in SETUP, only when given. */
    val token: String?,
    /** The MoQ versions to offer, and only these. */
    val protocols: List<String>,
    /** Unix ms. */
    val expiresAt: Long,
    /** SHA-256 certificate fingerprints to pin: a development relay on a self-signed certificate only, never from the server. */
    val fingerprints: List<String> = emptyList(),
) {
    override fun toString() = "CallRelay(protocols=$protocols, expiresAt=$expiresAt)"

    companion object {
        fun parse(value: JsonElement?): CallRelay? {
            val json = value.obj ?: return null
            return CallRelay(
                url = json["url"].str ?: return null,
                token = json["token"].str,
                protocols = json["protocols"].strings?.takeIf { it.isNotEmpty() } ?: return null,
                expiresAt = json["expiresAt"].long ?: return null,
            )
        }
    }
}

/**
 * Everything the media needs to take part in a call. Only the calls store
 * and the media it opens ever hold one: it carries the relay's credential
 * and the call's key.
 */
class CallSession(
    val relay: CallRelay,
    /** Where the call's broadcasts are. */
    val namespace: String,
    /** The one broadcast this phone publishes. */
    val publish: String,
    val participantId: String,
    val preferredCodec: String,
    val fallbackCodec: String,
    /** The call's key, 32 bytes. */
    val key: ByteArray,
) {
    override fun toString() = "CallSession(participant=$participantId, $relay)"

    fun withRelay(next: CallRelay) = CallSession(next, namespace, publish, participantId, preferredCodec, fallbackCodec, key)

    companion object {
        fun parse(value: JsonElement?): CallSession? {
            val json = value.obj ?: return null
            val media = json["media"].obj ?: return null
            if (media["scheme"].str != CallFrameCrypto.SCHEME) return null
            val codecs = json["codecs"].obj
            return CallSession(
                relay = CallRelay.parse(json["relay"]) ?: return null,
                namespace = json["namespace"].str ?: return null,
                publish = json["publish"].str ?: return null,
                participantId = json["participantId"].str ?: return null,
                preferredCodec = codecs?.get("preferred").str ?: "mp4a.40.2",
                fallbackCodec = codecs?.get("fallback").str ?: "opus",
                key = media["key"].str?.let(CallFrameCrypto::callKey) ?: return null,
            )
        }
    }
}

enum class RecordingStatus(val wire: String) {
    Recording("recording"), Processing("processing"), Ready("ready"), Failed("failed");

    companion object {
        fun of(wire: String?) = entries.firstOrNull { it.wire == wire }
    }
}

/** One person's voice in a call's recording, as its own fragmented MP4. */
@Immutable
data class RecordingTrack(
    val participantId: String,
    val userId: String,
    val track: String,
    val codec: String,
    val mime: String,
    /** Where it starts, from the call's `startedAt`. */
    val startOffsetMs: Long,
    val durationMs: Long,
    val size: Long,
    val finished: Boolean,
) {
    companion object {
        fun parse(value: JsonElement?): RecordingTrack? {
            val json = value.obj ?: return null
            return RecordingTrack(
                participantId = json["participantId"].str ?: return null,
                userId = json["userId"].str ?: "",
                track = json["track"].str ?: return null,
                codec = json["codec"].str ?: "",
                mime = json["mime"].str ?: "audio/mp4",
                startOffsetMs = (json["startOffsetMs"].long ?: 0).coerceAtLeast(0),
                durationMs = json["durationMs"].long ?: 0,
                size = json["size"].long ?: 0,
                finished = json["finished"].bool ?: false,
            )
        }
    }
}

@Immutable
data class CallRecording(
    val callId: String,
    val status: RecordingStatus,
    val durationMs: Long?,
    val tracks: List<RecordingTrack>,
) {
    /** How long it plays: its own length, else its last track's end. */
    val playMs: Long get() = durationMs ?: (tracks.maxOfOrNull { it.startOffsetMs + it.durationMs } ?: 0)

    /** Ready, with a voice in it; a recording that holds none reads as unavailable, never as 0:00. */
    val playable: Boolean get() = status == RecordingStatus.Ready && playMs > 0 && tracks.any { it.size > 0 }

    companion object {
        fun parse(value: JsonElement?): CallRecording? {
            val json = value.obj ?: return null
            return CallRecording(
                callId = json["callId"].str ?: return null,
                status = RecordingStatus.of(json["status"].str) ?: return null,
                durationMs = json["durationMs"].long,
                tracks = json["tracks"].arr.orEmpty().mapNotNull(RecordingTrack::parse),
            )
        }
    }
}

/** How an ended call went, as its card says it (desktop's `callOutcomeOf`); null while it goes on. */
enum class CallOutcome { Connected, Missed, Declined, NotConnected }

/** A call that ended this soon after it started never connected anyone. */
private const val CALL_CONNECT_MS = 1_000L

val Call.outcome: CallOutcome?
    get() = when {
        status != CallStatus.Ended -> null
        endReason == CallEndReason.Declined -> CallOutcome.Declined
        endReason == CallEndReason.Missed || endReason == CallEndReason.Timeout || answeredAt == null -> CallOutcome.Missed
        endedAt != null && endedAt - startedAt < CALL_CONNECT_MS -> CallOutcome.NotConnected
        else -> CallOutcome.Connected
    }

/** The `calls.*` events, each a hint to read again over HTTP. */
object CallEvents {
    const val CALL_UPDATED = "calls.call.updated"
    const val RECORDING_UPDATED = "calls.recording.updated"
    /** `{ callId, channelId }`: its message was deleted, and the call with it (ended first while it went on), its recording too. */
    const val CALL_DELETED = "calls.call.deleted"

    /** The call an event is about. */
    fun callId(type: String, data: JsonObject): String? = when (type) {
        CALL_UPDATED -> data["call"].obj?.get("id").str ?: data["callId"].str
        RECORDING_UPDATED, CALL_DELETED -> data["callId"].str
        else -> null
    }

    /** The channel a `calls.call.updated` or `calls.call.deleted` names. */
    fun channelId(data: JsonObject): String? = data["call"].obj?.get("channelId").str ?: data["channelId"].str
}

/** The external flag that turns calls on, among `GET /v0/config`'s `featureFlags`. */
const val CALLS_FEATURE_FLAG = "voice_calls"

/** Whether calls are offered: health's `capabilities.calls` and the config's `voice_calls` flag, both. */
fun callsOffered(healthCalls: Boolean, config: JsonObject?): Boolean =
    healthCalls && config?.get("featureFlags").strings?.contains(CALLS_FEATURE_FLAG) == true

/** The additional server capability and flag, both required on top of ordinary Happy Calls. */
fun agentCallsOffered(healthAgentCalls: Boolean, config: JsonObject?): Boolean =
    healthAgentCalls && config?.get("featureFlags").strings?.contains("agent_calls") == true
