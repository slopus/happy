package com.slopus.happy.ui.feedback

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.ServerAccess
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.connection.CloudAccessScreen
import com.slopus.happy.ui.connection.CloudTags
import com.slopus.happy.ui.conversation.AgentPageActions
import com.slopus.happy.ui.conversation.AgentPageFixtures
import com.slopus.happy.ui.conversation.AgentPageScreen
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.WindowLayout
import com.slopus.happy.ui.messaging.ChannelScreen
import com.slopus.happy.ui.messaging.ChannelScreenActions
import com.slopus.happy.ui.messaging.ChannelSettingsActions
import com.slopus.happy.ui.messaging.ChannelSettingsScreen
import com.slopus.happy.ui.messaging.ChannelTags
import com.slopus.happy.ui.messaging.MessagingFixtures
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private const val TABLET = "w1280dp-h800dp-xhdpi"

/** A chat has one way to the sheet: on a phone a row of its details, on a tablet the megaphone in its header. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class FeedbackEntriesTest {
    @get:Rule val rule = createComposeRule()
    private val sheet = FeedbackSheetState()

    private fun show(window: WindowLayout? = null, content: @Composable () -> Unit) = rule.setHappyContent {
        CompositionLocalProvider(LocalFeedback provides sheet) {
            if (window != null) CompositionLocalProvider(LocalWindowLayout provides window, content = content) else content()
        }
    }

    private fun count(tag: String) = rule.onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().size
    private val tablet = WindowLayout.of(1280.dp, 800.dp)

    @Composable private fun Agent() = AgentPageScreen(AgentPageFixtures.page, AgentPageActions(), now = AgentPageFixtures.NOW)
    @Composable private fun Details() = ChannelSettingsScreen(MessagingFixtures.general, MessagingFixtures.ME, MessagingFixtures.people, false, null, ChannelSettingsActions())
    @Composable private fun Channel() = ChannelScreen(MessagingFixtures.general, MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions(), media = MessagingFixtures.media(MessagingFixtures.general))

    @Test
    fun anAgentsPageHasItOnAPhone() {
        show { Agent() }
        rule.node(FeedbackTags.ROW).performScrollTo().performClick()
        assertTrue(sheet.shown)
    }

    @Test
    @Config(qualifiers = TABLET)
    fun andNotOnATablet() {
        show(tablet) { Agent() }
        assertEquals(0, count(FeedbackTags.ROW))
    }

    @Test
    fun aChannelsDetailsHaveItOnAPhone() {
        show { Details() }
        rule.node(FeedbackTags.ROW).performScrollTo().performClick()
        assertTrue(sheet.shown)
    }

    @Test
    fun aPhonesHeaderHasNone() {
        show { Channel() }
        assertEquals(0, count(FeedbackTags.HEADER))
    }

    @Test
    @Config(qualifiers = TABLET)
    fun aTabletsHeaderHasItBeforeItsOtherButtons() {
        show(tablet) { Channel() }
        assertTrue(rule.node(FeedbackTags.HEADER).bounds.right <= rule.node(ChannelTags.DETAILS).bounds.left + 0.5.dp)
        rule.node(FeedbackTags.HEADER).performClick()
        assertTrue(sheet.shown)
    }

    @Test
    fun aServerThatHasNotLetThePersonInHasItInItsMenu() {
        show { CloudAccessScreen(ServerAccess.Waitlisted, onCheck = {}, onBack = {}) }
        rule.node(CloudTags.MENU).performClick()
        rule.node(FeedbackTags.MENU).performClick()
        assertTrue(sheet.shown)
    }
}
