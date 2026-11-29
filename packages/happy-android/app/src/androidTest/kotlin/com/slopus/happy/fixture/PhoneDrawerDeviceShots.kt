package com.slopus.happy.fixture

import android.os.SystemClock
import androidx.activity.ComponentActivity
import androidx.activity.enableEdgeToEdge
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.performClick
import androidx.core.view.WindowCompat
import androidx.navigation.NavGraph
import androidx.navigation.compose.rememberNavController
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.UiDevice
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentFeedSection
import com.slopus.happy.agent.AgentLinkStatus
import com.slopus.happy.agent.ConversationKind
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.SettingsRoute
import com.slopus.happy.ui.connection.AgentConnectionSettingsScreen
import com.slopus.happy.ui.connection.AgentPerson
import com.slopus.happy.ui.connection.AgentSettingsActions
import com.slopus.happy.ui.plugins.PluginsTags
import com.slopus.happy.ui.settings.AboutInfo
import com.slopus.happy.ui.settings.SettingsProfile
import androidx.compose.ui.test.performScrollTo
import com.slopus.happy.ui.RetainedNavHost
import com.slopus.happy.artifacts.ArtifactCatalogFeed
import com.slopus.happy.artifacts.ArtifactSummary
import com.slopus.happy.ui.artifacts.AgentArtifactsRoute
import com.slopus.happy.ui.artifacts.ArtifactsScreen
import com.slopus.happy.ui.artifacts.ArtifactsTags
import com.slopus.happy.ui.monitor.SystemMonitorTags
import com.slopus.happy.ui.backStackEntries
import com.slopus.happy.ui.backdrop
import com.slopus.happy.ui.connection.AgentDrawer
import com.slopus.happy.ui.connection.AgentDrawerItems
import com.slopus.happy.ui.connection.AgentDrawerTags
import com.slopus.happy.ui.connection.AgentHomeActions
import com.slopus.happy.ui.connection.AgentHomeScreen
import com.slopus.happy.ui.connection.panelKey
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.home.AccountMenuEntry
import com.slopus.happy.ui.layout.ProvideWindowLayout
import com.slopus.happy.ui.page
import com.slopus.happy.ui.rememberNavMotion
import com.slopus.happy.ui.tablet.LocalMainPanel
import com.slopus.happy.ui.tablet.MainPanel
import com.slopus.happy.ui.tablet.MainPanelKey
import com.slopus.happy.ui.tablet.MainPanelTags
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.ThemePreference
import kotlinx.coroutines.launch
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/**
 * An agent connection's phone drawer on a device: home (bots and tasks
 * alone, the account's picture at the bar's start, which opens the drawer), the drawer open over it, Artifacts picked
 * from it (the stack's new root, its back the drawer's button; documents,
 * todo lists and calendars among them, and its New menu), and the
 * drawer again with Artifacts lit; Settings picked from it, scrolled to
 * its Plugins row (last in Agents; Plugins stays in the drawer too) and
 * its System monitor row (Server), and the drawer over it with Settings lit. The real drawer, home, list and
 * [MainPanel] drawer opener as `TabletShell` and `AgentDrawerHost` put
 * them together, over made-up rows. Shots go to the app's external files
 * under `phone-drawer/<screen>-<theme>.png`. Run on an assigned emulator.
 */
private const val NOW = 1_780_000_000_000L

@RunWith(AndroidJUnit4::class)
class PhoneDrawerDeviceShots {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val device = UiDevice.getInstance(instrumentation)
    private val dir = File(instrumentation.targetContext.getExternalFilesDir(null), "phone-drawer").apply { mkdirs() }

    private val feed = AgentFeed(
        loaded = true,
        rows = listOf(
            AgentFeedRow.Section(AgentFeedSection.Places),
            AgentFeedRow.Feed(2),
            AgentFeedRow.Artifacts,
            AgentFeedRow.Plugins,
            AgentFeedRow.Conversation("chief", "Chief of Staff", ConversationKind.Bot, 0, seed = "chief", happy = true),
            AgentFeedRow.Section(AgentFeedSection.Bots),
            AgentFeedRow.Conversation("bot-1", "Release captain", ConversationKind.Bot, 0, seed = "bot-1"),
            AgentFeedRow.Conversation("bot-2", "Inbox triage", ConversationKind.Bot, 0, seed = "bot-2"),
            AgentFeedRow.Section(AgentFeedSection.Tasks),
            AgentFeedRow.Conversation("task-1", "Fix the login redirect", ConversationKind.Task, 0, seed = "task-1"),
            AgentFeedRow.Conversation("task-2", "Write the release notes", ConversationKind.Task, 0, seed = "task-2"),
            AgentFeedRow.Section(AgentFeedSection.Projects),
            AgentFeedRow.Folder("p1", "happy", 0),
            AgentFeedRow.Conversation("proj-1", "Android home feed", ConversationKind.Project, 1),
        ),
    )
    /** Documents, todo lists and calendars among the other artifacts (desktop 52d4dab55); a "document" is a File. */
    private val artifacts = ArtifactCatalogFeed.State(
        items = listOf(
            summary("d1", "rich_document", "Launch plan", 1),
            summary("t1", "todo", "Groceries", 2),
            summary("c1", "calendar", "Team calendar", 3),
            summary("m1", "markdown", "Release notes", 26),
            summary("h1", "html", "Countdown", 30),
            summary("f1", "document", "Budget 2027.pdf", 75),
        ),
        loaded = true,
    )

    private fun summary(id: String, type: String, title: String, hoursAgo: Int) =
        ArtifactSummary(id, type, title, 1, null, createdAt = NOW - hoursAgo * 3_600_000L, updatedAt = NOW - hoursAgo * 3_600_000L)

    private val accounts = AccountMenu(listOf(AccountMenuEntry("fx-connection", "Studio", agent = true, active = true)))

    @Test fun light() = walk(dark = false)

    @Test fun dark() = walk(dark = true)

    private fun walk(dark: Boolean) {
        val theme = if (dark) "dark" else "light"
        rule.runOnUiThread {
            rule.activity.enableEdgeToEdge()
            WindowCompat.getInsetsController(rule.activity.window, rule.activity.window.decorView).isAppearanceLightStatusBars = !dark
        }
        rule.setContent {
            HappyTheme(if (dark) ThemePreference.Dark else ThemePreference.Light) {
                ProvideWindowLayout {
                    val nav = rememberNavController()
                    val scope = rememberCoroutineScope()
                    val state = rememberDrawerState(DrawerValue.Closed)
                    val panel = remember(nav) { MainPanel(nav) }
                    panel.drawer = true
                    panel.onOpenDrawer = { scope.launch { state.open() } }
                    val stack by nav.backStackEntries.collectAsState()
                    val root = MainPanel.root(stack.filter { it.destination !is NavGraph })?.let(MainPanelKey::of)
                    val close = { scope.launch { state.close() }; Unit }
                    ModalNavigationDrawer(
                        drawerState = state,
                        drawerContent = {
                            AgentDrawer(
                                name = "Studio", accounts = accounts, items = AgentDrawerItems.of(feed), selected = AgentDrawerItems.selected(root, feed),
                                onSwitchAccount = {}, onAdd = {}, onCloud = null,
                                onHome = { close(); panel.showHome() },
                                onPlace = { row ->
                                    close()
                                    if (row == AgentFeedRow.Artifacts) panel.drawerOpener.open(row.panelKey()) { nav.navigate(AgentArtifactsRoute("fx")) }
                                },
                                onSettings = { close(); panel.drawerOpener.open(MainPanelKey.SETTINGS) { nav.navigate(SettingsRoute()) } },
                            )
                        },
                    ) {
                        CompositionLocalProvider(LocalMainPanel provides panel) {
                            RetainedNavHost(nav, HomeRoute, rememberNavMotion(), modifier = androidx.compose.ui.Modifier.backdrop(nav)) {
                                page<HomeRoute> { AgentHomeScreen("Studio", feed, AgentLinkStatus.Connected, accounts, AgentHomeActions({}, {}, {}, {}, {}, {})) }
                                page<AgentArtifactsRoute> { ArtifactsScreen(artifacts, { nav.popBackStack() }, {}, clock = { NOW }, onNew = { _, _ -> }) }
                                page<SettingsRoute> {
                                    AgentConnectionSettingsScreen(
                                        SettingsProfile("fx-connection", "Studio", "Happy Agent · Connected"), accounts,
                                        AgentSettingsActions(onDataStorage = {}, onSharing = {}, onAgents = {}, onProviders = {}, onUsage = {}, onPlugins = {}, onMembers = {}, onSystemMonitor = {}),
                                        AboutInfo("1.8.0 (412)"), person = AgentPerson("Alex Rivera"),
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
        capture("home-$theme")
        drawerButton().performClick()
        capture("drawer-on-home-$theme")
        rule.onNode(hasTestTag(AgentDrawerTags.item(MainPanelKey.ARTIFACTS))).performClick()
        capture("artifacts-from-drawer-$theme")
        rule.onNode(hasTestTag(ArtifactsTags.NEW)).performClick()
        capture("artifacts-new-menu-$theme")
        device.pressBack()
        drawerButton().performClick()
        capture("drawer-on-artifacts-$theme")
        rule.onNode(hasTestTag(AgentDrawerTags.SETTINGS)).performClick()
        capture("settings-from-drawer-$theme")
        rule.onNode(hasTestTag(PluginsTags.ROW)).performScrollTo()
        capture("settings-plugins-$theme")
        rule.onNode(hasTestTag(SystemMonitorTags.ROW)).performScrollTo()
        capture("settings-system-monitor-$theme")
        drawerButton().performClick()
        capture("drawer-on-settings-$theme")
        rule.onNode(hasTestTag(AgentDrawerTags.item(AgentDrawerItems.HOME))).performClick()
        capture("home-again-$theme")
    }

    /** The ☰ on the page on top: a retained page beneath keeps its own, cleared from semantics. */
    private fun drawerButton() = rule.onNode(
        hasTestTag(MainPanelTags.DRAWER) and !hasAnyAncestor(SemanticsMatcher("retained page") {
            it.config.isClearingSemantics && it.config.contains(SemanticsProperties.HideFromAccessibility)
        }),
        useUnmergedTree = true,
    )

    private fun capture(name: String) {
        rule.waitForIdle()
        SystemClock.sleep(900)
        device.takeScreenshot(File(dir, "$name.png"))
    }
}
