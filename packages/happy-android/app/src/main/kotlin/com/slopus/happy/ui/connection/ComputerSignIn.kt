package com.slopus.happy.ui.connection

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.analytics.Analytics
import com.slopus.happy.analytics.Control
import com.slopus.happy.connection.AgentConnection
import com.slopus.happy.connection.AgentConnectionException
import com.slopus.happy.connection.ClaimSecret
import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.ComputerCode
import com.slopus.happy.connection.ComputerDelivery
import com.slopus.happy.connection.ComputerFailure
import com.slopus.happy.connection.ComputerIssue
import com.slopus.happy.connection.ComputerRequest
import com.slopus.happy.connection.ComputerSignInApi
import com.slopus.happy.connection.GrantOnboarding
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.SealedGrant
import com.slopus.happy.connection.ServerAccess
import com.slopus.happy.onboarding.DesktopHandoff
import com.slopus.happy.onboarding.Event
import com.slopus.happy.onboarding.OnboardingGate
import com.slopus.happy.onboarding.Screen
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.components.HappyDropdownMenu
import com.slopus.happy.ui.components.HappyMenuItem
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.PageProgressIndicator
import com.slopus.happy.ui.components.RoundButton
import com.slopus.happy.ui.start.HeroActionsTop
import com.slopus.happy.ui.start.HeroStep
import com.slopus.happy.ui.start.HeroTitle
import com.slopus.happy.ui.start.StartGallerySpec
import com.slopus.happy.ui.start.heroText
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.Serializable

/**
 * Signing a computer in from this phone. Only this entry's ViewModel holds
 * the code and the claim's secret, in memory. [connectionId]: the Happy
 * Cloud server to sign the computer in to (onboarding's, the one just set
 * up); null for a code scanned anywhere else, whose server is found or
 * chosen ([scannedComputerServers]). [onboarding]: opened from onboarding's
 * Continue on your computer, which goes on by itself once it is done.
 */
@Serializable internal data class ComputerSignInRoute(
    val connectionId: String? = null,
    val onboarding: Boolean = false,
    /** Opened from the onboarding chat's computer card: [connectionId] is the chat's server, not yet the one open, and the chat comes back once it is approved. */
    val chat: Boolean = false,
)

/** A newer code takes the place of one on screen, which lets its claim go. */
internal fun NavHostController.openComputerSignIn(code: ComputerCode?, connectionId: String? = null, onboarding: Boolean = false, chat: Boolean = false) {
    popBackStack<ComputerSignInRoute>(inclusive = true)
    navigate(ComputerSignInRoute(connectionId, onboarding, chat))
    ViewModelProvider(currentBackStackEntry!!)[ComputerSignInRequest::class.java].code = code
}

internal sealed interface ComputerStep {
    data object Claiming : ComputerStep
    /** Claimed and checked: the person compares the computer's [request] (its name, platform and emoji) with what it shows. */
    class Compare(val request: ComputerRequest) : ComputerStep
    /** They match: the server grants, and the computer is given the grant. */
    class Granting(val request: ComputerRequest) : ComputerStep
    /** The computer has its grant: the person finishes there. */
    data object Finished : ComputerStep
    /** [retry]: it may go through if asked again (out of reach, or asked too often). */
    class Failed(val issue: ComputerIssue, val retry: Boolean) : ComputerStep
}

/**
 * The servers on this phone a code scanned outside setup may be for, and the
 * one it goes to unless the person picks another; [chosen] null: they must pick.
 * [unlisted]: a server being set up isn't signed in to here, so isn't one of them.
 * [unclear]: what accounts that read the same are called, none of them open: said, never to be picked;
 * [openFirst]: the code is for one of those.
 */
internal class ComputerServers(
    val all: List<ComputerTarget>,
    val chosen: ComputerTarget?,
    val unlisted: Boolean = false,
    val unclear: List<String> = emptyList(),
    val openFirst: Boolean = false,
)

/**
 * Which of [kept] a code scanned outside setup is for: the server whose
 * onboarding chat is open ([chats], the account's, by origin), never the one
 * that happens to be [open] behind it; with no chat open, or none known of (the
 * list not read, null), the open one. Null where it is known to be unsure: more
 * than one chat, or a chat's server not signed in to here.
 */
internal fun computerServerId(kept: List<AgentConnection>, open: String?, chats: List<String>?): String? =
    if (chats.isNullOrEmpty()) open?.takeIf { id -> kept.any { it.id == id } }
    else chats.singleOrNull()?.let { HappyCloud.connection(kept, it, open)?.id }

/** A saved sign-in as the server choice says it: its [name], and what tells it from another that reads the same. */
internal class SignInName(val name: String, val server: String, val member: String?)

/**
 * What each of [signIns] is called: its name alone where no other reads the
 * same; else with its server's address, and on one server its member's name,
 * where this phone keeps one.
 */
internal fun signInNames(signIns: List<SignInName>): List<String> {
    val placed = signIns.map { each ->
        if (signIns.any { it.name == each.name && it.server != each.server }) "${each.name} · ${host(each.server)}" else each.name
    }
    return placed.mapIndexed { index, name ->
        val member = signIns[index].member
        if (member != null && placed.count { it == name } > 1) "$name · $member" else name
    }
}

/** The saved sign-ins that may be picked ([signInOffers]), by ID; [openOne] is among them only for being the open one. */
internal class SignInOffers(val offered: Set<String>, val openOne: String?)

/**
 * Which of [named], saved sign-ins by ID with their final names
 * ([signInNames]), may be picked. Of those that still read the same only the
 * [open] one, which the person can tell; with none of them open, none.
 */
internal fun signInOffers(named: List<Pair<String, String>>, open: String?): SignInOffers {
    val alike = named.groupBy({ it.second }, { it.first }).filterValues { it.size > 1 }
    val openOne = open?.takeIf { id -> alike.values.any { id in it } }
    val hidden = alike.values.flatten().toSet() - setOfNotNull(openOne)
    return SignInOffers(named.map { it.first }.toSet() - hidden, openOne)
}

/** The Happy Cloud server a computer is signed in to, and how its access token is had. */
internal class ComputerTarget(
    /** The saved sign-in's own, its connection's: two may be on one server, as different members. */
    val id: String,
    val handle: String,
    val session: AgentSession?,
    val generation: Long,
    val current: () -> Boolean,
    private val sameLogin: () -> Boolean,
    /** For the onboarding chat's computer step: its grant is the walk's pair, so Desktop opens the server and joins it. */
    val chat: Boolean = false,
    val token: suspend (stale: String?) -> String,
) {
    /** Selecting another server stops delivery but doesn't sign out this claim's original login. */
    suspend fun release(id: String) {
        val original = session ?: return
        original.cancelDesktop(generation, id) {
            val handoff = original.onboarding?.answered?.value?.desktopHandoff
            sameLogin() && (handoff?.state == DesktopHandoff.State.None ||
                handoff?.state == DesktopHandoff.State.Pending && handoff.handoffId == id)
        }
    }

    /** A grant is requested only after comparing emoji. The gate may have changed since scanning. */
    suspend fun mode(): GrantOnboarding? {
        if (!current()) throw ComputerFailure(ComputerIssue.Unauthorized)
        // The chat's step asks for the pair; the server decides whether it is that or Desktop's AI step first.
        if (chat) return GrantOnboarding.Pair
        val driver = session?.onboarding ?: return null
        driver.check()
        val flow = driver.flow.value
        if (!current() || flow.screen != Screen.Walking || flow.pinned != OnboardingGate.CONTINUE_ON_COMPUTER) throw ComputerFailure(ComputerIssue.Cancelled)
        val gate = flow.plan?.current ?: throw ComputerFailure(ComputerIssue.Cancelled)
        return if (gate.requirement == OnboardingGate.Requirement.Required) GrantOnboarding.Inference else GrantOnboarding.Pair
    }
}

object ComputerSignInTags {
    const val SPINNER = "computerSignIn.spinner"
    const val EMOJI = "computerSignIn.emoji"
    const val NAME = "computerSignIn.name"
    const val MATCH = "computerSignIn.match"
    const val MISMATCH = "computerSignIn.mismatch"
    const val DONE = "computerSignIn.done"
    const val RETRY = "computerSignIn.retry"
    const val SERVER = "computerSignIn.server"
}

/**
 * One code's claim, from the scan to the grant the computer is given. The
 * secret is made here, per code, and never leaves memory; the claim is
 * cancelled at the relay only when the result cannot have been delivered.
 */
internal class ComputerSignInRequest : ViewModel() {
    var code: ComputerCode? = null
    var step by mutableStateOf<ComputerStep>(ComputerStep.Claiming)
        private set
    private var secret: ClaimSecret? = null
    private var api: ComputerSignInApi? = null
    /** Where the code was scanned outside setup: the servers it may go to, and how they are found, until they are. */
    var servers by mutableStateOf(emptyList<ComputerTarget>())
        private set
    /** A server being set up isn't one of [servers]. */
    var unlisted by mutableStateOf(false)
        private set
    /** Accounts that read the same, none open, by that name; and whether the code is for one of them ([ComputerServers]). */
    var unclear by mutableStateOf(emptyList<String>())
        private set
    var openFirst by mutableStateOf(false)
        private set
    private var find: (suspend () -> ComputerServers)? = null
    /** The server the computer is signed in to; null until the person picks one of [servers]. */
    var target by mutableStateOf<ComputerTarget?>(null)
        private set
    private var request: ComputerRequest? = null
    private var matched = false
    private var grant: SealedGrant? = null
    private val delivery = ComputerDelivery()
    /** The computer given its grant: what the chat's card names while it waits for it. */
    var computer: String? = null
        private set
    private var job: Job? = null
    val started: Boolean get() = job != null || step is ComputerStep.Failed

    /** For [target], or for one of the servers [find] answers. */
    fun start(api: ComputerSignInApi?, target: ComputerTarget?, find: (suspend () -> ComputerServers)? = null) {
        val code = code ?: return fail(ComputerIssue.Invalid)
        // Never claimed when there is no server to sign the computer in to: the computer's code stays good for one.
        if (target == null && find == null) return fail(ComputerIssue.NoServer)
        if (api == null) return fail(ComputerIssue.Unavailable)
        this.api = api
        this.target = target
        this.find = find
        claim(api, code)
    }

    private fun claim(api: ComputerSignInApi, code: ComputerCode) {
        work {
            find?.let { look ->
                val found = look()
                // Nothing is claimed, so the computer's code stays good.
                if (found.all.isEmpty()) throw ComputerFailure(if (found.unclear.isEmpty()) ComputerIssue.NoServer else ComputerIssue.OpenAccountFirst)
                servers = found.all
                unlisted = found.unlisted
                unclear = found.unclear
                openFirst = found.openFirst
                target = found.chosen
                find = null
            }
            val mine = secret ?: ClaimSecret.random().also { secret = it }
            // The same secret again is the same claim: a retry after a lost answer is answered as the first was.
            val claimed = request ?: api.claim(code, mine).also { request = it }
            if (matched) deliver(claimed) else step = ComputerStep.Compare(claimed)
        }
    }

    /** The person's pick of [servers], until they say the emoji match. */
    fun choose(server: ComputerTarget) {
        if (step is ComputerStep.Compare && server in servers) target = server
    }

    /** They match: the grant, then the computer is given it. */
    fun confirm() {
        if (target == null) return
        val claimed = (step as? ComputerStep.Compare)?.request ?: return
        matched = true
        work { deliver(claimed) }
    }

    /** They don't match, Cancel or Back: the computer stops waiting for this phone. */
    fun cancel() {
        job?.cancel()
        letGo()
    }

    /** Try again, from where it stopped. */
    fun retry() {
        val code = code
        val api = api
        if (code == null || api == null || (step as? ComputerStep.Failed)?.retry != true) return
        claim(api, code)
    }

    private suspend fun deliver(claimed: ComputerRequest) {
        step = ComputerStep.Granting(claimed)
        val api = api ?: return
        val mine = secret ?: return
        val target = target ?: return
        val given = grant ?: grant(api, claimed, target).also { grant = it }
        api.result(claimed, mine, given, delivery, target.current)
        if (!target.current()) throw ComputerFailure(ComputerIssue.Unauthorized)
        target.session?.onboarding?.let { driver ->
            if (given.pending != null) {
                driver.pending(target.generation, given.pending)
            } else if (driver.answered.value?.desktopHandoff?.required == true) {
                // The cluster may have accepted a pair instead. Refresh the blocking gates before leaving.
                runCatching { driver.check() }
            }
        }
        computer = claimed.name
        step = ComputerStep.Finished
        forget()
    }

    /**
     * The grant for [claimed]: as an onboarding handoff where the walk or the chat asks for one. A Desktop too old for
     * a handoff is refused as invalid; from the chat it is then signed in plainly, as before.
     */
    private suspend fun grant(api: ComputerSignInApi, claimed: ComputerRequest, target: ComputerTarget): SealedGrant {
        val mode = target.mode()
        return try {
            api.grant(claimed, target.token, mode, delivery, target.current)
        } catch (e: ComputerFailure) {
            if (!target.chat || mode == null || e.issue != ComputerIssue.Invalid) throw e
            api.grant(claimed, target.token, null, delivery, target.current)
        }
    }

    /** Only the onboarding walk this claim started under may be advanced. */
    fun onboardingTarget(): AgentSession? = target?.takeIf { it.current() }?.session

    private fun work(block: suspend () -> Unit) {
        job?.cancel()
        if (step !is ComputerStep.Compare) step = if (matched) ComputerStep.Granting(request ?: return) else ComputerStep.Claiming
        job = viewModelScope.launch {
            val issue = try {
                block()
                return@launch
            } catch (e: CancellationException) {
                throw e
            } catch (e: ComputerFailure) {
                e.issue
            } catch (e: AgentConnectionException) {
                if (e.reason == AgentConnectionException.Reason.SignInRequired) ComputerIssue.Unauthorized else ComputerIssue.Unavailable
            } catch (_: Exception) {
                ComputerIssue.Unavailable
            }
            val given = grant
            fail(issue)
            if (given != null && !delivery.safeToCancel) followDelivery(given)
        }
    }

    /** A lost /result reply leaves the approval on top of the walk. The driver keeps reading
     * onboarding through SSE and polling. Pending is only issuance, never proof of delivery. */
    private suspend fun followDelivery(given: SealedGrant) {
        val original = target ?: return
        val driver = original.session?.onboarding ?: return
        if (!original.current()) return
        driver.refresh()
        driver.answered.first { answer ->
            val handoff = answer?.desktopHandoff
            !original.current() || when (handoff?.state) {
                DesktopHandoff.State.Waiting -> handoff.handoffId != null && handoff.handoffId == given.pending?.handoffId
                DesktopHandoff.State.Complete -> true
                DesktopHandoff.State.None -> given.onboarding == GrantOnboarding.Pair && answer.canFinishPair
                else -> false
            }
        }
        if (!original.current()) return
        // Only remove the stale approval. The authoritative answer already moves the walk.
        target = null
        forget()
        step = ComputerStep.Finished
    }

    private fun fail(issue: ComputerIssue) {
        val retry = issue == ComputerIssue.Unavailable || issue == ComputerIssue.RateLimited
        // Anything that can't go through lets the computer go; one that may keeps the claim (and its secret) for Try again.
        if (!retry) {
            letGo()
            forget()
        }
        step = ComputerStep.Failed(issue, retry)
    }

    private fun letGo() {
        val claimed = request ?: return
        val mine = secret ?: return
        val api = api ?: return
        val original = target
        val stopped = job
        request = null
        // The ViewModel may already be gone. An in-flight grant can still answer, and a result
        // can still reach the relay. Wait for the call to settle before interpreting either.
        CoroutineScope(SupervisorJob() + Dispatchers.IO).launch {
            stopped?.join()
            if (!delivery.safeToCancel) return@launch
            delivery.handoffId?.let { id -> launch { original?.release(id) } }
            api.cancel(claimed.id, mine)
        }
    }

    private fun forget() {
        code = null
        secret = null
        request = null
        grant = null
    }

    public override fun onCleared() {
        cancel()
        forget()
    }
}

/**
 * The server [connectionId] to sign a computer in to, if it is a Happy Cloud
 * server signed in here; null when it isn't. [title]: what the person knows
 * it by, else its handle. [asOpen]: it is picked for being the open account,
 * so it is only while it stays so.
 */
internal fun computerTarget(graph: AppGraph, connectionId: String?, onboarding: Boolean = false, chat: Boolean = false, title: String? = null, asOpen: Boolean = false): ComputerTarget? {
    val id = connectionId ?: return null
    val connections = graph.agentConnections
    val account = connections.accounts.value.firstOrNull { it.id == id } ?: return null
    if (!HappyCloud.isServer(account.server) || account.revoked || account.signInRequired) return null
    val generation = connections.grant(id)
    val session = if (onboarding) graph.agentSessions.session(id) ?: return null else null
    val binding = session?.onboarding?.answered?.value?.desktopHandoff?.sessionBinding
    fun sameLogin() = generation == connections.grant(id) &&
        (session == null || graph.agentSessions.running(id) === session) &&
        session?.onboarding?.answered?.value?.desktopHandoff?.sessionBinding == binding &&
        connections.accounts.value.any { it.id == id && it.server == account.server && it.userId == account.userId &&
            it.signIn == account.signIn && !it.signInRequired && !it.revoked && it.access == ServerAccess.Active }
    // The open server only while it stays open. Another (the chat's, not opened until the chat completes, or one the
    // person picked) was never open to begin with.
    val elsewhere = !asOpen && (chat || !onboarding && graph.openAgentId.value != id)
    fun current() = (elsewhere || graph.openAgentId.value == id) && sameLogin()
    return ComputerTarget(id, title ?: HappyCloud.handle(account.server) ?: account.server.orEmpty(), session, generation, ::current, ::sameLogin, chat = chat) { stale ->
        val credentials = connections.credentials(id)?.takeIf { it.oauth != null && current() } ?: throw ComputerFailure(ComputerIssue.Unauthorized)
        val token = if (stale == null) connections.bearer(id, credentials) else connections.renew(id, stale)
        if (!current()) throw ComputerFailure(ComputerIssue.Unauthorized)
        token
    }
}

/** How long a scanned code waits for the account's list, which says whose onboarding chat is open. */
private const val SERVERS_LIMIT_MS = 5_000L

/** The servers a code scanned outside setup may be for ([computerServerId]), the likeliest first. */
internal suspend fun scannedComputerServers(graph: AppGraph): ComputerServers {
    // Every one saved, for telling them apart: one signed out or waiting can still be taken for another.
    fun saved() = graph.agentConnections.accounts.value.filter { HappyCloud.isServer(it.server) }
    fun kept() = saved().filter { !it.revoked && !it.signInRequired && it.access == ServerAccess.Active }
    if (kept().isEmpty()) return ComputerServers(emptyList(), null)
    val account = graph.cloudAccount?.takeIf { it.signedIn() }
    val chats = account?.let {
        withTimeoutOrNull(SERVERS_LIMIT_MS) { try { it.home().chats } catch (_: CloudException) { null } }
    }
    // Who each sign-in is where one server has several: every member's name is kept with each connection to it
    // ([TeamDirectory]), so any one of them that was open here names them all. Read before the list is taken.
    val people = withContext(Dispatchers.IO) {
        saved().groupBy { it.server }.filterValues { it.size > 1 }.mapValues { (_, here) ->
            here.flatMap { graph.agentSessions.keptPeople(it.id) }.filter { it.name.isNotBlank() }.associate { it.id to it.name.trim() }
        }
    }
    val kept = kept()
    val open = graph.openAgentId.value
    // Before the first directory-linked sign-in, keep the legacy QR chooser's ambiguity rules. Once
    // a server has an owner here, its onboarding chat is offered only on the matching membership.
    val linked = saved().filter { it.membership != null }.map { it.server }.toSet()
    fun belongs(connection: AgentConnection, chat: com.slopus.happy.connection.CloudServer) =
        connection.server == chat.origin && (chat.origin !in linked || connection.membership == account?.membership(chat.id))
    val chosen = if (chats?.size == 1) HappyCloud.connection(kept.filter { belongs(it, chats.single()) }, chats.single().origin ?: chats.single().url, open)?.id
        else computerServerId(kept, open, chats?.map { it.origin ?: it.url })
    val saved = (kept + saved()).distinctBy { it.id }
    val names = saved.map { it.id }.zip(signInNames(saved.map { connection ->
        // A chat's server may have no name of its own yet: listed as Your servers lists it, with its handle where two are.
        val chat = chats?.firstOrNull { belongs(connection, it) }
        val title = chat?.let { graph.string(R.string.cloud_server_onboarding_title) + if (chats.size > 1) " · ${HappyCloud.handle(connection.server)}" else "" }
        val server = connection.server.orEmpty()
        SignInName(title ?: host(server), server, people[server]?.get(connection.userId))
    })).toMap()
    val offers = signInOffers(names.toList(), open?.takeIf { id -> kept.any { it.id == id } })
    val (offered, hidden) = kept.sortedByDescending { it.id == chosen }.partition { it.id in offers.offered }
    // One that reads like the open account is left out: the open one is offered for that name.
    val unclear = hidden.filter { offers.openOne == null || names[it.id] != names[offers.openOne] }
    val all = offered.mapNotNull { connection ->
        val name = names.getValue(connection.id)
        val asOpen = connection.id == offers.openOne
        computerTarget(graph, connection.id, chat = chats?.any { belongs(connection, it) } == true,
            title = if (asOpen) graph.string(R.string.computer_sign_in_open_account).format(name) else name, asOpen = asOpen)
    }
    val unlisted = chats.orEmpty().any { chat -> kept.none { belongs(it, chat) } }
    return ComputerServers(all, all.firstOrNull { it.id == chosen }, unlisted, unclear.map { names.getValue(it.id) }.distinct(), openFirst = unclear.any { it.id == chosen })
}

@Composable
internal fun ComputerSignInEntry(graph: AppGraph, nav: NavHostController, entry: NavBackStackEntry) {
    val route = entry.toRoute<ComputerSignInRoute>()
    val request = viewModel<ComputerSignInRequest>(entry)
    val leave = { if (nav.currentBackStackEntry == entry) nav.popBackStack() }
    val close = {
        request.cancel()
        leave()
    }
    LaunchedEffect(request) {
        if (request.started) return@LaunchedEffect
        val target = computerTarget(graph, route.connectionId, route.onboarding, route.chat)
        // Only a code scanned outside setup looks for its server: setup's is the one it was scanned for, or none.
        val scanned = route.connectionId == null && !route.onboarding && !route.chat
        request.start(graph.computerSignIn, target, if (scanned) suspend { scannedComputerServers(graph) } else null)
    }
    val step = request.step
    // From onboarding there is no Finish page: the walk goes on (or home waits while AI is set up on the computer).
    if (route.onboarding && step is ComputerStep.Finished) {
        LaunchedEffect(Unit) { handedOver(graph, nav, request.onboardingTarget(), leave) }
    }
    // From the chat there is no Finish page either: its card says the computer is waited for.
    if (route.chat && step is ComputerStep.Finished) {
        LaunchedEffect(Unit) {
            route.connectionId?.let { id -> ChatApprovals.approved.update { it + (id to request.computer) } }
            leave()
        }
    }
    // Told only where the page has a place: opened from the signup chat ([com.slopus.happy.analytics.ScreenViews]).
    val back = {
        Analytics.control(Control.Back)
        close()
    }
    BackHandler(onBack = back)
    ComputerSignInScreen(
        step,
        server = request.target?.handle,
        servers = request.servers,
        chosen = request.target?.id,
        unlisted = request.unlisted,
        unclear = request.unclear,
        openFirst = request.openFirst,
        onChoose = request::choose,
        onConfirm = {
            Analytics.control(Control.PairEmojiMatch)
            request.confirm()
        },
        onReject = {
            Analytics.control(Control.PairEmojiMismatch)
            close()
        },
        onRetry = {
            Analytics.control(Control.Retry)
            request.retry()
        },
        onClose = close,
        onBack = back,
        onboarding = route.onboarding,
    )
}

/** A required grant waits for the desktop. An optional one leaves the last step on the phone. */
private suspend fun handedOver(graph: AppGraph, nav: NavHostController, session: AgentSession?, leave: () -> Unit) {
    val driver = session?.onboarding ?: return leave()
    val answer = driver.flow.value.onboarding ?: return leave()
    if (answer.desktopHandoff == null) {
        // Before session-aware handoffs, the phone remembered signing in a computer itself.
        session.onboardingKey?.let(graph.cloudOnboardingMarks::computerSignedIn)
        val gate = answer.gate(OnboardingGate.CONTINUE_ON_COMPUTER)
        if (gate?.requirement == OnboardingGate.Requirement.Required) session.awaitComputerSetup()
    }
    if (graph.agentConnections.accounts.value.any { it.id == session.connectionId && it.awaitsSetup }) {
        if (!nav.popBackStack<HomeRoute>(inclusive = false)) leave()
        return
    }
    leave()
    driver.send(Event.Leave(OnboardingGate.CONTINUE_ON_COMPUTER))
}

/**
 * Signing a computer in, in "Open Happy on your computer"'s frame
 * ([HeroStep]) as the pairing is ([PairingScreen]): "Sign in your
 * computer", the computer's name right under it and its platform under
 * that; "Check that your computer shows the same four emoji", the four
 * emoji at 40 and which server it joins (with several to choose from, a menu
 * of them; They match waits until one is picked), with "They match" and "They don't
 * match" as the pairing's two equal pills; a spinner while it is claimed
 * and again while the server grants; then "Finish on your computer" with
 * Done. A failure says why, with Try again where asking again may help.
 */
@Composable
internal fun ComputerSignInScreen(
    step: ComputerStep,
    server: String?,
    onConfirm: () -> Unit,
    onReject: () -> Unit,
    onRetry: () -> Unit,
    onClose: () -> Unit,
    onboarding: Boolean,
    onBack: () -> Unit = onClose,
    servers: List<ComputerTarget> = emptyList(),
    chosen: String? = null,
    unlisted: Boolean = false,
    unclear: List<String> = emptyList(),
    openFirst: Boolean = false,
    onChoose: (ComputerTarget) -> Unit = {},
) {
    val ink = heroText()
    val secondaryInk = heroText(secondary = true)

    @Composable
    fun Line(text: String, weight: FontWeight? = null, secondary: Boolean = true, modifier: Modifier = Modifier) = Text(
        text,
        style = StartGallerySpec.body.copy(fontWeight = weight),
        color = if (secondary) secondaryInk else ink,
        textAlign = TextAlign.Center,
        modifier = modifier.fillMaxWidth(),
    )

    @Composable
    fun Spinner() = PageProgressIndicator(color = secondaryInk, strokeWidth = 2.dp, modifier = Modifier.size(24.dp).testTag(ComputerSignInTags.SPINNER))

    /** The server it joins, or that one must be picked; a tap lists them. */
    @Composable
    fun ServerChoice(enabled: Boolean) {
        var open by remember { mutableStateOf(false) }
        Box(contentAlignment = Alignment.Center, modifier = Modifier.fillMaxWidth()) {
            Row(
                horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.clip(RoundedCornerShape(12.dp)).clickable(enabled, role = Role.Button) { open = true }
                    .heightIn(min = 48.dp).padding(horizontal = 12.dp).testTag(ComputerSignInTags.SERVER),
            ) {
                Text(
                    if (server != null) stringResource(R.string.computer_sign_in_server, server) else stringResource(
                        when {
                            openFirst -> R.string.computer_sign_in_open_first
                            unlisted -> R.string.computer_sign_in_unlisted_server
                            else -> R.string.computer_sign_in_choose_server
                        },
                    ),
                    style = StartGallerySpec.body.copy(fontWeight = FontWeight.SemiBold), color = ink, textAlign = TextAlign.Center,
                    modifier = Modifier.weight(1f, fill = false),
                )
                Icon(Ionicon.ChevronDown, 16.dp, ink)
            }
            HappyDropdownMenu(expanded = open && enabled, onDismissRequest = { open = false }) {
                servers.forEach { each ->
                    HappyMenuItem(each.handle, selected = each.id == chosen, onClick = {
                        open = false
                        onChoose(each)
                    })
                }
                unclear.forEach { HappyMenuItem(it, onClick = {}, supporting = stringResource(R.string.computer_sign_in_open_first), enabled = false, supportingMaxLines = 3) }
            }
        }
    }

    @Composable
    fun ColumnScope.Request(request: ComputerRequest) {
        HeroTitle(stringResource(R.string.computer_sign_in_title))
        Line(request.name, FontWeight.SemiBold, secondary = false, modifier = Modifier.padding(top = PairingSpec.nameGap).testTag(ComputerSignInTags.NAME))
        Line(request.platform.title)
        Spacer(Modifier.height(PairingSpec.gap))
        Line(stringResource(R.string.computer_sign_in_compare))
        Spacer(Modifier.height(PairingSpec.gap))
        Row(
            horizontalArrangement = Arrangement.spacedBy(16.dp),
            modifier = Modifier.testTag(ComputerSignInTags.EMOJI).semantics { contentDescription = request.emoji.joinToString(" ") },
        ) {
            request.emoji.forEach { Text(it, style = happyTextStyle(fontSize = 40, lineHeight = 52)) }
        }
        if (servers.size > 1 || unclear.isNotEmpty() || server == null && servers.isNotEmpty()) {
            Spacer(Modifier.height(PairingSpec.gap))
            ServerChoice(enabled = step is ComputerStep.Compare)
        } else if (server != null) {
            Spacer(Modifier.height(PairingSpec.gap))
            Line(stringResource(R.string.computer_sign_in_server, server))
        }
    }

    var words: @Composable ColumnScope.() -> Unit = {}
    var actions: @Composable ColumnScope.() -> Unit = {}
    when (step) {
        ComputerStep.Claiming -> words = {
            HeroTitle(stringResource(R.string.computer_sign_in_title))
            Spacer(Modifier.height(PairingSpec.gap))
            Spinner()
        }
        is ComputerStep.Compare -> {
            words = { Request(step.request) }
            actions = {
                HeroActionsTop()
                // Neither is the default: the emoji decide, not the button.
                NeutralAction(stringResource(R.string.pairing_match), onConfirm, ink, Modifier.testTag(ComputerSignInTags.MATCH), enabled = server != null || servers.isEmpty())
                Spacer(Modifier.height(PairingSpec.actionGap))
                NeutralAction(stringResource(R.string.pairing_mismatch), onReject, ink, Modifier.testTag(ComputerSignInTags.MISMATCH))
            }
        }
        is ComputerStep.Granting -> {
            // The words and emoji stay, so nothing moves from Compare.
            words = { Request(step.request) }
            actions = { HeroActionsTop(); Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) { Spinner() } }
        }
        ComputerStep.Finished -> {
            words = {
                HeroTitle(stringResource(R.string.computer_sign_in_finish_title))
                Line(stringResource(R.string.computer_sign_in_finish_body))
            }
            actions = { HeroActionsTop(); RoundButton(stringResource(R.string.pairing_done), onClose, Modifier.testTag(ComputerSignInTags.DONE)) }
        }
        is ComputerStep.Failed -> {
            words = {
                HeroTitle(stringResource(R.string.computer_sign_in_failed))
                Line(if (step.issue == ComputerIssue.Unavailable) networkProblem(R.string.cloud_unreachable, cloud = true) else stringResource(computerIssueText(step.issue)))
            }
            actions = if (step.retry) {
                {
                    HeroActionsTop()
                    RoundButton(stringResource(R.string.team_server_try_again), onRetry, Modifier.testTag(ComputerSignInTags.RETRY))
                    Spacer(Modifier.height(PairingSpec.actionGap))
                    NeutralAction(stringResource(R.string.common_cancel), { Analytics.control(Control.Cancel); onClose() }, ink)
                }
            } else {
                { HeroActionsTop(); RoundButton(stringResource(R.string.common_ok), { Analytics.control(Control.Close); onClose() }, Modifier.testTag(ComputerSignInTags.DONE)) }
            }
        }
    }

    Box(Modifier.fillMaxSize()) {
        HeroStep(words = words, actions = actions)
        if (!onboarding && step !is ComputerStep.Finished) {
            val bars = WindowInsets.systemBars.union(WindowInsets.displayCutout)
            Box(Modifier.windowInsetsPadding(bars.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal))) {
                CloudBar(ink = ink, onBack = onBack, end = null)
            }
        }
    }
}

/** Why signing a computer in stopped, in words. */
internal fun computerIssueText(issue: ComputerIssue): Int = when (issue) {
    ComputerIssue.Invalid -> R.string.computer_sign_in_error_invalid
    ComputerIssue.Unverified -> R.string.computer_sign_in_error_unverified
    ComputerIssue.AlreadyApproved -> R.string.computer_sign_in_error_already_approved
    ComputerIssue.Claimed -> R.string.computer_sign_in_error_claimed
    ComputerIssue.Expired -> R.string.computer_sign_in_error_expired
    ComputerIssue.Cancelled -> R.string.computer_sign_in_error_cancelled
    ComputerIssue.NotFound -> R.string.computer_sign_in_error_not_found
    ComputerIssue.RateLimited -> R.string.computer_sign_in_error_rate_limited
    ComputerIssue.Unavailable -> R.string.cloud_unreachable
    ComputerIssue.Unauthorized -> R.string.computer_sign_in_error_unauthorized
    ComputerIssue.Forbidden -> R.string.computer_sign_in_error_forbidden
    ComputerIssue.Ineligible -> R.string.computer_sign_in_error_ineligible
    ComputerIssue.NoServer -> R.string.computer_sign_in_error_no_server
    ComputerIssue.OpenAccountFirst -> R.string.computer_sign_in_open_first
}
