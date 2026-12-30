package com.slopus.happy.push

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.provider.Settings
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.push.CloudPushStatus.Authorization
import com.slopus.happy.push.CloudPushStatus.Channel
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf

@RunWith(AndroidJUnit4::class)
class CloudPushStatusTest {
    private val context get() = ApplicationProvider.getApplicationContext<Context>()
    private val manager get() = context.getSystemService(NotificationManager::class.java)

    @Test fun newChannelUsesDefaultSoundAndSettingsTapNamesOnlyThisAppAndChannel() {
        assertEquals(CloudPushStatus(Authorization.Authorized, Channel.Enabled, false), CloudPushStatus.read(context))
        val channel = manager.getNotificationChannel("urgent")
        assertEquals(NotificationManager.IMPORTANCE_HIGH, channel.importance)
        assertEquals(Settings.System.DEFAULT_NOTIFICATION_URI, channel.sound)
        val intents = mutableListOf<Intent>()
        openUrgentNotificationSettings(context) { intents += it }
        val intent = intents.single()
        assertEquals(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS, intent.action)
        assertEquals(context.packageName, intent.getStringExtra(Settings.EXTRA_APP_PACKAGE))
        assertEquals("urgent", intent.getStringExtra(Settings.EXTRA_CHANNEL_ID))
    }

    @Test fun blockedAppGoesStraightToAppSettingsAndMissingActivitiesFallBack() {
        val attempts = mutableListOf<String?>()
        openUrgentNotificationSettings(context) { attempts += it.action; throw ActivityNotFoundException() }
        assertEquals(listOf(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS, Settings.ACTION_APP_NOTIFICATION_SETTINGS, Settings.ACTION_APPLICATION_DETAILS_SETTINGS), attempts)
        shadowOf(manager).setNotificationsEnabled(false)
        val prefs = context.getSharedPreferences(RegisteredPushTokenStore.PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit().remove("notification-permission-asked").apply()
        if (android.os.Build.VERSION.SDK_INT >= 33) assertEquals(Authorization.NotDetermined, CloudPushStatus.read(context).authorization)
        prefs.edit().putBoolean("notification-permission-asked", true).apply()
        assertEquals(Authorization.Denied, CloudPushStatus.read(context).authorization)
        attempts.clear()
        openUrgentNotificationSettings(context) { attempts += it.action }
        assertEquals(listOf(Settings.ACTION_APP_NOTIFICATION_SETTINGS), attempts)
    }

    @Test fun bypassIsIndependentOfSoundAndImportance() {
        val channel = NotificationChannel("urgent", "Urgent", NotificationManager.IMPORTANCE_HIGH)
        channel.setBypassDnd(true)
        channel.setSound(null, null)
        assertEquals(CloudPushStatus(Authorization.Authorized, Channel.Disabled, true), CloudPushStatus.from(Authorization.Authorized, channel))
        for (level in listOf(NotificationManager.IMPORTANCE_DEFAULT, NotificationManager.IMPORTANCE_LOW, NotificationManager.IMPORTANCE_NONE)) {
            assertEquals(Channel.Disabled, CloudPushStatus.from(Authorization.Authorized, NotificationChannel("urgent", "Urgent", level)).urgentChannel)
        }
        assertEquals(CloudPushStatus(Authorization.Denied, Channel.Unknown, null), CloudPushStatus.from(Authorization.Denied, null))
    }
}
