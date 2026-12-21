package com.slopus.happy.call

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.slopus.happy.HappyApplication
import com.slopus.happy.R

/**
 * Keeps a live call going with the app in the background or the screen
 * locked: a microphone foreground service (Telegram's and every VoIP app's),
 * so Android lets the call keep the microphone and the network, and shows
 * that it does. Its notification says a call is on, for how long, and has
 * End call; a tap opens the app. Started by [CallController] while the call
 * is live and the app on screen (Android refuses a microphone service
 * started from the background), stopped when the call ends.
 */
class CallHoldService : Service() {
    private var wake: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_END) {
            // The notification's End call: as if the bar's End were tapped. Its close stops this service.
            if (holding) (application as HappyApplication).graph.calls.close() else stopSelf()
            return START_NOT_STICKY
        }
        try {
            if (Build.VERSION.SDK_INT >= 30) startForeground(ID, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
            else startForeground(ID, notification())
            inForeground = true
        } catch (e: Exception) {
            // In the background already, or no microphone: the call goes on only while the app is on screen.
            android.util.Log.w(TAG, "Couldn't hold the call: ${e.javaClass.simpleName}")
            stopSelf()
            return START_NOT_STICKY
        }
        // Ended before it started.
        if (!holding) {
            stopSelf()
            return START_NOT_STICKY
        }
        // With the screen off the CPU may otherwise sleep between the call's audio buffers.
        if (wake == null) {
            wake = getSystemService(PowerManager::class.java)
                ?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "happy:call")
                ?.apply { setReferenceCounted(false); acquire(WAKE_MILLIS) }
        }
        return START_NOT_STICKY
    }

    private fun notification(): Notification {
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL, getString(R.string.call_voice_call), NotificationManager.IMPORTANCE_LOW),
        )
        val open = packageManager.getLaunchIntentForPackage(packageName)?.let {
            PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        }
        val end = PendingIntent.getService(
            this, 0, Intent(this, CallHoldService::class.java).setAction(ACTION_END),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        return NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.notification_icon)
            .setContentTitle(getString(R.string.call_in_progress))
            .setContentIntent(open)
            .addAction(0, getString(R.string.call_end), end)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setUsesChronometer(true)
            .setWhen(System.currentTimeMillis())
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setOngoing(true)
            .setSilent(true)
            .build()
    }

    override fun onDestroy() {
        inForeground = false
        wake?.takeIf { it.isHeld }?.release()
        wake = null
        super.onDestroy()
    }

    companion object {
        private const val TAG = "CallHoldService"
        private const val CHANNEL = "voice_call"
        private const val ID = 0xCA11
        private const val ACTION_END = "com.slopus.happy.call.END"
        /** Past a call's longest ([CallCues.Timing.callLimit]), the wake lock lets go by itself. */
        private const val WAKE_MILLIS = 2 * 60 * 60 * 1000L

        /** Asked for by the controller and not yet let go. Main thread. */
        private var holding = false
        /** Whether the service is in the foreground now: only then does a call outlast the app leaving the screen. Main thread. */
        var inForeground = false
            private set

        /** Whether the call may use the microphone, which a microphone service needs before it starts. */
        fun allowed(context: Context): Boolean =
            ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

        /** Holds the call up; false if Android refused to start the service. */
        fun hold(context: Context): Boolean {
            holding = true
            return try {
                ContextCompat.startForegroundService(context, Intent(context, CallHoldService::class.java))
                true
            } catch (e: Exception) {
                // In the background already (ForegroundServiceStartNotAllowedException): the call isn't held.
                android.util.Log.w(TAG, "Couldn't start: ${e.javaClass.simpleName}")
                holding = false
                false
            }
        }

        fun release(context: Context) {
            holding = false
            context.stopService(Intent(context, CallHoldService::class.java))
        }
    }
}

/**
 * When a call holds [CallHoldService] up: from the moment it is live with the
 * microphone allowed (connecting, once the person said yes, or connected)
 * until it isn't live. [keep] is told each change, for what else a held
 * call keeps running (the agent connection's link).
 */
internal class CallHold(
    private val allowed: () -> Boolean,
    private val hold: () -> Boolean,
    private val release: () -> Unit,
    private val inForeground: () -> Boolean,
    private val keep: (Boolean) -> Unit = {},
) {
    var held = false
        private set

    fun follow(state: CallState) {
        if (state.isLive && !held && allowed()) {
            held = hold()
            if (held) keep(true)
        } else if (!state.isLive && held) {
            held = false
            release()
            keep(false)
        }
    }

    /** The app left the screen: whether the call in [state] goes on. Only a live one its service holds does. */
    fun outlastsScreen(state: CallState): Boolean = state.isLive && held && inForeground()
}
