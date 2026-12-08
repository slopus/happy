package com.slopus.happy.ui.connection

import android.graphics.Bitmap
import android.content.Context
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.unit.dp
import androidx.navigation.NavHostController
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.AppGraph
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentLinkStatus
import com.slopus.happy.analytics.AnalyticsEvent
import com.slopus.happy.connection.AgentConnection
import com.slopus.happy.connection.AgentConnections
import com.slopus.happy.connection.CloudName
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.ServerAccess
import com.slopus.happy.testing.FakeHappyServer
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.HappyApp
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.home.AccountMenuEntry
import com.slopus.happy.ui.home.LocalHomeAnnouncements
import com.slopus.happy.ui.home.waitlistAnnouncement
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.start.LiquidMetalTags
import com.slopus.happy.ui.start.StartTags
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** Home and the two states of the waitlist-to-profile transition, using the shipping Compose screens. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CloudAdmissionShots {
    @get:Rule val rule = createComposeRule()
    private val title = "@acme Happy Cloud server is ready for you!"

    private fun save(name: String) {
        val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File) ?: return
        dir.mkdirs()
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @OptIn(ExperimentalTestApi::class)
    @Test fun admitNoticeIsInlineAndDismissesIndependentlyOfItsAction() {
        var visible by mutableStateOf(true)
        var handle by mutableStateOf("@acme")
        var opens = 0
        val events = mutableListOf<AnalyticsEvent>()
        rule.setHappyContent {
            val notice = waitlistAnnouncement("acme", handle, open = { opens++ }, dismiss = { visible = false }, record = { events += it })
            CompositionLocalProvider(LocalHomeAnnouncements provides listOf(notice).filter { visible }) {
                AgentHomeScreen(
                    "Studio", AgentFeed.derive(AgentHomeLayoutTest.catalog(AgentHomeLayoutTest.sample)),
                    AgentLinkStatus.Connected, AccountMenu(listOf(AccountMenuEntry("studio", "Studio", agent = true, active = true))),
                    AgentHomeActions({}, {}, {}, {}, {}, {}),
                )
            }
        }
        val body = "You're off the waitlist. Tap to finish setting it up."
        rule.onNodeWithText(title).assertIsDisplayed()
        rule.waitUntil(5_000) { events == listOf(AnalyticsEvent.CloudWaitlistNoticeShown) }
        val card = rule.node("home.announcement.acme").bounds
        val mark = rule.onNode(hasTestTag(LiquidMetalTags.SHADER) or hasTestTag(LiquidMetalTags.FALLBACK), useUnmergedTree = true).bounds
        assertEquals(AgentHomeSpec.mark * 2, mark.right - mark.left)
        assertEquals(AgentHomeSpec.mark * 2, mark.bottom - mark.top)
        assertTrue(mark.right < rule.onNodeWithText(title, useUnmergedTree = true).bounds.left)
        val firstRow = rule.onNodeWithText("Artifacts")
        val withNotice = firstRow.bounds.top
        assertTrue(withNotice >= card.bottom)
        val dismiss = rule.onNodeWithContentDescription("Dismiss")
        val bounds = dismiss.bounds
        assertTrue(bounds.right - bounds.left >= 48.dp && bounds.bottom - bounds.top >= 48.dp)
        save("01-home-admission-notice")
        // A recomposition with the same local key isn't another impression.
        rule.runOnIdle { handle = "@changed" }
        rule.onNodeWithText(title.replace("@acme", "@changed")).assertIsDisplayed()
        rule.runOnIdle { assertEquals(listOf(AnalyticsEvent.CloudWaitlistNoticeShown), events) }
        // Removing the cards and coming back to Home makes a new showing.
        rule.runOnIdle { visible = false }
        rule.onNodeWithText(body).assertDoesNotExist()
        rule.runOnIdle { handle = "@acme"; visible = true }
        rule.onNodeWithText(title).assertIsDisplayed()
        rule.waitUntil(5_000) { events.size == 2 }
        rule.onNodeWithText(body).performClick()
        rule.runOnIdle { assertEquals(AnalyticsEvent.CloudWaitlistNoticeOpened, events.last()) }
        dismiss.performClick()
        rule.onNodeWithText(title).assertDoesNotExist()
        assertTrue(firstRow.bounds.top < withNotice)
        rule.runOnIdle {
            assertEquals(1, opens)
            assertEquals(listOf(
                AnalyticsEvent.CloudWaitlistNoticeShown, AnalyticsEvent.CloudWaitlistNoticeShown,
                AnalyticsEvent.CloudWaitlistNoticeOpened, AnalyticsEvent.CloudWaitlistNoticeDismissed,
            ), events)
            assertTrue(events.all { it.properties.isEmpty() })
        }
    }

    @Test fun aVisibleWaitlistContinuesToProfileAfterAdmission() {
        // The fake server in TeamServerTest covers the actual wire transition. Here the
        // polling effect supplies the updated answer and the next screen is rendered.
        var admitted by mutableStateOf(false)
        var replyActive = false
        rule.setHappyContent {
            if (!admitted) {
                PollWhileShown { if (replyActive) admitted = true }
                CloudWaitlistScreen(
                    CloudWaitlist.Joined, "alex@example.com", "acme", CloudName.Available, false, {},
                    joining = false, failed = false, {}, {}, {}, {}, {}, connected = true,
                )
            } else {
                CloudProfileScreen("@acme", "acme", "Alex", photo = null, saving = false, failed = false,
                    onChoosePhoto = {}, onSubmit = {}, onBack = {})
            }
        }
        rule.onNodeWithText("You’re on the waitlist!").assertIsDisplayed()
        rule.mainClock.advanceTimeBy(4_000)
        save("02-joined-waitlist")
        rule.runOnIdle { replyActive = true }
        rule.mainClock.advanceTimeBy(ServerAccessSpec.POLL_MILLIS)
        rule.onNodeWithText("Create your profile").assertIsDisplayed()
        save("03-profile-after-admission")
    }

    @OptIn(ExperimentalTestApi::class)
    @Test @Config(qualifiers = "w1280dp-h800dp-xhdpi")
    fun theNoticeStaysOffStartAndOffTheTabletSidebarWhileTheWaitlistIsOpen() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val registry = context.getSharedPreferences(AgentConnections.REGISTRY_PREFS, Context.MODE_PRIVATE)
        val base = checkNotNull(HappyCloud.base)
        registry.edit().putString("accounts", Json.encodeToString(listOf(
            AgentConnection("acme", "Acme", addedAt = 1, server = "https://acme.$base", waitlistNotice = true),
            AgentConnection("beta", "Beta", addedAt = 2, server = "https://beta.$base", access = ServerAccess.Waitlisted),
        ))).commit()
        val server = FakeHappyServer().start()
        val graph = AppGraph(context, clientId = "android/test", defaultServerUrl = server.url, secureStoreKeys = SoftwareKeys(), databaseName = null)
        try {
            lateinit var nav: NavHostController
            rule.setContent { HappyApp(graph, onNavigationReady = { nav = it }) }
            rule.node(StartTags.CONTENT).assertIsDisplayed()
            rule.onNodeWithText(title, useUnmergedTree = true).assertDoesNotExist()

            runBlocking { graph.auth.createAccount() }
            rule.waitUntilAtLeastOneExists(hasText(title), 5_000)
            rule.onNodeWithText(title).assertIsDisplayed()

            rule.runOnIdle { nav.navigate(CloudWaitlistRoute("beta", closes = true)) }
            rule.waitUntilAtLeastOneExists(hasTestTag(CloudWaitlistTags.CLOSE), 5_000)
            rule.node(CloudWaitlistTags.CLOSE).assertIsDisplayed()
            rule.onNodeWithText(title, useUnmergedTree = true).assertDoesNotExist()

            rule.node(CloudWaitlistTags.CLOSE).performClick()
            rule.waitUntilAtLeastOneExists(hasText(title), 5_000)
            rule.onNodeWithText(title).assertIsDisplayed()
        } finally {
            graph.close()
            server.close()
            registry.edit().clear().commit()
        }
    }
}
