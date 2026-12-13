package com.slopus.happy.ui.spaces

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.Wire
import com.slopus.happy.spaces.Space
import com.slopus.happy.spaces.SpaceMemoryAccess
import com.slopus.happy.spaces.SpacePage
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

    @Test fun theCapabilityAddsOnePlaceBesideArtifacts() {
        val catalog = AgentHomeLayoutTest.catalog(Wire.bootstrap())
        fun places(available: Boolean) = AgentDrawerItems.of(AgentFeed.derive(catalog, spaces = available, plugins = true)).places.map { it.panelKey() }
        assertEquals(listOf(MainPanelKey.ARTIFACTS, MainPanelKey.PLUGINS), places(false))
        assertEquals(listOf(MainPanelKey.ARTIFACTS, MainPanelKey.SPACES, MainPanelKey.PLUGINS), places(true))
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
            var query by remember { mutableStateOf("") }
            SpacesScreen(SpaceList(SpacesPage(listOf(first)), SpacesPage(listOf(other))), query, { query = it; typed = it },
                emptyMap(), {}, { opened = it }, { space, join -> change = space.id to join }, {}, {})
        }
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
        rule.node("spaces.search").performClick()
        rule.node(AgentSearchTags.FIELD).performTextInput("read")
        assertEquals("read", typed)
    }

    @Test fun onlyAManagersPreviewCanPublishAfterConfirmation() {
        val owner = first.copy(sharing = Space.Sharing("users"), draftVersion = 2)
        var published = false
        rule.setHappyContent {
            SpaceMenu(SpacePage(owner, true, 2, first.title, setOf("index.html")), emptyMap(), false, {}, {}, {}, { published = it }, {}, {})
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
            SpaceMenu(SpacePage(first, false, 1, first.title, setOf("index.html")), emptyMap(), false, {}, {}, {}, {}, {}, {})
        }
        rule.onNodeWithContentDescription("More options").performClick()
        rule.onNodeWithText("Fork as private draft").assertExists()
        rule.onNodeWithText("Memory access").assertExists()
        rule.onNodeWithText("Manage access").assertDoesNotExist()
        rule.onNodeWithText("Publish draft").assertDoesNotExist()
    }

    @Test fun previewWritesNeedConsentWithARealDataWarning() {
        val page = SpacePage(first, true, 2, first.title, setOf("index.html"))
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
        val page = SpacePage(first, false, 1, first.title, setOf("index.html"))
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
        val page = SpacePage(first, false, 1, first.title, setOf("index.html"))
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
