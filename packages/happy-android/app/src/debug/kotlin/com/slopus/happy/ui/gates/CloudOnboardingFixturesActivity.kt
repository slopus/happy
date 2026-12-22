package com.slopus.happy.ui.gates

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.lifecycle.lifecycleScope
import com.slopus.happy.onboarding.CloudOnboarding
import com.slopus.happy.onboarding.OnboardingGate
import com.slopus.happy.onboarding.OnboardingGate.Kind
import com.slopus.happy.onboarding.OnboardingGate.Requirement
import com.slopus.happy.onboarding.OnboardingGate.Scope
import com.slopus.happy.onboarding.OnboardingGate.Status
import com.slopus.happy.onboarding.OnboardingPlan
import com.slopus.happy.ui.connection.LocalAgentPictures
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Debug builds only: a Happy Cloud server's onboarding flow over an
 * in-memory server, walked by the real plan. `--es gates <set>`:
 * `walk` (desktop's steps: profile, AI, tools, team, phone, a card, with
 * a computer a phone passes over; the default), `card` (Add a card alone;
 * `--es card offer|claimed|plain|off`: the card bonus with its perks,
 * claimed already (calm words over the perks), no promotion, or a server that takes no card now; Add card waits a moment,
 * then the card is on file), `credit` (Add credit alone, its amounts
 * $5, $10, $20; `--es card off`: a server that takes no payments now; Add
 * waits a moment, then the team holds credit),
 * `waiting` (tools only an owner connects; `--es owners Olga,Sam`),
 * `unavailable`, `update` (a gate this app doesn't know), `team`
 * (teammates, notifications; with `--es invites ok|nomail|none` and
 * `--es push ok|denied|unsupported`). `--es require <gate id>` makes that
 * gate required and blocking. `--es ai chatgpt=2,claude=1` starts the AI
 * step with those accounts. `tools` opens on the tools step alone, over the
 * catalog a Happy Cloud server offers: `--es connected github,vercel`
 * starts with those connected, and `--es catalog loading` (or `failed`)
 * holds the catalog back, as the step's first frame has it. The step's own
 * logos are the app's; any other plugin's is the PNG in the app's
 * `files/logos` (`image.png`, `models.png`…; without one, the plugin's
 * fallback tile). `--ez kept true` keeps another account on the phone, so
 * the header ([showsOnboardingHeader]) is over every step. Start it with
 * `adb shell am start -n com.slopus.happy.dev/com.slopus.happy.ui.gates.CloudOnboardingFixturesActivity`.
 */
class CloudOnboardingFixturesActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val set = intent.getStringExtra("gates") ?: "walk"
        val invites = intent.getStringExtra("invites") ?: "ok"
        val push = intent.getStringExtra("push") ?: "ok"
        val require = intent.getStringExtra("require")
        val card = intent.getStringExtra("card") ?: "offer"
        val owners = intent.getStringExtra("owners")?.split(",")?.filter { it.isNotBlank() }.orEmpty()
        val pictures = com.slopus.happy.agent.AgentPictures("fixture") { path -> java.io.File(logos, path.substringAfterLast('/')).readBytes() }
        setContent {
            HappyTheme {
                // A phone's drawer, as the app has over the walk, so the bar has home's ☰.
                val nav = androidx.navigation.compose.rememberNavController()
                val panel = remember(nav) { com.slopus.happy.ui.tablet.MainPanel(nav).apply { drawer = true } }
                CompositionLocalProvider(LocalAgentPictures provides pictures, com.slopus.happy.ui.tablet.LocalMainPanel provides panel) {
                    var onboarding by remember {
                        mutableStateOf(start(set).let { o ->
                            o.copy(owners = owners, gates = o.gates.map { if (it.id == require) it.copy(requirement = Requirement.Required, blocking = true) else it })
                        })
                    }
                    var passed by remember { mutableStateOf(setOf<String>()) }
                    var pinned by remember { mutableStateOf<String?>(null) }
                    fun change(id: String, status: Status) {
                        val gates = onboarding.gates.map { if (it.id == id) it.copy(status = status, blocking = false) else it }
                        onboarding = onboarding.copy(gates = gates, finished = gates.none { it.pending && !OnboardingPlan.passesOver(it) })
                    }
                    fun leave(id: String) {
                        passed = passed + id
                        if (pinned == id) pinned = null
                    }
                    val plan = OnboardingPlan.of(onboarding, passed, pinned)
                    val gate = plan.current ?: run { finish(); return@CompositionLocalProvider }
                    if (gate.id != pinned) SideEffect { pinned = gate.id }
                    val others = if (intent.getBooleanExtra("kept", false)) listOf(com.slopus.happy.ui.home.AccountMenuEntry("olga", "Olga's team", agent = true, active = false)) else emptyList()
                    val menu = com.slopus.happy.ui.home.AccountMenu(listOf(com.slopus.happy.ui.home.AccountMenuEntry("acme", "Acme", agent = true, active = true)) + others)
                    CloudOnboardingFlow(
                        onboarding = onboarding,
                        plan = plan,
                        server = "@acme",
                        seed = "acme",
                        name = "Olga Petrova",
                        actions = OnboardingActions(
                            skip = { id -> delay(500); change(id, Status.Skipped); leave(id) },
                            check = { delay(700); throw IllegalStateException("offline") },
                            saveName = { delay(600); change("profile", Status.Done) },
                            savePhoto = { delay(900) },
                            web = "https://acme.happy.engineering/",
                            done = plan.currentDone && plan.stance == OnboardingPlan.Stance.Act,
                            skippable = plan.skippable,
                            leave = { leave(gate.id) },
                            inference = remember { aiHost { change("inference", Status.Done) } },
                            plugins = PluginsHost(plugins, open = { key -> connect(key); change("plugins", Status.Done) }, refresh = {}),
                            teammates = TeammatesHost(
                                invite = { email ->
                                    delay(600)
                                    when {
                                        invites == "none" -> throw com.slopus.happy.onboarding.TeamInviteRefusal.Unsupported
                                        invites == "nomail" && email != null -> throw com.slopus.happy.onboarding.TeamInviteRefusal.EmailNotConfigured
                                    }
                                    com.slopus.happy.onboarding.TeamInvite("inv-${email.hashCode()}", "https://acme.happy.engineering/join/7Hk2", if (email == null) null else if ("bounce" in email) "failed" else "sent")
                                        .also { change("teammates", Status.Done) }
                                },
                                share = {},
                            ),
                            notifications = NotificationsHost(
                                turnOn = {
                                    delay(600)
                                    when (push) {
                                        "denied" -> PushOutcome.Denied
                                        "unsupported" -> PushOutcome.Unsupported
                                        else -> PushOutcome.Registered.also { change("notifications", Status.Done) }
                                    }
                                },
                                openSettings = {},
                                store = {},
                            ),
                            card = CardHost(
                                promotion = when (card) {
                                    "offer" -> CARD_BONUS
                                    "claimed" -> CARD_BONUS.copy(status = com.slopus.happy.agent.Promotion.Status.Claimed)
                                    else -> null
                                },
                                start = {
                                    delay(600)
                                    if (card == "off") throw com.slopus.happy.agent.PaymentsUnavailable()
                                    "https://checkout.stripe.com/c/pay/fixture"
                                },
                                // No Stripe here: the card is on file a moment after the tap.
                                open = { lifecycleScope.launch { delay(2_000); change("paymentMethod", Status.Done) } },
                                sync = { delay(400) },
                            ),
                            credit = CreditHost(
                                start = {
                                    delay(600)
                                    if (card == "off") throw com.slopus.happy.agent.PaymentsUnavailable()
                                    "https://checkout.stripe.com/c/pay/fixture"
                                },
                                // No Stripe here: the top-up is paid a moment after the tap.
                                open = { lifecycleScope.launch { delay(2_000); change("payment", Status.Done) } },
                                sync = { delay(400) },
                            ),
                        ),
                        // The header by the app's rule: none over the phone's only server; `--ez kept true` keeps
                        // another account on the phone, so it is there.
                        switcher = if (showsOnboardingHeader(menu, "acme")) {
                            { OnboardingAccountBar(menu, "@acme", onSwitch = {}, onConnect = {}, barAction = it) }
                        } else null,
                    )
                }
            }
        }
    }

    /** The AI step's server: `--es ai <provider>=<n>,…` (chatgpt, claude, xai, bedrock, custom) starts with that many accounts. */
    private val accounts by lazy {
        intent.getStringExtra("ai").orEmpty().split(",").mapNotNull { it.split("=").takeIf { p -> p.size == 2 } }
            .associate { (id, n) -> id to (n.toIntOrNull() ?: 0) }.toMutableMap()
    }
    private val connections = kotlinx.coroutines.flow.MutableStateFlow<com.slopus.happy.agent.CloudProvidersSource.State>(com.slopus.happy.agent.CloudProvidersSource.State.Loading)
    private val customs = kotlinx.coroutines.flow.MutableStateFlow(0)

    private fun publish() {
        val vendor = mapOf("chatgpt" to "codex", "claude" to "claude-code", "xai" to "grok", "bedrock" to "bedrock")
        connections.value = com.slopus.happy.agent.CloudProvidersSource.State.Loaded(
            listOf(
                com.slopus.happy.agent.CloudConnection(
                    "team", "Team", "team", "tenant", vendor.values.toList(), emptyList(), 0,
                    vendor.flatMap { (id, v) -> List(accounts[id] ?: 0) { i -> com.slopus.happy.agent.CloudCredential("$id-$i", v, "api_key", null, true, "ready") } },
                    true,
                ),
            ),
        )
        customs.value = accounts["custom"] ?: 0
    }

    private fun aiHost(connected: () -> Unit): InferenceHost {
        publish()
        fun add(id: String) {
            accounts[id] = (accounts[id] ?: 0) + 1
            publish()
            connected()
        }
        val byVendor = mapOf("openai" to "chatgpt", "codex" to "chatgpt", "anthropic" to "claude", "claude-code" to "claude", "grok" to "xai", "bedrock" to "bedrock")
        return InferenceHost(
            providers = connections,
            capabilities = kotlinx.coroutines.flow.MutableStateFlow(com.slopus.happy.agent.CloudCapabilities(apiKeys = true, claudeSetupToken = true, codexSignIn = true)),
            customCount = customs,
            allowed = listOf(com.slopus.happy.agent.CloudDestination.Private, com.slopus.happy.agent.CloudDestination.Team),
            addCredential = { _, vendor, _, _ -> delay(700); add(byVendor[vendor] ?: vendor) },
            signIn = { _, _ -> FixtureSignIn { add("chatgpt") } },
            defineCustom = { delay(700); add("custom") },
            saveBedrockRegion = {},
            changed = {},
        )
    }

    /** ChatGPT's sign-in: its button spins a few seconds and finishes. */
    private inner class FixtureSignIn(private val finished: () -> Unit) : com.slopus.happy.agent.CloudSignInHandle {
        private val state = kotlinx.coroutines.flow.MutableStateFlow<com.slopus.happy.agent.CloudSignInRun.State>(com.slopus.happy.agent.CloudSignInRun.State.Idle)
        override val current = state
        private val scope = kotlinx.coroutines.MainScope()
        override fun start() {
            state.value = com.slopus.happy.agent.CloudSignInRun.State.Starting
            scope.launch {
                delay(3_000)
                state.value = com.slopus.happy.agent.CloudSignInRun.State.Done
                finished()
            }
        }
        override fun close() { scope.cancel() }
    }

    /** The tools step's logos, pushed here by hand: `files/logos/<id, dashes for underscores>.png`. */
    private val logos by lazy { java.io.File(filesDir, "logos") }

    /** `--es connected <id>,…`: the tools connected before the step opens. `--es catalog loading|failed`: the catalog never answers, or can't be read. */
    private val plugins by lazy {
        val connected = intent.getStringExtra("connected")?.split(",")?.filter { it.isNotBlank() }.orEmpty().toSet()
        kotlinx.coroutines.flow.MutableStateFlow<com.slopus.happy.plugins.PluginsState>(
            when (intent.getStringExtra("catalog")) {
                "loading" -> com.slopus.happy.plugins.PluginsState.Loading
                "failed" -> com.slopus.happy.plugins.PluginsState.Failed
                else -> com.slopus.happy.plugins.PluginsState.Loaded(snapshot(connected))
            },
        )
    }

    /** The plugins Happy Cloud ships (happy-cluster's `hc-plugins-*`, its own and the feature plugins aside), by their real IDs and names. */
    private val catalog = listOf(
        "github" to "GitHub", "gitlab" to "GitLab", "vercel" to "Vercel", "cloudflare" to "Cloudflare", "kubernetes" to "Kubernetes",
        "grafana" to "Grafana", "app_store" to "App Store Connect", "google_play" to "Google Play", "revenuecat" to "RevenueCat",
        "stripe" to "Stripe", "search_console" to "Google Search Console", "browser_use" to "Browser Use", "browserbase" to "Browserbase",
        "firecrawl" to "Firecrawl", "mcp" to "Remote MCP", "telegram" to "Telegram Bot", "image" to "Image", "video" to "Video",
        "audio" to "Audio", "models" to "Happy Models",
    )

    private fun snapshot(active: Set<String>) = com.slopus.happy.plugins.PluginsSnapshot(
        catalog.map { (id, name) ->
            val logo = "${id.replace('_', '-')}.png"
            com.slopus.happy.plugins.Plugin(
                id, id, name, "", "1.0",
                if (java.io.File(logos, logo).exists()) com.slopus.happy.plugins.PluginImage("/logos/$logo", null) else null,
                emptyList(), authRequired = true, authMethods = emptyList(),
                installability = com.slopus.happy.plugins.Installability.Installable, multiInstance = false,
            )
        },
        active.map { com.slopus.happy.plugins.PluginInstallation("i-$it", it, it, 1, null, com.slopus.happy.plugins.InstallationStatus.Active, null, null, true) },
        canManage = true,
    )

    private fun connect(key: String) {
        val now = (plugins.value as? com.slopus.happy.plugins.PluginsState.Loaded)?.snapshot?.installations?.map { it.pluginKey }?.toSet().orEmpty()
        plugins.value = com.slopus.happy.plugins.PluginsState.Loaded(snapshot(now + key))
    }

    private fun start(set: String): CloudOnboarding {
        val github = Kind.Plugins(emptyList(), listOf(Kind.Plugins.Plugin("github", "GitHub", required = false, active = false)))
        return when (set) {
            "tools" -> CloudOnboarding(false, gates = listOf(
                OnboardingGate("profile", Scope.Member, Requirement.Required, Status.Done, kind = Kind.Profile),
                OnboardingGate("plugins", Scope.Server, Requirement.Optional, Status.Open, kind = github),
            ))
            "waiting" -> CloudOnboarding(false, gates = listOf(
                OnboardingGate("profile", Scope.Member, Requirement.Required, Status.Done, kind = Kind.Profile),
                OnboardingGate("plugins", Scope.Server, Requirement.Required, Status.Open, canComplete = false, kind = github),
            ))
            "unavailable" -> CloudOnboarding(false, gates = listOf(
                OnboardingGate("profile", Scope.Member, Requirement.Required, Status.Done, kind = Kind.Profile),
                OnboardingGate("notifications", Scope.Member, Requirement.Required, Status.Unavailable, canComplete = true, kind = Kind.Notifications(false)),
            ))
            "update" -> CloudOnboarding(false, gates = listOf(
                OnboardingGate("profile", Scope.Member, Requirement.Required, Status.Done, kind = Kind.Profile),
                OnboardingGate("sso", Scope.Member, Requirement.Required, Status.Open, canComplete = true, kind = Kind.Unknown),
            ))
            "card" -> CloudOnboarding(false, gates = listOf(
                OnboardingGate("profile", Scope.Member, Requirement.Required, Status.Done, kind = Kind.Profile),
                OnboardingGate("paymentMethod", Scope.Server, Requirement.Optional, Status.Open, kind = Kind.PaymentMethod),
            ))
            "credit" -> CloudOnboarding(false, gates = listOf(
                OnboardingGate("profile", Scope.Member, Requirement.Required, Status.Done, kind = Kind.Profile),
                OnboardingGate("payment", Scope.Server, Requirement.Optional, Status.Open, kind = Kind.Payment()),
            ))
            "team" -> CloudOnboarding(false, gates = listOf(
                OnboardingGate("profile", Scope.Member, Requirement.Required, Status.Done, kind = Kind.Profile),
                OnboardingGate("teammates", Scope.Server, Requirement.Optional, Status.Open, kind = Kind.Teammates(invited = false, members = 1)),
                OnboardingGate("mobileApp", Scope.Member, Requirement.Optional, Status.Done, kind = Kind.MobileApp(null, null)),
                OnboardingGate("notifications", Scope.Member, Requirement.Optional, Status.Open, kind = Kind.Notifications(false)),
            ))
            else -> CloudOnboarding(false, gates = listOf(
                OnboardingGate("profile", Scope.Member, Requirement.Required, Status.Open, kind = Kind.Profile),
                OnboardingGate("inference", Scope.Server, Requirement.Optional, Status.Open, kind = Kind.Inference(emptyList(), freeModel = true)),
                OnboardingGate("computer", Scope.Member, Requirement.Required, Status.Open, kind = Kind.Computer()),
                OnboardingGate("plugins", Scope.Server, Requirement.Optional, Status.Open, kind = github),
                OnboardingGate("teammates", Scope.Server, Requirement.Optional, Status.Open, kind = Kind.Teammates(invited = false, members = 1)),
                OnboardingGate("mobileApp", Scope.Member, Requirement.Optional, Status.Done, kind = Kind.MobileApp(null, null)),
                OnboardingGate("notifications", Scope.Member, Requirement.Optional, Status.Open, kind = Kind.Notifications(false)),
                OnboardingGate("paymentMethod", Scope.Server, Requirement.Optional, Status.Open, kind = Kind.PaymentMethod),
            ))
        }
    }

    private companion object {
        /** The card bonus as happy-cluster's default promotion has it. */
        val CARD_BONUS = com.slopus.happy.agent.Promotion(
            com.slopus.happy.agent.Promotion.CARD_BONUS, "Card bonus", "", "",
            com.slopus.happy.agent.Promotion.Reward(com.slopus.happy.agent.Money(1000, "usd"), 30),
            com.slopus.happy.agent.Promotion.Status.Available,
            headline = "$10 to try everything",
            perks = listOf(
                com.slopus.happy.agent.Promotion.Perk("🤖", "AI for your agents", "Happy Inference: GPT, Gemini, Grok, DeepSeek and Kimi, no API key needed"),
                com.slopus.happy.agent.Promotion.Perk("🎨", "Image generation", "Nano Banana Pro, Seedream and more"),
                com.slopus.happy.agent.Promotion.Perk("🎬", "Video models", "Veo, Kling, Seedance and Hailuo"),
                com.slopus.happy.agent.Promotion.Perk("🌐", "External browsers", "Agents that browse and click for you"),
                com.slopus.happy.agent.Promotion.Perk("📦", "Sandboxes", "Run code safely in the cloud"),
                com.slopus.happy.agent.Promotion.Perk("🎙️", "Voice and audio", "Speech, music and transcription"),
            ),
        )
    }
}
