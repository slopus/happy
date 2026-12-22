package com.slopus.happy.ui.messaging

import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.Dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.messaging.ChannelMessage
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/**
 * A channel's messages move as an agent chat's ([com.slopus.happy.ui.conversation.TranscriptMotion],
 * [com.slopus.happy.ui.conversation.SendFlight]): another's arriving at the newest end comes in as
 * the rows above move up for it.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class ChannelMotionTest {
    @get:Rule
    val rule = createComposeRule()

    private val view = mutableStateOf(MessagingFixtures.general.copy(pending = emptyList(), dividerSeq = null))

    private fun show() {
        rule.setHappyContent {
            ChannelScreen(
                view.value, MessagingFixtures.ME, MessagingFixtures.people,
                ChannelScreenActions(),
            )
        }
        rule.waitForIdle()
    }

    private fun top(text: String): Dp = rule.onNodeWithText(text, substring = true).bounds.top

    @Test fun anothersMessageComesInAsTheRowsAboveMoveUp() {
        show()
        val before = top("Shipping at five.")
        rule.mainClock.autoAdvance = false
        view.value = view.value.copy(messages = view.value.messages + ChannelMessage("m8", "c-general", 8, "u-grace", "Fresh news", createdAt = MessagingFixtures.NOW))
        // Frame by frame, 16 ms each: the rows above ease up over the motion's 250 ms, not at once.
        val trail = ArrayList<Float>()
        repeat(30) {
            rule.mainClock.advanceTimeByFrame()
            trail += top("Shipping at five.").value
        }
        rule.mainClock.autoAdvance = true
        val settled = trail.last()
        assertTrue("moved up: $trail", settled < before.value - 40)
        assertTrue("through the frames between: $trail", trail.count { it < before.value - 1 && it > settled + 1 } >= 6)
        assertTrue("never back down: $trail", trail.zipWithNext().all { (a, b) -> b <= a + 0.5f })
    }
}
