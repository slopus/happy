package com.slopus.happy.ui.connection

import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.remember
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentFeedSection
import com.slopus.happy.agent.AgentLinkStatus
import com.slopus.happy.agent.ConversationKind
import com.slopus.happy.sidebar.SidebarFixtureServer
import com.slopus.happy.sidebar.SidebarFolder
import com.slopus.happy.sidebar.SidebarLayoutStore
import com.slopus.happy.sidebar.SidebarSpace
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.home.AccountMenuEntry
import com.slopus.happy.ui.home.CardSwipeSpec
import com.slopus.happy.ui.home.FlatRowTags
import com.slopus.happy.ui.messaging.MessagingRowActions
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Home drawn from the new sidebar's layout (docs/sidebar-layout.md), as iOS's
 * arranged home: a swipe takes an entry out of the sidebar and nothing else,
 * so a task is never left nor a chat archived from it.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class SidebarSwipeTest {
    @get:Rule val rule = createComposeRule()

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
    private val server = SidebarFixtureServer(listOf("bot:b1", "bot:b2", "task:t1", "task:t2", "task:t3"))
    private val store = SidebarLayoutStore(server::call, server.events, scope, kept = { null }, keep = {})
    private val accounts = AccountMenu(listOf(AccountMenuEntry("agent-connection-1", "Studio", agent = true, active = true)))

    @After fun stop() = scope.cancel()

    @Test
    fun aSwipeTakesAnEntryOutOfTheSidebarAndLeavesOrArchivesNothing() {
        scope.launch { store.follow() }
        val acted = mutableListOf<String>()
        val actions = AgentHomeActions(
            onOpenConversation = {}, onCompose = {}, onSettings = {}, onSettingsRow = {}, onSwitchAccount = {}, onAdd = {},
            onArchive = { row -> acted += row.agentId },
        )
        val feed = AgentFeed.derive(AgentHomeLayoutTest.catalog(AgentHomeLayoutTest.sample))
        rule.setHappyContent {
            val list = rememberLazyListState()
            val layout = rememberHomeLayout(store, true, list, remember { HomeLayoutBlocks.of(feed) })
            AgentHomeScreen("Studio", feed, AgentLinkStatus.Connected, accounts, actions, listState = list, layout = layout)
        }
        rule.waitUntil(5_000) { server.reads > 0 }
        rule.waitForIdle()

        val task = AgentHomeTags.row("agent-at2")
        rule.onNode(hasTestTag(AgentHomeTags.LIST)).performScrollToNode(hasTestTag(task))
        rule.node(task).performTouchInput {
            val start = right - (AgentHomeSpec.cardInset * 2).toPx()
            swipeLeft(startX = start, endX = start - (CardSwipeSpec.action * 0.9f).toPx(), durationMillis = 600)
        }
        rule.waitForIdle()
        val inRow = hasAnyAncestor(hasTestTag(task))
        rule.onNode(hasContentDescription("Remove from sidebar") and inRow, useUnmergedTree = true).assertExists()
        rule.onAllNodes(hasContentDescription("Leave task") and inRow, useUnmergedTree = true).assertCountEquals(0)

        rule.onNode(hasTestTag(FlatRowTags.ARCHIVE_ACTION) and inRow, useUnmergedTree = true).performClick()
        rule.waitUntil(5_000) { server.asked.any { (_, _, body) -> body.toString().contains("task:t2") } }
        // Out of the sidebar only: the task is neither left nor archived.
        assertEquals(emptyList<String>(), acted)
        assertTrue(server.asked.none { (_, path, _) -> "/tasks/" in path || "/agents/" in path })
    }

    /** Not chats alone: a page, a channel, a tab folder and an item in an open one each swipe out, as on iOS. */
    @Test
    fun everyEntrySwipesOutOfTheSidebar() {
        server.seed(
            listOf(SidebarSpace("home", "Home", emptyList(), listOf("nav:artifacts", "channel:general", "folder:launch", "folder:research"))),
            listOf(SidebarFolder("launch", "Launch", listOf("task:t2")), SidebarFolder("research", "Research", listOf("task:t3"))),
        )
        server.implicit = emptyList()
        scope.launch { store.follow() }
        val channel = AgentFeedRow.Channel("general", "general")
        val feed = AgentFeed(
            loaded = true,
            rows = listOf(
                AgentFeedRow.Section(AgentFeedSection.Places),
                AgentFeedRow.Artifacts,
                AgentFeedRow.Section(AgentFeedSection.Channels),
                channel,
                AgentFeedRow.Section(AgentFeedSection.Tasks),
                AgentFeedRow.Conversation("a-t2", "Ship it", ConversationKind.Task, 0, taskId = "t2", seed = "t2"),
                AgentFeedRow.Conversation("a-t3", "Write it up", ConversationKind.Task, 0, taskId = "t3", seed = "t3"),
            ),
        )
        val actions = AgentHomeActions(
            onOpenConversation = {}, onCompose = {}, onSettings = {}, onSettingsRow = {}, onSwitchAccount = {}, onAdd = {},
            messaging = MessagingRowActions({}, {}, {}, {}, {}, {}, {}, { _, _ -> }),
        )
        rule.setHappyContent {
            val list = rememberLazyListState()
            val layout = rememberHomeLayout(store, true, list, remember { HomeLayoutBlocks.of(feed) }, folders = true)
            AgentHomeScreen("Studio", feed, AgentLinkStatus.Connected, accounts, actions, listState = list, layout = layout)
        }
        rule.waitUntil(5_000) { server.reads > 0 }
        rule.waitForIdle()
        rule.node(HomeLayoutTags.folder("research")).performClick()
        rule.waitForIdle()

        val removals = listOf(
            AgentHomeTags.row(AgentFeedRow.Artifacts.key) to "nav:artifacts",
            AgentHomeTags.row(channel.key) to "channel:general",
            HomeLayoutTags.folder("launch") to "folder:launch",
            AgentHomeTags.row("agent-a-t3") to "task:t3",
        )
        for ((tag, item) in removals) {
            // A long swipe acts when let go.
            rule.node(tag).performTouchInput { swipeLeft(startX = right - (AgentHomeSpec.cardInset * 2).toPx(), endX = left + AgentHomeSpec.cardInset.toPx(), durationMillis = 600) }
            rule.waitUntil(5_000) { server.asked.any { (_, path, body) -> path.endsWith("/entries/remove") && "\"$item\"" in body.toString() } }
            rule.waitForIdle()
            rule.node(tag).assertDoesNotExist()
        }
    }
}
