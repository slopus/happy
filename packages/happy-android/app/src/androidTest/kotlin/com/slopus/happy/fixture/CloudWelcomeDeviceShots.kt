package com.slopus.happy.fixture

import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.UiDevice
import com.slopus.happy.connection.CloudAccountState
import com.slopus.happy.connection.PasswordSignIn
import com.slopus.happy.ui.connection.CloudScreen
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.ThemePreference
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/**
 * Happy Cloud's welcome, signed out, in the light theme and the dark, with
 * the device's own fonts: its four ways to sign in at the bottom. Captured
 * to the app's files under `device-evidence/cloud-welcome/`.
 */
@RunWith(AndroidJUnit4::class)
class CloudWelcomeDeviceShots {
    @get:Rule
    val rule = createAndroidComposeRule<ComponentActivity>()

    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val device = UiDevice.getInstance(instrumentation)
    private val evidence = File(instrumentation.targetContext.filesDir, "device-evidence/cloud-welcome").apply { mkdirs() }

    @Test
    fun theWelcomeLightAndDark() {
        var theme by mutableStateOf(ThemePreference.Light)
        rule.setContent {
            HappyTheme(preference = theme) {
                CloudScreen(
                    state = CloudAccountState.SignedOut(),
                    servers = null,
                    failure = null,
                    here = emptySet(),
                    joins = emptyMap(),
                    image = { null },
                    onOpenBrowser = {},
                    onSignInWithGoogle = {},
                    onEmail = {},
                    signInWithPassword = { _, _ -> PasswordSignIn.Wrong },
                    onReload = {},
                    onJoinServer = {},
                    onContinue = {},
                    onCreate = {},
                    onSignOut = {},
                    onBack = {},
                )
            }
        }
        for ((name, preference) in listOf("welcome-light" to ThemePreference.Light, "welcome-dark" to ThemePreference.Dark)) {
            theme = preference
            rule.waitForIdle()
            Thread.sleep(1500)
            device.takeScreenshot(File(evidence, "$name.png"))
        }
    }
}
