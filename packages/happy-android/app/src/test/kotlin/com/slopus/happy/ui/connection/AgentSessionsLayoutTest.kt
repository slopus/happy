package com.slopus.happy.ui.connection

import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.Wire
import com.slopus.happy.agent.projectSessions
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.artifacts.PlaceTags
import com.slopus.happy.ui.assertBox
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
import org.robolectric.annotation.GraphicsMode

/** The drawer's Sessions: one card of home's conversation rows per project, as [AgentSessionsScreen]'s KDoc says. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AgentSessionsLayoutTest {
    @get:Rule val rule = createComposeRule()

    private val islands = AgentFeed.derive(AgentHomeLayoutTest.catalog(Wire.bootstrap(
        bots = listOf(Wire.bot("b1", "Happy", Wire.agent("ab1"))),
        projects = listOf(
            Wire.project("p1", "happy", listOf(Wire.agent("ap1", title = "Android home"), Wire.agent("ap2", unread = true)), avatar = "home"),
            Wire.project("p2", "site", listOf(Wire.agent("ap3", title = "Landing")), orderKey = "2"),
        ),
        workspaces = listOf(
            Wire.workspace("w1", "p1", "fix-scroll", listOf(Wire.agent("aw1", title = "Scroll jumps"), Wire.agent("aw2", title = "Flicker"))),
            Wire.workspace("w2", "p1", "empty-tree", emptyList(), orderKey = "2"),
        ),
    ))).projectSessions()

    private fun row(agentId: String) = rule.node(AgentHomeTags.row("agent-$agentId")).bounds

    private fun inRow(agentId: String, tag: String) =
        rule.onNode(hasTestTag(tag) and hasAnyAncestor(hasTestTag(AgentHomeTags.row("agent-$agentId"))), useUnmergedTree = true)

    @Test
    fun eachProjectIsACardOfHomesRowsTheFirstOfEachWorkspaceMarked() {
        val opened = mutableListOf<String>()
        rule.setHappyContent { AgentSessionsScreen(loaded = true, islands = islands, onBack = {}, onOpen = { opened += it }) }
        rule.onNodeWithText("Sessions").assertExists()
        // No bot, no folder or "main" row, no empty worktree: conversations alone.
        rule.node(AgentHomeTags.row("agent-ab1")).assertDoesNotExist()
        rule.onNodeWithText("empty-tree", useUnmergedTree = true).assertDoesNotExist()
        rule.onNodeWithText("fix-scroll", useUnmergedTree = true).assertDoesNotExist()

        val bar = rule.node(PlaceTags.BAR).bounds
        // Home's 48 rows (the tag the window wide, the card 16 in inside it); the first card 8 under the bar, the next 24 after.
        var top = bar.bottom + 8.dp
        for (id in listOf("ap1", "ap2", "aw1", "aw2")) {
            assertBox(id, row(id), 0.dp, top, 411.dp, 48.dp)
            top += 48.dp
        }
        assertBox("second card", row("ap3"), 0.dp, top + 24.dp, 411.dp, 48.dp)

        // Every title starts after the 30 lane, 16 + 30 + 12 into the card, marked or not.
        for (id in listOf("ap1", "ap2", "aw1", "aw2", "ap3")) assertDp("$id title", 74.dp, inRow(id, AgentHomeTags.ROW_TITLE).bounds.left)
        assertBox("project mark", inRow("ap1", AgentHomeTags.ROW_MARK).bounds, 32.dp, row("ap1").top + 9.dp, 30.dp, 30.dp)
        // The branch glyph, 20, centred in the lane; the others' lanes are empty.
        assertBox("branch lane", inRow("aw1", AgentHomeTags.ROW_MARK).bounds, 32.dp, row("aw1").top + 9.dp, 30.dp, 30.dp)
        fun inked(id: String): Boolean {
            val image = inRow(id, AgentHomeTags.ROW_MARK).captureToImage().toPixelMap()
            val ground = image[0, 0]
            return (0 until image.width).any { x -> (0 until image.height).any { y -> image[x, y] != ground } }
        }
        assertTrue("the branch glyph is drawn", inked("aw1"))
        for (id in listOf("ap2", "aw2")) assertTrue("$id's lane is empty", !inked(id))

        // Every row is a conversation a tap opens; unnamed reads "New chat"; unread wears home's dot.
        for (id in listOf("ap1", "ap2", "aw1", "aw2", "ap3")) {
            rule.onAllNodes(hasAnyAncestor(hasTestTag(AgentHomeTags.row("agent-$id"))) and hasClickAction(), useUnmergedTree = true)
                .fetchSemanticsNodes().let { assertEquals("$id is pressable", 1, it.size) }
        }
        rule.onNodeWithText("New chat", useUnmergedTree = true).assertExists()
        inRow("ap2", AgentHomeTags.ROW_DOT).assertExists()
        inRow("ap1", AgentHomeTags.ROW_DOT).assertDoesNotExist()

        rule.node(AgentHomeTags.row("agent-aw2")).performClick()
        assertEquals(listOf("aw2"), opened)
    }

    @Test
    fun withNoSessionsItSaysSo() {
        rule.setHappyContent { AgentSessionsScreen(loaded = true, islands = emptyList(), onBack = {}, onOpen = {}) }
        rule.node(AgentSessionsTags.EMPTY).assertExists()
        rule.node(AgentSessionsTags.LIST).assertDoesNotExist()
    }
}
