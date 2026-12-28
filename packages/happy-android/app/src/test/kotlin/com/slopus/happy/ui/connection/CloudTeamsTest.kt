package com.slopus.happy.ui.connection

import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.ServerTeam
import com.slopus.happy.agent.Team
import com.slopus.happy.agent.TeamMember
import com.slopus.happy.agent.TeamPage
import com.slopus.happy.agent.TeamPageMember
import com.slopus.happy.agent.TeamPageSource
import com.slopus.happy.agent.TeamSource
import androidx.compose.ui.unit.dp
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.TOLERANCE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.components.HeaderTags
import com.slopus.happy.ui.components.ItemTags
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/** Teams and a team's page: built-in Owners and Members read-only, custom teams changed by those who manage teams. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class CloudTeamsTest {
    @get:Rule val rule = createComposeRule()

    private val owners = ServerTeam("owners", "Owners", "owners", people = listOf("a1"), memberCount = 1)
    private val everyone = ServerTeam("members", "Members", "members", memberCount = 3)
    private val design = ServerTeam("design", "Design", color = "pink", description = "Pixels and type", people = listOf("a2"), teams = listOf("contractors"), memberCount = 2, version = "v1")
    private val contractors = ServerTeam("contractors", "Contractors", people = listOf("a3"), memberCount = 1)
    private val server = Team(
        listOf(TeamMember("a1", "u1", "Ada", owner = true, teams = emptyList()), TeamMember("a2", "u2", "Bo", teams = listOf("design")), TeamMember("a3", null, null, teams = listOf("contractors"))),
        listOf(owners, everyone, contractors, design),
    )

    private val opened = mutableListOf<String>()
    private var news = 0

    private fun showList(manages: Boolean) = rule.setHappyContent {
        CloudTeamsScreen(TeamSource.State.Loaded(server), manages, creating = false, onRetry = {}, onBack = {}, onOpen = { opened += it }, onNew = { news++ })
    }

    @Test
    fun theTeamsListOwnersAndMembersAsBuiltInThenTheServersOwn() {
        showList(manages = true)
        rule.onNodeWithText("Built in · 1 person").assertIsDisplayed()
        rule.onNodeWithText("Built in · Everyone on the server").assertIsDisplayed()
        rule.onNodeWithText("2 people").assertIsDisplayed()
        val tops = listOf("owners", "members", "contractors", "design").map { rule.node(CloudTags.team(it)).bounds.top }
        assertEquals(tops.sorted(), tops)
        rule.onNodeWithTag(CloudTags.team("design")).performClick()
        assertEquals(listOf("design"), opened)
        rule.onNodeWithTag(CloudTags.NEW_TEAM).performClick()
        assertEquals(1, news)
    }

    @Test
    fun aTeamsMarkIs32InTheRowsIconSlot() {
        showList(manages = true)
        val mark = rule.onNode(hasTestTag(ItemTags.ICON) and hasAnyAncestor(hasTestTag(CloudTags.team("design"))), useUnmergedTree = true).getUnclippedBoundsInRoot()
        assertDp("the mark is 32 wide", 32, mark.right - mark.left)
        assertDp("the mark is 32 high", 32, mark.bottom - mark.top)
    }

    @Test
    fun withoutTeamsManageThereIsNoNewTeamAndTheFooterSaysWhoMay() {
        showList(manages = false)
        rule.onNodeWithTag(CloudTags.NEW_TEAM).assertDoesNotExist()
        rule.onNodeWithText("Only people whose teams may manage teams can change them.").assertIsDisplayed()
    }

    private val designPage = TeamPage(
        design,
        listOf(TeamPageMember("a2", "u2", "Bo", listOf("design")), TeamPageMember("a3", null, null, listOf("contractors"))),
    )

    private var edits = 0
    private var deletes = 0
    private var adds = 0
    private val removed = mutableListOf<String>()

    private fun showPage(page: TeamPage, manages: Boolean) = rule.setHappyContent {
        CloudTeamScreen(
            page.team.id, TeamPageSource.State.Loaded(page), server, manages, busy = null, onRetry = {}, onBack = {}, onOpenMember = { opened += it },
            onEdit = { edits++ }, onDelete = { deletes++ }, onAdd = { adds++ }, onRemove = { removed += it.accountId },
        )
    }

    @Test
    fun aCustomTeamsPageSaysHowEachIsInItAndRemovesOnlyTheDirectOnes() {
        showPage(designPage, manages = true)
        rule.node(HeaderTags.TITLE).assertExists()
        rule.onNodeWithText("Pixels and type").assertIsDisplayed()
        rule.onNodeWithText("Directly").assertIsDisplayed()
        rule.onNodeWithText("Through Contractors").assertIsDisplayed()
        rule.onNodeWithTag(CloudTags.teamRemove("a3")).assertDoesNotExist()
        rule.onNodeWithTag(CloudTags.teamRemove("a2")).performClick()
        assertEquals(listOf("a2"), removed)
        rule.onNodeWithTag(CloudTags.ADD_PEOPLE).performClick()
        assertEquals(1, adds)
        rule.onNodeWithTag(CloudTags.TEAM_MORE).performClick()
        rule.onNodeWithTag(CloudTags.TEAM_EDIT).performClick()
        assertEquals(1, edits)
        rule.onNodeWithTag(CloudTags.TEAM_MORE).performClick()
        rule.onNodeWithText("Delete team").performClick()
        assertEquals(1, deletes)
    }

    @Test
    fun aRemoveButtonIsA48TargetAtTheRowsEnd() {
        showPage(designPage, manages = true)
        val row = rule.node(CloudTags.teamPerson("a2")).bounds
        val remove = rule.node(CloudTags.teamRemove("a2")).bounds
        assertDp("48 wide", 48, remove.right - remove.left)
        assertDp("48 high", 48, remove.bottom - remove.top)
        // Its 24 glyph, 12 in from the target's edge, ends on the row's 16 keyline.
        assertDp("the glyph on the row's content end", row.right - 16.dp, remove.right - 12.dp)
    }

    @Test
    fun ownersAndMembersKeepTheirPeopleAndTakeAPictureFromThoseWhoManageTeams() {
        showPage(TeamPage(owners, listOf(TeamPageMember("a1", "u1", "Ada", listOf("owners")))), manages = true)
        rule.onNodeWithTag(CloudTags.ADD_PEOPLE).assertDoesNotExist()
        rule.onNodeWithTag(CloudTags.teamRemove("a1")).assertDoesNotExist()
        rule.onNodeWithTag(CloudTags.TEAM_MORE).performClick()
        rule.onNodeWithText("Delete team").assertDoesNotExist()
        rule.onNodeWithTag(CloudTags.TEAM_EDIT).assertIsEnabled().performClick()
        assertEquals(1, edits)
        rule.onNodeWithText("Owners and Members follow the server's people: nobody is added to them or taken out, and they keep their names.").assertIsDisplayed()
        rule.onNodeWithTag(CloudTags.teamPerson("a1")).performClick()
        assertEquals(listOf("u1"), opened)
    }

    @Test
    fun withoutTeamsManageACustomTeamIsReadOnlyAndItsEditGreyed() {
        showPage(designPage, manages = false)
        rule.onNodeWithTag(CloudTags.TEAM_MORE).performClick()
        rule.onNodeWithTag(CloudTags.TEAM_EDIT).assertIsNotEnabled()
        rule.onNodeWithText("Delete team").assertDoesNotExist()
        rule.onNodeWithTag(CloudTags.ADD_PEOPLE).assertDoesNotExist()
        rule.onNodeWithTag(CloudTags.teamRemove("a2")).assertDoesNotExist()
    }

    @Test
    fun addPeoplePicksAndCountsThem() {
        var picked by mutableStateOf(emptyList<String>())
        var added = 0
        rule.setHappyContent {
            AddPeoplePanel(server.members, emptyMap(), picked, { id -> picked = if (id in picked) picked - id else picked + id }, { added++ })
        }
        rule.onNodeWithTag(CloudTags.teamPick("a1")).performClick()
        rule.onNodeWithTag(CloudTags.teamPick("a3")).performClick()
        rule.onNodeWithText("Add 2").performClick()
        assertEquals(listOf("a1", "a3"), picked)
        assertEquals(1, added)
        val row = rule.node(CloudTags.teamPick("a1")).bounds
        assertTrue(row.bottom - row.top >= 56.dp - TOLERANCE)
    }

    /** Owners and Members keep their names and take a picture; a custom team takes both, and no team a built-in icon. */
    @Test
    fun aTeamsEditIsItsPictureAndACustomOnesNameToo() {
        val picker = EntityAvatarEdits(kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Unconfined))
        editTeam(picker, owners, {}, {})
        assertEquals(false, picker.open!!.icons)
        assertTrue(picker.open!!.change != null)
        assertEquals(null, picker.open!!.rename)
        editTeam(picker, design, {}, {})
        assertTrue(picker.open!!.rename != null)
        assertEquals("Design", picker.open!!.target.name)
    }
}
