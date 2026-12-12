package com.slopus.happy.ui.home

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.Density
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
        rule.onNodeWithText("Your rating helps other developers find Happy.").assertIsDisplayed()
        rule.onNodeWithText("Not now").performClick()
        rule.runOnIdle { assertEquals(0, rate); assertEquals(1, dismiss) }
        rule.onNodeWithText("Rate on Google Play").performClick()
        rule.runOnIdle { assertEquals(1, rate); assertEquals(1, dismiss) }
    }

    @Config(qualifiers = "w320dp-h460dp-xxhdpi")
    @Test fun bothActionsRemainReachableAtDoubleTextSize() {
        rule.setHappyContent(dark = true) {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, 2f)) {
                ReviewDialog({}, {})
            }
        }
        rule.node("review.rate").performScrollTo().assertIsDisplayed()
        rule.onNodeWithText("Not now").performScrollTo().assertIsDisplayed()
    }
}
