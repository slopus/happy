package com.slopus.happy.ui.connection

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.R
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentLinkStatus
import com.slopus.happy.pages.PageLine
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Home's pages (happy-cluster docs/sidebar-folders-mentions-presence.md §2): above everything, stepped in by level, folded by their chevron. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PagesLayoutTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val opened = ArrayList<String>()
    private val toggled = ArrayList<String>()
    private val made = ArrayList<String?>()
    private val removed = ArrayList<String>()

    private fun show(lines: List<PageLine>, writes: Boolean = true) {
        val catalog = AgentHomeLayoutTest.catalog(AgentHomeLayoutTest.sample)
        val actions = AgentHomeActions(
            onOpenConversation = {}, onCompose = {}, onSettings = {}, onSettingsRow = {}, onSwitchAccount = {}, onAdd = {},
            pages = PageControls(
                onOpen = { opened += it.artifactId }, onToggle = { toggled += it },
                onNew = { parent: String? -> made += parent; Unit }.takeIf { writes },
                onRemove = { id: String -> removed += id; Unit }.takeIf { writes },
            ),
        )
        rule.setHappyContent {
            AgentHomeScreen("Studio", AgentFeed.derive(catalog, pages = lines), AgentLinkStatus.Connected, AccountMenu(), actions, preview = { Box(Modifier.fillMaxSize()) })
        }
    }

    private val lines = listOf(
        PageLine("p1", null, "Handbook", "document", 0, hasPages = true, folded = false),
        PageLine("p2", "p1", "Onboarding", "document", 1, hasPages = false, folded = false),
        PageLine("p3", null, "Roadmap", "todo", 0, hasPages = true, folded = true),
    )

    @Test
    fun pagesStandAboveEverythingSteppedInByLevel() {
        show(lines)
        val title = rule.node(HomeSectionTags.title("pages")).bounds
        val first = rule.node(AgentHomeTags.row("page-p1")).bounds
        val places = rule.node(AgentHomeTags.row("artifacts")).bounds
        assertTrue("Pages over its pages", title.bottom <= first.top)
        assertTrue("the pages over the places", first.bottom <= places.top)
        val parent = rule.onAllNodesWithTag(AgentHomeTags.ROW_MARK, useUnmergedTree = true)
        val marks = (0 until 3).map { parent[it].fetchSemanticsNode().boundsInRoot.left }
        assertEquals(PageRowSpec.indent.value, (marks[1] - marks[0]) / rule.density.density, 0.5f)
        assertEquals(marks[0], marks[2], 0.5f)
        rule.onAllNodesWithTag(PageTags.toggle("p2")).assertCountEquals(0)
    }

    @Test
    fun aTapOpensTheChevronFoldsAndAHoldOffersInsideAndRemove() {
        show(lines)
        rule.node(AgentHomeTags.row("page-p2")).performClick()
        rule.node(PageTags.toggle("p3")).performClick()
        rule.waitForIdle()
        assertEquals(listOf("p2"), opened)
        assertEquals(listOf("p3"), toggled)
        rule.node(HomeSectionTags.add("pages")).performClick()
        rule.node(AgentHomeTags.row("page-p1")).performTouchInput { longClick() }
        rule.waitForIdle()
        rule.onAllNodesWithText(rule.activity.getString(R.string.pages_new_inside), useUnmergedTree = true)[0].performClick()
        rule.waitForIdle()
        assertEquals(listOf(null, "p1"), made)
        rule.node(AgentHomeTags.row("page-p1")).performTouchInput { longClick() }
        rule.waitForIdle()
        rule.onAllNodesWithText(rule.activity.getString(R.string.pages_remove), useUnmergedTree = true)[0].performClick()
        rule.waitForIdle()
        assertEquals(listOf("p1"), removed)
    }

    @Test
    fun aPageEightLevelsDownOffersNoPageInside() {
        show(listOf(PageLine("deep", "p", "Deep", "document", 7, hasPages = false, folded = false)))
        rule.node(AgentHomeTags.row("page-deep")).performTouchInput { longClick() }
        rule.waitForIdle()
        rule.onAllNodesWithText(rule.activity.getString(R.string.pages_new_inside), useUnmergedTree = true).assertCountEquals(0)
        rule.onAllNodesWithText(rule.activity.getString(R.string.pages_remove), useUnmergedTree = true).assertCountEquals(1)
    }

    @Test
    fun aReaderOpensButNeitherAddsNorHolds() {
        show(lines, writes = false)
        rule.onAllNodesWithTag(HomeSectionTags.add("pages")).assertCountEquals(0)
        rule.node(AgentHomeTags.row("page-p1")).performTouchInput { longClick() }
        rule.waitForIdle()
        rule.onAllNodesWithText(rule.activity.getString(R.string.pages_remove), useUnmergedTree = true).assertCountEquals(0)
    }
}
