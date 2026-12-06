package com.slopus.happy.ui.connection

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentLinkStatus
import com.slopus.happy.agent.PinChange
import com.slopus.happy.agent.with
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Home's pin groups: their titles over their cards, Recent's, and the held row's Pin menu under its preview. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PinGroupsLayoutTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val changes = mutableListOf<PinChange>()
    private val actions = AgentHomeActions(
        onOpenConversation = {},
        onCompose = {},
        onSettings = {},
        onSettingsRow = {},
        onSwitchAccount = {},
        onAdd = {},
        onPinChange = { changes += it },
    )

    /** The sample's t3 and t1 pinned in "Work", t2 in Recent. */
    private val pinned = AgentHomeLayoutTest.sample.with("taskPins", buildJsonObject {
        put("revision", 3)
        put("groups", JsonArray(listOf(buildJsonObject {
            put("id", "g1"); put("name", "Work"); put("collapsed", false); put("createdAt", 1L); put("updatedAt", 1L)
            put("icon", buildJsonObject { put("kind", "glyph"); put("name", "star-outline") })
            put("tasks", JsonArray(listOf("t3", "t1").map { buildJsonObject { put("taskId", it); put("pinnedAt", 1L) } }))
        })))
    })

    private fun show(pins: Boolean = true) = rule.setHappyContent {
        AgentHomeScreen(
            "Studio",
            AgentFeed.derive(AgentHomeLayoutTest.catalog(if (pins) pinned else AgentHomeLayoutTest.sample)),
            AgentLinkStatus.Connected,
            AccountMenu(),
            actions,
            preview = { Box(Modifier.fillMaxSize()) },
        )
    }

    private fun hold(agentId: String) {
        rule.node(AgentHomeTags.row("agent-$agentId")).performTouchInput { longClick() }
        rule.waitForIdle()
    }

    @Test
    fun aGroupsTitleStandsOverItsCardAndATapFoldsIt() {
        show()
        val header = rule.node(PinGroupTags.header("g1")).bounds
        assertDp("the title's height", PinGroupSpec.minHeight, header.height)
        assertDp("the title runs the column", 411.dp, header.width)
        // Its card's first row right under it.
        val first = rule.node(AgentHomeTags.row("agent-at3")).bounds
        assertDp("the card under the title", header.bottom, first.top)
        val recent = rule.node(PinGroupTags.RECENT).bounds
        assertDp("Recent's title", PinGroupSpec.minHeight, recent.height)
        assertDp("Recent over Recent's card", recent.bottom, rule.node(AgentHomeTags.row("agent-at2")).bounds.top)
        rule.onNodeWithText("Recent", useUnmergedTree = true).assertExists()
        rule.node(PinGroupTags.header("g1")).performClick()
        rule.waitForIdle()
        val toggle = changes.single() as PinChange.Update
        assertEquals("g1" to true, toggle.groupId to toggle.collapsed)
    }

    @Test
    fun aHeldRecentTaskOffersPinUnderItsPreviewAndPinsLastInTheGroupPicked() {
        show()
        hold("at2")
        val card = rule.node(ChatPreviewTags.CARD).bounds
        val menu = rule.node(ChatPreviewTags.MENU).bounds
        assertDp("the menu 10 under the card", card.bottom + ChatPreviewSpec.spacing, menu.top)
        assertDp("on the card's start", card.left, menu.left)
        assertTrue("220 to 240 wide: ${menu.width}", menu.width >= 220.dp && menu.width <= 240.dp)
        assertDp("one item, 11 + 22 + 11", 44.dp, rule.node(ChatPreviewTags.menuItem(0)).bounds.height)
        rule.onNode(hasTestTag(ChatPreviewTags.menuItem(0)), useUnmergedTree = true).performClick()
        rule.waitForIdle()
        rule.onAllNodesWithTag(ChatPreviewTags.CARD).assertCountEquals(0)
        rule.node(PinGroupTags.sheetGroup("g1")).performClick()
        rule.waitForIdle()
        assertEquals(PinChange.Pin("t2", "g1", "t1", (changes.single() as PinChange.Pin).mutationId), changes.single())
    }

    @Test
    fun aHeldPinnedTaskMovesOrUnpins() {
        show()
        hold("at3")
        // First in its group: Move down, Move to group…, Unpin.
        rule.onAllNodesWithTag(ChatPreviewTags.menuItem(2), useUnmergedTree = true).assertCountEquals(1)
        rule.onAllNodesWithTag(ChatPreviewTags.menuItem(3), useUnmergedTree = true).assertCountEquals(0)
        rule.onNode(hasTestTag(ChatPreviewTags.menuItem(2)) and hasAnyAncestor(hasTestTag(ChatPreviewTags.MENU)), useUnmergedTree = true).performClick()
        rule.waitForIdle()
        assertTrue(changes.single() is PinChange.Unpin)
        assertEquals("t3", (changes.single() as PinChange.Unpin).taskId)
    }

    @Test
    fun archiveFollowsAHeldTasksPinItems() {
        val archived = mutableListOf<String>()
        rule.setHappyContent {
            AgentHomeScreen(
                "Studio",
                AgentFeed.derive(AgentHomeLayoutTest.catalog(pinned)),
                AgentLinkStatus.Connected,
                AccountMenu(),
                AgentHomeActions(
                    onOpenConversation = {}, onCompose = {}, onSettings = {}, onSettingsRow = {}, onSwitchAccount = {}, onAdd = {},
                    onPinChange = { changes += it },
                    onArchive = { row -> archived += row.agentId },
                ),
                preview = { Box(Modifier.fillMaxSize()) },
            )
        }
        // In Recent: Pin, then Archive.
        hold("at2")
        rule.onNode(hasText("Pin") and hasAnyAncestor(hasTestTag(ChatPreviewTags.menuItem(0))), useUnmergedTree = true).assertExists()
        rule.onNode(hasText("Archive") and hasAnyAncestor(hasTestTag(ChatPreviewTags.menuItem(1))), useUnmergedTree = true).assertExists()
        rule.onNode(hasTestTag(ChatPreviewTags.menuItem(1)), useUnmergedTree = true).performClick()
        rule.waitForIdle()
        assertEquals(listOf("at2"), archived)
        assertTrue(changes.isEmpty())
    }

    @Test
    fun withoutPinsThereIsNoMenuAndNoTitle() {
        show(pins = false)
        hold("at2")
        rule.onAllNodesWithTag(ChatPreviewTags.MENU).assertCountEquals(0)
        rule.onAllNodesWithTag(PinGroupTags.RECENT).assertCountEquals(0)
    }

    /** With `HAPPY_SHOTS_DIR` set: home with a group and Recent, a held task's menu, and the group sheet. */
    @Test
    fun shots() {
        val dir = System.getenv("HAPPY_SHOTS_DIR")?.let { java.io.File(it) }
        org.junit.Assume.assumeTrue(dir != null)
        dir!!.mkdirs()
        fun save(name: String) {
            rule.waitForIdle()
            val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
            java.io.File(dir, "$name.png").outputStream().use { bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }
        }
        show()
        save("pins-home")
        hold("at2")
        rule.mainClock.advanceTimeBy(1000)
        save("pins-held")
        rule.onNode(hasTestTag(ChatPreviewTags.menuItem(0)), useUnmergedTree = true).performClick()
        rule.mainClock.advanceTimeBy(1000)
        save("pins-sheet")
    }

    @Test
    fun glyphNamesResolveFromTheBundledFonts() {
        assertEquals(0xf599, pinGlyph("star-outline").second)
        assertEquals(0xf599, pinGlyph("ionicons:star-outline").second)
        assertEquals(0xf186, pinGlyph("octicons:git-branch").second)
        // An unknown name is desktop's folder.
        assertEquals(0xf329, pinGlyph("no-such-glyph").second)
        assertEquals(0xf329, pinGlyph("octicons:nope").second)
        assertTrue(PIN_GLYPHS.all { com.slopus.happy.ui.components.GlyphNames.ionicon(it) != null })
    }
}
