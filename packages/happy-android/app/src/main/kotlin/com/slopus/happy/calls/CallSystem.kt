package com.slopus.happy.calls

import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import android.util.Log
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** A DM call ringing for the person on this phone, from a session's store or, before the store knows, its push. */
data class RingingCall(
    val connectionId: String,
    val callId: String,
    val channelId: String,
    /** Who calls, by name. */
    val caller: String,
    /** Where, for a group DM: its people's names; null for a DM with the caller alone. */
    val place: String?,
    val startedAt: Long,
) {
    val key: String get() = callKey(connectionId, channelId)
}

/** The call this phone is in, as the phone outside the app shows it. */
data class OngoingCall(
    val connectionId: String,
    val destination: CallDestination,
    val callId: String?,
    /** `# name`, or the DM's people. */
    val title: String,
    val phase: CallPhase,
    val since: Long?,
    val muted: Boolean,
    val speaker: Boolean,
    val microphoneUnavailable: Boolean,
) {
    val key: String get() = when (destination) {
        is CallChannel -> callKey(connectionId, destination.id)
        // Stable across the start response and token refreshes. No channel is involved.
        is CallAgent -> "agent/$connectionId/${destination.id.orEmpty()}"
    }
}

/** One call per channel on a connection: a ringing call and the one answered share it. */
internal fun callKey(connectionId: String, channelId: String) = "$connectionId/$channelId"

/** What a session tells the phone about its calls' people and places. */
interface CallWords {
    fun name(userId: String): String?
    /** `# name`, or a DM's other people's names. */
    fun title(channelId: String): String?
    /** A DM's people other than the reader and [userId]: empty for a DM with them alone. */
    fun othersBut(channelId: String, userId: String): List<String>
}

/**
 * Happy Calls outside the app's screens, for every connection's
 * [CallsStore]: the ringing (a full-screen call notification, from a push
 * before the session reads it), the ongoing call's foreground service and
 * notification, and the system's own call (a self-managed
 * [android.telecom.ConnectionService], [CallTelecom]) which routes the
 * audio, holds other calls and answers from a headset. Everything the person
 * does there (answer, decline, hang up, the speaker) goes to the store.
 */
class CallSystem(
    context: Context,
    private val scope: CoroutineScope,
    /** The connection's session's store, starting the session if it isn't running. */
    private val storeOf: (connectionId: String) -> CallsStore?,
    /** Opens the call's channel in the app. */
    private val open: (connectionId: String, channelId: String) -> Unit,
) {
    private val context = context.applicationContext
    private val followed = HashMap<String, Pair<CallsStore, Job>>()
    private val wordsOf = HashMap<String, CallWords>()
    private val fromStores = HashMap<String, List<RingingCall>>()
    private val activeOf = HashMap<String, OngoingCall>()
    private val pushed = HashMap<String, RingingCall>()
    private val lock = Any()

    private val ringingState = MutableStateFlow<List<RingingCall>>(emptyList())
    /** Every call ringing for the person, newest first. */
    val ringing: StateFlow<List<RingingCall>> = ringingState.asStateFlow()

    private val ongoingState = MutableStateFlow<OngoingCall?>(null)
    /** The one call the phone is in, on whichever connection. */
    val ongoing: StateFlow<OngoingCall?> = ongoingState.asStateFlow()

    private val telecom = CallTelecom(this.context)
    private var routed: Boolean? = null

    /** Follows a session's calls; a second call for the connection replaces the first. */
    fun follow(connectionId: String, store: CallsStore, words: CallWords) {
        synchronized(lock) {
            followed.remove(connectionId)?.second?.cancel()
            wordsOf[connectionId] = words
            val job = scope.launch {
                store.snapshot.collect { snapshot -> taken(connectionId, snapshot, words) }
            }
            followed[connectionId] = store to job
        }
    }

    /** The session closed: its ringing and call go. */
    fun unfollow(connectionId: String) {
        synchronized(lock) {
            followed.remove(connectionId)?.second?.cancel()
            fromStores.remove(connectionId)
            activeOf.remove(connectionId)
        }
        publish()
    }

    private fun taken(connectionId: String, snapshot: CallsSnapshot, words: CallWords) {
        val ringing = snapshot.incoming.mapNotNull { call ->
            val channel = call.channelId ?: return@mapNotNull null
            RingingCall(
                connectionId, call.id, channel,
                caller = words.name(call.startedBy).orEmpty(),
                place = words.othersBut(channel, call.startedBy).takeIf { it.isNotEmpty() }?.let { words.title(channel) },
                startedAt = call.startedAt,
            )
        }
        val active = snapshot.active?.let { active ->
            val title = when (val destination = active.destination) {
                is CallChannel -> words.title(destination.id).orEmpty()
                is CallAgent -> active.agent?.title ?: destination.title ?: context.getString(com.slopus.happy.R.string.call_title)
            }
            OngoingCall(
                connectionId, active.destination, active.callId, title, active.phase, active.since,
                active.muted, active.speaker, active.microphone is CallMicrophone.Unavailable,
            )
        }
        synchronized(lock) {
            if (followed[connectionId] == null) return
            fromStores[connectionId] = ringing
            if (active == null) activeOf.remove(connectionId) else activeOf[connectionId] = active
            // The store has it now: what it says rings, or doesn't.
            ringing.forEach { pushed.remove(it.callId) }
        }
        publish()
    }

    /**
     * A DM's call rang by push ([CallPush]): it rings at once, from the
     * push's words, while the connection's store reads it; the store's word
     * then replaces it, and it stops at the push's deadline whatever happens.
     */
    fun pushed(push: CallPush, connectionId: String) {
        if (push.event == CallPush.Event.Ended) {
            if (synchronized(lock) { pushed.remove(push.callId) } != null) publish()
            // Answered elsewhere, declined or missed: the store reads it again, and stops ringing.
            storeFollowed(connectionId)?.callRead(push.callId)
            return
        }
        val now = System.currentTimeMillis()
        val until = push.expiresAt ?: (now + CallsStore.RING_MS)
        if (until <= now) return
        val call = RingingCall(connectionId, push.callId, push.channelId, push.callerName.orEmpty(), null, until - CallsStore.RING_MS)
        synchronized(lock) {
            if (activeOf.values.any { it.callId == push.callId }) return
            if (fromStores.values.flatten().any { it.callId == push.callId }) return
            pushed[push.callId] = call
        }
        publish()
        scope.launch {
            val store = storeOf(connectionId)
            if (store != null) {
                try {
                    store.callFetch(push.callId)
                    // Read: the store's own ringing stands for it, or nothing rings.
                    synchronized(lock) { pushed.remove(push.callId) }
                    publish()
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    // Unread: the push's ring stands until its deadline.
                }
            }
            delay((until - System.currentTimeMillis()).coerceAtLeast(0))
            if (synchronized(lock) { pushed.remove(push.callId) } != null) publish()
        }
    }

    /** Answers a ringing call: the channel opens, and the store joins it, leaving any other. */
    fun answer(connectionId: String, callId: String, channelId: String) {
        synchronized(lock) { pushed.remove(callId) }
        publish()
        open(connectionId, channelId)
        scope.launch {
            val store = storeOf(connectionId) ?: return@launch
            try {
                store.join(callId, channelId)
            } catch (e: CancellationException) {
                throw e
            } catch (e: CallException) {
                Log.i(TAG, "Answering failed: ${e.refusal}")
            }
        }
    }

    fun decline(connectionId: String, callId: String) {
        synchronized(lock) { pushed.remove(callId) }
        publish()
        scope.launch { storeOf(connectionId)?.decline(callId) }
    }

    /** Leaves the call the phone is in. */
    fun hangUp() {
        val ongoing = ongoingState.value ?: return
        storeFollowed(ongoing.connectionId)?.leave()
    }

    fun muted(muted: Boolean) {
        val ongoing = ongoingState.value ?: return
        storeFollowed(ongoing.connectionId)?.muted(muted)
    }

    /** The system moved the call's audio (a headset, the speaker): the store says so. */
    internal fun routedBySystem(speaker: Boolean) {
        val ongoing = ongoingState.value ?: return
        routed = speaker
        storeFollowed(ongoing.connectionId)?.speaker(speaker)
    }

    private fun storeFollowed(connectionId: String): CallsStore? = synchronized(lock) { followed[connectionId]?.first }

    internal fun ringingByKey(key: String): RingingCall? = ringingState.value.firstOrNull { it.key == key }

    private fun publish() {
        val (ringing, ongoing) = synchronized(lock) {
            val stores = fromStores.values.flatten()
            val all = (stores + pushed.values.filter { push -> stores.none { it.callId == push.callId } })
                .distinctBy { it.callId }
                .sortedByDescending { it.startedAt }
            // A call the phone is in doesn't ring as well.
            val ongoing = activeOf.values.firstOrNull()
            all.filter { it.callId != ongoing?.callId } to ongoing
        }
        val before = ringingState.value
        val was = ongoingState.value
        ringingState.value = ringing
        ongoingState.value = ongoing
        ringingChanged(before, ringing, ongoing != null)
        ongoingChanged(was, ongoing)
    }

    private fun ringingChanged(before: List<RingingCall>, after: List<RingingCall>, busy: Boolean) {
        val gone = before.filter { old -> after.none { it.callId == old.callId } }
        val came = after.filter { new -> before.none { it.callId == new.callId } }
        for (call in gone) {
            CallNotifications.ringCancel(context, call)
            if (ongoingState.value?.key != call.key) telecom.ended(call.key, missed = true)
        }
        for (call in came) {
            CallNotifications.ring(context, call, busy)
            telecom.incoming(call.key)
        }
    }

    private fun ongoingChanged(before: OngoingCall?, after: OngoingCall?) {
        if (before == after) return
        if (after == null) {
            before?.let { telecom.ended(it.key, missed = false) }
            CallService.stop(context)
            routeClear()
            routed = null
            return
        }
        if (before == null || before.key != after.key) {
            before?.let { telecom.ended(it.key, missed = false) }
            telecom.ongoing(after.key)
            CallService.start(context)
        } else {
            CallService.update(context)
        }
        if (after.phase == CallPhase.Live || after.phase == CallPhase.Reconnecting) telecom.active(after.key)
        if (routed != after.speaker) {
            routed = after.speaker
            if (!telecom.route(after.key, after.speaker)) routeDirect(after.speaker)
        }
    }

    /** Without the system's call, the speaker is chosen here. */
    private fun routeDirect(speaker: Boolean) {
        val audio = context.getSystemService(AudioManager::class.java) ?: return
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                if (speaker) {
                    audio.availableCommunicationDevices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }?.let(audio::setCommunicationDevice)
                } else {
                    audio.clearCommunicationDevice()
                }
            } else {
                @Suppress("DEPRECATION")
                audio.isSpeakerphoneOn = speaker
            }
        } catch (e: RuntimeException) {
            Log.w(TAG, "Routing the call's audio failed", e)
        }
    }

    private fun routeClear() {
        if (telecom.used) return
        routeDirect(false)
    }

    private companion object {
        const val TAG = "HappyCalls"
    }
}
