package com.slopus.happy.ui.connection

import com.slopus.happy.ui.knowledge.knowledgeRoutes
import com.slopus.happy.ui.serverprojects.serverProjectRoutes
import com.slopus.happy.ui.automations.automationRoutes
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import com.slopus.happy.ui.widgets.widgetRoutes
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import com.slopus.happy.ui.messaging.messagingRoutes
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import com.slopus.happy.ui.gates.chatGateRoutes
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import com.slopus.happy.ui.gates.cloudOnboardingRoutes
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import com.slopus.happy.ui.vaults.vaultRoutes
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import com.slopus.happy.ui.page
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import androidx.compose.runtime.Composable
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import androidx.compose.runtime.LaunchedEffect
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import androidx.compose.runtime.getValue
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import androidx.compose.runtime.key
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import androidx.compose.runtime.mutableStateOf
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import androidx.compose.runtime.remember
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import androidx.compose.runtime.setValue
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import com.slopus.happy.R
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import androidx.lifecycle.ViewModel
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import androidx.lifecycle.Lifecycle
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import androidx.lifecycle.compose.LifecycleResumeEffect
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import androidx.lifecycle.repeatOnLifecycle
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import androidx.lifecycle.viewmodel.compose.viewModel
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import androidx.navigation.NavGraphBuilder
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import androidx.navigation.NavHostController
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import androidx.navigation.toRoute
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import com.slopus.happy.onboarding.Event
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import com.slopus.happy.AppGraph
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import com.slopus.happy.analytics.AnalyticsAccounts
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import com.slopus.happy.analytics.OnboardingStep
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import com.slopus.happy.analytics.OnboardingStepShown
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import com.slopus.happy.connection.PairingStart
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import com.slopus.happy.connection.AgentConnection
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import com.slopus.happy.connection.ServerAccess
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import com.slopus.happy.connection.PairingFlow
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import com.slopus.happy.connection.PairingState
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import com.slopus.happy.connection.ServerInvite
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import com.slopus.happy.connection.ServerSignInFlow
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import com.slopus.happy.connection.ServerSignInState
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import com.slopus.happy.connection.server
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import com.slopus.happy.ui.artifacts.artifactRoutes
import com.slopus.happy.ui.content.contentRoutes
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import com.slopus.happy.ui.spaces.spaceRoutes
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import com.slopus.happy.ui.feed.feedRoutes
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import com.slopus.happy.ui.inbox.inboxRoutes
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import com.slopus.happy.ui.monitor.systemMonitorRoutes
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import com.slopus.happy.ui.pipelines.pipelineRoutes
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import com.slopus.happy.ui.plugins.pluginRoutes
import com.slopus.happy.ui.policies.policyRoutes
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import com.slopus.happy.ui.surfaces.surfaceRoutes
import com.slopus.happy.ui.knowledge.knowledgeRoutes
import kotlinx.serialization.Serializable

/**
 * Pairing an agent over Happy Protocol V2. Carries no code: the code is a
 * secret and a route is saved with the back stack, so the pairing itself
 * waits in [AppGraph.agentPairing].
 */
@Serializable data object PairingRoute

/**
 * Signing in to a team server (edge SSO). Carries nothing: the sign-in's
 * PKCE verifier is a secret, so it waits in [AppGraph.serverSignIn].
 */
@Serializable data object ServerSignInRoute

/**
 * The waitlist of Happy Cloud server [connectionId], kept on the phone
 * while it keeps its member waiting: the joined waitlist page, from its
 * row in Your servers, or ([closes]) the account menu's row, over home,
 * with a ✕. Never the start screen's Sign up, which is Happy Cloud's
 * sign-in whatever is kept.
 */
@Serializable data class CloudWaitlistRoute(val connectionId: String, val closes: Boolean = false)

/** Opens [CloudWaitlistRoute] over home with its ✕ (the account menu's waitlist row); null where nothing provides it (tests). */
val LocalCloudWaitlist: androidx.compose.runtime.ProvidableCompositionLocal<((String) -> Unit)?> = androidx.compose.runtime.compositionLocalOf { null }

/**
 * Where a scanned team server code goes to be signed in to (the only way
 * a phone adds one), provided at the app's root; null where nothing can.
 */
val LocalServerSignIn: androidx.compose.runtime.ProvidableCompositionLocal<((ServerInvite) -> Boolean)?> = androidx.compose.runtime.compositionLocalOf { null }

/** The Protocol V2 screens, signed in or out. HappyApp's NavHost calls this once. */
fun NavGraphBuilder.agentConnectionRoutes(graph: AppGraph, nav: NavHostController) {
    page<PairingRoute> { Pairing(graph, nav) }
    page<ServerSignInRoute> { ServerSignIn(graph, nav) }
    page<CloudWaitlistRoute> { entry -> CloudWaitlistPage(graph, nav, entry.toRoute<CloudWaitlistRoute>()) }
    cloudRoutes(graph, nav)
    artifactRoutes(graph, nav)
    spaceRoutes(graph, nav)
    pluginRoutes(graph, nav)
    policyRoutes(graph, nav)
    pipelineRoutes(graph, nav)
    automationRoutes(graph, nav)
    widgetRoutes(graph, nav)
    knowledgeRoutes(graph, nav)
    serverProjectRoutes(graph, nav)
    messagingRoutes(graph, nav)
    cloudOnboardingRoutes(graph, nav)
    chatGateRoutes(graph, nav)
    feedRoutes(graph, nav)
    inboxRoutes(graph, nav)
    surfaceRoutes(graph, nav)
    vaultRoutes(graph, nav)
    systemMonitorRoutes(graph, nav)
    contentRoutes(graph, nav)
}

/**
 * A waitlisted server's page ([CloudWaitlistRoute]): joined, asked again
 * at once, every 5 s while shown and on coming back
 * ([AgentConnections.recheckAccess]). Let in, it closes and the server
 * opens, signed in already, as any connection; gone, it closes.
 */
@Composable
private fun CloudWaitlistPage(graph: AppGraph, nav: NavHostController, route: CloudWaitlistRoute) {
    val agents by graph.agentConnections.accounts.collectAsStateWithLifecycle()
    val connection = agents.firstOrNull { it.id == route.connectionId }
    // Kept as it leaves, so the page doesn't change look on its way out.
    val shown = com.slopus.happy.ui.settings.rememberLast(connection)
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    var left by remember { mutableStateOf(false) }
    LaunchedEffect(connection, lifecycle) {
        if (connection?.waitlisted == true && !connection.sessionEnded || left) return@LaunchedEffect
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            if (left) return@repeatOnLifecycle
            left = true
            nav.popBackStack()
            // Let in, or its own sign-in ended (never the Happy Cloud account's): onboarding, or that server's sign-in again.
            if (connection?.access == ServerAccess.Active || connection?.sessionEnded == true) nav.continueCloudWaitlist(graph, connection)
        }
    }
    OnboardingStepShown(OnboardingStep.Waitlist.takeIf { connection?.waitlisted == true }, surface = { graph.signInSurface() }, account = { graph.analyticsAccount(route.connectionId) })
    if (connection?.waitlisted == true) PollWhileShown { graph.agentConnections.recheckAccess(route.connectionId) }
    val server = shown?.server ?: return
    CloudWaitlistJoined(graph, nav, HappyCloud.serverName(server).orEmpty(), closes = route.closes) { nav.popBackStack() }
}

/** A reserved handle is already done. Ask for Profile only if sign-in hasn't identified a member yet. */
internal fun NavHostController.continueCloudWaitlist(graph: AppGraph, connection: AgentConnection) {
    val server = connection.server ?: return
    if (connection.sessionEnded) {
        graph.startServerSignIn(server, replacing = connection.id)
        navigate(ServerSignInRoute) { launchSingleTop = true }
    } else {
        graph.agentSessions.session(connection.id)?.onboarding?.send(Event.Opened(joined = true))
        if (graph.openAccount.value.id == connection.id) {
            popBackStack<com.slopus.happy.ui.HomeRoute>(inclusive = false)
            if (connection.needsKeptCloudProfile) {
                graph.startServerSignIn(server, replacing = connection.id, resumeWaitlist = true)
                navigate(ServerSignInRoute) { launchSingleTop = true }
            }
        } else graph.open(connection.id)
    }
}

/** Starts pairing [code] and shows it, over whatever screen is up. */
fun NavHostController.connectAgent(graph: AppGraph, code: String, start: PairingStart) {
    graph.startAgentPairing(code, start)
    navigate(PairingRoute) { launchSingleTop = true }
}

@Composable
private fun Pairing(graph: AppGraph, nav: NavHostController) {
    val holder = viewModel { PairingHolder(graph) }
    // A second code opened while this screen is up replaces the pairing in place.
    val flow by graph.agentPairing.collectAsStateWithLifecycle()
    LaunchedEffect(flow) { flow?.let { holder.flow = it } }
    val state = key(flow) { flow?.state?.collectAsStateWithLifecycle()?.value }
    PairingScreen(
        state = state,
        onConfirm = { flow?.confirm() },
        onReject = { flow?.reject() },
        onBack = { nav.popBackStack() },
        // A failed pairing's Done just leaves. A kept one opens by itself (AppGraph.startAgentPairing) and its home
        // replaces this stack; one that didn't has Done, which opens it.
        onDone = { if (state is PairingState.Paired) flow?.reopen() else nav.popBackStack() },
    )
    // Kept and already the open account, so its stack isn't replaced: its home, not this page.
    val open by graph.openAccount.collectAsStateWithLifecycle()
    val paired = (state as? PairingState.Paired)?.account?.id
    LaunchedEffect(paired, open) {
        if (paired != null && (open as? com.slopus.happy.OpenAccount.Agent)?.id == paired) nav.popBackStack<com.slopus.happy.ui.HomeRoute>(inclusive = false)
    }
}

/**
 * The pairing this screen shows, kept by its back stack entry: popping the
 * screen, by Back, a failed one's Done or the system, rejects a pairing
 * that hadn't finished. Recomposition and configuration changes don't.
 */
private class PairingHolder(private val graph: AppGraph) : ViewModel() {
    var flow: PairingFlow? = graph.agentPairing.value

    override fun onCleared() {
        flow?.let(graph::endAgentPairing)
    }
}

/**
 * The team server a scanned code names (contract §8): opens the connection
 * already on that installation, adding nothing; otherwise starts signing
 * in to it, and shows that. False, with nothing asked or kept, for a new
 * server under a path prefix, which connections can't reach yet.
 */
fun NavHostController.signInToServer(graph: AppGraph, invite: ServerInvite): Boolean {
    val known = graph.agentConnections.accounts.value.firstOrNull { it.instanceId == invite.instanceId }
    if (known != null) {
        // Already the open one, so its stack isn't replaced: its home, not the screen the code was scanned from.
        if (graph.openAgentId.value == known.id) {
            com.slopus.happy.analytics.OnboardingSteps.pairClosed()
            popBackStack<com.slopus.happy.ui.HomeRoute>(inclusive = false)
        } else graph.open(known.id)
        return true
    }
    val origin = invite.origin ?: return false
    graph.startServerSignIn(origin.value, instanceId = invite.instanceId)
    navigate(ServerSignInRoute) { launchSingleTop = true }
    return true
}

/** Signs [replacing], the team server at [address], in again, and shows it. */
fun NavHostController.signInToServerAgain(graph: AppGraph, address: String, replacing: String) {
    val needsProfile = graph.agentConnections.accounts.value.any { it.id == replacing && it.needsKeptCloudProfile }
    graph.startServerSignIn(address, replacing, resumeWaitlist = needsProfile)
    navigate(ServerSignInRoute) { launchSingleTop = true }
}

@Composable
private fun ServerSignIn(graph: AppGraph, nav: NavHostController) {
    val holder = viewModel { ServerSignInHolder(graph) }
    val flow by graph.serverSignIn.collectAsStateWithLifecycle()
    LaunchedEffect(flow) { flow?.let { holder.flow = it } }
    val state = key(flow) { flow?.state?.collectAsStateWithLifecycle()?.value } ?: ServerSignInState.Checking("")
    val context = androidx.compose.ui.platform.LocalContext.current
    val dark = com.slopus.happy.ui.theme.HappyTheme.colors.dark
    LaunchedEffect(state is ServerSignInState.NeedsName, flow) {
        if (state is ServerSignInState.NeedsName) flow?.keptWaitlistId?.let { graph.agentConnections.dismissWaitlistNotice(it) }
    }
    LaunchedEffect(state) {
        val done = state as? ServerSignInState.Done ?: return@LaunchedEffect
        val server = done.account.server
        // A Happy Cloud server new to the phone is a join: it ends where the server lands it.
        val joined = flow?.replacing == null || flow?.keptWaitlistId != null
        if (HappyCloud.isServer(server) && (joined || done.profiled)) {
            graph.agentSessions.session(done.account.id)?.onboarding?.send(Event.Opened(joined, done.profiled))
        }
        // The name is in and the server kept: a picture that didn't go up is said, and can be added later.
        if (done.photoFailed) android.widget.Toast.makeText(context, R.string.cloud_profile_photo_failed, android.widget.Toast.LENGTH_LONG).show()
        // Signed in again: back where the person was. A new server opens, as a new agent does, and so
        // does another member's connection, which took the place of the one signed in again on.
        if (flow?.replacing == done.account.id) nav.popBackStack()
        if (graph.openAgentId.value != done.account.id) graph.open(done.account.id)
        // The open one, signed in to as if it were new: its home, as any other server's.
        else if (flow?.replacing != done.account.id) nav.popBackStack<com.slopus.happy.ui.HomeRoute>(inclusive = false)
    }
    // A Happy Cloud server's token is the account's: signed out of it, the account's sign-in opens over this screen, and
    // the server's sign-in goes on once it is back signed in. Back from there without signing in, this screen goes too.
    val account = graph.cloudAccount
    val awaiting = state is ServerSignInState.AccountRequired
    LifecycleResumeEffect(flow, awaiting) {
        if (awaiting && account != null) when {
            account.signedIn() -> flow?.retry()
            holder.askedAccount === flow -> nav.popBackStack()
            else -> {
                holder.askedAccount = flow
                nav.navigate(CloudRoute) { launchSingleTop = true }
            }
        }
        onPauseOrDispose {}
    }
    val openBrowser = { flow?.browserUrl()?.let { url -> openSignInPage(context, url, dark) }; Unit }
    // Kept once known: Done no longer names the server, and the screen must not change look as it leaves.
    state.server?.let { holder.cloud = HappyCloud.handle(it) }
    val cloud = holder.cloud
    // Any Happy Cloud server that keeps its member waiting: its waitlist page, joined, asked again as Happy Cloud's
    // waitlist is, Pair my computer over it meanwhile; in, its onboarding. Banned is its own.
    val waitlisted = (state as? ServerSignInState.Restricted)?.access == com.slopus.happy.connection.ServerAccess.Waitlisted
    state.server?.takeIf { waitlisted && HappyCloud.isServer(it) }?.let { holder.reserved = it }
    val reserved = holder.reserved
    val banned = (state as? ServerSignInState.Restricted)?.access == com.slopus.happy.connection.ServerAccess.Banned
    // A team server's sign-in; a Happy Cloud server's is no step of its own, but its waitlist is.
    OnboardingStepShown(
        when {
            cloud != null && state is ServerSignInState.NeedsName -> null
            reserved != null && !banned && state !is ServerSignInState.Failed -> OnboardingStep.Waitlist
            state is ServerSignInState.Restricted -> OnboardingStep.Waitlist.takeIf { waitlisted }
            cloud != null -> null
            else -> OnboardingStep.ServerSignIn
        },
        surface = { flow?.began ?: graph.signInSurface() },
        // Once kept on its waitlist, the server's own connection; before, its kind with no ids.
        account = { flow?.keptWaitlistId?.let(graph::analyticsAccount) ?: AnalyticsAccounts.server(reserved ?: state.server) },
    )
    if (cloud != null && state is ServerSignInState.NeedsName) return CloudProfile(graph, flow, state, onBack = { nav.popBackStack() })
    if (reserved != null && !banned && state !is ServerSignInState.Failed) {
        val joined = state is ServerSignInState.Restricted
        if (joined) PollWhileShown { flow?.recheck() }
        return CloudWaitlistJoined(graph, nav, HappyCloud.serverName(reserved).orEmpty(), joining = !joined) { nav.popBackStack() }
    }
    if (state is ServerSignInState.Restricted) {
        CloudAccessScreen(state.access, onCheck = { flow?.recheck() }, onBack = { nav.popBackStack() })
        return
    }
    if (cloud != null) {
        CloudConnectingScreen(
            handle = cloud,
            failed = (state as? ServerSignInState.Failed)?.reason,
            onRetry = {
                // The account's session ended on the way: its sign-in, not the same refusal again.
                val kept = graph.agentConnections.accounts.value.firstOrNull { it.id == flow?.keptWaitlistId && it.sessionEnded }
                if (kept?.server != null) {
                    graph.startServerSignIn(kept.server, replacing = kept.id)
                } else if (account != null && (state as? ServerSignInState.Failed)?.reason == com.slopus.happy.connection.ServerAuthException.Reason.SignInRequired && !account.signedIn()) {
                    holder.askedAccount = null
                    if (flow?.awaitAccount() != true) nav.navigate(CloudRoute) { popUpTo<ServerSignInRoute> { inclusive = true }; launchSingleTop = true }
                } else {
                    flow?.retry()
                }
            },
            onBack = { nav.popBackStack() },
        )
        return
    }
    ServerSignInScreen(
        state = state,
        onOpenBrowser = { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.ServerSignInSignIn); openBrowser() },
        onSubmitName = { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.ServerSignInContinue); flow?.submitName(it) },
        onRetry = { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.Retry); flow?.retry() },
        onBack = { nav.popBackStack() },
    )
}

/**
 * The authorization page in a Custom Tab (RFC 8252: the system browser,
 * never a WebView), so the person's SSO session and password manager are
 * there; where no browser has Custom Tabs, the default browser.
 */
internal fun openSignInPage(context: android.content.Context, url: String, dark: Boolean) {
    val intent = androidx.browser.customtabs.CustomTabsIntent.Builder()
        .setShowTitle(true)
        .setColorScheme(if (dark) androidx.browser.customtabs.CustomTabsIntent.COLOR_SCHEME_DARK else androidx.browser.customtabs.CustomTabsIntent.COLOR_SCHEME_LIGHT)
        .build()
    try {
        intent.launchUrl(context, android.net.Uri.parse(url))
    } catch (_: android.content.ActivityNotFoundException) {
        android.widget.Toast.makeText(context, R.string.team_server_no_browser, android.widget.Toast.LENGTH_LONG).show()
    }
}

/** The sign-in this screen shows, kept by its back stack entry; popping the screen ends it. */
private class ServerSignInHolder(private val graph: AppGraph) : ViewModel() {
    var flow: ServerSignInFlow? = graph.serverSignIn.value

    /** The sign-in the Happy Cloud account's sign-in was opened for ([ServerSignInState.AccountRequired]): back from it still signed out, it is given up. */
    var askedAccount: ServerSignInFlow? = null

    /** A Happy Cloud server's `@name`, drawn as [CloudConnectingScreen]; null for any other server. */
    var cloud: String? = null

    /** The Happy Cloud server, once it said it keeps its member waiting: its waitlist page from then on. */
    var reserved: String? = null

    override fun onCleared() {
        flow?.let(graph::endServerSignIn)
    }
}
