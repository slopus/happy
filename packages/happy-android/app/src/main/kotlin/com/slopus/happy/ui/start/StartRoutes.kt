package com.slopus.happy.ui.start

import androidx.activity.compose.BackHandler
import androidx.activity.compose.ReportDrawn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.BuildConfig
import com.slopus.happy.R
import com.slopus.happy.analytics.Analytics
import com.slopus.happy.analytics.AnalyticsEvent
import com.slopus.happy.analytics.Control
import com.slopus.happy.analytics.OnboardingStep
import com.slopus.happy.analytics.OnboardingStepShown
import com.slopus.happy.analytics.OnboardingSteps
import com.slopus.happy.analytics.OnboardingSurface
import com.slopus.happy.analytics.OnboardingWay
import com.slopus.happy.analytics.StartSurface
import com.slopus.happy.analytics.WelcomeVariant
import com.slopus.happy.connection.CloudAccountState
import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.CloudLastSignIn
import com.slopus.happy.connection.CloudList
import com.slopus.happy.connection.CloudProfile
import com.slopus.happy.connection.Landed
import com.slopus.happy.connection.OnboardingPlace
import com.slopus.happy.ui.RestoreRoute
import com.slopus.happy.ui.components.PortraitOnPhone
import com.slopus.happy.ui.connect.ConnectFlow
import com.slopus.happy.ui.connect.DeepLinks
import com.slopus.happy.ui.connect.ScanRequest
import com.slopus.happy.ui.connect.ScannerWay
import com.slopus.happy.ui.connection.CloudNotice
import com.slopus.happy.ui.connection.LoginScreen
import com.slopus.happy.ui.connection.OnceSignedIn
import com.slopus.happy.ui.connection.accountLabel
import com.slopus.happy.ui.connection.beginSetup
import com.slopus.happy.ui.connection.cloudFailureMessage
import com.slopus.happy.ui.connection.rememberCloudSignOut
import com.slopus.happy.ui.connection.rememberProviderActions
import com.slopus.happy.ui.onboarding.DESKTOP_URL

/**
 * The first screen, whichever this install has ([com.slopus.happy.WelcomeAssignment]):
 * the slides over Continue, or over the ways to sign in, which go on by
 * themselves ([OnceSignedIn]).
 */
@Composable
fun Start(graph: AppGraph, nav: NavHostController, add: ConnectFlow, onClose: (() -> Unit)? = null) {
    ReportDrawn()
    val account = graph.cloudAccount
    val pending by DeepLinks.pending.collectAsStateWithLifecycle()
    // A link opens over it before anybody has seen it: that arrival is not one of the experiment's.
    var underLink by rememberSaveable { mutableStateOf(DeepLinks.pending.value != null) }
    if (pending == null) {
        OnboardingStepShown(OnboardingStep.Welcome, surface = { underLink = false; graph.signInSurface() }, welcomeVariant = graph.welcome.variant.takeUnless { underLink })
    }
    val menu = startMenu(
        graph, nav,
        onScan = { graph.welcomeScan(Control.WelcomeScanCode) { add.scanAny(nav) } },
        onEnterLink = { graph.welcomeScan(Control.WelcomeEnterLink) { add.enterAny(nav) } },
        onRestore = { Analytics.control(Control.WelcomeRestoreAccount); nav.navigate(RestoreRoute) },
    )
    if (account != null && rememberSaveable { graph.welcome.firstScreen } == WelcomeVariant.LoginFirst) {
        val state by account.state.collectAsStateWithLifecycle()
        // As it was when this came up: the sign-in just made is kept while this waits, and changes no button.
        val remembered = remember { graph.cloudLastSignIn.label.value }
        val way = { Analytics.record(AnalyticsEvent.OnboardingWayChosen(OnboardingWay.HappyCloud, graph.startSurface())) }
        val ways = rememberProviderActions(graph, account, nav)
        val signedIn = state == CloudAccountState.SignedIn
        OnceSignedIn(graph, nav, signedIn)
        LoginScreen(
            state, scanning = add.isLoading,
            onSignIn = { way(); ways.browser(it) },
            onSignInWithGoogle = { way(); ways.google() },
            onEmail = { way(); ways.email() },
            signInWithPassword = account::signInWithPassword,
            menu = menu,
            remembered = remembered,
            entering = if (signedIn) account.signInMethod ?: CloudLastSignIn.Method.Email else null,
            onClose = onClose?.let { { if (!signedIn) it() } },
        )
        return
    }
    IntroScreen(
        scanning = add.isLoading,
        onContinue = {
            Analytics.control(Control.Continue)
            nav.navigate(ComputerRoute(signedIn = false)) { launchSingleTop = true }
        },
        menu = menu,
        onClose = onClose,
    )
}

/** The last account signed out on [entry]'s page, or elsewhere: the first screen takes its place. */
@Composable
internal fun NobodySignedIn(graph: AppGraph, nav: NavHostController, entry: NavBackStackEntry) = LaunchedEffect(entry.id) {
    // Its open server closing with it brings a stack of its own.
    if (!graph.closes.value) nav.landFrom(entry, graph, graph.landFirst())
}

/** Every code goes to its own route, and a Happy CLI terminal waits for its approval as a new account: no setup is chosen on any of these screens. */
internal fun ConnectFlow.scanAny(nav: NavHostController) =
    scan(ScanRequest(ways = listOf(ScannerWay.EnterLink, ScannerWay.Help))) { nav.navigate(it) }

/** [scanAny]'s other half: the same codes as links. */
internal fun ConnectFlow.enterAny(nav: NavHostController) = enterLink { nav.navigate(it) }

// Read at the tap: a phone whose only account can't be used is adding one, even with no ✕.
private fun AppGraph.startSurface() =
    if (signInSurface() == OnboardingSurface.FirstLaunch) StartSurface.FirstLaunch else StartSurface.AddAccount

/** [control], then the scanner or the link prompt: the way a computer's code is. */
internal fun AppGraph.welcomeScan(control: Control, open: () -> Unit) {
    Analytics.control(control)
    Analytics.record(AnalyticsEvent.OnboardingWayChosen(OnboardingWay.ScanCode, startSurface()))
    OnboardingSteps.pairOpened(signInSurface())
    open()
}

/** Whether this build can show either first screen by hand ([FirstScreenTest]): never one that is in a store. */
internal val testsFirstScreen: Boolean = BuildConfig.BUILD_TYPE == "debug" || BuildConfig.BUILD_TYPE == "preview"

/** A screen's ⋮ ([StartMenuItems]), with the test builds' switch. */
internal fun startMenu(
    graph: AppGraph,
    nav: NavHostController,
    onScan: (() -> Unit)? = null,
    onEnterLink: (() -> Unit)? = null,
    onRestore: (() -> Unit)? = null,
    onAddAccount: (() -> Unit)? = null,
    accounts: List<Pair<String, () -> Unit>> = emptyList(),
) = StartMenuItems(
    onScan, onEnterLink, onRestore, onAddAccount, accounts,
    test = if (testsFirstScreen) FirstScreenTest(graph.welcome.firstScreen) { nav.showFirst(graph, it) } else null,
)

/**
 * Open Happy on your computer ([InstallDesktopScreen]), as [ComputerRoute]
 * has it. Signed in, Continue on mobile makes a server in the setup chat,
 * and only it does: it reads every list again first, and a server that
 * wasn't there as this opened (Happy Desktop's, say) leads to Your servers
 * instead.
 */
@Composable
internal fun Computer(graph: AppGraph, nav: NavHostController, add: ConnectFlow, entry: NavBackStackEntry) {
    PortraitOnPhone()
    val route = remember(entry.id) { entry.toRoute<ComputerRoute>() }
    val first = remember(entry.id) { nav.isFirstStep(graph, entry) }
    val closes = remember(entry.id) { first && nav.under(entry) != null }
    val uriHandler = LocalUriHandler.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val waiting = rememberWait(nav, entry)
    var failed by remember { mutableStateOf<CloudException.Reason?>(null) }
    OnboardingStepShown(OnboardingStep.InstallDesktop, surface = { graph.signInSurface() })
    val account = graph.cloudAccount
    val profiles = account?.profiles?.collectAsStateWithLifecycle()?.value.orEmpty()
    val signOut = rememberCloudSignOut(graph)
    if (route.signedIn && profiles.isEmpty() && !signOut.working) NobodySignedIn(graph, nav, entry)

    val continueOnMobile = { chosen: CloudProfile ->
        Analytics.control(Control.InstallDesktopContinueOnPhone)
        failed = null
        waiting.launch(scope) {
            val lists = account!!.lists(SPIN_MILLIS)
            val mine = lists.answers[chosen.me.id]
            val ended = (mine as? CloudList.Unread)?.reason == CloudException.Reason.SignInRequired
            when {
                mine is CloudList.Read && route.known.containsAll(lists.servers) -> nav.beginSetup(graph, context, entry, chosen, mine.home, lists = lists)
                ended || !route.known.containsAll(lists.servers) -> nav.landFrom(entry, graph, Landed(OnboardingPlace.of(account.profiles.value, lists), lists))
                else -> {
                    failed = (mine as? CloudList.Unread)?.reason ?: CloudException.Reason.Failed
                    false
                }
            }
        }
    }
    val second = when {
        account == null -> null
        route.signedIn -> StartWay(
            stringResource(R.string.cloud_continue_on_mobile), { profiles.firstOrNull()?.let(continueOnMobile) }, loading = waiting.on,
            accounts = if (profiles.size < 2) emptyList() else profiles.map { accountLabel(it, profiles) to { continueOnMobile(it) } },
        )
        else -> StartWay(stringResource(R.string.cloud_sign_in), {
            Analytics.record(AnalyticsEvent.OnboardingWayChosen(OnboardingWay.HappyCloud, graph.startSurface()))
            nav.signIn(graph)
        })
    }
    BackHandler(enabled = waiting.on) {}
    val back = { if (!waiting.on) nav.popBackStack(); Unit }
    InstallDesktopScreen(
        scanning = add.isLoading,
        onScan = { graph.welcomeScan(Control.InstallDesktopScan) { add.scanAny(nav) } },
        onOpenSite = { Analytics.control(Control.Open); uriHandler.openUri(DESKTOP_URL) },
        second = second,
        menu = startMenu(
            graph, nav,
            onEnterLink = { graph.welcomeScan(Control.InstallDesktopEnterLink) { add.enterAny(nav) } },
            onRestore = { nav.navigate(RestoreRoute) },
            // Where it is the first there is no card to sign out on.
            accounts = if (route.signedIn && first) profiles.map { accountLabel(it, profiles) to { signOut.ask(it, accountLabel(it, profiles)) } } else emptyList(),
        ),
        onBack = if (first) null else back,
        onClose = if (closes) back else null,
        notice = (failed?.let { cloudFailureMessage(it) } ?: if (signOut.failed) stringResource(R.string.errors_try_again) else null)
            ?.let { CloudNotice(it, { failed = null; signOut.failed = false }) },
    )
}
