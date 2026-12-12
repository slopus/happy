package com.slopus.happy.ui.home

import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.test.captureToImage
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
import com.slopus.happy.ui.components.StateAnimationTags
import com.slopus.happy.ui.components.StateCompositions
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
import org.junit.Assert.assertTrue
import org.robolectric.annotation.GraphicsMode
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class ReviewDialogTest {
    @get:Rule val rule = createComposeRule()

    @Test
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    fun bobaIsVisibleOnColdStartAndAtRest() {
        StateCompositions.forget()
        rule.mainClock.autoAdvance = false
        rule.setHappyContent { ReviewDialog({}, {}) }
        fun checkCup() {
            val pixels = rule.node(StateAnimationTags.ANIMATION).captureToImage().toPixelMap()
            // The cup's blue straw is unique in the peach gradient, even with the sparkles.
            var blue = 0
            for (y in 0 until pixels.height step 3) for (x in 0 until pixels.width step 3) {
                val color = pixels[x, y]
                if (color.blue - color.red > 0.5f) blue++
            }
            assertTrue("Missing boba straw ($blue pixels)", blue > 20)
        }
        checkCup()
        rule.mainClock.advanceTimeBy(5_000)
        checkCup()
    }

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

    @Test fun oneImpressionAndOneClickForYeah() {
        val events = mutableListOf<String>()
        rule.setHappyContent {
            ReviewDialog({}, { events += "request" }, { 1L }) { events += it.name }
        }
        rule.runOnIdle { assertEquals(listOf("rating_link_shown"), events) }
        repeat(2) { rule.node("review.rate").performClick() }
        rule.runOnIdle {
            assertEquals(listOf("rating_link_shown", "rating_link_clicked", "request"), events)
        }
    }

    @Test fun newConsentDoesNotInheritAnEarlierImpression() {
        val events = mutableListOf<AnalyticsEvent>()
        var generation: Long? = 1L
        rule.setHappyContent { ReviewDialog({}, {}, { generation }) { events += it } }
        rule.runOnIdle { generation = 2L }
        rule.node("review.rate").performClick()
        rule.runOnIdle {
            assertEquals(listOf(AnalyticsEvent.RatingLinkShown, AnalyticsEvent.RatingLinkShown, AnalyticsEvent.RatingLinkClicked), events)
        }
    }

    @Test fun revokingAnalyticsStillAllowsOneNativeRequestWithoutRecordingTheClick() {
        val events = mutableListOf<AnalyticsEvent>()
        var generation: Long? = 1L
        var requests = 0
        rule.setHappyContent { ReviewDialog({}, { requests++ }, { generation }) { events += it } }
        rule.runOnIdle { generation = null }
        repeat(2) { rule.onNodeWithText("Yeah!").performClick() }
        rule.runOnIdle {
            assertEquals(listOf(AnalyticsEvent.RatingLinkShown), events)
            assertEquals(1, requests)
        }
    }

    @Test fun notReallyDismissesAndIgnoresLateTaps() {
        var rate = 0
        var dismiss = 0
        val events = mutableListOf<AnalyticsEvent>()
        rule.setHappyContent { ReviewDialog({ dismiss++ }, { rate++ }, { 1L }) { events += it } }
        val card = rule.node("review.card").bounds
        val action = rule.node("review.rate").bounds
        assertDp("card width", 342, card.width)
        assertDp("action inset", 22, action.left - card.left)
        assertDp("action height", 54, action.height)
        rule.onNodeWithText("Enjoying Happy so far?").assertIsDisplayed()
        assertDp("card height", 340, card.height)
        rule.onNodeWithText("Not really").performClick()
        rule.runOnIdle { assertEquals(0, rate); assertEquals(1, dismiss) }
        rule.onNodeWithText("Yeah!").performClick()
        rule.runOnIdle {
            assertEquals(0, rate)
            assertEquals(1, dismiss)
            assertEquals(listOf(AnalyticsEvent.RatingLinkShown), events)
        }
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
            rule.onNodeWithText("Not really").performScrollTo().assertIsDisplayed()
        } finally {
            org.robolectric.RuntimeEnvironment.setFontScale(1f)
        }
    }
}
