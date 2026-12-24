package com.slopus.happy.push

import android.app.NotificationManager
import android.content.Context
import android.media.AudioAttributes
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.R
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class HumansChannelTest {
    @Test
    fun messagesFromPeopleHaveTheirOwnChannelAndSound() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        NotificationChannels.create(context)
        val manager = context.getSystemService(NotificationManager::class.java)
        val channel = manager.getNotificationChannel("humans")
        assertNotNull(channel)
        assertEquals("Messages from people", channel.name.toString())
        assertEquals(NotificationManager.IMPORTANCE_HIGH, channel.importance)
        assertEquals("android.resource://${context.packageName}/${R.raw.human}", channel.sound.toString())
        // The platform reads the instant-communication usage back as a plain notification usage.
        assertEquals(AudioAttributes.USAGE_NOTIFICATION, channel.audioAttributes.usage)
        // The agents' channels keep the system's sound.
        assertEquals(android.provider.Settings.System.DEFAULT_NOTIFICATION_URI, manager.getNotificationChannel(NotificationChannels.MESSAGES).sound)
    }
}
