package com.slopus.happy.ui.connect

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.res.stringResource
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.auth.TERMINAL_URL_PREFIX
import com.slopus.happy.auth.terminalPublicKey
import com.slopus.happy.connection.CloudInvite
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.server
import com.slopus.happy.onboarding.OnboardingGate
import com.slopus.happy.onboarding.Screen
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.connection.CloudCreateRoute
import com.slopus.happy.ui.connection.CloudEmailCodeRoute
import com.slopus.happy.ui.connection.CloudEmailRoute
import com.slopus.happy.ui.connection.CloudInviteRoute
import com.slopus.happy.ui.connection.CloudRoute
import com.slopus.happy.ui.connection.CloudWaitlistRoute
import com.slopus.happy.ui.connection.ComputerSignInRoute
import com.slopus.happy.ui.connection.PairingRoute
import com.slopus.happy.ui.connection.PhoneSignInRoute
import com.slopus.happy.ui.connection.ServerSignInRoute
import com.slopus.happy.ui.gates.CloudOnboardingRoute
import com.slopus.happy.ui.start.InstallDesktopRoute
import kotlinx.coroutines.CompletableDeferred

/** Only a destination goes in the dialog. Codes stay in the scanner or link's original coroutine. */
internal enum class ScanDestination(val message: Int) {
    Pair(R.string.scan_switch_pair),
    Server(R.string.scan_switch_server),
    Phone(R.string.scan_switch_phone),
    Computer(R.string.scan_switch_computer),
    Invite(R.string.scan_switch_invite),
    Terminal(R.string.scan_switch_terminal),
    Content(R.string.scan_switch_content),
}

internal enum class ScanContext(vararg val accepts: ScanDestination) {
    Local(ScanDestination.Pair, ScanDestination.Server),
    Cloud(ScanDestination.Phone, ScanDestination.Computer, ScanDestination.Invite),
    Computer(ScanDestination.Computer),
    Phone(ScanDestination.Phone),
}

/** Scans Add opens itself. The rest pass through [DeepLinkEffect] and are checked there just once. */
internal fun ScanRoute.destination(): ScanDestination? = when (this) {
    is ScanRoute.Pair -> ScanDestination.Pair
    is ScanRoute.SignIn -> ScanDestination.Server
    is ScanRoute.Approve -> if (terminalPublicKey(url) != null) ScanDestination.Terminal else null
    else -> null
}

internal fun DeepLink.destination(): ScanDestination? = when (this) {
    is DeepLink.AgentPairing -> ScanDestination.Pair
    is DeepLink.PhoneSignIn -> code?.let { ScanDestination.Phone }
    is DeepLink.ComputerSignIn -> code?.let { ScanDestination.Computer }
    is DeepLink.CloudServerInvite -> if (invite is CloudInvite) ScanDestination.Invite else null
    is DeepLink.Terminal -> publicKey?.let { terminalPublicKey(TERMINAL_URL_PREFIX + it) }?.let { ScanDestination.Terminal }
    is DeepLink.OnCloudServer, is DeepLink.Instance -> ScanDestination.Content
    else -> null
}

/** The first screen and Add offer a universal scanner before either setup has started. */
internal class ScanSwitch(private val graph: AppGraph, private val nav: NavHostController) {
    private class Question(val destination: ScanDestination) {
        val answer = CompletableDeferred<Boolean>()
    }
    private var question by mutableStateOf<Question?>(null)

    /** Only the active computer step may request an onboarding grant, including via the system camera. */
    fun computerStep(): String? {
        val entry = nav.currentBackStackEntry ?: return null
        if (!entry.destination.hasRoute<CloudOnboardingRoute>()) return null
        val id = entry.toRoute<CloudOnboardingRoute>().connectionId
        val flow = graph.agentSessions.running(id)?.onboarding?.flow?.value ?: return null
        return id.takeIf { flow.screen == Screen.Walking && flow.plan?.current?.kind is OnboardingGate.Kind.ContinueOnComputer }
    }

    private fun context(): ScanContext? = nav.currentDestination?.run {
        when {
            hasRoute<InstallDesktopRoute>() || hasRoute<PairingRoute>() -> ScanContext.Local
            hasRoute<ComputerSignInRoute>() || computerStep() != null -> ScanContext.Computer
            hasRoute<PhoneSignInRoute>() -> ScanContext.Phone
            hasRoute<CloudOnboardingRoute>() || hasRoute<CloudRoute>() || hasRoute<CloudCreateRoute>() ||
                hasRoute<CloudEmailRoute>() || hasRoute<CloudEmailCodeRoute>() || hasRoute<CloudInviteRoute>() ||
                hasRoute<CloudWaitlistRoute>() -> ScanContext.Cloud
            hasRoute<ServerSignInRoute>() -> if (HappyCloud.isServer(graph.serverSignIn.value?.state?.value?.server)) ScanContext.Cloud else ScanContext.Local
            else -> null
        }
    }

    suspend fun allow(destination: ScanDestination?): Boolean {
        val from = context() ?: return true
        if (destination == null || destination in from.accepts) return true
        val entry = nav.currentBackStackEntry
        val ask = Question(destination)
        question?.answer?.complete(false)
        question = ask
        return try {
            ask.answer.await() && nav.currentBackStackEntry == entry && context() == from
        } finally {
            if (question === ask) question = null
        }
    }

    /** Standard two-button alert. Back, outside tap and a replacement link all decline. */
    @Composable
    fun Dialog() {
        val ask = question ?: return
        DisposableEffect(ask) { onDispose { ask.answer.complete(false) } }
        HappyAlert(
            Alert(
                stringResource(R.string.scan_switch_title),
                stringResource(ask.destination.message),
                listOf(
                    AlertButton(stringResource(R.string.common_cancel)),
                    AlertButton(stringResource(R.string.common_continue)) { ask.answer.complete(true) },
                ),
            ),
            onDismiss = { if (question === ask) question = null },
        )
    }
}

@Composable
internal fun rememberScanSwitch(graph: AppGraph, nav: NavHostController): ScanSwitch =
    remember(graph, nav) { ScanSwitch(graph, nav) }.also { it.Dialog() }
