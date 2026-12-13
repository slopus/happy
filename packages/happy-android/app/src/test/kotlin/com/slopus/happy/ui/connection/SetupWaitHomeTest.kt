package com.slopus.happy.ui.connection

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.LinkState
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertActionsLabelled
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.home.AccountMenuEntry
import com.slopus.happy.ui.home.AccountMenuTags
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Home for a computer paired just now that is still being set up: iOS's words, the account menu, and a way in whatever the computer says. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class SetupWaitHomeTest {
    @get:Rule val rule = createComposeRule()

    private var checks = 0
    private var opened = 0
    private var waiting by mutableStateOf(true)
    private var link by mutableStateOf(LinkState.Online)

    private fun show() = rule.setHappyContent { Page() }

    @Composable
    private fun Page() {
        AgentSetupWaitHome(
            name = "Studio",
            link = link,
            waiting = waiting,
            accounts = AccountMenu(listOf(AccountMenuEntry("agent-connection-1", "Studio", agent = true, active = true))),
            onSwitchAccount = {},
            onAdd = {},
            onCheck = { checks++ },
            onOpen = { opened++ },
        )
    }

    @Test
    fun waitingSaysWhereToGoOnAndOpensAnyway() {
        show()
        rule.onNodeWithTag(SetupWaitTags.WAITING).assertIsDisplayed()
        rule.onNodeWithText("Continue setup on your computer").assertIsDisplayed()
        rule.onNodeWithText("Happy will open here when setup is complete.").assertIsDisplayed()
        // Another account is one tap away, and nothing of home shows.
        rule.onNodeWithTag(AccountMenuTags.BUTTON).assertIsDisplayed()
        rule.onNodeWithText("Studio").assertIsDisplayed()
        for (tag in listOf(AgentHomeTags.LIST, AgentHomeTags.SEARCH, AgentHomeTags.SETTINGS, AgentHomeTags.COMPOSE, AgentHomeTags.VOICE)) {
            assertEquals(tag, 0, rule.onAllNodesWithTag(tag).fetchSemanticsNodes().size)
        }
        // No Done, no Connect: only the way past a computer that never says it is done.
        for (words in listOf("Done", "Connect", "Continue")) assertEquals(words, 0, rule.onAllNodesWithText(words).fetchSemanticsNodes().size)
        rule.assertActionsLabelled()
        rule.onNodeWithText("Open anyway").performClick()
        assertEquals(1, opened)
    }

    /** The computer is asked at once when the page shows, every few seconds after, and at once on coming back, with nothing pressed. */
    @Test
    fun itAsksAgainWhileItShowsAndOnComingBack() {
        val owner = object : LifecycleOwner {
            val registry = LifecycleRegistry.createUnsafe(this).apply { currentState = Lifecycle.State.RESUMED }
            override val lifecycle: Lifecycle get() = registry
        }
        rule.mainClock.autoAdvance = false
        rule.setHappyContent { CompositionLocalProvider(LocalLifecycleOwner provides owner) { Page() } }
        rule.mainClock.advanceTimeByFrame()
        assertEquals(1, checks)
        rule.mainClock.advanceTimeBy(ServerAccessSpec.POLL_MILLIS)
        assertEquals(2, checks)
        rule.mainClock.advanceTimeBy(ServerAccessSpec.POLL_MILLIS * 2)
        assertEquals(4, checks)
        // Away: nothing asked.
        rule.runOnIdle { owner.registry.currentState = Lifecycle.State.CREATED }
        rule.mainClock.advanceTimeBy(ServerAccessSpec.POLL_MILLIS * 3)
        assertEquals(4, checks)
        // Back: at once.
        rule.runOnIdle { owner.registry.currentState = Lifecycle.State.RESUMED }
        rule.mainClock.advanceTimeByFrame()
        assertEquals(5, checks)
        assertEquals(0, opened)
    }

    /** Until the computer has said anything it is only connecting: nothing about setup, and Open anyway only once that has gone on. */
    @Test
    fun beforeItAnswersItOnlyConnects() {
        waiting = false
        link = LinkState.Connecting
        rule.mainClock.autoAdvance = false
        show()
        rule.mainClock.advanceTimeBy(500)
        rule.onNodeWithTag(SetupWaitTags.CONNECTING).assertIsDisplayed()
        rule.onNodeWithTag(SetupWaitTags.SPINNER).assertIsDisplayed()
        rule.onNodeWithText("Connecting to Studio…").assertIsDisplayed()
        assertEquals(0, rule.onAllNodesWithText("Continue setup on your computer").fetchSemanticsNodes().size)
        assertEquals(0, rule.onAllNodesWithTag(SetupWaitTags.OPEN).fetchSemanticsNodes().size)
        rule.onNodeWithTag(AccountMenuTags.BUTTON).assertIsDisplayed()
        // The link's own status shows in the bar, as on home.
        assertTrue(rule.onAllNodesWithTag(AgentHomeTags.STATUS).fetchSemanticsNodes().isNotEmpty())

        rule.mainClock.advanceTimeBy(SetupWaitSpec.OPEN_AFTER_MILLIS)
        rule.onNodeWithTag(SetupWaitTags.OPEN).performClick()
        assertEquals(1, opened)

        // It answers "not set up": the words come, in place.
        waiting = true
        rule.mainClock.advanceTimeBy(500)
        rule.onNodeWithText("Continue setup on your computer").assertIsDisplayed()
    }
}
