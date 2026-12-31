package com.slopus.happy.ui.tablet

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.TouchInjectionScope
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performMouseInput
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.width
import androidx.navigation.NavHostController
import androidx.navigation.compose.rememberNavController
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.AppGraph
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.NavMotion
import com.slopus.happy.ui.RetainedNavHost
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.content.ContentSidebar
import com.slopus.happy.ui.content.ContentTags
import com.slopus.happy.ui.content.ContentWithSidebar
import com.slopus.happy.ui.content.rememberContentSidebar
import com.slopus.happy.ui.layout.Hinge
import com.slopus.happy.ui.layout.LIT
import com.slopus.happy.ui.layout.LocalHinge
import com.slopus.happy.ui.layout.LocalPanelWidths
import com.slopus.happy.ui.layout.PanelWidths
import com.slopus.happy.ui.node
import com.slopus.happy.ui.page
import com.slopus.happy.ui.rememberNavMotion
import com.slopus.happy.ui.setHappyContent
import kotlinx.serialization.Serializable
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@Serializable internal data object PanelsTestContent

/**
 * The home list, a task's content and its conversation beside each other in
 * the real shell, in a window that changes under them as a foldable's or a
 * split screen's does ([size]).
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = "w1280dp-h1280dp-mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PanelsTest {
    @get:Rule val rule = createComposeRule()

    private lateinit var graph: AppGraph
    private lateinit var nav: NavHostController
    private lateinit var sidebar: ContentSidebar
    private lateinit var scroll: LazyListState
    private var size by mutableStateOf(DpSize(1280.dp, 1000.dp))
    private var hinge by mutableStateOf<Hinge?>(null)
    private var direction by mutableStateOf(LayoutDirection.Ltr)
    /** How often each pane was laid out at another size, and what was tapped in them. */
    private val sizes = HashMap<String, Int>()
    private val taps = ArrayList<String>()

    @Composable
    private fun Pane(name: String, color: Color, within: @Composable () -> Unit = {}) =
        Box(Modifier.fillMaxSize().background(color).onSizeChanged { sizes.merge(name, 1, Int::plus) }.testTag(name)) { within() }

    private fun start(width: Int, height: Int = 1000) {
        size = DpSize(width.dp, height.dp)
        graph = AppGraph(ApplicationProvider.getApplicationContext(), clientId = "android/test", defaultServerUrl = "http://127.0.0.1:1", secureStoreKeys = SoftwareKeys(), databaseName = null)
        rule.setHappyContent {
            nav = rememberNavController()
            CompositionLocalProvider(
                LocalHinge provides hinge, LocalLayoutDirection provides direction,
                LocalPanelWidths provides remember { PanelWidths(graph.localSettings.values, graph.localSettings::change) },
            ) {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.TopStart) { Box(Modifier.requiredSize(size)) {
                    TabletShell(graph, nav, hasHome = true, sidebar = { Pane("list", Color.LightGray) }) {
                        RetainedNavHost(nav, HomeRoute, rememberNavMotion(), modifier = Modifier) {
                            page<HomeRoute> { Text("owl") }
                            page<PanelsTestContent> {
                                sidebar = rememberContentSidebar()
                                ContentWithSidebar(sidebar, content = {
                                    Pane("content", Color.White) { Column {
                                        SidebarToggle()
                                        BasicTextField(rememberTextFieldState(), Modifier.fillMaxWidth().height(100.dp).testTag("page"))
                                    } }
                                }) {
                                    scroll = rememberLazyListState()
                                    Pane("chat", Color.Yellow) { Column {
                                        BasicTextField(rememberTextFieldState(), Modifier.fillMaxWidth().height(100.dp).testTag("draft"))
                                        LazyColumn(Modifier.fillMaxSize().testTag("rows"), scroll) {
                                            items(200) { row -> Text("row $row", Modifier.fillMaxWidth().height(50.dp).clickable { taps += "row" }) }
                                        }
                                    } }
                                }
                            }
                        }
                    }
                } }
            }
        }
        rule.waitForIdle()
        rule.runOnIdle { nav.navigate(PanelsTestContent) }
        rule.waitForIdle()
    }

    private fun shows(tag: String) = rule.onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().any { it.layoutInfo.isPlaced }
    private fun width(tag: String) = rule.node(tag).bounds.width
    private fun chat(open: Boolean = true) { rule.runOnIdle { if (open) sidebar.open() else sidebar.close() }; rule.waitForIdle() }
    private fun resize(width: Int, height: Int = 1000) { size = DpSize(width.dp, height.dp); rule.waitForIdle() }
    private fun drag(tag: String, by: Int, from: Float = 0f, end: Boolean = true) {
        rule.node(tag).performTouchInput {
            down(center + Offset(from, 200f))
            repeat(10) { moveBy(Offset(by / 10f, 0f), 16) }
            if (end) up()
        }
        rule.waitForIdle()
    }
    /** What a drag takes before it begins, as Robolectric's view configuration has it. */
    private val slop = 16
    private val kept get() = graph.localSettings.values.value

    // The room.

    @Test fun onAnOpenFoldableTheListGivesWayAndIsOneTapAway() {
        start(841, 701)
        assertTrue(shows("list") && shows("content") && !shows("chat"))
        chat()
        assertFalse("the list gave way", shows("list"))
        assertTrue(shows("content") && shows("chat"))
        assertDp("the chat", 340, width("chat"))
        assertDp("the content", 500, width("content"))
        assertFalse("not as if the person hid it", kept.zenMode)
    }

    @Test fun showingTheListShutsTheChatAndHidingItKeepsBoth() {
        start(841, 701)
        chat()
        val panel = shell()
        assertTrue(panel.sidebarHidden)
        rule.runOnIdle { panel.toggleSidebar() }
        rule.waitForIdle()
        assertTrue("the list is back", shows("list") && !shows("chat"))
        assertFalse(panel.sidebarHidden || kept.zenMode)
        chat()
        assertFalse(shows("list"))
        // Hidden by the person, then wanted again: in one tap too.
        chat(false)
        rule.runOnIdle { panel.toggleSidebar() }
        chat()
        assertTrue(kept.zenMode && shows("chat"))
        rule.runOnIdle { panel.toggleSidebar() }
        rule.waitForIdle()
        assertTrue(shows("list") && !kept.zenMode)
    }

    @Test fun allThreeStandWhereTheyFit() {
        start(1280)
        chat()
        assertDp("list", 360, width("list"))
        assertDp("chat", 360, width("chat"))
        assertTrue(shows("content"))
    }

    @Test fun aPageOverThemGivesTheListItsRoomBack() {
        start(841, 701)
        chat()
        rule.runOnIdle { nav.popBackStack() }
        rule.waitForIdle()
        assertTrue(shows("list"))
    }

    // Folding, turning, splitting.

    @Test fun foldingAndUnfoldingKeepsTheDraftTheScrollAndTheFocus() {
        start(832, 750)
        chat()
        rule.node("draft").performTextInput("Add sun cream")
        rule.runOnIdle { kotlinx.coroutines.runBlocking { scroll.scrollToItem(80) } }
        for ((width, height) in listOf(411 to 960, 832 to 750, 750 to 832, 960 to 411, 832 to 750)) {
            resize(width, height)
            assertTrue("$width", shows("chat"))
            rule.node("draft").assertTextContains("Add sun cream").assertIsFocused()
            assertEquals("$width", 80, scroll.firstVisibleItemIndex)
        }
        assertTrue(shows("content") && shows("chat"))
    }

    @Test fun foldedWhileWritingInTheContentThatStaysInFront() {
        start(832, 750)
        chat()
        rule.node("page").performTextInput("Day one")
        resize(411, 960)
        assertTrue("what they write in is what they see", shows("content") && !shows("chat"))
        rule.node("page").assertTextContains("Day one").assertIsFocused()
        assertFalse("the bar offers the chat", sidebar.shown)
        resize(832, 750)
        assertTrue("both again", shows("content") && shows("chat"))
        rule.node("page").assertIsFocused()
        resize(411, 960)
        chat()
        assertTrue("asked for, it comes over it", shows("chat"))
    }

    @Test fun halfOpenEachHasItsHalfAndNoDivider() {
        start(841, 701)
        chat()
        hinge = Hinge(420.dp, 420.dp, separating = true)
        rule.waitForIdle()
        assertDp("the chat's edge is the hinge", 421, rule.node("chat").bounds.left + 1.dp)
        assertTrue(rule.node("content").bounds.right <= 420.dp)
        assertFalse(shows(ContentTags.DIVIDER))
        hinge = hinge!!.copy(separating = false)
        rule.waitForIdle()
        val line = rule.node(ContentTags.DIVIDER).bounds
        assertTrue("flat, its target is off the crease: $line", line.right <= 420.dp || line.left >= 420.dp)
    }

    /** The list giving way and the pair standing up are each other's cause: a posture settles, in a layout or two. */
    @Test fun aPostureSettlesAtOnce() {
        start(841, 701)
        chat()
        val postures = listOf<Triple<Int, Int, Hinge?>>(
            Triple(411, 960, null),
            Triple(841, 701, Hinge(420.dp, 420.dp, separating = true)),
            Triple(841, 701, Hinge(420.dp, 420.dp, separating = false)),
            Triple(701, 841, null),
            Triple(1280, 800, null),
        )
        repeat(3) {
            for ((width, height, fold) in postures) {
                sizes.clear()
                rule.runOnIdle { size = DpSize(width.dp, height.dp); hinge = fold }
                rule.waitForIdle()
                assertTrue("$width x $height $fold: $sizes", sizes.values.all { it <= 2 })
                assertTrue("$width", shows("chat"))
                sizes.clear()
                rule.mainClock.advanceTimeBy(1_000)
                rule.waitForIdle()
                assertTrue("still at $width x $height: $sizes", sizes.isEmpty())
            }
        }
    }

    // The dividers.

    @Test fun draggingTheConversationsDividerResizesBothOnce() {
        start(1280)
        chat()
        val before = width("content")
        sizes.clear()
        drag(ContentTags.DIVIDER, by = -(100 + slop), end = false)
        assertTrue("one layout as the finger rests, none on its way: $sizes", (sizes["chat"] ?: 0) <= 1 && (sizes["content"] ?: 0) <= 1)
        assertTrue("lit while it is held", shows(LIT))
        rule.node(ContentTags.DIVIDER).performTouchInput { up() }
        rule.waitForIdle()
        assertDp("the chat", 460, width("chat"))
        assertDp("the content", before - 100.dp, width("content"))
        assertDp("the list stays", 360, width("list"))
        assertEquals(460f, kept.conversationPanelWidth!!, 1f)
        assertEquals("of its own", null, kept.homePanelWidth)
        assertFalse(shows(LIT))
    }

    @Test fun noPanelIsEverLost() {
        start(1280)
        chat()
        drag(ContentTags.DIVIDER, by = -900)
        assertDp("the content keeps a phone's width", 359, width("content"))
        drag(ContentTags.DIVIDER, by = 900)
        assertDp("and so does the chat", 340, width("chat"))
        drag(TabletShellTags.DIVIDER, by = 900)
        assertDp("the list at its widest", 480, width("list"))
        assertTrue(shows("chat") && width("content") >= 359.dp)
        drag(TabletShellTags.DIVIDER, by = -900)
        assertDp("and at its narrowest", 280, width("list"))
        assertEquals(280f, kept.homePanelWidth!!, .5f)
    }

    @Test fun aKeptWidthIsHeldToASmallerWindowAndComesBack() {
        start(1280)
        chat()
        drag(ContentTags.DIVIDER, by = -(150 + slop))
        assertDp("wide", 510, width("chat"))
        resize(800)
        assertDp("held", 440, width("chat"))
        resize(1280)
        assertDp("as it was dragged", 510, width("chat"))
    }

    @Test fun aDoubleTapResets() {
        start(1280)
        chat()
        drag(TabletShellTags.DIVIDER, by = 60 + slop)
        drag(ContentTags.DIVIDER, by = -(60 + slop))
        for (tag in listOf(TabletShellTags.DIVIDER, ContentTags.DIVIDER)) rule.node(tag).performTouchInput { twice(center) }
        rule.waitForIdle()
        assertDp("the list", 360, width("list"))
        assertDp("the chat", 360, width("chat"))
        assertEquals(null to null, kept.homePanelWidth to kept.conversationPanelWidth)
    }

    private fun TouchInjectionScope.twice(at: Offset) = repeat(2) { down(at); advanceEventTime(30); up(); advanceEventTime(100) }

    @Test fun mirroredTheyDragTheOtherWay() {
        direction = LayoutDirection.Rtl
        start(1280)
        chat()
        assertDp("the chat is at the left", 0, rule.node("chat").bounds.left)
        drag(ContentTags.DIVIDER, by = 100 + slop)
        assertDp("the chat", 460, width("chat"))
        drag(TabletShellTags.DIVIDER, by = 50 + slop)
        assertDp("the list", 310, width("list"))
    }

    /** All that is the panels' under the target stays theirs. */
    @Test fun tapsScrollsAndLongPressesBesideTheLineAreThePanels() {
        start(1280)
        chat()
        val divider = rule.node(ContentTags.DIVIDER)
        divider.performTouchInput { down(center + Offset(20f, 0f)); advanceEventTime(30); up() }
        assertEquals(listOf("row"), taps)
        divider.performTouchInput { twice(center + Offset(20f, 0f)) }
        rule.waitForIdle()
        assertEquals("two taps on a row are the row's", 3, taps.size)
        divider.performTouchInput { down(center + Offset(20f, 200f)); repeat(10) { moveBy(Offset(0f, -40f), 16) }; up() }
        rule.waitForIdle()
        assertTrue("it scrolls", scroll.firstVisibleItemIndex > 0)
        divider.performTouchInput { down(center + Offset(20f, 0f)); advanceEventTime(700); repeat(10) { moveBy(Offset(-20f, 0f), 16) }; up() }
        rule.waitForIdle()
        assertDp("held first, it is a selection's", 360, width("chat"))
        divider.performTouchInput { down(center + Offset(2f, 0f)); advanceEventTime(700); repeat(10) { moveBy(Offset(-(100f + slop) / 10, 0f), 16) }; up() }
        rule.waitForIdle()
        assertDp("on the line it is the divider's", 460, width("chat"))
    }

    @Test fun talkBackAdjustsAndResetsThem() {
        start(1280)
        chat()
        val divider = rule.onNode(hasContentDescription("Resize conversation") and SemanticsMatcher.keyIsDefined(SemanticsProperties.ProgressBarRangeInfo))
        divider.performSemanticsAction(SemanticsActions.SetProgress) { it(400f) }
        rule.waitForIdle()
        assertDp("the chat", 400, width("chat"))
        val reset = divider.fetchSemanticsNode().config[SemanticsActions.CustomActions].single()
        assertEquals("Reset width", reset.label)
        rule.runOnIdle { reset.action() }
        rule.waitForIdle()
        assertDp("as it comes", 360, width("chat"))
        rule.onNode(hasContentDescription("Resize sidebar")).assertExists()
    }

    @OptIn(androidx.compose.ui.test.ExperimentalTestApi::class)
    @Test fun aPointerOverTheLineLightsIt() {
        start(1280)
        chat()
        assertFalse(shows(LIT))
        rule.node(ContentTags.DIVIDER).performMouseInput { moveTo(center) }
        rule.waitForIdle()
        assertTrue(shows(LIT))
    }

    private var found: MainPanel? = null
    private fun shell(): MainPanel = found!!

    @Composable private fun SidebarToggle() { found = LocalMainPanel.current }
}
