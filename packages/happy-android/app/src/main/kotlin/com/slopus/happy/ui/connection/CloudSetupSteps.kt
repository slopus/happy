package com.slopus.happy.ui.connection

import android.widget.Toast
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.AndroidLoopbackCallbacks
import com.slopus.happy.agent.CloudDestination
import com.slopus.happy.agent.CloudProviders
import com.slopus.happy.agent.CloudProvidersSource
import com.slopus.happy.agent.CloudSignInRun
import com.slopus.happy.agent.Permission
import com.slopus.happy.connection.ChatLook
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.onboarding.CloudOnboarding
import com.slopus.happy.onboarding.OnboardingApi
import com.slopus.happy.onboarding.OnboardingGate
import com.slopus.happy.onboarding.TeamInvites
import com.slopus.happy.plugins.ClusterPlugins
import com.slopus.happy.plugins.InstallationStatus
import com.slopus.happy.plugins.PluginAuthMethod
import com.slopus.happy.plugins.PluginsSource
import com.slopus.happy.plugins.PluginsState
import com.slopus.happy.ui.browser.openCustomTab
import com.slopus.happy.ui.connect.ConnectKind
import com.slopus.happy.ui.connect.ScanRequest
import com.slopus.happy.ui.connect.ScanResult
import com.slopus.happy.ui.connect.ScanRoute
import com.slopus.happy.ui.connect.rememberQrScanner
import com.slopus.happy.ui.gates.AiProvider
import com.slopus.happy.ui.gates.AiProviderRows
import com.slopus.happy.ui.gates.AiProviderSheet
import com.slopus.happy.ui.gates.InferenceHost
import com.slopus.happy.ui.gates.aiAccounts
import com.slopus.happy.ui.gates.aiProviders
import com.slopus.happy.ui.plugins.PluginRoute
import com.slopus.happy.ui.plugins.PluginsRoute
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.ThemeChoice
import com.slopus.happy.ui.theme.ThemeSettings
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import androidx.lifecycle.viewModelScope
import com.slopus.happy.onboarding.DesktopHandoff
import kotlinx.serialization.json.JsonPrimitive

/**
 * Connections whose computer sign-in this phone approved from the chat
 * ([ComputerSignInRoute.chat]): the chat's card then waits for the computer.
 */
internal object ChatApprovals {
    /** By connection: the computer approved, by its name where the sign-in had one. */
    val approved = MutableStateFlow(emptyMap<String, String?>())
}

/** Each gate as a setup step stands: done or skipped as the server says; a plugins gate also says each plugin, as `plugins:<id>`. */
internal fun CloudOnboarding.setupLive(): Map<String, SetupStepLive> {
    val live = HashMap<String, SetupStepLive>()
    for (gate in gates) {
        val required = gate.requirement == OnboardingGate.Requirement.Required
        val phase = when (gate.status) {
            OnboardingGate.Status.Done -> SetupStepCard.Phase.Done()
            OnboardingGate.Status.Skipped -> SetupStepCard.Phase.Skipped
            else -> SetupStepCard.Phase.Pending
        }
        live[gate.id] = SetupStepLive(phase, required)
        (gate.kind as? OnboardingGate.Kind.Plugins)?.plugins?.forEach { plugin ->
            live["${gate.id}:${plugin.id}"] = SetupStepLive(if (plugin.active) SetupStepCard.Phase.Done() else phase, required)
        }
    }
    return live
}

/**
 * The setup steps of a new server's onboarding chat, done from the chat
 * ([SetupStepHost]). The chat itself is the account's; a step is the
 * server's, so the phone signs in to the server while the chat goes on
 * ([join]: the same sign-in Complete would make, kept without opening it),
 * from the first card or theme input on ([wake]: never for a server before
 * the steps), and the cards act once it is in. A step is never told to the chat from
 * here: the server sees its gate turn and writes the chat's own item, as a
 * read of the chat starts. So the gates are read here once in, once after
 * each action, and once for each `onboarding.updated` of the server's event
 * stream, which runs while the chat is on screen ([AgentSessions.chatShown]);
 * never on a timer. A gate that turned ([settled]) has the chat read again
 * at once ([eachGateChange]).
 *
 * - Skip: the gate's own skip (`POST /v0/onboarding/gates/{gate}/skip`).
 * - Your computer: the scanner; a computer's colourful H or QR goes through
 *   the app's own approval ([openComputerSignIn]) and comes back to the
 *   chat, where the card waits for the computer until the gate is done.
 * - AI account: ChatGPT's sheet, the walk's own ([AiProviderSheet]); Other,
 *   the providers the server offers.
 * - GitHub, GitLab: the plugin's own sign-in in the browser; Tools, the
 *   server's plugins page.
 * - Teammates: an invite link, to the share sheet.
 *
 * A look is shown at once ([show]: the theme setting, as Appearance picks
 * it) and kept as the server's `ui.theme` ([keep]), once the phone is in.
 */
internal class CloudSetupSteps(
    private val graph: AppGraph,
    private val scope: CoroutineScope,
    private val join: suspend () -> String?,
) : SetupStepHost {
    /** What needs the page: the camera, the browser, the share sheet. Set while the chat is on screen. */
    class Page(
        val scan: suspend () -> Unit,
        val browse: (String) -> Unit,
        val share: (String) -> Unit,
        val open: (Any) -> Unit,
    )

    sealed interface Sheet {
        data class Provider(val provider: AiProvider) : Sheet

        data object Providers : Sheet
    }

    var page: Page? = null
    var sheet by mutableStateOf<Sheet?>(null)

    /** The connection to the chat's server, once this phone is signed in to it. */
    val connection = MutableStateFlow<String?>(null)
    val session: AgentSession? get() = connection.value?.let(graph.agentSessions::session)

    /** The computer this phone approved, by name, and whether it has signed in and is joining. */
    private val computer = MutableStateFlow<String?>(null)
    private val linking = MutableStateFlow(false)

    /** What the person started or approved here, by [SetupStepCard.key]. */
    private val marks = MutableStateFlow(emptyMap<String, SetupStepCard.Phase>())
    private val gates = MutableStateFlow(emptyMap<String, SetupStepLive>())
    private val runs = HashMap<String, Job>()
    private var kept: ChatLook? = null

    override val live: StateFlow<Map<String, SetupStepLive>> = combine(gates, marks, computer, linking) { gates, marks, computer, linking ->
        // The server's word of a gate wins; until it has one, what was started here shows.
        val live = gates + marks.filter { (key, _) -> gates[key]?.phase.let { it == null || it == SetupStepCard.Phase.Pending } }
            .mapValues { (key, phase) -> SetupStepLive(phase, gates[key]?.required ?: false) }
        // The computer's step names the computer it waits on, joins and links.
        live["computer"]?.let { step -> live + ("computer" to step.copy(subject = computer, linking = linking && step.phase == SetupStepCard.Phase.Waiting)) } ?: live
    }.stateIn(scope, SharingStarted.Eagerly, emptyMap())

    /** The server's own word of the gates ([gates]), never what was started here ([marks]). */
    override val settled: StateFlow<Map<String, Boolean>> = gates.map { it.settledSteps() }.stateIn(scope, SharingStarted.Eagerly, emptyMap())

    override val acts = MutableStateFlow(false)

    /** The last sign-in to the chat's server failed: the cards say so, with Try again ([retry]), and it is tried again by itself. */
    override val trouble = MutableStateFlow(false)

    /** Try again now: the sign-in's wait cut short. */
    private val kick = MutableStateFlow(0)

    override val look: StateFlow<String> = graph.theme.resolution.map { it.choice.wire }.stateIn(scope, SharingStarted.Eagerly, graph.theme.resolution.value.choice.wire)

    /** The chat showed a step's card or the theme input ([wake]): only then is the phone signed in to its server. */
    private val woken = MutableStateFlow(false)

    override fun wake() {
        woken.value = true
    }

    override fun retry() {
        kick.update { it + 1 }
    }

    init {
        scope.launch {
            woken.first { it }
            // Signed in while it chats; a server that isn't letting the person in yet is asked again, sooner when the
            // person taps Try again. Never silently: the cards say it failed until it is in.
            var tries = 0
            while (connection.value == null) {
                val asked = kick.value
                connection.value = try {
                    join()
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    null
                }
                if (connection.value != null) break
                trouble.value = true
                val wait = (RETRY_MS shl tries.coerceAtMost(3)).coerceAtMost(MAX_RETRY_MS)
                tries++
                withTimeoutOrNull(wait) { kick.first { it != asked } }
                trouble.value = false
            }
            trouble.value = false
            acts.value = true
            kept?.let(::save)
            val driver = session?.onboarding ?: return@launch
            // Read once as its link starts, the chat on screen ([AgentSessions.chatShown]), then once for each
            // `onboarding.updated` of its stream ([OnboardingDriver]).
            driver.answered.filterNotNull().collectLatest { answer ->
                gates.value = answer.setupLive()
                // Desktop signed in with the grant this phone approved: the computer is joining now.
                val handoff = answer.desktopHandoff
                if (handoff != null && (handoff.pairRedeemed || handoff.desktop == true || handoff.state == DesktopHandoff.State.Desktop ||
                        handoff.state == DesktopHandoff.State.Paired)) linking.value = true
            }
        }
        scope.launch {
            // Approved on this phone: the card waits for the computer, its gate the server's to turn; for so long, then
            // it is the person's again (scan again, or Later), never a wait without end.
            combine(ChatApprovals.approved, connection) { approved, id -> id?.takeIf { it in approved }?.let { approved[it] ?: "" } }
                .filterNotNull()
                .collectLatest { name ->
                    computer.value = name.ifEmpty { null }
                    mark("computer", SetupStepCard.Phase.Waiting)
                    delay(COMPUTER_PATIENCE_MS)
                    if (marks.value["computer"] == SetupStepCard.Phase.Waiting) {
                        mark("computer", null)
                        connection.value?.let { id -> ChatApprovals.approved.update { it - id } }
                    }
                }
        }
    }


    private fun mark(key: String, phase: SetupStepCard.Phase?) = marks.update { if (phase == null) it - key else it + (key to phase) }

    /** [work] as [card]'s step under way: its card works until it ends or [PATIENCE_MS] pass, then is the person's again. */
    private fun run(card: SetupStepCard, stays: Boolean = false, work: suspend (AgentSession) -> Unit) {
        val session = session ?: return
        runs.remove(card.key)?.cancel()
        mark(card.key, SetupStepCard.Phase.Working)
        runs[card.key] = scope.launch {
            try {
                work(session)
                // What goes on in the browser: the server says when it is done, and the card waits a while for that.
                if (stays) {
                    refresh(session)
                    delay(PATIENCE_MS)
                }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
            } finally {
                if (marks.value[card.key] == SetupStepCard.Phase.Working) mark(card.key, null)
            }
        }
    }

    /** The gates read once more, after something done here: one read however many ask at once. */
    private fun refresh(session: AgentSession) {
        session.onboarding?.refresh()
    }

    override fun perform(action: SetupStepAction, card: SetupStepCard) {
        // Not in yet: the tap is the person asking for it now.
        val session = session ?: return retry()
        val client = session.client
        when (action) {
            SetupStepAction.Cancel -> {
                runs.remove(card.key)?.cancel()
                mark(card.key, null)
                sheet = null
            }
            SetupStepAction.Skip -> run(card) {
                val grant = graph.agentConnections.grant(session.connectionId)
                val binding = session.onboarding?.answered?.value?.desktopHandoff?.sessionBinding
                gates.value = OnboardingApi.skip(session.onboardingClient(grant), card.step, binding).setupLive()
            }
            SetupStepAction.More -> if (card.kind == SetupStepCard.Kind.Inference) sheet = Sheet.Providers
            SetupStepAction.Primary -> when (card.kind) {
                SetupStepCard.Kind.Computer -> run(card) { page?.scan?.invoke() }
                SetupStepCard.Kind.Inference -> sheet = Sheet.Provider(AiProvider.ChatGpt)
                SetupStepCard.Kind.GitHub, SetupStepCard.Kind.GitLab -> run(card, stays = true) {
                    val key = card.focus ?: return@run
                    val plugins = PluginsSource(ClusterPlugins(client) { session.permissions.value.allows(Permission.MCP_MANAGE) }, session.events, scope)
                    val snapshot = (plugins.state.first { it is PluginsState.Loaded } as PluginsState.Loaded).snapshot
                    val plugin = snapshot.plugin(key)
                    val method = plugin?.authMethods?.firstOrNull { it is PluginAuthMethod.OAuth }
                    // A plugin that signs in on the web goes straight to that page; any other to its own.
                    if (plugin == null || method == null || !snapshot.mayInstall(plugin)) {
                        page?.open?.invoke(PluginRoute(session.connectionId, key))
                    } else {
                        val url = plugins.write {
                            val id = snapshot.installationsOf(key).firstOrNull { it.status != InstallationStatus.Active }?.id ?: install(plugin)
                            connect(id, method.id)
                        }
                        page?.browse?.invoke(url)
                    }
                }
                SetupStepCard.Kind.Plugins -> page?.open?.invoke(PluginsRoute(session.connectionId))
                SetupStepCard.Kind.Teammates -> run(card) {
                    TeamInvites.invite(client, null).link?.let { page?.share?.invoke(it) }
                    refresh(session)
                }
                SetupStepCard.Kind.Other -> Unit
            }
        }
    }

    /** Something done here may have turned a gate (an AI account added in its sheet): the gates are read again. */
    fun resumed() {
        session?.let(::refresh)
    }

    override fun show(look: ChatLook) {
        ThemeChoice.parse(look.id)?.let(graph.theme::pick)
    }

    override fun keep(look: ChatLook) {
        show(look)
        kept = look
        save(look)
    }

    /** The server's own `ui.theme`, which every device signed in to it follows: saved once the phone is in. */
    private fun save(look: ChatLook) {
        val session = session ?: return
        scope.launch { runCatching { session.setSetting(ThemeSettings.KEY_THEME, JsonPrimitive(look.id)) } }
    }

    companion object {
        private const val RETRY_MS = 3_000L
        private const val MAX_RETRY_MS = 30_000L

        /** How long the computer's card waits for the computer it approved before it is the person's again. */
        private const val COMPUTER_PATIENCE_MS = 300_000L

        /** How long a card works on a step that goes on in the browser before it is the person's again. */
        private const val PATIENCE_MS = 120_000L
    }
}

/** The chat steps' host, kept with the page's entry. */
internal class StepsKeeper : androidx.lifecycle.ViewModel() {
    var host: CloudSetupSteps? = null
}

/**
 * [server]'s chat steps ([CloudSetupSteps]), kept while its chat is the
 * page, with what they show over it: the AI providers' sheets, and the
 * scanner, browser and share sheet its actions open.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun rememberCloudSetupSteps(graph: AppGraph, nav: NavHostController, server: CloudServer, join: suspend () -> String?): CloudSetupSteps {
    val scope = rememberCoroutineScope()
    // Kept with the page's entry, not its composition: what was started or approved outlives the scanner, a computer's
    // approval or a plugin's page on top, and the sign-in isn't made again each time the chat comes back.
    val keeper = androidx.lifecycle.viewmodel.compose.viewModel<StepsKeeper>(key = "cloud-setup-steps-${server.id}")
    val host = keeper.host ?: CloudSetupSteps(graph, keeper.viewModelScope, join).also { keeper.host = it }
    val context = LocalContext.current
    val dark = HappyTheme.colors.dark
    val scanner = rememberQrScanner()
    val notCode = context.getString(R.string.computer_step_not_code)
    DisposableEffect(host, dark) {
        host.page = CloudSetupSteps.Page(
            scan = {
                when (val result = scanner.scan(ScanRequest())) {
                    is ScanResult.Scanned -> when (val route = ScanRoute.of(result.value, ConnectKind.Add)) {
                        // The app's own approval, for the chat's server; it comes back here when it is done.
                        is ScanRoute.ComputerSignIn -> nav.openComputerSignIn(route.code, host.connection.value, chat = true)
                        else -> Toast.makeText(context, notCode, Toast.LENGTH_LONG).show()
                    }
                    else -> Unit
                }
            },
            browse = { url -> openCustomTab(context, url, dark) },
            share = { link -> com.slopus.happy.ui.gates.shareLink(context, link) },
            open = { route -> nav.navigate(route) },
        )
        onDispose { host.page = null }
    }
    val connection by host.connection.collectAsStateWithLifecycle()
    // While the chat is on screen its server's live link runs, as an open server's does: the cards hear of their gates
    // as they turn (`onboarding.updated`), and the gates are read once each time the page comes back in front (from
    // the browser, the scanner, a plugin's page), as the link starts. Nothing reads them on a timer.
    LifecycleResumeEffect(connection) {
        val id = connection
        if (id != null) graph.agentSessions.chatShown(id)
        onPauseOrDispose { if (id != null) graph.agentSessions.chatHidden(id) }
    }
    val session = remember(connection) { connection?.let(graph.agentSessions::session) }
    val sheet = host.sheet
    if (session != null && sheet != null) {
        val client = session.client
        val allowed = rememberDestinations(session)
        val providers = remember(session, scope) {
            CloudProvidersSource(
                { CloudProviders.read(client) },
                session.events,
                scope,
                readCustom = suspend { if (CloudDestination.Team in destinations(session)) CloudProviders.customCount(client) else 0 },
            )
        }
        val inference = remember(providers, allowed) {
            InferenceHost(
                providers = providers.connections,
                capabilities = providers.capabilities,
                customCount = providers.customCount,
                allowed = allowed,
                addCredential = { to, vendor, kind, secret -> CloudProviders.addCredential(client, CloudProviders.container(to, vendor), vendor, kind, secret) },
                signIn = { to, runScope -> CloudSignInRun(client, runScope, to, callbacks = AndroidLoopbackCallbacks(context)) },
                defineCustom = { draft -> CloudProviders.defineCustom(client, draft) },
                saveBedrockRegion = { region -> CloudProviders.saveBedrockRegion(client, region) },
                // The connections, and the gate, which a first account completes: the chat's card follows it.
                changed = {
                    providers.retry()
                    host.resumed()
                },
            )
        }
        val name = graph.cloudOnboardingMarks.name(session.server) ?: server.title
        when (sheet) {
            is CloudSetupSteps.Sheet.Provider -> AiProviderSheet(sheet.provider, inference, name, onDismiss = { host.sheet = null })
            CloudSetupSteps.Sheet.Providers -> {
                val capabilities by providers.capabilities.collectAsStateWithLifecycle()
                val connections by providers.connections.collectAsStateWithLifecycle()
                val custom by providers.customCount.collectAsStateWithLifecycle()
                val held = (connections as? CloudProvidersSource.State.Loaded)?.connections.orEmpty()
                ModalBottomSheet(
                    onDismissRequest = { host.sheet = null },
                    sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
                    containerColor = HappyTheme.colors.surface,
                ) {
                    Column(Modifier.navigationBarsPadding().padding(horizontal = 16.dp).padding(bottom = 16.dp)) {
                        AiProviderRows(aiProviders(capabilities, inference.team), accounts = { aiAccounts(it, held, custom) }, onOpen = { host.sheet = CloudSetupSteps.Sheet.Provider(it) })
                    }
                }
            }
        }
    }
    return host
}
