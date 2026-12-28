package com.slopus.happy.ui.spaces

import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.ui.unit.dp
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.input.InputModeManager
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.LayoutDirection
import com.slopus.happy.ui.connection.AgentHomeList
import com.slopus.happy.ui.connection.agentHomeItems
import androidx.compose.material3.DrawerState
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.lifecycle.SavedStateHandle
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedSection
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.artifacts.ArtifactCatalogFeed
import com.slopus.happy.ui.artifacts.ArtifactsScreen
import com.slopus.happy.ui.artifacts.ArtifactsTags
import kotlinx.coroutines.runBlocking
import com.slopus.happy.agent.Wire
import com.slopus.happy.spaces.Space
import com.slopus.happy.spaces.SpaceMemoryAccess
import com.slopus.happy.spaces.SpacePage
import com.slopus.happy.spaces.SpaceTarget
import com.slopus.happy.ui.cards.CardListSpec
import com.slopus.happy.ui.browser.BrowserAppMode.Sides
import com.slopus.happy.ui.browser.SpaceInsets
import com.slopus.happy.spaces.SpaceResult
import com.slopus.happy.spaces.SpacesPage
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.connection.AgentDrawerItems
import com.slopus.happy.ui.connection.AgentHomeLayoutTest
import com.slopus.happy.ui.connection.AgentSearchTags
import com.slopus.happy.ui.connection.panelKey
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.tablet.MainPanelKey
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class SpacesLayoutTest {
    @get:Rule val rule = createComposeRule()
    private val first = Space("lunchballot0000000000001", "html", "Lunch ballot", "1", "rev", 1, null, joined = true)
    private val other = first.copy(id = "lunchballot0000000000002", title = "Reading list", joined = false)

    @Test fun onlyExplicitOpensChangeRecencyAndRefreshOrBackCannotRestoreRemovedShortcuts() = runBlocking {
        val catalog = AgentHomeLayoutTest.catalog(Wire.bootstrap())
        val shortcuts = OpenedSpaces("c1")
        fun feed(id: String = "c1", available: Boolean = true) = shortcuts.attach(
            AgentFeed.derive(catalog, spaces = available, plugins = true, feedUnread = 2), id,
        )
        fun places() = AgentDrawerItems.of(feed()).places
        val baseline = listOf(MainPanelKey.FEED, MainPanelKey.ARTIFACTS, MainPanelKey.PLUGINS)
        val keyA = MainPanelKey.space(first.id)
        val keyB = MainPanelKey.space(other.id)
        val a = SpacePage(first, false, 1, first.title, setOf("index.html"))
        val b = SpacePage(other, false, 1, other.title, setOf("index.html"))
        val preview = a.copy(space = first.copy(draftVersion = 2), preview = true, number = 2)
        val originalA = SavedStateHandle()
        val originalB = SavedStateHandle()
        val reopenedA = SavedStateHandle()
        fun order(vararg ids: String) {
            val wanted = baseline + ids.toList()
            assertEquals(wanted, places().map { it.panelKey() })
            assertEquals(wanted, feed().rows.mapNotNull { it.panelKey() })
        }
        order()
        shortcuts.opened(originalA, a)
        order(keyA)
        shortcuts.opened(originalB, b)
        order(keyB, keyA)
        shortcuts.opened(originalA, a.copy(number = 3)) // returning to an older entry
        order(keyB, keyA)
        shortcuts.opened(reopenedA, preview)
        order(keyA, keyB)
        assertTrue((places()[baseline.size] as AgentFeedRow.OpenSpace).preview)
        assertEquals(baseline, AgentDrawerItems.of(feed("other")).places.map { it.panelKey() })
        assertEquals(baseline, AgentDrawerItems.of(feed(available = false)).places.map { it.panelKey() })
        shortcuts.refresh { if (it == first.id) first.copy(title = "New title") else other }
        assertEquals(AgentFeedRow.OpenSpace(first.id, "New title", false), places()[baseline.size])
        shortcuts.opened(originalB, b)
        order(keyA, keyB)
        shortcuts.refresh { id ->
            if (id == first.id) { shortcuts.remove(id); first } else other
        }
        order(keyB)
        shortcuts.opened(originalA, a)
        shortcuts.opened(reopenedA, preview)
        shortcuts.refresh { other }
        order(keyB)
        shortcuts.opened(SavedStateHandle(), a)
        order(keyA, keyB)
        shortcuts.refresh { if (it == first.id) throw AgentApiException(404, null, null) else other }
        order(keyB)
    }

    @Test fun sidebarFollowsAllBotsAndPrecedesTasksEvenWhenThereAreNoBots() {
        for (withBots in listOf(true, false)) {
            val bots = if (!withBots) emptyList() else listOf(
                Wire.bot("b1", "Happy", Wire.agent("ab1")), Wire.bot("b2", "Helper", Wire.agent("ab2")),
            )
            val catalog = AgentHomeLayoutTest.catalog(Wire.bootstrap(
                bots = bots,
                tasks = listOf(Wire.task("t1", "Plan lunch", Wire.agent("at1"))),
                memberships = listOf(Wire.membership("t1", "1")),
            ))
            val home = AgentFeed.derive(catalog, spaces = true, feedUnread = 2)
            val shortcuts = OpenedSpaces("c1")
            val original = home.rows.mapNotNull { it.panelKey() }
            val before = listOf(MainPanelKey.FEED, MainPanelKey.ARTIFACTS) + if (withBots) {
                listOf(MainPanelKey.conversation("ab1"), MainPanelKey.conversation("ab2"))
            } else emptyList()
            assertEquals(before + MainPanelKey.conversation("at1"), original)
            assertSame(home, shortcuts.attach(home, "c1"))
            shortcuts.opened(SavedStateHandle(), SpacePage(first, false, 1, first.title, setOf("index.html")))
            val listed = shortcuts.attach(home, "c1")
            assertEquals(before + MainPanelKey.space(first.id) + MainPanelKey.conversation("at1"), listed.rows.mapNotNull { it.panelKey() })
            val sections = listed.rows.filterIsInstance<AgentFeedRow.Section>().map { it.section }
            // Bots' heading stays with no bots (its + may make the first), so the Spaces follow it either way.
            assertEquals(AgentFeedSection.Bots, sections[sections.indexOf(AgentFeedSection.Spaces) - 1])
            assertEquals(AgentFeedSection.Tasks, sections[sections.indexOf(AgentFeedSection.Spaces) + 1])
            shortcuts.remove(first.id)
            assertSame(home, shortcuts.attach(home, "c1"))
        }
    }

    @Test fun swipingRevealsRemovalAndAccessibleActionsRemoveOnlyTheChosenShortcut() {
        var taps = 0
        val shortcuts = OpenedSpaces("c1")
        val catalog = AgentHomeLayoutTest.catalog(Wire.bootstrap())
        val feed = AgentFeed.derive(catalog, spaces = true, feedUnread = 1)
        for (space in listOf(other, first)) {
            shortcuts.opened(SavedStateHandle(), SpacePage(space, false, 1, space.title, setOf("index.html")))
        }
        rule.setHappyContent {
            CompositionLocalProvider(LocalOpenedSpaces provides shortcuts) {
                com.slopus.happy.ui.connection.AgentDrawer(
                    "Example", com.slopus.happy.ui.home.AccountMenu(emptyList()),
                    AgentDrawerItems.of(withOpenedSpaces(feed, "c1")), AgentDrawerItems.HOME,
                    {}, {}, {}, { taps++ }, {},
                )
            }
        }
        val heading = rule.onNodeWithText("Spaces").assertIsDisplayed()
        val row = rule.node("space.shortcut.${first.id}")
        val remove = rule.onNodeWithText("Remove")
        assertTrue(heading.bounds.top < row.bounds.top)
        assertTrue(row.bounds.top < rule.onNodeWithText("Reading list").bounds.top)
        assertTrue(rule.onNodeWithText("Artifacts").bounds.bottom <= heading.bounds.top)
        remove.assertDoesNotExist()
        row.performTouchInput { click() }
        assertEquals(1, taps)
        row.performTouchInput { down(center); moveBy(Offset(-width * 0.4f, 0f)); cancel() }
        remove.assertDoesNotExist()
        row.performTouchInput { swipeLeft(startX = width * 0.75f, endX = width * 0.67f) }
        remove.assertDoesNotExist()
        row.performTouchInput { swipeLeft() }
        remove.assertHasClickAction().assertIsDisplayed()
        row.performTouchInput { swipeRight() }
        remove.assertDoesNotExist()
        row.performTouchInput { swipeLeft() }
        row.performTouchInput { click() }
        remove.assertDoesNotExist()
        row.performTouchInput { swipeLeft() }
        remove.performClick()
        rule.onNodeWithText("Lunch ballot").assertDoesNotExist()
        assertEquals(1, taps)
        val remaining = rule.onNodeWithText("Reading list").assertIsDisplayed()
        val custom = remaining.fetchSemanticsNode().config[SemanticsActions.CustomActions]
        rule.runOnIdle { assertTrue(custom.single { it.label == "Remove from sidebar, Reading list" }.action()) }
        heading.assertDoesNotExist()
        rule.onNodeWithText("Home").assertIsDisplayed()
        assertSame(feed, shortcuts.attach(feed, "c1"))
        assertTrue(first.joined == true)
    }

    @Test fun verticalDragsScrollAndTheDrawerStillClosesOutsideShortcutRows() {
        val shortcuts = OpenedSpaces("c1")
        val catalog = AgentHomeLayoutTest.catalog(Wire.bootstrap())
        val feed = AgentFeed.derive(catalog, spaces = true)
        for (i in 20 downTo 1) {
            val item = first.copy(id = "lunchballot" + i.toString().padStart(13, '0'), title = "Shortcut $i")
            shortcuts.opened(SavedStateHandle(), SpacePage(item, false, 1, item.title, setOf("index.html")))
        }
        lateinit var drawer: DrawerState
        rule.setHappyContent {
            drawer = rememberDrawerState(DrawerValue.Open)
            CompositionLocalProvider(LocalOpenedSpaces provides shortcuts) {
                ModalNavigationDrawer(drawerState = drawer, drawerContent = {
                    com.slopus.happy.ui.connection.AgentDrawer(
                        "Example", com.slopus.happy.ui.home.AccountMenu(emptyList()),
                        AgentDrawerItems.of(withOpenedSpaces(feed, "c1")), AgentDrawerItems.HOME,
                        {}, {}, {}, { fail("Swipe must not open a Space") }, {},
                    )
                }) {}
            }
        }
        val row = rule.node("space.shortcut.${first.id}")
        row.performTouchInput { swipeLeft() }
        rule.onNodeWithText("Remove").assertIsDisplayed()
        assertTrue(drawer.isOpen)
        row.performTouchInput { swipeRight() }
        rule.onNodeWithText("Remove").assertDoesNotExist()
        val lower = rule.onNodeWithText("Shortcut 4")
        val start = lower.bounds.top
        row.performTouchInput { swipe(center, center - Offset(0f, height * 2f), durationMillis = 650) }
        rule.waitForIdle()
        assertTrue(lower.bounds.top < start)
        rule.onNodeWithText("Remove").assertDoesNotExist()
        assertTrue(drawer.isOpen)
        rule.node(com.slopus.happy.ui.connection.AgentDrawerTags.HEADER).performTouchInput { swipeLeft() }
        rule.waitForIdle()
        assertTrue(drawer.isClosed)
    }

    @Test @Config(qualifiers = "w1280dp-h800dp-xhdpi")
    fun tabletFiltersUseTheSameCenteredColumnAsTheCards() {
        rule.setHappyContent {
            com.slopus.happy.ui.layout.ProvideWindowLayout {
                ArtifactsScreen(ArtifactCatalogFeed.State(loaded = true), {}, {}, spaces = { query ->
                    SpacesScreen(SpaceList(SpacesPage(listOf(first)), SpacesPage(emptyList())), query,
                        emptyMap(), {}, { _, _ -> }, {}, {})
                })
            }
        }
        rule.node(ArtifactsTags.SPACES).performClick()
        val firstCard = rule.node("space.row.${first.id}").bounds
        assertTrue(firstCard.left.value > 16f)
        assertEquals(firstCard.left + CardListSpec.side, rule.node(ArtifactsTags.RECENT).bounds.left)
    }

    @Test fun restoringPointersReauthorizesBeforeShowingNamesAndNeverResurrectsARemoval() = runBlocking {
        val feed = AgentFeed.derive(AgentHomeLayoutTest.catalog(Wire.bootstrap()), spaces = true)
        val before = OpenedSpaces("c1")
        val page = SpacePage(first.copy(draftVersion = 2), true, 2, first.title, setOf("index.html"))
        val entry = SavedStateHandle()
        before.opened(entry, page)
        val data = before.saved("scope")
        assertFalse(data.contains(first.title))
        assertNull(OpenedSpaces.restore("c2", "other", data))
        val restored = requireNotNull(OpenedSpaces.restore("c1", "scope", data))
        fun shortcuts() = restored.attach(feed, "c1").rows.filterIsInstance<AgentFeedRow.OpenSpace>()
        assertTrue(shortcuts().isEmpty())
        restored.refresh { first }
        assertEquals(AgentFeedRow.OpenSpace(first.id, first.title, false), shortcuts().single())
        restored.opened(entry, page)
        assertFalse(shortcuts().single().preview)
        restored.revealed = first.id
        restored.refresh { throw AgentApiException(403, null, null) }
        assertNull(restored.revealed)
        assertTrue(shortcuts().isEmpty())
        restored.opened(entry, page)
        assertEquals(first.id, shortcuts().single().id)
        restored.remove(first.id, now = 1000)
        restored.lostAccess(first.id)
        restored.opened(entry, page)
        assertTrue(shortcuts().isEmpty())
        assertFalse(restored.allowOpen(1399))
        assertTrue(restored.allowOpen(1400))
        val reset = OpenedSpaces("c1")
        reset.opened(entry, page)
        assertEquals(1, reset.attach(feed, "c1").rows.filterIsInstance<AgentFeedRow.OpenSpace>().size)
    }

    @OptIn(ExperimentalTestApi::class)
    @Test fun tabletRowsMirrorTheirGestureAndOfferLongPressAndKeyboardRemoval() {
        val feed = AgentFeed.derive(AgentHomeLayoutTest.catalog(Wire.bootstrap()), spaces = true)
        val shortcuts = OpenedSpaces("c1")
        val page = SpacePage(first, false, 1, first.title, setOf("index.html"))
        shortcuts.opened(SavedStateHandle(), page.copy(space = other, title = other.title))
        shortcuts.opened(SavedStateHandle(), page)
        var taps = 0
        lateinit var mode: InputModeManager
        rule.setHappyContent {
            mode = androidx.compose.ui.platform.LocalInputModeManager.current
            CompositionLocalProvider(LocalOpenedSpaces provides shortcuts, LocalLayoutDirection provides LayoutDirection.Rtl) {
                AgentHomeList(agentHomeItems(withOpenedSpaces(feed, "c1")), rememberLazyListState(), {}, PaddingValues(0.dp),
                    onOpenSpace = { _, _ -> taps++ })
            }
        }
        val row = rule.node("space.shortcut.${first.id}")
        row.performTouchInput { click() }
        assertEquals(1, taps)
        row.performTouchInput { down(center); moveBy(Offset(width * 0.4f, 0f)); cancel() }
        rule.onNodeWithText("Remove").assertDoesNotExist()
        row.performTouchInput { swipeRight(startX = width * 0.15f, endX = width * 0.8f) }
        rule.waitForIdle()
        assertEquals("RTL gesture", first.id, shortcuts.revealed)
        val action = rule.onNodeWithText("Remove").assertIsDisplayed()
        assertTrue(action.bounds.right < row.bounds.left + row.bounds.width / 2)
        row.performTouchInput { swipeLeft(startX = width * 0.8f, endX = width * 0.15f) }
        action.assertDoesNotExist()
        row.performTouchInput { longClick() }
        action.assertIsDisplayed()
        assertEquals(1, taps)
        row.performTouchInput { click() }
        action.assertDoesNotExist()
        val label = rule.onNodeWithText(first.title)
        rule.runOnIdle { mode.requestInputMode(InputMode.Keyboard) }
        label.performSemanticsAction(SemanticsActions.RequestFocus).assertIsFocused()
        label.performKeyInput { pressKey(Key.Delete) }
        action.assertIsDisplayed().performClick()
        rule.waitForIdle()
        rule.node("space.shortcut.${other.id}").performTouchInput { click() }
        assertEquals(1, taps)
        assertNull(shortcuts.revealed)
    }

    @Test fun backgroundRefreshLeavesCatalogActionsAvailableAndBlocksOnlyPaging() {
        var joined = false
        rule.setHappyContent {
            SpacesScreen(SpaceList(SpacesPage(emptyList()), SpacesPage(listOf(other), "more")), "", emptyMap(), {},
                { _, change -> joined = change }, { fail() }, {}, loading = true)
        }
        rule.node("space.join.${other.id}").assertIsEnabled().performClick()
        assertTrue(joined)
        rule.onNodeWithText("Load more", ignoreCase = true).assertIsNotEnabled()
        rule.onNodeWithContentDescription("More options").performClick()
        rule.onNodeWithText("Memory access").assertExists()
    }

    @Test fun onlyTheAreaUnderRemoveIsProtectedWhenATaskMovesIntoTheGap() {
        val shortcuts = OpenedSpaces("c1")
        val feed = AgentFeed.derive(AgentHomeLayoutTest.catalog(Wire.bootstrap(
            tasks = listOf(Wire.task("t1", "Plan lunch", Wire.agent("at1"))),
            memberships = listOf(Wire.membership("t1", "1")),
        )), spaces = true)
        var taps = 0
        rule.setHappyContent {
            CompositionLocalProvider(LocalOpenedSpaces provides shortcuts) {
                AgentHomeList(agentHomeItems(feed), rememberLazyListState(), { taps++ }, PaddingValues(0.dp))
            }
        }
        val task = rule.onNodeWithText("Plan lunch")
        val box = task.fetchSemanticsNode().boundsInRoot
        rule.runOnIdle { shortcuts.remove(first.id, bounds = box) }
        task.performTouchInput { click() }
        assertEquals(0, taps)
        assertFalse(shortcuts.guards(Offset(-1f, -1f)))
        rule.runOnIdle { shortcuts.remove(first.id, now = android.os.SystemClock.uptimeMillis() - 401, bounds = box) }
        task.performTouchInput { click() }
        assertEquals(1, taps)
    }

    @Test fun noSpacesFilterOnServersWithoutSpaces() {
        rule.setHappyContent { ArtifactsScreen(ArtifactCatalogFeed.State(loaded = true), {}, {}) }
        rule.onNodeWithTag(ArtifactsTags.SPACES).assertDoesNotExist()
        rule.onNodeWithTag(ArtifactsTags.RECENT).assertDoesNotExist()
    }

    @Test fun theResultKeepsTheTranscriptInsetsAndOpensThePreview() {
        val result = SpaceResult(first.id, first.title, true, 2)
        var opened: SpaceResult? = null
        rule.setHappyContent { SpaceCard(result, { opened = it }) }
        val card = rule.node("space.card")
        assertDp("left", 16, card.bounds.left)
        assertDp("width", 379, card.bounds.width)
        assertDp("height", 64, card.bounds.height)
        card.performClick()
        assertEquals(result, opened)
    }

    @Test fun tappingMembershipDoesNotOpenTheAppAndSearchUsesTheBar() {
        var opened: Space? = null
        var change: Pair<String, Boolean>? = null
        var typed = ""
        rule.setHappyContent {
            ArtifactsScreen(ArtifactCatalogFeed.State(loaded = true), {}, {}, spaces = { query ->
                typed = query
                SpacesScreen(SpaceList(SpacesPage(listOf(first)), SpacesPage(listOf(other))), query,
                    emptyMap(), { opened = it }, { space, join -> change = space.id to join }, {}, {})
            })
        }
        rule.onNodeWithText("Artifacts").assertExists()
        rule.node(ArtifactsTags.RECENT).assertIsSelected()
        rule.node(ArtifactsTags.SPACES).performClick().assertIsSelected()
        val row = rule.node("space.row.${first.id}")
        assertEquals(row.bounds.left + CardListSpec.side, rule.node(ArtifactsTags.RECENT).bounds.left)
        assertDp("row", 68, row.bounds.height)
        val join = rule.node("space.join.${other.id}")
        assertDp("tap", 48, join.bounds.height)
        join.performClick()
        assertNull(opened)
        assertEquals(other.id to true, change)
        rule.node("space.join.${first.id}").performClick()
        assertEquals(first.id to false, change)
        rule.onNodeWithText("Lunch ballot").performClick()
        assertEquals(first, opened)
        rule.node(ArtifactsTags.SEARCH).performClick()
        rule.node(AgentSearchTags.FIELD).performTextInput("read")
        rule.waitForIdle()
        assertEquals("read", typed)
        rule.node(ArtifactsTags.RECENT).performClick().assertIsSelected()
        rule.onNodeWithText("Lunch ballot").assertDoesNotExist()
    }

    @Test fun aManagerCanPublishFromTheCatalogAfterConfirmation() {
        val owner = first.copy(sharing = Space.Sharing("users"), draftVersion = 2)
        var published = false
        rule.setHappyContent {
            SpaceMenu(owner, emptyMap(), false, {}, {}, { published = it }, {}, {})
        }
        rule.onNodeWithContentDescription("More options").performClick()
        rule.onNodeWithText("Manage access").assertExists()
        rule.onNodeWithText("Publish draft").performClick()
        assertFalse(published)
        rule.onNode(hasText("Publish draft") and hasClickAction()).performClick()
        assertTrue(published)
    }

    @Test fun sharedResultsNeverGrantManagement() {
        rule.setHappyContent {
            SpaceMenu(first, emptyMap(), false, {}, {}, {}, {}, {})
        }
        rule.onNodeWithContentDescription("More options").performClick()
        rule.onNodeWithText("Fork as private draft").assertExists()
        rule.onNodeWithText("Memory access").assertExists()
        rule.onNodeWithText("Manage access").assertDoesNotExist()
        rule.onNodeWithText("Publish draft").assertDoesNotExist()
    }

    @Test fun liveAndPreviewAccessAndPreviewLaunchBelongToTheRow() {
        val owner = first.copy(sharing = Space.Sharing("users"), draftVersion = 2)
        var request: SpaceTarget? = null
        var opened: Space? = null
        rule.setHappyContent {
            SpacesScreen(SpaceList(SpacesPage(listOf(owner)), SpacesPage(emptyList())), "", emptyMap(), {},
                { _, _ -> fail() }, {}, {}, onPreview = { opened = it }, onMemory = { request = it })
        }
        for (preview in listOf(false, true)) {
            rule.onNodeWithContentDescription("More options").performClick()
            rule.onNodeWithText(if (preview) "Preview Memory access" else "Memory access").performClick()
            assertEquals(SpaceTarget(owner, preview), request)
            assertNull(opened)
        }
        rule.onNodeWithContentDescription("More options").performClick()
        rule.onNodeWithText("Preview draft").performClick()
        assertEquals(owner, opened)
    }

    @Test fun insetScriptCarriesOnlyFiniteLengthsAndTargetsTheMainSpaceFrame() {
        val script = SpaceInsets.script("http://a.happy-artifact.invalid", Sides(64.5f, -1f, Float.NaN, Float.POSITIVE_INFINITY))
        assertTrue(script.contains("{top:64.5,right:0.0,bottom:0.0,left:0.0}"))
        assertTrue(script.contains("window !== window.top"))
        assertTrue(script.contains("http://a.happy-artifact.invalid"))
        assertTrue(script.indexOf("root.style.setProperty") in 1 until script.indexOf("window.dispatchEvent"))
        assertTrue(script.contains("happy:insetschange"))
        assertFalse(script.contains("postMessage"))
    }

    @Test fun fullScreenBackGivesThePageSafeInsetsWithoutRecreatingIt() {
        var safe by mutableStateOf(Sides(22f, 3f, 18f, 6f))
        var exits = 0
        var delivered: SpaceInsets? = null
        rule.setHappyContent {
            SpaceFrame(safe, { exits++ }) { delivered = it }
        }
        val initial = requireNotNull(delivered)
        val back = rule.node("space.back")
        assertDp("full width", 411, rule.node("space.viewer").bounds.width)
        assertDp("touch target", 48, back.bounds.height)
        assertDp("top", 30, back.bounds.top)
        assertDp("left", 14, back.bounds.left)
        assertEquals(Sides(86f, 3f, 18f, 6f), initial.sides)
        rule.onNodeWithContentDescription("More options").assertDoesNotExist()
        rule.onNodeWithContentDescription("Refresh").assertDoesNotExist()
        rule.runOnIdle { safe = Sides(0f, 23f, 7f, 1f) }
        rule.waitForIdle()
        assertSame(initial, delivered)
        assertEquals(Sides(64f, 23f, 7f, 1f), initial.sides)
        rule.onNodeWithContentDescription("Back").performClick()
        assertEquals(1, exits)
    }

    @Test fun previewWritesNeedConsentWithARealDataWarning() {
        val page = SpaceTarget(first.copy(draftVersion = 2), true)
        var change: Boolean? = null
        rule.setHappyContent {
            SpaceMemoryDialog(page, read = { SpaceMemoryAccess(true, true, false) }, dismiss = {}, change = { change = it })
        }
        rule.onNodeWithText("Preview Memory access").assertIsDisplayed()
        rule.onNodeWithText("this preview affect your team’s real Memory", substring = true).assertIsDisplayed()
        rule.onNodeWithText("this and future versions", substring = true).assertExists()
        assertNull(change)
        rule.onNodeWithText("Allow writes").performClick()
        assertEquals(true, change)
    }

    @Test fun aMemberCanRevokeLiveWritesAndKeepReadAccess() {
        val page = SpaceTarget(first, false)
        var change: Boolean? = null
        rule.setHappyContent {
            SpaceMemoryDialog(page, read = { SpaceMemoryAccess(true, false, true) }, dismiss = {}, change = { change = it })
        }
        rule.onNodeWithText("restores read-only access", substring = true).assertIsDisplayed()
        rule.onNodeWithText("preview", substring = true).assertDoesNotExist()
        rule.onNodeWithText("Allow writes").assertDoesNotExist()
        assertNull(change)
        rule.onNodeWithText("Revoke write access").performClick()
        assertEquals(false, change)
    }

    @Test fun theMenuHonoursReadOnlyPolicyAndMissingMemory() {
        var status by mutableStateOf(SpaceMemoryAccess(true, false, false))
        val page = SpaceTarget(first, false)
        rule.setHappyContent {
            androidx.compose.runtime.key(status) {
                SpaceMemoryDialog(page, read = { status }, dismiss = {}, change = { fail() })
            }
        }
        rule.onNodeWithText("can only read team Memory", substring = true).assertIsDisplayed()
        rule.onNodeWithText("Allow writes").assertDoesNotExist()
        rule.runOnIdle { status = SpaceMemoryAccess(false, false, false) }
        rule.onNodeWithText("Memory isn’t installed", substring = true).assertIsDisplayed()
        rule.onNodeWithText("Allow writes").assertDoesNotExist()
        rule.onNodeWithText("Revoke write access").assertDoesNotExist()
        rule.runOnIdle { status = SpaceMemoryAccess(false, false, true) }
        rule.onNodeWithText("Revoke write access").assertIsDisplayed()
        rule.onNodeWithText("Allow writes").assertDoesNotExist()
    }

    /** A rename makes no version: the opened row is called what the Space is, not what its version was made as. */
    @Test fun anOpenedSpaceIsCalledByItsOwnTitleNotItsVersions() {
        val shortcuts = OpenedSpaces("c1")
        shortcuts.opened(SavedStateHandle(), SpacePage(first.copy(title = "Dinner ballot"), false, 1, "Lunch ballot", setOf("index.html")))
        val feed = shortcuts.attach(AgentFeed.derive(AgentHomeLayoutTest.catalog(Wire.bootstrap()), spaces = true), "c1")
        assertEquals(listOf("Dinner ballot"), feed.rows.filterIsInstance<AgentFeedRow.OpenSpace>().map { it.title })
    }

    @Test fun anOpenSpacesEditIsA48TargetGreyedWhereItIsNotThePersons() {
        var edits = 0
        var mine by mutableStateOf(true)
        rule.setHappyContent { SpaceControls { SpaceEditButton(mine) { edits++ } } }
        assertDp("wide", 48, rule.node("space.edit").bounds.width)
        assertDp("high", 48, rule.node("space.edit").bounds.height)
        rule.node("space.edit").performClick()
        assertEquals(1, edits)
        rule.runOnIdle { mine = false }
        rule.node("space.edit").assertIsNotEnabled()
    }
}
