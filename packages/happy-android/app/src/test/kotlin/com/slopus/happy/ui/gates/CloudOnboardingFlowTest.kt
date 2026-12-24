package com.slopus.happy.ui.gates

import androidx.compose.ui.test.SemanticsNodeInteractionsProvider
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.Money
import com.slopus.happy.agent.Promotion
import com.slopus.happy.onboarding.CloudOnboarding
import com.slopus.happy.onboarding.OnboardingGate
import com.slopus.happy.onboarding.OnboardingGate.Kind
import com.slopus.happy.onboarding.OnboardingGate.Requirement
import com.slopus.happy.onboarding.OnboardingGate.Scope
import com.slopus.happy.onboarding.OnboardingGate.Status
import com.slopus.happy.onboarding.OnboardingPlan
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertBox
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.components.HeaderTags
import com.slopus.happy.ui.components.RoundButtonSize
import com.slopus.happy.ui.components.ToastTags
import com.slopus.happy.ui.connection.CloudSpec
import com.slopus.happy.ui.node
import com.slopus.happy.ui.connection.CloudTags
import com.slopus.happy.ui.start.StartSpec
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import kotlin.math.abs

/** Check the unmerged tree for both toolbar icons and text actions, including the old exit tag. */
internal fun SemanticsNodeInteractionsProvider.assertNoOnboardingExit() {
    val controls = hasTestTag(HeaderTags.LEFT) or hasTestTag(CloudTags.CLOSE) or hasTestTag("cloudOnboarding.saveExit")
    val labels = listOf("Back", "Go back", "Save and exit", "Close")
    val forbidden = labels.fold(controls) { matcher, label -> matcher or hasText(label) or hasContentDescription(label) }
    onNode(forbidden, useUnmergedTree = true).assertDoesNotExist()
}

/** A step's Skip: the walk's bar's words, in the ⋮'s place ([StepBarAction]), never a pill on the step. */
internal val skipInTheBar = hasTestTag(CloudTags.BAR_ACTION) and hasText("Skip")

/** The walk's Skip in its bar ([skipInTheBar]). */
internal fun SemanticsNodeInteractionsProvider.barSkip() = onNode(skipInTheBar)

/** No way past the step: no Skip in the bar, and no Skip or Skip for now anywhere else. */
internal fun SemanticsNodeInteractionsProvider.assertNoSkip() {
    onAllNodes(hasTestTag(CloudTags.BAR_ACTION) or hasText("Skip") or hasText("Skip for now"), useUnmergedTree = true).assertCountEquals(0)
}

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
        card: CardHost? = null,
        credit: CreditHost? = null,
    ) = OnboardingActions(
        skip = { asked += "skip $it" },
        check = { asked += "check"; if (checkFails) error("offline") },
        saveName = { asked += "name $it" },
        savePhoto = { asked += "photo" },
        web = "https://acme.example/",
        done = plan.currentDone && plan.stance == OnboardingPlan.Stance.Act,
        skippable = plan.skippable,
        leave = { asked += "leave" },
        inference = inference,
        teammates = teammates,
        notifications = notifications,
        card = card,
        credit = credit,
    )

    private fun show(onboarding: CloudOnboarding, passed: Set<String> = emptySet(), pinned: String? = null, build: (OnboardingPlan) -> OnboardingActions = { actions(it) }) {
        val plan = OnboardingPlan.of(onboarding, passed, pinned)
        rule.setHappyContent { CloudOnboardingFlow(onboarding, plan, "@acme", "acme", "Olga", build(plan)) }
        rule.assertNoOnboardingExit()
    }

    private fun aiHost(
        allowed: List<com.slopus.happy.agent.CloudDestination> = listOf(com.slopus.happy.agent.CloudDestination.Private, com.slopus.happy.agent.CloudDestination.Team),
        connections: List<com.slopus.happy.agent.CloudConnection> = emptyList(),
        added: MutableList<String> = mutableListOf(),
    ) = InferenceHost(
        providers = kotlinx.coroutines.flow.MutableStateFlow(com.slopus.happy.agent.CloudProvidersSource.State.Loaded(connections)),
        capabilities = kotlinx.coroutines.flow.MutableStateFlow(com.slopus.happy.agent.CloudCapabilities(apiKeys = true, claudeSetupToken = true, codexSignIn = true)),
        customCount = kotlinx.coroutines.flow.MutableStateFlow(0),
        allowed = allowed,
        addCredential = { to, vendor, kind, _ -> added += "${to.id} $vendor $kind" },
        signIn = { _, _ -> error("not asked") },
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
    fun aRequiredStepAfterAnotherHasNoExitBackOrSkip() {
        val inference = OnboardingGate("inference", Scope.Server, Requirement.Required, Status.Open, blocking = true, kind = Kind.Inference(emptyList(), freeModel = true))
        show(CloudOnboarding(false, gates = listOf(profileDone, inference)), passed = setOf("profile")) { actions(it, inference = aiHost()) }
        rule.onNodeWithText("Continue").assertIsNotEnabled()
        rule.assertNoSkip()
    }

    @Test
    fun theAiStepOffersItsProvidersBeforeThePersonsPermissionsAreRead() {
        val inference = OnboardingGate("inference", Scope.Server, Requirement.Required, Status.Open, kind = Kind.Inference(emptyList(), freeModel = true))
        show(CloudOnboarding(false, gates = listOf(inference))) { actions(it, inference = aiHost(allowed = emptyList())) }
        rule.onNodeWithText("Use a plan you already pay for, or an API key.").assertIsDisplayed()
        rule.onNodeWithText("ChatGPT").assertIsDisplayed()
    }

    /**
     * Before an account is linked: no Set up AI on your computer (iOS's, Steve
     * 2026-12-14). The one action, Continue greyed out until something is
     * linked, sits alone where every step's last action does, with nothing
     * under it; Skip is the bar's (Kirill, 2026-12-16).
     */
    @Test
    fun theAiStepHasNoWayToTheComputer() {
        val inference = OnboardingGate("inference", Scope.Server, Requirement.Optional, Status.Open, kind = Kind.Inference(emptyList(), freeModel = true))
        show(CloudOnboarding(false, gates = listOf(inference))) { actions(it, inference = aiHost()) }
        rule.onAllNodesWithText("Set up AI on your computer").assertCountEquals(0)
        rule.onAllNodesWithTag(CloudTags.SECONDARY).assertCountEquals(0)
        rule.onAllNodesWithText("Skip for now").assertCountEquals(0)
        rule.onNodeWithTag(CloudTags.PRIMARY).assertTextEquals("Continue").assertIsNotEnabled()
        assertDp("Continue's foot", rule.onRoot().bounds.bottom - StartSpec.bottomPadding, rule.node(CloudTags.PRIMARY).bounds.bottom)
        rule.barSkip().assertIsDisplayed().performClick()
        rule.waitForIdle()
        assertEquals(listOf("skip inference"), asked)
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
        assertEquals(listOf(ToolJob.More to listOf("slack")), toolSections(gate, loaded).map { it.job to it.tools.map { t -> t.id } })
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
        rule.assertNoSkip()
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

    /** Skip is the bar's while nothing is sent (Kirill, 2026-12-16): Send invite is the step's one action, where every step's last one is. */
    @Test
    fun skipIsInTheBarAndSendInviteIsTheOneAction() {
        show(teammatesGate, build = teammates({ error("not sent") }, mutableListOf()))
        rule.onAllNodesWithTag(CloudTags.SECONDARY).assertCountEquals(0)
        rule.onAllNodesWithText("Skip for now").assertCountEquals(0)
        rule.onNodeWithTag(CloudTags.PRIMARY).assertTextEquals("Invite")
        assertDp("Send invite's foot", rule.onRoot().bounds.bottom - StartSpec.bottomPadding, rule.node(CloudTags.PRIMARY).bounds.bottom)
        rule.barSkip().assertIsDisplayed().performClick()
        rule.waitForIdle()
        assertEquals(listOf("skip teammates"), asked)
    }

    private fun computer(linked: Boolean) = CloudOnboarding(false, gates = listOf(OnboardingGate(
        OnboardingGate.CONTINUE_ON_COMPUTER, Scope.Member, if (linked) Requirement.Optional else Requirement.Required, Status.Open,
        blocking = false, canComplete = true, kind = Kind.ContinueOnComputer(linked),
    )))

    /** With AI linked the step is optional: Set up your desktop, Scan QR code its one action, and Skip in the bar as Invite your team's. */
    @Test
    fun theOptionalComputerStepIsSetUpYourDesktopWithSkipInTheBar() {
        show(computer(linked = true))
        rule.onNodeWithText("Set up your desktop").assertIsDisplayed()
        rule.onNodeWithText("Continue on your computer").assertDoesNotExist()
        rule.onNodeWithTag(CloudTags.PRIMARY).assertTextEquals("Scan QR code")
        rule.onAllNodesWithTag(CloudTags.SECONDARY).assertCountEquals(0)
        assertDp("Scan QR code's foot", rule.onRoot().bounds.bottom - StartSpec.bottomPadding, rule.node(CloudTags.PRIMARY).bounds.bottom)
        rule.barSkip().assertIsDisplayed().performClick()
        rule.waitForIdle()
        assertEquals(listOf("skip ${OnboardingGate.CONTINUE_ON_COMPUTER}"), asked)
    }

    /** Without AI linked the computer is the way on: Continue on your computer, and no Skip. */
    @Test
    fun theRequiredComputerStepIsContinueOnYourComputer() {
        show(computer(linked = false))
        rule.onNodeWithText("Continue on your computer").assertIsDisplayed()
        rule.onNodeWithText("Set up your desktop").assertDoesNotExist()
        rule.assertNoSkip()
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

    private val notificationsGate = CloudOnboarding(false, gates = listOf(OnboardingGate("notifications", Scope.Member, Requirement.Optional, Status.Open, kind = Kind.Notifications(false))))

    @Test
    fun notificationsTurnedOnRegisterAndTheServerIsReadAgain() {
        show(notificationsGate, build = notifications(PushOutcome.Registered, mutableListOf()))
        rule.onNodeWithTag(CloudTags.PRIMARY).performClick()
        rule.waitForIdle()
        assertEquals(listOf("check"), asked)
    }

    @Test
    fun notificationsTurnedOffOpenTheSettingsAndABuildWithoutPushGooglePlay() {
        val opened = mutableListOf<String>()
        show(notificationsGate, build = notifications(PushOutcome.Denied, opened))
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
        show(notificationsGate, build = notifications(PushOutcome.Unsupported, opened))
        rule.onNodeWithTag(CloudTags.PRIMARY).performClick()
        rule.waitForIdle()
        rule.onNodeWithText("Open Google Play").performClick()
        assertEquals(listOf("store"), opened)
    }

    private val cardGate = OnboardingGate("paymentMethod", Scope.Server, Requirement.Optional, Status.Open, kind = Kind.PaymentMethod)

    @Test
    fun afterSkippingAiTheRequiredCardOffersRetryButNeverSkip() {
        val skipped = OnboardingGate("inference", Scope.Server, Requirement.Optional, Status.Skipped, kind = Kind.Inference(emptyList(), freeModel = false))
        val required = cardGate.copy(requirement = Requirement.Required, blocking = true)
        showCard(CloudOnboarding(false, gates = listOf(skipped, required)), cardHost(null, start = { throw com.slopus.happy.agent.PaymentsUnavailable() }))
        rule.assertNoSkip()
        rule.onNodeWithText("Add card").performClick()
        rule.waitForIdle()
        rule.onNodeWithText("Couldn't open the card page. Try again.").assertIsDisplayed()
        rule.onNodeWithText("Try again").assertIsDisplayed()
        rule.assertNoSkip()
        assertEquals(emptyList<String>(), asked)
    }

    @Test
    fun afterConnectingAiTheCardCanBeSkipped() {
        val connected = OnboardingGate("inference", Scope.Server, Requirement.Optional, Status.Done, kind = Kind.Inference(listOf("openai"), freeModel = false))
        showCard(CloudOnboarding(false, gates = listOf(connected, cardGate)), cardHost(null))
        rule.barSkip().performClick()
        rule.waitForIdle()
        assertEquals(listOf("skip paymentMethod"), asked)
    }

    private fun bonus(status: Promotion.Status) = Promotion(
        Promotion.CARD_BONUS, "Card bonus", "", "", Promotion.Reward(Money(1000, "usd"), 30), status,
        headline = "$10 to try everything",
        perks = listOf(
            Promotion.Perk("🤖", "AI for your agents", "Happy Inference: GPT, Gemini, Grok, DeepSeek and Kimi, no API key needed"),
            Promotion.Perk("🎨", "Image generation", "Nano Banana Pro, Seedream and more"),
            Promotion.Perk("📦", "Sandboxes", "Run code safely in the cloud"),
        ),
    )

    private fun cardHost(promotion: Promotion?, start: suspend () -> String = { asked += "setup"; "https://checkout.stripe.com/x" }) =
        CardHost(promotion, start = start, open = { asked += "open $it" }, sync = { asked += "sync" })

    /** Its own lifecycle, so the test can send the person to Stripe's page and back. */
    private class Owner : androidx.lifecycle.LifecycleOwner {
        val registry = androidx.lifecycle.LifecycleRegistry.createUnsafe(this).apply { currentState = androidx.lifecycle.Lifecycle.State.RESUMED }
        override val lifecycle: androidx.lifecycle.Lifecycle get() = registry
    }

    private fun showCard(onboarding: CloudOnboarding, host: CardHost?, owner: Owner = Owner(), pinned: String? = null) {
        val plan = OnboardingPlan.of(onboarding, pinned = pinned)
        rule.setHappyContent {
            androidx.compose.runtime.CompositionLocalProvider(androidx.lifecycle.compose.LocalLifecycleOwner provides owner) {
                CloudOnboardingFlow(onboarding, plan, "@acme", "acme", "Olga", actions(plan, card = host))
            }
        }
    }

    /** The card step with the bonus available: its words from the reward, Add card to Stripe's page, a wait, and a sync on the way back. */
    @Test
    fun theCardStepOpensStripeWaitsAndSyncsOnReturn() {
        val owner = Owner()
        showCard(CloudOnboarding(false, gates = listOf(cardGate)), cardHost(bonus(Promotion.Status.Available)), owner)
        rule.assertNoOnboardingExit()
        // The selling page: the headline as the title, the reward line, the bonus's own perks, Skip in the bar.
        rule.onNodeWithText("Get $10 free credit").assertIsDisplayed()
        rule.onNodeWithText("Add a card to claim, valid for 30 days. You won't be charged now.").assertIsDisplayed()
        rule.onNodeWithText("AI for your agents").assertIsDisplayed()
        rule.onNodeWithText("Image generation").assertExists()
        rule.onNodeWithText("Nano Banana Pro, Seedream and more").assertExists()
        rule.onNodeWithText("Sandboxes").assertExists()
        // The server's words, not the app's own list.
        rule.onNodeWithText("Run code safely in the cloud").assertExists()
        rule.onNodeWithText("Video models").assertDoesNotExist()
        rule.barSkip().assertIsDisplayed()
        val perks = rule.node(OnboardingStepTags.PERKS).bounds
        // Not opened before Add card.
        assertEquals(emptyList<String>(), asked)
        rule.onNodeWithText("Add card").performClick()
        rule.waitForIdle()
        assertEquals(listOf("setup", "open https://checkout.stripe.com/x"), asked)
        rule.node(ToastTags.TEXT).assertTextEquals("Finish adding your card in the browser. This page moves on by itself.")
        assertEquals(perks, rule.node(OnboardingStepTags.PERKS).bounds)
        // Still on Stripe's page: nothing is synced until the person is back.
        rule.runOnIdle { owner.registry.currentState = androidx.lifecycle.Lifecycle.State.STARTED }
        rule.waitForIdle()
        assertEquals(listOf("setup", "open https://checkout.stripe.com/x"), asked)
        rule.runOnIdle { owner.registry.currentState = androidx.lifecycle.Lifecycle.State.RESUMED }
        rule.waitForIdle()
        assertEquals(listOf("setup", "open https://checkout.stripe.com/x", "sync"), asked)
        rule.node(ToastTags.TOAST).assertDoesNotExist()
        assertEquals(perks, rule.node(OnboardingStepTags.PERKS).bounds)
        // Synced once: coming back again without a new visit to Stripe asks nothing more.
        rule.runOnIdle { owner.registry.currentState = androidx.lifecycle.Lifecycle.State.STARTED }
        rule.runOnIdle { owner.registry.currentState = androidx.lifecycle.Lifecycle.State.RESUMED }
        rule.waitForIdle()
        assertEquals(listOf("setup", "open https://checkout.stripe.com/x", "sync"), asked)
        rule.onNodeWithText("Add card").assertIsEnabled()
        rule.barSkip().assertIsDisplayed()
    }

    /** Back from Stripe with the server slow to answer: Add card opens it again and Skip works, nothing waited out (Kirill, 2026-12-22). */
    @Test
    fun theCardStepIsThePersonsWhileTheServerIsAsked() {
        val owner = Owner()
        val answer = kotlinx.coroutines.CompletableDeferred<Unit>()
        val slow = CardHost(null, start = { asked += "setup"; "https://checkout.stripe.com/x" }, open = { asked += "open" }, sync = { asked += "sync"; answer.await() })
        showCard(CloudOnboarding(false, gates = listOf(cardGate)), slow, owner)
        rule.onNodeWithText("Add card").performClick()
        rule.waitForIdle()
        rule.runOnIdle { owner.registry.currentState = androidx.lifecycle.Lifecycle.State.STARTED }
        rule.runOnIdle { owner.registry.currentState = androidx.lifecycle.Lifecycle.State.RESUMED }
        rule.waitForIdle()
        assertEquals(listOf("setup", "open", "sync"), asked)
        rule.barSkip().assertIsEnabled()
        rule.onNodeWithText("Add card").assertIsEnabled().performClick()
        rule.waitForIdle()
        assertEquals(listOf("setup", "open", "sync", "setup", "open"), asked)
        answer.complete(Unit)
    }

    /** Claimed or not eligible: plain words, no credit promised, and still what credit buys (Steve, 2026-12-16). */
    @Test
    fun aClaimedBonusPromisesNothingButSellsTheCredit() = calmButSelling(Promotion.Status.Claimed)

    @Test
    fun anIneligibleAccountIsPromisedNothingButSoldTheCredit() = calmButSelling(Promotion.Status.NotEligible)

    private fun calmButSelling(status: Promotion.Status) {
        showCard(CloudOnboarding(false, gates = listOf(cardGate)), cardHost(bonus(status)))
        rule.onNodeWithText("Add a card").assertIsDisplayed()
        rule.onNodeWithText("Keep a card on file so adding credit later takes one step. You won't be charged now.").assertIsDisplayed()
        rule.onAllNodesWithText("Get $10", substring = true).assertCountEquals(0)
        rule.onNodeWithTag(OnboardingStepTags.PERKS).assertExists()
        rule.onNodeWithText("AI for your agents").assertExists()
    }

    /** No promotion at all (a 404, unreadable): plain words, and what credit buys in the app's own list (Kirill, 2026-12-16). */
    @Test
    fun withoutAPromotionTheCardStepSellsTheAppsOwnPerks() {
        showCard(CloudOnboarding(false, gates = listOf(cardGate)), cardHost(null))
        rule.onNodeWithText("Add a card").assertIsDisplayed()
        rule.onAllNodesWithText("Get $10", substring = true).assertCountEquals(0)
        rule.onNodeWithTag(OnboardingStepTags.PERKS).assertExists()
        for (title in listOf("AI for your agents", "Image generation", "Video models", "External browsers", "Sandboxes", "Voice and audio")) {
            rule.onNodeWithText(title).assertExists()
        }
        rule.onNodeWithText("Run code safely in a computer of its own").assertExists()
    }

    /** While the card bonus is still being read there is no list yet, so one never swaps for the other under the person. */
    @Test
    fun theCardStepsPerksWaitForTheBonusToBeRead() {
        showCard(CloudOnboarding(false, gates = listOf(cardGate)), CardHost(null, promotionRead = false, start = { "https://checkout.stripe.com/x" }, open = {}, sync = {}))
        rule.onNodeWithText("Add a card").assertIsDisplayed()
        rule.onNodeWithTag(OnboardingStepTags.PERKS).assertDoesNotExist()
        rule.onNodeWithText("AI for your agents").assertDoesNotExist()
    }

    /** `503 payments_unavailable`: the server takes no card now, so it says so and Skip for now stays. */
    @Test
    fun aServerWithoutPaymentsLeavesTheCardStepToSkip() {
        showCard(CloudOnboarding(false, gates = listOf(cardGate)), cardHost(bonus(Promotion.Status.Available), start = { throw com.slopus.happy.agent.PaymentsUnavailable() }))
        val perks = rule.node(OnboardingStepTags.PERKS).bounds
        rule.onNodeWithText("Add card").performClick()
        rule.waitForIdle()
        val message = "This server can't take a card right now. You can skip this step and add one later."
        rule.node(ToastTags.TEXT).assertTextEquals(message)
        assertEquals(perks, rule.node(OnboardingStepTags.PERKS).bounds)
        assertTrue(rule.node(CloudTags.BAR_ACTION).bounds.bottom <= rule.node(ToastTags.TOAST).bounds.top)
        rule.node(ToastTags.CLOSE).performClick()
        rule.node(ToastTags.TOAST).assertDoesNotExist()
        rule.onNodeWithText("Try again").performClick()
        rule.node(ToastTags.TEXT).assertTextEquals(message)
        rule.barSkip().performClick()
        rule.waitForIdle()
        assertEquals(listOf("skip paymentMethod"), asked)
    }

    @Test
    fun aFailedSetupLeavesTheOfferInPlaceAndCanBeRetried() {
        var attempts = 0
        val host = cardHost(bonus(Promotion.Status.Available)) {
            if (++attempts == 1) error("offline")
            "https://checkout.stripe.com/x"
        }
        showCard(CloudOnboarding(false, gates = listOf(cardGate)), host)
        val perks = rule.node(OnboardingStepTags.PERKS).bounds
        rule.onNodeWithText("Add card").performClick()
        rule.node(ToastTags.TEXT).assertTextEquals("Couldn't open the card page. Try again.")
        assertEquals(perks, rule.node(OnboardingStepTags.PERKS).bounds)
        rule.onNodeWithText("Add card").performClick()
        rule.waitForIdle()
        assertEquals(listOf("open https://checkout.stripe.com/x"), asked)
    }

    /** Once the server has the card, the step moves on by itself. */
    @Test
    fun aCardOnFileMovesTheStepOn() {
        val done = cardGate.copy(status = Status.Done)
        showCard(CloudOnboarding(true, gates = listOf(done)), cardHost(null), pinned = "paymentMethod")
        rule.waitForIdle()
        assertEquals(listOf("leave"), asked)
    }

    private val creditGate = OnboardingGate("payment", Scope.Server, Requirement.Optional, Status.Open, kind = Kind.Payment())

    private fun creditHost(start: suspend (Money) -> String? = { asked += "top-up ${it.minor} ${it.currency}"; "https://checkout.stripe.com/t" }) =
        CreditHost(start = start, open = { asked += "open $it" }, sync = { asked += "sync" })

    private fun showCredit(onboarding: CloudOnboarding, host: CreditHost?, owner: Owner = Owner(), pinned: String? = null) {
        val plan = OnboardingPlan.of(onboarding, pinned = pinned)
        rule.setHappyContent {
            androidx.compose.runtime.CompositionLocalProvider(androidx.lifecycle.compose.LocalLifecycleOwner provides owner) {
                CloudOnboardingFlow(onboarding, plan, "@acme", "acme", "Olga", actions(plan, credit = host))
            }
        }
    }

    /** Add credit: what it pays for, $5, $10 and $20 with $10 chosen, Add saying the amount picked, Stripe's page, and a sync on the way back. */
    @Test
    fun theCreditStepChoosesAnAmountOpensStripeAndSyncsOnReturn() {
        val owner = Owner()
        showCredit(CloudOnboarding(false, gates = listOf(creditGate)), creditHost(), owner)
        rule.assertNoOnboardingExit()
        rule.onNodeWithText("Add credit").assertIsDisplayed()
        rule.onNodeWithText("Credit pays for Happy Inference, the AI your agents use. Pay once through Stripe. Nothing renews.").assertIsDisplayed()
        listOf(500L, 1000L, 2000L).forEach { rule.onNodeWithTag(OnboardingStepTags.amount(it)).assertIsDisplayed() }
        rule.onNodeWithText("$5").assertIsDisplayed()
        rule.onNodeWithText("$20").assertIsDisplayed()
        rule.onNodeWithTag(OnboardingStepTags.amount(1000)).assertIsSelected()
        rule.onNodeWithTag(OnboardingStepTags.amount(2000)).assertIsNotSelected()
        rule.onNodeWithText("Add $10").assertIsDisplayed()
        rule.barSkip().assertIsDisplayed()
        // What credit buys, under the amounts.
        rule.onNodeWithTag(OnboardingStepTags.PERKS).assertExists()
        rule.onNodeWithText("AI for your agents").assertExists()
        // The three share the column evenly.
        val five = rule.node(OnboardingStepTags.amount(500)).bounds
        val twenty = rule.node(OnboardingStepTags.amount(2000)).bounds
        assertEquals(five.width.value, twenty.width.value, 0.5f)
        assertDp("amount height", AmountSpec.height, five.height)
        rule.onNodeWithTag(OnboardingStepTags.amount(2000)).performClick()
        rule.onNodeWithTag(OnboardingStepTags.amount(2000)).assertIsSelected()
        rule.onNodeWithTag(OnboardingStepTags.amount(1000)).assertIsNotSelected()
        rule.onNodeWithText("Add $20").performClick()
        rule.waitForIdle()
        assertEquals(listOf("top-up 2000 usd", "open https://checkout.stripe.com/t"), asked)
        rule.node(ToastTags.TEXT).assertTextEquals("Finish paying in your browser. This page moves on by itself.")
        // While Stripe's page is open, the amount stays as asked.
        rule.onNodeWithTag(OnboardingStepTags.amount(500)).assertIsNotEnabled()
        // Still on Stripe's page: nothing is synced until the person is back.
        rule.runOnIdle { owner.registry.currentState = androidx.lifecycle.Lifecycle.State.STARTED }
        rule.waitForIdle()
        assertEquals(listOf("top-up 2000 usd", "open https://checkout.stripe.com/t"), asked)
        rule.runOnIdle { owner.registry.currentState = androidx.lifecycle.Lifecycle.State.RESUMED }
        rule.waitForIdle()
        assertEquals(listOf("top-up 2000 usd", "open https://checkout.stripe.com/t", "sync"), asked)
        rule.node(ToastTags.TOAST).assertDoesNotExist()
        rule.onNodeWithTag(OnboardingStepTags.amount(500)).assertIsEnabled()
        // Synced once: coming back again without a new visit to Stripe asks nothing more.
        rule.runOnIdle { owner.registry.currentState = androidx.lifecycle.Lifecycle.State.STARTED }
        rule.runOnIdle { owner.registry.currentState = androidx.lifecycle.Lifecycle.State.RESUMED }
        rule.waitForIdle()
        assertEquals(listOf("top-up 2000 usd", "open https://checkout.stripe.com/t", "sync"), asked)
        rule.onNodeWithText("Add $20").assertIsEnabled()
        rule.barSkip().assertIsDisplayed()
    }

    /** A top-up paid already has no page: Add only asks the server again. */
    @Test
    fun aTopUpPaidAlreadyIsOnlySynced() {
        showCredit(CloudOnboarding(false, gates = listOf(creditGate)), creditHost { asked += "top-up ${it.minor}"; null })
        rule.onNodeWithText("Add $10").performClick()
        rule.waitForIdle()
        assertEquals(listOf("top-up 1000", "sync"), asked)
    }

    /** Required on Happy Inference with no credit: its own words, no Skip, and a server without payments is retried. */
    @Test
    fun aRequiredTopUpOffersRetryButNeverSkip() {
        val required = creditGate.copy(requirement = Requirement.Required, blocking = true, kind = Kind.Payment(requiredForInference = true))
        showCredit(CloudOnboarding(false, gates = listOf(required)), creditHost { throw com.slopus.happy.agent.PaymentsUnavailable() })
        rule.onNodeWithText("Your agents run on Happy Inference, which needs credit to start. Pay once through Stripe. Nothing renews.").assertIsDisplayed()
        rule.assertNoSkip()
        rule.onNodeWithText("Add $10").performClick()
        rule.waitForIdle()
        rule.node(ToastTags.TEXT).assertTextEquals("This server can't take payments right now. Try again later.")
        rule.onNodeWithText("Try again").assertIsDisplayed()
        rule.assertNoSkip()
    }

    /** `503 payments_unavailable` on an optional top-up: it says so and Skip for now stays. */
    @Test
    fun aServerWithoutPaymentsLeavesTheCreditStepToSkip() {
        showCredit(CloudOnboarding(false, gates = listOf(creditGate)), creditHost { throw com.slopus.happy.agent.PaymentsUnavailable() })
        rule.onNodeWithText("Add $10").performClick()
        rule.waitForIdle()
        rule.node(ToastTags.TEXT).assertTextEquals("This server can't take payments right now. Skip for now and add credit later.")
        rule.barSkip().performClick()
        rule.waitForIdle()
        assertEquals(listOf("skip payment"), asked)
    }

    /** Once the team holds credit, the step moves on by itself. */
    @Test
    fun creditHeldMovesTheStepOn() {
        showCredit(CloudOnboarding(true, gates = listOf(creditGate.copy(status = Status.Done))), creditHost(), pinned = "payment")
        rule.waitForIdle()
        assertEquals(listOf("leave"), asked)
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
