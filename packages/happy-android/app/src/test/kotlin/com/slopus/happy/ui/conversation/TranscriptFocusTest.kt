package com.slopus.happy.ui.conversation

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.conversation.AgentInfo
import com.slopus.happy.conversation.Block
import com.slopus.happy.conversation.ConversationRowBuilder
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.conversation.Message
import com.slopus.happy.conversation.MessageFocus
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.components.GlassBarTags
import com.slopus.happy.ui.components.GlassSpec
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * A linked message brought on screen ([TranscriptFocusSpec]): in the middle of the room between the
 * bar and the dock, its rows tinted while it flashes and plain after; a window's way down.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TranscriptFocusTest {
    @get:Rule val rule = createComposeRule()

    private val agent = AgentInfo("a1", "w1", null, "Long chat", "idle", null, null, 1, 2, 0, 0)
    private val rows = (1..40).flatMap { i ->
        ConversationRowBuilder.build(Message("m$i", if (i % 2 == 0) "agent" else "user", i.toLong(), listOf(Block.Text("Message number $i, long enough to take a line or two of the transcript."))), "a1", null, false)
    }.asReversed()

    private var state by mutableStateOf(ConversationState(created = true, loaded = true, rows = rows, agent = agent))
    private var jumped = 0

    private fun show() {
        rule.setHappyContent { ConversationScreen(state, ConversationScreenActions(onJumpToLatest = { jumped++ })) }
        rule.waitForIdle()
    }

    @Test fun theMessageStandsInTheMiddleOfTheRoomAndFlashes() {
        show()
        rule.mainClock.autoAdvance = false
        state = state.copy(focus = MessageFocus("m11", 1))
        rule.waitForIdle()
        repeat(4) { rule.mainClock.advanceTimeByFrame() }
        rule.mainClock.advanceTimeBy(TranscriptFocusSpec.IN_MS.toLong())
        rule.waitForIdle()
        val row = rule.node("channel.message.m11").bounds
        // Under the bar's soft edge to 8 over the dock: where the list keeps its rows.
        val room = rule.node(GlassBarTags.BAR).bounds.bottom + GlassSpec.feather to rule.node(ConversationScreenTags.FADE).bounds.top - 8.dp
        val middle = (room.first + room.second) / 2
        assertTrue("in the middle: ${(row.top + row.bottom) / 2} vs $middle", ((row.top + row.bottom) / 2 - middle).value in -1f..1f)
        val tinted = tint(row.left, (row.top + row.bottom) / 2)
        rule.mainClock.advanceTimeBy((TranscriptFocusSpec.HOLD_MS + TranscriptFocusSpec.OUT_MS).toLong() + 100)
        rule.waitForIdle()
        val plain = tint(row.left, (row.top + row.bottom) / 2)
        assertTrue("tinted while it flashes: $tinted vs $plain", tinted.red < plain.red - 0.03f)
        rule.mainClock.autoAdvance = true
    }

    @Test fun aWindowShowsTheWayDownAtItsEndAndATapAsksForTheNewest() {
        state = state.copy(newerHidden = true)
        show()
        assertEquals(1, rule.onAllNodesWithTag(ConversationJumpTags.JUMP, useUnmergedTree = true).fetchSemanticsNodes().size)
        rule.node(ConversationJumpTags.JUMP).performClick()
        rule.waitForIdle()
        assertEquals(1, jumped)
    }

    @Test fun theMiddleIsHalfwayBetweenTheMessagesEnds() {
        assertEquals("a message 100 high resting on the dock rises to the middle of 600", -250, TranscriptFocus.centring(0, 100, 600))
        assertEquals("one above it comes down", 100, TranscriptFocus.centring(350, 450, 600))
    }

    /** The colour 4 dp in from the row's start, where nothing but the ground is drawn. */
    private fun tint(left: androidx.compose.ui.unit.Dp, y: androidx.compose.ui.unit.Dp): androidx.compose.ui.graphics.Color {
        val bitmap = rule.node(ConversationScreenTags.LIST).captureToImage().asAndroidBitmap()
        val list = rule.node(ConversationScreenTags.LIST).bounds
        val density = rule.density.density
        return androidx.compose.ui.graphics.Color(bitmap.getPixel(((left - list.left + 4.dp).value * density).toInt(), ((y - list.top).value * density).toInt()))
    }
}
