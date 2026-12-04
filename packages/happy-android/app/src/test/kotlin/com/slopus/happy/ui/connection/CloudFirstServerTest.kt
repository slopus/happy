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
 * An account with no server (Steve): Create your server in Your servers'
 * place, never an empty list, so back from it goes where the sign-in
 * began, and what it opens next stands over that.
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
    fun backFromTheFirstServersCreateGoesWhereTheSignInBegan() {
        app()
        rule.runOnIdle { nav.createFirstServer() }
        rule.waitForIdle()
        assertEquals(listOf("HomeRoute", "CloudCreateRoute"), stack())
        // The list's page, drawn on as it leaves, asks again: nothing more opens.
        rule.runOnIdle { nav.createFirstServer() }
        rule.waitForIdle()
        assertEquals(listOf("HomeRoute", "CloudCreateRoute"), stack())
        rule.runOnIdle { nav.popBackStack() }
        rule.waitForIdle()
        assertEquals(listOf("HomeRoute"), stack())
    }

    @Test
    fun theFirstServerSignsInOverWhereTheSignInBegan() {
        app()
        rule.runOnIdle { nav.createFirstServer() }
        rule.runOnIdle { nav.openServerSignIn() }
        rule.waitForIdle()
        assertEquals(listOf("HomeRoute", "ServerSignInRoute"), stack())
    }

    @Test
    fun overTheListItsSignInStaysOverTheList() {
        app()
        rule.runOnIdle { nav.navigate(CloudCreateRoute()) }
        rule.runOnIdle { nav.openServerSignIn() }
        rule.waitForIdle()
        assertEquals(listOf("HomeRoute", "CloudRoute", "ServerSignInRoute"), stack())
    }

    /** The session over while creating the first server: Happy Cloud's welcome in Create's place. */
    @Test
    fun aSessionOverWhileCreatingTheFirstGoesBackToHappyCloud() {
        app()
        rule.runOnIdle { nav.createFirstServer() }
        rule.runOnIdle { nav.backToCloud() }
        rule.waitForIdle()
        assertEquals(listOf("HomeRoute", "CloudRoute"), stack())
    }
}
