package com.slopus.happy.ui.connection

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.dp
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.CloudDestination
import com.slopus.happy.agent.CloudProviders
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.node
import com.slopus.happy.ui.theme.HappyTheme
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** On a small phone the key's (or Claude setup token's) field comes over the keyboard as it is typed in, and Add can be scrolled over it. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = "w360dp-h640dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CloudApiKeyKeyboardTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private fun typing(vendors: List<String> = API_KEY_VENDORS, vendor: String = CloudProviders.GEMINI) {
        rule.runOnUiThread { WindowCompat.setDecorFitsSystemWindows(rule.activity.window, false) }
        rule.setContent {
            HappyTheme {
                CloudSecretScreen(
                    title = "Add API key", field = "API key", hint = null, done = "",
                    allowed = listOf(CloudDestination.Private, CloudDestination.Team), destination = CloudDestination.Private, onDestination = {},
                    vendors = vendors, vendor = vendor, onVendor = {}, phase = SecretPhase.Editing, onSubmit = {}, onRetry = {}, onBack = {},
                )
            }
        }
        rule.node(CloudProvidersTags.FIELD).performScrollTo().performClick()
        rule.waitForIdle()
        rule.runOnUiThread {
            val density = rule.activity.resources.displayMetrics.density
            val insets = WindowInsetsCompat.Builder()
                .setInsets(WindowInsetsCompat.Type.ime(), Insets.of(0, 0, 0, (KEYBOARD * density).toInt()))
                .setVisible(WindowInsetsCompat.Type.ime(), true)
                .build()
            ViewCompat.dispatchApplyWindowInsets(rule.activity.window.decorView, insets)
        }
        rule.mainClock.advanceTimeBy(2_000)
        rule.waitForIdle()
        val top = 640.dp - KEYBOARD.dp
        val field = rule.node(CloudProvidersTags.FIELD).bounds
        assertTrue("the field over the keyboard: $field", field.bottom <= top && field.top >= 0.dp)
        val add = rule.node(CloudProvidersTags.SUBMIT).performScrollTo().bounds
        assertTrue("Add over the keyboard: $add", add.bottom <= top && add.top >= 0.dp)
    }

    @Test fun theFieldAndAddClearTheKeyboard() = typing()

    @Test fun theSetupTokensFieldAndAddClearTheKeyboard() = typing(emptyList(), CloudProviders.CLAUDE_CODE)

    @Test
    fun theFieldAndAddClearTheKeyboardInLargeText() {
        RuntimeEnvironment.setFontScale(2f)
        typing()
    }

    private companion object {
        /** The keyboard's height on a 360 by 640 dp emulator, in dp. */
        const val KEYBOARD = 300
    }
}
