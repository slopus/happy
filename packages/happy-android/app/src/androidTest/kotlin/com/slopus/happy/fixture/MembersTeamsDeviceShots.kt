package com.slopus.happy.fixture

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.os.SystemClock
import androidx.activity.ComponentActivity
import androidx.activity.enableEdgeToEdge
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.UiDevice
import com.slopus.happy.agent.AgentPictures
import com.slopus.happy.agent.InviteSource
import com.slopus.happy.agent.ServerInvite
import com.slopus.happy.agent.ServerTeam
import com.slopus.happy.agent.Team
import com.slopus.happy.agent.TeamMember
import com.slopus.happy.agent.TeamPage
import com.slopus.happy.agent.TeamPageMember
import com.slopus.happy.agent.TeamPageSource
import com.slopus.happy.agent.TeamSource
import com.slopus.happy.ui.theme.ThemePreference
import com.slopus.happy.ui.connection.AddPeoplePanel
import com.slopus.happy.ui.connection.CloudInvitesPanel
import com.slopus.happy.ui.connection.CloudMembersScreen
import com.slopus.happy.ui.connection.CloudTags
import com.slopus.happy.ui.connection.CloudTeamScreen
import com.slopus.happy.ui.connection.CloudTeamsScreen
import com.slopus.happy.ui.connection.InviteNotice
import com.slopus.happy.ui.connection.LocalAgentPictures
import com.slopus.happy.ui.layout.ContentTokens
import com.slopus.happy.ui.layout.ProvideWindowLayout
import com.slopus.happy.ui.theme.HappyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.ByteArrayOutputStream
import java.io.File

/**
 * Emulator-only fixture: a Happy Cloud server's Members, its invite sheet,
 * Teams, a team's page and Add people, from synthetic data (no network,
 * account or server). Captured to the test app's external files under
 * `members-teams/`.
 */
@RunWith(AndroidJUnit4::class)
class MembersTeamsDeviceShots {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val device = UiDevice.getInstance(instrumentation)
    private val directory = File(instrumentation.targetContext.getExternalFilesDir(null), "members-teams").apply { mkdirs() }
    private val now = System.currentTimeMillis()
    private val day = 86_400_000L
    private val thumbhash = "1QcSHQRnh493V4dIh4eXh1h4kJUI"
    private val grounds = mapOf("u-ada" to Color.rgb(255, 196, 61), "u-grace" to Color.rgb(120, 200, 255), "u-linus" to Color.rgb(170, 230, 150))
    private val pictures = AgentPictures("fx-cloud") { path -> picture(grounds.entries.firstOrNull { path.contains(it.key) }?.value ?: Color.LTGRAY) }

    private val teams = listOf(
        ServerTeam("owners", "Owners", "owners", people = listOf("a-ada"), memberCount = 1),
        ServerTeam("members", "Members", "members", memberCount = 6),
        ServerTeam("contractors", "Contractors", color = "amber", people = listOf("a-ken"), memberCount = 1),
        ServerTeam("design", "Design", color = "pink", description = "Product design, brand and the design system.", people = listOf("a-grace", "a-margaret"), teams = listOf("contractors"), memberCount = 3, version = "v1"),
        ServerTeam("platform", "Platform", color = "indigo", people = listOf("a-linus", "a-ada"), memberCount = 2, version = "v1"),
    )
    private val team = Team(
        listOf(
            TeamMember("a-ada", "u-ada", "Ada Lovelace", owner = true, teams = listOf("platform")),
            TeamMember("a-grace", "u-grace", "Grace Hopper", teams = listOf("design")),
            TeamMember("a-linus", "u-linus", "Linus Torvalds", teams = listOf("platform")),
            TeamMember("a-margaret", "u-margaret", "Margaret Hamilton", teams = listOf("design")),
            TeamMember("a-ken", "u-ken", "Ken Thompson", teams = listOf("contractors")),
            TeamMember("a-new", null, null, teams = emptyList()),
        ),
        teams,
        photos = mapOf("u-ada" to thumbhash, "u-grace" to thumbhash, "u-linus" to thumbhash),
    )
    private val invites = listOf(
        ServerInvite("i1", ServerInvite.Status.Pending, email = "barbara@acme.com", teams = listOf("design"), expiresAt = now + 6 * day + 3_600_000, lastSentAt = now - day),
        ServerInvite("i2", ServerInvite.Status.Pending, teams = emptyList(), expiresAt = now + 2 * day + 3_600_000),
        ServerInvite("i3", ServerInvite.Status.Accepted, email = "ken@acme.com", teams = listOf("contractors")),
        ServerInvite("i4", ServerInvite.Status.Expired, email = "dennis@acme.com"),
    )

    private fun shot(name: String) {
        rule.waitForIdle()
        SystemClock.sleep(900)
        device.takeScreenshot(File(directory, "$name.png"))
    }

    private fun show(dark: Boolean = false, content: @Composable () -> Unit) {
        rule.runOnUiThread { rule.activity.enableEdgeToEdge() }
        rule.setContent {
            CompositionLocalProvider(LocalAgentPictures provides pictures) {
                HappyTheme(preference = if (dark) ThemePreference.Dark else ThemePreference.Light) {
                    ProvideWindowLayout { content() }
                }
            }
        }
    }

    @Test fun members() {
        show { Members(sheet = false) }
        shot("01-members")
    }

    @Test fun membersDark() {
        show(dark = true) { Members(sheet = false) }
        shot("01-members-dark")
    }

    @Test fun invites() {
        show { Members(sheet = true) }
        shot("02-invites")
        rule.onNodeWithTag(CloudTags.INVITE_EMAIL).performTextInput("alan@acme.com")
        rule.onNodeWithTag(CloudTags.inviteTeam("platform")).performClick()
        shot("03-invites-typed")
    }

    @Test fun invitesLink() {
        show { Members(sheet = true, notice = InviteNotice.Link("https://acme.happy-clusters.com/join#Zx81mPq0r")) }
        shot("04-invites-link")
    }

    @Test fun teamsList() {
        show { CloudTeamsScreen(TeamSource.State.Loaded(team), manages = true, creating = false, onRetry = {}, onBack = {}, onOpen = {}, onNew = {}) }
        shot("05-teams")
    }

    @Test fun teamsListDark() {
        show(dark = true) { CloudTeamsScreen(TeamSource.State.Loaded(team), manages = true, creating = false, onRetry = {}, onBack = {}, onOpen = {}, onNew = {}) }
        shot("05-teams-dark")
    }

    @Test fun teamsReadOnly() {
        show { CloudTeamsScreen(TeamSource.State.Loaded(team), manages = false, creating = false, onRetry = {}, onBack = {}, onOpen = {}, onNew = {}) }
        shot("06-teams-read-only")
    }

    private val designPage = TeamPage(
        teams[3],
        listOf(
            TeamPageMember("a-grace", "u-grace", "Grace Hopper", listOf("design")),
            TeamPageMember("a-margaret", "u-margaret", "Margaret Hamilton", listOf("design")),
            TeamPageMember("a-ken", "u-ken", "Ken Thompson", listOf("contractors")),
        ),
    )

    @Test fun customTeam() {
        show { CloudTeamScreen("design", TeamPageSource.State.Loaded(designPage), team, true, null, {}, {}, {}, {}, {}, {}, {}) }
        shot("07-team-design")
        rule.onNodeWithTag(CloudTags.TEAM_MORE).performClick()
        shot("08-team-menu")
    }

    @Test fun ownersTeam() {
        val page = TeamPage(teams[0], listOf(TeamPageMember("a-ada", "u-ada", "Ada Lovelace", listOf("owners"))))
        show { CloudTeamScreen("owners", TeamPageSource.State.Loaded(page), team, true, null, {}, {}, {}, {}, {}, {}, {}) }
        shot("09-team-owners")
    }

    @OptIn(ExperimentalMaterial3Api::class)
    @Test fun addPeople() {
        show {
            CloudTeamScreen("design", TeamPageSource.State.Loaded(designPage), team, true, null, {}, {}, {}, {}, {}, {}, {})
            var picked by remember { mutableStateOf(listOf("a-linus")) }
            ModalBottomSheet({}, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), sheetMaxWidth = ContentTokens.sheetMaxWidth, containerColor = HappyTheme.colors.surface) {
                AddPeoplePanel(team.members.filter { it.accountId !in setOf("a-grace", "a-margaret") }, team.photos, picked, { id -> picked = if (id in picked) picked - id else picked + id }, {})
            }
        }
        shot("10-add-people")
    }

    @OptIn(ExperimentalMaterial3Api::class)
    @Composable
    private fun Members(sheet: Boolean, notice: InviteNotice? = null) {
        CloudMembersScreen(
            "@acme", TeamSource.State.Loaded(team), footer = null, leaving = false, onRetry = {}, onLeave = {}, onBack = {},
            selfUserId = "u-ada", pendingInvites = 2, onInvites = {},
        )
        if (!sheet) return
        var email by remember { mutableStateOf("") }
        var picked by remember { mutableStateOf(emptyList<String>()) }
        ModalBottomSheet({}, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), sheetMaxWidth = ContentTokens.sheetMaxWidth, containerColor = HappyTheme.colors.surface) {
            CloudInvitesPanel(
                invites = InviteSource.State.Loaded(invites), teams = teams.filter { !it.builtIn }, teamName = { id -> team.teamName(id) ?: id },
                email = email, onEmail = { email = it }, picked = picked, onPick = { id -> picked = if (id in picked) picked - id else picked + id },
                busy = null, notice = notice, onSend = {}, onLink = {}, onCopy = {}, onShare = {}, onResend = {}, onRevoke = {}, onRetry = {},
            )
        }
    }

    private fun picture(ground: Int): ByteArray {
        val bitmap = Bitmap.createBitmap(256, 256, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        canvas.drawColor(ground)
        paint.color = Color.rgb(40, 30, 20)
        canvas.drawCircle(92f, 110f, 16f, paint)
        canvas.drawCircle(164f, 110f, 16f, paint)
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = 14f
        canvas.drawArc(76f, 120f, 180f, 196f, 20f, 140f, false, paint)
        return ByteArrayOutputStream().also { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
    }
}
