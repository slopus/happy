package com.slopus.happy.ui.connection

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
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
import com.slopus.happy.connection.ServerAccess
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.home.AccountMenuEntry
import com.slopus.happy.ui.home.AccountMenuTags
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.start.StartTags
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/** A Happy Cloud server holding its member out: its waitlist or its ban, while signing in and as home. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class ServerAccessScreensTest {
    @get:Rule val rule = createComposeRule()

    @Test
    fun signingInSaysWhichWithBackAndGetHelp() {
        var access by mutableStateOf(ServerAccess.Waitlisted)
        var backs = 0
        rule.setHappyContent { CloudAccessScreen(access, onCheck = {}, onBack = { backs++ }) }
        rule.onNodeWithTag(ServerAccessTags.WAITLISTED).assertIsDisplayed()
        rule.onNodeWithText("You’re on the waitlist").assertIsDisplayed()
        rule.onNodeWithText("Kirill, Happy’s cofounder, will email you as soon as there’s room for your team.").assertIsDisplayed()
        rule.onNodeWithTag(CloudTags.SECONDARY).performClick()
        assertEquals(1, backs)
        // No action but leaving: the waitlist lets the person in by itself.
        assertEquals(0, rule.onAllNodesWithTag(CloudTags.PRIMARY).fetchSemanticsNodes().size)
        rule.onNodeWithTag(CloudTags.MENU).performClick()
        rule.onNodeWithText("Get help").performClick()
        // Get help's own alert, as the first screen's.
        assertEquals(true, rule.onAllNodesWithText("Get help").fetchSemanticsNodes().isNotEmpty())

        access = ServerAccess.Banned
        rule.onNodeWithTag(ServerAccessTags.BANNED).assertIsDisplayed()
        rule.onNodeWithText("This server is unavailable").assertIsDisplayed()
        rule.onNodeWithText("This Happy Cloud server has been suspended. Contact support if you think this is a mistake.").assertIsDisplayed()
    }

    /** A waitlist is asked again every 15 s while shown, at once on coming back, and not while away; a ban never is. */
    @Test
    fun aWaitlistAsksAgainEvery15sAndOnComingBack() {
        val owner = object : LifecycleOwner {
            val registry = LifecycleRegistry.createUnsafe(this).apply { currentState = Lifecycle.State.RESUMED }
            override val lifecycle: Lifecycle get() = registry
        }
        var access by mutableStateOf(ServerAccess.Waitlisted)
        var checks = 0
        rule.mainClock.autoAdvance = false
        rule.setHappyContent {
            CompositionLocalProvider(LocalLifecycleOwner provides owner) { CloudAccessScreen(access, onCheck = { checks++ }, onBack = {}) }
        }
        rule.mainClock.advanceTimeByFrame()
        // Just asked, on the way in: not again at once.
        assertEquals(0, checks)
        rule.mainClock.advanceTimeBy(ServerAccessSpec.POLL_MILLIS - 1_000)
        assertEquals(0, checks)
        rule.mainClock.advanceTimeBy(1_000)
        assertEquals(15_000L, ServerAccessSpec.POLL_MILLIS)
        assertEquals(1, checks)
        rule.mainClock.advanceTimeBy(ServerAccessSpec.POLL_MILLIS)
        assertEquals(2, checks)
        // Away: nothing asked.
        rule.runOnIdle { owner.registry.currentState = Lifecycle.State.CREATED }
        rule.mainClock.advanceTimeBy(ServerAccessSpec.POLL_MILLIS * 3)
        assertEquals(2, checks)
        // Back: at once, then every 15 s again.
        rule.runOnIdle { owner.registry.currentState = Lifecycle.State.RESUMED }
        rule.mainClock.advanceTimeByFrame()
        assertEquals(3, checks)
        rule.mainClock.advanceTimeBy(ServerAccessSpec.POLL_MILLIS)
        assertEquals(4, checks)
        // Banned: never asked again.
        access = ServerAccess.Banned
        rule.mainClock.advanceTimeByFrame()
        rule.mainClock.advanceTimeBy(ServerAccessSpec.POLL_MILLIS * 3)
        assertEquals(4, checks)
        // No way to ask by hand: no Check again.
        assertEquals(0, rule.onAllNodesWithTag(CloudTags.PRIMARY).fetchSemanticsNodes().size)
    }

    @Test
    fun homeKeepsTheAccountMenuAndGetHelp() {
        rule.setHappyContent {
            AgentRestrictedHome(
                name = "Acme",
                access = ServerAccess.Waitlisted,
                accounts = AccountMenu(listOf(AccountMenuEntry("agent-connection-1", "Acme", agent = true, active = true))),
                onSwitchAccount = {},
                onAdd = {},
                onCheck = {},
            )
        }
        rule.onNodeWithTag(ServerAccessTags.WAITLISTED).assertIsDisplayed()
        rule.onNodeWithTag(AccountMenuTags.BUTTON).assertIsDisplayed()
        rule.onNodeWithText("Acme").assertIsDisplayed()
        rule.onNodeWithText("You’re on the waitlist").assertIsDisplayed()
        for (tag in listOf(AgentHomeTags.LIST, AgentHomeTags.SEARCH, AgentHomeTags.SETTINGS, AgentHomeTags.COMPOSE, AgentHomeTags.VOICE, AgentHomeTags.SIGNED_OUT)) {
            assertEquals(tag, 0, rule.onAllNodesWithTag(tag).fetchSemanticsNodes().size)
        }
        rule.onNodeWithTag(ServerAccessTags.MORE).performClick()
        rule.onNodeWithTag(StartTags.GET_HELP).assertIsDisplayed()
    }
}
