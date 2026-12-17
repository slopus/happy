package com.slopus.happy.calls

import android.content.ComponentName
import android.content.Context
import android.net.Uri
import android.os.Bundle
import android.telecom.CallAudioState
import android.telecom.Connection
import android.telecom.ConnectionRequest
import android.telecom.ConnectionService
import android.telecom.DisconnectCause
import android.telecom.PhoneAccount
import android.telecom.PhoneAccountHandle
import android.telecom.TelecomManager
import android.util.Log
import com.slopus.happy.R

/**
 * Happy Calls as the system's own calls: a self-managed
 * [ConnectionService] ([CallConnectionService]). The system then knows the
 * phone is in a call: it routes the audio (earpiece, speaker, headset,
 * Bluetooth), holds the call for a cellular one, lets a headset's button
 * answer or hang up, ends it for a cellular call the person answers, and
 * keeps other apps' audio out. Each call is one
 * [CallConnection], keyed by [callKey]: a ringing call's becomes the answered
 * call's. Where the system refuses (a phone without telecom, a refused
 * account), calls go on without it and [used] stays false.
 */
internal class CallTelecom(private val context: Context) {
    private val manager: TelecomManager? = context.getSystemService(TelecomManager::class.java)
    private val handle = PhoneAccountHandle(ComponentName(context, CallConnectionService::class.java), ACCOUNT)
    private var registered = false

    /** Whether a call of the system's carries the call now. */
    val used: Boolean get() = synchronized(connections) { connections.isNotEmpty() }

    private fun register(): Boolean {
        if (registered) return true
        val manager = manager ?: return false
        return try {
            manager.registerPhoneAccount(
                PhoneAccount.builder(handle, context.getString(R.string.calls_voice_call))
                    .setCapabilities(PhoneAccount.CAPABILITY_SELF_MANAGED)
                    .setSupportedUriSchemes(listOf(SCHEME))
                    .build(),
            )
            registered = true
            true
        } catch (e: RuntimeException) {
            Log.w(TAG, "The system refused the calls account", e)
            false
        }
    }

    private fun extras(key: String) = Bundle().apply { putString(EXTRA_KEY, key) }
    private fun address(key: String) = Uri.fromParts(SCHEME, key, null)

    /** A call rings: the system's incoming call, which our notification shows ([CallConnection.onShowIncomingCallUi]). */
    fun incoming(key: String) {
        if (connection(key) != null || !register()) return
        try {
            manager?.addNewIncomingCall(handle, Bundle().apply {
                putParcelable(TelecomManager.EXTRA_INCOMING_CALL_ADDRESS, address(key))
                putBundle(TelecomManager.EXTRA_INCOMING_CALL_EXTRAS, extras(key))
            })
        } catch (e: RuntimeException) {
            Log.w(TAG, "The system refused an incoming call", e)
        }
    }

    /** The phone is in a call: the ringing one answered, else a new outgoing one. */
    fun ongoing(key: String) {
        val ringing = connection(key)
        if (ringing != null) {
            ringing.setActive()
            return
        }
        if (!register()) return
        try {
            manager?.placeCall(address(key), Bundle().apply {
                putParcelable(TelecomManager.EXTRA_PHONE_ACCOUNT_HANDLE, handle)
                putBundle(TelecomManager.EXTRA_OUTGOING_CALL_EXTRAS, extras(key))
            })
        } catch (e: SecurityException) {
            Log.w(TAG, "The system refused an outgoing call", e)
        } catch (e: RuntimeException) {
            Log.w(TAG, "The system refused an outgoing call", e)
        }
    }

    /** The call's audio is through. */
    fun active(key: String) {
        connection(key)?.let { if (it.state != Connection.STATE_ACTIVE) it.setActive() }
    }

    fun ended(key: String, missed: Boolean) {
        val connection = synchronized(connections) { connections.remove(key) } ?: return
        connection.end(DisconnectCause(if (missed) DisconnectCause.MISSED else DisconnectCause.LOCAL))
    }

    /** Moves the call's audio; false where no system call carries it. */
    @Suppress("DEPRECATION")
    fun route(key: String, speaker: Boolean): Boolean {
        val connection = connection(key) ?: return false
        connection.routing = true
        connection.setAudioRoute(if (speaker) CallAudioState.ROUTE_SPEAKER else CallAudioState.ROUTE_WIRED_OR_EARPIECE)
        return true
    }

    companion object {
        private const val TAG = "HappyCalls"
        private const val ACCOUNT = "happy-calls"
        private const val SCHEME = "happy-call"
        const val EXTRA_KEY = "com.slopus.happy.calls.key"

        /** Each call's connection, by its key, as the system made it. */
        private val connections = HashMap<String, CallConnection>()

        /** Where what the person does through the system goes. */
        @Volatile internal var system: CallSystem? = null

        private fun connection(key: String): CallConnection? = synchronized(connections) { connections[key] }

        internal fun made(key: String, connection: CallConnection) {
            synchronized(connections) { connections.put(key, connection) }?.takeIf { it !== connection }?.end(DisconnectCause(DisconnectCause.CANCELED))
        }

        internal fun gone(key: String, connection: CallConnection) {
            synchronized(connections) { if (connections[key] === connection) connections.remove(key) }
        }
    }
}

/** One call as the system holds it; what the system does to it goes to [CallSystem]. */
internal class CallConnection(private val key: String) : Connection() {
    /** We moved the route ourselves: the next change isn't the person's. */
    @Volatile var routing = false

    init {
        connectionProperties = PROPERTY_SELF_MANAGED
        audioModeIsVoip = true
        // No hold: a cellular call answered over this one ends it, as the person chose.
        connectionCapabilities = CAPABILITY_MUTE
    }

    fun end(cause: DisconnectCause) {
        setDisconnected(cause)
        destroy()
        CallTelecom.gone(key, this)
    }

    // The ringing notification is posted as the call rings ([CallNotifications.ring]).
    override fun onShowIncomingCallUi() {}

    override fun onAnswer() {
        val call = CallTelecom.system?.ringingByKey(key) ?: return
        CallTelecom.system?.answer(call.connectionId, call.callId, call.channelId)
    }

    override fun onReject() {
        val call = CallTelecom.system?.ringingByKey(key) ?: return end(DisconnectCause(DisconnectCause.REJECTED))
        CallTelecom.system?.decline(call.connectionId, call.callId)
    }

    override fun onDisconnect() {
        val system = CallTelecom.system
        if (system?.ongoing?.value?.key == key) system.hangUp() else end(DisconnectCause(DisconnectCause.LOCAL))
    }

    override fun onAbort() = onDisconnect()

    @Deprecated("Deprecated in Java")
    override fun onCallAudioStateChanged(state: CallAudioState?) {
        state ?: return
        if (routing) { routing = false; return }
        CallTelecom.system?.routedBySystem(state.route == CallAudioState.ROUTE_SPEAKER)
    }

    @Deprecated("Deprecated in Java")
    override fun onPlayDtmfTone(c: Char) {}
}

/** The system's way into Happy Calls ([CallTelecom]). */
class CallConnectionService : ConnectionService() {
    private fun make(request: ConnectionRequest?, incoming: Boolean): Connection {
        val extras = if (incoming) request?.extras?.getBundle(TelecomManager.EXTRA_INCOMING_CALL_EXTRAS) ?: request?.extras else request?.extras
        val key = extras?.getString(CallTelecom.EXTRA_KEY) ?: request?.address?.schemeSpecificPart
            ?: return Connection.createFailedConnection(DisconnectCause(DisconnectCause.ERROR))
        return CallConnection(key).apply {
            setAddress(request?.address, TelecomManager.PRESENTATION_ALLOWED)
            if (incoming) setRinging() else setDialing()
            CallTelecom.made(key, this)
        }
    }

    override fun onCreateIncomingConnection(account: PhoneAccountHandle?, request: ConnectionRequest?): Connection = make(request, incoming = true)

    override fun onCreateOutgoingConnection(account: PhoneAccountHandle?, request: ConnectionRequest?): Connection = make(request, incoming = false)
}
