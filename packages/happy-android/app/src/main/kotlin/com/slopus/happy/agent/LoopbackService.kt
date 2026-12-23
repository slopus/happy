package com.slopus.happy.agent

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.slopus.happy.R
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.concurrent.atomic.AtomicInteger

/**
 * The app's ChatGPT loopback ([LoopbackServer]), its words from the
 * phone's language, held up by [LoopbackService] while it listens.
 */
class AndroidLoopbackCallbacks(context: Context) : LoopbackCallbacks {
    private val context = context.applicationContext

    override fun trace(event: String) {
        android.util.Log.i("HappyChatGPT", event)
    }

    override suspend fun bind(loopback: CloudLoopback): LoopbackListener? = withContext(Dispatchers.IO) {
        val pages = LoopbackPages(
            signedInTitle = context.getString(R.string.cloud_loopback_signed_in),
            signedInBody = context.getString(R.string.cloud_loopback_signed_in_body),
            failedTitle = context.getString(R.string.cloud_loopback_failed),
            failedBody = context.getString(R.string.cloud_loopback_failed_body),
            action = context.getString(R.string.cloud_loopback_return),
        )
        LoopbackServer.bind(loopback, pages, onClose = { LoopbackService.release(context) })
            ?.also { LoopbackService.hold(context) }
    }
}

/**
 * Keeps the app running while ChatGPT's page has the screen and the app
 * listens for its callback: with the app in the background, Android would
 * otherwise freeze it, and the browser's call would go unanswered. A short
 * service (Android 14+), started from the sign-in on screen and stopped as
 * its listener closes. Past its few minutes Android ends it; the listener
 * stays, and the pasted address still finishes the sign-in. A plugin's
 * sign-in in a tab ([com.slopus.happy.ui.browser.SignInTab]) holds it the
 * same way, while the app watches for the plugin to connect.
 */
class LoopbackService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL, getString(R.string.cloud_loopback_channel), NotificationManager.IMPORTANCE_LOW),
        )
        val open = packageManager.getLaunchIntentForPackage(packageName)?.let {
            PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        }
        val notification = NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.notification_icon)
            .setContentTitle(intent?.getStringExtra(EXTRA_TITLE) ?: getString(R.string.cloud_loopback_notification))
            .setContentIntent(open)
            .setOngoing(true)
            .setSilent(true)
            .build()
        try {
            if (Build.VERSION.SDK_INT >= 34) startForeground(ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE)
            else startForeground(ID, notification)
        } catch (e: Exception) {
            android.util.Log.w(TAG, "Couldn't hold the sign-in up: ${e.javaClass.simpleName}")
            stopSelf()
        }
        if (holds.get() == 0) stopSelf()
        return START_NOT_STICKY
    }

    override fun onTimeout(startId: Int) {
        stopSelf()
    }

    override fun onTimeout(startId: Int, fgsType: Int) {
        stopSelf()
    }

    companion object {
        private const val TAG = "LoopbackService"
        private const val CHANNEL = "sign_in"
        private const val ID = 0x5160
        private const val EXTRA_TITLE = "title"
        /** Listeners open: a retry's new one may bind before the old one has closed. */
        private val holds = AtomicInteger(0)

        /** Holds the app up; [title] is what its notification says, ChatGPT's sign-in by default. */
        fun hold(context: Context, title: String? = null) {
            holds.incrementAndGet()
            try {
                ContextCompat.startForegroundService(context, Intent(context, LoopbackService::class.java).putExtra(EXTRA_TITLE, title))
            } catch (e: Exception) {
                // In the background already (ForegroundServiceStartNotAllowedException): it listens unheld.
                android.util.Log.w(TAG, "Couldn't start: ${e.javaClass.simpleName}")
            }
        }

        fun release(context: Context) {
            if (holds.decrementAndGet() > 0) return
            context.stopService(Intent(context, LoopbackService::class.java))
        }
    }
}
