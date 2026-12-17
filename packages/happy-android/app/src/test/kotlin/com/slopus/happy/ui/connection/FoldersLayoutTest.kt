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
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.height
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.R
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentLinkStatus
import com.slopus.happy.agent.FolderChange
import com.slopus.happy.agent.FolderItemKind
import com.slopus.happy.agent.FolderItemRef
import com.slopus.happy.agent.Wire
import com.slopus.happy.agent.with
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Home's folders (happy-cluster docs/sidebar-folders-mentions-presence.md §1): titles, badges, menus and the picker. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class FoldersLayoutTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val changes = mutableListOf<FolderChange>()
    private val actions = AgentHomeActions(
        onOpenConversation = {},
        onCompose = {},
        onSettings = {},
        onSettingsRow = {},
        onSwitchAccount = {},
        onAdd = {},
        onFolderChange = { changes += it },
        me = Wire.USER,
    )

    private fun task(id: String) = buildJsonObject { put("kind", "task"); put("id", id) }

    private fun folder(id: String, name: String, vararg items: JsonObject, collapsed: Boolean = false, audience: String = "private", canManage: Boolean = true) =
        buildJsonObject {
            put("id", id); put("name", name); put("icon", JsonNull); put("ownerUserId", Wire.USER)
            put("audience", buildJsonObject { put("kind", audience) })
            put("collapsed", collapsed); put("canManage", canManage); put("version", "1")
            put("createdAt", 1L); put("updatedAt", 1L); put("items", JsonArray(items.toList()))
        }

    private fun read(agentId: String, taskId: String, mentions: Int) = buildJsonObject {
        put("agentId", agentId); put("taskId", taskId); put("userId", Wire.USER); put("mentions", mentions)
    }

    /** The sample with [folders] and [reads]: t1 and t3 in "Work" (mine), t2 in "Team" (shared with me) by default. */
    private fun show(
        vararg folders: JsonObject = arrayOf(folder("f1", "Work", task("t3"), task("t1")), folder("f2", "Team", task("t2"), audience = "everyone", canManage = false)),
        reads: List<JsonObject> = emptyList(),
    ) {
        val catalog = AgentHomeLayoutTest.catalog(
            AgentHomeLayoutTest.sample.with("folders", JsonArray(folders.toList())).with("conversationReads", JsonArray(reads)),
        )
        rule.setHappyContent {
            AgentHomeScreen(
                "Studio",
                AgentFeed.derive(catalog, folders = catalog.folderList(), reads = catalog.reads()),
                AgentLinkStatus.Connected,
                AccountMenu(),
                actions,
                preview = { Box(Modifier.fillMaxSize()) },
            )
        }
    }

    private fun text(id: Int, vararg args: Any) = rule.activity.getString(id, *args)

    private fun menuItem(title: String) = rule.onAllNodesWithText(title, useUnmergedTree = true)

    @Test
    fun aFolderStandsOverItsItemsUnderTheFoldersTitleAndATapFoldsIt() {
        show()
        val title = rule.node(HomeSectionTags.title("folders")).bounds
        val header = rule.node(PinGroupTags.header("f1")).bounds
        assertTrue("Folders over its folders", title.bottom <= header.top)
        assertEquals(PinGroupSpec.minHeight.value, header.height.value, 0.5f)
        // Work's first item right under its title; Team's shared mark, mine has none.
        assertEquals(header.bottom.value, rule.node(AgentHomeTags.row("agent-at3|in:f1")).bounds.top.value, 0.5f)
        rule.onAllNodesWithTag(PinGroupTags.shared("f2"), useUnmergedTree = true).assertCountEquals(1)
        rule.onAllNodesWithTag(PinGroupTags.shared("f1"), useUnmergedTree = true).assertCountEquals(0)
        // Out of Recent while foldered.
        rule.onAllNodesWithTag(AgentHomeTags.row("agent-at2")).assertCountEquals(0)
        rule.node(PinGroupTags.header("f1")).performClick()
        rule.waitForIdle()
        val place = changes.single() as FolderChange.Place
        assertEquals("f1" to true, place.folderId to place.collapsed)
    }

    @Test
    fun aFoldedFolderSaysItsMentionsBesideItsName() {
        show(folder("f1", "Work", task("t2"), task("t3"), collapsed = true), reads = listOf(read("at2", "t2", 2)))
        rule.onAllNodesWithTag(AgentHomeTags.row("agent-at2|in:f1")).assertCountEquals(0)
        val header = rule.node(PinGroupTags.header("f1")).bounds
        val badge = rule.node(PinGroupTags.badge("f1")).bounds
        assertTrue("the badge inside the title's height", badge.top >= header.top && badge.bottom <= header.bottom)
        rule.onNode(hasText("@2") and hasAnyAncestor(hasTestTag(PinGroupTags.header("f1"))), useUnmergedTree = true).assertExists()
    }

    @Test
    fun aRowWithMentionsWearsAnAtBadge() {
        show(reads = listOf(read("at1", "t1", 1)))
        rule.onNode(hasTestTag(AgentHomeTags.ROW_MENTIONS) and hasAnyAncestor(hasTestTag(AgentHomeTags.row("agent-at1|in:f1"))), useUnmergedTree = true).assertExists()
        rule.onNode(hasText("@1"), useUnmergedTree = true).assertExists()
    }

    @Test
    fun itsManagerMayShareAndDeleteASharedFolderOnlyMoves() {
        show()
        rule.node(PinGroupTags.more("f1")).performClick()
        rule.waitForIdle()
        for (title in listOf(text(R.string.folders_edit), text(R.string.folders_share_everyone), text(R.string.folders_share_people), text(R.string.pins_move_down))) {
            menuItem(title).assertCountEquals(1)
        }
        menuItem(text(R.string.folders_delete)).assertCountEquals(1)
        rule.onNodeWithText(text(R.string.folders_share_everyone), useUnmergedTree = true).performClick()
        rule.waitForIdle()
        val update = changes.single() as FolderChange.Update
        assertEquals("f1", update.folderId)
        assertEquals(com.slopus.happy.agent.FolderAudience.Everyone, update.audience)

        rule.node(PinGroupTags.more("f2")).performClick()
        rule.waitForIdle()
        menuItem(text(R.string.pins_move_up)).assertCountEquals(1)
        for (title in listOf(text(R.string.folders_edit), text(R.string.folders_share_people), text(R.string.folders_delete))) {
            menuItem(title).assertCountEquals(0)
        }
    }

    @Test
    fun aHeldItemMovesToAnotherFolderFromThePicker() {
        show()
        rule.node(AgentHomeTags.row("agent-at3|in:f1")).performTouchInput { longClick() }
        rule.waitForIdle()
        rule.onNode(hasText(text(R.string.folders_move_to)) and hasAnyAncestor(hasTestTag(ChatPreviewTags.MENU)), useUnmergedTree = true).performClick()
        rule.waitForIdle()
        // Only the folders not holding it, and a new one.
        rule.onAllNodesWithTag(FolderTags.sheetFolder("f1")).assertCountEquals(0)
        rule.onAllNodesWithTag(FolderTags.SHEET_NEW).assertCountEquals(1)
        rule.node(FolderTags.sheetFolder("f2")).performClick()
        rule.waitForIdle()
        val add = changes.single() as FolderChange.Add
        assertEquals(FolderChange.Add("f2", FolderItemRef(FolderItemKind.Task, "t3"), FolderItemRef(FolderItemKind.Task, "t2"), fromFolderId = "f1", mutationId = add.mutationId), add)
    }

    @Test
    fun withNoFoldersTheNextSectionKeepsItsTitle() {
        show(*emptyArray())
        rule.onAllNodesWithTag(HomeSectionTags.title("folders")).assertCountEquals(1)
        rule.onAllNodesWithTag(HomeSectionTags.title("bots")).assertCountEquals(1)
        assertTrue(rule.node(HomeSectionTags.title("folders")).bounds.bottom <= rule.node(HomeSectionTags.title("bots")).bounds.top)
    }
}
