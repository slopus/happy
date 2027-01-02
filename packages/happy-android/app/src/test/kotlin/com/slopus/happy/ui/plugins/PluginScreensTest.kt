package com.slopus.happy.ui.plugins

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.plugins.CurrentSetup
import com.slopus.happy.plugins.EndpointsState
import com.slopus.happy.plugins.GroupState
import com.slopus.happy.plugins.Installability
import com.slopus.happy.plugins.InstallationStatus
import com.slopus.happy.plugins.Plugin
import com.slopus.happy.plugins.PluginInstall
import com.slopus.happy.plugins.PluginInstallation
import com.slopus.happy.plugins.PluginTool
import com.slopus.happy.plugins.PluginsSnapshot
import com.slopus.happy.plugins.PluginsState
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.PHONE_WIDTH
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/**
 * The plugin store (the listing, a plugin's page, its setup) and an
 * installation's page: what each shows and does, and their sizes against
 * [StoreSpec] and [PluginSetupSpec], over [StoreFixtures].
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class PluginScreensTest {
    @get:Rule val rule = createComposeRule()

    private fun plugin(key: String, name: String, description: String = "", tools: List<PluginTool> = emptyList()) =
        Plugin(key, key, name, description, "1.2.0", null, tools, authRequired = true, authMethods = emptyList(), installability = Installability.Installable, multiInstance = true)

    private fun installation(id: String, key: String, name: String, status: InstallationStatus, ordinal: Int = 1, label: String? = null, available: Boolean = true) =
        PluginInstallation(id, key, name, ordinal, label, status, null, null, available)

    private val store = PluginsState.Loaded(StoreFixtures.snapshot())

    /** The page's main button, its label merged into it. */
    private fun button() = rule.onNode(hasTestTag(PluginsTags.BUTTON))
    private val memberStore = PluginsState.Loaded(StoreFixtures.snapshot(canManage = false))

    @Test
    fun discoverKeepsWhatIsInstalled() {
        val opened = mutableListOf<String>()
        val acted = mutableListOf<Pair<String, StoreAction>>()
        rule.setHappyContent { PluginsScreen(store, onOpen = { opened += it }, onRetry = {}, onBack = {}, onAction = { p, a -> acted += p.key to a }) }
        // Shelves in the server's order: Create, Developer tools, Ship your app, then the plain ones; no Installed shelf.
        rule.onAllNodesWithTag(PluginsTags.shelf("installed"), useUnmergedTree = true).assertCountEquals(0)
        val tops = listOf("create", "developer", "apps", "more").map { rule.node(PluginsTags.shelf(it)).bounds.top }
        assertEquals(tops.sorted(), tops)
        // GitHub (needs setup), Audio and App Store Connect are installed and stay on Discover: one may be installed again.
        for (key in listOf("image", "github")) rule.node(PluginsTags.featured(key)).assertExists()
        for (key in listOf("github", "audio", "app-store")) rule.node(PluginsTags.available(key)).assertExists()
        rule.node(PluginsTags.pill("video")).performScrollTo().performClick()
        rule.node(PluginsTags.available("vercel")).performScrollTo().performClick()
        assertEquals(listOf("video" to StoreAction.Install), acted)
        assertEquals(listOf("vercel"), opened)
        // The Installed chip lists the installed ones alone, with Open or Configure.
        rule.node(PluginsTags.tab(StoreTab.Installed)).performClick()
        rule.onAllNodesWithTag(PluginsTags.available("video"), useUnmergedTree = true).assertCountEquals(0)
        rule.node(PluginsTags.pill("github")).performClick()
        rule.node(PluginsTags.pill("audio")).performClick()
        assertEquals(listOf("video" to StoreAction.Install, "github" to StoreAction.Configure, "audio" to StoreAction.Open), acted)
    }

    @Test
    fun aRowSaysHowManyTimesItIsInstalled() {
        rule.setHappyContent { PluginsScreen(PluginsState.Loaded(StoreFixtures.several()), {}, {}, {}) }
        rule.onNodeWithText("Ready · 7 installed", useUnmergedTree = true).assertExists()
        rule.onNodeWithText("Needs setup · 1 installed", useUnmergedTree = true).assertExists()
    }

    /** The team's, then a group for each person with their own: the reader first as "Name (you)", others by name, opening nothing. */
    @Test
    fun severalInstallationsAreGroupedByTeamAndPerson() {
        val opened = mutableListOf<String>()
        var installs = 0
        rule.setHappyContent {
            PluginScreen(PluginsState.Loaded(StoreFixtures.several()), "mcp", {}, {}, onInstall = { installs++ }, people = StoreFixtures.people, onInstallation = { opened += it.id })
        }
        rule.onNodeWithText("7 installed").assertExists()
        val rows = listOf("i-mcp-1", "i-mcp-2", "i-mcp-3", "i-mcp-4", "u-ada.0", "u-ada.1", "u-zoe.0")
        val tops = rows.map { rule.node(PluginsTags.installation(it)).bounds.top }
        assertEquals(tops.sorted(), tops)
        // Each person heads a group of their own, the reader's first.
        for ((person, first) in listOf("Kai Moreno (you)" to 2, "Ada Lindqvist" to 4, "Zoe Haddad" to 6)) {
            val heading = rule.onNodeWithText(person, useUnmergedTree = true).bounds.top
            assertTrue(person, tops[first - 1] < heading && heading < tops[first])
        }
        // What it is leads, then who connected it and to where, others' own included.
        for (text in listOf("Grafana", "Connected by Kai Moreno (you)", "Analytics · mcp.grafana.com", "Connected by Ada Lindqvist", "Issues · mcp.linear.app", "Sentry", "mcp.sentry.dev", "Figma", "Work · mcp.figma.com", "Off")) {
            rule.onNodeWithText(text, useUnmergedTree = true).assertExists()
        }
        rule.onAllNodesWithTag(PluginsTags.BANNER, useUnmergedTree = true).assertCountEquals(0)
        for (row in rows) rule.node(PluginsTags.installation(row)).performScrollTo().performClick()
        assertEquals("another member's opens nothing", rows.take(4), opened)
        button().assertTextEquals("Install another").performScrollTo().performClick()
        assertEquals(1, installs)
    }

    @Test
    fun aMemberSeesTheTeamsAndTheirOwnAlone() {
        val opened = mutableListOf<String>()
        rule.setHappyContent {
            PluginScreen(PluginsState.Loaded(StoreFixtures.several(canManage = false)), "mcp", {}, {}, people = StoreFixtures.people, onInstallation = { opened += it.id })
        }
        rule.onNodeWithText("4 installed").assertExists()
        rule.onAllNodesWithText("Sentry", useUnmergedTree = true).assertCountEquals(0)
        for (id in listOf("i-mcp-1", "i-mcp-3")) rule.node(PluginsTags.installation(id)).performScrollTo().performClick()
        assertEquals("only their own", listOf("i-mcp-3"), opened)
        button().assertIsEnabled()
    }

    /** Asked before it is installed, and said again before signing in. */
    @Test
    fun whoseItIsIsAskedAndSaid() {
        val snapshot = StoreFixtures.several()
        val picked = mutableListOf<Boolean>()
        rule.setHappyContent { com.slopus.happy.ui.components.HappyAlert(whoseAlert(snapshot.plugin("mcp")!!) { picked += it }, onDismiss = {}) }
        rule.onNodeWithText("Who it is for").assertIsDisplayed()
        rule.onNodeWithText("Just for me").performClick()
        rule.onNodeWithText("For the team").performClick()
        assertEquals(listOf(true, false), picked)
    }

    @Test
    fun setupSaysWhoseAccountAgentsActAs() {
        var id by mutableStateOf("i-mcp-4")
        rule.setHappyContent { PluginSetupScreen(PluginsState.Loaded(StoreFixtures.several()), "mcp", id, null, PluginActs(), false, {}, { _, _, _ -> }, {}, {}, {}) }
        rule.onNodeWithText("Just for you: only your agents use it, acting as the account you sign in with.").assertExists()
        id = "i-mcp-1"
        rule.onNodeWithText("For the whole team: every member’s agents will act as the account you sign in with.").assertExists()
    }

    @Test
    fun theListingsSizes() {
        rule.setHappyContent { PluginsScreen(store, {}, {}, {}) }
        assertDp("the search pill", StoreSpec.searchHeight, rule.node(PluginsTags.SEARCH).bounds.let { it.bottom - it.top })
        assertDp("the search pill on the 16 keylines", PHONE_WIDTH - 32, rule.node(PluginsTags.SEARCH).bounds.let { it.right - it.left })
        assertDp("a chip", StoreSpec.chipHeight, rule.node(PluginsTags.tab(StoreTab.Discover)).bounds.let { it.bottom - it.top })
        val card = rule.node(PluginsTags.featured("image")).bounds
        assertDp("a featured card's width", StoreSpec.featuredWidth, card.right - card.left)
        val row = rule.node(PluginsTags.available("image")).bounds
        assertDp("a row: its 56 icon and 12 above and below", StoreSpec.rowHeight, row.bottom - row.top)
        assertDp("a row spans the column", PHONE_WIDTH, row.right - row.left)
        val pill = rule.node(PluginsTags.pill("image")).bounds
        assertDp("a pill", StoreSpec.pillHeight, pill.bottom - pill.top)
        assertDp("the pill ends on the keyline", PHONE_WIDTH - 16, pill.right)
        assertTrue("a pill is at least 76 wide", pill.right - pill.left >= StoreSpec.pillMinWidth)
    }

    @Test
    fun aFailedReadOffersRetry() {
        var retries = 0
        rule.setHappyContent { PluginsScreen(PluginsState.Failed, onOpen = {}, onRetry = { retries++ }, onBack = {}) }
        rule.node(PluginsTags.RETRY).performClick()
        assertEquals(1, retries)
    }

    @Test
    fun anEmptyServerSaysSo() {
        rule.setHappyContent { PluginsScreen(PluginsState.Loaded(PluginsSnapshot(emptyList(), emptyList(), true)), onOpen = {}, onRetry = {}, onBack = {}) }
        rule.onNodeWithText("This server offers no plugins yet.").assertIsDisplayed()
    }

    @Test
    fun aMemberReadsWhoMayInstall() {
        rule.setHappyContent { PluginsScreen(memberStore, {}, {}, {}) }
        rule.onNodeWithText("Only people with permission to manage plugins can install and set them up.").assertExists()
    }

    @Test
    fun aPluginPageShowsItsStore() {
        var installs = 0
        rule.setHappyContent { PluginScreen(store, "image", onBack = {}, onRetry = {}, onInstall = { installs++ }) }
        rule.onNodeWithText("Make and edit pictures right in the chat").assertIsDisplayed()
        rule.onNodeWithText("ACTIONS").assertExists()
        rule.onNodeWithText("Pay per use").assertExists()
        rule.onNodeWithText("Paid from your Happy credits").assertExists()
        rule.onNodeWithText("MODELS").assertExists()
        rule.onNodeWithText("For the whole team. Paid from your Happy credits.").assertExists()
        button().assertTextEquals("Install").performClick()
        assertEquals(1, installs)
        // Only the phone's previews, three of them.
        rule.onAllNodesWithTag(PluginsTags.preview(2), useUnmergedTree = true).assertCountEquals(1)
        rule.onAllNodesWithTag(PluginsTags.preview(3), useUnmergedTree = true).assertCountEquals(0)
        // A group opens onto its actions.
        rule.onAllNodesWithText("Make images from a description").assertCountEquals(0)
        rule.node(PluginsTags.group("create")).performClick()
        rule.onNodeWithText("Make images from a description").assertExists()
        rule.onNodeWithText("2026.12.1").assertExists()
    }

    @Test
    fun aPluginPagesSizes() {
        rule.setHappyContent { PluginScreen(store, "image", onBack = {}, onRetry = {}) }
        val hero = rule.node(PluginsTags.HERO).bounds
        assertDp("the hero 8 under where the list begins, 24 under the glass bar", 24.dp + StoreSpec.heroTop, hero.top - rule.node(com.slopus.happy.ui.components.HeaderTags.BAR).bounds.bottom)
        assertDp("the hero is its 80 icon high", StoreSpec.heroIcon, hero.bottom - hero.top)
        val button = rule.node(PluginsTags.BUTTON).bounds
        assertDp("the button is 48", StoreSpec.buttonHeight, button.bottom - button.top)
        assertDp("the button spans the keylines", PHONE_WIDTH - 32, button.right - button.left)
        val preview = rule.node(PluginsTags.preview(0)).bounds
        assertDp("a preview is 296 high", StoreSpec.previewHeight, preview.bottom - preview.top)
        assertDp("its width keeps its picture's shape", StoreSpec.previewHeight * (780f / 1688f), preview.right - preview.left)
        assertDp("the previews start on the keyline", 16, preview.left)
    }

    @Test
    fun aPluginWaitingForSetupSaysSoAndConfigures() {
        val configured = mutableListOf<String>()
        rule.setHappyContent { PluginScreen(store, "github", onBack = {}, onRetry = {}, onConfigure = { _, id -> configured += id }) }
        rule.node(PluginsTags.BANNER).assertIsDisplayed()
        rule.onNodeWithText("Installed for the whole team. Connect an account to turn it on.").assertExists()
        button().assertTextEquals("Configure").performClick()
        rule.node(PluginsTags.BANNER).performClick()
        assertEquals(listOf("i-github", "i-github"), configured)
        rule.onNodeWithText("Your plan").assertExists()
    }

    @Test
    fun aMemberCantConfigure() {
        rule.setHappyContent { PluginScreen(memberStore, "github", onBack = {}, onRetry = {}) }
        button().assertIsNotEnabled()
        rule.onNodeWithText("Only people with permission to manage plugins can install and set them up.").assertExists()
    }

    @Test
    fun aReadyPluginOpens() {
        val opened = mutableListOf<String>()
        rule.setHappyContent { PluginScreen(store, "audio", onBack = {}, onRetry = {}, onOpen = { _, id -> opened += id }) }
        button().assertTextEquals("Open").assertIsEnabled().performClick()
        assertEquals(listOf("i-audio"), opened)
        rule.onAllNodesWithTag(PluginsTags.BANNER, useUnmergedTree = true).assertCountEquals(0)
    }

    @Test
    fun aPluginWithoutAStorePageWearsItsDescriptionAndTools() {
        val snapshot = PluginsSnapshot(listOf(plugin("linear", "Linear", "Issues and projects.", listOf(PluginTool("search_issues", "Finds issues.")))), emptyList(), canManage = true)
        rule.setHappyContent { PluginScreen(PluginsState.Loaded(snapshot), "linear", onBack = {}, onRetry = {}) }
        rule.onNodeWithText("Issues and projects.").assertIsDisplayed()
        rule.onNodeWithText("search_issues").assertExists()
        button().assertTextEquals("Install")
    }

    @Test
    fun aPluginTheServerStoppedOfferingSaysSo() {
        val snapshot = PluginsSnapshot(emptyList(), listOf(installation("i3", "jira", "jira", InstallationStatus.Active, available = false)), canManage = false)
        rule.setHappyContent { PluginScreen(PluginsState.Loaded(snapshot), "jira", onBack = {}, onRetry = {}) }
        rule.onNodeWithText("This server no longer offers this plugin.").assertIsDisplayed()
        rule.onNodeWithText("Unavailable").assertIsDisplayed()
    }

    @Test
    fun anUnknownPluginIsNotOffered() {
        rule.setHappyContent { PluginScreen(store, "nope", onBack = {}, onRetry = {}) }
        rule.onNodeWithText("This server doesn't offer this plugin.").assertIsDisplayed()
    }

    private val groups = mapOf("pulls" to GroupState.On, "issues" to GroupState.On, "actions" to GroupState.On, "code" to GroupState.Off, "releases" to GroupState.Off, "access" to GroupState.Partial)

    @Test
    fun setupPicksAMethodConnectsAndSavesTheGroups() {
        var connected = 0
        val saved = mutableListOf<Triple<String?, Map<String, String>, List<String>?>>()
        rule.setHappyContent {
            PluginSetupScreen(store, "github", "i-github", groups, PluginActs(), false, { connected++ }, { m, v, g -> saved += Triple(m?.id, v, g) }, {}, {}, {})
        }
        // The recommended method comes picked, with nothing to paste and no guide.
        rule.onNodeWithText("Recommended").assertExists()
        rule.onAllNodesWithTag(PluginSetupTags.GUIDE, useUnmergedTree = true).assertCountEquals(0)
        rule.node(PluginSetupTags.connect("install")).performClick()
        assertEquals(1, connected)
        rule.node(PluginSetupTags.GROUPS_FOOTER).assertTextEquals("Groups on: 4 of 6")
        rule.node(PluginSetupTags.group("code")).performClick()
        rule.onAllNodesWithText("Done")[0].performClick()
        assertEquals(listOf(Triple<String?, Map<String, String>, List<String>?>(null, emptyMap(), listOf("pulls", "issues", "actions", "code", "access"))), saved)
    }

    /** The page opens before its plugins are read (each page reads its own): once they are, a method comes picked. */
    @Test
    fun setupOpenedWhileLoadingPicksAMethodOnceRead() {
        var state by mutableStateOf<PluginsState>(PluginsState.Loading)
        rule.setHappyContent {
            PluginSetupScreen(state, "github", "i-github", groups, PluginActs(), false, {}, { _, _, _ -> }, {}, {}, {})
        }
        state = store
        rule.onNodeWithText("Recommended").assertExists()
        rule.node(PluginSetupTags.connect("install")).assertExists()
    }

    @Test
    fun aTokenMethodShowsItsFieldAndGuide() {
        val saved = mutableListOf<Pair<String?, Map<String, String>>>()
        rule.setHappyContent {
            PluginSetupScreen(store, "github", "i-github", groups, PluginActs(), false, {}, { m, v, _ -> saved += m?.id to v }, {}, {}, {})
        }
        rule.node(PluginSetupTags.method("token")).performClick()
        rule.node(PluginSetupTags.GUIDE).assertExists()
        rule.node(PluginSetupTags.GUIDE_LINK).assertExists()
        rule.onNodeWithText("Open GitHub settings", useUnmergedTree = true).assertExists()
        rule.node(PluginSetupTags.asset("token-1.png")).assertExists()
        rule.node(PluginSetupTags.asset("token-video.mp4")).assertExists()
        rule.node(PluginActionTags.field("token")).performTextInput(" github_pat_x ")
        rule.node(PluginSetupTags.SAVE).performClick()
        assertEquals(listOf<Pair<String?, Map<String, String>>>("token" to mapOf("token" to "github_pat_x")), saved)
    }

    @Test
    fun setupsSizes() {
        rule.setHappyContent { PluginSetupScreen(store, "github", "i-github", groups, PluginActs(), false, {}, { _, _, _ -> }, {}, {}, {}) }
        val card = rule.node(PluginSetupTags.method("install")).bounds
        assertDp("a method card on the keylines", PHONE_WIDTH - 32, card.right - card.left)
        val next = rule.node(PluginSetupTags.method("token")).bounds
        assertDp("cards 8 apart", 8, next.top - card.bottom)
        val connect = rule.node(PluginSetupTags.connect("install")).bounds
        assertDp("Connect is the page's 48 button", StoreSpec.buttonHeight, connect.bottom - connect.top)
    }

    private val token = com.slopus.happy.plugins.PluginAuthMethod.Fields(
        "token", "Personal access token",
        listOf(com.slopus.happy.plugins.PluginField("token", "Token", "Starts with ghp_.", required = true, secret = true, multiline = false)),
    )
    private val app = com.slopus.happy.plugins.PluginAuthMethod.OAuth("install", "GitHub App", listOf("repo"))

    private fun managed(status: InstallationStatus) = PluginsSnapshot(
        plugins = listOf(plugin("github", "GitHub").copy(authMethods = listOf(app, token))),
        installations = listOf(installation("i1", "github", "GitHub", status).copy(authMethod = "token".takeIf { status == InstallationStatus.Active })),
        canManage = true,
    )

    @Test
    fun anInstallationNeedingSetupOffersEachMethodAndSavesTheFields() {
        val saved = mutableListOf<Map<String, String>>()
        var connected = 0
        val acts = PluginActs()
        rule.setHappyContent {
            PluginInstallationScreen(
                PluginsState.Loaded(managed(InstallationStatus.NeedsSetup)), "i1", emptyList(), acts, signingIn = false,
                onConnect = { _, _ -> connected++ }, onConfigure = { _, _, values -> saved += values }, onDisconnect = { _, _ -> }, onRemove = {}, onBack = {},
            )
        }
        rule.onNodeWithText("Continue with GitHub App").performClick()
        assertEquals(1, connected)
        // Two methods: the fields open on a tap, and Save waits for what is required.
        rule.node(PluginActionTags.method("token")).performClick()
        rule.node(PluginActionTags.SAVE).assertIsNotEnabled()
        rule.node(PluginActionTags.field("token")).performTextInput(" ghp_abc ")
        rule.node(PluginActionTags.SAVE).performClick()
        assertEquals(listOf(mapOf("token" to "ghp_abc")), saved)
        assertEquals(0, rule.onAllNodesWithText("SIGNED IN").fetchSemanticsNodes().size)
    }

    private val serverForm = com.slopus.happy.plugins.PluginAuthMethod.Fields(
        "server", "Remote MCP server",
        listOf(com.slopus.happy.plugins.PluginField("url", "Server URL", "", required = true, secret = false, multiline = false)),
    )
    private val serverSignIn = com.slopus.happy.plugins.PluginAuthMethod.OAuth("sign_in", "Sign in to the server", emptyList(), after = "server")
    private val remoteMcp = PluginsState.Loaded(
        PluginsSnapshot(
            plugins = listOf(plugin("mcp", "Remote MCP").copy(authMethods = listOf(serverForm, serverSignIn))),
            installations = listOf(installation("i1", "mcp", "Remote MCP", InstallationStatus.NeedsSetup).copy(label = "Analytics")),
            canManage = true,
        ),
    )

    /** Remote MCP: the sign-in is never picked; saving the URL goes on to it, with a link to copy and the way back. */
    @Test
    fun aSavedServerGoesOnToItsSignIn() {
        var next by mutableStateOf<PluginSignInNext?>(null)
        val copied = mutableListOf<String>()
        rule.setHappyContent {
            PluginSetupScreen(
                remoteMcp, "mcp", "i1", null, PluginActs(), false, {}, { _, _, _ -> next = PluginSignInNext("sign_in") }, {}, {}, {},
                next = next, onCopyLink = { copied += it.id },
            )
        }
        rule.onAllNodesWithTag(PluginSetupTags.method("sign_in"), useUnmergedTree = true).assertCountEquals(0)
        rule.onAllNodesWithTag(PluginSetupTags.connect("sign_in"), useUnmergedTree = true).assertCountEquals(0)
        rule.node(PluginActionTags.field("url")).performTextInput("https://mcp.example.com/mcp")
        rule.node(PluginSetupTags.SAVE).performClick()
        rule.node(PluginSetupTags.connect("sign_in")).assertExists()
        rule.node(PluginSetupTags.copyLink("sign_in")).performClick()
        assertEquals(listOf("sign_in"), copied)
        // Back to the form, what was typed still there; saving it again goes on again.
        rule.node(PluginSetupTags.back("sign_in")).performClick()
        rule.node(PluginSetupTags.SAVE).performClick()
        rule.node(PluginSetupTags.connect("sign_in")).assertExists()
    }

    @Test
    fun anInstallationsPageShowsASignInOnceItsFormAsks() {
        var next by mutableStateOf<PluginSignInNext?>(null)
        rule.setHappyContent { PluginInstallationScreen(remoteMcp, "i1", emptyList(), PluginActs(), false, { _, _ -> }, { _, _, _ -> }, { _, _ -> }, {}, {}, next = next) }
        rule.onAllNodesWithTag(PluginActionTags.method("sign_in"), useUnmergedTree = true).assertCountEquals(0)
        next = PluginSignInNext("sign_in")
        rule.node(PluginActionTags.method("sign_in")).assertExists()
        rule.node(PluginActionTags.copyLink("sign_in")).assertExists()
    }

    @Test
    fun aRefusedFieldSaysWhyUnderIt() {
        val acts = PluginActs().apply { refusal = com.slopus.happy.plugins.PluginRefusal.Fields(mapOf("token" to "GitHub didn't accept this token.")) }
        val single = managed(InstallationStatus.NeedsSetup).let { it.copy(plugins = it.plugins.map { p -> p.copy(authMethods = listOf(token)) }) }
        rule.setHappyContent {
            PluginInstallationScreen(PluginsState.Loaded(single), "i1", emptyList(), acts, false, { _, _ -> }, { _, _, _ -> }, { _, _ -> }, {}, {})
        }
        // The only method is open at once.
        rule.node(PluginActionTags.fieldError("token")).assertTextEquals("GitHub didn't accept this token.")
    }

    @Test
    fun anActiveInstallationListsItsAccountsAndConfirmsBeforeDisconnecting() {
        val disconnected = mutableListOf<String?>()
        var removed = 0
        rule.setHappyContent {
            PluginInstallationScreen(
                PluginsState.Loaded(managed(InstallationStatus.Active)), "i1", listOf(com.slopus.happy.plugins.PluginConnection("s1", "octocat", "Personal access token")), PluginActs(), false,
                { _, _ -> }, { _, _, _ -> }, { _, connection -> disconnected += connection?.id }, { removed++ }, {},
            )
        }
        rule.onNodeWithText("SIGNED IN").assertIsDisplayed()
        // The row under the bar says what it is, not the bar's title again: the version and the account.
        rule.onNodeWithText("Version 1.2.0 · octocat", useUnmergedTree = true).assertIsDisplayed()
        rule.node(PluginActionTags.connection("s1")).performClick()
        rule.onNodeWithText("Disconnect octocat?").assertIsDisplayed()
        rule.onAllNodesWithText("Disconnect").fetchSemanticsNodes().size.let { assertEquals("the row and the alert's button", 2, it) }
        rule.onAllNodesWithText("Disconnect")[1].performClick()
        assertEquals(listOf<String?>("s1"), disconnected)
        rule.node(PluginActionTags.REMOVE).performClick()
        rule.onNodeWithText("Remove GitHub?").assertIsDisplayed()
        rule.onAllNodesWithText("Remove")[1].performClick()
        assertEquals(1, removed)
    }

    @Test
    fun aMemberReadsAnInstallationWithoutChangingIt() {
        val read = managed(InstallationStatus.NeedsSetup).copy(canManage = false)
        rule.setHappyContent { PluginInstallationScreen(PluginsState.Loaded(read), "i1", emptyList(), PluginActs(), false, { _, _ -> }, { _, _, _ -> }, { _, _ -> }, {}, {}) }
        rule.onNodeWithText("Needs setup").assertIsDisplayed()
        assertEquals(0, rule.onAllNodesWithText("SET UP").fetchSemanticsNodes().size)
        assertEquals(0, rule.onAllNodesWithText("Remove").fetchSemanticsNodes().size)
    }

    private val pipelines = Plugin(
        "pipelines", "pipelines", "Pipelines", "Typed graphs of steps.", "1.0.0", null, listOf(PluginTool("run_pipeline", "Starts a run.")),
        authRequired = false, authMethods = emptyList(), installability = Installability.Installable, multiInstance = false, feature = true,
    )
    private val pipelinesInstalled = PluginInstallation("pipelines", "pipelines", "Pipelines", 1, null, InstallationStatus.Active, null, null, true, feature = true)

    /** A feature plugin is every member's own: Install for someone who can't manage plugins, then what uninstalling does. */
    @Test
    fun aMemberInstallsAFeaturePlugin() {
        var installs = 0
        val snapshot = PluginsSnapshot(listOf(pipelines), emptyList(), canManage = false)
        rule.setHappyContent { PluginScreen(PluginsState.Loaded(snapshot), "pipelines", onBack = {}, onRetry = {}, onInstall = { installs++ }) }
        rule.node(PluginActionTags.INSTALL).assertIsDisplayed().performClick()
        assertEquals(1, installs)
        rule.node(PluginActionTags.FEATURE_NOTE).assertIsDisplayed()
        rule.onNodeWithText("keeps all its data", substring = true).assertIsDisplayed()
        assertEquals("no word about roles", 0, rule.onAllNodesWithText("Only people with permission to manage plugins can install and set them up.").fetchSemanticsNodes().size)
        val install = rule.node(PluginActionTags.INSTALL).bounds
        assertDp("the note 8 under the button", install.bottom + 8.dp, rule.node(PluginActionTags.FEATURE_NOTE).bounds.top)
    }

    /** Installed, it offers Uninstall alone: nothing to install again, set up, connect or name. */
    @Test
    fun anInstalledFeaturePluginOffersUninstall() {
        var uninstalls = 0
        val snapshot = PluginsSnapshot(listOf(pipelines), listOf(pipelinesInstalled), canManage = false)
        rule.setHappyContent { PluginScreen(PluginsState.Loaded(snapshot), "pipelines", onBack = {}, onRetry = {}, onUninstall = { uninstalls++ }) }
        rule.onAllNodesWithTag(PluginActionTags.INSTALL, useUnmergedTree = true).assertCountEquals(0)
        rule.onNodeWithText("Install again").assertDoesNotExist()
        rule.node(PluginActionTags.UNINSTALL).assertIsDisplayed().performClick()
        assertEquals(1, uninstalls)
        rule.onNodeWithText("Just you").assertExists()
    }

    /** With only feature plugins left to install, a member reads no note about roles under the list. */
    @Test
    fun theListSaysNothingOfRolesForFeaturePlugins() {
        rule.setHappyContent { PluginsScreen(PluginsState.Loaded(PluginsSnapshot(listOf(pipelines), emptyList(), canManage = false)), onOpen = {}, onRetry = {}, onBack = {}) }
        rule.node(PluginsTags.available("pipelines")).assertIsDisplayed()
        assertEquals(0, rule.onAllNodesWithText("Only people with permission to manage plugins can install and set them up.").fetchSemanticsNodes().size)
    }

    /** The server's word on which button, else the installations': one ready is Open, one waiting is Configure. */
    @Test
    fun theButtonFollowsTheServerElseTheInstallations() {
        val github = plugin("github", "GitHub")
        val waiting = PluginsSnapshot(listOf(github), listOf(installation("i1", "github", "GitHub", InstallationStatus.NeedsSetup)), true)
        assertEquals(PluginInstall(PluginInstall.State.NeedsSetup, "i1"), waiting.installOf(github))
        val ready = waiting.copy(installations = waiting.installations + installation("i2", "github", "GitHub", InstallationStatus.Active, ordinal = 2))
        assertEquals(PluginInstall(PluginInstall.State.Ready, "i2"), ready.installOf(github))
        val said = github.copy(install = PluginInstall(PluginInstall.State.NotInstalled, null))
        assertEquals(PluginInstall.State.NotInstalled, ready.installOf(said).state)
    }

    private val prometheus = PluginsState.Loaded(StoreFixtures.withPrometheus())
    private val saves = mutableListOf<Map<String, String>>()

    /** Prometheus's setup with its endpoint method picked, its fields starting from what [choices] says when it is drawn. */
    private fun endpointSetup(acts: PluginActs = PluginActs(), state: PluginsState = prometheus, choices: () -> SetupFields) {
        prometheusSetup(acts, state, choices)
        rule.node(PluginSetupTags.method("endpoint")).performClick()
        rule.waitForIdle()
    }

    private fun prometheusSetup(acts: PluginActs = PluginActs(), state: PluginsState = prometheus, choices: () -> SetupFields) = rule.setHappyContent {
        PluginSetupScreen(state, "prometheus", "i-prometheus", null, acts, false, {}, { m, v, _ -> savedWith += m?.id; saves += v }, {}, {}, {}, setup = choices())
    }

    private val savedWith = mutableListOf<String?>()
    private val endpointField get() = rule.node(PluginActionTags.field("secret_id"))
    private fun option(id: String) = rule.node(EndpointPickerTags.option(id))
    private fun text(words: String) = rule.onNodeWithText(words, useUnmergedTree = true)

    @Test
    fun anEndpointIsPickedFromAListAndItsIdSavedUnseen() {
        var reads = 0
        endpointSetup { SetupFields(EndpointsState.Loaded(StoreFixtures.endpoints), onRefresh = { reads++ }) }
        text("Choose an endpoint").assertExists()
        endpointField.performClick()
        rule.waitForIdle()
        assertEquals("opening reads the list again", 1, reads)
        for (words in listOf("prometheus.tunnel", "via Office · Online", "prometheus-lab.tunnel:9090", "via Lab · Offline", "*.example.com")) text(words).assertExists()
        rule.onAllNodesWithText("Direct", useUnmergedTree = true).assertCountEquals(1)
        for (words in listOf("Only yours, so the team can’t use it", "Covers several hosts, and this needs exactly one", "Its tunnel was removed")) text(words).assertExists()
        for (id in listOf("s-wide", "s-mine", "s-old")) option(id).assertIsNotEnabled()
        // An offline tunnel's route can be picked; connecting says it is offline.
        option("s-lab").assertIsEnabled()
        rule.onAllNodesWithTag(EndpointPickerTags.SEARCH, useUnmergedTree = true).assertCountEquals(0)
        option("s-office").performClick()
        rule.waitForIdle()
        rule.onAllNodesWithTag(EndpointPickerTags.SHEET, useUnmergedTree = true).assertCountEquals(0)
        text("Office Prometheus").assertExists()
        rule.onAllNodesWithText("s-office", substring = true, useUnmergedTree = true).assertCountEquals(0)
        rule.node(PluginSetupTags.SAVE).performClick()
        assertEquals(listOf(mapOf("secret_id" to "s-office")), saves)
    }

    /** What it is connected through comes picked, is nothing to save by itself, and goes along once something else is filled in. */
    @Test
    fun theEndpointItIsConnectedThroughComesPicked() {
        endpointSetup(state = PluginsState.Loaded(StoreFixtures.withPrometheus(InstallationStatus.Active))) {
            SetupFields(EndpointsState.Loaded(StoreFixtures.endpoints), CurrentSetup(mapOf("secret_id" to "s-office")), "endpoint")
        }
        text("Office Prometheus").assertExists()
        rule.onNodeWithText("Done").performClick()
        assertEquals(listOf(emptyMap<String, String>()), saves)
        rule.node(PluginActionTags.field("base_path")).performTextInput("/prometheus")
        rule.onNodeWithText("Save").performClick()
        assertEquals(mapOf("secret_id" to "s-office", "base_path" to "/prometheus"), saves.last())
    }

    @Test
    fun anOpenListFollowsTheServer() {
        var options by mutableStateOf(emptyList<com.slopus.happy.plugins.EndpointOption>())
        endpointSetup { SetupFields(EndpointsState.Loaded(options)) }
        endpointField.performClick()
        rule.waitForIdle()
        text("No endpoints yet").assertExists()
        rule.node(EndpointPickerTags.ADD).assertExists()
        // A route added elsewhere comes into the open list.
        options = StoreFixtures.endpoints
        rule.waitForIdle()
        rule.onAllNodesWithTag(EndpointPickerTags.EMPTY, useUnmergedTree = true).assertCountEquals(0)
        option("s-office").performClick()
        rule.waitForIdle()
        rule.node(PluginSetupTags.SAVE).assertIsEnabled()
        // Removed elsewhere, it is no longer picked and can't be sent.
        options = options.filter { it.secretId != "s-office" }
        rule.waitForIdle()
        text("Choose an endpoint").assertExists()
        rule.node(PluginActionTags.field("base_path")).performTextInput("/prometheus")
        rule.node(PluginSetupTags.SAVE).assertIsNotEnabled()
    }

    @Test
    fun aLongListIsSearchedByNameHostAndTunnel() {
        endpointSetup { SetupFields(EndpointsState.Loaded(StoreFixtures.manyEndpoints)) }
        endpointField.performClick()
        rule.waitForIdle()
        rule.node(EndpointPickerTags.SEARCH_FIELD).performTextInput("cluster 7")
        rule.waitForIdle()
        option("s-7").assertExists()
        rule.onAllNodesWithTag(EndpointPickerTags.option("s-office"), useUnmergedTree = true).assertCountEquals(0)
        rule.node(EndpointPickerTags.SEARCH_FIELD).performTextInput("zz")
        rule.waitForIdle()
        text("No endpoints match “cluster 7zz”.").assertExists()
    }

    @Test
    fun theEndpointFieldWaitsRetriesAndFallsBackToTyping() {
        var state by mutableStateOf<EndpointsState>(EndpointsState.Loading)
        var retries = 0
        endpointSetup { SetupFields(state, onRefresh = { retries++ }) }
        text("Loading endpoints…").assertExists()
        endpointField.assertIsNotEnabled()
        state = EndpointsState.Failed
        text("Endpoints couldn’t be loaded").assertExists()
        endpointField.performClick()
        assertEquals(1, retries)
        rule.onAllNodesWithTag(EndpointPickerTags.SHEET, useUnmergedTree = true).assertCountEquals(0)
        // A server without the list: the plain field, typed as before.
        state = EndpointsState.Unsupported
        endpointField.performTextInput(" prometheus.tunnel ")
        rule.node(PluginSetupTags.SAVE).performClick()
        assertEquals(listOf(mapOf("secret_id" to "prometheus.tunnel")), saves)
    }

    @Test
    fun aRefusedEndpointSaysWhyUntilAnotherIsPicked() {
        val acts = PluginActs()
        endpointSetup(acts) { SetupFields(EndpointsState.Loaded(StoreFixtures.endpoints), CurrentSetup(mapOf("secret_id" to "s-lab")), "endpoint") }
        acts.refusal = com.slopus.happy.plugins.PluginRefusal.Fields(mapOf("secret_id" to "This endpoint doesn't allow /api/v1."))
        rule.waitForIdle()
        rule.node(PluginActionTags.fieldError("secret_id")).assertTextEquals("This endpoint doesn't allow /api/v1.")
        assertEquals("This endpoint doesn't allow /api/v1.", endpointField.fetchSemanticsNode().config[androidx.compose.ui.semantics.SemanticsProperties.Error])
        endpointField.performClick()
        rule.waitForIdle()
        option("s-office").performClick()
        rule.waitForIdle()
        rule.onAllNodesWithTag(PluginActionTags.fieldError("secret_id"), useUnmergedTree = true).assertCountEquals(0)
    }

    @Test
    fun theInstallationsPagePicksAnEndpointToo() {
        val configured = mutableListOf<Map<String, String>>()
        rule.setHappyContent {
            PluginInstallationScreen(
                prometheus, "i-prometheus", emptyList(), PluginActs(), false, { _, _ -> }, { _, _, v -> configured += v }, { _, _ -> }, {}, {},
                setup = SetupFields(EndpointsState.Loaded(StoreFixtures.endpoints)),
            )
        }
        rule.node(PluginActionTags.method("endpoint")).performClick()
        rule.node(PluginActionTags.SAVE).assertIsNotEnabled()
        endpointField.performClick()
        rule.waitForIdle()
        option("s-cloud").performClick()
        rule.waitForIdle()
        rule.node(PluginActionTags.SAVE).performClick()
        assertEquals(listOf(mapOf("secret_id" to "s-cloud")), configured)
    }

    @Test
    fun theEndpointPickersSizes() {
        endpointSetup { SetupFields(EndpointsState.Loaded(StoreFixtures.endpoints)) }
        val box = endpointField.bounds
        assertDp("an empty field is a text field's 48", PluginSetupSpec.fieldHeight, box.bottom - box.top)
        assertDp("on the keylines", PHONE_WIDTH - 32, box.right - box.left)
        endpointField.performClick()
        rule.waitForIdle()
        val row = option("s-office").bounds
        assertTrue("a row is at least 64", row.bottom - row.top >= EndpointPickerSpec.optionMinHeight)
        assertDp("the whole width is the target", PHONE_WIDTH, row.right - row.left)
    }

    private val connected = PluginsState.Loaded(StoreFixtures.withPrometheus(InstallationStatus.Active))
    private fun setUp(texts: Map<String, String> = mapOf("base_path" to "/prometheus"), method: String = "endpoint") =
        SetupFields(EndpointsState.Loaded(StoreFixtures.endpoints), CurrentSetup(mapOf("secret_id" to "s-office"), texts), method)
    private val basePath get() = rule.node(PluginActionTags.field("base_path"))

    private fun pick(id: String) {
        endpointField.performClick()
        rule.waitForIdle()
        option(id).performClick()
        rule.waitForIdle()
    }

    /** Set up again, the form starts from what is saved, which is nothing to save until it changes. */
    @Test
    fun savedTextComesPrefilledAndIsNoEdit() {
        endpointSetup(state = connected) { setUp() }
        basePath.assertTextEquals("/prometheus")
        rule.onNodeWithText("Done").performClick()
        assertEquals(listOf(emptyMap<String, String>()), saves)
        // Typed and put back is no edit either.
        basePath.performTextReplacement("/other")
        rule.onNodeWithText("Save").assertExists()
        basePath.performTextReplacement("/prometheus")
        rule.onNodeWithText("Done").assertExists()
    }

    @Test
    fun changingTheEndpointAloneKeepsThePath() {
        endpointSetup(state = connected) { setUp() }
        pick("s-cloud")
        rule.onNodeWithText("Save").performClick()
        assertEquals(listOf(mapOf("secret_id" to "s-cloud", "base_path" to "/prometheus")), saves)
    }

    @Test
    fun aClearedPathIsSentEmpty() {
        endpointSetup(state = connected) { setUp() }
        basePath.performTextClearance()
        rule.onNodeWithText("Save").performClick()
        assertEquals(listOf(mapOf("secret_id" to "s-office", "base_path" to "")), saves)
    }

    /** A server that doesn't say, or a form of another method than the saved one: blank, and not sent. */
    @Test
    fun withoutSavedTextThePathStartsBlank() {
        var setup by mutableStateOf(setUp(texts = emptyMap()))
        endpointSetup(state = connected) { setup }
        rule.onAllNodesWithText("/prometheus", useUnmergedTree = true).assertCountEquals(0)
        pick("s-cloud")
        rule.onNodeWithText("Save").performClick()
        assertEquals(listOf(mapOf("secret_id" to "s-cloud")), saves)
        setup = setUp(method = "url")
        rule.waitForIdle()
        rule.onAllNodesWithText("/prometheus", useUnmergedTree = true).assertCountEquals(0)
    }

    /** Nothing is saved over what hasn't been read yet, and what comes in late leaves what the person did alone. */
    @Test
    fun savingWaitsForWhatIsSaved() {
        var setup by mutableStateOf(SetupFields(EndpointsState.Loaded(StoreFixtures.endpoints), current = null, method = "endpoint"))
        endpointSetup(state = connected) { setup }
        pick("s-cloud")
        rule.node(PluginSetupTags.SAVE).assertIsNotEnabled()
        setup = setUp()
        rule.waitForIdle()
        rule.node(PluginSetupTags.SAVE).performClick()
        assertEquals(listOf(mapOf("secret_id" to "s-cloud", "base_path" to "/prometheus")), saves)
    }

    @Test
    fun theInstallationsPageStartsFromWhatIsSavedToo() {
        val configured = mutableListOf<Map<String, String>>()
        rule.setHappyContent {
            PluginInstallationScreen(connected, "i-prometheus", emptyList(), PluginActs(), false, { _, _ -> }, { _, _, v -> configured += v }, { _, _ -> }, {}, {}, setup = setUp())
        }
        rule.node(PluginActionTags.method("endpoint")).performClick()
        basePath.assertTextEquals("/prometheus")
        basePath.performTextClearance()
        rule.node(PluginActionTags.SAVE).performClick()
        assertEquals(listOf(mapOf("secret_id" to "s-office", "base_path" to "")), configured)
    }

    /** A public or a private Prometheus: one card each, its own form and guide under them, and only the picked form is sent. */
    @Test
    fun publicAndPrivateAreTwoFormsThatShareNothing() {
        val acts = PluginActs()
        prometheusSetup(acts) { SetupFields(EndpointsState.Loaded(StoreFixtures.endpoints)) }
        for (words in listOf("Public HTTPS address", "Private network or saved endpoint", "Connect a public Prometheus")) text(words).assertExists()
        rule.node(PluginActionTags.field("url")).performScrollTo().performTextInput("http://prometheus.example.com")
        rule.node(PluginActionTags.field("token")).performScrollTo().performTextInput("t0ken")
        acts.refusal = com.slopus.happy.plugins.PluginRefusal.Fields(mapOf("url" to "Enter an https:// address."))
        rule.waitForIdle()
        rule.node(PluginActionTags.fieldError("url")).assertExists()

        rule.node(PluginSetupTags.method("endpoint")).performScrollTo().performClick()
        rule.waitForIdle()
        for (gone in listOf("url", "token", "username", "password")) rule.onAllNodesWithTag(PluginActionTags.field(gone), useUnmergedTree = true).assertCountEquals(0)
        text("Connect through a Happy tunnel").assertExists()
        rule.onNodeWithText("Done").assertExists()
        pick("s-office")
        rule.onNodeWithText("Save").performClick()
        assertEquals(listOf<String?>("endpoint"), savedWith)
        assertEquals(listOf(mapOf("secret_id" to "s-office")), saves)

        // Back: what was typed is still there, what was said of it is not.
        rule.node(PluginSetupTags.method("url")).performScrollTo().performClick()
        rule.waitForIdle()
        rule.onAllNodesWithTag(PluginActionTags.fieldError("url"), useUnmergedTree = true).assertCountEquals(0)
        rule.node(PluginActionTags.field("url")).assertTextEquals("http://prometheus.example.com")
        rule.onNodeWithText("Save").performClick()
        assertEquals("url", savedWith.last())
        assertEquals(mapOf("url" to "http://prometheus.example.com", "token" to "t0ken"), saves.last())
    }

    /** Two methods with a field of the same key: what is typed, or saved, in one never shows in the other. */
    @Test
    fun aFieldTwoMethodsShareKeepsToItsOwn() {
        fun method(id: String) = com.slopus.happy.plugins.PluginAuthMethod.Fields(
            id, "Method $id", listOf(com.slopus.happy.plugins.PluginField("host", "Host", "", required = true, secret = false, multiline = false)),
        )
        val shared = StoreFixtures.withPrometheus(InstallationStatus.Active).let { snapshot ->
            snapshot.copy(
                plugins = snapshot.plugins.map { if (it.key == "prometheus") it.copy(authMethods = listOf(method("a"), method("b"))) else it },
                installations = snapshot.installations.map { if (it.id == "i-prometheus") it.copy(authMethod = "a") else it },
            )
        }
        prometheusSetup(state = PluginsState.Loaded(shared)) { SetupFields(EndpointsState.Unsupported, CurrentSetup(texts = mapOf("host" to "saved")), "a") }
        val host = { rule.node(PluginActionTags.field("host")) }
        host().assertTextEquals("saved")
        host().performTextReplacement("typed")
        rule.node(PluginSetupTags.method("b")).performClick()
        rule.waitForIdle()
        rule.onAllNodesWithText("typed").assertCountEquals(0)
        rule.onAllNodesWithText("saved").assertCountEquals(0)
        rule.onNodeWithText("Done").assertExists()
        rule.node(PluginSetupTags.method("a")).performClick()
        rule.waitForIdle()
        host().assertTextEquals("typed")
    }

    /** An offline tunnel (`502 provider_unavailable`) is about the whole form: said over its fields, all that was entered kept, until it is tried or changed. */
    @Test
    fun anOfflineTunnelIsSaidInTheFormWhichKeepsWhatWasEntered() {
        val acts = PluginActs()
        prometheusSetup(acts) { SetupFields(EndpointsState.Loaded(StoreFixtures.endpoints)) }
        rule.node(PluginSetupTags.method("endpoint")).performClick()
        rule.waitForIdle()
        pick("s-lab")
        basePath.performTextInput("/prometheus")
        fun refuse() {
            kotlinx.coroutines.runBlocking {
                acts.run(PluginActionTags.SAVE) { throw com.slopus.happy.plugins.PluginsException(com.slopus.happy.plugins.PluginRefusal.Said("The tunnel Lab is offline.")) }
            }
            rule.waitForIdle()
        }
        refuse()
        rule.node(PluginSetupTags.PROBLEM).assertIsDisplayed()
        text("The tunnel Lab is offline.").assertIsDisplayed()
        rule.onAllNodesWithTag(PluginActionTags.fieldError("secret_id"), useUnmergedTree = true).assertCountEquals(0)
        rule.onAllNodesWithText("OK").assertCountEquals(0)
        text("Lab Prometheus").assertExists()
        basePath.assertTextEquals("/prometheus")
        rule.node(PluginSetupTags.SAVE).assertIsEnabled().performClick()
        assertEquals(listOf(mapOf("secret_id" to "s-lab", "base_path" to "/prometheus")), saves)
        // Another endpoint, or the other form, and it is gone.
        pick("s-office")
        rule.onAllNodesWithTag(PluginSetupTags.PROBLEM, useUnmergedTree = true).assertCountEquals(0)
        refuse()
        rule.node(PluginSetupTags.method("url")).performScrollTo().performClick()
        rule.waitForIdle()
        rule.onAllNodesWithTag(PluginSetupTags.PROBLEM, useUnmergedTree = true).assertCountEquals(0)
    }
}
