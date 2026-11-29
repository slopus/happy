package com.slopus.happy.ui.gates

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.onboarding.CloudOnboarding
import com.slopus.happy.onboarding.OnboardingGate
import com.slopus.happy.onboarding.OnboardingGate.Kind
import com.slopus.happy.onboarding.OnboardingGate.Requirement
import com.slopus.happy.onboarding.OnboardingGate.Scope
import com.slopus.happy.onboarding.OnboardingGate.Status
import com.slopus.happy.onboarding.OnboardingPlan
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.connection.CloudTags
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/** The onboarding flow's screens, each from the plan's gate on screen, doing what the server is asked, in desktop's words. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class CloudOnboardingFlowTest {
    @get:Rule val rule = createComposeRule()

    private val asked = mutableListOf<String>()

    private fun actions(
        plan: OnboardingPlan,
        checkFails: Boolean = false,
        inference: InferenceHost? = null,
        teammates: TeammatesHost? = null,
        notifications: NotificationsHost? = null,
    ) = OnboardingActions(
        skip = { asked += "skip $it" },
        check = { asked += "check"; if (checkFails) error("offline") },
        saveName = { asked += "name $it" },
        savePhoto = { asked += "photo" },
        web = "https://acme.example/",
        onBack = plan.previous?.let { previous -> { asked += "back $previous" } },
        exit = if (plan.blocked) null else ({ asked += "exit" }),
        done = plan.currentDone && plan.stance == OnboardingPlan.Stance.Act,
        skippable = plan.skippable,
        leave = { asked += "leave" },
        inference = inference,
        teammates = teammates,
        notifications = notifications,
    )

    private fun show(onboarding: CloudOnboarding, passed: Set<String> = emptySet(), pinned: String? = null, build: (OnboardingPlan) -> OnboardingActions = { actions(it) }) {
        val plan = OnboardingPlan.of(onboarding, passed, pinned)
        rule.setHappyContent { CloudOnboardingFlow(onboarding, plan, "@acme", "acme", "Olga", build(plan)) }
    }

    private val profileDone = OnboardingGate("profile", Scope.Member, Requirement.Required, Status.Done, kind = Kind.Profile)

    @Test
    fun waitingNamesTheOwnerAndTheStepAndChecksAgain() {
        val plugins = OnboardingGate("plugins", Scope.Server, Requirement.Required, Status.Open, canComplete = false, kind = Kind.Plugins(emptyList(), emptyList()))
        show(CloudOnboarding(false, gates = listOf(profileDone, plugins), owners = listOf("Olga")), passed = setOf("profile")) { actions(it, checkFails = true) }
        rule.onNodeWithText("Waiting for your admin").assertIsDisplayed()
        rule.onNodeWithText("Olga needs to finish “Tools” before you can start. Let them know you’re here. This page moves on by itself once it’s done.").assertIsDisplayed()
        // Blocked: no Save and exit, and Back to the profile.
        assertEquals(0, rule.onAllNodesWithTag(CloudTags.BAR_ACTION).fetchSemanticsNodes().size)
        rule.onNodeWithText("Check again").performClick()
        rule.waitForIdle()
        assertEquals(listOf("check"), asked)
        rule.onNodeWithTag(CloudOnboardingTags.PROBLEM).assertIsDisplayed()
        rule.onNodeWithText("Couldn't reach the server. Try again.").assertIsDisplayed()
        rule.onNodeWithTag(com.slopus.happy.ui.components.HeaderTags.LEFT).performClick()
        assertEquals(listOf("check", "back profile"), asked)
    }

    @Test
    fun manyOwnersAreNamedAndNoneIsAnOwner() {
        val plugins = OnboardingGate("plugins", Scope.Server, Requirement.Required, Status.Open, canComplete = false, kind = Kind.Plugins(emptyList(), emptyList()))
        show(CloudOnboarding(false, gates = listOf(plugins), owners = listOf("Olga", "Sam", "Ana")))
        rule.onNodeWithText("Olga, Sam or Ana needs to finish “Tools” before you can start. Let an owner know you’re here. This page moves on by itself once it’s done.").assertIsDisplayed()
    }

    @Test
    fun aStepTheServerCantTellYetIsAlmostReady() {
        val app = OnboardingGate("mobileApp", Scope.Member, Requirement.Required, Status.Unavailable, kind = Kind.MobileApp(false, null, null))
        show(CloudOnboarding(false, gates = listOf(app)))
        rule.onNodeWithText("Almost ready").assertIsDisplayed()
        rule.onNodeWithText("This server can’t check “Phone” yet. There’s nothing to do here. This page moves on by itself as soon as it can.").assertIsDisplayed()
    }

    @Test
    fun aBlockingGateThisAppDoesntKnowAsksForAnUpdate() {
        show(CloudOnboarding(false, gates = listOf(OnboardingGate("sso", Scope.Member, Requirement.Required, Status.Open, kind = Kind.Unknown))))
        rule.onNodeWithText("Update Happy to continue").assertIsDisplayed()
        rule.onNodeWithText("Open Google Play").assertIsDisplayed()
    }

    @Test
    fun anOptionalStepIsSkippedOrPutAwayAndTheProgressShows() {
        val team = OnboardingGate("teammates", Scope.Server, Requirement.Optional, Status.Open, kind = Kind.Teammates(false, 1))
        show(CloudOnboarding(false, gates = listOf(profileDone, team)), passed = setOf("profile")) { actions(it, teammates = TeammatesHost(invite = { error("not asked") }, share = {})) }
        rule.onNodeWithText("Invite your team").assertIsDisplayed()
        rule.onNodeWithText("Everyone you invite joins @acme as a member.").assertIsDisplayed()
        rule.onNodeWithTag(CloudOnboardingTags.PROGRESS).assertIsDisplayed()
        rule.onNodeWithText("Skip for now").performClick()
        rule.waitForIdle()
        rule.onNodeWithText("Save and exit").performClick()
        assertEquals(listOf("skip teammates", "exit"), asked)
    }

    @Test
    fun aStepDoneWhileOnScreenSaysContinue() {
        val inference = OnboardingGate("inference", Scope.Server, Requirement.Optional, Status.Done, kind = Kind.Inference(listOf("openai"), freeModel = false))
        show(CloudOnboarding(false, gates = listOf(profileDone, inference)), passed = setOf("profile"), pinned = "inference")
        rule.onNodeWithText("Connect your AI").assertIsDisplayed()
        assertEquals(0, rule.onAllNodesWithText("Skip for now").fetchSemanticsNodes().size)
        rule.onNodeWithText("Continue").performClick()
        assertEquals(listOf("leave"), asked)
    }

    @Test
    fun aRoleThatCantAddProvidersIsToldSo() {
        val inference = OnboardingGate("inference", Scope.Server, Requirement.Required, Status.Open, kind = Kind.Inference(emptyList(), freeModel = true))
        show(CloudOnboarding(false, gates = listOf(inference))) { actions(it, inference = InferenceHost(offer = { error("not asked") }, custom = false, allowed = false, open = {})) }
        rule.onNodeWithText("Use a plan you already pay for, or an API key.").assertIsDisplayed()
        rule.onNodeWithText("Connect a provider").performClick()
        rule.onNodeWithText("You can't connect providers here. Ask someone who manages this server.").assertIsDisplayed()
    }

    @Test
    fun gitHubLeadsTheToolsStepWhereTheServerOffersIt() {
        val plugins = OnboardingGate("plugins", Scope.Server, Requirement.Optional, Status.Open, kind = Kind.Plugins(emptyList(), listOf(Kind.Plugins.Plugin("github", "GitHub", required = false, active = false))))
        show(CloudOnboarding(false, gates = listOf(plugins)))
        rule.onNodeWithText("Connect your tools").assertIsDisplayed()
        rule.onNodeWithText("Start with GitHub, so agents can work in your team’s code.").assertIsDisplayed()
    }

    @Test
    fun theNeededPluginsComeFirstThenTheCatalogsOthers() {
        val gate = Kind.Plugins(listOf("github"), listOf(Kind.Plugins.Plugin("github", "GitHub", required = true, active = false)))
        fun plugin(id: String) = com.slopus.happy.plugins.Plugin(id, id, id.replaceFirstChar { it.uppercase() }, "", "1", null, emptyList(), true, emptyList(), com.slopus.happy.plugins.Installability.Installable, false)
        val snapshot = com.slopus.happy.plugins.PluginsSnapshot(
            listOf(plugin("linear"), plugin("github")),
            listOf(com.slopus.happy.plugins.PluginInstallation("i1", "github", "GitHub", 1, null, com.slopus.happy.plugins.InstallationStatus.Active, null, null, true)),
            canManage = true,
        )
        val rows = pluginRows(gate, com.slopus.happy.plugins.PluginsState.Loaded(snapshot))
        assertEquals(listOf("github" to true, "linear" to false), rows.map { it.id to it.active })
        assertEquals(listOf(true, false), rows.map { it.required })
        // Before the catalog answers: the gate's own word.
        assertEquals(listOf(PluginRow("github", "github", "GitHub", required = true, active = false)), pluginRows(gate, com.slopus.happy.plugins.PluginsState.Loading))
    }

    private fun teammates(invite: suspend (String?) -> com.slopus.happy.onboarding.TeamInvite, shared: MutableList<String>): (OnboardingPlan) -> OnboardingActions =
        { plan -> actions(plan, teammates = TeammatesHost(invite, share = { shared += it })) }

    private val teammatesGate = CloudOnboarding(false, gates = listOf(OnboardingGate("teammates", Scope.Server, Requirement.Optional, Status.Open, kind = Kind.Teammates(false, 1))))

    @Test
    fun anInviteGoesByEmailAndTheStepStaysForMoreUntilContinue() {
        val invited = mutableListOf<String?>()
        show(teammatesGate, build = teammates({ email -> invited += email; com.slopus.happy.onboarding.TeamInvite("i1", "https://acme.example/join/x", if (email == "bo@acme.com") "failed" else "sent") }, mutableListOf()))
        rule.onNodeWithText("Invite your team").assertIsDisplayed()
        rule.onNodeWithTag(CloudTags.PRIMARY).assertIsNotEnabled()
        rule.onNodeWithTag(OnboardingStepTags.INVITE_EMAIL).performTextInput("olga@acme")
        rule.onNodeWithTag(CloudTags.PRIMARY).assertIsNotEnabled()
        rule.onNodeWithTag(OnboardingStepTags.INVITE_EMAIL).performTextInput(".com")
        rule.onNodeWithText("Invite").performClick()
        rule.waitForIdle()
        assertEquals(listOf<String?>("olga@acme.com"), invited)
        rule.onNodeWithText("olga@acme.com").assertIsDisplayed()
        // As desktop's row: the address, then Invited once.
        assertEquals(1, rule.onAllNodesWithText("Invited").fetchSemanticsNodes().size)
        // Sent: no skipping now, and the step waits for Continue.
        assertEquals(0, rule.onAllNodesWithText("Skip for now").fetchSemanticsNodes().size)
        assertEquals(listOf("check"), asked)
        rule.onNodeWithTag(OnboardingStepTags.INVITE_EMAIL).performTextInput("bo@acme.com")
        rule.onNodeWithText("Invite").performClick()
        rule.waitForIdle()
        rule.onNodeWithText("Not sent").assertIsDisplayed()
        rule.onNodeWithText("Share").assertIsDisplayed()
        rule.onNodeWithText("Continue").performClick()
        assertEquals(listOf("check", "check", "leave"), asked)
    }

    @Test
    fun aServerThatCantSendEmailSharesALinkInstead() {
        val shared = mutableListOf<String>()
        show(teammatesGate, build = teammates({ email ->
            if (email != null) throw com.slopus.happy.onboarding.TeamInviteRefusal.EmailNotConfigured
            com.slopus.happy.onboarding.TeamInvite("i2", "https://acme.example/join/y")
        }, shared))
        rule.onNodeWithTag(OnboardingStepTags.INVITE_EMAIL).performTextInput("olga@acme.com")
        rule.onNodeWithText("Invite").performClick()
        rule.waitForIdle()
        rule.onNodeWithText("This server can't send email yet. Share an invite link instead.").assertIsDisplayed()
        rule.onNodeWithText("Share invite link").performClick()
        rule.waitForIdle()
        assertEquals(listOf("https://acme.example/join/y"), shared)
        rule.onNodeWithText("Invite link").assertIsDisplayed()
        rule.onNodeWithText("Anyone with the link can join.").assertIsDisplayed()
        rule.onNodeWithText("Continue").assertIsDisplayed()
    }

    private fun notifications(outcome: PushOutcome, opened: MutableList<String>): (OnboardingPlan) -> OnboardingActions =
        { plan -> actions(plan, notifications = NotificationsHost(turnOn = { outcome }, openSettings = { opened += "settings" }, store = { opened += "store" })) }

    private val mobileAppGate = CloudOnboarding(false, gates = listOf(OnboardingGate("mobileApp", Scope.Member, Requirement.Optional, Status.Open, kind = Kind.MobileApp(false, null, null))))

    @Test
    fun notificationsTurnedOnRegisterAndTheServerIsReadAgain() {
        show(mobileAppGate, build = notifications(PushOutcome.Registered, mutableListOf()))
        rule.onNodeWithTag(CloudTags.PRIMARY).performClick()
        rule.waitForIdle()
        assertEquals(listOf("check"), asked)
    }

    @Test
    fun notificationsTurnedOffOpenTheSettingsAndABuildWithoutPushGooglePlay() {
        val opened = mutableListOf<String>()
        show(mobileAppGate, build = notifications(PushOutcome.Denied, opened))
        rule.onNodeWithTag(CloudTags.PRIMARY).performClick()
        rule.waitForIdle()
        rule.onNodeWithText("Notifications are off for Happy. Turn them on in Settings, then come back.").assertIsDisplayed()
        rule.onNodeWithText("Open settings").performClick()
        assertEquals(listOf("settings"), opened)
        assertEquals(emptyList<String>(), asked)
    }

    @Test
    fun aBuildWithoutPushOffersGooglePlay() {
        val opened = mutableListOf<String>()
        show(mobileAppGate, build = notifications(PushOutcome.Unsupported, opened))
        rule.onNodeWithTag(CloudTags.PRIMARY).performClick()
        rule.waitForIdle()
        rule.onNodeWithText("Open Google Play").performClick()
        assertEquals(listOf("store"), opened)
    }

    @Test
    @Config(qualifiers = PHONE, fontScale = 2f)
    fun atTheLargestTextTheActionsStayInViewAndTheWordsScroll() {
        val plugins = OnboardingGate(
            "plugins", Scope.Server, Requirement.Optional, Status.Open,
            kind = Kind.Plugins(emptyList(), listOf("GitHub", "Linear", "Notion", "Slack", "Sentry").map { Kind.Plugins.Plugin(it.lowercase(), it, required = false, active = false) }),
        )
        show(CloudOnboarding(false, gates = listOf(plugins)))
        rule.onNodeWithTag(CloudTags.SECONDARY).assertIsDisplayed()
        rule.onNodeWithText("Sentry").performScrollTo().assertIsDisplayed()
        rule.onNodeWithTag(CloudTags.SECONDARY).assertIsDisplayed()
    }
}
