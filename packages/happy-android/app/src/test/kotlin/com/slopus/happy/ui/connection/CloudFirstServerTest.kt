package com.slopus.happy.ui.connection

import androidx.compose.material3.Text
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.ui.HomeRoute
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * An account with no server reserves its first on the waitlist page, drawn
 * in Happy Cloud's own place (no push between the sign-in and it), so its
 * Back is Happy Cloud's: signed out, to the welcome. What it opens next
 * stands over Happy Cloud.
 */
@RunWith(AndroidJUnit4::class)
class CloudFirstServerTest {
    @get:Rule
    val rule = createComposeRule()

    private lateinit var nav: NavHostController

    /** Where the sign-in began (the first screen, here Home), then Happy Cloud. */
    private fun app() {
        rule.setContent {
            nav = rememberNavController()
            NavHost(nav, startDestination = HomeRoute) {
                composable<HomeRoute> { Text("start") }
                composable<CloudRoute> { Text("cloud") }
                composable<CloudCreateRoute> { Text("create") }
                composable<ServerSignInRoute> { Text("sign in") }
            }
        }
        rule.runOnIdle { nav.navigate(CloudRoute) }
        rule.waitForIdle()
    }

    private fun stack() = nav.currentBackStack.value.mapNotNull { it.destination.route?.substringAfterLast('.')?.substringBefore('?') }

    @Test
    fun theFirstServersSignInStandsOverHappyCloud() {
        app()
        rule.runOnIdle { nav.openServerSignIn() }
        rule.waitForIdle()
        assertEquals(listOf("HomeRoute", "CloudRoute", "ServerSignInRoute"), stack())
        // Back from it is Happy Cloud's own screen, the welcome once signed out: never past it.
        rule.runOnIdle { nav.popBackStack() }
        rule.waitForIdle()
        assertEquals(listOf("HomeRoute", "CloudRoute"), stack())
    }

    @Test
    fun overTheListItsSignInStaysOverTheList() {
        app()
        rule.runOnIdle { nav.navigate(CloudCreateRoute) }
        rule.runOnIdle { nav.openServerSignIn() }
        rule.waitForIdle()
        assertEquals(listOf("HomeRoute", "CloudRoute", "ServerSignInRoute"), stack())
    }

    /** The session over while creating: back to Happy Cloud, whose welcome signs in again. */
    @Test
    fun aSessionOverWhileCreatingGoesBackToHappyCloud() {
        app()
        rule.runOnIdle { nav.navigate(CloudCreateRoute) }
        rule.runOnIdle { nav.backToCloud() }
        rule.waitForIdle()
        assertEquals(listOf("HomeRoute", "CloudRoute"), stack())
    }
}
