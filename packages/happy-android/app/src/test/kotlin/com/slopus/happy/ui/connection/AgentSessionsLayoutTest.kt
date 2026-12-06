package com.slopus.happy.ui.connection

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.Wire
import com.slopus.happy.agent.projects
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.artifacts.PlaceTags
import com.slopus.happy.ui.assertBox
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The drawer's Sessions: home's project tree in one card under the place's bar, as [AgentSessionsScreen]'s KDoc says. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AgentSessionsLayoutTest {
    @get:Rule val rule = createComposeRule()

    private val raw = AgentFeed.derive(AgentHomeLayoutTest.catalog(Wire.bootstrap(
        bots = listOf(Wire.bot("b1", "Happy", Wire.agent("ab1"))),
        projects = listOf(Wire.project("p1", "happy", listOf(Wire.agent("ap1", title = "Android home"), Wire.agent("ap2", unread = true)), avatar = "home")),
        workspaces = listOf(
            Wire.workspace("w1", "p1", "fix-scroll", listOf(Wire.agent("aw1", title = "Scroll jumps"))),
            Wire.workspace("w2", "p1", "empty-tree", emptyList(), orderKey = "2"),
        ),
    )))
    private val feed = raw.projects()

    private fun row(key: String) = rule.node(AgentHomeTags.row(key)).bounds

    private fun inRow(key: String, tag: String) =
        rule.onNode(hasTestTag(tag) and hasAnyAncestor(hasTestTag(AgentHomeTags.row(key))), useUnmergedTree = true)

    @Test
    fun theProjectsOwnChatsStandUnderMainFirst() {
        val keys = feed.rows.map { it.key }
        assertEquals(listOf("section-projects", "folder-p1", "folder-p1/main", "agent-ap1", "agent-ap2", "folder-w1", "agent-aw1", "folder-w2"), keys)
        val depths = feed.rows.filterIsInstance<com.slopus.happy.agent.AgentFeedRow.Conversation>().map { it.depth }
        assertEquals(listOf(2, 2, 2), depths)
        // The root workspace's own name where the catalog has one; none without root chats.
        val named = raw.projects(mapOf("p1" to "trunk")).rows.filterIsInstance<com.slopus.happy.agent.AgentFeedRow.Folder>().map { it.name }
        assertEquals(listOf("happy", "trunk", "fix-scroll", "empty-tree"), named)
        val bare = AgentFeed.derive(AgentHomeLayoutTest.catalog(Wire.bootstrap(
            projects = listOf(Wire.project("p1", "happy", emptyList())),
            workspaces = listOf(Wire.workspace("w1", "p1", "fix-scroll", listOf(Wire.agent("aw1")))),
        ))).projects()
        assertEquals(listOf("section-projects", "folder-p1", "folder-w1", "agent-aw1"), bare.rows.map { it.key })
    }

    @Test
    fun foldersAreSmallQuietHeadersAndChatsHomesRowsEachLevelIn() {
        val opened = mutableListOf<String>()
        rule.setHappyContent { AgentSessionsScreen(feed, onBack = {}, onOpen = { opened += it }) }
        rule.onNodeWithText("Sessions").assertExists()
        // No bot: the projects alone.
        rule.node(AgentHomeTags.row("agent-ab1")).assertDoesNotExist()

        val bar = rule.node(PlaceTags.BAR).bounds
        // Headers 8 + 18 + 8, chats 48, one after another, the card 8 under the bar.
        val heights = listOf("folder-p1" to 34, "folder-p1/main" to 34, "agent-ap1" to 48, "agent-ap2" to 48, "folder-w1" to 34, "agent-aw1" to 48, "folder-w2" to 34)
        var top = bar.bottom + 8.dp
        for ((key, height) in heights) {
            assertBox(key, row(key), 0.dp, top, 411.dp, height.dp)
            top += height.dp
        }

        // The project's 20 mark centred in the 30 lane 16 into the card; titles keep a row's lanes.
        val project = row("folder-p1")
        assertBox("project mark", inRow("folder-p1", AgentHomeTags.ROW_MARK).bounds, 37.dp, project.top + 7.dp, 20.dp, 20.dp)
        assertDp("project title", 74.dp, inRow("folder-p1", AgentHomeTags.ROW_TITLE).bounds.left)
        assertDp("main", 74.dp, inRow("folder-p1/main", AgentHomeTags.ROW_TITLE).bounds.left)
        assertDp("worktree", 74.dp, inRow("folder-w1", AgentHomeTags.ROW_TITLE).bounds.left)
        assertDp("main's chat", 116.dp, inRow("agent-ap1", AgentHomeTags.ROW_TITLE).bounds.left)
        assertDp("worktree's chat", 116.dp, inRow("agent-aw1", AgentHomeTags.ROW_TITLE).bounds.left)
        assertDp("header text 13/18", 18.dp, inRow("folder-w1", AgentHomeTags.ROW_TITLE).bounds.height)

        // Headers are headings nobody presses; chats are buttons.
        for (key in listOf("folder-p1", "folder-p1/main", "folder-w1", "folder-w2")) {
            rule.onAllNodes(hasAnyAncestor(hasTestTag(AgentHomeTags.row(key))) and SemanticsMatcher.keyIsDefined(SemanticsProperties.Heading), useUnmergedTree = true)
                .assertCountEquals(1)
            rule.onAllNodes(hasAnyAncestor(hasTestTag(AgentHomeTags.row(key))) and hasClickAction(), useUnmergedTree = true).assertCountEquals(0)
        }
        rule.onAllNodes(hasAnyAncestor(hasTestTag(AgentHomeTags.row("agent-ap1"))) and hasClickAction(), useUnmergedTree = true).assertCountEquals(1)

        // Unnamed reads "New chat"; unread wears home's dot; an empty worktree still shows.
        rule.onNodeWithText("New chat", useUnmergedTree = true).assertExists()
        inRow("agent-ap2", AgentHomeTags.ROW_DOT).assertExists()
        inRow("agent-ap1", AgentHomeTags.ROW_DOT).assertDoesNotExist()

        rule.node(AgentHomeTags.row("agent-aw1")).performClick()
        assertEquals(listOf("aw1"), opened)
    }

    @Test
    fun withNoProjectsItSaysSo() {
        rule.setHappyContent { AgentSessionsScreen(AgentFeed(loaded = true), onBack = {}, onOpen = {}) }
        rule.node(AgentSessionsTags.EMPTY).assertExists()
        rule.node(AgentSessionsTags.LIST).assertDoesNotExist()
    }
}
