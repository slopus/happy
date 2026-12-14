package com.slopus.happy.ui.gates

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import com.slopus.happy.onboarding.CloudOnboarding
import com.slopus.happy.onboarding.OnboardingGate
import com.slopus.happy.onboarding.OnboardingGate.Kind
import com.slopus.happy.onboarding.OnboardingGate.Requirement
import com.slopus.happy.onboarding.OnboardingGate.Scope
import com.slopus.happy.onboarding.OnboardingGate.Status
import com.slopus.happy.onboarding.OnboardingPlan
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Debug builds only: a Happy Cloud server's onboarding flow over an
 * in-memory server, walked by the real plan. `--es gates <set>`:
 * `walk` (desktop's steps: profile, AI, tools, team, phone, with a
 * computer and a payment method a phone passes over; the default),
 * `waiting` (tools only an owner connects; `--es owners Olga,Sam`),
 * `unavailable`, `update` (a gate this app doesn't know), `team`
 * (teammates, notifications; with `--es invites ok|nomail|none` and
 * `--es push ok|denied|unsupported`). `--es require <gate id>` makes that
 * gate required and blocking. `--es ai chatgpt=2,claude=1` starts the AI
 * step with those accounts. `ai` is the AI step alone, after a profile
 * already made (`--es name` names it; Olga Petrova otherwise), and
 * `--ez desktop true` ends the walk on Setup desktop app (Happy Cloud's guide). Start it with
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
        val owners = intent.getStringExtra("owners")?.split(",")?.filter { it.isNotBlank() }.orEmpty()
        val name = intent.getStringExtra("name") ?: "Olga Petrova"
        val desktop = intent.getBooleanExtra("desktop", false)
        setContent {
            HappyTheme {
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
                val gate = plan.current ?: run {
                    if (desktop) {
                        com.slopus.happy.ui.start.InstallDesktopScreen(
                            scanning = false, customServerLabel = null, onBack = ::finish,
                            onScan = {}, onOpenSite = {}, onEnterLink = {}, onRestore = {}, onServer = {},
                            guide = com.slopus.happy.ui.start.DesktopGuide.Cloud, onSkip = ::finish,
                        )
                    } else finish()
                    return@HappyTheme
                }
                if (gate.id != pinned) SideEffect { pinned = gate.id }
                CloudOnboardingFlow(
                    onboarding = onboarding,
                    plan = plan,
                    server = "@acme",
                    seed = "acme",
                    name = name,
                    actions = OnboardingActions(
                        skip = { id -> delay(500); change(id, Status.Skipped); leave(id) },
                        check = { delay(700); throw IllegalStateException("offline") },
                        saveName = { delay(600); change("profile", Status.Done) },
                        savePhoto = { delay(900) },
                        web = "https://acme.happy.engineering/",
                        exit = { finish() },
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
                                    else -> PushOutcome.Registered.also { change("mobileApp", Status.Done) }
                                }
                            },
                            openSettings = {},
                            store = {},
                        ),
                    ),
                )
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
                    "team", "Team", "team", "tenant", vendor.filterKeys { (accounts[it] ?: 0) > 0 }.values.toList(), emptyList(), 0,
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
            capabilities = kotlinx.coroutines.flow.MutableStateFlow(com.slopus.happy.agent.CloudCapabilities(apiKeys = true, claudeSetupToken = true, codexSignIn = true, claudeSignIn = true)),
            customCount = customs,
            allowed = listOf(com.slopus.happy.agent.CloudDestination.Private, com.slopus.happy.agent.CloudDestination.Team),
            addCredential = { _, vendor, _, _ -> delay(700); add(byVendor[vendor] ?: vendor) },
            signIn = { vendor, _, _ -> FixtureSignIn(vendor) { add(byVendor[vendor] ?: vendor) } },
            defineCustom = { delay(700); add("custom") },
            saveBedrockRegion = {},
            changed = {},
        )
    }

    /** A plan's sign-in that waits on its code, and finishes a few seconds after it is shown (or the code is pasted). */
    private inner class FixtureSignIn(private val vendor: String, private val finished: () -> Unit) : com.slopus.happy.agent.CloudSignInHandle {
        private val state = kotlinx.coroutines.flow.MutableStateFlow<com.slopus.happy.agent.CloudSignInRun.State>(com.slopus.happy.agent.CloudSignInRun.State.Starting)
        override val current = state
        private val scope = kotlinx.coroutines.MainScope()
        override fun start() {
            scope.launch {
                delay(600)
                state.value = if (vendor == "openai") com.slopus.happy.agent.CloudSignInRun.State.Waiting("https://auth.openai.com/codex/device", "KX4R-9PQM", false)
                else com.slopus.happy.agent.CloudSignInRun.State.Waiting("https://claude.ai/oauth/authorize", null, true)
                if (vendor == "openai") {
                    delay(8_000)
                    state.value = com.slopus.happy.agent.CloudSignInRun.State.Done
                    finished()
                }
            }
        }
        override fun sendCode(code: String) {
            val waiting = state.value as? com.slopus.happy.agent.CloudSignInRun.State.Waiting ?: return
            state.value = waiting.copy(sendingCode = true)
            scope.launch {
                delay(700)
                state.value = com.slopus.happy.agent.CloudSignInRun.State.Done
                finished()
            }
        }
        override fun close() { scope.cancel() }
    }

    private val plugins = kotlinx.coroutines.flow.MutableStateFlow<com.slopus.happy.plugins.PluginsState>(com.slopus.happy.plugins.PluginsState.Loaded(snapshot(emptySet())))

    private fun snapshot(active: Set<String>) = com.slopus.happy.plugins.PluginsSnapshot(
        listOf("github" to "GitHub", "linear" to "Linear", "weather" to "Weather").map { (id, name) ->
            com.slopus.happy.plugins.Plugin(id, id, name, "", "1.0", null, emptyList(), authRequired = id != "weather", authMethods = emptyList(),
                installability = com.slopus.happy.plugins.Installability.Installable, multiInstance = false)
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
            "waiting" -> CloudOnboarding(false, gates = listOf(
                OnboardingGate("profile", Scope.Member, Requirement.Required, Status.Done, kind = Kind.Profile),
                OnboardingGate("plugins", Scope.Server, Requirement.Required, Status.Open, canComplete = false, kind = github),
            ))
            "unavailable" -> CloudOnboarding(false, gates = listOf(
                OnboardingGate("profile", Scope.Member, Requirement.Required, Status.Done, kind = Kind.Profile),
                OnboardingGate("mobileApp", Scope.Member, Requirement.Required, Status.Unavailable, canComplete = true, kind = Kind.MobileApp(false, null, null)),
            ))
            "update" -> CloudOnboarding(false, gates = listOf(
                OnboardingGate("profile", Scope.Member, Requirement.Required, Status.Done, kind = Kind.Profile),
                OnboardingGate("sso", Scope.Member, Requirement.Required, Status.Open, canComplete = true, kind = Kind.Unknown),
            ))
            "ai" -> CloudOnboarding(false, gates = listOf(
                OnboardingGate("profile", Scope.Member, Requirement.Required, Status.Done, kind = Kind.Profile),
                OnboardingGate("inference", Scope.Server, Requirement.Optional, Status.Open, kind = Kind.Inference(emptyList(), freeModel = true)),
            ))
            "team" -> CloudOnboarding(false, gates = listOf(
                OnboardingGate("profile", Scope.Member, Requirement.Required, Status.Done, kind = Kind.Profile),
                OnboardingGate("teammates", Scope.Server, Requirement.Optional, Status.Open, kind = Kind.Teammates(invited = false, members = 1)),
                OnboardingGate("mobileApp", Scope.Member, Requirement.Optional, Status.Open, kind = Kind.MobileApp(false, null, null)),
            ))
            else -> CloudOnboarding(false, gates = listOf(
                OnboardingGate("profile", Scope.Member, Requirement.Required, Status.Open, kind = Kind.Profile),
                OnboardingGate("inference", Scope.Server, Requirement.Optional, Status.Open, kind = Kind.Inference(emptyList(), freeModel = true)),
                OnboardingGate("computer", Scope.Member, Requirement.Required, Status.Open, kind = Kind.Computer),
                OnboardingGate("plugins", Scope.Server, Requirement.Optional, Status.Open, kind = github),
                OnboardingGate("teammates", Scope.Server, Requirement.Optional, Status.Open, kind = Kind.Teammates(invited = false, members = 1)),
                OnboardingGate("mobileApp", Scope.Member, Requirement.Optional, Status.Open, kind = Kind.MobileApp(false, null, null)),
                OnboardingGate("paymentMethod", Scope.Server, Requirement.Required, Status.Open, kind = Kind.PaymentMethod),
            ))
        }
    }
}
