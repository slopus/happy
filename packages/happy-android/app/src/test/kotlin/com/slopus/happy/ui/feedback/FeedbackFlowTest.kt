package com.slopus.happy.ui.feedback

import android.content.Context
import androidx.activity.ComponentActivity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.dp
import androidx.navigation.NavHostController
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.AppGraph
import com.slopus.happy.accounts.AccountStore
import com.slopus.happy.auth.ExpoSecureStore
import com.slopus.happy.config.ServerConfig
import com.slopus.happy.connection.AgentConnectionCredentials
import com.slopus.happy.connection.AgentConnections
import com.slopus.happy.connection.CloudAccount
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.OAuthCredential
import com.slopus.happy.feedback.FeedbackAnswer
import com.slopus.happy.feedback.FeedbackReport
import com.slopus.happy.testing.FakeHappyServer
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.HappyApp
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.SettingsRoute
import com.slopus.happy.ui.assertBox
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.connection.AgentDrawerTags
import com.slopus.happy.ui.connection.AgentHomeTags
import com.slopus.happy.ui.connection.offlineTransport
import com.slopus.happy.ui.conversation.ConversationDetailsRoute
import com.slopus.happy.ui.conversation.ConversationRoute
import com.slopus.happy.ui.conversation.ConversationScreenTags
import com.slopus.happy.ui.isOnActivePage
import com.slopus.happy.ui.messaging.ChannelRoute
import com.slopus.happy.ui.node
import com.slopus.happy.ui.settings.SettingsTags
import com.slopus.happy.ui.start.StartTags
import com.slopus.happy.ui.tablet.MainPanelTags
import com.slopus.happy.ui.tablet.SidebarTags
import com.slopus.happy.ui.vaults.VaultFileRoute
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList

private const val INSTANCE = "tz4a98xxat96iws9zmbrgj3a"

/**
 * Feedback through the whole app in every mode, from each place it opens
 * from, to the report the intake gets. Nothing the app is connected to ever
 * answers here: a report goes all the same.
 */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class FeedbackFlowTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val keys = SoftwareKeys()
    private val agent = "agent-connection-1"
    private val sent = CopyOnWriteArrayList<FeedbackReport>()
    private var cli: FakeHappyServer? = null
    private lateinit var graph: AppGraph
    private lateinit var nav: NavHostController

    @Before
    fun setUp() {
        val names = listOf(ExpoSecureStore.PREFS_NAME, AccountStore.PREFS_NAME, AccountStore.CREDENTIALS_PREFS_NAME, ServerConfig.PREFS_NAME, AgentConnections.REGISTRY_PREFS, AgentConnections.SECRETS_PREFS)
        for (name in names) context.getSharedPreferences(name, Context.MODE_PRIVATE).edit().clear().commit()
        File(context.noBackupFilesDir, "feedback-draft").delete()
    }

    @After
    fun tearDown() {
        cli?.close()
    }

    private fun graph(server: String = "http://127.0.0.1:9") {
        graph = AppGraph(
            context, "android/test", server, keys, databaseName = null, agentTransport = { offlineTransport },
            feedbackPost = { report -> sent += report; FeedbackAnswer(204) },
        ).also { it.setForeground(true) }
    }

    /** One agent connection kept from before; [server] is a team server's or Happy Cloud's origin, null for a paired computer. */
    private fun connected(server: String? = null) {
        val secrets = ExpoSecureStore(context.getSharedPreferences(AgentConnections.SECRETS_PREFS, Context.MODE_PRIVATE), keys, keychainService = AgentConnections.KEYCHAIN_SERVICE)
        val credentials = if (server == null) AgentConnectionCredentials("127.0.0.1", 9, "dv1", "token") else AgentConnectionCredentials(
            server.removePrefix("https://"), 443, "", "", publicUrl = server,
            oauth = OAuthCredential("happy-accounts", CloudAccount.CLIENT_ID, "${HappyCloud.api!!.value}/token", "refresh", "$server/", "sam"),
        )
        secrets.setItem(agent, Json.encodeToString(AgentConnectionCredentials.serializer(), credentials))
        val origin = server?.let { ""","server":"$it","userId":"sam"""" }.orEmpty()
        context.getSharedPreferences(AgentConnections.REGISTRY_PREFS, Context.MODE_PRIVATE).edit()
            .putString("accounts", """[{"id":"$agent","name":"Studio","addedAt":1,"instanceId":"$INSTANCE","daemonVersion":"0.4.87"$origin}]""").commit()
        graph()
        graph.open(agent)
    }

    private fun launch(tag: String) {
        rule.setContent { HappyApp(graph, onNavigationReady = { nav = it }) }
        rule.waitUntilAtLeastOneExists(hasTestTag(tag), 10_000)
    }

    private fun tap(tag: String) {
        rule.waitUntil(10_000) { rule.onAllNodes(hasTestTag(tag) and isOnActivePage, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        rule.node(tag).performClick()
    }

    private fun go(route: Any) {
        rule.runOnUiThread { nav.navigate(route) }
        rule.waitForIdle()
    }

    /** Writes and sends over what is open, with the form saying [alongs]; the report that went. */
    private fun report(alongs: String): FeedbackReport {
        rule.waitUntilAtLeastOneExists(hasTestTag(FeedbackTags.FIELD), 10_000)
        rule.node(FeedbackTags.SENT_ALONG).assertTextEquals("Sent along: Happy ${com.slopus.happy.BuildConfig.VERSION_NAME} · Android ${android.os.Build.VERSION.RELEASE}$alongs")
        rule.node(FeedbackTags.FIELD).performTextInput("It broke")
        val before = sent.size
        rule.node(FeedbackTags.SEND).performScrollTo().performClick()
        rule.waitUntil(10_000) { sent.size > before }
        rule.waitUntilAtLeastOneExists(hasTestTag(FeedbackTags.ANOTHER), 10_000)
        return sent.last().also {
            assertEquals("It broke", it.text)
            assertEquals("android", it.client)
        }
    }

    /** Taps the scrim over the page, as Material names it. */
    private fun dismiss() = rule.onNodeWithContentDescription("Close sheet").performSemanticsAction(SemanticsActions.OnClick)

    private fun openDrawer() = tap(MainPanelTags.DRAWER)

    private val closed = ". Nothing from your chats is sent."

    @Test
    fun aPairedAgentsDrawerOpensItOverHomeWithNoPlace() {
        connected()
        launch(AgentHomeTags.BAR)
        openDrawer()
        rule.waitUntilAtLeastOneExists(hasTestTag(AgentDrawerTags.FEEDBACK), 5_000)
        assertTrue("over Settings", rule.node(AgentDrawerTags.FEEDBACK).bounds.bottom <= rule.node(AgentDrawerTags.SETTINGS).bounds.top + 0.5.dp)
        tap(AgentDrawerTags.FEEDBACK)
        val report = report(" · Happy Agent 0.4.87$closed")
        assertEquals("0.4.87", report.agentVersion)
        assertNull(report.sentFrom)
    }

    @Test
    fun aPairedAgentsChatOpensItFromItsDetailsWithTheLinkAlone() {
        connected()
        launch(AgentHomeTags.BAR)
        go(ConversationDetailsRoute(agent, "a1"))
        rule.waitUntil(10_000) { rule.onAllNodes(hasTestTag(FeedbackTags.ROW) and isOnActivePage, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        rule.node(FeedbackTags.ROW).performScrollTo().performClick()
        val report = report(" · Happy Agent 0.4.87, and a link to the current chat. Its messages are not sent.")
        assertEquals(FeedbackReport.SentFrom(null, null, "happy://agents/a1"), report.sentFrom)
    }

    @Test
    fun onHappyCloudSettingsOpensItWithTheServer() {
        connected("https://acme.happy-clusters.com")
        launch(AgentHomeTags.BAR)
        go(SettingsRoute())
        rule.waitUntil(10_000) { rule.onAllNodes(hasTestTag(SettingsTags.FEEDBACK), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        rule.node(SettingsTags.FEEDBACK).performScrollTo().performClick()
        val report = report(" · Happy Agent 0.4.87 · Happy Cloud @acme, and a link to the current page. Its contents are not sent.")
        assertEquals(FeedbackReport.SentFrom("acme", INSTANCE, "happy://settings/general"), report.sentFrom)
        assertEquals("0.4.87", report.agentVersion)
    }

    @Test
    fun aTeamServersPagesNameNeitherItNorTheirFiles() {
        connected("https://agent.example.com")
        launch(AgentHomeTags.BAR)
        val named = listOf(
            ChannelRoute(agent, "c1") to "happy://surfaces/c1",
            VaultFileRoute(agent, "v1", "i1", name = "Payroll.pdf") to "happy://surfaces/v1",
            ConversationRoute(agent, "a1") to "happy://agents/a1",
            com.slopus.happy.ui.connection.MemberProfileRoute(agent, "u1") to null,
        )
        for ((route, link) in named) {
            go(route)
            val context = rule.runOnUiThread<com.slopus.happy.feedback.FeedbackContext> { feedbackContext(graph.agentConnections.accounts.value.single(), nav.currentBackStackEntry) }
            assertEquals("$route", link, context.place?.link)
            assertNull(context.place?.serverName)
            assertNull(context.place?.serverId)
        }
    }

    @Test
    fun happyCliSendsNoAgentAndNoPlace() {
        cli = FakeHappyServer().start().also { graph(it.url) }
        runBlocking { graph.auth.createAccount() }
        launch(MainPanelTags.DRAWER)
        openDrawer()
        tap(AgentDrawerTags.FEEDBACK)
        val report = report(closed)
        assertNull(report.agentVersion)
        assertNull(report.sentFrom)
    }

    @Test
    fun signedOutTheMenuOpensIt() {
        graph()
        launch(StartTags.CONTINUE)
        rule.onNodeWithContentDescription("More").performClick()
        rule.onNodeWithText("Send feedback").performClick()
        val report = report(closed)
        assertNull(report.agentVersion)
        assertNull(report.sentFrom)
    }

    /** Closed and opened from another place, the draft is there; a thank-you seen is over. */
    @Test
    fun closingKeepsTheDraft() {
        connected()
        launch(AgentHomeTags.BAR)
        openDrawer()
        tap(AgentDrawerTags.FEEDBACK)
        rule.waitUntilAtLeastOneExists(hasTestTag(FeedbackTags.FIELD), 10_000)
        rule.node(FeedbackTags.FIELD).performTextInput("Half a thought")
        rule.waitForIdle()
        dismiss()
        rule.waitUntilDoesNotExist(hasTestTag(FeedbackTags.FIELD), 10_000)
        go(SettingsRoute())
        rule.node(SettingsTags.FEEDBACK).performScrollTo().performClick()
        rule.waitUntilAtLeastOneExists(hasTestTag(FeedbackTags.FIELD), 10_000)
        rule.node(FeedbackTags.FIELD).assertTextEquals("Half a thought")
        assertEquals("nothing was sent", 0, sent.size)
    }

    @Test
    @Config(qualifiers = "w1280dp-h800dp-xhdpi")
    fun onATabletTheSidebarAndTheChatsHeaderOpenIt() {
        connected("https://acme.happy-clusters.com")
        launch(AgentHomeTags.BAR)
        assertBox("beside settings in its capsule", rule.node(SidebarTags.FEEDBACK).bounds, 64.dp, rule.node(SidebarTags.SETTINGS).bounds.top, 48.dp, 48.dp)
        rule.node(SidebarTags.FEEDBACK).assertContentDescriptionEquals("Send feedback")
        go(ConversationRoute(agent, "a1"))
        rule.waitUntilAtLeastOneExists(hasTestTag(ConversationScreenTags.SCREEN), 10_000)
        // The sidebar names what the main panel shows.
        tap(SidebarTags.FEEDBACK)
        assertEquals("happy://agents/a1", report(" · Happy Agent 0.4.87 · Happy Cloud @acme, and a link to the current chat. Its messages are not sent.").sentFrom!!.link)
        dismiss()
        rule.waitUntilDoesNotExist(hasTestTag(FeedbackTags.ANOTHER), 10_000)
        tap(FeedbackTags.HEADER)
        rule.waitUntilAtLeastOneExists(hasTestTag(FeedbackTags.FIELD), 10_000)
        rule.node(FeedbackTags.FIELD).assertTextEquals("")
    }

    /** On a phone it would crowd the title. */
    @Test
    fun aPhonesChatHeaderHasNoMegaphone() {
        connected()
        launch(AgentHomeTags.BAR)
        go(ConversationRoute(agent, "a1"))
        rule.waitUntilAtLeastOneExists(hasTestTag(ConversationScreenTags.SCREEN), 10_000)
        assertEquals(0, rule.onAllNodes(hasTestTag(FeedbackTags.HEADER), useUnmergedTree = true).fetchSemanticsNodes().size)
    }
}
