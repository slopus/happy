package com.slopus.happy.ui.gates

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsFocused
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
import com.slopus.happy.ui.assertBox
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.components.RoundButtonSize
import com.slopus.happy.ui.connection.CloudSpec
import com.slopus.happy.ui.node
import com.slopus.happy.ui.connection.CloudTags
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import kotlin.math.abs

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
        onComputer: (() -> Unit)? = null,
    ) = OnboardingActions(
        skip = { asked += "skip $it" },
        check = { asked += "check"; if (checkFails) error("offline") },
        saveName = { asked += "name $it" },
        savePhoto = { asked += "photo" },
        web = "https://acme.example/",
        exit = { asked += "exit" },
        done = plan.currentDone && plan.stance == OnboardingPlan.Stance.Act,
        skippable = plan.skippable,
        leave = { asked += "leave" },
        inference = inference,
        teammates = teammates,
        notifications = notifications,
        onComputer = onComputer,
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

    /** A required step after another: ✕ closes the walk like any other step's, and there is no way back to the step before. */
    @Test
    fun aRequiredStepHasExitAndNoBack() {
        val inference = OnboardingGate("inference", Scope.Server, Requirement.Required, Status.Open, blocking = true, kind = Kind.Inference(emptyList(), freeModel = true))
        show(CloudOnboarding(false, gates = listOf(profileDone, inference)), passed = setOf("profile")) { actions(it, inference = aiHost()) }
        rule.onNodeWithTag(com.slopus.happy.ui.components.HeaderTags.LEFT).assertDoesNotExist()
        rule.onNodeWithText("Skip for now").assertDoesNotExist()
        rule.onNodeWithTag(CloudOnboardingTags.SAVE_EXIT).performClick()
        assertEquals(listOf("exit"), asked)
    }

    @Test
    fun theAiStepOffersItsProvidersBeforeThePersonsPermissionsAreRead() {
        val inference = OnboardingGate("inference", Scope.Server, Requirement.Required, Status.Open, kind = Kind.Inference(emptyList(), freeModel = true))
        show(CloudOnboarding(false, gates = listOf(inference))) { actions(it, inference = aiHost(allowed = emptyList())) }
        rule.onNodeWithText("Use a plan you already pay for, or an API key.").assertIsDisplayed()
        rule.onNodeWithText("ChatGPT").assertIsDisplayed()
    }

    /** Before an account is linked: Set up AI on your computer hands setup over, Skip for now still under it; neither completes nor skips anything by itself. */
    @Test
    fun theAiStepOffersTheComputerUntilAnAccountIsLinked() {
        val inference = OnboardingGate("inference", Scope.Server, Requirement.Optional, Status.Open, kind = Kind.Inference(emptyList(), freeModel = true))
        show(CloudOnboarding(false, gates = listOf(inference))) { actions(it, inference = aiHost(), onComputer = { asked += "computer" }) }
        rule.onNodeWithTag(OnboardingStepTags.ON_COMPUTER).assertIsDisplayed()
        rule.onNodeWithText("Set up AI on your computer").assertIsDisplayed()
        rule.onNodeWithText("Skip for now").assertIsDisplayed()
        rule.onNodeWithText("Continue").assertIsNotEnabled()
        rule.onNodeWithText("Set up AI on your computer").performClick()
        assertEquals(listOf("computer"), asked)
    }

    @Test
    fun theAiStepDropsTheComputerOnceAnAccountIsLinked() {
        val inference = OnboardingGate("inference", Scope.Server, Requirement.Optional, Status.Open, kind = Kind.Inference(emptyList(), freeModel = true))
        val linked = listOf(com.slopus.happy.agent.CloudConnection("openai", "OpenAI", "private", "tenant", listOf("openai"), emptyList(), 1, emptyList(), true))
        show(CloudOnboarding(false, gates = listOf(inference))) { actions(it, inference = aiHost(connections = linked), onComputer = { asked += "computer" }) }
        rule.onNodeWithTag(OnboardingStepTags.ON_COMPUTER).assertDoesNotExist()
    }

    @Test
    fun gitHubLeadsThenTheNeededPluginsAndTheRestAreOnlyShown() {
        val gate = Kind.Plugins(listOf("linear"), listOf(Kind.Plugins.Plugin("linear", "Linear", required = true, active = false)))
        fun plugin(id: String, feature: Boolean = false) = com.slopus.happy.plugins.Plugin(id, id, id.replaceFirstChar { it.uppercase() }, "", "1", null, emptyList(), true, emptyList(), com.slopus.happy.plugins.Installability.Installable, false, feature)
        val snapshot = com.slopus.happy.plugins.PluginsSnapshot(
            listOf(plugin("linear"), plugin("github"), plugin("slack"), plugin("voice", feature = true)),
            listOf(com.slopus.happy.plugins.PluginInstallation("i1", "github", "GitHub", 1, null, com.slopus.happy.plugins.InstallationStatus.Active, null, null, true)),
            canManage = true,
        )
        val loaded = com.slopus.happy.plugins.PluginsState.Loaded(snapshot)
        val rows = pluginRows(gate, loaded)
        assertEquals(listOf("github" to true, "linear" to false), rows.map { it.id to it.active })
        assertEquals(listOf(false, true), rows.map { it.required })
        assertEquals(listOf(null to listOf("slack")), toolSections(gate, loaded).map { it.title to it.plugins.map { p -> p.id } })
        // Before the catalog answers: the gate's own word.
        assertEquals(listOf(PluginRow("linear", "linear", "Linear", required = true, active = false)), pluginRows(gate, com.slopus.happy.plugins.PluginsState.Loading))
    }

    private fun teammates(invite: suspend (String?) -> com.slopus.happy.onboarding.TeamInvite, shared: MutableList<String>): (OnboardingPlan) -> OnboardingActions =
        { plan -> actions(plan, teammates = TeammatesHost(invite, share = { shared += it })) }

    private val teammatesGate = CloudOnboarding(false, gates = listOf(OnboardingGate("teammates", Scope.Server, Requirement.Optional, Status.Open, kind = Kind.Teammates(false, 1))))

    @Test
    fun anInviteGoesByEmailAndTheStepStaysForMoreUntilContinue() {
        val invited = mutableListOf<String?>()
        show(teammatesGate, build = teammates({ email -> invited += email; com.slopus.happy.onboarding.TeamInvite("i1", "https://acme.example/join/x", if (email == "bo@acme.com") "failed" else "sent") }, mutableListOf()))
        rule.onNodeWithText("Invite your team").assertIsDisplayed()
        rule.onNodeWithTag(OnboardingStepTags.INVITE_EMAIL).performTextInput("olga@acme")
        // Not an address yet: Send invite is on, and sends nothing.
        rule.onNodeWithText("Invite").performClick()
        rule.waitForIdle()
        assertEquals(emptyList<String?>(), invited)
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

    /** iOS's: Send invite is always on; without an address it shakes the field, 8 each way, and puts the cursor in it. */
    @Test
    fun sendInviteWithoutAnAddressShakesTheFieldAndFocusesIt() {
        val invited = mutableListOf<String?>()
        show(teammatesGate, build = teammates({ email -> invited += email; com.slopus.happy.onboarding.TeamInvite("i1", null, "sent") }, mutableListOf()))
        val rest = rule.node(OnboardingStepTags.INVITE_EMAIL).bounds
        rule.onNodeWithTag(CloudTags.PRIMARY).assertIsEnabled()
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag(CloudTags.PRIMARY).performClick()
        // Frame by frame through the shake: it swings sideways only, as far as 8.
        var widest = 0f
        repeat(30) {
            rule.mainClock.advanceTimeByFrame()
            val swung = rule.node(OnboardingStepTags.INVITE_EMAIL).bounds
            assertEquals(rest.top, swung.top)
            widest = maxOf(widest, abs((swung.left - rest.left).value))
        }
        assertTrue("widest swing $widest", widest > 6f && widest <= INVITE_SHAKE + 0.34f)
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        assertEquals(rest, rule.node(OnboardingStepTags.INVITE_EMAIL).bounds)
        rule.onNodeWithTag(OnboardingStepTags.INVITE_EMAIL).assertIsFocused()
        assertEquals(emptyList<String?>(), invited)
    }

    /** Skip for now is a ghost pill under Send invite (iOS's), as tall and wide as it, a pill's gap under it. */
    @Test
    fun skipForNowIsAPillUnderSendInvite() {
        show(teammatesGate, build = teammates({ error("not sent") }, mutableListOf()))
        val send = rule.node(CloudTags.PRIMARY).bounds
        val skip = rule.node(CloudTags.SECONDARY).bounds
        rule.onNodeWithText("Skip for now").assertIsDisplayed()
        assertBox("skip", skip, send.left, send.bottom + CloudSpec.pillGap, send.right - send.left, RoundButtonSize.Large.height)
    }

    private fun computer(linked: Boolean) = CloudOnboarding(false, gates = listOf(OnboardingGate(
        OnboardingGate.CONTINUE_ON_COMPUTER, Scope.Member, if (linked) Requirement.Optional else Requirement.Required, Status.Open,
        blocking = false, canComplete = true, kind = Kind.ContinueOnComputer(linked),
    )))

    /** With AI linked the step is optional: Set up your desktop, Scan QR code, and Skip for now a pill as Invite your team's. */
    @Test
    fun theOptionalComputerStepIsSetUpYourDesktopWithSkipAPill() {
        show(computer(linked = true))
        rule.onNodeWithText("Set up your desktop").assertIsDisplayed()
        rule.onNodeWithText("Continue on your computer").assertDoesNotExist()
        rule.onNodeWithText("Scan QR code").assertIsDisplayed()
        val scan = rule.node(CloudTags.PRIMARY).bounds
        assertBox("skip", rule.node(CloudTags.SECONDARY).bounds, scan.left, scan.bottom + CloudSpec.pillGap, scan.right - scan.left, RoundButtonSize.Large.height)
        rule.onNodeWithText("Skip for now").performClick()
        rule.waitForIdle()
        assertEquals(listOf("skip ${OnboardingGate.CONTINUE_ON_COMPUTER}"), asked)
    }

    /** Without AI linked the computer is the way on: Continue on your computer, and no Skip. */
    @Test
    fun theRequiredComputerStepIsContinueOnYourComputer() {
        show(computer(linked = false))
        rule.onNodeWithText("Continue on your computer").assertIsDisplayed()
        rule.onNodeWithText("Set up your desktop").assertDoesNotExist()
        rule.onNodeWithText("Skip for now").assertDoesNotExist()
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
        rule.onNodeWithTag(CloudTags.PRIMARY).assertIsDisplayed()
        rule.onNodeWithText("GitHub").performScrollTo().assertIsDisplayed()
        rule.onNodeWithTag(CloudTags.PRIMARY).assertIsDisplayed()
    }
}
