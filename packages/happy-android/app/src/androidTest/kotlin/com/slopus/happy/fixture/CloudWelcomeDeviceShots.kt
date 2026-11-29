package com.slopus.happy.fixture

import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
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

/**
 * The welcome with Sign in with Apple pressed and its browser up: Apple's
 * pill spinning in its mark's place, the other three waiting at half, in
 * the light theme and the dark. Outside a compose test rule, whose clock
 * would hold the spinner still. Captured beside [CloudWelcomeDeviceShots]'.
 */
@RunWith(AndroidJUnit4::class)
class CloudWelcomeBusyDeviceShots {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val device = UiDevice.getInstance(instrumentation)
    private val evidence = File(instrumentation.targetContext.filesDir, "device-evidence/cloud-welcome").apply { mkdirs() }

    @Test
    fun aPressedOneSpinsLightAndDark() {
        var theme by mutableStateOf(ThemePreference.Light)
        var state by mutableStateOf<CloudAccountState>(CloudAccountState.SignedOut())
        ActivityScenario.launch(ComponentActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                activity.setContent {
                    HappyTheme(preference = theme) {
                        CloudScreen(
                            state = state,
                            servers = null,
                            failure = null,
                            here = emptySet(),
                            joins = emptyMap(),
                            image = { null },
                            onOpenBrowser = { state = CloudAccountState.InBrowser },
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
            }
            device.wait(Until.findObject(By.text("Sign in with Apple")), 5_000).click()
            for ((name, preference) in listOf("busy-light" to ThemePreference.Light, "busy-dark" to ThemePreference.Dark)) {
                instrumentation.runOnMainSync { theme = preference }
                Thread.sleep(1500)
                device.takeScreenshot(File(evidence, "$name.png"))
            }
        }
    }
}
