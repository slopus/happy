package com.slopus.happy.ui.onboarding

import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.R
import com.slopus.happy.agent.CloudCapabilities
import com.slopus.happy.agent.CloudDestination
import com.slopus.happy.agent.CloudProvidersSource
import com.slopus.happy.connection.ChatAttachment
import com.slopus.happy.connection.ChatAvatar
import com.slopus.happy.connection.ChatImage
import com.slopus.happy.connection.ChatInput
import com.slopus.happy.connection.ChatItem
import com.slopus.happy.connection.ChatLook
import com.slopus.happy.connection.ChatMessage
import com.slopus.happy.connection.ChatOption
import com.slopus.happy.connection.ChatRole
import com.slopus.happy.connection.ChatStatus
import com.slopus.happy.connection.CloudInviter
import com.slopus.happy.connection.CloudInvitePreview
import com.slopus.happy.connection.CloudInviteRefusal
import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.CloudMe
import com.slopus.happy.connection.ComputerCode
import com.slopus.happy.connection.ComputerIssue
import com.slopus.happy.connection.ComputerPlatform
import com.slopus.happy.connection.ComputerRequest
import com.slopus.happy.connection.EmailSignIn
import com.slopus.happy.agent.Money
import com.slopus.happy.agent.Promotion
import com.slopus.happy.connection.CloudName
import com.slopus.happy.connection.CloudProfile
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.PairingState
import com.slopus.happy.connection.CloudAccountState
import com.slopus.happy.connection.ServerAccess
import com.slopus.happy.connection.ServerAuthException
import com.slopus.happy.onboarding.CloudOnboarding
import com.slopus.happy.onboarding.OnboardingGate
import com.slopus.happy.onboarding.OnboardingGate.Kind
import com.slopus.happy.onboarding.OnboardingGate.Requirement
import com.slopus.happy.onboarding.OnboardingGate.Scope
import com.slopus.happy.onboarding.OnboardingGate.Status
import com.slopus.happy.onboarding.OnboardingPlan
import com.slopus.happy.ui.components.StateCompositions
import com.slopus.happy.ui.connection.*
import com.slopus.happy.ui.gates.*
import com.slopus.happy.ui.migration.MigrationPath
import com.slopus.happy.ui.migration.DesktopMigrationScreen
import com.slopus.happy.ui.start.InstallDesktopScreen
import com.slopus.happy.ui.start.IntroScreen
import com.slopus.happy.ui.start.StartMenuItems
import com.slopus.happy.ui.start.StartWay
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.ThemePreference
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * Every onboarding surface and state on a phone and a small one, light and dark, with large text, and with the
 * keyboard up where there is a field: a picture of each and, beside it, a table of every tagged or worded node's
 * bounds in dp, so the surfaces are compared by measure and not by eye. Written only when HAPPY_SHOTS_DIR is set;
 * HAPPY_SHOTS_ONLY keeps the surfaces whose name has it.
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
abstract class OnboardingAlignShots {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)

    private class Shot(val name: String, val keyboard: Boolean = false, val content: @Composable () -> Unit)

    // The chat.

    private val face = ChatAvatar.Founder
    private fun says(id: String, text: String, step: String? = null, focus: String? = null, attachments: List<ChatAttachment> = emptyList()) =
        ChatItem(id, ChatRole.Agent, text, null, "t", offersStep = step, offersFocus = focus, attachments = attachments)
    private fun answers(id: String, text: String, to: String) = ChatItem(id, ChatRole.User, text, null, "t", replyTo = to)

    private class Host(phase: SetupStepCard.Phase, key: String, acts: Boolean, trouble: Boolean, found: List<FoundSignIn>) : SetupStepHost {
        override val live = MutableStateFlow(mapOf(key to SetupStepLive(phase, found = found)))
        override val acts = MutableStateFlow(acts)
        override val trouble = MutableStateFlow(trouble)
        override val look = MutableStateFlow("light")
        override fun perform(action: SetupStepAction, card: SetupStepCard) = Unit
        override fun show(look: ChatLook) = Unit
        override fun keep(look: ChatLook) = Unit
    }

    private fun chat(name: String, state: OnboardingChatState, host: SetupStepHost? = null, keyboard: Boolean = false, back: Boolean = false) =
        Shot("chat-$name", keyboard) { OnboardingChatScreen(state, onSend = {}, onPick = {}, onComplete = {}, onRetry = {}, onBack = {}, canGoBack = back, steps = host) }

    private val hello = says("a0", "Hi! I'm **Happy**, and I'll get your server ready in a minute.\n\nFirst, what should we call it?")
    private val named = listOf(hello, answers("u0", "Let's call it acme", "a0"))
    private val purpose = says("a1", "Great. What will your team mostly use it for?")
    private val options = ChatInput.Options(listOf("Building software", "Research", "Operations", "Run my coding agents from anywhere, on every computer we have", "Something else").mapIndexed { i, it -> ChatOption("o$i", it) })
    private fun waiting(items: List<ChatItem>, input: ChatInput, open: Boolean = false) =
        OnboardingChatState(items, ChatStatus.Waiting, input, awaiting = items.last { it.role == ChatRole.Agent }.id, steady = true, avatar = face, textOpen = open)

    private fun card(name: String, step: String, focus: String? = null, phase: SetupStepCard.Phase = SetupStepCard.Phase.Pending, acts: Boolean = true, trouble: Boolean = false, found: List<FoundSignIn> = emptyList()): Shot {
        val state = waiting(named + says("a1", "Next, this step.", step, focus), ChatInput.Step(step))
        return chat("card-$name", state, Host(phase, focus?.let { "$step:$it" } ?: step, acts, trouble, found))
    }

    private fun chats(): List<Shot> = listOf(
        chat("dots-first", OnboardingChatState()),
        chat("first", waiting(listOf(hello), ChatInput.Text("e.g. acme"))),
        chat("first-keyboard", waiting(listOf(hello), ChatInput.Text("e.g. acme")), keyboard = true),
        chat("back", waiting(listOf(hello), ChatInput.Text("e.g. acme")), back = true),
        chat("dots", OnboardingChatState(named, ChatStatus.Working, steady = true, avatar = face)),
        chat("sending", waiting(listOf(hello), ChatInput.Text("e.g. acme")).copy(pending = PendingChatMessage("a0", ChatMessage.Text("acme"), "Let's call it acme"))),
        chat("reconnecting", waiting(listOf(hello), ChatInput.Text("e.g. acme")).copy(pending = PendingChatMessage("a0", ChatMessage.Text("acme"), "Let's call it acme"), reconnecting = true)),
        chat("options", waiting(named + purpose, options)),
        chat("options-words", waiting(named + purpose, options, open = true)),
        chat("several", waiting(named + purpose, options.copy(multiple = true))),
        chat("images", waiting(named + purpose, ChatInput.Options((0..3).map { ChatOption("i$it", "Look $it", image = ChatImage("https://127.0.0.1/$it.png", null)) }))),
        chat("theme", waiting(named + purpose, ChatInput.Theme(ChatLook.STANDARD)), Host(SetupStepCard.Phase.Pending, "none", true, false, emptyList())),
        chat("complete", OnboardingChatState(named + purpose + answers("u1", "Building software", "a1") + says("a2", "You're all set.\n\n- Server: **acme**\n- Set up for *building software*"), ChatStatus.Completable, steady = true, avatar = face)),
        chat("problem", waiting(named + purpose, options).copy(problem = ChatProblem.Step)),
        chat("run", waiting(named + purpose + says("a2", "One more thing before that, so I get it right.") + says("a3", "Which one?"), options)),
        chat("attachments", waiting(named + says("a1", "Two things to read.", attachments = listOf(ChatAttachment.Link("https://happy.engineering/docs", "Happy's docs"), ChatAttachment.Link("https://happy.engineering/a.pdf", "Guide.pdf", file = true))), ChatInput.Text(null))),
        chat("faceless", waiting(named + purpose, options).copy(avatar = null)),
        chat("long", waiting((0 until 6).flatMap { listOf(says("e$it", "Question number $it, asked at some length so it takes a line or two."), answers("f$it", "Answer $it", "e$it")) } + purpose, options)),
        card("ai", "inference"),
        card("ai-working", "inference", phase = SetupStepCard.Phase.Working),
        card("ai-waiting", "inference", phase = SetupStepCard.Phase.Waiting),
        card("ai-done", "inference", phase = SetupStepCard.Phase.Done("Signed in with ChatGPT Plus")),
        card("ai-skipped", "inference", phase = SetupStepCard.Phase.Skipped),
        card("ai-getting-ready", "inference", acts = false),
        card("ai-trouble", "inference", acts = false, trouble = true),
        card("ai-found", "inference", found = listOf(
            FoundSignIn("m/1", "Sam's MacBook", FoundSignIn.State.Ready, "claude-code", "Claude", "max"),
            FoundSignIn("m/2", "Sam's MacBook", FoundSignIn.State.Imported, "codex", "ChatGPT", "plus"),
            FoundSignIn("m/3", "Studio", FoundSignIn.State.Looking),
        )),
        card("github", "plugins", "github"),
        card("gitlab", "plugins", "gitlab"),
        card("plugins", "plugins"),
        card("teammates", "teammates"),
        card("profile", "profile"),
        card("notifications", "notifications"),
        card("payment", "paymentMethod"),
        card("credit", "payment"),
        card("computer", "computer"),
        card("phone", "mobileApp"),
    )

    // The steps around it.

    private val menu = StartMenuItems(onScan = {}, onEnterLink = {}, onRestore = {})
    private val ada = CloudProfile(CloudMe("ada", "Ada", "ada@example.org", "ada"), "cloud", 1L)
    private val servers = listOf(
        CloudServer("shared", "studio", "https://studio.example.org", displayName = "Studio"),
        CloudServer("chat", "tmp-1", "https://tmp-1.example.org", onboardingChatOpen = true),
        CloudServer("home", "home-ada", "https://home-ada.example.org", isPrivate = true),
    )
    private val invite = CloudInvitePreview(servers[0], "Member", CloudInviter("Olga", null), 1_800_000_000_000L)

    private val bonus = Promotion(
        Promotion.CARD_BONUS, "Card bonus", "", "", Promotion.Reward(Money(1000, "usd"), 30), Promotion.Status.Available, headline = "$10 to try everything",
        perks = listOf(Promotion.Perk("🎨", "Image generation", "Nano Banana Pro, Seedream and more"), Promotion.Perk("📦", "Sandboxes", "Run code safely in the cloud")),
    )

    private fun gate(name: String, gate: OnboardingGate, keyboard: Boolean = false, promotion: Promotion? = null) = Shot("step-$name", keyboard) {
        val done = OnboardingGate("profile", Scope.Member, Requirement.Required, Status.Done, kind = Kind.Profile)
        val onboarding = CloudOnboarding(false, gates = if (gate.id == "profile") listOf(gate) else listOf(done, gate))
        val plan = OnboardingPlan.of(onboarding, emptySet(), null)
        CloudOnboardingFlow(
            onboarding, plan, "@acme", "acme", "Olga",
            OnboardingActions(
                skip = {}, check = {}, saveName = {}, savePhoto = {}, web = null,
                done = plan.currentDone && plan.stance == OnboardingPlan.Stance.Act, skippable = plan.skippable,
                inference = InferenceHost(
                    MutableStateFlow(CloudProvidersSource.State.Loading), MutableStateFlow(CloudCapabilities(apiKeys = true, claudeSetupToken = true, codexSignIn = true)), MutableStateFlow(0),
                    listOf(CloudDestination.Private, CloudDestination.Team), addCredential = { _, _, _, _ -> }, signIn = { _, _ -> error("unused") }, defineCustom = {}, saveBedrockRegion = {}, changed = {},
                ),
                teammates = TeammatesHost(invite = { error("not sent") }, share = {}),
                notifications = NotificationsHost(turnOn = { error("unused") }, openSettings = {}, store = {}),
                card = CardHost(promotion = promotion, start = { error("unused") }, open = {}, sync = {}),
                credit = CreditHost(start = { error("unused") }, open = {}, sync = {}),
            ),
        )
    }

    private fun open(id: String, kind: Kind) = OnboardingGate(id, Scope.Server, Requirement.Optional, Status.Open, kind = kind)

    private fun steps(): List<Shot> = listOf(
        Shot("start-intro") { IntroScreen(false, {}, menu) },
        Shot("start-login") { LoginScreen(CloudAccountState.SignedOut(), false, {}, {}, {}, { _, _ -> error("unused") }, menu) },
        Shot("start-sign-in") { CloudWelcome(CloudAccountState.SignedOut(), {}, {}, {}, { _, _ -> error("unused") }, onBack = {}) },
        Shot("start-computer") { InstallDesktopScreen(false, {}, {}, StartWay("Sign in", {}), menu, onBack = {}) },
        Shot("start-pairing") { PairingScreen(PairingState.Compare("Sam's MacBook", listOf("🐙", "🚲", "🌵", "🎈")), {}, {}, {}, {}) },
        Shot("start-migration") { DesktopMigrationScreen(MigrationPath.Desktop, false, {}, {}, {}, {}) },
        Shot("start-computer-compare") {
            val code = ComputerCode.parse(ComputerCode.PREFIX + "A".repeat(43))!!
            ComputerSignInScreen(ComputerStep.Compare(ComputerRequest("r", code, "", "", "Sam's MacBook", ComputerPlatform.entries.first(), listOf("🐙", "🚲", "🌵", "🎈"), Long.MAX_VALUE)), "Acme", {}, {}, {}, {}, onboarding = false)
        },
        Shot("start-computer-done") { ComputerSignInScreen(ComputerStep.Finished, "Acme", {}, {}, {}, {}, onboarding = false) },
        Shot("start-computer-failed") { ComputerSignInScreen(ComputerStep.Failed(ComputerIssue.Unavailable, retry = true), "Acme", {}, {}, {}, {}, onboarding = false) },
        Shot("start-companion") { CompanionWait({}) },
        Shot("servers") {
            ServersScreen(
                listOf(ada), home = { CloudHome(waitlist = false, servers = servers, account = Unit) }, failed = { null }, here = emptySet(), image = { _, _ -> null }, busy = false, onDesktop = {},
                createHere = StartWay("Create from this phone", {}), onOpen = { _, _, _ -> }, onRetry = {}, onSignIn = {}, onSignOut = {}, menu = StartMenuItems(onEnterLink = {}, onAddAccount = {}),
            )
        },
        Shot("accounts") { CloudAccounts(listOf(ada), false, false, {}, {}, {}, {}) },
        Shot("form-email") { CloudEmailScreen("", false, null, 0, {}, {}, {}) },
        Shot("form-email-keyboard", true) { CloudEmailScreen("sam@example.org", false, null, 0, {}, {}, {}) },
        Shot("form-email-invalid") { CloudEmailScreen("sam@example", false, EmailSignIn.InvalidEmail, 0, {}, {}, {}) },
        Shot("form-email-offline") { CloudEmailScreen("sam@example.org", false, EmailSignIn.Failed(CloudException.Reason.Unreachable), 0, {}, {}, {}) },
        Shot("form-email-sending") { CloudEmailScreen("sam@example.org", true, null, 0, {}, {}, {}) },
        Shot("form-code-wrong") { CloudEmailCodeScreen("sam@example.org", "493021", false, EmailSignIn.InvalidCode, 0, 0, {}, {}, {}, {}, {}) },
        Shot("form-code") { CloudEmailCodeScreen("sam@example.org", "", false, null, 0, 42, {}, {}, {}, {}, {}) },
        Shot("form-code-keyboard", true) { CloudEmailCodeScreen("sam@example.org", "493", false, null, 0, 42, {}, {}, {}, {}, {}) },
        Shot("form-server") { CloudCreateScreen("", null, false, null, {}, {}, {}, first = true) },
        Shot("form-server-keyboard", true) { CloudCreateScreen("acme", CloudName.Available, false, null, {}, {}, {}, first = true) },
        Shot("form-server-taken") { CloudCreateScreen("acme", CloudName.Taken, false, null, {}, {}, {}, first = true) },
        Shot("form-profile") { CloudProfileScreen("Acme", "acme", "Olga", null, false, false, {}, {}, {}) },
        Shot("form-profile-keyboard", true) { CloudProfileScreen("Acme", "acme", "Olga", null, false, false, {}, {}, {}) },
        Shot("form-waitlist") { CloudWaitlistScreen(CloudWaitlist.Pending, "sam@example.org", "acme", onOpen = {}, onBack = {}, onPair = {}) },
        Shot("form-waitlist-keyboard", true) { CloudWaitlistScreen(CloudWaitlist.Pending, "sam@example.org", "acme", onOpen = {}, onBack = {}, onPair = {}) },
        Shot("form-waitlist-joined") { CloudWaitlistScreen(CloudWaitlist.Joined, "sam@example.org", "acme", onOpen = {}, onBack = {}, onPair = {}) },
        gate("teammates", open("teammates", Kind.Teammates(invited = false, members = 1))),
        gate("teammates-keyboard", open("teammates", Kind.Teammates(invited = false, members = 1)), keyboard = true),
        gate("ai", open("inference", Kind.Inference(emptyList(), freeModel = true))),
        gate("tools", open("plugins", Kind.Plugins(emptyList(), listOf(Kind.Plugins.Plugin("github", "GitHub", required = false, active = false))))),
        gate("tools-connected", open("plugins", Kind.Plugins(emptyList(), listOf(Kind.Plugins.Plugin("github", "GitHub", required = false, active = true))))),
        gate("card", open("paymentMethod", Kind.PaymentMethod)),
        gate("card-bonus", open("paymentMethod", Kind.PaymentMethod), promotion = bonus),
        gate("credit", open("payment", Kind.Payment())),
        gate("notifications", open("notifications", Kind.Notifications(false))),
        gate("held", OnboardingGate("sso", Scope.Member, Requirement.Required, Status.Open, canComplete = true, kind = Kind.Unknown)),
        Shot("step-chief") { ChiefIntroStep(ChiefIntro(start = {})) },
        Shot("status-connecting") { CloudConnectingScreen("@acme", null, {}, {}) },
        Shot("status-connect-failed") { CloudConnectingScreen("@acme", ServerAuthException.Reason.Unreachable, {}, {}) },
        Shot("status-invite") { CloudInviteScreen(CloudInviteStep.Ready(invite), true, { null }, {}, {}, {}, {}) },
        Shot("status-invite-expired") { CloudInviteScreen(CloudInviteStep.Refused(CloudInviteRefusal.Expired, invite), true, { null }, {}, {}, {}, {}) },
        Shot("status-waitlisted") { CloudAccessScreen(ServerAccess.Waitlisted, {}, {}) },
        Shot("status-banned") { CloudAccessScreen(ServerAccess.Banned, {}, {}) },
        Shot("status-phone-sign-in") { PhoneSignInScreen(PhoneStep.Confirm(listOf("🐙", "🚲", "🌵", "🎈")), {}, {}) },
        Shot("cli-link-computer") { OnboardingLinkComputerScreen(null, emptySet(), {}, false, null, {}, {}, {}, {}) },
        Shot("cli-restore") { RestoreScreen(RestoreCode.Waiting, {}, {}, {}) },
        Shot("cli-restore-key") { RestoreManualScreen("", {}, false, {}, {}, autoFocus = false) },
    )

    protected fun run(device: String, keyboardHeight: Int, theme: ThemePreference, look: String, scale: Float = 1f) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        val only = System.getenv("HAPPY_SHOTS_ONLY")?.split(",")
        listOf(R.raw.state_tv, R.raw.state_llama, R.raw.state_wand, R.raw.state_owl, R.raw.state_open_hands, R.raw.state_closed_lock, R.raw.state_tickets, R.raw.state_snail, R.raw.state_robot, R.raw.state_sparkles)
            .forEach { StateCompositions.get(rule.activity, it) }
        var shown by mutableStateOf<Shot?>(null)
        rule.runOnUiThread { WindowCompat.setDecorFitsSystemWindows(rule.activity.window, false) }
        insets(0)
        rule.setContent {
            HappyTheme(preference = theme) {
                CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, scale)) {
                    Box(Modifier.fillMaxSize().testTag("root")) {
                        shown?.let { key(it.name) { it.content() } }
                        if (shown?.keyboard == true) Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(keyboardHeight.dp).background(Color(0xFFB0B4BA)))
                    }
                }
            }
        }
        insets(0)
        for (shot in chats() + steps()) {
            if (only != null && only.none { it in shot.name }) continue
            shown = null
            rule.waitForIdle()
            insets(0)
            shown = shot
            // The page's own insets listen from its first frame on: told again once it is there.
            settle(100)
            insets(0)
            settle(2_000)
            if (shot.keyboard) {
                insets(keyboardHeight)
                settle(2_000)
            }
            val name = "${shot.name}-$device-$look"
            measure(File(dir, "$name.tsv"))
            val picture = rule.onNode(androidx.compose.ui.test.hasTestTag("root")).captureToImage().asAndroidBitmap()
            File(dir, "$name.png").outputStream().use { picture.compress(Bitmap.CompressFormat.PNG, 100, it) }
        }
    }

    /** The clock on by [millis]: the dots and the gradient never stop, so nothing waits for idle. */
    private fun settle(millis: Long) {
        rule.mainClock.advanceTimeBy(millis)
        repeat(2) { rule.waitForIdle(); Thread.sleep(20) }
    }

    private fun measure(file: File) {
        val nodes = rule.onAllNodes(SemanticsMatcher("tagged or worded") { SemanticsProperties.TestTag in it.config || SemanticsProperties.Text in it.config }, useUnmergedTree = true)
        val found: List<SemanticsNode> = nodes.fetchSemanticsNodes(atLeastOneRootRequired = false)
        file.writeText(found.indices.joinToString("\n") { index ->
            val config = found[index].config
            val box = nodes[index].getUnclippedBoundsInRoot()
            val words = config.getOrNull(SemanticsProperties.Text)?.joinToString(" ")?.replace(Regex("\\s+"), " ").orEmpty().take(60)
            listOf(config.getOrNull(SemanticsProperties.TestTag).orEmpty(), words, box.left.value, box.top.value, box.right.value, box.bottom.value).joinToString("\t")
        })
    }

    private fun insets(keyboard: Int) {
        rule.runOnUiThread {
            val density = rule.activity.resources.displayMetrics.density
            val builder = WindowInsetsCompat.Builder()
                .setInsets(WindowInsetsCompat.Type.statusBars(), Insets.of(0, (STATUS * density).toInt(), 0, 0))
                .setInsets(WindowInsetsCompat.Type.navigationBars(), Insets.of(0, 0, 0, (NAVIGATION * density).toInt()))
                .setInsets(WindowInsetsCompat.Type.ime(), Insets.of(0, 0, 0, (keyboard * density).toInt()))
                .setVisible(WindowInsetsCompat.Type.ime(), keyboard > 0)
            ViewCompat.dispatchApplyWindowInsets(rule.activity.window.decorView, builder.build())
        }
        rule.waitForIdle()
    }

    protected companion object {
        const val PHONE_SHOT = "w411dp-h891dp-xxhdpi"
        const val SMALL_SHOT = "w360dp-h640dp-xhdpi"
        const val STATUS = 24
        const val NAVIGATION = 24
    }
}

// A class each, so they run beside one another.

class OnboardingAlignPhoneLightShots : OnboardingAlignShots() {
    @Test @Config(qualifiers = PHONE_SHOT) fun shots() = run("phone", 300, ThemePreference.Light, "light")
}

class OnboardingAlignPhoneDarkShots : OnboardingAlignShots() {
    @Test @Config(qualifiers = PHONE_SHOT) fun shots() = run("phone", 300, ThemePreference.Dark, "dark")
}

class OnboardingAlignSmallLightShots : OnboardingAlignShots() {
    @Test @Config(qualifiers = SMALL_SHOT) fun shots() = run("small", 280, ThemePreference.Light, "light")
}

class OnboardingAlignSmallDarkShots : OnboardingAlignShots() {
    @Test @Config(qualifiers = SMALL_SHOT) fun shots() = run("small", 280, ThemePreference.Dark, "dark")
}

class OnboardingAlignLargeTextShots : OnboardingAlignShots() {
    @Test @Config(qualifiers = PHONE_SHOT) fun shots() = run("large-text", 300, ThemePreference.Light, "light", scale = 1.6f)
}
