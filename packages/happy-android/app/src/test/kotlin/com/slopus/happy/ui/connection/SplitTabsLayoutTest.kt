package com.slopus.happy.ui.connection

import android.graphics.Bitmap
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.graphics.asAndroidBitmap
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
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.sidebar.SidebarFixtureServer
import com.slopus.happy.sidebar.SidebarLayoutStore
import com.slopus.happy.sidebar.SidebarSpace
import com.slopus.happy.sidebar.SidebarSplit
import com.slopus.happy.sidebar.SidebarWidget
import com.slopus.happy.sidebar.SidebarWidgetKind
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.home.AccountMenuEntry
import com.slopus.happy.ui.messaging.MessagingRowActions
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * Split tabs on home ([SplitRow]): one 48 row in two equal halves, each opening its own entry on a
 * tap, a hold on either offering Separate tabs. It never stands among icons: one the server still
 * sent there is its leading tab's tile alone.
 * Written as pictures too when HAPPY_SHOTS_DIR is set.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class SplitTabsLayoutTest {
    @get:Rule val rule = createComposeRule()

    private val opened = ArrayList<String>()
    private var wire: (HomeLayout) -> Unit = {}
    private var icons = listOf("nav:pipelines", "channel:dm1", "bot:notes")
    private val server by lazy { SidebarFixtureServer(emptyList()).apply { seed() } }

    private fun SidebarFixtureServer.seed() =
        seed(
            listOf(
                SidebarSpace(
                    "home", "Home",
                    listOf(
                        SidebarWidget("w-home", SidebarWidgetKind.List, listOf("nav:activity", "split:pins", "nav:artifacts")),
                        SidebarWidget("w-icons", SidebarWidgetKind.Icons, icons),
                    ),
                    listOf("task:t3", "split:recents", "task:t4"),
                    splits = listOf(SidebarSplit("pins", "bot:chief", "task:t2"), SidebarSplit("recents", "task:t1", "channel:general")) +
                        if ("split:icons" in icons) listOf(SidebarSplit("icons", "nav:pipelines", "channel:dm1")) else emptyList(),
                ),
            ),
        )

    private val feed = AgentFeed(
        loaded = true,
        rows = listOf(
            AgentFeedRow.Section(AgentFeedSection.Places),
            AgentFeedRow.Inbox(3),
            AgentFeedRow.Artifacts,
            AgentFeedRow.Pipelines,
            AgentFeedRow.Section(AgentFeedSection.Channels),
            AgentFeedRow.Channel("general", "general", unread = 4),
            AgentFeedRow.Section(AgentFeedSection.DirectMessages),
            AgentFeedRow.DirectMessage("dm1", listOf(TeamUser("u-ada", "Ada Lovelace"))),
            AgentFeedRow.Section(AgentFeedSection.Bots),
            AgentFeedRow.Conversation("a-chief", "Chief of Staff", ConversationKind.Bot, 0, happy = true, botId = "chief", seed = "chief"),
            AgentFeedRow.Conversation("a-notes", "Release Notes", ConversationKind.Bot, 0, botId = "notes", seed = "notes"),
            AgentFeedRow.Section(AgentFeedSection.Tasks),
            AgentFeedRow.Conversation("a-t1", "Fix the login redirect", ConversationKind.Task, 0, taskId = "t1", seed = "t1"),
            AgentFeedRow.Conversation("a-t2", "Ship the Android sidebar", ConversationKind.Task, 0, blocked = true, taskId = "t2", seed = "t2"),
            AgentFeedRow.Conversation("a-t3", "Write the release notes", ConversationKind.Task, 0, taskId = "t3", seed = "t3"),
            AgentFeedRow.Conversation("a-t4", "Onboarding copy", ConversationKind.Task, 0, taskId = "t4", seed = "t4"),
        ),
    )

    @Composable
    private fun Home() {
        val scope = rememberCoroutineScope()
        val store = remember { SidebarLayoutStore(server::call, server.events, scope) }
        LaunchedEffect(store) { store.follow() }
        val list = rememberLazyListState()
        AgentHomeScreen(
            "Acme", feed, AgentLinkStatus.Connected,
            AccountMenu(listOf(AccountMenuEntry("cloud", "Acme", agent = true, active = true))),
            AgentHomeActions(
                { opened += it }, {}, {}, {}, {}, {},
                onOpenPipelines = { opened += "pipelines" },
                messaging = MessagingRowActions({ opened += it }, {}, {}, {}, {}, {}, {}, { _, _ -> }),
            ),
            listState = list,
            layout = rememberHomeLayout(store, true, list, remember { HomeLayoutBlocks.of(feed) }, separates = true).also { layout -> layout?.let(wire) },
        )
    }

    private fun shot(name: String) {
        val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File) ?: return
        dir.mkdirs()
        rule.waitForIdle()
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun half(key: String) = rule.node(HomeLayoutTags.half(key))
    private fun rowKey(key: String) = feed.rows.first { HomeLayoutBlocks.of(feed).keyOfRow[it.key] == key }.key

    @Test fun aSplitIsOneRowOfTwoEqualHalvesAndEachOpensItsOwn() {
        rule.setHappyContent { Home() }
        rule.waitForIdle()
        val chief = half(rowKey("bot:chief")).bounds
        val task = half(rowKey("task:t2")).bounds
        assertDp("height", 48, chief.height)
        assertDp("same top", chief.top, task.top)
        assertTrue("equal halves", kotlin.math.abs((chief.width - task.width).value) < 1f)
        assertTrue("side by side", task.left >= chief.right)
        shot("android-split-light")
        half(rowKey("task:t2")).performClick()
        half(rowKey("bot:chief")).performClick()
        half(rowKey("channel:general")).performClick()
        assertEquals(listOf("a-t2", "a-chief", "general"), opened)
    }

    @Test fun amongIconsOneIsItsLeadingTabsTileAlone() {
        icons = listOf("split:icons", "bot:notes")
        rule.setHappyContent { Home() }
        rule.waitForIdle()
        val tile = rule.node(HomeLayoutTags.tile("split-icons"))
        val plain = rule.node(HomeLayoutTags.tile(rowKey("bot:notes"))).bounds
        assertDp("a tile like any other", plain.width, tile.bounds.width)
        assertDp("height", plain.height, tile.bounds.height)
        half(rowKey("nav:pipelines")).assertDoesNotExist()
        half(rowKey("channel:dm1")).assertDoesNotExist()
        tile.performClick()
        assertEquals(listOf("pipelines"), opened)
    }

    @Test fun darkLooks() {
        rule.setHappyContent(dark = true) { Home() }
        shot("android-split-dark")
    }

    @Test fun aHoldOnEitherHalfSeparatesThem() {
        rule.setHappyContent { Home() }
        rule.waitForIdle()
        half(rowKey("channel:general")).performTouchInput { longClick() }
        rule.waitForIdle()
        rule.onNodeWithText("Separate tabs").assertExists()
        rule.onNodeWithText("Pin as icon").assertDoesNotExist()
        shot("android-split-menu")
        rule.onNodeWithText("Separate tabs").performClick()
        rule.waitForIdle()
        assertEquals(listOf("task:t3", "task:t1", "channel:general", "task:t4"), server.held.spaces[0].recents)
        assertEquals("DELETE" to "/v0/sidebar/splits/recents", server.asked.last().let { it.first to it.second })
        assertTrue(opened.isEmpty())
    }

    /** A tile has no row to add its Edit: its hold has it, as an entry's own (a Space's, a vault's) is in any hold, read as it goes up. */
    @Test fun aHeldTileAndEntryOfferTheirEdit() {
        val held = ArrayList<String>()
        val edited = ArrayList<String>()
        fun edit(what: String) = HoldAction("Edit", com.slopus.happy.ui.components.Ionicon.CreateOutline) { edited += what }
        icons = listOf("bot:notes", "nav:pipelines")
        wire = { layout ->
            layout.onHeld = { held += it }
            layout.tileActions = { row -> if (row.key == rowKey("bot:notes")) listOf(edit("tile")) else emptyList() }
            layout.entryActions = { key -> if (key == "nav:pipelines") listOf(edit(key)) else emptyList() }
        }
        rule.setHappyContent { Home() }
        rule.waitForIdle()
        rule.node(HomeLayoutTags.tile(rowKey("bot:notes"))).performTouchInput { longClick() }
        rule.waitForIdle()
        rule.onNodeWithText("Edit").performClick()
        rule.waitForIdle()
        rule.node(HomeLayoutTags.tile(rowKey("nav:pipelines"))).performTouchInput { longClick() }
        rule.waitForIdle()
        rule.onNodeWithText("Edit").performClick()
        assertEquals(listOf("tile", "nav:pipelines"), edited)
        assertEquals(listOf("bot:notes", "nav:pipelines"), held)
    }
}
