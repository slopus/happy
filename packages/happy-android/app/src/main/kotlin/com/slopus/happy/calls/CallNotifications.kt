package com.slopus.happy.calls

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.slopus.happy.HappyApplication
import com.slopus.happy.R
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/**
 * Happy Calls' notifications: a ringing call's, full screen over the lock
 * screen ([IncomingCallActivity]) with Answer and Decline, and the ongoing
 * call's, which its foreground service ([CallService]) holds, with Hang up
 * and the recorded badge's words. Both are the system's call style.
 */
internal object CallNotifications {
    const val INCOMING = "calls_incoming"
    const val ONGOING = "calls_ongoing"
    const val ONGOING_ID = 0x4ca11

    fun channels(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(
            NotificationChannel(INCOMING, context.getString(R.string.calls_channel_incoming), NotificationManager.IMPORTANCE_HIGH).apply {
                setSound(
                    RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
                    AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build(),
                )
                vibrationPattern = longArrayOf(0, 800, 800, 800)
                enableVibration(true)
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            },
        )
        manager.createNotificationChannel(
            NotificationChannel(ONGOING, context.getString(R.string.calls_channel_ongoing), NotificationManager.IMPORTANCE_LOW).apply {
                setSound(null, null)
            },
        )
    }

    private fun tag(call: RingingCall) = "call:${call.key}"

    /** The words a ringing call's title says: who calls, else that someone does. */
    fun ringTitle(context: Context, call: RingingCall): String =
        if (call.caller.isNotBlank()) context.getString(R.string.calls_is_calling, call.caller) else context.getString(R.string.calls_card_incoming)

    fun ring(context: Context, call: RingingCall, busy: Boolean) {
        val manager = NotificationManagerCompat.from(context)
        if (!manager.areNotificationsEnabled()) return
        channels(context)
        val code = call.key.hashCode()
        val screen = PendingIntent.getActivity(
            context, code, IncomingCallActivity.intent(context, call.key, answer = false),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val answer = PendingIntent.getActivity(
            context, code + 1, IncomingCallActivity.intent(context, call.key, answer = true),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val decline = PendingIntent.getBroadcast(
            context, code + 2, CallActionReceiver.intent(context, CallActionReceiver.DECLINE, call.key),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val caller = Person.Builder().setName(call.caller.ifBlank { context.getString(R.string.calls_card_incoming) }).setImportant(true).build()
        val text = listOfNotNull(
            call.place?.let { context.getString(R.string.calls_calling_you_in, it) } ?: context.getString(R.string.calls_calling_you),
            context.getString(R.string.calls_recorded_notice),
            if (busy) context.getString(R.string.calls_answer_ends_current) else null,
        ).joinToString("\n")
        val ringsFor = (call.startedAt + CallsStore.RING_MS - System.currentTimeMillis()).coerceAtLeast(1_000)
        val notification = NotificationCompat.Builder(context, INCOMING)
            .setSmallIcon(R.drawable.notification_icon)
            .setContentTitle(ringTitle(context, call))
            .setContentText(text)
            .setStyle(NotificationCompat.CallStyle.forIncomingCall(caller, decline, answer))
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(false)
            .setTimeoutAfter(ringsFor)
            .setContentIntent(screen)
            .setFullScreenIntent(screen, true)
            .build()
            .apply { flags = flags or Notification.FLAG_INSISTENT }
        try {
            manager.notify(tag(call), 0, notification)
        } catch (_: SecurityException) {
            // POST_NOTIFICATIONS was revoked between the check and the post.
        }
    }

    fun ringCancel(context: Context, call: RingingCall) {
        NotificationManagerCompat.from(context).cancel(tag(call), 0)
    }

    /** The ongoing call's notification, for its foreground service. */
    fun ongoing(context: Context, call: OngoingCall?): Notification {
        channels(context)
        val open = context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
            PendingIntent.getActivity(context, ONGOING_ID, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        }
        val hangUp = PendingIntent.getBroadcast(
            context, ONGOING_ID + 1, CallActionReceiver.intent(context, CallActionReceiver.HANG_UP, call?.key.orEmpty()),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val title = call?.title?.takeIf { it.isNotBlank() } ?: context.getString(R.string.calls_ongoing)
        val state = when (call?.phase) {
            CallPhase.Starting -> context.getString(R.string.calls_joining)
            CallPhase.Connecting -> context.getString(R.string.calls_connecting)
            CallPhase.Reconnecting -> context.getString(R.string.calls_reconnecting)
            CallPhase.Live, null -> null
        }
        val text = listOfNotNull(
            state,
            if (call?.destination is CallChannel) context.getString(R.string.calls_recorded) else null,
            if (call?.microphoneUnavailable == true) context.getString(R.string.calls_microphone_unavailable) else null,
        ).joinToString(" · ")
        return NotificationCompat.Builder(context, ONGOING)
            .setSmallIcon(R.drawable.notification_icon)
            .setContentTitle(title)
            .setContentText(text.ifBlank { null })
            .setStyle(NotificationCompat.CallStyle.forOngoingCall(Person.Builder().setName(title).build(), hangUp))
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setOngoing(true)
            .setSilent(true)
            .apply {
                val since = call?.since
                if (since != null && call.phase == CallPhase.Live) setWhen(since).setUsesChronometer(true).setShowWhen(true)
                open?.let(::setContentIntent)
            }
            .build()
    }
}

/**
 * Holds the app up for the call the phone is in, with the microphone, while
 * the person is elsewhere: a foreground service of the phone-call and
 * microphone types, started as the call starts and stopped as it ends.
 */
class CallService : Service() {
    private val scope = MainScope()
    private var following = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val system = (application as HappyApplication).graph.callSystem
        val call = system.ongoing.value
        if (call == null) {
            stopSelf()
            return START_NOT_STICKY
        }
        val notification = CallNotifications.ongoing(this, call)
        val types = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
        } else 0
        try {
            ServiceCompat.startForeground(this, CallNotifications.ONGOING_ID, notification, types)
            // Android rejects CallStyle updates before a foreground service owns the notification.
            // Observe here, after promotion, so a fast connection cannot outrun service startup.
            if (!following) {
                following = true
                scope.launch {
                    var shown = call
                    system.ongoing.collect { next ->
                        if (next == null || next == shown) return@collect
                        shown = next
                        try {
                            NotificationManagerCompat.from(this@CallService).notify(
                                CallNotifications.ONGOING_ID, CallNotifications.ongoing(this@CallService, next),
                            )
                        } catch (_: SecurityException) {
                        } catch (_: IllegalArgumentException) {
                            // Android can have removed the foreground notification during teardown.
                        }
                    }
                }
            }
        } catch (e: RuntimeException) {
            // Started from the background without a call the system knows of: the call goes on while the app is up.
            android.util.Log.w("HappyCalls", "The call's foreground service was refused", e)
            stopSelf()
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }

    companion object {
        fun start(context: Context) {
            try {
                ContextCompat.startForegroundService(context, Intent(context, CallService::class.java))
            } catch (e: RuntimeException) {
                android.util.Log.w("HappyCalls", "The call's foreground service didn't start", e)
            }
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, CallService::class.java))
        }
    }
}

/** A notification's Decline or Hang up. */
class CallActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val system = (context.applicationContext as HappyApplication).graph.callSystem
        val key = intent.getStringExtra(EXTRA_KEY) ?: return
        when (intent.action) {
            DECLINE -> system.ringingByKey(key)?.let { system.decline(it.connectionId, it.callId) }
            HANG_UP -> if (system.ongoing.value?.key == key) system.hangUp()
        }
    }

    companion object {
        const val DECLINE = "com.slopus.happy.calls.DECLINE"
        const val HANG_UP = "com.slopus.happy.calls.HANG_UP"
        private const val EXTRA_KEY = "key"

        fun intent(context: Context, action: String, key: String) =
            Intent(context, CallActionReceiver::class.java).setAction(action).putExtra(EXTRA_KEY, key)
    }
}
