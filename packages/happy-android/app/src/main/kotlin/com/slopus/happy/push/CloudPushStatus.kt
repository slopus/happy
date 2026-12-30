package com.slopus.happy.push

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat

/** App authorization and the channel's own settings are independent. Neither guarantees delivery under DND. */
data class CloudPushStatus(val authorization: Authorization, val urgentChannel: Channel, val bypassDnd: Boolean?) {
    enum class Authorization(val wire: String) {
        Authorized("authorized"), Denied("denied"), NotDetermined("notDetermined"), Unknown("unknown"),
    }
    enum class Channel(val wire: String) { Enabled("enabled"), Disabled("disabled"), Unknown("unknown") }

    companion object {
        internal fun read(context: Context): CloudPushStatus {
            val authorization = try {
                when {
                    NotificationManagerCompat.from(context).areNotificationsEnabled() -> Authorization.Authorized
                    notificationsDecided(context) -> Authorization.Denied
                    else -> Authorization.NotDetermined
                }
            } catch (_: RuntimeException) { Authorization.Unknown }
            return from(authorization, urgentChannel(context))
        }

        internal fun from(authorization: Authorization, channel: NotificationChannel?): CloudPushStatus {
            val state = when {
                channel == null -> Channel.Unknown
                channel.importance < NotificationManager.IMPORTANCE_HIGH || channel.sound == null || channel.sound == Uri.EMPTY -> Channel.Disabled
                else -> Channel.Enabled
            }
            return CloudPushStatus(authorization, state, channel?.canBypassDnd())
        }
    }
}

// minSdk 26. A cold start may reach the first report before the other channels have been created.
private fun urgentChannel(context: Context): NotificationChannel? = try {
    val manager = context.getSystemService(NotificationManager::class.java)
    manager.getNotificationChannel(NotificationChannels.URGENT) ?: run {
        NotificationChannels.createUrgent(context)
        manager.getNotificationChannel(NotificationChannels.URGENT)
    }
} catch (_: RuntimeException) { null }

/** Only from a tap. A channel page cannot restore the app-wide permission. */
internal fun openUrgentNotificationSettings(context: Context, launch: (Intent) -> Unit = { context.startActivity(it) }) {
    fun open(intent: Intent): Boolean = try {
        launch(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        true
    } catch (_: RuntimeException) { false } // Some Android builds lack a settings activity or restrict it.
    val app = context.packageName
    val status = CloudPushStatus.read(context)
    if (status.authorization == CloudPushStatus.Authorization.Authorized && status.urgentChannel != CloudPushStatus.Channel.Unknown &&
        open(Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
            .putExtra(Settings.EXTRA_APP_PACKAGE, app).putExtra(Settings.EXTRA_CHANNEL_ID, NotificationChannels.URGENT))) return
    if (!open(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, app))) {
        open(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", app, null)))
    }
}
