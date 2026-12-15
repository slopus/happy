package com.slopus.happy.ui.gates

import android.text.InputType
import android.view.inputmethod.EditorInfo
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.InterceptPlatformTextInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.PlatformTextInputMethodRequest
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.slopus.happy.R
import com.slopus.happy.agent.CloudProvidersSource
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
import com.slopus.happy.ui.components.StateArt
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.connection.CloudAction
import com.slopus.happy.ui.connection.CloudField
import com.slopus.happy.ui.connection.CloudFrame
import com.slopus.happy.ui.connection.CloudSpec
import com.slopus.happy.ui.connection.NotePill
import com.slopus.happy.ui.plugins.PluginMark
import com.slopus.happy.ui.start.StartSpec
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

object OnboardingStepTags {
    const val INVITE_EMAIL = "cloudOnboarding.inviteEmail"
    const val MORE = "cloudOnboarding.morePlugins"
    /** The AI step's Set up AI on your computer. */
    const val ON_COMPUTER = "cloudOnboarding.onComputer"
    /** The card step's note while Stripe's page is open. */
    const val CARD_WAITING = "cloudOnboarding.cardWaiting"
    /** The card bonus's perk list, and each of its rows. */
    const val PERKS = "cloudOnboarding.perks"
    fun perk(index: Int) = "cloudOnboarding.perk.$index"
    fun plugin(id: String) = "cloudOnboarding.plugin.$id"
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
}

@Composable
internal fun Problem(text: String?) {
    text?.let { Box(Modifier.testTag(CloudOnboardingTags.PROBLEM)) { NotePill(it, HappyTheme.colors.textDestructive) } }
}

/** Skip for now, on an optional step still open; the step goes once skipped. */
@Composable
private fun skipAction(actions: OnboardingActions, runner: Runner, gateId: String?): CloudAction? {
    if (!actions.skippable || actions.done || gateId == null) return null
    val failed = stringResource(R.string.cloud_onboarding_couldnt_skip)
    return CloudAction(stringResource(R.string.cloud_onboarding_skip), { runner.run(1, failed) { actions.skip(gateId) } }, enabled = runner.running == null)
}

/**
 * The inference gate, desktop's AI step: the providers the server offers on
 * the page under the llama ([AiProviderRows]), each with how many of its
 * accounts are connected; a row or its Add another opens that provider's
 * sheet ([AiProviderSheet]), never the chooser. Its one action is always in
 * the same place (iOS's, Steve 2026-12-14): Skip, a ghost pill, while the
 * gate is optional and nothing is connected; Continue once an account is
 * connected or the server says the gate is done. A required gate's
 * Continue waits, off, for a connection, since the server takes no skip
 * there. After a connection the step stays for more accounts until
 * Continue. Until then, Set up AI on your computer (also after a sign-in
 * cancelled or failed in a sheet) hands the rest of setup to the computer
 * ([OnboardingActions.onComputer]). The gradient moves at
 * [CloudSpec.LIST_SKY_RATE] under the rows.
 */
@Composable
internal fun InferenceStep(gate: OnboardingGate, actions: OnboardingActions, server: String) {
    val host = actions.inference
    val runner = rememberRunner()
    val capabilities = host?.capabilities?.collectAsStateWithLifecycle()?.value
    val state = host?.providers?.collectAsStateWithLifecycle()?.value
    val custom = host?.customCount?.collectAsStateWithLifecycle()?.value ?: 0
    val connections = (state as? CloudProvidersSource.State.Loaded)?.connections.orEmpty()
    val providers = if (host == null) emptyList() else aiProviders(capabilities, host.team)
    val accounts = { provider: AiProvider -> aiAccounts(provider, connections, custom) }
    val connected = !gate.blocking && providers.any { accounts(it) > 0 }
    var open by rememberSaveable { mutableStateOf<String?>(null) }
    val skip = skipAction(actions, runner, gate.id)
    // A listed provider may still leave the server’s required inference gate blocking.
    val computer = actions.onComputer?.takeUnless { connected || actions.done }?.let {
        CloudAction(stringResource(R.string.cloud_onboarding_set_up_ai_on_computer), it, enabled = runner.running == null, tag = OnboardingStepTags.ON_COMPUTER)
    }
    // Nothing connected on a gate that can be skipped: the action is Skip.
    val skips = skip?.takeUnless { connected }
    CloudFrame(
        pinActions = true,
        raised = true,
        title = stringResource(R.string.cloud_onboarding_inference_title),
        onBack = null,
        closeAction = exitAction(actions),
        body = stringResource(R.string.cloud_onboarding_inference_body),
        art = R.raw.state_llama,
        primary = if (skips != null) {
            CloudAction(stringResource(R.string.cloud_onboarding_skip_action), skips.onClick, enabled = skips.enabled, loading = runner.running == 1, ghost = true)
        } else {
            CloudAction(stringResource(R.string.common_continue), actions.leave, enabled = (connected || actions.done) && runner.running == null)
        },
        secondary = computer,
        skyRate = CloudSpec.LIST_SKY_RATE,
    ) {
        when {
            // The server put this step in front of the person ([OnboardingGate.canComplete]): they may connect one.
            capabilities == null -> CircularProgressIndicator(color = if (HappyTheme.colors.dark) StartSpec.darkText else StartSpec.lightText, strokeWidth = 2.5.dp, modifier = Modifier.padding(8.dp))
            else -> AiProviderRows(providers, accounts, onOpen = { open = it.name })
        }
        Problem(runner.problem)
    }
    val shown = open?.let { name -> AiProvider.entries.firstOrNull { it.name == name } }
    if (shown != null && host != null) AiProviderSheet(shown, host, server, onDismiss = { open = null })
}

/**
 * Continue on your computer, titled Set up your desktop while optional (AI
 * already linked; Steve), the phone's own last step ([OnboardingGate.Kind.ContinueOnComputer]): the install
 * screen's numbered steps (download Happy from happy.engineering, follow
 * setup to its QR code) and a third, tap Scan QR code, under the TV. Scan
 * QR code reads the computer's sign-in code and signs it in to this server
 * ([OnboardingActions.signInComputer]); any other code says what to scan.
 * Skip for now, a ghost pill under Scan QR code as Invite your team's, only
 * while an AI provider is linked: without one, the computer is the way on,
 * and AI is set up there.
 */
@Composable
internal fun ContinueOnComputerStep(gate: OnboardingGate, server: String, actions: OnboardingActions) {
    val runner = rememberRunner()
    val scanner = com.slopus.happy.ui.connect.rememberQrScanner()
    val uriHandler = androidx.compose.ui.platform.LocalUriHandler.current
    val linked = (gate.kind as? OnboardingGate.Kind.ContinueOnComputer)?.aiLinked ?: true
    val notCode = stringResource(R.string.computer_step_not_code)
    val noCamera = stringResource(R.string.scan_no_camera)
    val unavailable = stringResource(R.string.scan_unavailable)
    val skip = skipAction(actions, runner, gate.id)
    val scan = CloudAction(
        stringResource(R.string.onboarding_scan_button),
        {
            runner.run(0, unavailable) {
                when (val result = scanner.scan(com.slopus.happy.ui.connect.ScanRequest())) {
                    is com.slopus.happy.ui.connect.ScanResult.Scanned -> {
                        val text = result.value.trim()
                        if (text.startsWith(com.slopus.happy.connection.ComputerCode.PREFIX)) {
                            actions.signInComputer?.invoke(com.slopus.happy.connection.ComputerCode.parse(text))
                        } else {
                            runner.problem = notCode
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
    )
    // Signed in from here already (a return after the computer was left to finish): Continue, and the code again if need be.
    val done = actions.done
    CloudFrame(
        pinActions = true,
        raised = true,
        title = stringResource(if (linked) R.string.computer_step_title_optional else R.string.computer_step_title),
        onBack = null,
        closeAction = exitAction(actions),
        body = stringResource(if (linked) R.string.computer_step_body else R.string.computer_step_body_ai, server),
        art = R.raw.state_tv,
        primary = if (done) continueAction(actions) else scan,
        secondary = if (done) scan else skip?.takeIf { linked },
        ghostSecondary = true,
    ) {
        com.slopus.happy.ui.start.InstallSteps(
            if (HappyTheme.colors.dark) StartSpec.darkText else StartSpec.lightText,
            (if (HappyTheme.colors.dark) StartSpec.darkText else StartSpec.lightText).copy(alpha = StartSpec.SECONDARY_ALPHA),
            onOpenSite = { uriHandler.openUri(com.slopus.happy.ui.onboarding.DESKTOP_URL) },
            third = stringResource(R.string.computer_step_scan),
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

private const val GITHUB = "github"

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

/** The groups the other tools are shown in, broader than desktop's jobs so each fills its pill, with the plugins each lists in order. */
private val TOOL_JOBS: List<Pair<Int, List<String>>> = listOf(
    R.string.cloud_onboarding_tools_ship to listOf("vercel", "cloudflare", "kubernetes", "grafana"),
    R.string.cloud_onboarding_tools_apps to listOf("app_store", "google_play", "revenuecat", "stripe"),
)

/** What "And many more" shows first, of the tools no group claims; any other follows in the catalog's order. */
private val MORE_FIRST = listOf("browser_use", "browserbase", "firecrawl", "google_search_console", "mcp")

/** At most this many logos a section, one line of them; Plugins lists every one. */
private const val TOOLS_PER_SECTION = 4

/** One group of the other tools: its name (null: "And many more") and the tools it shows. */
internal data class ToolSection(val title: Int?, val plugins: List<Plugin>)

/**
 * The other tools the team can connect, by group, then those no group
 * claims as "And many more"; never a feature plugin or one of
 * [pluginRows]. Each section shows at most [TOOLS_PER_SECTION].
 */
internal fun toolSections(gate: OnboardingGate.Kind.Plugins, state: PluginsState): List<ToolSection> {
    val shown = pluginRows(gate, state).map { it.id }.toSet()
    val offered = (state as? PluginsState.Loaded)?.snapshot?.plugins.orEmpty().filter { !it.feature && it.id !in shown }
    val claimed = TOOL_JOBS.flatMap { it.second }.toSet()
    val rest = offered.filter { it.id !in claimed }.sortedBy { MORE_FIRST.indexOf(it.id).let { i -> if (i == -1) MORE_FIRST.size else i } }
    val sections = TOOL_JOBS.map { (title, ids) -> ToolSection(title, ids.mapNotNull { id -> offered.firstOrNull { it.id == id } }) } +
        ToolSection(null, rest)
    return sections.filter { it.plugins.isNotEmpty() }.map { it.copy(plugins = it.plugins.take(TOOLS_PER_SECTION)) }
}

/**
 * The plugins gate on a phone: GitHub at the top, then any plugin the
 * server needs, each a card with its logo and Set up (straight to its
 * sign-in where it has one on the web) or Connected. The other tools
 * follow by job, a few to a section: best left to the Chief of Staff, but
 * any can be tapped into. Read again on coming back. Continue, once
 * nothing needed is left, moves on: skipping the gate while it is optional
 * and still open.
 */
@Composable
internal fun PluginsStep(plugins: OnboardingGate.Kind.Plugins, actions: OnboardingActions, gateId: String = "plugins") {
    val host = actions.plugins
    val state = host?.state?.collectAsStateWithLifecycle()?.value ?: PluginsState.Loading
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { host?.refresh?.invoke() }
    val runner = rememberRunner()
    val rows = pluginRows(plugins, state)
    val sections = toolSections(plugins, state)
    val github = rows.any { it.id == GITHUB }
    val skip = skipAction(actions, runner, gateId)
    CloudFrame(
        pinActions = true,
        raised = true,
        title = stringResource(R.string.cloud_onboarding_plugins_title),
        onBack = null,
        closeAction = exitAction(actions),
        body = stringResource(if (github) R.string.cloud_onboarding_plugins_body_github else R.string.cloud_onboarding_plugins_body),
        art = R.raw.state_wand,
        scrollsHeader = true,
        skyRate = CloudSpec.LIST_SKY_RATE,
        primary = when {
            state == PluginsState.Failed -> CloudAction(stringResource(R.string.cloud_onboarding_try_again), { host?.refresh?.invoke() })
            actions.done -> continueAction(actions)
            // Continue past it while optional: the rest is for the Chief of Staff, or Plugins, later.
            skip != null && rows.all { !it.required || it.active } -> CloudAction(stringResource(R.string.common_continue), skip.onClick, enabled = skip.enabled)
            else -> null
        },
    ) {
        if (state == PluginsState.Loading && rows.isEmpty()) {
            val text = if (HappyTheme.colors.dark) StartSpec.darkText else StartSpec.lightText
            CircularProgressIndicator(color = text, strokeWidth = 2.5.dp, modifier = Modifier.padding(8.dp))
        }
        Column(verticalArrangement = Arrangement.spacedBy(CloudSpec.rowGap)) {
            for (row in rows) PluginGateRow(row, onOpen = { host?.open?.invoke(row.key) })
        }
        if (sections.isNotEmpty()) MoreTools(sections, onOpen = { host?.open?.invoke(it.key) })
        if (state == PluginsState.Failed) Problem(stringResource(R.string.cloud_onboarding_plugins_failed))
        Problem(runner.problem)
    }
}

/** The plugins gate's measures: the GitHub card's, iOS's CloudServerRow, and the tool tiles'. */
private object ToolsSpec {
    val rowPicture = 56.dp
    val rowPictureRadius = 14.dp
    val mark = 52.dp
    val markRadius = 13.dp
    val pillPadding = 8.dp
    /** A logo's faint edge, so a white one stands apart from the white pill. */
    const val EDGE_ALPHA = 0.1f
}

/** A plugin's logo with a faint edge, so a light logo reads on a light pill. */
@Composable
private fun EdgedMark(image: PluginImage?, size: Dp, radius: Dp) {
    Box(Modifier.size(size).border(1.dp, HappyTheme.colors.text.copy(alpha = ToolsSpec.EDGE_ALPHA), RoundedCornerShape(radius))) {
        PluginMark(image, size, radius)
    }
}

/**
 * The other tools by group: a line saying the Chief of Staff is best at
 * setting them up, then each group's name over a pill as wide as the
 * GitHub card, its tools spread across it, each a logo over its name that
 * opens it as Set up does.
 */
@Composable
private fun MoreTools(sections: List<ToolSection>, onOpen: (Plugin) -> Unit) {
    val colors = HappyTheme.colors
    Column(Modifier.fillMaxWidth().padding(top = 12.dp).testTag(OnboardingStepTags.MORE), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Text(
            stringResource(R.string.cloud_onboarding_plugins_more),
            style = happyTextStyle(fontSize = 15, lineHeight = 21),
            color = colors.textSecondary,
            textAlign = TextAlign.Center,
            modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp),
        )
        for (section in sections) {
            Column(Modifier.fillMaxWidth()) {
                Text(
                    stringResource(section.title ?: R.string.cloud_onboarding_tools_more),
                    style = happyTextStyle(fontSize = 13, lineHeight = 18, weight = FontWeight.SemiBold),
                    color = colors.textSecondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.padding(start = CloudSpec.rowPadding, bottom = 6.dp),
                )
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(CloudSpec.rowRadius))
                        .background(colors.surface.copy(alpha = CloudSpec.SURFACE_ALPHA))
                        .padding(ToolsSpec.pillPadding),
                ) {
                    for (plugin in section.plugins) ToolTile(plugin, Modifier.weight(1f), onOpen = { onOpen(plugin) })
                }
            }
        }
    }
}

@Composable
private fun ToolTile(plugin: Plugin, modifier: Modifier, onOpen: () -> Unit) {
    Column(
        modifier
            .clip(RoundedCornerShape(14.dp))
            .clickable(role = Role.Button, onClick = onOpen)
            .padding(vertical = 8.dp, horizontal = 4.dp)
            .testTag(OnboardingStepTags.plugin(plugin.id)),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        EdgedMark(plugin.image, ToolsSpec.mark, ToolsSpec.markRadius)
        Text(
            plugin.name,
            style = happyTextStyle(fontSize = 12, lineHeight = 16),
            color = HappyTheme.colors.text,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/** A plugin to set up here, iOS's card: its logo, its name over what it does, then Set up or Connected. */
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
        EdgedMark(row.image, ToolsSpec.rowPicture, ToolsSpec.rowPictureRadius)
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
 * gate, but the step stays for more until Continue. Skip for now, a ghost
 * pill under Send invite, while optional and nothing is sent. Send invite is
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
        unsupported -> actions.web?.let { url -> CloudAction(stringResource(R.string.cloud_onboarding_open_web), { openUrl(context, url) }) }
        linksOnly && sent.isEmpty() && !actions.done -> CloudAction(stringResource(R.string.cloud_onboarding_share_invite_link), { send(null) }, enabled = runner.running == null, loading = runner.running == 0)
        linksOnly || (address.isEmpty() && (sent.isNotEmpty() || actions.done)) -> CloudAction(stringResource(R.string.common_continue), actions.leave, enabled = runner.running == null)
        else -> CloudAction(
            stringResource(R.string.cloud_onboarding_send_invite),
            ::invite,
            enabled = runner.running == null,
            loading = runner.running == 0,
        )
    }
    CloudFrame(
        pinActions = true,
        raised = true,
        title = stringResource(R.string.cloud_onboarding_teammates_title),
        onBack = null,
        closeAction = exitAction(actions),
        body = stringResource(R.string.cloud_onboarding_teammates_body, server),
        art = R.raw.state_open_hands,
        primary = primary,
        secondary = skipAction(actions, runner, gateId.takeIf { sent.isEmpty() }),
        ghostSecondary = true,
    ) {
        if (!linksOnly && !unsupported) Box(Modifier.shake(shake)) {
            NoSuggestions {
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

/** The mobileApp gate's push: asking Android, then registering this phone on the server. */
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
 * The mobileApp gate, on the phone: the app is here already, so what the
 * server waits for is this phone's push registration. Turn on
 * notifications asks Android, then registers, and the server says the
 * gate is done. Turned off for Happy, it opens the settings, and coming
 * back registers quietly; a build without push offers Google Play's.
 * Once the server says the gate is done, Continue. Skip for now while
 * optional. A phone whose permission is already decided never shows it
 * unless it holds the person ([com.slopus.happy.onboarding.withNotificationsDecided]).
 */
@Composable
internal fun NotificationsStep(actions: OnboardingActions, gateId: String = "mobileApp") {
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
        )
        PushOutcome.Denied -> CloudAction(stringResource(R.string.cloud_onboarding_open_settings), { host?.openSettings?.invoke() })
        PushOutcome.Unsupported -> CloudAction(stringResource(R.string.cloud_onboarding_update_action), { host?.store?.invoke() })
    }
    CloudFrame(
        pinActions = true,
        raised = true,
        title = stringResource(R.string.cloud_onboarding_notifications_title),
        onBack = null,
        closeAction = exitAction(actions),
        body = stringResource(R.string.cloud_onboarding_notifications_body),
        art = R.raw.state_owl,
        primary = primary,
        secondary = skipAction(actions, runner, gateId),
    ) {
        note?.let { NotePill(it, null) }
        Problem(runner.problem)
    }
}

/** The paymentMethod gate's card: the server's promotion for it, and Stripe's setup page. */
class CardHost(
    /** The card bonus ([Promotion.CARD_BONUS]); null while it is read, and where there is none. */
    val promotion: Promotion?,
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
 * With the card bonus available it is a page that sells it (Steve,
 * 2026-12-15): the 🪩 mirror ball, the promotion's headline as the title,
 * what the credit gives as the body (from its reward), and its perks as a
 * list ([PerkList]) between them and Add card. Without one it is the calm
 * step: Add a card and why. Either way Skip for now is the bar's, as iOS's.
 * A server that takes no card now says so and leaves Skip for now.
 */
@Composable
internal fun CardStep(actions: OnboardingActions, gateId: String = "paymentMethod") {
    val host = actions.card
    val runner = rememberRunner()
    // Stripe's page is open in the browser.
    var away by rememberSaveable { mutableStateOf(false) }
    var unavailable by rememberSaveable { mutableStateOf(host == null) }
    val failed = stringResource(R.string.cloud_onboarding_card_failed)
    val checkFailed = stringResource(R.string.cloud_onboarding_couldnt_check)
    LaunchedEffect(actions.done) { if (actions.done) actions.leave() }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
        if (!away || host == null) return@LifecycleEventEffect
        runner.run(0, checkFailed) {
            try {
                host.sync()
            } finally {
                away = false
            }
        }
    }
    val add = {
        if (host == null) {
            unavailable = true
        } else {
            runner.run(0, failed) {
                try {
                    host.open(host.start())
                    unavailable = false
                    away = true
                } catch (_: PaymentsUnavailable) {
                    unavailable = true
                }
            }
        }
    }
    val primary = when {
        actions.done -> continueAction(actions)
        unavailable -> CloudAction(stringResource(R.string.cloud_onboarding_try_again), add, enabled = runner.running == null, loading = runner.running == 0)
        else -> CloudAction(stringResource(R.string.cloud_onboarding_add_card), add, enabled = runner.running == null, loading = runner.running == 0)
    }
    val offer = host?.promotion?.takeIf { it.status == Promotion.Status.Available }
    val title = stringResource(R.string.cloud_onboarding_card_title)
    CloudFrame(
        pinActions = true,
        raised = true,
        title = offer?.headline?.ifBlank { null } ?: title,
        onBack = null,
        closeAction = exitAction(actions),
        barAction = skipAction(actions, runner, gateId),
        body = if (offer != null) {
            val reward = offer.reward
            pluralResource(R.plurals.cloud_onboarding_card_body_bonus, reward.expiresInDays, reward.credit.short(), reward.expiresInDays)
        } else {
            stringResource(R.string.cloud_onboarding_card_body)
        },
        art = StateArt.MirrorBall.raw,
        primary = primary,
    ) {
        when {
            unavailable -> NotePill(stringResource(R.string.cloud_onboarding_card_unavailable), null)
            away && !actions.done -> Box(Modifier.testTag(OnboardingStepTags.CARD_WAITING)) { NotePill(stringResource(R.string.cloud_onboarding_card_waiting), null) }
        }
        Problem(runner.problem)
        if (offer != null && offer.perks.isNotEmpty()) PerkList(offer.perks)
    }
}

/** The card bonus's perks, one card of rows on the gradient: each its emoji, then its title over its detail, in the server's words. */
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
