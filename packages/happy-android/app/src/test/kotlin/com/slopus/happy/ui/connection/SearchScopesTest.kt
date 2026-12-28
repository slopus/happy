package com.slopus.happy.ui.connection

import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.search.SearchScope
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.TOLERANCE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.components.GlassBarTags
import com.slopus.happy.ui.node
import com.slopus.happy.ui.tablet.SidebarTags
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.ThemePreference
import kotlinx.coroutines.CompletableDeferred
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * What search looks in ([SearchScopeRow]): a row of five right under the open
 * field, over the results, that comes and goes with them; each 48 to the
 * finger and wholly in view once picked; and what picking one does.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class SearchScopesTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val home = SearchScopeSample()

    private fun show(home: SearchScopeSample = this.home, content: @Composable () -> Unit = { home.Home() }) =
        rule.setContent { HappyTheme(preference = ThemePreference.Light, content = content) }

    private fun open() {
        rule.node(AgentHomeTags.SEARCH).performClick()
        rule.waitForIdle()
    }

    private fun tab(scope: SearchScope) = rule.node(SearchScopeTags.scope(scope))

    /** Picks [scope], wherever the row is scrolled to: by its action, as TalkBack does, or with a [finger]. */
    private fun pick(scope: SearchScope, finger: Boolean = false) {
        if (finger) tab(scope).performClick() else tab(scope).performSemanticsAction(SemanticsActions.OnClick)
        rule.waitForIdle()
    }

    private fun type(text: String) {
        rule.node(AgentSearchTags.FIELD).performTextInput(text)
        rule.mainClock.advanceTimeBy(300)
        rule.waitForIdle()
    }

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
    private fun result(key: String) = exists(AgentSearchTags.result(key))
    private fun back() = rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }

    @Test
    fun theRowIsRightUnderTheFieldOverTheResults() {
        show()
        assertFalse("not at rest", exists(SearchScopeTags.ROW))
        open()
        val bar = rule.node(GlassBarTags.BAR).bounds
        val row = rule.node(SearchScopeTags.ROW).bounds
        assertDp("under the header's row", bar.bottom, row.top)
        assertDp("48 high", 48, row.height)
        assertDp("its first pill starts where the field does", rule.node(AgentSearchTags.PILL).bounds.left, rule.node(SearchScopeTags.pill(SearchScope.Everything)).bounds.left)
        assertDp("the results 8 under it", row.bottom + 8.dp, rule.node(AgentSearchTags.result("agent-at1")).bounds.top)
        // Everything, Channels, People, Agents, Artifacts, side by side.
        var end = 16.dp
        for (scope in SearchScope.entries) {
            val at = tab(scope).bounds
            assertDp("$scope follows", end, at.left)
            assertTrue("a finger's 48: $at", at.width >= 48.dp - TOLERANCE && at.height >= 48.dp - TOLERANCE)
            assertDp("a pill of 32", 32, rule.node(SearchScopeTags.pill(scope)).bounds.height)
            end = at.right
        }
        for ((scope, word) in SearchScope.entries.zip(listOf("Everything", "Channels", "People", "Agents", "Artifacts")))
            rule.onNode(hasTestTag(SearchScopeTags.scope(scope))).assertTextContains(word)
    }

    @Test
    fun talkBackHearsATabAndWhichIsPicked() {
        show()
        open()
        for (scope in SearchScope.entries) tab(scope).assert(SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Tab))
        tab(SearchScope.Everything).assertIsSelected()
        pick(SearchScope.Agents)
        for (scope in SearchScope.entries) if (scope == SearchScope.Agents) tab(scope).assertIsSelected() else tab(scope).assertIsNotSelected()
    }

    /** Picked, each is wholly in view inside the row, whichever way it reads. */
    private fun assertEachComesIntoView(width: Int) {
        open()
        for (scope in SearchScope.entries + SearchScope.entries.reversed()) {
            pick(scope)
            val at = tab(scope).bounds
            assertTrue("$scope at $at", at.left >= 0.dp - TOLERANCE && at.right <= width.dp + TOLERANCE)
        }
    }

    @Test @Config(qualifiers = "w320dp-h568dp-xhdpi")
    fun onASmallPhoneThePickedOneScrollsIntoView() {
        show()
        assertEachComesIntoView(320)
        pick(SearchScope.Artifacts)
        assertTrue("it scrolled", tab(SearchScope.Everything).bounds.left < 0.dp)
    }

    @Test @Config(qualifiers = "w320dp-h568dp-xhdpi")
    fun rightToLeftItStartsAtTheRight() {
        show { CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) { home.Home() } }
        open()
        assertDp("the first at the right", 320 - 16, tab(SearchScope.Everything).bounds.right)
        assertTrue(tab(SearchScope.Channels).bounds.right <= tab(SearchScope.Everything).bounds.left + TOLERANCE)
        pick(SearchScope.Artifacts)
        assertTrue("whole: ${tab(SearchScope.Artifacts).bounds}", tab(SearchScope.Artifacts).bounds.left >= 0.dp)
    }

    @Test @Config(qualifiers = "w320dp-h568dp-xhdpi")
    fun largeTextGrowsTheRowAndMovesTheResultsDown() {
        show { CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, 2f)) { home.Home() } }
        assertEachComesIntoView(320)
        val row = rule.node(SearchScopeTags.ROW).bounds
        assertTrue("taller: $row", row.height > 60.dp)
        assertDp("the results still under it", row.bottom + 8.dp, rule.node(AgentSearchTags.result("agent-at1")).bounds.top)
    }

    /** Unfolded, the row stands on the content column, its first pill on the field's edge. */
    @Test @Config(qualifiers = "w750dp-h832dp-xhdpi")
    fun unfoldedItIsOnTheFieldsColumn() {
        show()
        open()
        assertDp("the field's edge", rule.node(AgentSearchTags.PILL).bounds.left, rule.node(SearchScopeTags.pill(SearchScope.Everything)).bounds.left)
    }

    @Test @Config(qualifiers = "w1280dp-h800dp-xhdpi")
    fun inTheTabletsSidebarItIsUnderItsField() {
        show { home.Sidebar() }
        rule.node(SidebarTags.SEARCH).performClick()
        rule.waitForIdle()
        val row = rule.node(SearchScopeTags.ROW).bounds
        assertDp("under the field", rule.onNode(hasTestTag(AgentSearchTags.RESULTS), useUnmergedTree = true).bounds.top, row.top)
        assertDp("the sidebar's width", 340, row.width)
        assertDp("the results 8 under it", row.bottom + 8.dp, rule.node(AgentSearchTags.result("agent-at1")).bounds.top)
        pick(SearchScope.Artifacts)
        assertTrue(tab(SearchScope.Artifacts).bounds.right <= 340.dp + TOLERANCE)
        rule.node(SidebarTags.SEARCH_CANCEL).performClick()
        rule.waitForIdle()
        assertFalse(exists(SearchScopeTags.ROW))
    }

    /** Tall, so every result is on screen. */
    @Test @Config(qualifiers = "w411dp-h1600dp-xhdpi")
    fun pickingKeepsTheQueryAndTheKeyboardAndAsksAgain() {
        show()
        open()
        type("re")
        assertEquals(listOf("re" to SearchScope.Everything), home.asked)
        assertTrue(result("channel:c8") && result("user:u9") && result("agent:ab9"))
        pick(SearchScope.Channels, finger = true)
        rule.mainClock.advanceTimeBy(300)
        rule.waitForIdle()
        assertEquals("re" to SearchScope.Channels, home.asked.last())
        rule.node(AgentSearchTags.FIELD).assertIsFocused()
        rule.node(AgentSearchTags.FIELD).assertTextContains("re")
        // The phone's own channels, the server's, and what was said in one.
        assertTrue(listOf("channel:c1", "channel:c2", "channel:c8", "message:c0:m1").all(::result))
        assertFalse(listOf("user:u9", "agent:ab9", "message:at1:m2", "document:r1").any(::result))
        // Every keystroke goes on in the scope.
        type("l")
        assertEquals("rel" to SearchScope.Channels, home.asked.last())
    }

    @Test
    fun eachOpensWhereItLives() {
        show()
        open()
        type("re")
        fun open(scope: SearchScope, key: String): String {
            pick(scope)
            rule.mainClock.advanceTimeBy(300)
            rule.waitForIdle()
            rule.node(AgentSearchTags.result(key)).performClick()
            rule.waitForIdle()
            return home.opened.last()
        }
        assertEquals("message m1 in c0", open(SearchScope.Channels, "message:c0:m1"))
        assertEquals("channel c1", open(SearchScope.Channels, "channel:c1"))
        assertEquals("channel c8", open(SearchScope.Channels, "channel:c8"))
        assertEquals("person u0", open(SearchScope.People, "user:u0"))
        assertEquals("person u9", open(SearchScope.People, "user:u9"))
        assertEquals("agent ab9", open(SearchScope.Agents, "agent:ab9"))
        assertEquals("artifact r0", open(SearchScope.Artifacts, "artifact:r0"))
    }

    /** An answer that comes after the person moved on, to another scope or another query, never shows; coming back asks again. */
    @Test
    fun aLateAnswerNeverShows() {
        val late = CompletableDeferred<Unit>()
        home.held["re" to SearchScope.Everything] = late
        show()
        open()
        type("re")
        pick(SearchScope.People)
        rule.mainClock.advanceTimeBy(300)
        rule.waitForIdle()
        assertTrue(result("user:u9"))
        late.complete(Unit)
        rule.waitForIdle()
        assertFalse(listOf("channel:c8", "agent:ab9", "message:c0:m1").any(::result))
        // The last scope's own answer doesn't stand in for the next one's.
        val agents = CompletableDeferred<Unit>()
        home.held["re" to SearchScope.Agents] = agents
        pick(SearchScope.Agents)
        rule.mainClock.advanceTimeBy(300)
        rule.waitForIdle()
        assertFalse(result("user:u9") || result("agent:ab9"))
        assertTrue("the phone's own meanwhile", result("agent:aa1"))
        agents.complete(Unit)
        rule.waitForIdle()
        assertTrue(result("agent:ab9"))
    }

    @Test
    fun aNewScopeStartsAtItsTop() {
        val many = SearchScopeSample.many()
        show(many) { many.Home() }
        open()
        pick(SearchScope.Agents)
        val results = rule.onNode(androidx.compose.ui.test.hasScrollToIndexAction() and androidx.compose.ui.test.hasAnyAncestor(hasTestTag(AgentSearchTags.RESULTS)), useUnmergedTree = true)
        results.performScrollToIndex(30)
        rule.waitForIdle()
        pick(SearchScope.Everything)
        assertDp("at its top", rule.node(SearchScopeTags.ROW).bounds.bottom + 8.dp, rule.node(AgentSearchTags.result("agent-at0")).bounds.top)
        pick(SearchScope.Agents)
        rule.waitForIdle()
        assertDp("and again", rule.node(SearchScopeTags.ROW).bounds.bottom + 8.dp, rule.node(AgentSearchTags.result("agent:at0")).bounds.top)
    }

    @Test
    fun untypedAScopeListsItsKindAndClosingGoesBackToEverything() {
        show()
        open()
        assertTrue("recents", result("agent-at1"))
        pick(SearchScope.People)
        assertTrue((0..3).all { result("user:u$it") })
        assertTrue("nobody was asked", home.asked.isEmpty())
        pick(SearchScope.Artifacts)
        assertTrue(result("artifact:r0") && !result("user:u0"))
        back()
        rule.waitForIdle()
        assertFalse(exists(SearchScopeTags.ROW))
        open()
        tab(SearchScope.Everything).assertIsSelected()
        assertTrue(result("agent-at1") && !result("artifact:r0"))
    }

    /** Coming back from what a result opened, or after the phone let go of the app, the scope is as it was, and in view. */
    @Test @Config(qualifiers = "w320dp-h568dp-xhdpi")
    fun itIsKeptWithTheSearch() {
        val tester = StateRestorationTester(rule)
        tester.setContent { HappyTheme(preference = ThemePreference.Light) { home.Home() } }
        open()
        pick(SearchScope.Artifacts)
        tester.emulateSavedInstanceStateRestore()
        rule.waitForIdle()
        tab(SearchScope.Artifacts).assertIsSelected()
        assertTrue(tab(SearchScope.Artifacts).bounds.let { it.left >= 0.dp && it.right <= 320.dp + TOLERANCE })
    }

    /** The row stands still where it ends while the pill travels, there as long as the results are. */
    @Test
    fun itComesAndGoesWithTheResults() {
        show()
        val foot = rule.node(GlassBarTags.BAR).bounds.bottom
        rule.mainClock.autoAdvance = false
        rule.node(AgentHomeTags.SEARCH).performClick()
        repeat(30) {
            rule.mainClock.advanceTimeByFrame()
            rule.waitForIdle()
            assertEquals(exists(AgentSearchTags.RESULTS), exists(SearchScopeTags.ROW))
            if (exists(SearchScopeTags.ROW)) assertDp("still", foot, rule.node(SearchScopeTags.ROW).bounds.top)
        }
        rule.mainClock.advanceTimeBy(1_000)
        back()
        repeat(60) {
            rule.mainClock.advanceTimeByFrame()
            rule.waitForIdle()
            assertEquals(exists(AgentSearchTags.RESULTS), exists(SearchScopeTags.ROW))
        }
        assertFalse(exists(SearchScopeTags.ROW))
        rule.mainClock.autoAdvance = true
    }

    @Test
    fun withAnimationsOffItIsThereAndGoesToo() {
        Settings.Global.putFloat(rule.activity.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 0f)
        try {
            show()
            open()
            pick(SearchScope.Artifacts)
            assertTrue(result("artifact:r0"))
            back()
            rule.waitForIdle()
            assertFalse(exists(SearchScopeTags.ROW))
        } finally {
            Settings.Global.putFloat(rule.activity.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f)
        }
    }
}
