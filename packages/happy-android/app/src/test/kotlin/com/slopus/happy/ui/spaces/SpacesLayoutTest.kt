package com.slopus.happy.ui.spaces

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentFeed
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

    @Test fun onlyOpenedSpacesAppearBesideArtifactsAndModesShareOneRow() = runBlocking {
        val catalog = AgentHomeLayoutTest.catalog(Wire.bootstrap())
        var closed = ""
        val opened = OpenedSpaces("c1") { closed = it }
        fun places(id: String = "c1", available: Boolean = true) = AgentDrawerItems.of(
            opened.attach(AgentFeed.derive(catalog, spaces = available, plugins = true), id),
        ).places
        val baseline = listOf(MainPanelKey.ARTIFACTS, MainPanelKey.PLUGINS)
        assertEquals(baseline, places().map { it.panelKey() })
        val page = SpacePage(first, false, 1, first.title, setOf("index.html"))
        opened.show(page)
        opened.show(page.copy(preview = true, number = 2))
        assertEquals(listOf(MainPanelKey.ARTIFACTS, MainPanelKey.space(first.id), MainPanelKey.PLUGINS), places().map { it.panelKey() })
        assertTrue((places()[1] as AgentFeedRow.OpenSpace).preview)
        assertEquals(baseline, places("other").map { it.panelKey() })
        assertEquals(baseline, places(available = false).map { it.panelKey() })
        opened.refresh { first.copy(title = "New title") }
        assertEquals(AgentFeedRow.OpenSpace(first.id, "New title", false), places()[1])
        opened.refresh { opened.close(it); first }
        assertEquals(first.id, closed)
        assertEquals(baseline, places().map { it.panelKey() })
        opened.show(page)
        opened.refresh { throw AgentApiException(404, null, null) }
        assertEquals(baseline, places().map { it.panelKey() })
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
}
