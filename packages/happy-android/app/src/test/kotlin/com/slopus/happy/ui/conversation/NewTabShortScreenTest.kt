package com.slopus.happy.ui.conversation

import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import com.slopus.happy.ui.assertDp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.config.NewTabStart
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.conversation.NewWork
import com.slopus.happy.conversation.WorkChoice
import com.slopus.happy.ui.chat.NewWorkTags
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The New Tab with little room between the bar and the composer, as a
 * phone on its side or with the keyboard up leaves it: new work's block
 * goes first, then the slot, and nothing is ever drawn under the bar.
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class NewTabShortScreenTest {
    @get:Rule
    val rule = createComposeRule()

    private var picked by androidx.compose.runtime.mutableStateOf(NewTabStart.Thread)

    private fun show(start: NewTabStart, privateTasks: Boolean = false, cards: Boolean = false) {
        picked = start
        content(privateTasks, cards)
    }

    private fun content(privateTasks: Boolean, cards: Boolean) = rule.setHappyContent {
        ConversationScreen(
            ConversationState(created = false, loaded = true, newWork = NewWork(WorkChoice(), bots = !cards, privateTasks = privateTasks)),
            ConversationScreenActions(),
            homeCards = if (cards) HomeCardsShown(listOf(com.slopus.happy.agent.HomeCard("audit", "Audit the dependencies", "Find what is out of date", com.slopus.happy.agent.HomeCard.Icon.Emoji("🔍"), "Audit"))) else null,
            newTab = NewTabShown(
                start = picked, onStart = { picked = it }, messaging = true,
                goTo = listOf(
                    NewTabGoTo("spaces", "Spaces", "Build and open apps", NewTabAnimation.Spaces, true) {},
                    NewTabGoTo("plugins", "Plugins", "Add tools and skills", NewTabAnimation.Plugins, true) {},
                    NewTabGoTo("automations", "Automations", "Run on a schedule", NewTabAnimation.Automations, true) {},
                    NewTabGoTo("widgets", "Widgets", "Glance at live info", NewTabAnimation.Widgets, true) {},
                    NewTabGoTo("artifacts", "Artifacts", "Docs, pages and files", NewTabAnimation.Artifacts, true) {},
                    NewTabGoTo("activity", "Activity", "What your agents are doing", NewTabAnimation.Activity, true) {},
                ),
                channels = NewTabFinder("Find a channel or type a new name…", "New channel", {}, emptyList(), emptyList()),
                dms = NewTabFinder("Find a person…", "New group DM", {}, emptyList(), emptyList()),
                target = null, onTarget = {}, sending = false, notice = null, onSend = { _, _ -> false },
            ),
        )
    }

    @Test @Config(qualifiers = "w411dp-h560dp-xxhdpi")
    fun `without room for everything the block goes and the cards stand over the composer`() {
        show(NewTabStart.Thread)
        rule.node(NewWorkTags.PANEL).assertIsNotDisplayed()
        rule.node(NewTabTags.start(NewTabStart.Thread)).assertIsDisplayed()
        rule.node(NewTabTags.goTo("spaces")).assertIsDisplayed()
        assertBelowHeader(rule)
    }

    @Test @Config(qualifiers = "w891dp-h340dp-xxhdpi")
    fun `on its side nothing is hidden, Start and the slot scroll together`() {
        show(NewTabStart.Thread)
        rule.node(NewTabTags.start(NewTabStart.Thread)).assertIsDisplayed()
        val before = rule.node(NewTabTags.goTo("spaces")).bounds.top
        assertBelowHeader(rule)
        rule.node(NewTabTags.PANEL).performTouchInput { swipeUp() }
        rule.waitForIdle()
        org.junit.Assert.assertTrue("the cards scrolled", rule.node(NewTabTags.goTo("spaces")).bounds.top < before)
        rule.node(NewTabTags.goTo("activity")).assertIsDisplayed()
    }

    @Test @Config(qualifiers = "w411dp-h520dp-xxhdpi")
    fun `short of room Start stays at the top, the slot scrolls under it, a new pick starts at the top`() {
        show(NewTabStart.Thread)
        val startTop = rule.node(NewTabTags.start(NewTabStart.Thread)).bounds.top
        val before = rule.node(NewTabTags.goTo("spaces")).bounds.top
        rule.node(NewTabTags.PANEL).performTouchInput { swipeUp() }
        rule.waitForIdle()
        org.junit.Assert.assertTrue("the slot scrolled", rule.node(NewTabTags.goTo("spaces")).bounds.top < before)
        assertDp("Start held", startTop, rule.node(NewTabTags.start(NewTabStart.Thread)).bounds.top)
        rule.node(NewTabTags.goTo("activity")).assertIsDisplayed()
        // A new pick starts at the top again, at once.
        rule.node(NewTabTags.start(NewTabStart.Channel)).performClick()
        rule.node(NewTabTags.start(NewTabStart.Thread)).performClick()
        rule.waitForIdle()
        assertDp("back at the top", before, rule.node(NewTabTags.goTo("spaces")).bounds.top)
    }

    @Test @Config(qualifiers = "w411dp-h891dp-xxhdpi", fontScale = 1.3f)
    fun `a larger font makes the cards taller, all alike, never under the header`() {
        show(NewTabStart.Thread, privateTasks = true, cards = true)
        rule.node(PrivateTaskTags.TOGGLE).assertIsDisplayed()
        val heights = NewTabStart.entries.map { rule.node(NewTabTags.start(it)).bounds.let { b -> b.bottom - b.top } }
        org.junit.Assert.assertTrue("cards grew: $heights", heights.all { it > NewTabSpec.card })
        org.junit.Assert.assertEquals("cards alike: $heights", 1, heights.map { it.value.toInt() }.distinct().size)
        assertBelowHeader(rule)
    }

    @Test @Config(qualifiers = "w411dp-h640dp-xxhdpi", fontScale = 1.3f)
    fun `with the Shared and Private pill and home cards on a short screen nothing reaches the header`() {
        show(NewTabStart.Thread, privateTasks = true, cards = true)
        rule.node(PrivateTaskTags.TOGGLE).assertIsDisplayed()
        assertBelowHeader(rule)
    }

    @Test
    fun `a part is whole or gone at rest, and fades only over the keyboard's travel`() {
        // Room to spare at rest: shown, however little.
        org.junit.Assert.assertEquals(1f, NewTabSpec.shown(clear = 5, most = 5, fade = 100f))
        org.junit.Assert.assertEquals(0f, NewTabSpec.shown(clear = -5, most = -5, fade = 100f))
        // Half way through the last of its travel: half faded.
        org.junit.Assert.assertEquals(0.5f, NewTabSpec.shown(clear = 20, most = 40, fade = 100f))
        org.junit.Assert.assertEquals(0.5f, NewTabSpec.shown(clear = 50, most = 400, fade = 100f))
    }
}
