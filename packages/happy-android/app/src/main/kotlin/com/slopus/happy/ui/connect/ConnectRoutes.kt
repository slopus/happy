package com.slopus.happy.ui.connect

import com.slopus.happy.ui.connection.openPhoneSignIn
import com.slopus.happy.ui.connection.openComputerSignIn
import com.slopus.happy.ui.connection.CloudInviteRoute
import com.slopus.happy.ui.connection.CloudInviteWatch
import com.slopus.happy.ui.connection.CloudInvites
import com.slopus.happy.connection.PairingStart
import com.slopus.happy.ui.components.LocalOverlays
import com.slopus.happy.ui.guest.GuestChatEntry
import com.slopus.happy.ui.guest.GuestChatRoute
import com.slopus.happy.ui.page
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import androidx.compose.ui.res.stringResource
import com.slopus.happy.AppGraph
import com.slopus.happy.OpenAccount
import com.slopus.happy.R
import com.slopus.happy.auth.AuthState
import com.slopus.happy.auth.approveTerminal
import com.slopus.happy.auth.TERMINAL_URL_PREFIX
import com.slopus.happy.connection.CloudAccount
import com.slopus.happy.ui.connection.CloudEmailCodeRoute
import com.slopus.happy.ui.connection.CloudEmailRoute
import com.slopus.happy.ui.connection.ConnectRoute
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import com.slopus.happy.ui.HomeRoute
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable

/** Tapped links use a saved account when available. A terminal scanned from Add always requests a new one. */
@Serializable data class TerminalRoute(val publicKey: String? = null, val start: PairingStart = PairingStart.OpenedLink)

/** terminal/connect.tsx: the CLI's web link, opened in the app. */
@Serializable data object TerminalWebRoute

/** The signed-in connect screens. HappyApp's NavHost calls this once. */
fun NavGraphBuilder.connectRoutes(graph: AppGraph, nav: NavHostController) {
    page<TerminalRoute> { entry ->
        val (publicKey, start) = entry.toRoute<TerminalRoute>()
        val addAccount = start != PairingStart.OpenedLink
        val scope = rememberCoroutineScope()
        val open by graph.openAccount.collectAsStateWithLifecycle()
        val registry by graph.accountStore.registry.collectAsStateWithLifecycle()
        // The open Happy account approves it; with none on the phone (DeepLinkEffect), Accept makes one for it, as Add does.
        val connect = rememberTerminalConnect(
            approve = { url ->
                val account = graph.auth.state.value as? AuthState.SignedIn
                if (!addAccount && account != null) {
                    approveTerminal(graph.authApi, account.credentials, account.encryption, url)
                } else {
                    createAccountForTerminal(graph.auth, graph.authApi, url, graph.signInSurface())
                }
            },
            onSuccess = { nav.popBackStack() },
        )
        val display = registry.entry((open as? OpenAccount.Happy)?.id)?.display
        TerminalConfirmScreen(
            publicKey = publicKey,
            connecting = connect.isLoading,
            onAccept = {
                if (publicKey != null) scope.launch { connect.processAuthUrl(TERMINAL_URL_PREFIX + publicKey) }
            },
            onReject = { nav.popBackStack() },
            account = if (!addAccount && open is OpenAccount.Happy) {
                display?.name ?: display?.username?.let { "@$it" } ?: stringResource(R.string.account_kind_cli)
            } else {
                stringResource(R.string.account_kind_new_cli_account)
            },
        )
    }
    page<TerminalWebRoute> { TerminalWebScreen(onBack = { nav.popBackStack() }) }
    page<GuestChatRoute> { entry -> GuestChatEntry(nav, entry.toRoute()) }
}

/**
 * Takes links from [DeepLinks] once the screens are up and opens their
 * screen over the current one; Home goes back to Home. Signed out, only
 * the screens that work without an account open (happy-app pushes the
 * others too, onto screens with nothing loaded); the rest are dropped.
 * Session links go to [onOpenSession], which the chat screen provides;
 * without it they are dropped too. Protocol V2 pairing codes open signed
 * in or out, through [LocalAgentPairing]. Happy URLs (edge SSO §7) go to
 * [onHappyLink] ([com.slopus.happy.ui.connection.HappyLinks.take]), signed
 * in or out; one waiting for a connection to open is left for that
 * connection's stack ([openConnection] is this one's). Any menu, sheet or
 * dialog up ([LocalOverlays]) is put away before a link opens.
 *
 * A terminal link is a Happy CLI account's, and is never dropped: with no
 * Happy account open (an agent connection, or none) [openHappyAccount]
 * opens the one it goes to ([com.slopus.happy.accounts.AccountRegistry.forTerminal])
 * and that account's stack takes it; with none on the phone, it is
 * confirmed here and a new account made for it.
 *
 * A Happy Cloud invite opens on its invite wherever the build has Happy
 * Cloud ([cloudInvites]), Settings' switch on or off, and takes the place
 * of one already up, with whatever sign-in that one had started. The
 * invite screen is told of every change to the back stack from here
 * ([CloudInviteWatch]), which is how its consent ends with the screen
 * that carried it. `happy://cloud/servers` opens Happy Cloud the same way
 * ([onCloudServers], which such a build gives), signed in or out, whatever
 * the switch says.
 */
@Composable
fun DeepLinkEffect(
    nav: NavHostController,
    signedIn: Boolean,
    onOpenSession: ((String) -> Unit)? = null,
    openConnection: String? = null,
    onHappyLink: ((DeepLink) -> Unit)? = null,
    openHappyAccount: () -> Boolean = { false },
    cloudInvites: Boolean = false,
    onCloudServers: (() -> Unit)? = null,
    onCloudServer: ((String) -> Unit)? = null,
    requiredAccount: CloudAccount? = null,
) {
    val pending by DeepLinks.pending.collectAsStateWithLifecycle()
    val connectAgent = LocalAgentPairing.current
    val overlays = LocalOverlays.current
    val scanSwitch = LocalAddFlow.current?.scanSwitch
    // The invite screen hears of the back stack as it changes, from the moment there is one.
    if (cloudInvites) CloudInviteWatch(nav)
    val pairing = pending?.takeIf { requiredAccount != null && it.requiresWelcomeSignIn() }
    // Bind a held offer to the Add that received it. Leaving Add must discard the offer,
    // even if a different account remains signed in on the screen underneath.
    val addEntry = remember(nav, pairing) {
        pairing?.let { runCatching { nav.getBackStackEntry<ConnectRoute>() }.getOrNull() }
    }
    if (addEntry != null && pairing != null) DisposableEffect(addEntry, pairing) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_DESTROY) DeepLinks.consume(pairing)
        }
        addEntry.lifecycle.addObserver(observer)
        onDispose { addEntry.lifecycle.removeObserver(observer) }
    }
    val gate = requiredAccount?.takeIf { pairing != null && (addEntry != null || (!signedIn && openConnection == null)) }
    val accountState = gate?.state?.collectAsStateWithLifecycle()?.value
    LaunchedEffect(pending, signedIn, cloudInvites, gate, accountState) {
        val link = pending ?: return@LaunchedEffect
        // Leave the original link only in the existing in-memory inbox. A newer offer supersedes it.
        if (gate != null) {
            if (addEntry?.lifecycle?.currentState == Lifecycle.State.DESTROYED) {
                DeepLinks.consume(link)
                return@LaunchedEffect
            }
            if (!gate.signedIn()) return@LaunchedEffect
            // Email verification pops both email pages once it has installed the session.
            nav.currentBackStackEntryFlow.first { !it.destination.hasRoute<CloudEmailCodeRoute>() && !it.destination.hasRoute<CloudEmailRoute>() }
            if (!gate.hasValidSession() || DeepLinks.pending.value !== link) return@LaunchedEffect
        }
        if (link is DeepLink.OnConnection && link.connectionId != openConnection) return@LaunchedEffect
        if (link is DeepLink.Shared && link.connectionId != null && link.connectionId != openConnection) return@LaunchedEffect
        if (scanSwitch?.allow(link.destination()) == false) {
            DeepLinks.consume(link)
            return@LaunchedEffect
        }
        // Whatever is over the stack (a menu, a sheet, a dialog) goes first, animated, and the link
        // opens once it has (iOS clearedForLink, 78fa78cf9): nothing stays over the screen it opens,
        // nor comes back open when Back reveals the page under it. A newer link restarts this.
        overlays?.clear()
        // Left waiting for the account that opens: its stack takes it.
        if (link is DeepLink.Terminal) {
            if (link.validKey != null && !signedIn && openHappyAccount()) return@LaunchedEffect
            if (DeepLinks.consume(link)) nav.navigate(TerminalRoute(link.validKey))
            return@LaunchedEffect
        }
        if (!DeepLinks.consume(link)) return@LaunchedEffect
        if (link is DeepLink.Instance || link is DeepLink.OnCloudServer || link is DeepLink.OnConnection || link is DeepLink.Shared) {
            onHappyLink?.invoke(link)
            return@LaunchedEffect
        }
        if (link is DeepLink.PhoneSignIn) {
            if (cloudInvites) nav.openPhoneSignIn(link.code)
            return@LaunchedEffect
        }
        // Signed in or not: with no Happy Cloud server here to sign the computer in to, its screen says so.
        if (link is DeepLink.ComputerSignIn) {
            if (cloudInvites) {
                val step = scanSwitch?.computerStep()
                nav.openComputerSignIn(link.code, step, onboarding = step != null)
            }
            return@LaunchedEffect
        }
        if (link is DeepLink.AgentPairing) {
            connectAgent?.invoke(link.code, PairingStart.OpenedLink)
            return@LaunchedEffect
        }
        // A guest chat needs no account, and is no account's: it opens over whatever is up.
        if (link is DeepLink.GuestInvite) {
            nav.navigate(GuestChatRoute(link.url))
            return@LaunchedEffect
        }
        // A Happy Cloud invite is the Cloud account's, not the open one's: it opens signed in or out, and
        // whatever Settings' switch says, which only hides Cloud's ways in. Dropped only by a build
        // without Happy Cloud. An invite already on the stack is the one screen there is: this link
        // goes back to it, over any sign-in it had started, and replaces what it shows.
        if (link is DeepLink.CloudServerInvite) {
            if (!cloudInvites) return@LaunchedEffect
            CloudInvites.offer(link.invite)
            nav.navigate(CloudInviteRoute) {
                popUpTo<CloudInviteRoute>()
                launchSingleTop = true
            }
            return@LaunchedEffect
        }
        // The Cloud account's servers, as its invites are its own: with or without an account in the app.
        if (link is DeepLink.CloudServers) {
            onCloudServers?.invoke()
            return@LaunchedEffect
        }
        if (link is DeepLink.CloudServer) {
            onCloudServer?.invoke(link.name)
            return@LaunchedEffect
        }
        if (!signedIn) {
            if (link is DeepLink.Screen && link.signedOut) nav.navigate(link.route)
            return@LaunchedEffect
        }
        when (link) {
            DeepLink.TerminalWeb -> nav.navigate(TerminalWebRoute)
            is DeepLink.Session -> onOpenSession?.invoke(link.id)
            is DeepLink.Screen -> nav.navigate(link.route)
            DeepLink.Home -> nav.popBackStack(HomeRoute, inclusive = false)
            is DeepLink.PhoneSignIn, is DeepLink.AgentPairing, is DeepLink.Instance, is DeepLink.OnCloudServer, is DeepLink.OnConnection, is DeepLink.Shared, is DeepLink.GuestInvite, is DeepLink.CloudServerInvite, is DeepLink.CloudServer, DeepLink.CloudServers -> Unit
        }
    }
}
