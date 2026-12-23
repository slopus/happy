package com.slopus.happy.browser

import androidx.activity.ComponentActivity
import androidx.lifecycle.Lifecycle
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.UiDevice
import com.slopus.happy.ui.browser.SignInTab
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * A sign-in tab ([SignInTab]) on the phone's own browser: it takes the
 * screen over the app, and the app, in the background behind it, closes it
 * itself and is back on screen, as a plugin's sign-in does once it is
 * connected ([com.slopus.happy.ui.gates.SignInWatch]).
 */
@RunWith(AndroidJUnit4::class)
class SignInTabDeviceTest {
    @Test
    fun the_app_closes_its_sign_in_tab_from_behind_it() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        ActivityScenario.launch(ComponentActivity::class.java).use { scenario ->
            val app = InstrumentationRegistry.getInstrumentation().targetContext.packageName
            var opened = false
            scenario.onActivity { opened = SignInTab.open(it, "https://example.com/", dark = false) }
            assertTrue("no browser took the tab", opened)
            assertTrue("the tab never covered the app", waitFor { scenario.state == Lifecycle.State.CREATED })
            device.waitForIdle()
            assertNotEquals(app, device.currentPackageName)
            // A while behind the tab, as a person signing in is.
            Thread.sleep(BEHIND_MS)
            scenario.onActivity { SignInTab.close(it) }
            assertTrue("the tab stayed over the app", waitFor { scenario.state == Lifecycle.State.RESUMED })
            device.waitForIdle()
            assertEquals(app, device.currentPackageName)
        }
    }

    private fun waitFor(condition: () -> Boolean): Boolean {
        val until = System.currentTimeMillis() + WAIT_MS
        while (System.currentTimeMillis() < until) {
            if (condition()) return true
            Thread.sleep(200)
        }
        return condition()
    }

    private companion object {
        const val WAIT_MS = 15_000L
        const val BEHIND_MS = 15_000L
    }
}
