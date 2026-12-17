package com.slopus.happy.ui.conversation

import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.conversation.AgentInfo
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.conversation.MessagePin
import com.slopus.happy.conversation.Reactor
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.PHONE_WIDTH
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.components.GlassBarTags
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/**
 * The pinned bar ([PinnedBar]): 48 high across the screen at the foot of the conversation's bar,
 * "Pinned · 1 of 3" over the newest pin's words; a tap opens it and shows the next older, round
 * again; its list opens every pin.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class PinnedBarTest {
    @get:Rule
    val rule = createComposeRule()

    private val agent = AgentInfo("a1", "w1", null, "Pins", "idle", null, null, 1, 2, 0, 0)
    private val opened = ArrayList<String>()
    private fun pin(id: String) = MessagePin(id, Reactor(false, "u-ann"), 1, true, "a1", "Words of $id\nand more", 1)

    private fun show(pins: List<MessagePin>) {
        rule.setHappyContent {
            ConversationScreen(
                ConversationState(created = true, loaded = true, agent = agent),
                ConversationScreenActions(),
                pinned = { PinnedBar(pins, PinActions({ opened += it }) { "Helper" }) },
            )
        }
        rule.waitForIdle()
    }

    @Test fun itStandsAtTheFootOfTheBarAndCyclesThroughThePins() {
        show(listOf(pin("m3"), pin("m2"), pin("m1")))
        val bar = rule.node(PinnedBarTags.BAR).bounds
        assertDp("48 high", 48, bar.bottom - bar.top)
        assertDp("across the screen", PHONE_WIDTH, bar.right - bar.left)
        assertDp("at the bar's foot", rule.node(GlassBarTags.BAR).bounds.bottom, bar.bottom)
        rule.node(PinnedBarTags.TITLE).assertTextEquals("Pinned · 1 of 3")
        rule.node(PinnedBarTags.TEXT).assertTextEquals("Words of m3 and more")
        repeat(3) {
            rule.node(PinnedBarTags.BAR).performClick()
            rule.waitForIdle()
        }
        assertEquals(listOf("m3", "m2", "m1"), opened)
        rule.node(PinnedBarTags.TITLE).assertTextEquals("Pinned · 1 of 3")
    }

    @Test fun oneSaysPinnedAndItsListOpensEach() {
        show(listOf(pin("m1")))
        rule.node(PinnedBarTags.TITLE).assertTextEquals("Pinned")
        rule.node(PinnedBarTags.ALL).performClick()
        rule.waitForIdle()
        rule.node(PinnedBarTags.row("m1")).performClick()
        rule.waitForIdle()
        assertEquals(listOf("m1"), opened)
    }
}
