package com.slopus.happy.ui.connection

import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.unit.dp
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentLinkStatus
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.home.AccountMenuEntry
import com.slopus.happy.ui.node
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.ThemePreference
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** Home's search at rest, open and on its way, a frame every 1/60 s, written only when HAPPY_SHOTS_DIR is set. */
@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class HomeSearchShots(private val size: String, private val qualifiers: String) {
    companion object {
        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "{0}")
        fun sizes() = listOf(arrayOf("phone", PHONE), arrayOf("small", "w320dp-h568dp-xhdpi"), arrayOf("side", "w891dp-h411dp-land-xhdpi"))
    }

    init {
        RuntimeEnvironment.setQualifiers(qualifiers)
    }

    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)

    private fun show(dark: Boolean) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        val feed = AgentFeed.derive(AgentHomeLayoutTest.catalog(AgentHomeLayoutTest.sample))
        val accounts = AccountMenu(listOf(AccountMenuEntry("agent-connection-1", "Studio", agent = true, active = true)))
        rule.setContent {
            HappyTheme(preference = if (dark) ThemePreference.Dark else ThemePreference.Light) {
                AgentHomeScreen("Studio", feed, AgentLinkStatus.Connected, accounts, AgentHomeActions({}, {}, {}, {}, {}, {}, onVoice = {}))
            }
        }
        rule.waitForIdle()
    }

    private fun save(name: String) {
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "$size-$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun travel(name: String) {
        rule.mainClock.autoAdvance = false
        rule.node(AgentHomeTags.SEARCH).performClick()
        repeat(26) { i ->
            rule.mainClock.advanceTimeByFrame()
            save("$name-open-%02d".format(i))
        }
        rule.mainClock.advanceTimeBy(600)
        rule.node(AgentSearchTags.CLOSE).performClick()
        repeat(26) { i ->
            rule.mainClock.advanceTimeByFrame()
            save("$name-close-%02d".format(i))
        }
    }

    private fun states(dark: Boolean) {
        val theme = if (dark) "dark" else "light"
        show(dark)
        save("rest-$theme")
        rule.node(AgentHomeTags.SEARCH).performClick()
        rule.waitForIdle()
        save("open-$theme")
        rule.node(AgentSearchTags.FIELD).performTextInput("re")
        rule.waitForIdle()
        save("typed-$theme")
        rule.node(AgentSearchTags.CLOSE).performClick()
        rule.waitForIdle()
        travel(theme)
    }

    @Test fun light() = states(dark = false)

    @Test fun dark() = states(dark = true)

    @Test
    fun scrolled() {
        show(dark = true)
        rule.node(AgentHomeTags.LIST).performTouchInput { swipeUp(startY = centerY, endY = centerY - 40.dp.toPx() - viewConfiguration.touchSlop, durationMillis = 600) }
        rule.waitForIdle()
        save("scrolled-rest")
        travel("scrolled")
    }
}
