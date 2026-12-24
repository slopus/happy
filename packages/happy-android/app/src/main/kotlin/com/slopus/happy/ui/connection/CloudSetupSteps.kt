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
import com.slopus.happy.analytics.Analytics
import com.slopus.happy.analytics.AnalyticsReasons
import com.slopus.happy.analytics.ChatStep
import com.slopus.happy.analytics.ConfigAction
import com.slopus.happy.analytics.ConfigAttempt
import com.slopus.happy.analytics.ConfigError
import com.slopus.happy.analytics.Control
import com.slopus.happy.analytics.InviteSurface
import com.slopus.happy.analytics.OnboardingGateId
import com.slopus.happy.analytics.OverlayShown
import com.slopus.happy.analytics.ProviderKind
import com.slopus.happy.analytics.Screen
import com.slopus.happy.analytics.ScreenViews
import com.slopus.happy.analytics.configError
import com.slopus.happy.analytics.configuring
import com.slopus.happy.analytics.providerKind
import com.slopus.happy.agent.PaymentsUnavailable
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.CardSetup
import com.slopus.happy.agent.Money
import com.slopus.happy.agent.TopUp
import com.slopus.happy.ui.browser.StripePage
import com.slopus.happy.agent.InferenceDiscovery
import com.slopus.happy.agent.string
import com.slopus.happy.agent.AndroidLoopbackCallbacks
import com.slopus.happy.agent.CloudDestination
import com.slopus.happy.agent.CloudProviders
import com.slopus.happy.agent.CloudProvidersSource
import com.slopus.happy.agent.CloudSignInRun
import com.slopus.happy.agent.Permission
import com.slopus.happy.connection.ChatLook
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.PairingStart
import com.slopus.happy.onboarding.CloudOnboarding
import com.slopus.happy.onboarding.OnboardingApi
import com.slopus.happy.onboarding.OnboardingGate
import com.slopus.happy.onboarding.NotificationConsent
import com.slopus.happy.onboarding.TeamInvites
import com.slopus.happy.plugins.ClusterPlugins
import com.slopus.happy.plugins.InstallationStatus
import com.slopus.happy.plugins.PluginAuthMethod
import com.slopus.happy.plugins.PluginsSource
import com.slopus.happy.plugins.PluginsState
import com.slopus.happy.ui.browser.openCustomTab
import com.slopus.happy.ui.connect.ConnectKind
import com.slopus.happy.ui.connect.LocalAddFlow
import com.slopus.happy.ui.connect.ScanProblem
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
import com.slopus.happy.ui.gates.inferenceKind
import com.slopus.happy.ui.plugins.PluginRoute
import com.slopus.happy.ui.plugins.PluginsRoute
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.ThemeChoice
import com.slopus.happy.ui.theme.ThemeSettings
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.Flow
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

/**
 * The AI step's rows for [look] at the person's own computer [computerId] ([name]): each sign-in or key found there
 * that the server can take, subscriptions first, as it stands; or, with none, that it is being looked on, or that
 * nothing is there. A computer read but never looked on yet is being looked on: the search follows at once.
 */
internal fun foundOn(computerId: String, name: String?, look: InferenceDiscovery, importing: Set<String>, refused: Map<String, String?>): List<FoundSignIn> {
    val items = look.items
        .filter { it.result != InferenceDiscovery.Result.Unsupported && it.result != InferenceDiscovery.Result.Duplicate }
        .sortedBy { if (it.subscription) 0 else 1 }
    if (items.isEmpty()) {
        val searching = look.moving || look.status == InferenceDiscovery.Status.None || look.mode == InferenceDiscovery.Mode.Import
        return listOf(FoundSignIn(computerId, name, if (searching) FoundSignIn.State.Looking else FoundSignIn.State.NoneFound))
    }
    return items.map { item ->
        val id = "$computerId/${item.id}"
        val state = when {
            id in refused -> FoundSignIn.State.Failed(refused[id])
            item.result == InferenceDiscovery.Result.Imported -> FoundSignIn.State.Imported
            item.result is InferenceDiscovery.Result.Failed -> FoundSignIn.State.Failed(item.result.message)
            id in importing || look.mode == InferenceDiscovery.Mode.Import && item.result == InferenceDiscovery.Result.Checking -> FoundSignIn.State.Importing
            else -> FoundSignIn.State.Ready
        }
        FoundSignIn(id, name, state, item.provider, item.service, item.plan, key = !item.subscription)
    }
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
    val scope: CoroutineScope,
    private val join: suspend () -> String?,
) : SetupStepHost {
    /** What needs the page: the camera, the browser, the share sheet. Set while the chat is on screen. */
    class Page(
        val scan: suspend () -> Unit,
        val browse: (String) -> Unit,
        /** Stripe's page over the chat ([StripePage]), closed by itself once [done] says so; false where none opened. */
        val pay: (url: String, done: suspend () -> Boolean) -> Boolean,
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

    /** One per chat, so a repeated Add credit answers the same top-up and page. */
    private val visit = java.util.UUID.randomUUID().toString()

    /** Changes begun here that go on past the tap, until they end: found sign-ins on their way in, by [FoundSignIn.id], and Stripe's page. */
    private val imports = HashMap<String, ConfigAttempt>()
    private var payment: ConfigAttempt? = null

    /** The chat's page is gone for good: what goes on is nobody's to see end. */
    fun close() {
        imports.values.forEach { it.cancelled() }
        imports.clear()
        payment?.cancelled()
        payment = null
    }

    /** The person's own computers, by id, with their names, as the computer step lists them: where the AI step looks. */
    private val mine = MutableStateFlow(emptyMap<String, String?>())

    /** The AI step's card was offered ([lookForSignIns]): only then are the computers looked on. */
    private val looking = MutableStateFlow(false)

    /** Each computer's look for sign-ins, by its id: the search, with what imports made of its findings. */
    private val looks = MutableStateFlow(emptyMap<String, InferenceDiscovery>())

    /** Found sign-ins on their way in, by [FoundSignIn.id], until their computer's look says what became of them. */
    private val importing = MutableStateFlow(emptySet<String>())

    /** Imports refused before their computer took them, by [FoundSignIn.id], with why where the server said. */
    private val refused = MutableStateFlow(emptyMap<String, String?>())

    /** A computer's look is read again now, by its id: its server's hint, or an import asked for. */
    private val pokes = HashMap<String, Channel<Unit>>()

    /** What the AI step's card lists: each own computer's findings, or that it is being looked on, or that it has none. */
    private val found: StateFlow<List<FoundSignIn>> = combine(mine, looks, importing, refused) { mine, looks, importing, refused ->
        mine.flatMap { (id, name) -> foundOn(id, name, looks[id] ?: return@flatMap emptyList(), importing, refused) }
    }.stateIn(scope, SharingStarted.Eagerly, emptyList())

    override val live: StateFlow<Map<String, SetupStepLive>> = combine(gates, marks, computer, linking, found) { gates, marks, computer, linking, found ->
        // The server's word of a gate wins; until it has one, what was started here shows.
        val live = gates + marks.filter { (key, _) -> gates[key]?.phase.let { it == null || it == SetupStepCard.Phase.Pending } }
            .mapValues { (key, phase) -> SetupStepLive(phase, gates[key]?.required ?: false) }
        // The computer's step names the computer it waits on, joins and links; the AI step, what was found on it.
        val named = live["computer"]?.let { step -> live + ("computer" to step.copy(subject = computer, linking = linking && step.phase == SetupStepCard.Phase.Waiting)) } ?: live
        named["inference"]?.takeIf { found.isNotEmpty() }?.let { step -> named + ("inference" to step.copy(found = found)) } ?: named
    }.stateIn(scope, SharingStarted.Eagerly, emptyMap())

    /** The server's own word of the gates ([gates]), never what was started here ([marks]). */
    override val settled: StateFlow<Map<String, Boolean>> = gates.map { it.settledSteps() }.stateIn(scope, SharingStarted.Eagerly, emptyMap())

    override val acts = MutableStateFlow(false)

    /** The last sign-in to the chat's server failed: the cards say so, with Try again ([retry]), and it is tried again by itself. */
    override val trouble = MutableStateFlow(false)
    override var troubleCause: Throwable? = null
        private set

    override val answeredHere: Flow<StepAnsweredHere> =
        combine(connection, graph.notificationConsents.answered) { id, answered -> answered[id] }.filterNotNull().distinctUntilChanged()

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
                troubleCause = null
                connection.value = try {
                    join()
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    troubleCause = e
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
            // This phone is the app the mobileApp step asks for: the server counts it done once the phone reports
            // itself, told now rather than only once this is the open connection. Its push registration is made where
            // notifications are allowed already; that never completes the notifications step, which only its card does.
            session?.client?.let(graph.userEnvironment::reportNow)
            runCatching { graph.cloudPush.refresh() }
            val driver = session?.onboarding ?: return@launch
            // Read once as its link starts, the chat on screen ([AgentSessions.chatShown]), then once for each
            // `onboarding.updated` of its stream ([OnboardingDriver]).
            driver.answered.filterNotNull().collectLatest { answer ->
                gates.value = answer.setupLive()
                // The person's own computers, and any the AI step says it found sign-ins on.
                val own = (answer.gate("computer")?.kind as? OnboardingGate.Kind.Computer)?.mine.orEmpty()
                val found = (answer.gate("inference")?.kind as? OnboardingGate.Kind.Inference)?.found.orEmpty()
                mine.value = found + own.mapValues { (id, name) -> name ?: found[id] }
                // Desktop signed in with the grant this phone approved: the computer is joining now.
                val handoff = answer.desktopHandoff
                if (handoff != null && (handoff.pairRedeemed || handoff.desktop == true || handoff.state == DesktopHandoff.State.Desktop ||
                        handoff.state == DesktopHandoff.State.Paired)) linking.value = true
            }
        }
        scope.launch {
            // The AI step's card offered and the phone in: each of the person's own computers is looked on for sign-ins.
            combine(connection, looking) { id, on -> id.takeIf { on } }.filterNotNull().first()
            val session = session ?: return@launch
            launch {
                session.events.filter { it.type == InferenceDiscovery.EVENT }.collect { event -> event.data.string("computerId")?.let(::poke) }
            }
            combine(mine, looking) { computers, on -> if (on) computers.keys else emptySet() }.distinctUntilChanged().collectLatest { computers ->
                coroutineScope { computers.forEach { id -> launch { follow(session, id) } } }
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


    override fun lookForSignIns() {
        looking.value = true
    }

    override fun notificationCard(item: String) {
        val id = connection.value ?: return
        graph.notificationConsents.cards.update { it + (id to item) }
    }

    override fun stopLookingForSignIns() {
        looking.value = false
    }

    override fun import(found: FoundSignIn) {
        val session = session ?: return retry()
        val (computerId, itemId) = found.id.split('/', limit = 2).takeIf { it.size == 2 } ?: return
        val look = looks.value[computerId] ?: return
        if (!looking.value || computerId !in mine.value || look.computerId != computerId || !look.team && !look.personal) return
        if (look.items.none { it.id == itemId && it.provider == found.provider && (it.result == InferenceDiscovery.Result.Available || it.result is InferenceDiscovery.Result.Failed) }) return
        if (found.id in importing.value) return
        importing.update { it + found.id }
        refused.update { it - found.id }
        imports.remove(found.id)?.cancelled()
        imports[found.id] = Analytics.config(ConfigAction.ProviderConnect, providerKind(found.provider), OnboardingGateId.Inference)
        scope.launch {
            try {
                apply(computerId, InferenceDiscovery.import(session.client, computerId, itemId, look.scope))
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // One already going is read instead; anything else is said on its row, with Try again.
                if ((e as? AgentApiException)?.status != 409) {
                    importing.update { it - found.id }
                    imports.remove(found.id)?.failed(configError(e))
                    refused.update { it + (found.id to (e as? AgentApiException)?.message) }
                }
            }
            poke(computerId)
        }
    }

    /** [answer] as [computerId]'s look: an import's over the search it took from. */
    private fun apply(computerId: String, answer: InferenceDiscovery) {
        looks.update { looks -> looks + (computerId to (looks[computerId]?.merge(answer) ?: answer)) }
        // What the computer settled is no longer on its way; the run over, nothing of it is.
        val over = answer.mode == InferenceDiscovery.Mode.Import && (answer.status == InferenceDiscovery.Status.Done || answer.status == InferenceDiscovery.Status.Failed)
        val settled = answer.items.filter { it.result != InferenceDiscovery.Result.Checking && it.result != InferenceDiscovery.Result.Available }.map { "$computerId/${it.id}" }
        for (item in answer.items) {
            val id = "$computerId/${item.id}"
            when (item.result) {
                InferenceDiscovery.Result.Imported -> imports.remove(id)?.ok()
                is InferenceDiscovery.Result.Failed -> imports.remove(id)?.failed(ConfigError.Refused)
                InferenceDiscovery.Result.Duplicate -> imports.remove(id)?.failed(ConfigError.AlreadyExists)
                InferenceDiscovery.Result.Unsupported -> imports.remove(id)?.failed(ConfigError.Unsupported)
                InferenceDiscovery.Result.Checking, InferenceDiscovery.Result.Available -> Unit
            }
        }
        if (over) imports.keys.filter { it.startsWith("$computerId/") }.forEach { imports.remove(it)?.failed(ConfigError.Unknown) }
        importing.update { going -> going.filterNot { it in settled || over && it.startsWith("$computerId/") }.toSet() }
        if (over) session?.let(::refresh)
    }

    private fun poke(computerId: String) {
        synchronized(pokes) { pokes[computerId] }?.trySend(Unit)
    }

    /**
     * Follows [computerId]'s look while the chat's steps last: read once, asked for once where nothing was looked for
     * yet, then read again on each of its server's hints, and every few seconds while it, or an import from it, goes
     * on (as Desktop does). Not one of the person's own after all: nothing is listed for it.
     */
    private suspend fun follow(session: AgentSession, computerId: String) {
        val wake = Channel<Unit>(Channel.CONFLATED)
        synchronized(pokes) { pokes[computerId] = wake }
        var asked = false
        while (true) {
            val look = try {
                InferenceDiscovery.read(session.client, computerId)
            } catch (e: CancellationException) {
                throw e
            } catch (e: AgentApiException) {
                if (e.status == 404) return looks.update { it - computerId }
                null
            } catch (_: Exception) {
                null
            }
            if (look != null) {
                apply(computerId, look)
                // Never looked on, or only imported from: a search, once. The computer reads its own files; nothing is kept.
                val known = looks.value[computerId]?.items.orEmpty()
                if (!asked && (look.status == InferenceDiscovery.Status.None || look.mode == InferenceDiscovery.Mode.Import && known.isEmpty())) {
                    // A card or computer may have gone away during the read.
                    if (!looking.value || computerId !in mine.value) return
                    asked = true
                    try {
                        apply(computerId, InferenceDiscovery.search(session.client, computerId, onboarding = true, automatic = true))
                    } catch (e: CancellationException) {
                        throw e
                    } catch (_: Exception) {
                        // Already going (409), or not now: read again below.
                    }
                    continue
                }
            }
            val going = looks.value[computerId]?.moving != false || importing.value.any { it.startsWith("$computerId/") }
            if (going) withTimeoutOrNull(DISCOVERY_POLL_MS) { wake.receive() } else wake.receive()
        }
    }

    private fun mark(key: String, phase: SetupStepCard.Phase?) = marks.update { if (phase == null) it - key else it + (key to phase) }

    /**
     * [work] as [card]'s step under way: its card works until it ends, then is the person's again. What goes on in the
     * browser holds nothing: once its page is open the card can open it again or skip, and the server's word of its
     * gate is what turns it done (Kirill, 2026-12-22).
     */
    private fun run(card: SetupStepCard, work: suspend (AgentSession) -> Unit) {
        val session = session ?: return
        runs.remove(card.key)?.cancel()
        mark(card.key, SetupStepCard.Phase.Working)
        runs[card.key] = scope.launch {
            try {
                work(session)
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
                // The focused provider's find imported, else its sign-in; ChatGPT's where none is named.
                SetupStepCard.Kind.Inference -> card.focusedFound?.let(::import)
                    ?: run { sheet = Sheet.Provider(if (card.aiFocus == "claude") AiProvider.Claude else AiProvider.ChatGpt) }
                SetupStepCard.Kind.GitHub, SetupStepCard.Kind.GitLab -> run(card) {
                    val key = card.focus ?: return@run
                    val plugins = PluginsSource(ClusterPlugins(client) { session.permissions.value.allows(Permission.MCP_MANAGE) }, session.events, scope)
                    val snapshot = (plugins.state.first { it is PluginsState.Loaded } as PluginsState.Loaded).snapshot
                    val plugin = snapshot.plugin(key)
                    val method = plugin?.authMethods?.firstOrNull { it is PluginAuthMethod.OAuth }
                    val gate = ChatStep.of(card.step).gate
                    // A plugin that signs in on the web goes straight to that page; any other to its own.
                    if (plugin == null || method == null || !snapshot.mayInstall(plugin)) {
                        ScreenViews.openingFromCard(OnboardingGateId.Plugins)
                        page?.open?.invoke(PluginRoute(session.connectionId, key))
                    } else {
                        val url = plugins.write {
                            val id = snapshot.installationsOf(key).firstOrNull { it.status != InstallationStatus.Active && snapshot.mayChange(it) }?.id
                                ?: configuring(ConfigAction.PluginInstall, gate = gate) { install(plugin, snapshot.installsOwn(plugin)) }
                            configuring(ConfigAction.PluginConfigure, gate = gate) { connect(id, method.id) }
                        }
                        page?.browse?.invoke(url)
                    }
                }
                SetupStepCard.Kind.Plugins -> {
                    ScreenViews.openingFromCard(OnboardingGateId.Plugins)
                    page?.open?.invoke(PluginsRoute(session.connectionId))
                }
                // The person's consent, recorded: the step done, the same card on every platform (Steve, 2026-12-21).
                // Android is asked nothing from here: consent is followed while the app shows
                // ([com.slopus.happy.push.NotificationConsentPromptEffect]), so its prompt follows the tap over the chat.
                SetupStepCard.Kind.Notifications -> run(card) {
                    val consent = OnboardingApi.setConsent(session.onboardingClient(graph.agentConnections.grant(session.connectionId)), NotificationConsent.Granted)
                    graph.notificationConsents.take(session.connectionId, consent)
                    refresh(session)
                }
                // Stripe's page over the chat, as iOS opens it: it closes by itself once the gate is done, and the card
                // turns. Where it can't open (payments off now, or no page), the gate's own screen says why.
                SetupStepCard.Kind.Card, SetupStepCard.Kind.Credit -> run(card) {
                    payment?.cancelled()
                    val attempt = Analytics.config(
                        if (card.kind == SetupStepCard.Kind.Card) ConfigAction.PaymentMethodAdd else ConfigAction.CreditPurchase, gate = ChatStep.of(card.step).gate,
                    )
                    payment = attempt
                    var refused: ConfigError = ConfigError.InvalidResponse
                    val url = try {
                        if (card.kind == SetupStepCard.Kind.Card) {
                            CardSetup.start(client)
                        } else {
                            val payment = session.onboarding?.answered?.value?.gate(card.step)?.kind as? OnboardingGate.Kind.Payment ?: OnboardingGate.Kind.Payment()
                            TopUp.start(client, Money(payment.initial, payment.currency), "$visit-${payment.initial}")
                        }
                    } catch (e: CancellationException) {
                        attempt.cancelled()
                        throw e
                    } catch (e: Exception) {
                        refused = if (e is PaymentsUnavailable) ConfigError.Unsupported else configError(e)
                        null
                    }
                    if (url == null) {
                        attempt.failed(refused)
                        // Paid already, or nothing to open: what the server says now.
                        runCatching { CardSetup.sync(client) }
                        refresh(session)
                        if (card.kind == SetupStepCard.Kind.Credit) return@run
                    }
                    val shown = url != null && page?.pay?.invoke(url) {
                        runCatching { CardSetup.sync(client) }
                        refresh(session)
                        session.onboarding?.answered?.value?.gate(card.step)?.status == OnboardingGate.Status.Done
                    } == true
                    if (shown) followPayment(session, card.step, attempt) else if (url != null) attempt.failed(ConfigError.BrowserFailed)
                    if (!shown) page?.open?.invoke(com.slopus.happy.ui.gates.ChatGateRoute(session.connectionId, card.step))
                }
                // The walk's own screen for the gate, as outside the chat: the card turns once the server says it is done.
                SetupStepCard.Kind.Profile ->
                    page?.open?.invoke(com.slopus.happy.ui.gates.ChatGateRoute(session.connectionId, card.step))
                // This phone is the app: nothing to do.
                SetupStepCard.Kind.MobileApp -> Unit
                SetupStepCard.Kind.Teammates -> run(card) {
                    val account = graph.analyticsAccount(session.connectionId)
                    val invite = configuring(ConfigAction.InviteLinkCreate, gate = ChatStep.of(card.step).gate) { TeamInvites.invite(client, null) }
                    AnalyticsReasons.inviteCreated(link = true, InviteSurface.Onboarding, account)
                    invite.link?.let { page?.share?.invoke(it) }
                    refresh(session)
                }
                SetupStepCard.Kind.Other -> Unit
            }
        }
    }

    /** Stripe's page over the chat ended: [attempt] went through where [step]'s gate is done, else the person closed it. */
    private fun followPayment(session: AgentSession, step: String, attempt: ConfigAttempt) {
        scope.launch {
            StripePage.showing.first { !it }
            fun done() = session.onboarding?.answered?.value?.gate(step)?.status == OnboardingGate.Status.Done
            if (!done()) {
                runCatching { CardSetup.sync(session.client) }
                runCatching { session.onboarding?.check() }
            }
            if (done()) attempt.ok() else attempt.cancelled()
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

        /** How often a look, or an import from it, is read while it goes on, besides its server's hints: Desktop's. */
        private const val DISCOVERY_POLL_MS = 5_000L
    }
}

/** The chat steps' host, kept with the page's entry. */
internal class StepsKeeper : androidx.lifecycle.ViewModel() {
    var host: CloudSetupSteps? = null

    override fun onCleared() {
        host?.close()
    }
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
    val add = LocalAddFlow.current
    val notCode = context.getString(R.string.computer_step_not_code)
    DisposableEffect(host, dark, add) {
        host.page = CloudSetupSteps.Page(
            scan = {
                val overlay = Analytics.overlay(Screen.ComputerAdd, host.connection.value?.let(graph::analyticsAccount), OnboardingGateId.Computer)
                try {
                    when (val result = scanner.scan(ScanRequest())) {
                        is ScanResult.Scanned -> when (val route = ScanRoute.of(result.value, ConnectKind.Add)) {
                            // The app's own approval, for the chat's server; it comes back here when it is done.
                            is ScanRoute.ComputerSignIn -> nav.openComputerSignIn(route.code, host.connection.value, chat = true)
                            // The code for downloading this app: Add's alert says what to scan instead.
                            else -> if (add != null && route == ScanRoute.Problem(ScanProblem.DownloadCode)) add.open(route, PairingStart.Scan)
                            else Toast.makeText(context, notCode, Toast.LENGTH_LONG).show()
                        }
                        else -> Unit
                    }
                } finally {
                    // Nothing where the approval opened over it.
                    overlay.closed()
                }
            },
            browse = { url -> openCustomTab(context, url, dark) },
            pay = { url, done -> StripePage.open(context, url, dark, host.scope, done) },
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
                addCredential = { to, vendor, kind, secret ->
                    configuring(ConfigAction.ProviderConnect, providerKind(vendor)) {
                        CloudProviders.addCredential(client, CloudProviders.container(to, vendor), vendor, kind, secret)
                    }
                },
                signIn = { to, runScope -> CloudSignInRun(client, runScope, to, callbacks = AndroidLoopbackCallbacks(context)) },
                defineCustom = { draft -> configuring(ConfigAction.ProviderConnect, ProviderKind.Other) { CloudProviders.defineCustom(client, draft) } },
                saveBedrockRegion = { region -> CloudProviders.saveBedrockRegion(client, region) },
                // The connections, and the gate, which a first account completes: the chat's card follows it.
                changed = {
                    providers.retry()
                    host.resumed()
                },
            )
        }
        val name = graph.cloudOnboardingMarks.name(session.server) ?: server.shownTitle(graph.string(R.string.cloud_server_private_title))
        val account = { graph.analyticsAccount(session.connectionId) }
        // One arrival for the choice and what is chosen in it: the same screen.
        OverlayShown(Screen.ProviderAdd, account, OnboardingGateId.Inference)
        when (sheet) {
            is CloudSetupSteps.Sheet.Provider -> AiProviderSheet(
                sheet.provider, inference, name, account = account, gate = OnboardingGateId.Inference, told = sheet.provider != AiProvider.Custom, onDismiss = { host.sheet = null },
            )
            CloudSetupSteps.Sheet.Providers -> {
                val capabilities by providers.capabilities.collectAsStateWithLifecycle()
                val connections by providers.connections.collectAsStateWithLifecycle()
                val custom by providers.customCount.collectAsStateWithLifecycle()
                val held = (connections as? CloudProvidersSource.State.Loaded)?.connections.orEmpty()
                ModalBottomSheet(
                    onDismissRequest = { Analytics.control(Control.SwipeDismiss); host.sheet = null },
                    sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
                    containerColor = HappyTheme.colors.surface,
                ) {
                    Column(Modifier.navigationBarsPadding().padding(horizontal = 16.dp).padding(bottom = 16.dp)) {
                        AiProviderRows(aiProviders(capabilities, inference.team), accounts = { aiAccounts(it, held, custom) }, onOpen = { Analytics.control(Control.ProviderConnect, providerKind = inferenceKind(it)); host.sheet = CloudSetupSteps.Sheet.Provider(it) })
                    }
                }
            }
        }
    }
    return host
}
