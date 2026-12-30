package com.slopus.happy.ui.connect

import com.slopus.happy.analytics.AnalyticsReasons
import com.slopus.happy.analytics.OnboardingSteps
import com.slopus.happy.connection.PairingStart
import android.util.Log
import androidx.compose.runtime.Composable
import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.stringResource
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.analytics.OnboardingSurface
import com.slopus.happy.analytics.SignInMethod
import com.slopus.happy.auth.AuthApi
import com.slopus.happy.auth.AuthRepository
import com.slopus.happy.auth.AuthState
import com.slopus.happy.auth.InvalidLinkException
import com.slopus.happy.auth.TERMINAL_URL_PREFIX
import com.slopus.happy.auth.approveAccountLink
import com.slopus.happy.auth.approveTerminal
import com.slopus.happy.auth.terminalPublicKey
import com.slopus.happy.crypto.AccountLink
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.components.Prompt
import com.slopus.happy.ui.components.PromptModal
import com.slopus.happy.ui.components.PromptInputType
import com.slopus.happy.connection.ServerInvite
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/**
 * One connect flow on screen: scan a QR code or take a pasted link, approve
 * it, and say so. [rememberTerminalConnect] and [rememberAccountLink] make
 * them; each shows its own alerts while it is composed.
 */
@Stable
class ConnectFlow internal constructor(
    private val kind: ConnectKind,
    private val scope: CoroutineScope,
) {
    /** A link is being approved (the hooks' `isLoading`). */
    var isLoading by mutableStateOf(false)
        internal set

    internal var alert by mutableStateOf<Alert?>(null)
    internal var errorTitle = ""
    internal var okTitle = ""
    internal var messages = ScanMessages()
    internal var scanner: QrScanner = QrScanner { ScanResult.Cancelled }

    /** What the scanner's ⋮ offers (Add's other ways in); empty, no ⋮. */
    internal var request = ScanRequest()

    /** Restore or the server, picked from the scanner's ⋮; a pasted link is the flow's own prompt. */
    internal var onWay: (ScannerWay) -> Unit = {}
    internal var connectAgent: ((String, PairingStart) -> Unit)? = null

    /**
     * A team server's code, from any scanner: opens that server or signs in
     * to it (edge SSO §8). False when it can't: a new server under a path
     * prefix.
     */
    internal var signInToServer: ((ServerInvite) -> Boolean)? = null

    /** Asked before a terminal code is approved; false leaves it (the migration screen's Happy server code). */
    internal var confirmTerminal: (suspend () -> Boolean)? = null

    /** Alternative to a scan failure alert outside Add, which always asks for a link. */
    internal var onUnavailable: (() -> Unit)? = null

    /** The open Add prompt keeps the scanner's terminal approval policy until paste or cancellation. */
    internal var linkPrompt by mutableStateOf<((String) -> Unit)?>(null)
    fun enterLink(confirmNewTerminal: ((TerminalRoute) -> Unit)? = null) {
        opens()
        linkPrompt = { connectWithUrl(it, confirmNewTerminal) }
    }

    /** The scanner or the prompt opens, over whatever its screen was still reading. */
    internal var opens: () -> Unit = {}

    internal var process: suspend (String) -> Boolean = { false }
    internal var scanSwitch: ScanSwitch? = null
    private var scanning = false

    /**
     * connectTerminal / connectAccount: opens the scanner and routes the
     * code it reads ([open]). Only a cancel does nothing. Unlike happy-app,
     * a code of another kind or a failed scan says so. [request]: what the
     * scanner shows, this flow's own unless a screen asks otherwise (Happy
     * Cloud's Scan an invite, through the app's one Add flow).
     */
    fun scan(request: ScanRequest = this.request, confirmNewTerminal: ((TerminalRoute) -> Unit)? = null) {
        if (scanning) return
        scanning = true
        opens()
        scope.launch {
            try {
                when (val result = scanner.scan(request)) {
                    // Back on the screen it opened over, nothing read.
                    ScanResult.Cancelled -> OnboardingSteps.pairClosed()
                    is ScanResult.Chose -> if (result.way == ScannerWay.EnterLink) enterLink(confirmNewTerminal) else onWay(result.way)
                    is ScanResult.Failed -> if (kind == ConnectKind.Add) enterLink(confirmNewTerminal) else onUnavailable?.invoke() ?: run { alert = errorAlert(messages.failure(result.reason)) }
                    is ScanResult.Scanned -> open(ScanRoute.of(result.value, kind), PairingStart.Scan, confirmNewTerminal)
                }
            } finally {
                scanning = false
            }
        }
    }

    /**
     * connectWithUrl: a pasted link, routed by [ScanRoute] as the same code
     * read by the camera is, so typing a terminal link into Link New Device
     * names the screen it belongs to instead of calling it invalid. Two
     * read differently: a link of no kind this app knows is "Invalid
     * authentication URL", since nothing was scanned, and a team server's
     * is refused, since one is taken only from the camera.
     */
    fun connectWithUrl(url: String, confirmNewTerminal: ((TerminalRoute) -> Unit)? = null) {
        scope.launch { open(ScanRoute.of(url, kind, pasted = true), PairingStart.PasteLink, confirmNewTerminal) }
    }

    /**
     * A scanned code, where [ScanRoute] sends it, the table every scanner
     * shares: this flow's own is approved, a pairing code pairs, a server's
     * code signs in to it, a Happy Cloud invite opens on its invite and a
     * link to what a server holds on that server, as the same link from
     * anywhere else does, and anything else is an alert
     * naming where it belongs.
     */
    internal suspend fun open(route: ScanRoute, start: PairingStart, confirmNewTerminal: ((TerminalRoute) -> Unit)? = null) {
        if (scanSwitch?.allow(route.destination()) == false) {
            OnboardingSteps.pairClosed()
            return
        }
        when (route) {
            is ScanRoute.Approve -> when {
                // A neutral scan has no previous setup choice. Show the same consent as a tapped
                // terminal link, but Add must never grant access to the account already open.
                kind == ConnectKind.Add && confirmNewTerminal != null -> {
                    if (terminalPublicKey(route.url) == null) alert = errorAlert(messages.invalidUrl)
                    else confirmNewTerminal(TerminalRoute(route.url.removePrefix(TERMINAL_URL_PREFIX), start))
                }
                kind == ConnectKind.Account || confirmTerminal?.invoke() != false -> process(route.url)
            }
            is ScanRoute.Pair -> connectAgent?.invoke(route.code, start) ?: run { alert = errorAlert(messages.pairingUnavailable) }
            is ScanRoute.SignIn -> {
                val signIn = signInToServer
                when {
                    // Only outside the app's root, which always provides it.
                    signIn == null -> alert = errorAlert(messages.notHappy)
                    // Opened if connected already; else, under a path prefix, not reachable yet.
                    !signIn(route.invite) -> alert = errorAlert(messages.serverAtPath)
                }
            }
            // Neither is a pairing: its own screen opens, and onboarding's steps are told again.
            is ScanRoute.PhoneSignIn -> {
                OnboardingSteps.pairClosed()
                DeepLinks.offer(DeepLink.PhoneSignIn(route.code))
            }
            is ScanRoute.ComputerSignIn -> {
                OnboardingSteps.pairClosed()
                DeepLinks.offer(DeepLink.ComputerSignIn(route.code))
            }
            is ScanRoute.CloudInvite -> {
                OnboardingSteps.pairClosed()
                DeepLinks.offer(DeepLink.CloudServerInvite(route.link))
            }
            is ScanRoute.Open -> {
                OnboardingSteps.pairClosed()
                DeepLinks.offer(route.link)
            }
            is ScanRoute.Problem -> alert = when (route.problem) {
                ScanProblem.AccountNeedsPhone -> Alert(messages.accountSignedOutTitle, messages.accountSignedOut, listOf(AlertButton(okTitle)))
                ScanProblem.NotHappy -> errorAlert(messages.notHappy)
                ScanProblem.DownloadCode -> Alert(messages.downloadCodeTitle, messages.downloadCode, listOf(AlertButton(okTitle)))
                ScanProblem.InvalidUrl -> errorAlert(messages.invalidUrl)
                ScanProblem.TerminalElsewhere -> errorAlert(messages.terminalElsewhere)
                ScanProblem.AccountElsewhere -> errorAlert(messages.accountElsewhere)
                ScanProblem.ServerInvalid -> errorAlert(messages.serverInvalid)
                ScanProblem.ServerScanOnly -> errorAlert(messages.serverScanOnly)
                ScanProblem.Retired -> errorAlert(messages.retired)
            }
        }
    }

    /** processAuthUrl, awaited. True when the link was approved. */
    suspend fun processAuthUrl(url: String): Boolean = process(url)

    internal fun errorAlert(message: String) = Alert(errorTitle, message, listOf(AlertButton(okTitle)))

    /** What a failed approval says: a code whose key isn't one is an invalid link, anything else [failed]. */
    internal fun failure(error: Throwable, failed: String) = if (error is InvalidLinkException) messages.invalidUrl else failed
}

/** Which code a [ConnectFlow] approves itself. */
enum class ConnectKind(val prefix: String) {
    Terminal(TERMINAL_URL_PREFIX),
    Account(AccountLink.URL_PREFIX),

    /**
     * Add, from the first screen or the account menu: a terminal code
     * creates an account that approves it, a pairing code pairs, an account
     * code says it needs a signed-in phone.
     */
    Add(TERMINAL_URL_PREFIX),
}

/** What a scan that can't be approved here says. */
internal data class ScanMessages(
    val unavailable: String = "",
    val noCamera: String = "",
    val cameraFailed: String = "",
    val notHappy: String = "",
    val downloadCodeTitle: String = "",
    val downloadCode: String = "",
    val terminalElsewhere: String = "",
    val accountElsewhere: String = "",
    val pairingUnavailable: String = "",
    val accountSignedOutTitle: String = "",
    val accountSignedOut: String = "",
    val invalidUrl: String = "",
    val serverInvalid: String = "",
    val serverAtPath: String = "",
    val serverScanOnly: String = "",
    val retired: String = "",
) {
    /** What a scan that couldn't run says, by [reason]. */
    fun failure(reason: ScanFailure) = when (reason) {
        ScanFailure.NoCamera -> noCamera
        ScanFailure.CameraFailed -> cameraFailed
        ScanFailure.Unavailable -> unavailable
    }
}

/**
 * useConnectTerminal.ts: connects a terminal (the CLI or Happy Desktop) to
 * this account. Success is felt, not announced (a haptic, then [onSuccess]);
 * a failure is an alert unless [onError] reports it in the caller's own UI.
 */
@Composable
fun rememberTerminalConnect(
    graph: AppGraph,
    onSuccess: () -> Unit = {},
    onError: (() -> Unit)? = null,
): ConnectFlow = rememberTerminalConnect(
    approve = { url ->
        val account = graph.auth.state.value as? AuthState.SignedIn ?: error("Signed out")
        approveTerminal(graph.authApi, account.credentials, account.encryption, url)
    },
    onSuccess = onSuccess,
    onError = onError,
)

/** [rememberTerminalConnect] with the approval passed in, for tests. */
@Composable
fun rememberTerminalConnect(
    approve: suspend (url: String) -> Unit,
    onSuccess: () -> Unit = {},
    onError: (() -> Unit)? = null,
): ConnectFlow {
    val haptics = LocalHapticFeedback.current
    val currentOnSuccess by rememberUpdatedState(onSuccess)
    val currentOnError by rememberUpdatedState(onError)
    val failed = stringResource(R.string.modals_failed_to_connect_terminal)
    return rememberConnectFlow(ConnectKind.Terminal, approve) { flow, error ->
        if (error == null) {
            haptics.performHapticFeedback(HapticFeedbackType.Confirm)
            currentOnSuccess()
        } else {
            val handler = currentOnError
            if (handler != null) handler() else flow.alert = flow.errorAlert(flow.failure(error, failed))
        }
    }
}

/**
 * useConnectAccount.ts: Settings › Account › Link New Device. Approves a
 * new phone that shows `happy:///account?…` by handing it this account's
 * secret. Success and failure are both alerts; [onSuccess] runs when the
 * success alert is closed.
 */
@Composable
fun rememberAccountLink(
    graph: AppGraph,
    onSuccess: () -> Unit = {},
    onError: () -> Unit = {},
): ConnectFlow = rememberAccountLink(
    approve = { url ->
        val account = graph.auth.state.value as? AuthState.SignedIn ?: error("Signed out")
        approveAccountLink(graph.authApi, account.credentials, url)
    },
    onSuccess = onSuccess,
    onError = onError,
)

/** [rememberAccountLink] with the approval passed in, for tests. */
@Composable
fun rememberAccountLink(
    approve: suspend (url: String) -> Unit,
    onSuccess: () -> Unit = {},
    onError: () -> Unit = {},
): ConnectFlow {
    val currentOnSuccess by rememberUpdatedState(onSuccess)
    val currentOnError by rememberUpdatedState(onError)
    val successTitle = stringResource(R.string.common_success)
    val linked = stringResource(R.string.modals_device_linked_successfully)
    val ok = stringResource(R.string.common_ok)
    val failed = stringResource(R.string.modals_failed_to_link_device)
    return rememberConnectFlow(ConnectKind.Account, approve) { flow, error ->
        if (error == null) {
            flow.alert = Alert(successTitle, linked, listOf(AlertButton(ok) { currentOnSuccess() }))
        } else {
            flow.alert = flow.errorAlert(failed)
            currentOnError()
        }
    }
}

@Composable
private fun rememberConnectFlow(
    kind: ConnectKind,
    approve: suspend (String) -> Unit,
    onResult: (flow: ConnectFlow, error: Throwable?) -> Unit,
): ConnectFlow {
    val scope = rememberCoroutineScope()
    val flow = remember(kind) { ConnectFlow(kind, scope) }
    val currentApprove by rememberUpdatedState(approve)
    val currentOnResult by rememberUpdatedState(onResult)
    val error = stringResource(R.string.common_error)
    val ok = stringResource(R.string.common_ok)
    val invalid = stringResource(R.string.modals_invalid_auth_url)
    flow.errorTitle = error
    flow.okTitle = ok
    flow.messages = ScanMessages(
        unavailable = stringResource(R.string.scan_unavailable),
        noCamera = stringResource(R.string.scan_no_camera),
        cameraFailed = stringResource(R.string.scan_camera_failed),
        notHappy = stringResource(R.string.scan_not_happy_code),
        downloadCodeTitle = stringResource(R.string.scan_download_code_title),
        downloadCode = stringResource(R.string.scan_download_code),
        terminalElsewhere = stringResource(R.string.scan_terminal_code_elsewhere),
        accountElsewhere = stringResource(R.string.scan_account_code_elsewhere),
        pairingUnavailable = stringResource(R.string.scan_pairing_unavailable),
        accountSignedOutTitle = stringResource(R.string.account_kind_device_needs_account_title),
        accountSignedOut = stringResource(R.string.account_kind_device_needs_cli_account),
        invalidUrl = invalid,
        serverInvalid = stringResource(R.string.team_server_code_invalid),
        serverAtPath = stringResource(R.string.team_server_code_path),
        serverScanOnly = stringResource(R.string.team_server_code_scan_only),
        retired = stringResource(R.string.scan_retired_sign_in),
    )
    flow.scanner = rememberQrScanner()
    flow.opens = com.slopus.happy.ui.start.LocalLeavesLanding.current
    flow.connectAgent = LocalAgentPairing.current
    flow.signInToServer = com.slopus.happy.ui.connection.LocalServerSignIn.current
    val prefix = kind.prefix
    flow.process = process@{ url ->
        if (!url.startsWith(prefix)) {
            flow.alert = flow.errorAlert(invalid)
            return@process false
        }
        flow.isLoading = true
        try {
            currentApprove(url)
            currentOnResult(flow, null)
            true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Log.w("ConnectFlow", "Approving $prefix failed", e)
            currentOnResult(flow, e)
            false
        } finally {
            flow.isLoading = false
        }
    }
    flow.alert?.let {
        HappyAlert(
            it,
            onDismiss = {
                flow.alert = null
                // A code that opened nothing: back on the screen the scanner or prompt opened over.
                OnboardingSteps.pairClosed()
            },
        )
    }
    return flow
}

/**
 * One Add flow for first launch, the account menu and server setup.
 * [ConnectFlow.scan] on the neutral entrance opens [TerminalRoute] for a
 * new account's approval, including when the person pastes instead. The
 * setup scanner keeps its own recovery menu ([onRestore], [onServer]) and
 * approves a terminal as before. Both ask for the link without a camera.
 * Pairing an agent uses the original scan or paste source in either case.
 */
@Composable
fun rememberAddFlow(graph: AppGraph, onRestore: () -> Unit, onServer: () -> Unit, serverLabel: String?): ConnectFlow = rememberAddConnect(
    approve = { url -> createAccountForTerminal(graph.auth, graph.authApi, url, graph.signInSurface()) },
    onRestore = onRestore,
    onServer = onServer,
    serverLabel = serverLabel,
)

/**
 * A new Happy account for the terminal in [url], kept only if it approves
 * that terminal. A code whose key isn't one ([terminalPublicKey]) is turned
 * away before the account is made: the server would make an account this
 * phone then drops, and `sign_in_failed` would only say `unknown`.
 */
internal suspend fun createAccountForTerminal(auth: AuthRepository, api: AuthApi, url: String, surface: OnboardingSurface) {
    if (terminalPublicKey(url) == null) throw InvalidLinkException("Not a terminal link")
    AnalyticsReasons.signingIn(SignInMethod.RelayCreate, surface, auth) {
        auth.createAccount { account -> approveTerminal(api, account.credentials, account.encryption, url) }
    }
}

/** [rememberAddFlow] with the approval passed in, for tests. */
@Composable
fun rememberAddConnect(
    approve: suspend (url: String) -> Unit,
    onRestore: () -> Unit = {},
    onServer: () -> Unit = {},
    serverLabel: String? = null,
): ConnectFlow {
    val haptics = LocalHapticFeedback.current
    val failed = stringResource(R.string.modals_failed_to_connect_terminal)
    val flow = rememberConnectFlow(ConnectKind.Add, approve) { flow, error ->
        if (error == null) haptics.performHapticFeedback(HapticFeedbackType.Confirm) else flow.alert = flow.errorAlert(flow.failure(error, failed))
    }
    val currentOnRestore by rememberUpdatedState(onRestore)
    val currentOnServer by rememberUpdatedState(onServer)
    flow.request = ScanRequest(listOf(ScannerWay.EnterLink, ScannerWay.Restore, ScannerWay.Server, ScannerWay.Help), serverLabel, explains = true)
    flow.onWay = { way ->
        when (way) {
            ScannerWay.Server -> currentOnServer()
            ScannerWay.Restore -> currentOnRestore()
            // Get help is answered in the scanner, and a link is asked for before this.
            ScannerWay.Help, ScannerWay.EnterLink -> Unit
        }
    }
    flow.linkPrompt?.let { submit ->
        PromptModal(
            prompt = Prompt(
                title = stringResource(R.string.start_enter_link_title),
                message = stringResource(R.string.account_kind_enter_link_message),
                placeholder = "https://link.happy.page/…",
                inputType = PromptInputType.SecretLink,
                confirmText = stringResource(R.string.start_connect),
                onResult = { url ->
                    com.slopus.happy.analytics.Analytics.control(if (url == null) com.slopus.happy.analytics.Control.Cancel else com.slopus.happy.analytics.Control.Continue)
                    url?.trim()?.takeIf { it.isNotEmpty() }?.let(submit) ?: OnboardingSteps.pairClosed()
                },
            ),
            onDismiss = { flow.linkPrompt = null },
        )
    }
    return flow
}

/** The app's one Add flow, provided by HappyApp; null where nothing provides it (tests). */
val LocalAddFlow: ProvidableCompositionLocal<ConnectFlow?> = compositionLocalOf { null }

/**
 * Settings' "Enter URL manually" (SettingsView.tsx): the prompt for a
 * terminal's auth link, then [flow]'s `connectWithUrl`. Show it while the
 * row's state says so; [onDismiss] runs when it closes either way.
 */
@Composable
fun EnterTerminalUrlPrompt(flow: ConnectFlow, onDismiss: () -> Unit) {
    PromptModal(
        prompt = Prompt(
            title = stringResource(R.string.modals_authenticate_terminal),
            message = stringResource(R.string.modals_paste_url_from_terminal),
            placeholder = "happy://terminal?...",
            inputType = PromptInputType.SecretLink,
            confirmText = stringResource(R.string.common_authenticate),
            onResult = { url -> url?.trim()?.takeIf { it.isNotEmpty() }?.let(flow::connectWithUrl) },
        ),
        onDismiss = onDismiss,
    )
}
