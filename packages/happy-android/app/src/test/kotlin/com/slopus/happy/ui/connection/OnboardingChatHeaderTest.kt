package com.slopus.happy.ui.connection

import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipe
import androidx.compose.ui.test.swipeDown
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.unit.dp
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
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.components.HeaderTags
import com.slopus.happy.ui.node
import com.slopus.happy.ui.theme.HappyTheme
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Kirill, 2026-12-21: the header cut the transcript off; it scrolls to the screen's top edge, under the back button. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class OnboardingChatHeaderTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val items = (0 until 8).flatMap { n ->
        listOf(ChatItem("a$n", ChatRole.Agent, "Question number $n, asked at some length so it takes a line or two.", null, "t"), ChatItem("u$n", ChatRole.User, "Answer $n", null, "t", replyTo = "a$n"))
    } + ChatItem("q", ChatRole.Agent, "Which AI do you use today?", null, "t")

    private fun shot(name: String) {
        val dir = File("build/chat-screens").apply { mkdirs() }
        File(dir, "$name.png").outputStream().use { rule.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test fun theTranscriptScrollsUnderTheHeaderToTheScreensTop() {
        val status = 40
        val header = status.dp + CloudSpec.barHeight
        var backs = 0
        rule.runOnUiThread { WindowCompat.setDecorFitsSystemWindows(rule.activity.window, false) }
        val state = OnboardingChatState(
            items = items, status = ChatStatus.Waiting, awaiting = "q", steady = true, avatar = ChatAvatar.Founder,
            input = ChatInput.Options(listOf(ChatOption("o1", "ChatGPT"), ChatOption("o2", "Claude"))),
        )
        rule.setContent {
            HappyTheme { OnboardingChatScreen(state, onSend = {}, onPick = {}, onComplete = {}, onRetry = {}, onBack = { backs++ }, canGoBack = true) }
        }
        rule.runOnUiThread {
            val px = rule.activity.resources.displayMetrics.density
            val insets = WindowInsetsCompat.Builder()
                .setInsets(WindowInsetsCompat.Type.statusBars(), Insets.of(0, (status * px).toInt(), 0, 0))
                .setInsets(WindowInsetsCompat.Type.navigationBars(), Insets.of(0, 0, 0, (24 * px).toInt()))
                .build()
            ViewCompat.dispatchApplyWindowInsets(rule.activity.window.decorView, insets)
        }
        rule.waitForIdle()
        val list = rule.node(OnboardingChatTags.LIST)
        // Up to the screen's top edge; the back button below the status bar as before.
        assertEquals(0f, list.bounds.top.value, 0.5f)
        assertTrue(rule.node(HeaderTags.LEFT).bounds.top >= status.dp)
        // The agent's batch still reads from below the header.
        assertTrue(rule.onNodeWithText("Which AI do you use today?", useUnmergedTree = true).bounds.top > header)
        // The back button takes its own taps over the transcript.
        rule.node(HeaderTags.LEFT).performClick()
        assertEquals(1, backs)
        // A drag that starts on the header's stretch scrolls it too.
        val before = rule.onNodeWithText("Which AI do you use today?", useUnmergedTree = true).bounds.top
        list.performTouchInput { swipe(Offset(centerX, 60.dp.toPx()), Offset(centerX, 260.dp.toPx()), 400) }
        rule.waitForIdle()
        assertTrue(rule.onNodeWithText("Which AI do you use today?", useUnmergedTree = true).bounds.top > before + 50.dp)
        shot("onboarding-chat-under-header")
        // Scrolled all the way back, the first row reads from below the header.
        repeat(6) { list.performTouchInput { swipeDown() }; rule.waitForIdle() }
        assertTrue(rule.onNodeWithText("Question number 0", substring = true, useUnmergedTree = true).bounds.top > header)
        shot("onboarding-chat-top")
    }
}
