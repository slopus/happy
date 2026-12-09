package com.slopus.happy.ui.gates

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertTextEquals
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

    private fun aiHost(
        allowed: List<com.slopus.happy.agent.CloudDestination> = listOf(com.slopus.happy.agent.CloudDestination.Private, com.slopus.happy.agent.CloudDestination.Team),
        connections: List<com.slopus.happy.agent.CloudConnection> = emptyList(),
        added: MutableList<String> = mutableListOf(),
    ) = InferenceHost(
        providers = kotlinx.coroutines.flow.MutableStateFlow(com.slopus.happy.agent.CloudProvidersSource.State.Loaded(connections)),
        capabilities = kotlinx.coroutines.flow.MutableStateFlow(com.slopus.happy.agent.CloudCapabilities(apiKeys = true, claudeSetupToken = true, codexSignIn = true, claudeSignIn = true)),
        customCount = kotlinx.coroutines.flow.MutableStateFlow(0),
        allowed = allowed,
        addCredential = { to, vendor, kind, _ -> added += "${to.id} $vendor $kind" },
        signIn = { _, _, _ -> error("not asked") },
        defineCustom = {},
        saveBedrockRegion = {},
        changed = { added += "changed" },
    )

    private val profileDone = OnboardingGate("profile", Scope.Member, Requirement.Required, Status.Done, kind = Kind.Profile)

    @Test
    fun aBlockingGateThisAppDoesntKnowAsksForAnUpdate() {
        show(CloudOnboarding(false, gates = listOf(OnboardingGate("sso", Scope.Member, Requirement.Required, Status.Open, kind = Kind.Unknown))))
        rule.onNodeWithText("Update Happy to continue").assertIsDisplayed()
        rule.onNodeWithText("Open Google Play").assertIsDisplayed()
    }

    @Test
    fun aRoleThatCantAddProvidersIsToldSo() {
        val inference = OnboardingGate("inference", Scope.Server, Requirement.Required, Status.Open, kind = Kind.Inference(emptyList(), freeModel = true))
        show(CloudOnboarding(false, gates = listOf(inference))) { actions(it, inference = aiHost(allowed = emptyList())) }
        rule.onNodeWithText("Use a plan you already pay for, or an API key.").assertIsDisplayed()
        rule.onNodeWithText("You can't connect providers here. Ask someone who manages this server.").assertIsDisplayed()
        rule.onNodeWithTag(CloudTags.PRIMARY).assertIsNotEnabled()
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
        // Both ways from the start: the link the primary at the bottom, Invite under the field, off until the address looks right.
        rule.onNodeWithTag(CloudTags.PRIMARY).assertTextEquals("Share invite link")
        rule.onNodeWithText("Skip for now").assertIsDisplayed()
        rule.onNodeWithTag(OnboardingStepTags.INVITE).assertIsNotEnabled()
        rule.onNodeWithTag(OnboardingStepTags.INVITE_EMAIL).performTextInput("olga@acme")
        rule.onNodeWithTag(OnboardingStepTags.INVITE).assertIsNotEnabled()
        rule.onNodeWithTag(OnboardingStepTags.INVITE_EMAIL).performTextInput(".com")
        rule.onNodeWithText("Invite").performClick()
        rule.waitForIdle()
        assertEquals(listOf<String?>("olga@acme.com"), invited)
        rule.onNodeWithText("olga@acme.com").assertIsDisplayed()
        // As desktop's row: the address, then Invited once.
        assertEquals(1, rule.onAllNodesWithText("Invited").fetchSemanticsNodes().size)
        // Sent: no skipping now, Continue at the bottom, a link still to be made under it, the field ready for more.
        assertEquals(0, rule.onAllNodesWithText("Skip for now").fetchSemanticsNodes().size)
        rule.onNodeWithTag(CloudTags.PRIMARY).assertTextEquals("Continue")
        rule.onNodeWithTag(CloudTags.SECONDARY).assertTextEquals("Share invite link")
        rule.onNodeWithTag(OnboardingStepTags.INVITE_EMAIL).assertIsDisplayed()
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
    fun aServerThatCantSendEmailSaysSoUnderTheFieldAndTheLinkTakesItsPlace() {
        val shared = mutableListOf<String>()
        show(teammatesGate, build = teammates({ email ->
            if (email != null) throw com.slopus.happy.onboarding.TeamInviteRefusal.EmailNotConfigured
            com.slopus.happy.onboarding.TeamInvite("i2", "https://acme.example/join/y")
        }, shared))
        val invite = rule.onNodeWithTag(OnboardingStepTags.INVITE).fetchSemanticsNode().boundsInRoot
        rule.onNodeWithTag(OnboardingStepTags.INVITE_EMAIL).performTextInput("olga@acme.com")
        rule.onNodeWithText("Invite").performClick()
        rule.waitForIdle()
        // In the field's status line, in its kept room: nothing moves, Invite stays off, the link the way on.
        rule.onNodeWithText("This server can't send email.").assertIsDisplayed()
        assertEquals(invite, rule.onNodeWithTag(OnboardingStepTags.INVITE).fetchSemanticsNode().boundsInRoot)
        rule.onNodeWithTag(OnboardingStepTags.INVITE).assertIsNotEnabled()
        rule.onNodeWithTag(CloudTags.PRIMARY).assertTextEquals("Share invite link")
        rule.onNodeWithText("Share invite link").performClick()
        rule.waitForIdle()
        assertEquals(listOf("https://acme.example/join/y"), shared)
        rule.onNodeWithText("Invite link").assertIsDisplayed()
        rule.onNodeWithText("Anyone with the link can join.").assertIsDisplayed()
        // The link's row in the field's place, sharing again from there; Continue alone at the bottom.
        assertEquals(0, rule.onAllNodesWithTag(OnboardingStepTags.INVITE_EMAIL).fetchSemanticsNodes().size)
        assertEquals(0, rule.onAllNodesWithText("Share invite link").fetchSemanticsNodes().size)
        rule.onNodeWithTag(CloudTags.PRIMARY).assertTextEquals("Continue")
        rule.onNodeWithText("Share").performClick()
        assertEquals(listOf("https://acme.example/join/y", "https://acme.example/join/y"), shared)
    }

    @Test
    fun aServerWithoutInvitesSendsThePersonToTheWeb() {
        show(teammatesGate, build = teammates({ throw com.slopus.happy.onboarding.TeamInviteRefusal.Unsupported }, mutableListOf()))
        rule.onNodeWithText("Share invite link").performClick()
        rule.waitForIdle()
        rule.onNodeWithText("This server takes invites in Happy on your computer or on the web.").assertIsDisplayed()
        assertEquals(0, rule.onAllNodesWithTag(OnboardingStepTags.INVITE_EMAIL).fetchSemanticsNodes().size)
        rule.onNodeWithTag(CloudTags.PRIMARY).assertTextEquals("Open on the web")
        rule.onNodeWithText("Skip for now").assertIsDisplayed()
    }

    @Test
    fun anInviteThatFailsIsAToastAndTheStepStaysAsItWas() {
        show(teammatesGate, build = teammates({ error("offline") }, mutableListOf()))
        rule.onNodeWithTag(OnboardingStepTags.INVITE_EMAIL).performTextInput("olga@acme.com")
        rule.onNodeWithText("Invite").performClick()
        rule.waitForIdle()
        rule.onNodeWithText("Couldn't send the invite. Try again.").assertIsDisplayed()
        rule.onNodeWithTag(OnboardingStepTags.INVITE).assertIsEnabled()
        rule.onNodeWithTag(CloudTags.PRIMARY).assertTextEquals("Share invite link")
    }

    @Test
    fun continueOnTheLastStepSpinsUntilTheFlowHasMovedOn() {
        val done = CloudOnboarding(false, gates = listOf(OnboardingGate("teammates", Scope.Server, Requirement.Optional, Status.Done, kind = Kind.Teammates(false, 1))))
        // Pinned, as the flow keeps the step on screen until it is left.
        show(done, pinned = "teammates", build = { plan ->
            OnboardingActions(
                skip = {}, check = {}, saveName = {}, savePhoto = {}, web = null, onBack = null, exit = null,
                done = plan.currentDone, skippable = plan.skippable, leave = { asked += "leave" },
                teammates = TeammatesHost({ error("not asked") }, share = {}),
                finishing = Finishing.Continue,
            )
        })
        rule.onNodeWithTag(CloudTags.PRIMARY).assertIsNotEnabled()
        rule.onNodeWithTag(CloudTags.SECONDARY).assertIsNotEnabled()
        rule.onNodeWithTag(OnboardingStepTags.INVITE_EMAIL).assertIsNotEnabled()
        rule.onNodeWithTag(CloudTags.PRIMARY).performClick()
        assertEquals(emptyList<String>(), asked)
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
