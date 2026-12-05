package com.slopus.happy.ui.connection

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.navigation.compose.rememberNavController
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.ServerAccess
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.home.AccountMenuEntry
import com.slopus.happy.ui.home.AccountMenuTags
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.tablet.LocalMainPanel
import com.slopus.happy.ui.tablet.MainPanel
import com.slopus.happy.ui.tablet.MainPanelTags
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/** A team server whose session ended: its home is the account menu, its name and Sign in again, and nothing else. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class AgentSignedOutHomeTest {
    @get:Rule val rule = createComposeRule()

    @Test
    fun showsOnlySignIn() {
        var signIns = 0
        rule.setHappyContent {
            AgentSignedOutHome(
                name = "Acme",
                accounts = AccountMenu(listOf(AccountMenuEntry("agent-connection-1", "Acme", agent = true, active = true))),
                onSwitchAccount = {},
                onAdd = {},
                onSignIn = { signIns++ },
            )
        }
        rule.onNodeWithTag(AgentHomeTags.SIGNED_OUT).assertIsDisplayed()
        rule.onNodeWithTag(AccountMenuTags.BUTTON).assertIsDisplayed()
        rule.onNodeWithText("Acme").assertIsDisplayed()
        for (tag in listOf(AgentHomeTags.LIST, AgentHomeTags.SEARCH, AgentHomeTags.SETTINGS, AgentHomeTags.COMPOSE, AgentHomeTags.VOICE, AgentHomeTags.BANNER, AgentHomeTags.UNAVAILABLE)) {
            rule.onAllNodesWithTag(tag).fetchSemanticsNodes().let { assertEquals(tag, 0, it.size) }
        }
        rule.onNodeWithText("Sign in again").performClick()
        assertEquals(1, signIns)
    }

    private val accounts = AccountMenu(listOf(AccountMenuEntry("agent-connection-1", "Acme", agent = true, active = true)))

    /** [content] on a phone with an agent connection's drawer, as the app shows every home of one. */
    private fun withDrawer(content: @Composable () -> Unit) {
        rule.setHappyContent {
            val nav = rememberNavController()
            val panel = remember(nav) { MainPanel(nav).apply { drawer = true } }
            CompositionLocalProvider(LocalMainPanel provides panel) { content() }
        }
    }

    /** Signed out, the bar still starts with the drawer's ☰ and then the account, as signed in (Steve). */
    @Test
    fun signedOutKeepsTheDrawersMenu() {
        withDrawer { AgentSignedOutHome(name = "Acme", accounts = accounts, onSwitchAccount = {}, onAdd = {}, onSignIn = {}) }
        assertDrawerThenAccount()
    }

    /** Held out by a Happy Cloud server's waitlist, the same. */
    @Test
    fun waitlistedKeepsTheDrawersMenu() = restricted(ServerAccess.Waitlisted)

    /** And by its ban. */
    @Test
    fun bannedKeepsTheDrawersMenu() = restricted(ServerAccess.Banned)

    private fun restricted(access: ServerAccess) {
        withDrawer { AgentRestrictedHome(name = "Acme", access = access, accounts = accounts, onSwitchAccount = {}, onAdd = {}, onCheck = {}) }
        assertDrawerThenAccount()
    }

    private fun assertDrawerThenAccount() {
        val drawer = rule.onNodeWithTag(MainPanelTags.DRAWER).assertIsDisplayed().fetchSemanticsNode().boundsInRoot
        val account = rule.onNodeWithTag(AccountMenuTags.BUTTON).assertIsDisplayed().fetchSemanticsNode().boundsInRoot
        assertEquals("the ☰ first", true, drawer.right <= account.left)
    }
}
