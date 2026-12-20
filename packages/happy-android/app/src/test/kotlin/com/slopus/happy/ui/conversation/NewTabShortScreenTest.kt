package com.slopus.happy.ui.conversation

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.performClick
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

    private fun show(start: NewTabStart, privateTasks: Boolean = false, cards: Boolean = false) = rule.setHappyContent {
        ConversationScreen(
            ConversationState(created = false, loaded = true, newWork = NewWork(WorkChoice(), bots = !cards, privateTasks = privateTasks)),
            ConversationScreenActions(),
            homeCards = if (cards) HomeCardsShown(listOf(com.slopus.happy.agent.HomeCard("audit", "Audit the dependencies", "Find what is out of date", com.slopus.happy.agent.HomeCard.Icon.Emoji("🔍"), "Audit"))) else null,
            newTab = NewTabShown(
                start = start, onStart = {}, messaging = true,
                goTo = listOf(NewTabGoTo("spaces", "Spaces", "Build and open apps", NewTabAnimation.Spaces, true) {}),
                channels = NewTabFinder("Find a channel or type a new name…", "New channel", {}, emptyList(), emptyList()),
                dms = NewTabFinder("Find a person, bot or agent…", "New group DM", {}, emptyList(), emptyList()),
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
    fun `on its side Start stands alone`() {
        show(NewTabStart.Channel)
        rule.node(NewTabTags.start(NewTabStart.Channel)).assertIsDisplayed()
        rule.node(NewTabTags.SLOT).assertIsNotDisplayed()
        assertBelowHeader(rule)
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
