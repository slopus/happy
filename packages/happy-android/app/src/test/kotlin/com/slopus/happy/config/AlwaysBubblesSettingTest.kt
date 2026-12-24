package com.slopus.happy.config

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class AlwaysBubblesSettingTest {
    private val prefs = ApplicationProvider.getApplicationContext<Context>().getSharedPreferences(AlwaysBubblesSetting.PREFS_NAME, Context.MODE_PRIVATE)

    @Test fun `bubbles are on until turned off, and a choice is kept`() {
        assertTrue(AlwaysBubblesSetting(prefs).enabled.value)
        AlwaysBubblesSetting(prefs).set(false)
        assertFalse(AlwaysBubblesSetting(prefs).enabled.value)
        AlwaysBubblesSetting(prefs).set(true)
        assertTrue(AlwaysBubblesSetting(prefs).enabled.value)
    }
}
