package com.slopus.happy.config

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Settings' Happy Cloud switch: the build's default, nothing kept, until
 * it is turned; then the person's choice, whatever the build's default.
 */
@RunWith(AndroidJUnit4::class)
class HappyCloudSettingTest {
    private val prefs = ApplicationProvider.getApplicationContext<Context>()
        .getSharedPreferences(HappyCloudSetting.PREFS_NAME, Context.MODE_PRIVATE)
        .also { it.edit().clear().commit() }

    @Test
    fun theBuildsDefaultUntilTurned() {
        assertTrue(HappyCloudSetting(prefs, default = true).enabled.value)
        assertFalse(HappyCloudSetting(prefs, default = false).enabled.value)
        assertTrue("nothing kept until the switch is turned", prefs.all.isEmpty())
    }

    @Test
    fun aTurnIsKeptOverEveryDefault() {
        HappyCloudSetting(prefs, default = true).set(false)
        assertFalse(HappyCloudSetting(prefs, default = true).enabled.value)
        HappyCloudSetting(prefs, default = false).set(true)
        assertTrue(HappyCloudSetting(prefs, default = false).enabled.value)
    }

    /** PostHog's flag offers it in a build that doesn't, and keeps nothing; the switch's off wins over it. */
    @Test
    fun theFlagOffersItUntilTheSwitchSaysOff() {
        val setting = HappyCloudSetting(prefs, default = false)
        setting.remote(true)
        assertTrue(setting.enabled.value)
        assertTrue("the flag keeps nothing", prefs.all.isEmpty())
        setting.remote(false)
        assertFalse(setting.enabled.value)
        setting.remote(true)
        setting.set(false)
        assertFalse("the switch's off wins", setting.enabled.value)
    }

    /** Ten taps on the first screen turn it on for good, until the switch turns it off, which clears them. */
    @Test
    fun theTapsAreKeptUntilTheSwitchTurnsItOff() {
        HappyCloudSetting(prefs, default = false).turnOnFromStart()
        val next = HappyCloudSetting(prefs, default = false)
        assertTrue("kept past the launch", next.enabled.value)
        next.set(false)
        assertFalse(HappyCloudSetting(prefs, default = false).enabled.value)
        next.turnOnFromStart()
        assertTrue("the taps turn it on again", HappyCloudSetting(prefs, default = false).enabled.value)
    }
}
