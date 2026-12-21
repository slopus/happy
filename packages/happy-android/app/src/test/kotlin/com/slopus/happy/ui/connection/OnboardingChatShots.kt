package com.slopus.happy.ui.connection

import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onRoot
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.ChatAvatar
import com.slopus.happy.connection.ChatInput
import com.slopus.happy.connection.ChatItem
import com.slopus.happy.connection.ChatOption
import com.slopus.happy.connection.ChatRole
import com.slopus.happy.connection.ChatStatus
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.ThemePreference
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * The chat with a long transcript passing under the see-through bar and status bar, the shadow over them and back on
 * its own ground (Steve, 2026-12-20), light and dark, written only when HAPPY_SHOTS_DIR is set.
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class OnboardingChatShots {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)

    private val said = listOf(
        "Hi Stepan. What do you want Happy for?" to "Coding",
        "Which AI do you use today?" to "Neither yet",
        "Then Happy runs on Happy Inference, paid from credits. The card for credits goes in on your computer later. Who is this for?" to "Just me",
        "Where does your code live?" to "Neither",
    )
    private val items = said.flatMapIndexed { n, (asked, answer) ->
        listOf(ChatItem("a$n", ChatRole.Agent, asked, null, "t"), ChatItem("u$n", ChatRole.User, answer, null, "t", replyTo = "a$n"))
    } + ChatItem("q", ChatRole.Agent, "Builds and tests run best on your own computer, so it's worth pairing one. Which should your agents start on?", null, "t")
    private val options = ChatInput.Options(listOf(ChatOption("o1", "My computer"), ChatOption("o2", "The cloud"), ChatOption("o3", "Later")))

    private fun shot(name: String, theme: ThemePreference) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        rule.runOnUiThread { WindowCompat.setDecorFitsSystemWindows(rule.activity.window, false) }
        rule.setContent {
            HappyTheme(preference = theme) {
                OnboardingChatScreen(
                    OnboardingChatState(items = items, status = ChatStatus.Waiting, input = options, awaiting = "q", steady = true, avatar = ChatAvatar.Founder),
                    onSend = {}, onPick = {}, onComplete = {}, onRetry = {}, onBack = {}, canGoBack = true,
                )
            }
        }
        rule.runOnUiThread {
            val density = rule.activity.resources.displayMetrics.density
            val insets = WindowInsetsCompat.Builder()
                .setInsets(WindowInsetsCompat.Type.statusBars(), Insets.of(0, (STATUS * density).toInt(), 0, 0))
                .setInsets(WindowInsetsCompat.Type.navigationBars(), Insets.of(0, 0, 0, (NAVIGATION * density).toInt()))
                .build()
            ViewCompat.dispatchApplyWindowInsets(rule.activity.window.decorView, insets)
        }
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(4_000)
        val page = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "$name.png").outputStream().use { page.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test
    @Config(qualifiers = "w411dp-h891dp-xxhdpi")
    fun underTheBarDark() = shot("chat-under-bar-dark", ThemePreference.Dark)

    @Test
    @Config(qualifiers = "w411dp-h891dp-xxhdpi")
    fun underTheBarLight() = shot("chat-under-bar-light", ThemePreference.Light)

    private companion object {
        const val STATUS = 24
        const val NAVIGATION = 24
    }
}
