package com.slopus.happy.ui.connection

import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.agent.Wire
import com.slopus.happy.shares.ShareItem
import com.slopus.happy.shares.SharedEntry
import com.slopus.happy.ui.PHONE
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

/**
 * A Space or an automaton shared with the person, in Recent ([AgentHomeCardRow]'s shared row): a home
 * row's 30 mark 16 in, the 17/22 title 12 after it. New, it is 66 high (13, the title's 22, the
 * detail's 18, 13) with "Shared by <name>" under the title and "New" at its end; opened, 48 and plain.
 * A tap opens it, and a hold offers Share only where the person may share it.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class SharedRowLayoutTest {
    @get:Rule val rule = createComposeRule()

    private val space = "abcdefghijklmnopqrstuvwx"

    private fun feed() = AgentFeed.derive(
        AgentHomeLayoutTest.catalog(Wire.bootstrap()),
        recent = true,
        users = mapOf("u2" to TeamUser("u2", "Ada")),
        shared = listOf(
            SharedEntry(ShareItem.Space(space), "Lunch ballot", "u2", at = 20, new = true, canShare = true),
            SharedEntry(ShareItem.Automaton("au1"), "Digest", "u2", at = 10, new = false, agentId = "aa1"),
        ),
    )

    @Test fun aNewShareIsTallerWithWhoSharedItAndOpenedOneIsAPlainRow() {
        val opened = ArrayList<String>()
        val shared = ArrayList<String>()
        rule.setHappyContent {
            CompositionLocalProvider(LocalSharedRowActions provides SharedRowActions(onOpen = { opened += it.item.wire }, onShare = { shared += it.item.wire })) {
                AgentHomeList(agentHomeItems(feed()), rememberLazyListState(), {}, PaddingValues(0.dp))
            }
        }
        val fresh = rule.node(AgentHomeTags.row("shared-space:$space")).bounds
        val plain = rule.node(AgentHomeTags.row("shared-automaton:au1")).bounds
        assertDp("new row height", 66, fresh.height)
        assertDp("opened row height", 48, plain.height)
        rule.onNodeWithText("Shared by Ada").assertExists()
        assertEquals(1, rule.onAllNodes(hasTestTag(AgentHomeTags.ROW_NEW), useUnmergedTree = true).fetchSemanticsNodes().size)

        val mark = rule.onAllNodes(hasTestTag(AgentHomeTags.ROW_MARK), useUnmergedTree = true).onFirst().bounds
        assertDp("mark size", 30, mark.width)
        assertDp("mark inset", com.slopus.happy.ui.components.HomeCardSpec.inset + AgentHomeSpec.markInset, mark.left - fresh.left)

        rule.onNodeWithText("Lunch ballot").performClick()
        assertEquals(listOf("space:$space"), opened)
        // The automaton may not be shared on, and has no link here: its hold offers nothing.
        rule.onNodeWithText("Digest").performTouchInput { longClick() }
        rule.onNodeWithText("Share").assertDoesNotExist()
        rule.onNodeWithText("Lunch ballot").performTouchInput { longClick() }
        rule.onNodeWithText("Share").performClick()
        assertEquals(listOf("space:$space"), shared)
    }

    /** Without the new sidebar, whose menu has it, a shared row's own hold offers its Edit, and reads what that needs. */
    @Test fun aHeldSharedRowOffersItsEdit() {
        val held = ArrayList<String>()
        val edited = ArrayList<String>()
        rule.setHappyContent {
            val actions = SharedRowActions(onOpen = {}, onHeld = { held += it.item.wire }, edit = { row ->
                listOf(HoldAction("Edit", com.slopus.happy.ui.components.Ionicon.CreateOutline, enabled = row.item is ShareItem.Space) { edited += row.item.wire })
            })
            CompositionLocalProvider(LocalSharedRowActions provides actions) {
                AgentHomeList(agentHomeItems(feed()), rememberLazyListState(), {}, PaddingValues(0.dp))
            }
        }
        rule.onNodeWithText("Lunch ballot").performTouchInput { longClick() }
        rule.onNodeWithText("Edit").performClick()
        assertEquals(listOf("space:$space"), held)
        assertEquals(listOf("space:$space"), edited)
        rule.onNodeWithText("Digest").performTouchInput { longClick() }
        rule.onNodeWithText("Edit").assertIsNotEnabled()
    }
}
