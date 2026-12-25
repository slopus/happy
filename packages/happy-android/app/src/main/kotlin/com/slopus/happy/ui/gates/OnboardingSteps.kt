package com.slopus.happy.ui.gates

import com.slopus.happy.connection.PairingStart
import com.slopus.happy.ui.connect.ConnectKind
import com.slopus.happy.ui.connect.LocalAddFlow
import com.slopus.happy.ui.connect.ScanProblem
import com.slopus.happy.ui.connect.ScanRoute

import android.text.InputType
import android.view.inputmethod.EditorInfo
import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.InterceptPlatformTextInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.PlatformTextInputMethodRequest
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.slopus.happy.R
import com.slopus.happy.agent.CloudCapabilities
import com.slopus.happy.agent.CloudProvidersSource
import com.slopus.happy.agent.Money
import com.slopus.happy.agent.PaymentsUnavailable
import com.slopus.happy.agent.Promotion
import com.slopus.happy.onboarding.EmailAddress
import com.slopus.happy.onboarding.OnboardingGate
import com.slopus.happy.onboarding.TeamInvite
import com.slopus.happy.onboarding.TeamInviteRefusal
import com.slopus.happy.plugins.InstallationStatus
import com.slopus.happy.plugins.Plugin
import com.slopus.happy.plugins.PluginImage
import com.slopus.happy.plugins.PluginsState
import com.slopus.happy.text.pluralResource
import com.slopus.happy.ui.chat.error
import com.slopus.happy.ui.chat.rememberShake
import com.slopus.happy.ui.chat.shake
import com.slopus.happy.ui.components.Avatar
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.StateArt
import com.slopus.happy.ui.components.ToastTone
import com.slopus.happy.ui.connection.CloudAction
import com.slopus.happy.ui.connection.CloudField
import com.slopus.happy.ui.connection.CloudFrame
import com.slopus.happy.ui.connection.CloudNotice
import com.slopus.happy.ui.connection.CloudSpec
import com.slopus.happy.ui.connection.NotePill
import com.slopus.happy.ui.start.StartSpec
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlin.math.roundToInt
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

object OnboardingStepTags {
    const val INVITE_EMAIL = "cloudOnboarding.inviteEmail"
    const val MORE = "cloudOnboarding.morePlugins"
    /** The tools step's GitHub card ([GitHubCard]); its button is [plugin]'s, as a row's. */
    const val GITHUB_CARD = "cloudOnboarding.github"
    const val GITHUB_LOGO = "cloudOnboarding.github.logo"
    const val GITHUB_NAME = "cloudOnboarding.github.name"
    const val GITHUB_PITCH = "cloudOnboarding.github.pitch"
    /** The check and "Connected" in the card's button's place. */
    const val GITHUB_CONNECTED = "cloudOnboarding.github.connected"
    /** The card bonus's perk list, and each of its rows. */
    const val PERKS = "cloudOnboarding.perks"
    /** The top-up's amounts, and each one's pill by its minor units. */
    const val AMOUNTS = "cloudOnboarding.amounts"
    fun amount(minor: Long) = "cloudOnboarding.amount.$minor"
    fun perk(index: Int) = "cloudOnboarding.perk.$index"
    fun plugin(id: String) = "cloudOnboarding.plugin.$id"
    /** One group of the other tools: its card. */
    internal fun tools(job: ToolJob) = "cloudOnboarding.tools.${job.name}"
    /** A tools card's pitch. */
    internal fun pitch(job: ToolJob) = "cloudOnboarding.tools.${job.name}.pitch"
    /** The line under a tools card's pitch. */
    internal fun note(job: ToolJob) = "cloudOnboarding.tools.${job.name}.note"
    fun sent(index: Int) = "cloudOnboarding.sent.$index"
}

/** The plugins gate's catalog, read as Plugins reads it, and opening a plugin's own page. */
class PluginsHost(
    val state: StateFlow<PluginsState>,
    val open: (pluginKey: String) -> Unit,
    val refresh: () -> Unit,
)

/** Runs [act] once at a time, saying [failed] where it threw. */
@Composable
internal fun rememberRunner(): Runner {
    val scope = rememberCoroutineScope()
    return remember { Runner(scope) }
}

internal class Runner(private val scope: kotlinx.coroutines.CoroutineScope) {
    var running by mutableStateOf<Int?>(null)
    var problem by mutableStateOf<String?>(null)

    fun run(which: Int, failed: String, act: suspend () -> Unit) {
        if (running != null) return
        running = which
        problem = null
        scope.launch {
            try {
                act()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                problem = failed
            } finally {
                running = null
            }
        }
    }

    /** [act] behind the step: nothing waits on it, so the person can go on, or skip, meanwhile. */
    fun behind(failed: String, act: suspend () -> Unit) {
        problem = null
        scope.launch {
            try {
                act()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // Never over what was started since.
                if (running == null) problem = failed
            }
        }
    }
}

@Composable
internal fun Problem(text: String?) {
    text?.let { Box(Modifier.testTag(CloudOnboardingTags.PROBLEM)) { NotePill(it, HappyTheme.colors.textDestructive) } }
}

/** Skip, on an optional step still open, for the bar's end ([StepBarAction]); the step goes once skipped. */
@Composable
internal fun skipAction(actions: OnboardingActions, runner: Runner, gateId: String?): CloudAction? {
    if (!actions.skippable || actions.done || gateId == null) return null
    val failed = stringResource(R.string.cloud_onboarding_couldnt_skip)
    return CloudAction(stringResource(R.string.cloud_onboarding_skip_action), { runner.run(1, failed) { actions.skip(gateId) } }, enabled = runner.running == null, control = skipControl(gateId))
}

/** A gate's own Skip, as `control_used` names it. */
private fun skipControl(gateId: String): com.slopus.happy.analytics.Control = when (gateId) {
    OnboardingGate.CONTINUE_ON_COMPUTER -> com.slopus.happy.analytics.Control.GateComputerSkip
    else -> when (com.slopus.happy.analytics.OnboardingGateId.of(gateId)) {
        com.slopus.happy.analytics.OnboardingGateId.Profile -> com.slopus.happy.analytics.Control.GateProfileSkip
        com.slopus.happy.analytics.OnboardingGateId.Computer -> com.slopus.happy.analytics.Control.GateComputerSkip
        com.slopus.happy.analytics.OnboardingGateId.MobileApp -> com.slopus.happy.analytics.Control.GateMobileAppSkip
        com.slopus.happy.analytics.OnboardingGateId.Inference -> com.slopus.happy.analytics.Control.GateInferenceSkip
        com.slopus.happy.analytics.OnboardingGateId.Plugins -> com.slopus.happy.analytics.Control.GatePluginsSkip
        com.slopus.happy.analytics.OnboardingGateId.Teammates -> com.slopus.happy.analytics.Control.GateTeammatesSkip
        com.slopus.happy.analytics.OnboardingGateId.PaymentMethod -> com.slopus.happy.analytics.Control.GatePaymentMethodSkip
        com.slopus.happy.analytics.OnboardingGateId.Payment -> com.slopus.happy.analytics.Control.GatePaymentSkip
        com.slopus.happy.analytics.OnboardingGateId.Unknown -> com.slopus.happy.analytics.Control.Skip
    }
}

/**
 * The inference gate, desktop's AI step: the providers the server offers on
 * the page under the llama ([AiProviderRows]), each with how many of its
 * accounts are connected; a row or its Add another opens that provider's
 * sheet ([AiProviderSheet]), never the chooser. Skip is the bar's, in the
 * ⋮'s place, while the gate is optional and nothing is connected; Continue
 * is always there, greyed out until an account is connected or the server
 * says the gate is done (iOS's, Kirill 2026-12-16). After a connection the step stays for more
 * accounts until Continue. No Set up AI on your computer under it (iOS's, Steve
 * 2026-12-14): the one action sits alone where every step's last one
 * does. The gradient moves at
 * [CloudSpec.LIST_SKY_RATE] under the rows. The scene, title and body
 * scroll with the rows ([CloudFrame]'s scrollsHeader); only the actions stay.
 */
@Composable
internal fun InferenceStep(gate: OnboardingGate, actions: OnboardingActions, server: String) {
    val host = actions.inference
    val runner = rememberRunner()
    val capabilities = host?.capabilities?.collectAsStateWithLifecycle()?.value
    val state = host?.providers?.collectAsStateWithLifecycle()?.value
    val custom = host?.customCount?.collectAsStateWithLifecycle()?.value ?: 0
    val connections = (state as? CloudProvidersSource.State.Loaded)?.connections.orEmpty()
    // The rows never wait: every provider the app knows until the server says otherwise.
    val providers = if (host == null) emptyList() else aiProviders(capabilities ?: CloudCapabilities.Permissive, host.team)
    val accounts = { provider: AiProvider -> aiAccounts(provider, connections, custom) }
    val connected = !gate.blocking && providers.any { accounts(it) > 0 }
    var open by rememberSaveable { mutableStateOf<String?>(null) }
    // Skip only while nothing is connected.
    StepBarAction(skipAction(actions, runner, gate.id)?.takeUnless { connected })
    CloudFrame(
        pinActions = true,
        raised = true,
        title = stringResource(R.string.cloud_onboarding_inference_title),
        onBack = null,
        body = stringResource(R.string.cloud_onboarding_inference_body),
        art = R.raw.state_llama,
        primary = CloudAction(stringResource(R.string.common_continue), actions.leave, enabled = (connected || actions.done) && runner.running == null, control = com.slopus.happy.analytics.Control.GateContinue),
        // The whole step scrolls, the llama, title and words with the rows (Kirill, 2026-12-15).
        scrollsHeader = true,
        skyRate = CloudSpec.LIST_SKY_RATE,
    ) {
        AiProviderRows(providers, accounts, onOpen = { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.GateInferenceConnect, providerKind = inferenceKind(it)); open = it.name })
        Problem(runner.problem)
    }
    val shown = open?.let { name -> AiProvider.entries.firstOrNull { it.name == name } }
    if (shown != null && host != null) AiProviderSheet(shown, host, server, onDismiss = { open = null })
}

/**
 * Continue on your computer, titled Set up your desktop while optional (AI
 * already linked; Steve), the phone's own last step ([OnboardingGate.Kind.ContinueOnComputer]): three
 * numbered steps under the TV, the install screen's in onboarding's words
 * and iOS's (download Happy from happy.engineering and open it; switch to
 * Happy Cloud and click the rainbow Continue mobile onboarding; tap the
 * rainbow Scan QR code), each control named as it reads, in the title's
 * colour. Scan QR code is desktop's rainbow pill ([CloudAction.rainbow]),
 * so the phone's button matches the computer's (Kirill, 2026-12-15); once
 * the step is done it is the plain secondary. Scan QR code reads the computer's sign-in code and signs it in to this server
 * ([OnboardingActions.signInComputer]); other known codes go through Add after confirmation.
 * Skip in the bar, only while an AI provider is linked: without one, the
 * computer is the way on, and AI is set up there.
 */
@Composable
internal fun ContinueOnComputerStep(gate: OnboardingGate, server: String, actions: OnboardingActions) {
    val runner = rememberRunner()
    val scanner = com.slopus.happy.ui.connect.rememberQrScanner()
    val add = LocalAddFlow.current
    val uriHandler = androidx.compose.ui.platform.LocalUriHandler.current
    val linked = (gate.kind as? OnboardingGate.Kind.ContinueOnComputer)?.aiLinked ?: true
    val notCode = stringResource(R.string.computer_step_not_code)
    val noCamera = stringResource(R.string.scan_no_camera)
    val unavailable = stringResource(R.string.scan_unavailable)
    StepBarAction(skipAction(actions, runner, gate.id)?.takeIf { linked })
    val scan = CloudAction(
        stringResource(R.string.onboarding_scan_button),
        {
            runner.run(0, unavailable) {
                when (val result = scanner.scan(com.slopus.happy.ui.connect.ScanRequest())) {
                    is com.slopus.happy.ui.connect.ScanResult.Scanned -> {
                        val route = ScanRoute.of(result.value, ConnectKind.Add)
                        when {
                            route is ScanRoute.ComputerSignIn -> actions.signInComputer?.invoke(route.code)
                            add == null || route == ScanRoute.Problem(ScanProblem.NotHappy) -> runner.problem = notCode
                            else -> add.open(route, PairingStart.Scan)
                        }
                    }
                    is com.slopus.happy.ui.connect.ScanResult.Failed ->
                        runner.problem = if (result.reason == com.slopus.happy.ui.connect.ScanFailure.NoCamera) noCamera else unavailable
                    else -> Unit
                }
            }
        },
        enabled = runner.running == null && actions.signInComputer != null,
        loading = runner.running == 0,
        rainbow = !actions.done,
        control = com.slopus.happy.analytics.Control.GateComputerAdd,
    )
    // Signed in from here already (a return after the computer was left to finish): Continue, and the code again if need be.
    val done = actions.done
    CloudFrame(
        pinActions = true,
        raised = true,
        title = stringResource(if (linked) R.string.computer_step_title_optional else R.string.computer_step_title),
        onBack = null,
        body = stringResource(if (linked) R.string.computer_step_body else R.string.computer_step_body_ai, server),
        art = R.raw.state_tv,
        primary = if (done) continueAction(actions) else scan,
        secondary = if (done) scan else null,
        ghostSecondary = true,
        // The whole step scrolls, the TV, title and words with the install steps (Kirill, 2026-12-15).
        scrollsHeader = true,
    ) {
        val text = if (HappyTheme.colors.dark) StartSpec.darkText else StartSpec.lightText
        // Desktop's toggle and its rainbow button, named as the computer shows them.
        val cloud = stringResource(R.string.computer_step_cloud)
        val desktopButton = stringResource(R.string.computer_step_desktop_button)
        com.slopus.happy.ui.start.InstallSteps(
            text,
            text.copy(alpha = StartSpec.SECONDARY_ALPHA),
            onOpenSite = { uriHandler.openUri(com.slopus.happy.ui.onboarding.DESKTOP_URL) },
            download = R.string.computer_step_download,
            second = com.slopus.happy.ui.start.emphasized(stringResource(R.string.computer_step_switch, cloud, desktopButton), text, cloud, desktopButton),
            third = com.slopus.happy.ui.start.emphasized(stringResource(R.string.computer_step_scan, scan.title), text, scan.title),
        )
        Problem(runner.problem)
    }
}

/** One row of the plugins gate: a plugin, its logo and words, and whether it is connected. */
internal data class PluginRow(
    val key: String,
    val id: String,
    val name: String,
    val required: Boolean,
    val active: Boolean,
    val image: PluginImage? = null,
    val description: String = "",
)

internal const val GITHUB = "github"

/**
 * The gate's rows on a phone: GitHub first wherever it is offered, then the
 * plugins the server needs, in its order; each connected as the catalog's
 * installations say, else as the gate did. Every other tool is offered in
 * [toolSections].
 */
internal fun pluginRows(gate: OnboardingGate.Kind.Plugins, state: PluginsState): List<PluginRow> {
    val snapshot = (state as? PluginsState.Loaded)?.snapshot
    fun active(key: String, fallback: Boolean) =
        snapshot?.installationsOf(key)?.any { it.status == InstallationStatus.Active } ?: fallback
    fun row(id: String, name: String, required: Boolean, fallback: Boolean): PluginRow {
        val plugin = snapshot?.plugins?.firstOrNull { it.id == id }
        val key = plugin?.key ?: id
        return PluginRow(key, id, plugin?.name ?: name, required, active(key, fallback), plugin?.image, plugin?.description.orEmpty())
    }
    val needed = gate.plugins.filter { it.required || it.id in gate.required }
    val github = gate.plugins.firstOrNull { it.id == GITHUB }?.let { row(it.id, it.name, it in needed, it.active) }
        ?: snapshot?.plugins?.firstOrNull { it.id == GITHUB && !it.feature }?.let { row(it.id, it.name, required = false, fallback = false) }
    return listOfNotNull(github) + needed.filter { it.id != GITHUB }.map { row(it.id, it.name, required = true, fallback = it.active) }
}

/**
 * A group of the other tools, broader than desktop's jobs so each fills its
 * card: why one would want them ([pitch], two lines, and [note] under it),
 * its backdrop ([art]: one small drawing inside [ToolsSpec]'s safe corner
 * and a few faint doodles over its upper half, the rest left empty for the
 * words), the colour that backdrop is ([ground]), and the plugins it lists
 * in order.
 */
internal enum class ToolJob(@StringRes val pitch: Int, @StringRes val note: Int, @DrawableRes val art: Int, val ground: Color, val ids: List<String>) {
    Ship(
        R.string.cloud_onboarding_tools_ship_pitch, R.string.cloud_onboarding_tools_ship_note, R.drawable.onboarding_tools_ship,
        Color(0xFF0D1B39), listOf("vercel", "cloudflare", "kubernetes", "grafana", "gitlab"),
    ),
    Apps(
        R.string.cloud_onboarding_tools_apps_pitch, R.string.cloud_onboarding_tools_apps_note, R.drawable.onboarding_tools_apps,
        Color(0xFF052C2A), listOf("app_store", "google_play", "revenuecat", "stripe", "search_console"),
    ),
    /** The tools no other group claims: [MORE_FIRST] first, any other in the catalog's order. */
    More(
        R.string.cloud_onboarding_tools_more_pitch, R.string.cloud_onboarding_tools_more_note, R.drawable.onboarding_tools_more,
        Color(0xFF1C0C35), emptyList(),
    ),
}

/** What [ToolJob.More] shows first; any other follows in the catalog's order. */
internal val MORE_FIRST = listOf("browser_use", "firecrawl", "telegram", "browserbase", "mcp")

/** At most this many logos a card, one line of them; Plugins lists every one. */
internal const val TOOLS_PER_SECTION = 5

/**
 * One tool on a card: its [id] and [name], and the catalog's [plugin] once
 * the catalog has answered. Before that it is drawn from what the app ships
 * ([BUNDLED_TOOLS]) and opens nothing.
 */
internal data class Tool(val id: String, val name: String, val plugin: Plugin?)

/** One group of the other tools, and the tools it shows. */
internal data class ToolSection(val job: ToolJob, val tools: List<Tool>)

/**
 * The other tools the team can connect, by group, then those no group
 * claims ([ToolJob.More]); never a feature plugin or one of [pluginRows].
 * Each section shows at most [TOOLS_PER_SECTION].
 *
 * Before the catalog answers, and where it can't be read, the groups are
 * the ones the app ships ([ToolJob.ids], [MORE_FIRST], each with its
 * [BUNDLED_TOOLS] name and logo), so the cards and their logos are there on
 * the step's first frame and nothing arrives under the person's eyes. The
 * catalog then says what the server really offers.
 */
internal fun toolSections(gate: OnboardingGate.Kind.Plugins, state: PluginsState): List<ToolSection> {
    val shown = pluginRows(gate, state).map { it.id }.toSet()
    val snapshot = (state as? PluginsState.Loaded)?.snapshot
    val sections = if (snapshot == null) {
        ToolJob.entries.map { job ->
            val ids = if (job == ToolJob.More) MORE_FIRST else job.ids
            ToolSection(job, ids.filter { it !in shown }.mapNotNull { BUNDLED_TOOLS[it] }.map { Tool(it.id, it.name, null) })
        }
    } else {
        val offered = snapshot.plugins.filter { !it.feature && it.id !in shown }
        val claimed = ToolJob.entries.flatMap { it.ids }.toSet()
        val rest = offered.filter { it.id !in claimed }.sortedBy { MORE_FIRST.indexOf(it.id).let { i -> if (i == -1) MORE_FIRST.size else i } }
        ToolJob.entries.map { job ->
            val plugins = if (job == ToolJob.More) rest else job.ids.mapNotNull { id -> offered.firstOrNull { it.id == id } }
            ToolSection(job, plugins.map { Tool(it.id, it.name, it) })
        }
    }
    return sections.filter { it.tools.isNotEmpty() }.map { it.copy(tools = it.tools.take(TOOLS_PER_SECTION)) }
}

/**
 * How many plugins the server's library holds, as the last card says it:
 * the catalog's plugins (never a feature plugin) rounded down to tens,
 * "40+"; null under ten, where the card names no number.
 */
internal fun libraryCount(state: PluginsState): Int? {
    val count = (state as? PluginsState.Loaded)?.snapshot?.plugins.orEmpty().count { !it.feature }
    return (count / 10 * 10).takeIf { it >= 10 }
}

/**
 * Whether anything the step offers is connected: one of [pluginRows], or
 * any other tool of the catalog; before the catalog answers, as the gate
 * said.
 */
internal fun toolConnected(gate: OnboardingGate.Kind.Plugins, state: PluginsState): Boolean {
    val snapshot = (state as? PluginsState.Loaded)?.snapshot ?: return gate.plugins.any { it.active }
    return pluginRows(gate, state).any { it.active } ||
        snapshot.plugins.any { !it.feature && snapshot.installationsOf(it.key).any { i -> i.status == InstallationStatus.Active } }
}

/**
 * The plugins gate on a phone, under the title alone: GitHub's card at the
 * top ([GitHubCard]: Connect goes straight to its sign-in where it has one
 * on the web, then Connected), then any other plugin the server needs, each
 * a row with its logo and Set up or Connected. The other tools follow by
 * job, a card each ([ToolCard]) with a few of them, each tapped into. Read
 * again on coming back.
 *
 * Skip is the bar's while the gate is optional. Continue is always at the
 * bottom, greyed out until a tool on the step is connected and nothing
 * needed is left (iOS's, Kirill 2026-12-16): it skips the gate while it
 * is still open; done, it leaves it.
 */
@Composable
internal fun PluginsStep(plugins: OnboardingGate.Kind.Plugins, actions: OnboardingActions, gateId: String = "plugins") {
    val host = actions.plugins
    val state = host?.state?.collectAsStateWithLifecycle()?.value ?: PluginsState.Loading
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { host?.refresh?.invoke() }
    val runner = rememberRunner()
    val rows = pluginRows(plugins, state)
    val sections = toolSections(plugins, state)
    val connected = toolConnected(plugins, state)
    val skip = skipAction(actions, runner, gateId)
    StepBarAction(skip)
    CloudFrame(
        pinActions = true,
        raised = true,
        title = stringResource(R.string.cloud_onboarding_plugins_title),
        onBack = null,
        art = R.raw.state_wand,
        scrollsHeader = true,
        skyRate = CloudSpec.LIST_SKY_RATE,
        primary = when {
            state == PluginsState.Failed -> CloudAction(stringResource(R.string.cloud_onboarding_try_again), { host?.refresh?.invoke() }, control = com.slopus.happy.analytics.Control.Retry)
            actions.done -> continueAction(actions)
            // Past it while optional, once a tool is connected; the rest is for Plugins, later.
            skip != null -> CloudAction(stringResource(R.string.common_continue), skip.onClick, enabled = skip.enabled && connected && rows.all { !it.required || it.active })
            // Required and still open: greyed out until the server says it is done.
            else -> CloudAction(stringResource(R.string.common_continue), {}, enabled = false)
        },
    ) {
        if (state == PluginsState.Loading && rows.isEmpty()) {
            val text = if (HappyTheme.colors.dark) StartSpec.darkText else StartSpec.lightText
            CircularProgressIndicator(color = text, strokeWidth = 2.5.dp, modifier = Modifier.padding(8.dp))
        }
        Column(verticalArrangement = Arrangement.spacedBy(CloudSpec.rowGap)) {
            for (row in rows) {
                val control = if (row.active) com.slopus.happy.analytics.Control.GatePluginsConfigure else com.slopus.happy.analytics.Control.GatePluginsInstall
                if (row.id == GITHUB) GitHubCard(row, onConnect = { com.slopus.happy.analytics.Analytics.control(control); host?.open?.invoke(row.key) })
                else PluginGateRow(row, onOpen = { com.slopus.happy.analytics.Analytics.control(control); host?.open?.invoke(row.key) })
            }
        }
        if (sections.isNotEmpty()) MoreTools(sections, libraryCount(state), onOpen = { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.GatePluginsInstall); host?.open?.invoke(it.key) })
        if (state == PluginsState.Failed) Problem(stringResource(R.string.cloud_onboarding_plugins_failed))
        Problem(runner.problem)
    }
}

/** The plugins gate's measures: a needed plugin's row, iOS's CloudServerRow, and the tool cards'. */
internal object ToolsSpec {
    val rowPicture = 56.dp
    val rowPictureRadius = 14.dp
    /** A logo's faint edge, so a white one stands apart from a white row. */
    const val EDGE_ALPHA = 0.1f

    /** A tools card: GitHub's corner. */
    val cardRadius = 28.dp
    val cardGap = 16.dp
    /**
     * The backdrops' safe corner, in shares of the card's width, so it is
     * the same on every phone: each backdrop is as wide as its card, and
     * its drawing lies wholly inside the box from [ART_SAFE_START] to
     * [ART_SAFE_END] across and [ART_SAFE_TOP] to [ART_SAFE_BOTTOM] down.
     * A new backdrop is cropped to keep its drawing there (1280 by 704).
     */
    const val ART_SAFE_START = 0.80f
    const val ART_SAFE_END = 0.96f
    const val ART_SAFE_TOP = 0.03f
    const val ART_SAFE_BOTTOM = 0.20f
    /** Where the words begin, as a share of the card's width down it: under the safe corner, whatever the phone. */
    const val ART_ROOM = 0.24f
    /** The backdrop gives way to the card's ground from here down its own height: no seam where it ends. */
    const val SCRIM_FROM = 0.6f
    val cardPadding = 20.dp
    /** The pitch: two lines always, smaller where a line would not fit. */
    const val PITCH_SIZE = 24
    const val PITCH_LINE = 29
    const val PITCH_MIN_SIZE = 16
    val noteGap = 4.dp
    const val NOTE_ALPHA = 0.66f
    val tilesLead = 16.dp
    /** A logo on a card: this size where five fit across with [tileGap] between, else smaller, never larger. */
    val tile = 56.dp
    val tileGap = 12.dp
    /** A logo's corner, as a share of its side (the 52 mark's 13). */
    const val TILE_RADIUS = 0.25f
    /** A logo's edge on a card: light on its dark ground, on either theme. */
    const val CARD_EDGE_ALPHA = 0.14f
}

/** A plugin's logo ([ToolLogo]) with a faint edge in [edge], so a logo the colour of its ground still reads. */
@Composable
private fun EdgedMark(id: String, image: PluginImage?, size: Dp, radius: Dp, edge: Color = HappyTheme.colors.text.copy(alpha = ToolsSpec.EDGE_ALPHA)) {
    Box(Modifier.size(size).border(1.dp, edge, RoundedCornerShape(radius))) {
        ToolLogo(id, image, size, radius)
    }
}

/**
 * The other tools by group, a card each ([ToolCard]), the first one gap of
 * the column ([CloudSpec.gap]) under the GitHub card or the last row and
 * [ToolsSpec.cardGap] between them. [library] is [libraryCount].
 */
@Composable
private fun MoreTools(sections: List<ToolSection>, library: Int?, onOpen: (Plugin) -> Unit) {
    Column(Modifier.fillMaxWidth().testTag(OnboardingStepTags.MORE), verticalArrangement = Arrangement.spacedBy(ToolsSpec.cardGap)) {
        for (section in sections) ToolCard(section, library, onOpen)
    }
}

/**
 * One group of tools as a store's feature card, dark on either theme like
 * GitHub's ([ToolsSpec.cardRadius]) on its own colour ([ToolJob.ground]):
 * its backdrop across the top, as wide as the card, its one drawing in the
 * top end corner ([ToolsSpec.ART_SAFE_START]…). Under that corner
 * ([ToolsSpec.ART_ROOM] of the width down, [ToolsSpec.cardPadding] in):
 * why one would want these tools, 24/29 bold white on two lines (its words
 * say where the line turns; smaller where one would not fit, never a
 * third), and a line under it, 14/19 white at 66%. Then the group's logos
 * alone, no names, each opening its tool as Set up does and saying its
 * name to a screen reader: five across the card with
 * [ToolsSpec.tileGap] between, [ToolsSpec.tile] at most. Nothing else is a
 * target.
 */
@Composable
private fun ToolCard(section: ToolSection, library: Int?, onOpen: (Plugin) -> Unit) {
    val job = section.job
    val art = painterResource(job.art)
    Box(
        Modifier
            .fillMaxWidth()
            .testTag(OnboardingStepTags.tools(job))
            .clip(RoundedCornerShape(ToolsSpec.cardRadius))
            .background(job.ground),
    ) {
        Image(
            art,
            contentDescription = null,
            contentScale = ContentScale.FillWidth,
            alignment = Alignment.TopCenter,
            modifier = Modifier.matchParentSize().drawWithContent {
                drawContent()
                // Down the picture's own height, however tall the card: under it the card is its ground already.
                val height = size.width * art.intrinsicSize.height / art.intrinsicSize.width
                drawRect(Brush.verticalGradient(listOf(job.ground.copy(alpha = 0f), job.ground), startY = height * ToolsSpec.SCRIM_FROM, endY = height))
            },
        )
        Column(Modifier.fillMaxWidth().padding(start = ToolsSpec.cardPadding, end = ToolsSpec.cardPadding, bottom = ToolsSpec.cardPadding)) {
            // The corner's room, the card's whole width as its measure (the padding is inside it).
            Layout({}, Modifier.fillMaxWidth()) { _, constraints ->
                layout(constraints.maxWidth, ((constraints.maxWidth + ToolsSpec.cardPadding.roundToPx() * 2) * ToolsSpec.ART_ROOM).roundToInt()) {}
            }
            Text(
                when {
                    job != ToolJob.More -> stringResource(job.pitch)
                    library == null -> stringResource(R.string.cloud_onboarding_tools_more_pitch_plain)
                    else -> stringResource(job.pitch, library)
                },
                style = happyTextStyle(fontSize = ToolsSpec.PITCH_SIZE, lineHeight = ToolsSpec.PITCH_LINE, weight = FontWeight.Bold),
                color = Color.White,
                minLines = 2,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                autoSize = TextAutoSize.StepBased(minFontSize = ToolsSpec.PITCH_MIN_SIZE.sp, maxFontSize = ToolsSpec.PITCH_SIZE.sp, stepSize = 1.sp),
                modifier = Modifier.fillMaxWidth().testTag(OnboardingStepTags.pitch(job)),
            )
            Spacer(Modifier.height(ToolsSpec.noteGap))
            Text(
                stringResource(job.note),
                style = happyTextStyle(fontSize = 14, lineHeight = 19),
                color = Color.White.copy(alpha = ToolsSpec.NOTE_ALPHA),
                modifier = Modifier.testTag(OnboardingStepTags.note(job)),
            )
            Spacer(Modifier.height(ToolsSpec.tilesLead))
            BoxWithConstraints(Modifier.fillMaxWidth()) {
                // Five across, whatever the card's width: the logos shrink before they crowd, and spread before they grow.
                val side = minOf(ToolsSpec.tile, (maxWidth - ToolsSpec.tileGap * (TOOLS_PER_SECTION - 1)) / TOOLS_PER_SECTION)
                val gap = (maxWidth - side * TOOLS_PER_SECTION) / (TOOLS_PER_SECTION - 1)
                Row(horizontalArrangement = Arrangement.spacedBy(gap)) {
                    for (tool in section.tools) ToolTile(tool, side, onOpen = { tool.plugin?.let(onOpen) })
                }
            }
        }
    }
}

/**
 * One tool on its group's card: its logo alone, [side] square, named for a
 * screen reader. A target once the catalog knows it ([Tool.plugin]); until
 * then it is drawn where it will be and opens nothing.
 */
@Composable
private fun ToolTile(tool: Tool, side: Dp, onOpen: () -> Unit) {
    val radius = side * ToolsSpec.TILE_RADIUS
    Box(
        Modifier
            .testTag(OnboardingStepTags.plugin(tool.id))
            .clip(RoundedCornerShape(radius))
            .clickable(enabled = tool.plugin != null, role = Role.Button, onClickLabel = null, onClick = onOpen)
            .semantics { contentDescription = tool.name },
    ) {
        EdgedMark(tool.id, tool.plugin?.image, side, radius, Color.White.copy(alpha = ToolsSpec.CARD_EDGE_ALPHA))
    }
}

/** A plugin the server needs, other than GitHub ([GitHubCard]): its logo, its name over what it does, then Set up or Connected. */
@Composable
private fun PluginGateRow(row: PluginRow, onOpen: () -> Unit) {
    val colors = HappyTheme.colors
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 76.dp)
            .clip(RoundedCornerShape(CloudSpec.rowRadius))
            .background(colors.surface.copy(alpha = CloudSpec.SURFACE_ALPHA))
            .clickable(enabled = !row.active, role = Role.Button, onClick = onOpen)
            .padding(horizontal = 14.dp, vertical = 12.dp)
            .testTag(OnboardingStepTags.plugin(row.id)),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        EdgedMark(row.id, row.image, ToolsSpec.rowPicture, ToolsSpec.rowPictureRadius)
        Column(Modifier.weight(1f)) {
            Text(row.name, style = happyTextStyle(fontSize = 17, lineHeight = 22, weight = FontWeight.SemiBold), color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            val subtitle = if (row.required && !row.active) stringResource(R.string.cloud_onboarding_required) else row.description
            if (subtitle.isNotEmpty()) {
                Text(subtitle, style = happyTextStyle(fontSize = 15, lineHeight = 20), color = colors.textSecondary, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
        }
        if (row.active) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Icon(Ionicon.CheckmarkCircle, 18.dp, colors.textSecondary)
                Text(stringResource(R.string.cloud_onboarding_connected), style = happyTextStyle(fontSize = 15, lineHeight = 20), color = colors.textSecondary)
            }
        } else {
            Text(
                stringResource(R.string.cloud_onboarding_set_up),
                style = happyTextStyle(fontSize = 15, lineHeight = 20, weight = FontWeight.SemiBold),
                color = colors.button.primaryTint,
                modifier = Modifier.clip(CircleShape).background(colors.button.primaryBackground).padding(horizontal = 16.dp, vertical = 8.dp),
            )
        }
    }
}

/** The teammates gate's invites, made on the server; a link goes out from the share sheet. */
class TeammatesHost(
    val invite: suspend (email: String?) -> TeamInvite,
    val share: (link: String) -> Unit,
)

/**
 * [content]'s text field asks the keyboard for no suggestions
 * (`TYPE_TEXT_FLAG_NO_SUGGESTIONS`, which Compose's keyboard options can't
 * say): no row of guesses over the keys while an address is typed (iOS's
 * autocorrection and spell checking off).
 */
@OptIn(ExperimentalComposeUiApi::class)
@Composable
internal fun NoSuggestions(content: @Composable () -> Unit) {
    InterceptPlatformTextInput(
        interceptor = { request, next ->
            next.startInputMethod(
                object : PlatformTextInputMethodRequest {
                    override fun createInputConnection(outAttributes: EditorInfo) = request.createInputConnection(outAttributes).also {
                        outAttributes.inputType = outAttributes.inputType or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
                    }
                },
            )
        },
        content = content,
    )
}

/** How far Send invite without an address shakes the field: iOS's 8, wider than a button's 3. */
internal const val INVITE_SHAKE = 8f

/** An invite sent from the teammates step: to [email], or a link when null. */
internal data class SentInvite(val email: String?, val invite: TeamInvite)

/**
 * The teammates gate: inviting people by email (`POST /v0/invites`), one
 * address after another, each a row under the field once sent: Sent, or
 * Share where its email didn't go out. A server that can't send email
 * makes a link instead, shared from the share sheet; one without the
 * route sends the person to the web. The first invite completes the
 * gate, but the step stays for more until Continue. Skip in the bar while
 * optional and nothing is sent. Send invite is
 * always on: without an address that looks like one it shakes the field and
 * puts the cursor in it (iOS's). The field asks the keyboard for no
 * suggestions, and with the keyboard up the actions ride just over it.
 */
@Composable
internal fun TeammatesStep(server: String, actions: OnboardingActions, gateId: String = "teammates") {
    val host = actions.teammates
    var email by rememberSaveable { mutableStateOf("") }
    val sent = remember { mutableStateListOf<SentInvite>() }
    var linksOnly by rememberSaveable { mutableStateOf(false) }
    var unsupported by rememberSaveable { mutableStateOf(false) }
    var note by remember { mutableStateOf<String?>(null) }
    val runner = rememberRunner()
    val context = LocalContext.current
    val failed = stringResource(R.string.cloud_onboarding_invite_failed)
    val noEmail = stringResource(R.string.cloud_onboarding_no_email)
    val onWeb = stringResource(R.string.cloud_onboarding_invites_on_web)
    val address = email.trim()
    val shake = rememberShake()
    val focus = remember { FocusRequester() }
    val haptics = LocalHapticFeedback.current
    val scope = rememberCoroutineScope()

    fun send(to: String?) {
        if (host == null) return
        note = null
        runner.run(0, failed) {
            // The invite completes the gate; the step stays for more until Continue.
            try {
                val invite = host.invite(to)
                sent += SentInvite(to, invite)
                if (to == null) invite.link?.let(host.share) else email = ""
                runCatching { actions.check() }
            } catch (e: TeamInviteRefusal.EmailNotConfigured) {
                linksOnly = true
                note = noEmail
            } catch (e: TeamInviteRefusal.Unsupported) {
                unsupported = true
                note = onWeb
            } catch (e: TeamInviteRefusal.Refused) {
                runner.problem = e.message ?: failed
            }
        }
    }

    // Send invite: an address that isn't one shakes the field (Shaker.tsx's swings, wider for a field) and focuses it.
    fun invite() {
        if (EmailAddress.looksValid(address)) {
            send(address)
            return
        }
        haptics.error()
        runCatching { focus.requestFocus() }
        scope.launch { shake.shake(INVITE_SHAKE) }
    }

    val primary = when {
        unsupported -> actions.web?.let { url -> CloudAction(stringResource(R.string.cloud_onboarding_open_web), { openUrl(context, url) }, control = com.slopus.happy.analytics.Control.Open) }
        linksOnly && sent.isEmpty() && !actions.done -> CloudAction(stringResource(R.string.cloud_onboarding_share_invite_link), { send(null) }, enabled = runner.running == null, loading = runner.running == 0, control = com.slopus.happy.analytics.Control.GateTeammatesCopyLink)
        linksOnly || (address.isEmpty() && (sent.isNotEmpty() || actions.done)) -> CloudAction(stringResource(R.string.common_continue), actions.leave, enabled = runner.running == null, control = com.slopus.happy.analytics.Control.GateContinue)
        else -> CloudAction(
            stringResource(R.string.cloud_onboarding_send_invite),
            ::invite,
            enabled = runner.running == null,
            loading = runner.running == 0,
            control = com.slopus.happy.analytics.Control.GateTeammatesSendEmail,
        )
    }
    StepBarAction(skipAction(actions, runner, gateId.takeIf { sent.isEmpty() }))
    CloudFrame(
        pinActions = true,
        raised = true,
        title = stringResource(R.string.cloud_onboarding_teammates_title),
        onBack = null,
        body = stringResource(R.string.cloud_onboarding_teammates_body, server),
        art = R.raw.state_open_hands,
        primary = primary,
    ) {
        if (!linksOnly && !unsupported) Box(Modifier.shake(shake)) {
            NoSuggestions {
                LaunchedEffect(Unit) { focus.requestFocus() }
                CloudField(
                    value = email,
                    onChange = {
                        email = it.take(254)
                        runner.problem = null
                    },
                    placeholder = stringResource(R.string.cloud_onboarding_email_placeholder),
                    tag = OnboardingStepTags.INVITE_EMAIL,
                    enabled = runner.running == null,
                    keyboard = KeyboardType.Email,
                    ime = ImeAction.Send,
                    autofill = ContentType.EmailAddress,
                    onIme = { if (address.isNotEmpty() && runner.running == null) invite() },
                    modifier = Modifier.focusRequester(focus),
                )
            }
        }
        if (sent.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(CloudSpec.rowGap)) {
                sent.forEachIndexed { index, item -> SentInviteRow(index, item, onShare = { link -> host?.share?.invoke(link) }) }
            }
        }
        note?.let { NotePill(it, null) }
        Problem(runner.problem)
    }
}

@Composable
private fun SentInviteRow(index: Int, item: SentInvite, onShare: (String) -> Unit) {
    val colors = HappyTheme.colors
    val link = item.invite.link
    // A link to share by hand: one made as a link, or an email that didn't go out.
    val shares = link != null && (item.email == null || item.invite.emailFailed)
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .clip(RoundedCornerShape(CloudSpec.rowRadius))
            .background(colors.surface.copy(alpha = CloudSpec.SURFACE_ALPHA))
            .padding(horizontal = CloudSpec.rowPadding, vertical = 10.dp)
            .testTag(OnboardingStepTags.sent(index)),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (item.email != null) {
            Avatar(item.email, 36.dp, animated = false)
        } else {
            Box(Modifier.size(36.dp).clip(CircleShape).background(colors.surfaceHigh), contentAlignment = Alignment.Center) {
                Icon(Ionicon.LinkOutline, 20.dp, colors.text)
            }
        }
        Column(Modifier.weight(1f)) {
            Text(
                item.email ?: stringResource(R.string.cloud_onboarding_invite_link),
                style = happyTextStyle(fontSize = 17, lineHeight = 22, weight = FontWeight.SemiBold),
                color = colors.text,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            // As desktop's: the address alone, Invited at the end; one not mailed says so under it.
            val subtitle = when {
                item.email == null -> R.string.cloud_onboarding_invite_link_note
                item.invite.emailFailed -> R.string.cloud_onboarding_email_failed
                else -> null
            }
            if (subtitle != null) Text(stringResource(subtitle), style = happyTextStyle(fontSize = 13, lineHeight = 18), color = colors.textSecondary)
        }
        if (shares) {
            Text(
                stringResource(R.string.cloud_onboarding_share),
                style = happyTextStyle(fontSize = 15, lineHeight = 20, weight = FontWeight.SemiBold),
                color = colors.textLink,
                modifier = Modifier
                    .clip(RoundedCornerShape(50))
                    .clickable(role = Role.Button) { onShare(link!!) }
                    .padding(horizontal = 8.dp, vertical = 6.dp),
            )
        } else {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Icon(Ionicon.CheckmarkCircle, 18.dp, colors.textSecondary)
                Text(stringResource(R.string.cloud_onboarding_sent), style = happyTextStyle(fontSize = 15, lineHeight = 20), color = colors.textSecondary)
            }
        }
    }
}

/** What came of Turn on notifications. */
enum class PushOutcome { Registered, Denied, Unsupported }

/** The notifications gate's push: asking Android, then registering this phone on the server. */
class NotificationsHost(
    /** Asks for notifications where they can still be asked for, then registers; throws where the server didn't take it. */
    val turnOn: suspend () -> PushOutcome,
    /** The app's notification settings. */
    val openSettings: () -> Unit,
    /** Happy on Google Play, for a build that can't get notifications. */
    val store: () -> Unit,
    /** Turned off for Happy where no prompt can ask again: the step opens with Open settings. */
    val off: Boolean = false,
)

/**
 * The notifications gate, on the phone, where it holds the person (the walk otherwise leaves it to the onboarding
 * chat's card, [com.slopus.happy.onboarding.withNotificationsInChat]). Turn on notifications asks Android, registers,
 * then completes the gate ([NotificationsHost.turnOn]): a registration alone never does. Turned off for Happy, it
 * opens the settings; a build without push offers Google Play's. Once the server says the gate is done, Continue.
 * Skip in the bar while optional.
 */
@Composable
internal fun NotificationsStep(actions: OnboardingActions, gateId: String = "notifications") {
    val host = actions.notifications
    val off = stringResource(R.string.cloud_onboarding_notifications_off)
    // Decided before the first frame, so the action never changes under the person without a tap.
    var next by rememberSaveable { mutableStateOf(if (host?.off == true) PushOutcome.Denied else PushOutcome.Registered) }
    var note by remember { mutableStateOf(if (host?.off == true) off else null) }
    val runner = rememberRunner()
    val failed = stringResource(R.string.cloud_onboarding_notifications_failed)
    val unsupported = stringResource(R.string.cloud_onboarding_notifications_unsupported)
    val primary = if (actions.done) continueAction(actions) else when (next) {
        PushOutcome.Registered -> CloudAction(
            stringResource(R.string.cloud_onboarding_turn_on_notifications),
            {
                if (host == null) {
                    next = PushOutcome.Unsupported
                    note = unsupported
                } else {
                    note = null
                    runner.run(0, failed) {
                        when (host.turnOn()) {
                            PushOutcome.Registered -> actions.check()
                            PushOutcome.Denied -> { next = PushOutcome.Denied; note = off }
                            PushOutcome.Unsupported -> { next = PushOutcome.Unsupported; note = unsupported }
                        }
                    }
                }
            },
            enabled = runner.running == null,
            loading = runner.running == 0,
            control = com.slopus.happy.analytics.Control.GateMobileAppNotifications,
        )
        PushOutcome.Denied -> CloudAction(stringResource(R.string.cloud_onboarding_open_settings), { host?.openSettings?.invoke() }, control = com.slopus.happy.analytics.Control.GateMobileAppNotifications)
        PushOutcome.Unsupported -> CloudAction(stringResource(R.string.cloud_onboarding_update_action), { host?.store?.invoke() }, control = com.slopus.happy.analytics.Control.GateMobileAppDownload)
    }
    StepBarAction(skipAction(actions, runner, gateId))
    CloudFrame(
        pinActions = true,
        raised = true,
        title = stringResource(R.string.cloud_onboarding_notifications_title),
        onBack = null,
        body = stringResource(R.string.cloud_onboarding_notifications_body),
        art = R.raw.state_owl,
        primary = primary,
    ) {
        note?.let { NotePill(it, null) }
        Problem(runner.problem)
    }
}

/** The paymentMethod gate's card: the server's promotion for it, and Stripe's setup page. */
class CardHost(
    /** The card bonus ([Promotion.CARD_BONUS]); null while it is read, and where there is none. */
    val promotion: Promotion?,
    /** The card bonus has been read, [promotion] or not: the perks wait for it, so they never swap. */
    val promotionRead: Boolean = true,
    /** Stripe's setup page's address; [com.slopus.happy.agent.PaymentsUnavailable] where the server takes no card now. */
    val start: suspend () -> String,
    /** Opens Stripe's page outside the app, in a Custom Tab. */
    val open: (url: String) -> Unit,
    /** Has the server read the card from Stripe, then reads onboarding again. */
    val sync: suspend () -> Unit,
)

/**
 * The paymentMethod gate, desktop's card step, for an owner: Add card opens
 * Stripe's setup page in a Custom Tab, and the step waits meanwhile. Coming
 * back has the server read Stripe ([CardHost.sync]), as `payments.updated`
 * does, and once the server has the card the walk moves on by itself.
 *
 * It always sells what credit buys ([PerkList]) between the words and Add
 * card, under the 🪩 mirror ball: the card bonus's perks where the server
 * gives them, else the app's own ([creditPerks], Kirill 2026-12-16). The
 * bonus is read as the walk starts ([CardHost.promotionRead]), so the list
 * is there as the step opens rather than swapped in under the person. While
 * the bonus is available its headline is the title and what the credit
 * gives the body, from its reward (Steve, 2026-12-15); otherwise the words
 * are calm: Add a card and why, no amount promised. Either way Skip is the
 * bar's, as iOS's.
 * If the server cannot take a required card, the person can retry, not skip.
 */
@Composable
internal fun CardStep(actions: OnboardingActions, gateId: String = "paymentMethod") {
    val host = actions.card
    val runner = rememberRunner()
    StepBarAction(skipAction(actions, runner, gateId))
    // Stripe's page is open in the browser.
    var away by rememberSaveable { mutableStateOf(false) }
    var unavailable by rememberSaveable { mutableStateOf(host == null) }
    // Closing a notice does not change retry eligibility or cancel the sync on return.
    var status by rememberSaveable { mutableStateOf(if (host == null) R.string.cloud_onboarding_card_unavailable else null) }
    val failed = stringResource(R.string.cloud_onboarding_card_failed)
    val checkFailed = com.slopus.happy.ui.connection.networkProblem(R.string.cloud_onboarding_couldnt_check)
    LaunchedEffect(actions.done) { if (actions.done) actions.leave() }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
        if (!away || host == null) return@LifecycleEventEffect
        // Back from Stripe: its page can be opened again, or the step skipped, while the server is asked.
        away = false
        status = null
        runner.behind(checkFailed) { host.sync() }
    }
    val add = {
        if (host == null) {
            unavailable = true
            runner.problem = null
            status = R.string.cloud_onboarding_card_unavailable
        } else {
            runner.run(0, failed) {
                status = null
                try {
                    host.open(host.start())
                    unavailable = false
                    away = true
                    status = R.string.cloud_onboarding_card_waiting
                } catch (_: PaymentsUnavailable) {
                    unavailable = true
                    status = R.string.cloud_onboarding_card_unavailable
                }
            }
        }
    }
    val primary = when {
        actions.done -> continueAction(actions)
        unavailable -> CloudAction(stringResource(R.string.cloud_onboarding_try_again), add, enabled = runner.running == null, loading = runner.running == 0, control = com.slopus.happy.analytics.Control.Retry)
        else -> CloudAction(stringResource(R.string.cloud_onboarding_add_card), add, enabled = runner.running == null, loading = runner.running == 0, control = com.slopus.happy.analytics.Control.GatePaymentMethodAdd)
    }
    val offer = host?.promotion?.takeIf { it.status == Promotion.Status.Available }
    val closeNotice = { runner.problem = null; status = null }
    CloudFrame(
        pinActions = true,
        raised = true,
        title = if (offer != null) stringResource(R.string.cloud_onboarding_card_bonus_title, offer.reward.credit.short())
                else stringResource(R.string.cloud_onboarding_card_title),
        onBack = null,
        body = if (offer != null) {
            val reward = offer.reward
            pluralResource(R.plurals.cloud_onboarding_card_body_bonus, reward.expiresInDays, reward.expiresInDays)
        } else {
            stringResource(R.string.cloud_onboarding_card_body)
        },
        art = StateArt.MirrorBall.raw,
        // The gradient under the globe and translucent perks uses the same budget as the other lists.
        skyRate = CloudSpec.LIST_SKY_RATE,
        primary = primary,
        notice = if (actions.done) null else runner.problem?.let { CloudNotice(it, closeNotice) } ?: status?.let {
            val message = if (it == R.string.cloud_onboarding_card_unavailable && !actions.skippable) R.string.cloud_onboarding_card_failed else it
            CloudNotice(stringResource(message), closeNotice, if (it == R.string.cloud_onboarding_card_waiting) ToastTone.Notice else ToastTone.Warning)
        },
        // The whole step scrolls, the mirror ball, title and words with the perks (Kirill, 2026-12-15).
        scrollsHeader = true,
    ) {
        if (host?.promotionRead != false) PerkList(creditPerks(host?.promotion))
    }
}

/** One thing credit buys, in the app's own words: its emoji, title and detail. */
private class CreditPerk(val emoji: String, @StringRes val title: Int, @StringRes val detail: Int)

/** What credit buys, the same on every server: static on the client, never read from a promotion (Kirill, 2026-12-16). */
private val CREDIT_PERKS = listOf(
    CreditPerk("🤖", R.string.cloud_onboarding_perk_ai_title, R.string.cloud_onboarding_perk_ai_detail),
    CreditPerk("🎨", R.string.cloud_onboarding_perk_images_title, R.string.cloud_onboarding_perk_images_detail),
    CreditPerk("🎬", R.string.cloud_onboarding_perk_video_title, R.string.cloud_onboarding_perk_video_detail),
    CreditPerk("🌐", R.string.cloud_onboarding_perk_browsers_title, R.string.cloud_onboarding_perk_browsers_detail),
    CreditPerk("📦", R.string.cloud_onboarding_perk_sandboxes_title, R.string.cloud_onboarding_perk_sandboxes_detail),
    CreditPerk("🎙️", R.string.cloud_onboarding_perk_voice_title, R.string.cloud_onboarding_perk_voice_detail),
)

/** What credit buys: the card bonus's perks, in the server's words, where it gives any; else the app's own ([CREDIT_PERKS]). */
@Composable
private fun creditPerks(promotion: Promotion?): List<Promotion.Perk> =
    promotion?.perks?.takeIf { it.isNotEmpty() } ?: CREDIT_PERKS.map { Promotion.Perk(it.emoji, stringResource(it.title), stringResource(it.detail)) }

/** What credit buys ([creditPerks]), one card of rows on the gradient: each its emoji, then its title over its detail. */
@Composable
private fun PerkList(perks: List<Promotion.Perk>) {
    val dark = HappyTheme.colors.dark
    val ink = if (dark) StartSpec.darkText else StartSpec.lightText
    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(CardBonusSpec.radius))
            .background(HappyTheme.colors.surface.copy(alpha = CloudSpec.SURFACE_ALPHA))
            .padding(vertical = CardBonusSpec.listPadding)
            .testTag(OnboardingStepTags.PERKS),
    ) {
        perks.forEachIndexed { index, perk ->
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = CardBonusSpec.rowPadding).testTag(OnboardingStepTags.perk(index)),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.size(CardBonusSpec.emoji), contentAlignment = Alignment.Center) {
                    // Spoken as part of the row's words, never on its own.
                    Text(perk.emoji, style = happyTextStyle(fontSize = 26, lineHeight = 32), modifier = Modifier.clearAndSetSemantics {})
                }
                Spacer(Modifier.width(14.dp))
                Column(Modifier.weight(1f)) {
                    Text(perk.title, style = happyTextStyle(fontSize = 16, lineHeight = 21, weight = FontWeight.SemiBold), color = ink)
                    if (perk.detail.isNotEmpty()) {
                        Text(perk.detail, style = happyTextStyle(fontSize = 14, lineHeight = 19), color = ink.copy(alpha = StartSpec.SECONDARY_ALPHA))
                    }
                }
            }
        }
    }
}

/** The card bonus's perk list: a card as wide as the column, rows of a 40 emoji and two lines. */
private object CardBonusSpec {
    val radius = 20.dp
    val listPadding = 6.dp
    val rowPadding = 10.dp
    val emoji = 40.dp
}

/** The payment gate's top-up: Stripe's page paying an amount, and the sync on the way back. */
class CreditHost(
    /** The card bonus, for what the credit buys ([CardHost.promotion]). */
    val promotion: Promotion? = null,
    /** As [CardHost.promotionRead]. */
    val promotionRead: Boolean = true,
    /**
     * Stripe's page paying [amount]; null once that top-up was paid or ended, when only the sync is left.
     * [com.slopus.happy.agent.PaymentsUnavailable] where the server takes no payments now.
     */
    val start: suspend (amount: Money) -> String?,
    /** Opens Stripe's page outside the app, in a Custom Tab. */
    val open: (url: String) -> Unit,
    /** Has the server read the top-up from Stripe, then reads onboarding again. */
    val sync: suspend () -> Unit,
    /** Add $10, as `control_used` names it. */
    val control: com.slopus.happy.analytics.Control = com.slopus.happy.analytics.Control.GatePaymentBuy,
    /** In place of the step's own words under its title: what came of a payment ([TopUpPage]). */
    val body: String? = null,
    /** Paid on Stripe's page and not confirmed yet: no second payment is offered, only Check again. */
    val pending: Boolean = false,
    /** Whether what credit buys is listed under the amounts; not for a team that has used some ([TopUpPage]). */
    val perks: Boolean = true,
)

/**
 * The payment gate, Add credit, for an owner (Steve, 2026-12-16): the card
 * step's look ([CardStep]: the 🪩 mirror ball, Skip in the bar
 * while optional), saying the credit pays for Happy Inference, with the
 * gate's amounts to choose from ($10 first, [AmountChoice]), what credit
 * buys under them ([PerkList], Kirill 2026-12-16), and Add $10
 * opening Stripe's page that pays it in a Custom Tab. Coming back has the
 * server read Stripe ([CreditHost.sync]), and once the team holds credit
 * the walk moves on by itself. If the server cannot take a required
 * top-up, the person can retry, not skip. A conversation out of credit
 * shows it too ([TopUpPage]).
 */
@Composable
internal fun CreditStep(payment: OnboardingGate.Kind.Payment, actions: OnboardingActions, gateId: String) {
    val host = actions.credit
    val runner = rememberRunner()
    StepBarAction(skipAction(actions, runner, gateId))
    var chosen by rememberSaveable { mutableStateOf(payment.initial) }
    var away by rememberSaveable { mutableStateOf(false) }
    var unavailable by rememberSaveable { mutableStateOf(host == null) }
    var status by rememberSaveable { mutableStateOf(if (host == null) R.string.cloud_onboarding_credit_unavailable else null) }
    val failed = stringResource(R.string.cloud_onboarding_credit_failed)
    val checkFailed = com.slopus.happy.ui.connection.networkProblem(R.string.cloud_onboarding_couldnt_check)
    LaunchedEffect(actions.done) { if (actions.done) actions.leave() }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
        if (!away || host == null) return@LifecycleEventEffect
        // Back from Stripe: its page can be opened again, or the step skipped, while the server is asked.
        away = false
        status = null
        runner.behind(checkFailed) { host.sync() }
    }
    val add = {
        if (host == null) {
            unavailable = true
            runner.problem = null
            status = R.string.cloud_onboarding_credit_unavailable
        } else {
            runner.run(0, failed) {
                status = null
                try {
                    val url = host.start(Money(chosen, payment.currency))
                    unavailable = false
                    if (url == null) {
                        // Paid already: nothing to open, only the server to ask.
                        host.sync()
                    } else {
                        host.open(url)
                        away = true
                        status = R.string.cloud_onboarding_credit_waiting
                    }
                } catch (_: PaymentsUnavailable) {
                    unavailable = true
                    status = R.string.cloud_onboarding_credit_unavailable
                }
            }
        }
    }
    val amount = Money(chosen, payment.currency).short()
    val pending = host?.pending == true
    val primary = when {
        actions.done -> continueAction(actions)
        pending -> CloudAction(
            stringResource(R.string.cloud_onboarding_check_again), { runner.run(0, checkFailed) { host.sync() } },
            enabled = runner.running == null, loading = runner.running == 0, control = com.slopus.happy.analytics.Control.Refresh,
        )
        unavailable -> CloudAction(stringResource(R.string.cloud_onboarding_try_again), add, enabled = runner.running == null, loading = runner.running == 0, control = com.slopus.happy.analytics.Control.Retry)
        else -> CloudAction(stringResource(R.string.cloud_onboarding_add_credit, amount), add, enabled = runner.running == null, loading = runner.running == 0, control = host?.control)
    }
    val closeNotice = { runner.problem = null; status = null }
    CloudFrame(
        pinActions = true,
        raised = true,
        title = stringResource(R.string.cloud_onboarding_credit_title),
        onBack = null,
        body = host?.body ?: stringResource(if (payment.requiredForInference) R.string.cloud_onboarding_credit_body_required else R.string.cloud_onboarding_credit_body),
        art = StateArt.MirrorBall.raw,
        skyRate = CloudSpec.LIST_SKY_RATE,
        primary = primary,
        notice = if (actions.done) null else runner.problem?.let { CloudNotice(it, closeNotice) } ?: status?.let {
            val message = if (it == R.string.cloud_onboarding_credit_unavailable && !actions.skippable) R.string.cloud_onboarding_credit_unavailable_later else it
            CloudNotice(stringResource(message), closeNotice, if (it == R.string.cloud_onboarding_credit_waiting) ToastTone.Notice else ToastTone.Warning)
        },
        scrollsHeader = true,
    ) {
        AmountChoice(
            amounts = payment.amounts.map { Money(it, payment.currency) },
            chosen = chosen,
            enabled = runner.running == null && !away && !pending && !actions.done,
            onChoose = { chosen = it },
        )
        // What the credit buys, as the card step lists it.
        if (host?.perks != false && host?.promotionRead != false) PerkList(creditPerks(host?.promotion))
    }
}

/**
 * The top-up's amounts, one pill each in a row across the column, 12
 * apart: the theme's surface on the gradient, the chosen one filled as the
 * primary button is ([RoundButtonFill]). iOS's OnboardingAmountsLayout.
 */
@Composable
private fun AmountChoice(amounts: List<Money>, chosen: Long, enabled: Boolean, onChoose: (Long) -> Unit) {
    val colors = HappyTheme.colors
    val fill = com.slopus.happy.ui.components.RoundButtonFill.of(colors)
    val ink = if (colors.dark) StartSpec.darkText else StartSpec.lightText
    Row(
        Modifier.fillMaxWidth().testTag(OnboardingStepTags.AMOUNTS),
        horizontalArrangement = Arrangement.spacedBy(AmountSpec.gap),
    ) {
        amounts.forEach { money ->
            val selected = money.minor == chosen
            Box(
                Modifier
                    .weight(1f)
                    .height(AmountSpec.height)
                    .clip(RoundedCornerShape(AmountSpec.radius))
                    .background(if (selected) fill.background else colors.surface.copy(alpha = CloudSpec.SURFACE_ALPHA))
                    .selectable(selected = selected, enabled = enabled, role = Role.RadioButton) { onChoose(money.minor) }
                    .testTag(OnboardingStepTags.amount(money.minor)),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    money.short(),
                    style = happyTextStyle(fontSize = 20, lineHeight = 24, weight = FontWeight.SemiBold),
                    color = if (selected) fill.text else ink,
                    maxLines = 1,
                )
            }
        }
    }
}

/** The top-up's amount pills: iOS's OnboardingAmountsLayout.Metrics. */
internal object AmountSpec {
    val height = 56.dp
    val gap = 12.dp
    val radius = 18.dp
}

/**
 * The Chief of Staff's intro, the walk's last page for everyone once
 * onboarding is finished ([com.slopus.happy.onboarding.Screen.Intro]).
 */
class ChiefIntro(
    /** Sends its first prompt, then the walk lands in its conversation. */
    val start: suspend () -> Unit,
    /** Its name as the server calls it ([com.slopus.happy.agent.AgentSession.chiefOfStaffName]); null for the generic words. */
    val name: String? = null,
)

/**
 * Its own default avatar, animated once ([ChiefOfStaffAvatar]; never a server
 * picture or a placeholder, Steve), in the scene's place ([CloudSpec.raisedArt]), "Meet" and its name,
 * one subtitle line, then three short points, each a glyph and a line, in
 * a compact block left-aligned under it (the same on every app), and one
 * action: Start, spinning while the first prompt goes. A failure, or no
 * answer within [ChiefIntroSpec.START_LIMIT_MILLIS], stops the spinner
 * and says so under the points, for another press.
 */
@Composable
internal fun ChiefIntroStep(intro: ChiefIntro) {
    val runner = rememberRunner()
    val chief = intro.name ?: stringResource(R.string.conversation_chief_of_staff)
    val failed = stringResource(R.string.cloud_onboarding_chief_failed, chief)
    val ink = if (HappyTheme.colors.dark) StartSpec.darkText else StartSpec.lightText
    CloudFrame(
        pinActions = true,
        raised = true,
        // Steve, 2026-12-21: onboarding uses the Chief of Staff's name (the generic words until known).
        title = stringResource(R.string.cloud_onboarding_chief_title, chief),
        onBack = null,
        body = stringResource(R.string.cloud_onboarding_chief_subtitle),
        bodyMinLines = 1,
        top = { ChiefOfStaffAvatar(CloudSpec.raisedArt, ChiefIntroSpec.radius) },
        primary = CloudAction(
            stringResource(R.string.cloud_onboarding_chief_start),
            {
                runner.run(0, failed) {
                    // A start that never answers fails like one refused: the spinner stops and Start is offered again.
                    kotlinx.coroutines.withTimeoutOrNull(ChiefIntroSpec.START_LIMIT_MILLIS) { intro.start() }
                        ?: throw IllegalStateException("chief start timed out")
                }
            },
            enabled = runner.running == null,
            loading = runner.running == 0,
            control = com.slopus.happy.analytics.Control.Continue,
        ),
    ) {
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
            Column(verticalArrangement = Arrangement.spacedBy(ChiefIntroSpec.pointGap)) {
                CHIEF_POINTS.forEach { (glyph, words) ->
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(ChiefIntroSpec.pointIconGap)) {
                        Icon(glyph, ChiefIntroSpec.pointIcon, ink.copy(alpha = StartSpec.SECONDARY_ALPHA))
                        Text(stringResource(words), style = happyTextStyle(fontSize = 16, lineHeight = 22), color = ink)
                    }
                }
            }
        }
        Problem(runner.problem)
    }
}

/** What the Chief of Staff does, in the order every app has them. */
private val CHIEF_POINTS = listOf(
    Ionicon.PersonCircleOutline to R.string.cloud_onboarding_chief_point_knows,
    Ionicon.ConstructOutline to R.string.cloud_onboarding_chief_point_sets_up,
    Ionicon.GitNetworkOutline to R.string.cloud_onboarding_chief_point_hands_off,
)

internal object ChiefIntroSpec {
    /** The avatar's corners: home's rounded square (its row's ratio, 8 on 30) at the scene's size, still and video alike. */
    val radius = CloudSpec.raisedArt * (com.slopus.happy.ui.connection.AgentHomeSpec.tileRadius / com.slopus.happy.ui.connection.AgentHomeSpec.mark)
    val pointIcon = 22.dp
    val pointIconGap = 12.dp
    val pointGap = 14.dp
    /** How long Start spins before it gives up and says so. */
    const val START_LIMIT_MILLIS = 20_000L
}

/** A provider on the inference gate as `provider_kind`. */
internal fun inferenceKind(provider: AiProvider): com.slopus.happy.analytics.ProviderKind = when (provider) {
    AiProvider.ChatGpt -> com.slopus.happy.analytics.ProviderKind.OpenAi
    AiProvider.Claude -> com.slopus.happy.analytics.ProviderKind.Claude
    AiProvider.Xai -> com.slopus.happy.analytics.ProviderKind.Grok
    AiProvider.Bedrock -> com.slopus.happy.analytics.ProviderKind.Bedrock
    AiProvider.Custom -> com.slopus.happy.analytics.ProviderKind.Other
}
