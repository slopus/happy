package com.slopus.happy.ui.connection

import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipe
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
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
import com.slopus.happy.sidebar.SidebarWidget
import com.slopus.happy.sidebar.SidebarWidgetKind
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.home.AccountMenuEntry
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Tab folders under the phone's search, which is the list's first item: a
 * folder opens, takes a carried entry and is brought on screen by a link
 * by its own place, and searching moves none of it.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class HomeSearchFoldersTest {
    @get:Rule val rule = createComposeRule()

    private lateinit var store: SidebarLayoutStore
    private var layout: HomeLayout? = null
    private val edited = ArrayList<String>()
    private val opened = ArrayList<String>()
    private var tasks = 4
    private val server by lazy {
        SidebarFixtureServer(emptyList()).apply {
            seed(
                listOf(
                    SidebarSpace(
                        "home", "Home",
                        listOf(SidebarWidget("w-home", SidebarWidgetKind.List, listOf("folder:launch", "nav:artifacts"))),
                        listOf("task:t1", "folder:research") + (4..tasks).map { "task:t$it" },
                    ),
                ),
                listOf(
                    SidebarFolder("launch", "Launch", listOf("nav:pipelines")),
                    SidebarFolder("research", "Research", listOf("task:t2", "task:t3")),
                ),
            )
        }
    }
    private val feed by lazy {
        AgentFeed(
            loaded = true,
            rows = listOf(AgentFeedRow.Section(AgentFeedSection.Places), AgentFeedRow.Artifacts, AgentFeedRow.Pipelines, AgentFeedRow.Section(AgentFeedSection.Tasks)) +
                (1..tasks).map { AgentFeedRow.Conversation("a-t$it", "Task number $it", ConversationKind.Task, 0, taskId = "t$it", seed = "t$it") },
        )
    }

    @Composable
    private fun Home() {
        val scope = rememberCoroutineScope()
        store = remember { SidebarLayoutStore(server::call, server.events, scope) }
        LaunchedEffect(store) { store.follow() }
        val list = rememberLazyListState()
        AgentHomeScreen(
            "Acme", feed, AgentLinkStatus.Connected,
            AccountMenu(listOf(AccountMenuEntry("cloud", "Acme", agent = true, active = true))),
            AgentHomeActions({ opened += it }, {}, {}, {}, {}, {}),
            listState = list,
            layout = rememberHomeLayout(store, true, list, remember { HomeLayoutBlocks.of(feed) }, folders = true, folderEdit = { folder, _ -> edited += folder.id }).also { layout = it },
        )
    }

    private fun show(tasks: Int = 4) {
        this.tasks = tasks
        rule.setHappyContent { Home() }
        rule.waitForIdle()
    }

    private fun folder(id: String) = rule.node(HomeLayoutTags.folder(id))
    private fun task(n: Int) = rule.node(AgentHomeTags.row("agent-a-t$n"))
    private fun gone(tag: String) = rule.onAllNodesWithTag(tag, useUnmergedTree = true).assertCountEquals(0)
    private fun tap(tag: String) {
        rule.node(tag).performClick()
        rule.waitForIdle()
    }

    /** Holds [n]'s row, and carries it until its middle is at [to], from home's top. */
    private fun carry(n: Int, to: Dp) {
        val row = task(n).bounds
        val list = rule.node(AgentHomeTags.LIST)
        val origin = list.bounds.top
        val from = (row.top + row.bottom) / 2
        // The list scrolls on its own clock for as long as an entry is carried.
        rule.mainClock.autoAdvance = false
        fun step(millis: Long) {
            rule.mainClock.advanceTimeBy(millis)
            rule.waitForIdle()
        }
        list.performTouchInput { down(Offset(center.x, (from - origin).toPx())) }
        step(700)
        for (part in 1..8) {
            list.performTouchInput { moveTo(Offset(center.x, (from + (to - from) * (part / 8f) - origin).toPx())) }
            step(32)
        }
        list.performTouchInput { up() }
        step(1_000)
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
    }

    @Test
    fun aFolderOpensAndClosesUnderThePill() {
        show()
        val pill = rule.node(AgentHomeTags.SEARCH).bounds
        val under = rule.node(AgentHomeTags.row("artifacts")).bounds
        assertTrue("the pill heads the list", pill.bottom <= folder("launch").bounds.top)
        tap(HomeLayoutTags.folder("launch"))
        assertEquals("the pill stays", pill, rule.node(AgentHomeTags.SEARCH).bounds)
        val child = rule.node(AgentHomeTags.row("pipelines")).bounds
        assertTrue(child.top >= folder("launch").bounds.bottom)
        assertTrue("what is under it makes room", rule.node(AgentHomeTags.row("artifacts")).bounds.top >= child.bottom)
        tap(HomeLayoutTags.folder("launch"))
        gone(AgentHomeTags.row("pipelines"))
        assertEquals(under, rule.node(AgentHomeTags.row("artifacts")).bounds)
    }

    @Test
    fun anEntryCarriedOntoAFolderGoesIntoThatOne() {
        show()
        val into = folder("research").bounds
        carry(4, (into.top + into.bottom) / 2)
        assertEquals(listOf("task:t2", "task:t3", "task:t4"), server.held.folders.first { it.id == "research" }.items)
        assertEquals(listOf("task:t1", "folder:research"), server.held.spaces[0].recents)
        // It stays closed, so nothing moves for it, and has what went in last when it is opened.
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        gone(AgentHomeTags.row("agent-a-t4"))
        tap(HomeLayoutTags.folder("research"))
        assertTrue(task(4).bounds.top >= task(3).bounds.bottom)
    }

    @Test
    fun anEntryCarriedAmongAnOpenFoldersItemsStandsWhereItIsPut() {
        show()
        tap(HomeLayoutTags.folder("research"))
        carry(4, task(3).bounds.top)
        assertEquals(listOf("task:t2", "task:t4", "task:t3"), server.held.folders.first { it.id == "research" }.items)
    }

    @Test
    fun anEntryCarriedOverTheRecentsIsReorderedAndOneOverThePillGoesOnTop() {
        show()
        // Over the first row's upper half: before it, and in no folder.
        carry(4, task(1).bounds.top + 6.dp)
        assertEquals(listOf("task:t4", "task:t1", "folder:research"), server.held.spaces[0].recents)
        assertEquals(listOf("task:t2", "task:t3"), server.held.folders.first { it.id == "research" }.items)
        // The pill is no place of its own: the nearest entry's is taken, the pinned list's top.
        val pill = rule.node(AgentHomeTags.SEARCH).bounds
        carry(1, (pill.top + pill.bottom) / 2)
        assertEquals("task:t1", server.held.spaces[0].widgets[0].items.first())
        assertEquals(pill, rule.node(AgentHomeTags.SEARCH).bounds)
    }

    @Test
    fun searchingLeavesOpenFoldersAndTheScrollAsTheyWere() {
        show(tasks = 40)
        tap(HomeLayoutTags.folder("research"))
        rule.node(AgentHomeTags.LIST).performTouchInput { swipeUp(startY = 1500f, endY = 1500f - 40.dp.toPx() - viewConfiguration.touchSlop, durationMillis = 600) }
        rule.waitForIdle()
        val pill = rule.node(AgentHomeTags.SEARCH).bounds
        val parent = folder("research").bounds
        val child = task(3).bounds
        tap(AgentHomeTags.SEARCH)
        // One in a closed or an open folder is found as any other, and opens.
        rule.node(AgentSearchTags.FIELD).performTextInput("number 3")
        rule.waitForIdle()
        tap(AgentSearchTags.result("agent:a-t3"))
        assertEquals(listOf("a-t3"), opened)
        tap(AgentSearchTags.CLOSE)
        gone(AgentSearchTags.PILL)
        assertEquals(pill, rule.node(AgentHomeTags.SEARCH).bounds)
        assertEquals(parent, folder("research").bounds)
        assertEquals(child, task(3).bounds)
    }

    /** A folder's link shows it in the list, which search would stand over. */
    @Test
    fun aFolderLinkClosesSearchAndShowsTheFolder() {
        show(tasks = 40)
        rule.node(AgentHomeTags.LIST).performTouchInput { repeat(3) { swipeUp() } }
        rule.waitForIdle()
        rule.onAllNodesWithTag(HomeLayoutTags.folder("research"), useUnmergedTree = true).assertCountEquals(0)
        rule.runOnIdle { store.openFolder("research") }
        rule.waitForIdle()
        assertTrue("whole, clear of the header", folder("research").bounds.let { it.height > 40.dp && it.top >= rule.node(AgentHomeTags.BAR).bounds.bottom })
        assertTrue(task(2).bounds.top >= folder("research").bounds.bottom)
        rule.node(AgentHomeTags.LIST).performTouchInput { repeat(3) { swipe(topCenter + Offset(0f, 400f), bottomCenter - Offset(0f, 50f)) } }
        rule.waitForIdle()
        tap(HomeLayoutTags.folder("research"))
        tap(AgentHomeTags.SEARCH)
        rule.node(AgentSearchTags.RESULTS).assertExists()
        rule.runOnIdle { store.openFolder("research") }
        rule.waitForIdle()
        gone(AgentSearchTags.RESULTS)
        gone(AgentSearchTags.PILL)
        task(2).assertExists()
        assertEquals(null, store.state.value.revealing)
    }

    /** A folder's asks stand over home, search closed or open; one answered over search leaves it open. */
    @Test
    fun addToFolderAndEditWorkOverHomeWithSearchClosedOrOpen() {
        show()
        // Search opened and closed first: the holds under the pill are as they were.
        tap(AgentHomeTags.SEARCH)
        tap(AgentSearchTags.CLOSE)
        folder("launch").performTouchInput { longClick() }
        rule.waitForIdle()
        rule.onNodeWithText("Edit").performClick()
        rule.waitForIdle()
        assertEquals(listOf("launch"), edited)
        rule.node(AgentHomeTags.row("artifacts")).performTouchInput { longClick() }
        rule.waitForIdle()
        rule.onNodeWithText("Add to folder").performClick()
        rule.waitForIdle()
        choose("Launch")
        assertEquals(listOf("nav:pipelines", "nav:artifacts"), server.held.folders.first { it.id == "launch" }.items)

        tap(AgentHomeTags.SEARCH)
        rule.node(AgentSearchTags.FIELD).performTextInput("number")
        rule.runOnIdle { layout!!.picking = "task:t1" }
        rule.waitForIdle()
        choose("Research")
        assertEquals(listOf("task:t2", "task:t3", "task:t1"), server.held.folders.first { it.id == "research" }.items)
        rule.node(AgentSearchTags.PILL).assertExists()
        rule.node(AgentSearchTags.RESULTS).assertExists()
        tap(AgentSearchTags.CLOSE)
        task(1).assertExists()
    }

    private fun choose(name: String) {
        rule.onNode(hasText(name) and hasAnyAncestor(isDialog())).performClick()
        rule.waitForIdle()
    }
}
