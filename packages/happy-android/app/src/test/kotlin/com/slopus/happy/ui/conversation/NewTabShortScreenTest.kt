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

    private fun show(start: NewTabStart) = rule.setHappyContent {
        ConversationScreen(
            ConversationState(created = false, loaded = true, newWork = NewWork(WorkChoice())),
            ConversationScreenActions(),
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
}
