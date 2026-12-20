package com.slopus.happy.ui.conversation

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.height
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.config.NewTabStart
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.conversation.NewWork
import com.slopus.happy.conversation.WorkChoice
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.chat.NewWorkTags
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
 * The New Tab page (NewTab.kt): new work's block, then Start's three cards
 * and group 2's slot under it, each card at least 112 and Go to's two rows
 * under Start; picking Thread, Channel or DM moves none of them, nor the composer.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class NewTabLayoutTest {
    @get:Rule
    val rule = createComposeRuleForNewTab()

    private var start by mutableStateOf(NewTabStart.Thread)
    private val opened = mutableListOf<String>()

    private fun shown() = NewTabShown(
        start = start,
        onStart = { start = it },
        messaging = true,
        goTo = listOf(
            NewTabGoTo("spaces", "Spaces", "Build and open apps", NewTabAnimation.Spaces, true) { opened += "spaces" },
            NewTabGoTo("plugins", "Plugins", "Add tools and skills", NewTabAnimation.Plugins, true) { opened += "plugins" },
            NewTabGoTo("automations", "Automations", "Run on a schedule", NewTabAnimation.Automations, true) { opened += "automations" },
            NewTabGoTo("widgets", "Widgets", "Glance at live info", NewTabAnimation.Widgets, true) { opened += "widgets" },
            NewTabGoTo("artifacts", "Artifacts", "Docs, pages and files", NewTabAnimation.Artifacts, true) { opened += "artifacts" },
            NewTabGoTo("activity", "Activity", "What your agents are doing", NewTabAnimation.Activity, false) { opened += "activity" },
        ),
        channels = NewTabFinder("Find a channel or type a new name…", "New channel", {}, emptyList(), emptyList()) { NewTabTarget.NewChannel(it) },
        dms = NewTabFinder("Find a person…", "New group DM", {}, emptyList(), emptyList()),
        target = null,
        onTarget = {},
        sending = false,
        notice = null,
        onSend = { _, _ -> false },
    )

    private fun show() = rule.setHappyContent {
        ConversationScreen(
            ConversationState(created = false, loaded = true, newWork = NewWork(WorkChoice())),
            ConversationScreenActions(),
            newTab = shown(),
        )
    }

    // The slot's top, not its height: a finder is as long as its rows, scrolling on with the page.
    private fun places(): List<Any> = listOf(
        rule.node(NewTabTags.start(NewTabStart.Thread)).bounds,
        rule.node(NewTabTags.start(NewTabStart.Channel)).bounds,
        rule.node(NewTabTags.start(NewTabStart.Dm)).bounds,
        rule.node(NewTabTags.SLOT).bounds.top,
        rule.node(ConversationComposerTags.PILL).bounds,
    )

    @Test fun `cards and slot have fixed heights, under new work's block`() {
        show()
        assertDp("card", NewTabSpec.card, rule.node(NewTabTags.start(NewTabStart.Thread)).bounds.height)
        assertDp("go to card", NewTabSpec.card, rule.node(NewTabTags.goTo("spaces")).bounds.height)
        // Six in two rows of three, Widgets under Spaces and Activity under Automations, and the slot just holds them.
        val spaces = rule.node(NewTabTags.goTo("spaces")).bounds
        val widgets = rule.node(NewTabTags.goTo("widgets")).bounds
        val slot = rule.node(NewTabTags.SLOT).bounds
        assertDp("slot holds both rows", widgets.bottom - spaces.top, slot.height)
        assertTrue("slot at least two cards' height", slot.height >= NewTabSpec.slot - com.slopus.happy.ui.TOLERANCE)
        assertDp("second row's left", spaces.left, widgets.left)
        assertDp("second row's top", spaces.bottom + NewTabSpec.cardGap, widgets.top)
        assertDp("activity's left", rule.node(NewTabTags.goTo("automations")).bounds.left, rule.node(NewTabTags.goTo("activity")).bounds.left)
        val block = rule.node(NewWorkTags.PANEL).bounds
        assertDp("cards under the block", block.bottom + NewTabSpec.blockToCards, rule.node(NewTabTags.start(NewTabStart.Thread)).bounds.top)
        rule.onNodeWithText("Talk to an agent").assertExists()
        rule.onNodeWithText("Run on a schedule").assertExists()
    }

    @Test fun `switching Thread, Channel and DM moves nothing`() {
        show()
        val thread = places()
        rule.node(NewTabTags.start(NewTabStart.Channel)).performClick()
        rule.waitForIdle()
        rule.node(NewTabTags.start(NewTabStart.Channel)).assertIsSelected()
        rule.node(NewTabTags.TARGET).assertExists()
        assertEquals(thread, places())
        rule.node(NewTabTags.start(NewTabStart.Dm)).performClick()
        rule.waitForIdle()
        assertEquals(thread, places())
        rule.node(NewTabTags.start(NewTabStart.Thread)).performClick()
        rule.waitForIdle()
        assertEquals(thread, places())
    }

    @Test fun `no card ever intersects the header`() {
        show()
        for (start in NewTabStart.entries) {
            rule.node(NewTabTags.start(start)).performClick()
            rule.waitForIdle()
            assertBelowHeader(rule)
        }
    }

    @Test fun `go to opens its section`() {
        show()
        rule.node(NewTabTags.goTo("plugins")).performClick()
        rule.node(NewTabTags.goTo("artifacts")).performClick()
        // Activity is dimmed where the connection has none: it opens nothing.
        rule.node(NewTabTags.goTo("activity")).performClick()
        assertEquals(listOf("plugins", "artifacts"), opened)
    }
}

/** Every card, the slot and Start's row stand under the bar's foot, whatever is placed. */
internal fun assertBelowHeader(rule: androidx.compose.ui.test.junit4.ComposeContentTestRule) {
    val header = rule.node(ConversationScreenTags.BAR).bounds.bottom
    val tags = NewTabStart.entries.map { NewTabTags.start(it) } + listOf("spaces", "plugins", "automations").map { NewTabTags.goTo(it) } + NewTabTags.SLOT + NewTabTags.FIELD + HomeCardsTags.GREETING + HomeCardsTags.STACK + com.slopus.happy.ui.chat.NewWorkTags.PANEL + NewTabTags.TARGET
    for (tag in tags) {
        // A part faded out is clipped where it lies and hidden from TalkBack; every other must keep under the header.
        val nodes = rule.onAllNodes(androidx.compose.ui.test.hasTestTag(tag) and com.slopus.happy.ui.isOnActivePage, useUnmergedTree = true).fetchSemanticsNodes()
        for (node in nodes.filter { it.layoutInfo.isPlaced }) {
            val top = with(rule.density) { node.boundsInRoot.top.toDp() }
            org.junit.Assert.assertTrue("$tag at $top is under the header ending at $header", top >= header)
        }
    }
}

private fun createComposeRuleForNewTab() = androidx.compose.ui.test.junit4.createComposeRule()
