package com.slopus.happy.ui.connection

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.R
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.InviteSource
import com.slopus.happy.agent.ServerInvite
import com.slopus.happy.agent.ServerPermissions
import com.slopus.happy.agent.ServerTeam
import com.slopus.happy.onboarding.TeamInviteRefusal
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/** The invite sheet's content: inviting by email or link into teams, the one notice, pending invites with Revoke and the past ones. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class CloudInvitesTest {
    @get:Rule val rule = createComposeRule()

    private val now = 1_800_000_000_000L
    private val day = 86_400_000L
    private val design = ServerTeam("design", "Design", permissions = listOf("secrets.manage"))
    private val invites = listOf(
        ServerInvite("i1", ServerInvite.Status.Pending, email = "olga@acme.com", teams = listOf("design"), expiresAt = now + 6 * day, lastSentAt = now - 10_000),
        ServerInvite("i2", ServerInvite.Status.Pending, expiresAt = now + 5 * 3_600_000),
        ServerInvite("i3", ServerInvite.Status.Accepted, email = "bo@acme.com"),
        ServerInvite("i4", ServerInvite.Status.Exhausted, owner = true),
    )

    private var sent = 0
    private var links = 0
    private val revoked = mutableListOf<String>()

    private var clock by mutableStateOf(now)

    private fun show(state: InviteSource.State = InviteSource.State.Loaded(invites), notice: InviteNotice? = null) = rule.setHappyContent {
        var email by remember { mutableStateOf("") }
        var picked by remember { mutableStateOf(emptyList<String>()) }
        CloudInvitesPanel(
            invites = state, teams = listOf(design), teamName = { if (it == "design") "Design" else it },
            email = email, onEmail = { email = it }, picked = picked, onPick = { id -> picked = if (id in picked) picked - id else picked + id },
            busy = null, notice = notice, onSend = { sent++ }, onLink = { links++ }, onCopy = {}, onShare = {}, onResend = {},
            onRevoke = { revoked += it.id }, onRetry = {}, now = clock,
        )
    }

    @Test
    fun sendWaitsForAnAddressAndTheTeamsPickedSayWhoNewPeopleJoinAs() {
        show()
        rule.onNodeWithText("New people join as Member.").assertIsDisplayed()
        rule.onNodeWithTag(CloudTags.INVITE_SEND).assertIsNotEnabled()
        rule.onNodeWithTag(CloudTags.INVITE_EMAIL).performTextInput("olga@acme.com")
        rule.onNodeWithTag(CloudTags.INVITE_SEND).assertIsEnabled().performClick()
        assertEquals(1, sent)
        rule.onNodeWithTag(CloudTags.inviteTeam("design")).performClick()
        rule.onNodeWithText("New people join as Design.").assertIsDisplayed()
        rule.onNodeWithTag(CloudTags.INVITE_LINK).performClick()
        assertEquals(1, links)
    }

    @Test
    fun theButtonsAre48HighSideBySide() {
        show()
        val send = rule.node(CloudTags.INVITE_SEND).bounds
        val link = rule.node(CloudTags.INVITE_LINK).bounds
        assertDp("Send invite is 48 high", 48, send.bottom - send.top)
        assertDp("Create link is as high", send.bottom - send.top, link.bottom - link.top)
        assertDp("side by side", send.top, link.top)
        assertDp("as wide", send.right - send.left, link.right - link.left)
    }

    @Test
    fun pendingInvitesSayWhatTheyGiveAndWhenTheyRunOutAndPastOnesHowTheyEnded() {
        show()
        rule.onNodeWithText("Design · Expires in 6 days").assertIsDisplayed()
        rule.onNodeWithText("Member · Expires in 5 hours").assertIsDisplayed()
        rule.onNodeWithText("Member · Accepted").assertIsDisplayed()
        rule.onNodeWithText("Owner · Used up").assertIsDisplayed()
        rule.onNodeWithTag(CloudTags.inviteRevoke("i3")).assertDoesNotExist()
        rule.onNodeWithTag(CloudTags.inviteRevoke("i2")).performClick()
        assertEquals(listOf("i2"), revoked)
        // An email that just went out isn't sent again for a minute.
        rule.onNodeWithText("Resend").assertIsNotEnabled()
    }

    @Test
    fun resendComesBackAMinuteAfterTheEmailLastWentWithNoTouch() {
        show()
        rule.onNodeWithText("Resend").assertIsNotEnabled()
        clock = now + 50_000
        rule.onNodeWithText("Resend").assertIsEnabled()
    }

    @Test
    fun aPendingInviteWhoseEmailFailedSaysSoFirst() {
        show(InviteSource.State.Loaded(listOf(invites[0].copy(delivery = "failed"))))
        rule.onNodeWithText("Email failed · Design · Expires in 6 days").assertIsDisplayed()
    }

    @Test
    fun withNothingDoneTheNoticeSaysHowLinksWork() {
        show()
        rule.onNodeWithText("Anyone holding a link can join with it. A link is shown once, so copy it before you close it.").assertIsDisplayed()
    }

    @Test
    fun withNoneThePendingSectionSaysSo() {
        show(InviteSource.State.Loaded(emptyList()))
        rule.onNodeWithTag(CloudInvitesTags.NONE).assertIsDisplayed()
        rule.onNodeWithTag(CloudInvitesTags.PAST).assertDoesNotExist()
    }

    @Test
    fun aLinkJustMadeIsShownOnceToCopyOrShare() {
        show(notice = InviteNotice.Link("https://acme.happy-clusters.com/join#t"))
        rule.onNodeWithText("https://acme.happy-clusters.com/join#t").assertIsDisplayed()
        rule.onNodeWithText("Copy link").assertIsDisplayed()
        rule.onNodeWithText("Share link").assertIsDisplayed()
    }

    @Test
    fun refusalsAreInOurWords() {
        assertEquals(R.string.cloud_invites_no_email, inviteRefusal(TeamInviteRefusal.EmailNotConfigured).words)
        assertEquals(R.string.cloud_invites_rate_limited, inviteRefusal(TeamInviteRefusal.Refused("Slow down", 429, "rate_limited")).words)
        assertEquals(R.string.cloud_team_refused_not_held, inviteRefusal(TeamInviteRefusal.Refused("…", 403, "not_held")).words)
        assertEquals("That address can't get invites.", inviteRefusal(TeamInviteRefusal.Refused("That address can't get invites.", 400, "invalid")).said)
        // Resend and revoke refusals come straight from the server.
        assertEquals(R.string.cloud_invites_no_email, inviteRefusal(AgentApiException(503, "email_not_configured", "…")).words)
        assertEquals(R.string.cloud_team_refused_not_owner, inviteRefusal(AgentApiException(403, "not_owner", "…")).words)
        assertEquals(R.string.cloud_invites_not_pending, inviteRefusal(AgentApiException(409, "not_pending", "…")).words)
    }

    @Test
    fun onlyTeamsWhosePermissionsTheReaderHoldsAreOffered() {
        val teams = listOf(ServerTeam("owners", "Owners", "owners"), design, ServerTeam("ops", "Ops", permissions = listOf("pools.manage")))
        val member = ServerPermissions(gated = true, granted = setOf("secrets.manage", "members.manage"))
        assertEquals(listOf("design"), invitableTeams(teams, member).map { it.id })
        assertEquals(listOf("design", "ops"), invitableTeams(teams, member.copy(owner = true)).map { it.id })
    }
}
