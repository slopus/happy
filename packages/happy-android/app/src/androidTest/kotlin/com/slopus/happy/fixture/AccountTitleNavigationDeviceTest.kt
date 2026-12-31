package com.slopus.happy.fixture

import androidx.activity.ComponentActivity
import androidx.compose.material3.Text
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.navigation.NavGraph
import androidx.navigation.NavHostController
import androidx.navigation.compose.rememberNavController
import androidx.navigation.toRoute
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.conversation.ConversationApi
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.RetainedNavHost
import com.slopus.happy.ui.automations.AutomationsRoute
import com.slopus.happy.ui.automations.AutomationsScreen
import com.slopus.happy.ui.automations.AutomationsTags
import com.slopus.happy.ui.backStackEntries
import com.slopus.happy.ui.connection.AgentAppearanceRoute
import com.slopus.happy.ui.conversation.ChiefOfStaffEntry
import com.slopus.happy.ui.conversation.ChiefOfStaffRoute
import com.slopus.happy.ui.conversation.ChiefOfStaffTags
import com.slopus.happy.ui.conversation.ConversationRoute
import com.slopus.happy.ui.conversation.ConversationScreenTags
import com.slopus.happy.ui.conversation.openChiefOfStaff
import com.slopus.happy.ui.page
import com.slopus.happy.ui.rememberNavMotion
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.coroutines.CompletableDeferred
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** The Automations page's real ask, the lookup page and retained host, with a local bot response and no account or send. */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
class AccountTitleNavigationDeviceTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private lateinit var nav: NavHostController
    private var reply = CompletableDeferred<Unit>()
    private var lookups = 0
    private var asks = MAKE
    private val api = ConversationApi(request = { method, path, _, _ ->
        assertEquals("GET /v0/bots", "$method $path")
        lookups++
        reply.await()
        TransportResponse(200, body = """{"bots":[{"systemKey":"chief_of_staff","status":"active","agent":{"id":"fixture-chief"}}]}""".toByteArray())
    })

    private fun show() {
        rule.setContent {
            nav = rememberNavController()
            HappyTheme {
                RetainedNavHost(nav, HomeRoute, rememberNavMotion()) {
                    page<HomeRoute> { Text("Home") }
                    page<AutomationsRoute> {
                        AutomationsScreen(automata = emptyList(), onBack = {}, onOpen = {}, onAskChief = { nav.openChiefOfStaff(CONNECTION, asks) }, chiefName = "Fixture chief")
                    }
                    page<ChiefOfStaffRoute> { ChiefOfStaffEntry(nav, it, api) }
                    page<AgentAppearanceRoute> { Text("Appearance", Modifier.testTag("fixture.appearance")) }
                    page<ConversationRoute> { Text(it.toRoute<ConversationRoute>().prefill.orEmpty()) }
                }
            }
        }
        rule.runOnIdle { nav.navigate(AutomationsRoute(CONNECTION)) }
    }

    private fun ask(words: String = MAKE) {
        asks = words
        rule.onNode(hasText("Fixture chief", substring = true) and hasClickAction()).performClick()
        rule.onNodeWithTag(ChiefOfStaffTags.LOADING, useUnmergedTree = true).assertIsDisplayed()
    }

    private fun assertDepth(depth: Int) {
        rule.runOnIdle { assertEquals(depth, nav.backStackEntries.value.count { it.destination !is NavGraph }) }
    }

    @Test fun anAskOpensOnceAndCanBeOpenedAgainAfterBack() {
        show()
        ask()
        rule.runOnIdle {
            val request = nav.currentBackStackEntry!!
            nav.openChiefOfStaff(CONNECTION, request.toRoute<ChiefOfStaffRoute>().prefix)
            nav.openChiefOfStaff(CONNECTION, OTHER)
            assertEquals(request.id, nav.currentBackStackEntry!!.id)
            reply.complete(Unit)
        }
        rule.onNodeWithText(MAKE).assertIsDisplayed()
        assertDepth(3)
        rule.runOnIdle { nav.popBackStack() }
        assertDepth(2)
        reply = CompletableDeferred()
        ask()
        rule.runOnIdle { reply.complete(Unit) }
        rule.onNodeWithText(MAKE).assertIsDisplayed()
        assertDepth(3)
        rule.runOnIdle { nav.popBackStack() }
        assertDepth(2)
        reply = CompletableDeferred()
        ask(OTHER)
        rule.runOnIdle { reply.complete(Unit) }
        rule.onNodeWithText(OTHER).assertIsDisplayed()
        assertDepth(3)
        rule.runOnIdle { nav.popBackStack() }
        assertDepth(2)
        rule.runOnIdle { assertEquals(3, lookups) }
    }

    @Test fun completingDuringBackDoesNotOpenAChat() {
        show()
        ask()
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag(ConversationScreenTags.BACK, useUnmergedTree = true).performClick()
        rule.runOnUiThread { reply.complete(Unit) }
        rule.mainClock.advanceTimeByFrame()
        rule.mainClock.autoAdvance = true
        rule.onNodeWithTag(AutomationsTags.EMPTY, useUnmergedTree = true).assertIsDisplayed()
        assertDepth(2)
    }

    @Test fun completingWhileCoveredWaitsUntilTheLookupIsBackOnTop() {
        show()
        ask()
        rule.runOnIdle { nav.navigate(AgentAppearanceRoute(CONNECTION)) }
        rule.onNodeWithTag("fixture.appearance").assertIsDisplayed()
        rule.runOnIdle { reply.complete(Unit) }
        rule.onNodeWithTag("fixture.appearance").assertIsDisplayed()
        assertDepth(4)
        rule.runOnIdle { nav.popBackStack() }
        rule.onNodeWithText(MAKE).assertIsDisplayed()
        assertDepth(3)
        rule.runOnIdle { assertEquals(1, lookups) }
    }

    private companion object {
        const val CONNECTION = "fixture-connection"
        const val MAKE = "Make an automation that "
        const val OTHER = "Pause the automation that "
    }
}