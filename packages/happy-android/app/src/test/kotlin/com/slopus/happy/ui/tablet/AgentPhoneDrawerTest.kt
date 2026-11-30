package com.slopus.happy.ui.tablet

import android.content.Context
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasTestTag
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.AppGraph
import com.slopus.happy.accounts.AccountStore
import com.slopus.happy.auth.ExpoSecureStore
import com.slopus.happy.config.ServerConfig
import com.slopus.happy.connection.AgentConnectionCredentials
import com.slopus.happy.connection.AgentConnections
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.HappyApp
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.SettingsRoute
import com.slopus.happy.ui.connection.AgentDrawerItems
import com.slopus.happy.ui.connection.AgentDrawerTags
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.navigation.NavGraph
import androidx.navigation.NavHostController
import androidx.navigation.NavDestination.Companion.hasRoute
import com.slopus.happy.ui.assertBox
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.connection.AgentHomeTags
import com.slopus.happy.ui.home.AccountMenuTags
import com.slopus.happy.ui.node
import com.slopus.happy.OpenAccount
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeRight
import kotlinx.serialization.json.Json
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * A Happy Agent account on a phone has the drawer (Steve): home's bar has
 * its ☰, the account menu and search, not Settings, which is the
 * drawer's; the account menu switches from the bar and the drawer's
 * header alike; a swipe brings the drawer over any screen; a pick is the
 * stack's new root over home, whose back is the drawer's button, and Home
 * goes back to home alone.
 */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AgentPhoneDrawerTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private lateinit var nav: NavHostController

    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val keys = SoftwareKeys()
    private val agent = "agent-connection-1"
    private val other = "agent-connection-2"
    private lateinit var graph: AppGraph

    @Before
    fun setUp() {
        val names = listOf(ExpoSecureStore.PREFS_NAME, AccountStore.PREFS_NAME, AccountStore.CREDENTIALS_PREFS_NAME, ServerConfig.PREFS_NAME, AgentConnections.REGISTRY_PREFS, AgentConnections.SECRETS_PREFS)
        for (name in names) context.getSharedPreferences(name, Context.MODE_PRIVATE).edit().clear().commit()
        File(context.filesDir, "mmkv").deleteRecursively()
        // Two agent connections, paired before, at an address nothing answers on.
        val secrets = ExpoSecureStore(context.getSharedPreferences(AgentConnections.SECRETS_PREFS, Context.MODE_PRIVATE), keys, keychainService = AgentConnections.KEYCHAIN_SERVICE)
        for (id in listOf(agent, other)) secrets.setItem(id, Json.encodeToString(AgentConnectionCredentials.serializer(), AgentConnectionCredentials("127.0.0.1", 9, "dv-$id", "token")))
        context.getSharedPreferences(AgentConnections.REGISTRY_PREFS, Context.MODE_PRIVATE).edit()
            .putString("accounts", """[{"id":"$agent","name":"Studio","addedAt":1},{"id":"$other","name":"Lab","addedAt":2}]""").commit()
        graph = AppGraph(context, "android/test", "http://127.0.0.1:9", keys, databaseName = null).also { it.setForeground(true) }
        graph.open(agent)
    }

    private fun stack(): List<String> = nav.currentBackStack.value.filter { it.destination !is NavGraph }.map { entry ->
        when {
            entry.destination.hasRoute<HomeRoute>() -> "home"
            entry.destination.hasRoute<SettingsRoute>() -> "settings"
            else -> entry.destination.route.orEmpty()
        }
    }

    /** The drawer's sheet is on screen, not parked off its start edge. */
    private fun drawerShown() = rule.onAllNodes(hasTestTag(AgentDrawerTags.SHEET), useUnmergedTree = true).fetchSemanticsNodes().any { it.boundsInRoot.right > 1f }

    private fun back() = rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }

    private fun openDrawer() {
        rule.onNode(hasTestTag(MainPanelTags.DRAWER) and com.slopus.happy.ui.isOnActivePage, useUnmergedTree = true).performClick()
        rule.waitUntil(5_000) { drawerShown() }
    }

    @Test
    fun homesBarOpensTheDrawerWhichHoldsTheAccountAndSettings() {
        rule.setContent { HappyApp(graph, onNavigationReady = { nav = it }) }
        rule.waitUntilAtLeastOneExists(hasTestTag(AgentHomeTags.BAR), 10_000)
        rule.node(AgentHomeTags.SEARCH).assertExists()
        // The bar starts with the drawer's ☰, then the instance's picture, the account menu; Settings is the drawer's.
        rule.onNode(hasTestTag(MainPanelTags.DRAWER) and com.slopus.happy.ui.isOnActivePage).assertContentDescriptionEquals("Open menu")
        rule.node(AccountMenuTags.BUTTON).assertExists()
        assertEquals(0, rule.onAllNodes(hasTestTag(AgentHomeTags.SETTINGS), useUnmergedTree = true).fetchSemanticsNodes().size)
        rule.node(MainPanelTags.DRAWER).performClick()
        rule.waitUntilAtLeastOneExists(hasTestTag(AgentDrawerTags.HEADER), 5_000)
        rule.node(AgentDrawerTags.item(AgentDrawerItems.HOME)).assertIsSelected()
        rule.node(AgentDrawerTags.SETTINGS).performClick()
        rule.waitForIdle()
        assertEquals(listOf("home", "settings"), stack())
        // Settings is the drawer's root: its back is the drawer's button.
        rule.waitUntil(5_000) { rule.onAllNodes(hasTestTag(MainPanelTags.DRAWER) and com.slopus.happy.ui.isOnActivePage, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        rule.onNode(hasTestTag(MainPanelTags.DRAWER) and com.slopus.happy.ui.isOnActivePage, useUnmergedTree = true).performClick()
        rule.waitUntilAtLeastOneExists(hasTestTag(AgentDrawerTags.SETTINGS), 5_000)
        rule.node(AgentDrawerTags.SETTINGS).assertIsSelected()
        rule.node(AgentDrawerTags.item(AgentDrawerItems.HOME)).performClick()
        rule.waitForIdle()
        assertEquals(listOf("home"), stack())
    }

    @Test
    fun backShutsTheOpenDrawerAndLeavesTheStackAsItWas() {
        rule.setContent { HappyApp(graph, onNavigationReady = { nav = it }) }
        rule.waitUntilAtLeastOneExists(hasTestTag(AgentHomeTags.BAR), 10_000)
        // Over home: back shuts the drawer, and the app stays.
        openDrawer()
        back()
        rule.waitUntil(5_000) { !drawerShown() }
        assertFalse(rule.activity.isFinishing)
        assertEquals(listOf("home"), stack())
        // Over a root the drawer opened: back shuts it and the root stays; the next back goes home.
        openDrawer()
        rule.node(AgentDrawerTags.SETTINGS).performClick()
        rule.waitUntil(5_000) { !drawerShown() && stack() == listOf("home", "settings") }
        rule.waitUntil(5_000) { rule.onAllNodes(hasTestTag(MainPanelTags.DRAWER) and com.slopus.happy.ui.isOnActivePage, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        openDrawer()
        back()
        rule.waitUntil(5_000) { !drawerShown() }
        rule.waitForIdle()
        assertEquals(listOf("home", "settings"), stack())
        back()
        rule.waitUntil(5_000) { stack() == listOf("home") }
        assertFalse(rule.activity.isFinishing)
    }

    @Test
    fun theAccountMenuSwitchesFromHomesBarAndFromTheDrawersHeader() {
        rule.setContent { HappyApp(graph, onNavigationReady = { nav = it }) }
        rule.waitUntilAtLeastOneExists(hasTestTag(AgentHomeTags.BAR), 10_000)
        // Home's picture: its menu, and the pick is the open account.
        rule.node(AccountMenuTags.BUTTON).performClick()
        rule.waitUntilAtLeastOneExists(hasTestTag(AccountMenuTags.entry(other)), 5_000)
        rule.node(AccountMenuTags.entry(other)).performClick()
        rule.waitUntil(10_000) { graph.openAccount.value == OpenAccount.Agent(other) }
        rule.waitUntil(10_000) { rule.onAllNodes(hasContentDescription(", Lab", substring = true) and hasTestTag(AccountMenuTags.BUTTON) and com.slopus.happy.ui.isOnActivePage, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        // The drawer's header: the same menu, and the drawer shuts as the other account opens.
        openDrawer()
        rule.node(AgentDrawerTags.HEADER).performClick()
        rule.waitUntilAtLeastOneExists(hasTestTag(AccountMenuTags.entry(agent)), 5_000)
        rule.node(AccountMenuTags.entry(agent)).performClick()
        rule.waitUntil(10_000) { graph.openAccount.value == OpenAccount.Agent(agent) }
        rule.waitUntil(5_000) { !drawerShown() }
        rule.waitUntil(10_000) { rule.onAllNodes(hasContentDescription(", Studio", substring = true) and hasTestTag(AccountMenuTags.BUTTON) and com.slopus.happy.ui.isOnActivePage, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        assertEquals(listOf("home"), stack())
    }

    @Test
    fun aSwipeOpensTheDrawerOverAScreenPushedOnHomeAndBackStaysItsBack() {
        rule.setContent { HappyApp(graph, onNavigationReady = { nav = it }) }
        rule.waitUntilAtLeastOneExists(hasTestTag(AgentHomeTags.BAR), 10_000)
        // Settings pushed over home (not the drawer's root): its back is back, and a swipe still brings the drawer.
        rule.runOnUiThread { nav.navigate(SettingsRoute()) }
        rule.waitUntil(5_000) { stack() == listOf("home", "settings") }
        rule.waitForIdle()
        rule.onRoot().performTouchInput { swipeRight(startX = 40.dp.toPx(), endX = 300.dp.toPx()) }
        rule.waitUntil(5_000) { drawerShown() }
        assertEquals(listOf("home", "settings"), stack())
        // Back shuts it and leaves Settings; the next back goes home.
        back()
        rule.waitUntil(5_000) { !drawerShown() }
        rule.waitForIdle()
        assertEquals(listOf("home", "settings"), stack())
        back()
        rule.waitUntil(5_000) { stack() == listOf("home") }
    }
}
