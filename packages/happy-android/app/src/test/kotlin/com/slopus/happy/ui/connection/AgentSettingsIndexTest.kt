package com.slopus.happy.ui.connection

import com.slopus.happy.agent.AutoJoinKind
import androidx.compose.ui.unit.dp
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.getValue
import androidx.activity.ComponentActivity
import androidx.compose.material3.Text
import androidx.compose.ui.test.hasAnyDescendant
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.navigation.NavHostController
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.toRoute
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.StartRoute
import com.slopus.happy.ui.SettingsRoute
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.components.ProvideRowReveal
import com.slopus.happy.ui.conversation.ChiefOfStaffRoute
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.settings.AboutInfo
import com.slopus.happy.ui.settings.SettingsFixtures
import com.slopus.happy.ui.settings.SettingsProfile
import com.slopus.happy.ui.settings.SettingsTags
import com.slopus.happy.ui.theme.ThemePreference
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Home's search jumps into an agent connection's settings as iOS's does
 * (`SettingsIndex.computer`, `SettingsViewController.open(reveal:)`): every
 * row it finds is on its page under the same id and title; opened, the page
 * is pushed with the row to reveal (Appearance's over settings, an ask
 * straight to the Chief of Staff); and the page scrolls the row to the
 * middle of what shows.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AgentSettingsIndexTest {
    @get:Rule
    val rule = createAndroidComposeRule<ComponentActivity>()

    @androidx.compose.runtime.Composable
    private fun settingsPage() {
        AgentConnectionSettingsScreen(
            profile = SettingsProfile("agent-connection-1", "Studio", "Connected"),
            accounts = SettingsFixtures.accounts,
            actions = AgentSettingsActions(onDataStorage = {}, onSharing = {}, onAgents = {}, onUsage = {}),
            about = AboutInfo("1.8.0 (412)"),
        )
    }

    @Test
    fun everyRowSearchFindsIsOnItsPageByTheSameTitle() {
        var index = emptyList<AgentSettingsRow>()
        rule.setHappyContent {
            index = agentSettingsIndex()
            settingsPage()
        }
        rule.waitForIdle()
        assertEquals(
            listOf(
                AgentSettingsTags.APPEARANCE, AgentSettingsTags.LANGUAGE, AgentPagesTags.HIDE_PROJECTS_ROW, AgentPagesTags.GROUP_TOOL_CALLS_ROW, AgentPagesTags.SHOW_THINKING_ROW, AgentPagesTags.ALWAYS_BUBBLES_ROW, AgentPagesTags.HIGHLIGHT_SUBTASKS_ROW, AgentSettingsTags.PROFILE,
                AgentVoiceTags.ROW, DataStorageTags.ROW, AgentSharingTags.ROW, AgentSharingTags.row(AutoJoinKind.Tasks), AgentSharingTags.row(AutoJoinKind.Surfaces),
                AgentVoiceTags.SUPPORT, AgentAgentsTags.ROW, AgentUsageTags.ROW, PrivacyTags.ROW, com.slopus.happy.ui.settings.SettingsPageTags.ADD_AGENT,
                SettingsTags.WHATS_NEW, SettingsTags.GITHUB, SettingsTags.REPORT_ISSUE, SettingsTags.PRIVACY, SettingsTags.TERMS, SettingsTags.VERSION,
            ),
            index.map { it.id },
        )
        for (row in index.filter { it.place == AgentSettingsPlace.Settings }) {
            rule.onNode(hasTestTag(row.id) and hasAnyDescendant(hasText(row.title)), useUnmergedTree = true).assertExists()
        }
        assertTrue(index.filter { it.place == AgentSettingsPlace.Ask }.all { !it.ask.isNullOrEmpty() })
    }

    /** Server is its owner's: search finds it, and the page has it after Appearance, only where the owner's server keeps receipts. */
    @Test
    fun serverIsFoundAndShownOnlyForItsOwner() {
        var owner by androidx.compose.runtime.mutableStateOf(false)
        var index = emptyList<AgentSettingsRow>()
        rule.setHappyContent {
            index = agentSettingsIndex(receiptsAvailable = true, serverAvailable = owner)
            AgentConnectionSettingsScreen(
                profile = SettingsProfile("agent-connection-1", "Studio", "Connected"),
                accounts = SettingsFixtures.accounts,
                actions = AgentSettingsActions(onServer = if (owner) ({}) else null),
                about = AboutInfo("1.8.0 (412)"),
            )
        }
        rule.waitForIdle()
        assertTrue(index.none { it.id == ServerSettingsTags.ROW })
        rule.onAllNodes(hasTestTag(ServerSettingsTags.ROW), useUnmergedTree = true).assertCountEquals(0)
        owner = true
        rule.waitForIdle()
        assertEquals(listOf(AgentSettingsTags.APPEARANCE, ServerSettingsTags.ROW), index.map { it.id }.take(2))
        rule.onNode(hasTestTag(ServerSettingsTags.ROW) and hasAnyDescendant(hasText("Server")), useUnmergedTree = true).assertExists()
    }

    /** A Cloud server's policies are found, and on the page after Teams; no other connection has them. */
    @Test
    fun policiesAreFoundAndShownOnCloud() {
        val row = com.slopus.happy.ui.policies.PolicyTags.ROW
        var opened = 0
        var index = emptyList<AgentSettingsRow>()
        rule.setHappyContent {
            index = agentSettingsIndex(cloud = true)
            AgentConnectionSettingsScreen(
                profile = SettingsProfile("agent-connection-1", "Studio", "Connected"),
                accounts = SettingsFixtures.accounts,
                actions = AgentSettingsActions(onMembers = {}, onTeams = {}, onPolicies = { opened++ }),
                about = AboutInfo("1.8.0 (412)"),
            )
        }
        rule.waitForIdle()
        assertEquals("Policies", index.single { it.id == row }.title)
        assertTrue(rule.node(row).bounds.top > rule.node(CloudTags.TEAMS).bounds.top)
        rule.node(row).performScrollTo().performClick()
        assertEquals(1, opened)
    }

    /** What agents may do in this app is found, and on the page after Privacy, only where the server has client tools. */
    @Test
    fun clientToolsAreFoundAndShownOnlyWhereServed() {
        var served by androidx.compose.runtime.mutableStateOf(false)
        var index = emptyList<AgentSettingsRow>()
        val row = com.slopus.happy.ui.clienttools.ClientToolSettingsTags.ROW
        rule.setHappyContent {
            index = agentSettingsIndex(clientToolsAvailable = served)
            AgentConnectionSettingsScreen(
                profile = SettingsProfile("agent-connection-1", "Studio", "Connected"),
                accounts = SettingsFixtures.accounts,
                actions = AgentSettingsActions(onClientTools = if (served) ({}) else null),
                about = AboutInfo("1.8.0 (412)"),
            )
        }
        rule.waitForIdle()
        assertTrue(index.none { it.id == row })
        rule.onAllNodes(hasTestTag(row), useUnmergedTree = true).assertCountEquals(0)
        served = true
        rule.waitForIdle()
        val found = index.single { it.id == row }
        assertEquals(PrivacyTags.ROW, index[index.indexOf(found) - 1].id)
        rule.onNode(hasTestTag(row) and hasAnyDescendant(hasText(found.title)), useUnmergedTree = true).assertExists()
    }

    /** Location is found, and on the page after Privacy, only where the server keeps it. */
    @Test
    fun locationIsFoundAndShownOnlyWhereServed() {
        var served by androidx.compose.runtime.mutableStateOf(false)
        var index = emptyList<AgentSettingsRow>()
        rule.setHappyContent {
            index = agentSettingsIndex(locationAvailable = served)
            AgentConnectionSettingsScreen(
                profile = SettingsProfile("agent-connection-1", "Studio", "Connected"),
                accounts = SettingsFixtures.accounts,
                actions = AgentSettingsActions(onLocation = if (served) ({}) else null),
                about = AboutInfo("1.8.0 (412)"),
            )
        }
        rule.waitForIdle()
        assertTrue(index.none { it.id == LocationSettingsTags.ROW })
        rule.onAllNodes(hasTestTag(LocationSettingsTags.ROW), useUnmergedTree = true).assertCountEquals(0)
        served = true
        rule.waitForIdle()
        val found = index.single { it.id == LocationSettingsTags.ROW }
        assertEquals(PrivacyTags.ROW, index[index.indexOf(found) - 1].id)
        rule.onNode(hasTestTag(LocationSettingsTags.ROW) and hasAnyDescendant(hasText(found.title)), useUnmergedTree = true).assertExists()
    }

    /** Sharing is notifications: its page's switches are found by their own titles, the Cloud push switch only on Cloud. */
    @Test
    fun notificationsRowsAreOnItsPageByTheSameTitle() {
        var index = emptyList<AgentSettingsRow>()
        var local = emptyList<AgentSettingsRow>()
        rule.setHappyContent {
            index = agentSettingsIndex(projectsAvailable = false, notificationsAvailable = true)
            local = agentSettingsIndex()
            AgentNotificationsScreen(com.slopus.happy.agent.AgentSharingState.Ready(true, true), { _, _ -> }, {}, push = {
                CloudPushGroups(com.slopus.happy.push.CloudPushPreferences.State.Loaded(com.slopus.happy.push.CloudPushSettings(true)), true, false, false, {}, {}, {})
            })
        }
        rule.waitForIdle()
        val rows = index.filter { it.place == AgentSettingsPlace.Notifications }
        assertEquals(listOf(CloudPushTags.SERVER, AgentSharingTags.row(AutoJoinKind.Tasks), AgentSharingTags.row(AutoJoinKind.Surfaces)), rows.map { it.id })
        for (row in rows) rule.onNode(hasTestTag(row.id) and hasAnyDescendant(hasText(row.title)), useUnmergedTree = true).assertExists()
        assertEquals(1, index.count { it.title == "Notifications" })
        assertTrue(local.none { it.id == CloudPushTags.SERVER })
    }

    @Test
    fun appearancesRowsAreOnItsPageByTheSameTitle() {
        var index = emptyList<AgentSettingsRow>()
        rule.setHappyContent {
            index = agentSettingsIndex()
            AgentAppearanceScreen(ThemePreference.Adaptive, {}, false, {}, {})
        }
        rule.waitForIdle()
        val rows = index.filter { it.place == AgentSettingsPlace.Appearance }
        assertTrue(rows.isNotEmpty())
        for (row in rows) rule.onNode(hasTestTag(row.id) and hasAnyDescendant(hasText(row.title)), useUnmergedTree = true).assertExists()
    }

    @Test
    fun cloudAppearanceAndBothSearchIndexesHaveNoProjectSettings() {
        var index = emptyList<AgentSettingsRow>()
        var rows = emptyList<com.slopus.happy.ui.settings.SettingsEntry>()
        rule.setHappyContent {
            index = agentSettingsIndex(projectsAvailable = false)
            rows = agentAppearanceSections(ThemePreference.Adaptive, {}, false, {}, projectsAvailable = false).flatMap { it.rows }
            AgentAppearanceScreen(ThemePreference.Adaptive, {}, false, {}, {}, projectsAvailable = false)
        }
        rule.waitForIdle()
        assertFalse(index.any { it.id == AgentPagesTags.HIDE_PROJECTS_ROW })
        assertFalse(rows.any { it.id == AgentPagesTags.HIDE_PROJECTS_ROW })
        rule.onNode(hasTestTag(AgentPagesTags.HIDE_PROJECTS_ROW), useUnmergedTree = true).assertDoesNotExist()
        rule.onNode(hasTestTag(AgentPagesTags.HIDE_PROJECTS), useUnmergedTree = true).assertDoesNotExist()
        rule.onNode(hasTestTag(AgentPagesTags.theme(ThemePreference.Adaptive)), useUnmergedTree = true).assertExists()
    }

    @Test
    fun aRevealedRowIsScrolledIntoView() {
        var reveal by mutableStateOf<String?>(null)
        rule.setHappyContent {
            key(reveal) { ProvideRowReveal(reveal) { settingsPage() } }
        }
        rule.waitForIdle()
        // Below the 891 window until it is asked for.
        assertTrue(rule.node(SettingsTags.TERMS).bounds.top > 891.dp)
        reveal = SettingsTags.TERMS
        rule.waitForIdle()
        val row = rule.node(SettingsTags.TERMS).bounds
        // As near the middle of what shows under the 64 bar as the page's end allows.
        assertTrue("$row", row.top >= 64.dp && row.bottom <= 891.dp)
        assertTrue("$row", (row.top + row.bottom) / 2 >= (64 + (891 - 64) / 2f).dp)
    }

    private lateinit var nav: NavHostController

    private fun host() {
        rule.setContent {
            nav = rememberNavController()
            NavHost(nav, startDestination = StartRoute) {
                composable<StartRoute> { Text("home") }
                composable<SettingsRoute> { Text("settings") }
                composable<AgentAppearanceRoute> { Text("appearance") }
                composable<AgentSharingRoute> { Text("notifications") }
                composable<AgentAgentsRoute> { Text("agents") }
                composable<PrivacyRoute> { Text("privacy") }
                composable<ChiefOfStaffRoute> { Text("chief") }
            }
        }
    }

    private fun stack(): List<String> = nav.currentBackStack.value.mapNotNull { entry ->
        when {
            entry.destination.hasRoute<StartRoute>() -> "home"
            entry.destination.hasRoute<SettingsRoute>() -> entry.toRoute<SettingsRoute>().let { "settings:${it.reveal}" }
            entry.destination.hasRoute<AgentAppearanceRoute>() -> entry.toRoute<AgentAppearanceRoute>().let { "appearance:${it.connectionId}:${it.reveal}" }
            entry.destination.hasRoute<AgentSharingRoute>() -> entry.toRoute<AgentSharingRoute>().let { "notifications:${it.connectionId}:${it.reveal}" }
            entry.destination.hasRoute<AgentAgentsRoute>() -> entry.toRoute<AgentAgentsRoute>().let { "agents:${it.connectionId}:${entry.savedStateHandle.get<String>(REVEAL_ROW)}" }
            entry.destination.hasRoute<PrivacyRoute>() -> "privacy:${entry.savedStateHandle.get<String>(REVEAL_ROW)}"
            entry.destination.hasRoute<ChiefOfStaffRoute>() -> entry.toRoute<ChiefOfStaffRoute>().let { "chief:${it.connectionId}:${it.prefix}" }
            else -> null
        }
    }

    @Test
    fun aRowOpensItsPageToRevealIt() {
        host()
        rule.runOnIdle { nav.openAgentSettingsRow("c1", AgentSettingsRow(SettingsTags.PRIVACY, "Privacy Policy", com.slopus.happy.ui.components.Ionicon.Add, AgentSettingsPlace.Settings)) }
        rule.runOnIdle { assertEquals(listOf("home", "settings:${SettingsTags.PRIVACY}"), stack()) }
    }

    @Test
    fun appearancesRowOpensOverSettings() {
        host()
        rule.runOnIdle {
            nav.openAgentSettingsRow("c1", AgentSettingsRow(AgentPagesTags.HIDE_PROJECTS_ROW, "Hide projects", com.slopus.happy.ui.components.Ionicon.Add, AgentSettingsPlace.Appearance))
        }
        rule.runOnIdle { assertEquals(listOf("home", "settings:null", "appearance:c1:${AgentPagesTags.HIDE_PROJECTS_ROW}"), stack()) }
    }

    @Test
    fun aNotificationsRowOpensItsPageOverSettings() {
        host()
        val id = AgentSharingTags.row(AutoJoinKind.Surfaces)
        rule.runOnIdle { nav.openAgentSettingsRow("c1", AgentSettingsRow(id, "Join", com.slopus.happy.ui.components.Ionicon.Add, AgentSettingsPlace.Notifications)) }
        rule.runOnIdle { assertEquals(listOf("home", "settings:null", "notifications:c1:$id"), stack()) }
    }

    /** A link's `?setting=` opens the page that holds it here, over settings, to reveal its row; one the phone lacks just opens settings. */
    @Test
    fun aLinksSettingOpensThePageThatHoldsIt() {
        host()
        val expected = mapOf(
            "hide-subtasks" to listOf("settings:null", "appearance:c1:${AgentPagesTags.HIDE_SUBTASKS_ROW}"),
            "default-model" to listOf("settings:null", "agents:c1:${AgentAgentsTags.MODEL}"),
            "share-analytics" to listOf("settings:null", "privacy:${PrivacyTags.ANALYTICS}"),
            "language" to listOf("settings:${AgentSettingsTags.LANGUAGE}"),
            "keep-awake" to listOf("settings:null"),
        )
        for ((setting, pages) in expected) {
            rule.runOnIdle { nav.openGeneralSettings("c1", setting) }
            rule.runOnIdle {
                assertEquals(setting, listOf("home") + pages, stack())
                nav.popBackStack(StartRoute, inclusive = false)
            }
        }
    }

    @Test
    fun anAskOpensTheChiefOfStaffWithItsWords() {
        host()
        rule.runOnIdle {
            nav.openAgentSettingsRow("c1", AgentSettingsRow(AgentSettingsTags.ASK_NAME, "Edit name", com.slopus.happy.ui.components.Ionicon.Add, AgentSettingsPlace.Ask, "Change your name to "))
        }
        rule.runOnIdle { assertEquals(listOf("home", "chief:c1:Change your name to "), stack()) }
    }
}
