package com.slopus.happy.ui.links

import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentFeedSection
import com.slopus.happy.agent.AgentLinkStatus
import com.slopus.happy.agent.ConversationKind
import com.slopus.happy.agent.VaultList
import com.slopus.happy.browser.BrowserProblem
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.ToolUse
import com.slopus.happy.links.ComputerRefusal
import com.slopus.happy.links.PlaceLink
import com.slopus.happy.links.ShownLink
import com.slopus.happy.sidebar.SidebarFixtureServer
import com.slopus.happy.sidebar.SidebarLayoutStore
import com.slopus.happy.sidebar.SidebarLink
import com.slopus.happy.sidebar.SidebarSpace
import com.slopus.happy.sidebar.SidebarWidget
import com.slopus.happy.sidebar.SidebarWidgetKind
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.browser.BrowserFailurePage
import com.slopus.happy.ui.chat.MessageCallbacks
import com.slopus.happy.ui.chat.userMessageBubblePalette
import com.slopus.happy.ui.connection.AgentHomeActions
import com.slopus.happy.ui.connection.AgentHomeScreen
import com.slopus.happy.ui.connection.HomeLayoutBlocks
import com.slopus.happy.ui.connection.LocalTeamPageOpener
import com.slopus.happy.ui.connection.rememberHomeLayout
import com.slopus.happy.ui.connection.sidebarEntryRows
import com.slopus.happy.ui.connection.sidebarLinkRows
import com.slopus.happy.ui.conversation.ConversationRowActions
import com.slopus.happy.ui.conversation.ConversationRowView
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.home.AccountMenuEntry
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * Links to a computer's localhost as they are drawn: the card in a chat, the
 * sidebar's item and why one didn't open. Written as pictures too when
 * HAPPY_SHOTS_DIR is set.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class LinksLayoutTest {
    @get:Rule val rule = createComposeRule()

    private val page = PlaceLink.Computer("c1", "http://localhost:5173/")

    private fun shot(name: String) {
        val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File) ?: return
        dir.mkdirs()
        rule.waitForIdle()
        File(dir, "$name.png").outputStream().use { rule.onRoot().captureToImage().asAndroidBitmap().compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test fun aShownLinkIsACardThatSaysWhereItOpens() {
        val opened = ArrayList<ShownLink>()
        val shown = ShownLink("Settings page", page, "core")
        rule.setHappyContent {
            Column(Modifier.fillMaxSize()) {
                val actions = ConversationRowActions(MessageCallbacks(), onRetryFailure = {}, loadMedia = { ByteArray(0) }, onOpenLink = { opened += it })
                for (row in listOf(
                    ConversationRow.Text("m:0", "The settings page is running. Open it here:", emptyList()),
                    ConversationRow.Tool("m:1", "call", ToolUse("show_link", "completed", link = shown)),
                )) ConversationRowView(row, userMessageBubblePalette(null, false), actions)
            }
        }
        shot("android-chat-chip")
        val card = rule.node(LinkTags.CARD)
        assertDp("left", 16, card.bounds.left)
        assertDp("width", 379, card.bounds.width)
        assertDp("height", 64, card.bounds.height)
        rule.onNodeWithText("On core · localhost:5173", useUnmergedTree = true).assertExists()
        assertEquals("only on a tap", emptyList<ShownLink>(), opened)
        card.assertIsEnabled().performClick()
        assertEquals(listOf(shown), opened)
    }

    @Test fun aLinkThatOpensNothingHereIsDrawnAndSaysSo() {
        rule.setHappyContent { LinkCard(ShownLink("Later", PlaceLink.Unknown, null), { error("opens nothing") }) }
        rule.node(LinkTags.CARD).assertIsNotEnabled()
        rule.onNodeWithText("Can’t be opened here", useUnmergedTree = true).assertExists()
    }

    @Test fun aSidebarLinkSaysItsComputerAndMovesAsAnyItem() {
        val server = SidebarFixtureServer(emptyList()).apply {
            seed(listOf(SidebarSpace("home", "Home", listOf(SidebarWidget("w", SidebarWidgetKind.List, listOf("link:l1", "task:t1"))), listOf("link:l2", "task:t2"))))
        }
        val feed = AgentFeed(
            loaded = true,
            rows = listOf(
                AgentFeedRow.Section(AgentFeedSection.Tasks),
                AgentFeedRow.Conversation("a-t1", "Fix the login redirect", ConversationKind.Task, 0, taskId = "t1", seed = "t1"),
                AgentFeedRow.Conversation("a-t2", "Ship the settings page", ConversationKind.Task, 0, taskId = "t2", seed = "t2"),
            ),
        )
        val links = sidebarLinkRows(listOf(SidebarLink("l1", "Settings page", page), SidebarLink("l2", "Grafana", PlaceLink.Computer("gone", "http://localhost:3000/"))), mapOf("c1" to "core"))
        val opened = ArrayList<AgentFeedRow>()
        rule.setHappyContent {
            val here = rememberCoroutineScope()
            val store = remember { SidebarLayoutStore(server::call, server.events, here) }
            LaunchedEffect(store) { store.follow() }
            val list = rememberLazyListState()
            val blocks = remember { HomeLayoutBlocks.of(feed, entries = sidebarEntryRows(links.keys, emptyMap(), VaultList(), { null }, feed, links)) }
            CompositionLocalProvider(LocalTeamPageOpener provides { opened += it }) {
                AgentHomeScreen(
                    "Acme", feed, AgentLinkStatus.Connected, AccountMenu(listOf(AccountMenuEntry("cloud", "Acme", agent = true, active = true))),
                    AgentHomeActions({}, {}, {}, {}, {}, {}, onOpenTeamPage = { opened += it }),
                    listState = list, layout = rememberHomeLayout(store, true, list, blocks, separates = true),
                )
            }
        }
        rule.waitForIdle()
        shot("android-sidebar-item")
        rule.onNodeWithText("On core · localhost:5173", useUnmergedTree = true).assertExists()
        rule.onNodeWithText("Can’t be opened here", useUnmergedTree = true).assertExists()
        rule.onNodeWithText("Grafana").performClick()
        assertEquals("on a computer the person can't see", emptyList<AgentFeedRow>(), opened)
        rule.onNodeWithText("Settings page").performClick()
        assertEquals(listOf<AgentFeedRow>(AgentFeedRow.Link("l1", "Settings page", page, "core")), opened)
        rule.onNodeWithText("Settings page").performTouchInput { longClick() }
        rule.waitForIdle()
        rule.onNodeWithText("Unpin").assertExists()
    }

    @Test fun aRefusalSaysWhatToDo() {
        rule.setHappyContent { BrowserFailurePage(BrowserProblem.Computer(ComputerRefusal.NoAgent), "Acme", "localhost:5173", {}, Modifier.fillMaxSize()) }
        shot("android-refusal")
        rule.onNodeWithText("Try Again", ignoreCase = true).assertExists()
    }
}
