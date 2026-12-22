package com.slopus.happy.ui.connection

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.ServerTeam
import com.slopus.happy.agent.Team
import com.slopus.happy.agent.TeamMember
import com.slopus.happy.agent.TeamRole
import com.slopus.happy.agent.TeamSource
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.unit.dp
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.TOLERANCE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.components.ItemTags
import com.slopus.happy.ui.node
import org.junit.Assert.assertTrue
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/** The Members page as the server lists its people: names, their teams and owner flag (or a pre-teams server's roles), a retry, and Leave with why it couldn't. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class CloudMembersTest {
    @get:Rule val rule = createComposeRule()

    private var retries = 0
    private var leaves = 0
    private val opened = mutableListOf<String>()

    private var invitesOpened = 0

    private fun show(team: TeamSource.State, footer: String? = null, self: String? = null, pending: Int = 0, manages: Boolean = false) = rule.setHappyContent {
        CloudMembersScreen(
            "@acme", team, footer, leaving = false, onRetry = { retries++ }, onLeave = { leaves++ }, onBack = {}, onOpenMember = { opened += it },
            selfUserId = self, pendingInvites = pending, onInvites = if (manages) ({ invitesOpened++ }) else null,
        )
    }

    private val people = TeamSource.State.Loaded(
        Team(
            listOf(
                TeamMember("a3", name = null, owner = false, teams = emptyList()),
                TeamMember("a2", userId = "u2", name = "bo", owner = false, teams = listOf("design")),
                TeamMember("a1", userId = "u1", name = "Ada", owner = true, teams = emptyList()),
            ),
            listOf(ServerTeam("owners", "Owners", "owners"), ServerTeam("members", "Members", "members"), ServerTeam("design", "Design")),
        ),
    )

    @Test
    fun peopleAreInNameOrderTheReaderMarkedAndThoseNotSignedInLast() {
        show(people, self = "u2")
        val tops = listOf("a1", "a2", "a3").map { rule.node(CloudTags.member(it)).bounds.top }
        assertEquals(tops.sorted(), tops)
        rule.onNodeWithText("bo (you)").assertIsDisplayed()
        rule.onNodeWithText("3 PEOPLE").assertIsDisplayed()
        // Inviting is a manager's.
        rule.onNodeWithTag(CloudTags.INVITES).assertDoesNotExist()
    }

    @Test
    fun aRowIsAtLeast56WithIts32PictureOnTheKeyline() {
        show(people)
        val row = rule.node(CloudTags.member("a1")).bounds
        val picture = rule.onNode(hasTestTag(ItemTags.ICON) and hasAnyAncestor(hasTestTag(CloudTags.member("a1"))), useUnmergedTree = true).getUnclippedBoundsInRoot()
        assertTrue("row is ${row.bottom - row.top}", row.bottom - row.top >= 56.dp - TOLERANCE)
        assertDp("the picture is 32", 32, picture.right - picture.left)
        assertDp("the picture is 16 in from the row", row.left + 16.dp, picture.left)
    }

    @Test
    fun invitesAreTheBarsForManagersAloneBadgedWithThePendingOnes() {
        show(people, pending = 2, manages = true)
        rule.onNodeWithContentDescription("Invites, 2 pending invites").performClick()
        assertEquals(1, invitesOpened)
        rule.node(CloudTags.INVITES_BADGE).assertExists()
    }

    @Test
    fun membersShowTheirNameTheirTeamsAndWhetherTheyOwnTheServer() {
        show(
            TeamSource.State.Loaded(
                Team(
                    listOf(
                        TeamMember("a1", name = "Ada", role = "owner", owner = true, teams = emptyList()),
                        TeamMember("a2", name = "Bo", role = "design", owner = false, teams = listOf("design", "ops")),
                        TeamMember("a3", name = "Cy", role = "member", owner = false, teams = emptyList()),
                        TeamMember("a4", name = "Di", owner = true, teams = listOf("gone")),
                    ),
                    listOf(ServerTeam("owners", "Owners", "owners"), ServerTeam("members", "Members", "members"), ServerTeam("design", "Design"), ServerTeam("ops", "Ops")),
                ),
            ),
        )
        rule.onNodeWithText("Owner").assertIsDisplayed()
        rule.onNodeWithText("Design and Ops").assertIsDisplayed()
        // In no custom team: in members alone.
        rule.onNodeWithText("Member").assertIsDisplayed()
        // A team the server didn't name reads as its id.
        rule.onNodeWithText("Owner · gone").assertIsDisplayed()
    }

    @Test
    fun aServerBeforeTeamsShowsItsRolesAsItNamesThem() {
        show(
            TeamSource.State.Loaded(
                Team(
                    listOf(TeamMember("a1", name = "Ada", role = "owner"), TeamMember("a2", role = "reviewer"), TeamMember("a3", name = "Vi", role = "viewer")),
                    roles = listOf(TeamRole("owner", "Owner", builtIn = true), TeamRole("reviewer", "Reviewers")),
                ),
            ),
        )
        rule.onNodeWithText("Ada").assertIsDisplayed()
        rule.onNodeWithText("Owner").assertIsDisplayed()
        // No name: the account's id. A role the team named: its name.
        rule.onNodeWithText("a2").assertIsDisplayed()
        rule.onNodeWithText("Reviewers").assertIsDisplayed()
        // A built-in role the team didn't list reads in the app's words.
        rule.onNodeWithText("Viewer").assertIsDisplayed()
        rule.onNodeWithTag(CloudTags.LEAVE).performClick()
        assertEquals(1, leaves)
    }

    @Test
    fun aMemberWithAUserOpensTheirProfileAndOneWithoutOpensNothing() {
        show(TeamSource.State.Loaded(Team(listOf(TeamMember("a1", userId = "u1", name = "Ada", role = "owner"), TeamMember("a2", name = "Invited", role = "member")))))
        rule.onNodeWithTag(CloudTags.member("a1")).performClick()
        rule.onNodeWithTag(CloudTags.member("a2")).performClick()
        assertEquals(listOf("u1"), opened)
    }

    @Test
    fun aFailedReadOffersARetryAndLeavingSaysWhyItCouldnt() {
        show(TeamSource.State.Failed, footer = "You're its only owner, so you can't leave it.")
        rule.onNodeWithText("Something went wrong. Try again.").performClick()
        assertEquals(1, retries)
        rule.onNodeWithText("You're its only owner, so you can't leave it.").assertIsDisplayed()
    }
}
