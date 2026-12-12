package com.slopus.happy.ui.home

import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.toRoute
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.chat.SessionRoute
import com.slopus.happy.ui.conversation.ConversationRoute
import com.slopus.happy.analytics.AnalyticsEvent
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class ReviewDialogTest {
    @get:Rule val rule = createComposeRule()

    @Test fun onlyCountsCompletedChatsOnReturningHome() {
        lateinit var nav: NavHostController
        val returns = mutableListOf<String>()
        var finished = false
        rule.setHappyContent {
            nav = rememberNavController()
            NavHost(nav, startDestination = HomeRoute) {
                composable<HomeRoute> {}
                composable<SessionRoute> {}
                composable<ConversationRoute> {}
            }
            LaunchedEffect(nav) {
                nav.onReviewReturn(onLeaveHome = {}, visit = { entry ->
                    val id = when {
                        entry.destination.hasRoute<SessionRoute>() -> entry.toRoute<SessionRoute>().id
                        else -> entry.toRoute<ConversationRoute>().agentId
                    }
                    { id.takeIf { finished } }
                }, onHome = { returns += it })
            }
        }
        rule.runOnIdle { nav.navigate(SessionRoute("unfinished")) }
        rule.runOnIdle { nav.popBackStack() }
        rule.runOnIdle { assertEquals(emptyList<String>(), returns) }
        rule.runOnIdle { nav.navigate(ConversationRoute("account", "agent")) }
        rule.runOnIdle { finished = true; nav.popBackStack() }
        rule.runOnIdle { nav.navigate(SessionRoute("cli")) }
        rule.runOnIdle { nav.popBackStack() }
        rule.runOnIdle { assertEquals(listOf("agent", "cli"), returns) }
    }

    @Test fun oneImpressionAndOneFirstTapBeforeHandoff() {
        val events = mutableListOf<String>()
        rule.setHappyContent {
            ReviewDialog({}, { events += "open" }, { 1L }) { events += it.name }
        }
        rule.runOnIdle { assertEquals(listOf("rating_link_shown"), events) }
        repeat(2) { rule.node("review.rate").performClick() }
        rule.runOnIdle {
            assertEquals(listOf("rating_link_shown", "rating_link_clicked", "open", "open"), events)
        }
    }

    @Test fun optOutAndNewConsentDoNotShareAnImpression() {
        val events = mutableListOf<AnalyticsEvent>()
        var generation: Long? = 1L
        rule.setHappyContent { ReviewDialog({}, {}, { generation }) { events += it } }
        rule.runOnIdle { generation = null }
        rule.node("review.rate").performClick()
        rule.runOnIdle {
            assertEquals(listOf(AnalyticsEvent.RatingLinkShown), events)
            generation = 2L
        }
        rule.node("review.rate").performClick()
        rule.runOnIdle {
            assertEquals(listOf(AnalyticsEvent.RatingLinkShown, AnalyticsEvent.RatingLinkShown, AnalyticsEvent.RatingLinkClicked), events)
        }
    }

    @Test fun showsBobaAndTwoIndependentActions() {
        var rate = 0
        var dismiss = 0
        rule.setHappyContent { ReviewDialog({ dismiss++ }, { rate++ }) }
        val card = rule.node("review.card").bounds
        val action = rule.node("review.rate").bounds
        assertDp("card width", 342, card.width)
        assertDp("action inset", 22, action.left - card.left)
        assertDp("action height", 54, action.height)
        rule.onNodeWithText("Happy is open source").assertIsDisplayed()
        rule.onNodeWithText("Your rating helps others decide if Happy is right for them.").assertIsDisplayed()
        rule.onNodeWithText("Not now").performClick()
        rule.runOnIdle { assertEquals(0, rate); assertEquals(1, dismiss) }
        rule.onNodeWithText("Rate on Google Play").performClick()
        rule.runOnIdle { assertEquals(1, rate); assertEquals(1, dismiss) }
    }

    @Config(qualifiers = "w320dp-h280dp-xxhdpi")
    @Test fun bothActionsRemainReachableAtDoubleTextSize() {
        val events = mutableListOf<AnalyticsEvent>()
        // Dialogs have a separate window with their own density. Set the system font size.
        org.robolectric.RuntimeEnvironment.setFontScale(2f)
        try {
            rule.setHappyContent(dark = true) {
                ReviewDialog({}, {}, { 1L }) { events += it }
            }
            rule.runOnIdle { assertEquals(emptyList<AnalyticsEvent>(), events) }
            rule.node("review.rate").performScrollTo().assertIsDisplayed()
            rule.runOnIdle { assertEquals(listOf(AnalyticsEvent.RatingLinkShown), events) }
            rule.onNodeWithText("Not now").performScrollTo().assertIsDisplayed()
        } finally {
            org.robolectric.RuntimeEnvironment.setFontScale(1f)
        }
    }
}
