package com.slopus.happy.fixture

import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.Composable
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.DpRect
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.UiDevice
import com.slopus.happy.ui.connection.CloudEmailScreen
import com.slopus.happy.ui.connection.CloudProfileScreen
import com.slopus.happy.ui.connection.CloudProfileTags
import com.slopus.happy.ui.connection.CloudTags
import com.slopus.happy.ui.connection.ServerSignInTags
import com.slopus.happy.ui.theme.HappyTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/**
 * Happy Cloud's steps with a field, the device's own keyboard put away
 * and brought back: what sits over the title (the email step's scene,
 * Create your profile's picture or its placeholder) never leaves. It is
 * there with the keyboard up and down, and keeps its place over the
 * title, so the two move as one and nothing jumps (Kirill, 2026-12-15).
 * Captured to the app's files under `device-evidence/cloud-keyboard-art/`.
 */
@RunWith(AndroidJUnit4::class)
class CloudKeyboardArtDeviceShots {
    @get:Rule
    val rule = createAndroidComposeRule<ComponentActivity>()

    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val device = UiDevice.getInstance(instrumentation)
    private val evidence = File(instrumentation.targetContext.filesDir, "device-evidence/cloud-keyboard-art").apply { mkdirs() }

    private fun shot(name: String) {
        rule.waitForIdle()
        Thread.sleep(800)
        device.takeScreenshot(File(evidence, "$name.png"))
    }

    private fun keyboardUp(): Boolean {
        var up = false
        rule.runOnUiThread {
            up = ViewCompat.getRootWindowInsets(rule.activity.window.decorView)?.isVisible(WindowInsetsCompat.Type.ime()) == true
        }
        return up
    }

    private fun waitForKeyboard(up: Boolean) {
        rule.waitUntil(5_000) { keyboardUp() == up }
        rule.waitForIdle()
        // The keyboard's own animation, and the step's with it.
        Thread.sleep(600)
    }

    private fun bounds(tag: String): DpRect = rule.onNodeWithTag(tag, useUnmergedTree = true).getUnclippedBoundsInRoot().let { DpRect(it.left, it.top, it.right, it.bottom) }

    /** [content] in a window like the app's: edge to edge, resized for the keyboard. */
    private fun show(content: @Composable () -> Unit) {
        rule.runOnUiThread {
            rule.activity.enableEdgeToEdge()
            @Suppress("DEPRECATION")
            rule.activity.window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
        }
        rule.setContent { HappyTheme { content() } }
    }

    private fun shown(tag: String) = rule.onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    /** With the keyboard up, then put away with Back: [art] is there both times, as far over the title. */
    private fun artStays(name: String, art: String, field: String) {
        rule.onNodeWithTag(field, useUnmergedTree = true).performClick()
        waitForKeyboard(up = true)
        shot("$name-keyboard-up")
        assertTrue("$name: the art is there with the keyboard up", shown(art))
        val up = bounds(art) to bounds(CloudTags.TITLE)
        device.pressBack()
        waitForKeyboard(up = false)
        shot("$name-keyboard-down")
        assertTrue("$name: the art is there with the keyboard down", shown(art))
        val down = bounds(art) to bounds(CloudTags.TITLE)
        assertEquals("$name: the art keeps its place over the title", (down.second.top - down.first.top).value, (up.second.top - up.first.top).value, 1f)
    }

    @Test
    fun theEmailStepsSceneStays() {
        show { CloudEmailScreen(email = "", busy = false, outcome = null, wait = 0, onEmail = {}, onSend = {}, onBack = {}) }
        artStays("email", CloudTags.ART, CloudTags.EMAIL)
    }

    @Test
    fun theProfilesPictureStays() {
        show {
            CloudProfileScreen(
                server = "Acme",
                seed = "steve",
                suggested = "Steve",
                photo = null,
                saving = false,
                failed = false,
                onChoosePhoto = {},
                onSubmit = {},
                onBack = {},
            )
        }
        artStays("profile", CloudProfileTags.PICTURE, ServerSignInTags.NAME)
    }
}
