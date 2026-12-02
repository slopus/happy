package com.slopus.happy.ui.connection

import android.os.SystemClock
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.ActivityResultLauncher
import androidx.browser.auth.AuthTabIntent
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavController
import androidx.navigation.NavDestination
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.PolicyDocument
import com.slopus.happy.connection.CloudAccount
import com.slopus.happy.connection.CloudAccountState
import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.CloudInviteLink
import com.slopus.happy.connection.CloudInviteService
import com.slopus.happy.connection.inviteImage
import com.slopus.happy.connection.CloudName
import com.slopus.happy.connection.CloudProvider
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.GoogleSignIn
import com.slopus.happy.connection.EmailSignIn
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.ServerSignInFlow
import com.slopus.happy.connection.ServerSignInState
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.Prompt
import com.slopus.happy.ui.components.PromptModal
import com.slopus.happy.ui.connect.DeepLinks
import com.slopus.happy.ui.connect.ScanRequest
import com.slopus.happy.ui.connect.ScanResult
import com.slopus.happy.ui.connect.rememberQrScanner
import com.slopus.happy.ui.settings.SettingsEntry
import com.slopus.happy.ui.settings.SettingsSection
import com.slopus.happy.ui.settings.SettingsTile
import com.slopus.happy.ui.settings.SettingsTiles
import com.slopus.happy.ui.page
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable

/** Happy Cloud: the account's sign-in, then its servers. */
@Serializable data object CloudRoute

/** Create your server, over Your servers; [first] when the account has none yet. */
@Serializable data class CloudCreateRoute(val first: Boolean = false)

/** An invite link's Join screen; its token waits in [CloudInvites], never in the route. */
@Serializable data object CloudInviteRoute

/** Continue with email: the address, then [CloudEmailCodeRoute] for the code mailed to it. */
@Serializable data object CloudEmailRoute

@Serializable data class CloudEmailCodeRoute(val email: String)

/**
 * Happy Cloud's way in, provided at the app's root: Connect's choice (from the
 * first screen's Start or the account menu); null while
 * Happy Cloud isn't offered (the build, PostHog's flag, the first screen's taps
 * and Settings' switch, [com.slopus.happy.config.HappyCloudSetting])
 * or the build has no Happy Cloud, and both are left out. The switch only hides
 * ways in (Kirill): a Cloud flow reached anyway (an invite link, a settings
 * link, a server's sign-in) opens and works.
 */
val LocalCloudConnect: ProvidableCompositionLocal<(() -> Unit)?> = compositionLocalOf { null }

/**
 * The account menu's "Sign out of Happy Cloud", provided at the app's root
 * ([rememberCloudSignOut]); null while there is nothing to sign out of.
 */
val LocalCloudSignOut: ProvidableCompositionLocal<(() -> Unit)?> = compositionLocalOf { null }

object HappyCloudSwitchTags {
    const val ROW = "settings.happyCloud"
    const val SWITCH = "settings.happyCloud.switch"
}

/**
 * Settings' Happy Cloud switch, a card of its own above Privacy on both
 * kinds of account's Settings ([com.slopus.happy.config.HappyCloudSetting]),
 * its one place, and only in developer mode (ten taps on Version, Kirill);
 * null otherwise and where the build has no Happy Cloud: no card, no
 * footer, nothing for search to find. Developer mode only shows it: the
 * value is the switch's either way.
 */
@Composable
fun rememberHappyCloudSwitch(graph: AppGraph): Boolean? {
    val on by graph.happyCloud.enabled.collectAsStateWithLifecycle()
    val local by graph.localSettings.values.collectAsStateWithLifecycle()
    return on.takeIf { graph.cloudAccount != null && local.devModeEnabled }
}

/** [rememberHappyCloudSwitch]'s card: the switch and what it offers. */
@Composable
fun happyCloudSection(on: Boolean?, onToggle: (Boolean) -> Unit) = SettingsSection(
    listOfNotNull(
        on?.let {
            SettingsEntry(
                id = HappyCloudSwitchTags.ROW,
                title = stringResource(R.string.cloud_title),
                icon = { SettingsTile(Ionicon.CloudOutline, SettingsTiles.indigo) },
                toggle = it,
                onToggle = onToggle,
                toggleTag = HappyCloudSwitchTags.SWITCH,
                chevron = false,
            )
        },
    ),
    footer = on?.let { stringResource(R.string.cloud_switch_footer) },
)

/**
 * Connecting to Happy Cloud: full screen, on the first screen's gradient.
 * Signed out, or the account's session over, it opens on a welcome whose Continue
 * starts the account's sign-in; signed in, on the account's servers.
 */
@Composable
fun rememberCloudConnect(graph: AppGraph, nav: NavHostController): (() -> Unit)? {
    val offered by graph.happyCloud.enabled.collectAsStateWithLifecycle()
    val account = graph.cloudAccount?.takeIf { offered } ?: return null
    return remember(account, nav) {
        {
            // A session that is over signs out here: the + opens on the sign-in, not a picker that would refuse.
            account.signedIn()
            nav.navigate(CloudRoute) { launchSingleTop = true }
        }
    }
}

/**
 * `happy://cloud/servers` ([com.slopus.happy.ui.connect.DeepLink.CloudServers]):
 * Happy Cloud as the account menu's Connect opens it
 * ([rememberCloudConnect]), whatever Settings' switch says. Signed in, the
 * account's servers; signed out, or with a session that is over, its
 * sign-in. Always a screen of its own, new: one already on the stack goes,
 * with whatever was opened over it, so the list is loaded now and has the
 * server just joined elsewhere. An invite's screen on the stack goes too,
 * and its consent with it ([CloudInviteHolder]): the person came for the
 * servers, and the sign-in step would otherwise hand them back to it.
 */
fun NavController.openCloudServers(account: CloudAccount) {
    account.signedIn()
    popBackStack<CloudInviteRoute>(inclusive = true)
    navigate(CloudRoute) { popUpTo<CloudRoute> { inclusive = true } }
}

/**
 * Signing out of Happy Cloud from the account menu, while the account is
 * signed in and its + is left out (Settings' switch off): the switch hides
 * the way in, never the way out. With the + there, Join a server, where it
 * opens, signs out (its menu, and Back). Servers already on the phone stay.
 */
@Composable
fun rememberCloudSignOut(graph: AppGraph): (() -> Unit)? {
    val account = graph.cloudAccount ?: return null
    val offered by graph.happyCloud.enabled.collectAsStateWithLifecycle()
    val state by account.state.collectAsStateWithLifecycle()
    if (offered || state != CloudAccountState.SignedIn) return null
    return remember(account) { { account.signOut() } }
}

fun NavGraphBuilder.cloudRoutes(graph: AppGraph, nav: NavHostController) {
    val account = graph.cloudAccount ?: return
    page<CloudRoute> { Cloud(graph, account, nav) }
    page<CloudCreateRoute> { entry -> CloudCreate(graph, account, nav, entry.toRoute<CloudCreateRoute>().first) }
    page<CloudInviteRoute> { entry -> CloudInviteEntry(graph, account, nav, entry) }
    page<CloudEmailRoute> { CloudEmailStart(account, nav, graph.cloudLastSignIn.label.value?.email) }
    page<CloudEmailCodeRoute> { entry -> CloudEmailCode(account, nav, entry.toRoute<CloudEmailCodeRoute>().email) }
    page<CloudMembersRoute> { entry -> CloudMembers(graph, nav, entry.toRoute<CloudMembersRoute>().connectionId) }
    page<CloudTeamsRoute> { entry -> CloudTeams(graph, nav, entry.toRoute<CloudTeamsRoute>().connectionId, entry) }
    page<CloudTeamRoute> { entry ->
        val route = entry.toRoute<CloudTeamRoute>()
        CloudTeam(graph, nav, route.connectionId, route.teamId, entry)
    }
    page<MemberProfileRoute> { entry -> MemberProfileEntry(graph, nav, entry.toRoute<MemberProfileRoute>()) }
    page<CloudInstructionsRoute> { entry -> CloudInstructions(graph, nav, entry.toRoute<CloudInstructionsRoute>().connectionId) }
    page<PolicyDocumentRoute> { entry ->
        val route = entry.toRoute<PolicyDocumentRoute>()
        PolicyDocument.of(route.document)?.let { PolicyDocumentPage(graph, nav, route.connectionId, it) }
    }
    cloudProviderRoutes(graph, nav)
    cloudComputeRoutes(graph, nav)
    cloudMetadataRoutes(graph, nav)
    cloudPushSettingsRoutes(graph, nav)
}

/**
 * Opens [server] from the account's list, or one just created: the
 * connection to it the phone has, else signs in to it with a token from
 * the account, no browser. An invite's server never comes this way: it is
 * added as the account that accepted it ([joinCloudServer]).
 */
fun NavHostController.openCloudServer(graph: AppGraph, server: CloudServer) {
    val origin = server.origin ?: return
    val existing = HappyCloud.connection(graph.agentConnections.accounts.value, origin, graph.openAgentId.value)
    when {
        existing == null -> {
            graph.startServerSignIn(origin, cloudId = server.id, cloudTitle = server.title)
            navigate(ServerSignInRoute) { popUpTo(CloudRoute); launchSingleTop = true }
        }
        existing.signInRequired -> {
            graph.startServerSignIn(origin, replacing = existing.id, cloudId = server.id, cloudTitle = server.title)
            navigate(ServerSignInRoute) { popUpTo(CloudRoute); launchSingleTop = true }
        }
        // Already open: opening it changes nothing, so back to its home.
        graph.openAgentId.value == existing.id -> popBackStack(HomeRoute, inclusive = false)
        else -> graph.open(existing.id)
    }
}

@Composable
private fun Cloud(graph: AppGraph, account: CloudAccount, nav: NavHostController) {
    val state by account.state.collectAsStateWithLifecycle()
    val picker = viewModel { CloudServers(account) }
    val context = LocalContext.current
    val dark = com.slopus.happy.ui.theme.HappyTheme.colors.dark
    // Back from the Auth Tab with the redirect; a cancel puts the welcome back as it was, every button ready again.
    val authTab = rememberLauncherForActivityResult(AuthTabIntent.AuthenticateUserResultContract()) { result ->
        if (result.resultCode == AuthTabIntent.RESULT_OK) result.resultUri?.let { graph.oauthCallback(it.toString()) }
        account.browserGivenUp()
    }
    val openBrowser = { provider: CloudProvider -> if (!openAuthTab(context, authTab, account.browserUrl(provider), dark)) account.browserGivenUp() }
    CloudBrowserReturn(account)
    // Google's own sheet; with no Google account or Play services here, Google's sign-in in the Auth Tab instead.
    val google = remember { GoogleSignIn() }
    val scope = rememberCoroutineScope()
    val signInWithGoogle = {
        scope.launch {
            if (!account.signInWithGoogle { nonce -> google.credential(context, nonce) }) openBrowser(CloudProvider.Google)
        }
        Unit
    }
    val accounts by graph.agentConnections.accounts.collectAsStateWithLifecycle()
    val remembered by graph.cloudLastSignIn.label.collectAsStateWithLifecycle()
    LaunchedEffect(state) {
        if (state != CloudAccountState.SignedIn) return@LaunchedEffect
        // Signed in over an invite link: back to its Join screen, which accepts it if this sign-in was begun for it.
        if (nav.popBackStack<CloudInviteRoute>(inclusive = false)) return@LaunchedEffect
        picker.load()
        // Back from the browser, where an invite link may have added a server.
        serversOnReturn(graph.isForeground, account::servers).collect(picker::show)
    }
    // Who is signed in, by the email `GET /v1/me` gives.
    LaunchedEffect(state) { if (state == CloudAccountState.SignedIn) picker.readAccount() }
    // A join from the list signs in here, without leaving it; what needs the person (a name, a failure) goes to the sign-in screen.
    val flow by graph.serverSignIn.collectAsStateWithLifecycle()
    val signIn = key(flow) { flow?.state?.collectAsStateWithLifecycle()?.value }
    LaunchedEffect(signIn) {
        val server = picker.joining ?: return@LaunchedEffect
        when (signIn) {
            is ServerSignInState.Done -> {
                val replacing = flow?.replacing
                flow?.let(graph::endServerSignIn)
                if (picker.opening == server) {
                    // Open: into the server, signed in again as this account.
                    picker.gaveUp(server)
                    if (graph.openAgentId.value == signIn.account.id) nav.popBackStack(HomeRoute, inclusive = false) else graph.open(signIn.account.id)
                } else {
                    // New to the phone: a join, which ends in Your Joy.
                    if (replacing == null) signIn.account.server?.let(com.slopus.happy.ui.gates.CloudOnboardingJoins::add)
                    picker.joined(server)
                }
            }
            is ServerSignInState.NeedsName, is ServerSignInState.Failed, is ServerSignInState.Ready, is ServerSignInState.InBrowser -> {
                picker.gaveUp(server)
                nav.navigate(ServerSignInRoute) { launchSingleTop = true }
            }
            is ServerSignInState.Checking, is ServerSignInState.Finishing, null -> Unit
        }
    }
    val signOut = {
        if (picker.joining == null) {
            picker.forget()
            account.signOut()
        }
    }
    // Back leaves the account for the welcome while signed in, then leaves Happy Cloud.
    BackHandler(enabled = state == CloudAccountState.SignedIn) { signOut() }
    // Scan or paste an invite: what is read opens its invite over this list, as the link from anywhere does.
    val scanner = rememberQrScanner()
    var pastingInvite by rememberSaveable { mutableStateOf(false) }
    var notAnInvite by remember { mutableStateOf(false) }
    val openInvite = { text: String -> if (!DeepLinks.offerCloudInvite(text.trim())) notAnInvite = true }
    CloudScreen(
        onScanInvite = {
            scope.launch {
                when (val result = scanner.scan(ScanRequest())) {
                    is ScanResult.Scanned -> openInvite(result.value)
                    // No camera to scan with: the link, pasted.
                    is ScanResult.Failed -> pastingInvite = true
                    ScanResult.Cancelled, is ScanResult.Chose -> Unit
                }
            }
        },
        onPasteInvite = { pastingInvite = true },
        email = picker.email,
        remembered = remembered,
        onForget = graph.cloudLastSignIn::forget,
        onOpenServer = { server ->
            val origin = server.origin
            when {
                origin == null || picker.joining != null -> Unit
                // Joined here: the connection it was given.
                picker.joins[server.id] == CloudJoin.Joined -> nav.openCloudServer(graph, server)
                else -> {
                    // Never a sign-in kept from before: a new one, as this account, in the old one's place.
                    val existing = HappyCloud.connection(accounts, origin, graph.openAgentId.value)
                    picker.open(server.id)
                    graph.startServerSignIn(origin, replacing = existing?.id, cloudId = server.id, cloudTitle = server.title)
                }
            }
        },
        state = state,
        servers = picker.servers,
        failure = picker.failure,
        here = accounts.filter { !it.signInRequired }.mapNotNull { it.server }.toSet(),
        joins = picker.joins,
        image = account::image,
        onOpenBrowser = openBrowser,
        onSignInWithGoogle = signInWithGoogle,
        onEmail = { nav.navigate(CloudEmailRoute) { launchSingleTop = true } },
        signInWithPassword = account::signInWithPassword,
        onReload = picker::load,
        onJoinServer = { server ->
            val origin = server.origin
            if (origin != null && picker.joining == null) {
                val existing = HappyCloud.connection(accounts, origin, graph.openAgentId.value)
                picker.join(server.id)
                graph.startServerSignIn(origin, replacing = existing?.takeIf { it.signInRequired }?.id, cloudId = server.id, cloudTitle = server.title)
            }
        },
        onSignOut = signOut,
        onCreate = { if (picker.joining == null) nav.navigate(CloudCreateRoute(first = picker.servers.isNullOrEmpty())) { launchSingleTop = true } },
        onBack = { nav.popBackStack() },
    )
    if (pastingInvite) {
        PromptModal(
            prompt = Prompt(
                title = stringResource(R.string.cloud_invite_paste_title),
                message = stringResource(R.string.cloud_invite_paste_message),
                placeholder = "https://…",
                confirmText = stringResource(R.string.cloud_invite_open),
                onResult = { text -> text?.takeIf { it.isNotBlank() }?.let(openInvite) },
            ),
            onDismiss = { pastingInvite = false },
        )
    }
    if (notAnInvite) {
        HappyAlert(
            Alert(stringResource(R.string.cloud_invite_scan_or_paste), stringResource(R.string.cloud_invite_not_an_invite), listOf(AlertButton(stringResource(R.string.common_ok)))),
            onDismiss = { notAnInvite = false },
        )
    }
}

/**
 * The account's servers each time the app comes back to the foreground, not
 * the foreground it is in now: an invite is a link, accepted in the browser,
 * which adds its server there. One that fails to load is skipped.
 */
internal fun serversOnReturn(foreground: StateFlow<Boolean>, servers: suspend () -> List<CloudServer>): Flow<List<CloudServer>> =
    foreground.drop(1).filter { it }.mapNotNull {
        try {
            servers()
        } catch (_: CloudException) {
            null
        }
    }

/** The account's servers, loaded each time the list shows or the app comes back, and those joined from it. */
private class CloudServers(private val account: CloudAccount) : ViewModel() {
    var servers by mutableStateOf<List<CloudServer>?>(null)
        private set
    var failure by mutableStateOf<CloudException.Reason?>(null)
        private set
    val joins = mutableStateMapOf<String, CloudJoin>()
    /** The server being joined now, by id: one sign-in at a time. */
    val joining: String? get() = joins.entries.firstOrNull { it.value == CloudJoin.Joining }?.key
    /** The server being opened (signed in to again), by id, rather than joined. */
    var opening by mutableStateOf<String?>(null)
        private set
    /** The signed-in account's email (`GET /v1/me`), for "Signed in as". */
    var email by mutableStateOf<String?>(null)
        private set

    fun readAccount() {
        viewModelScope.launch {
            email = try {
                account.me().email
            } catch (_: CloudException) {
                null
            }
        }
    }

    fun load() {
        failure = null
        // Not the last account's list while this one's comes: an empty one would lead to Bootstrap.
        servers = null
        viewModelScope.launch {
            try {
                servers = account.servers()
            } catch (e: CloudException) {
                failure = e.reason
            }
        }
    }

    /** Loaded again on the app's return: the list stays as it is meanwhile. */
    fun show(servers: List<CloudServer>) {
        failure = null
        this.servers = servers
    }

    fun clear() {
        servers = null
    }

    fun join(id: String) {
        joins[id] = CloudJoin.Joining
    }

    fun open(id: String) {
        opening = id
        joins[id] = CloudJoin.Joining
    }

    fun joined(id: String) {
        joins[id] = CloudJoin.Joined
    }

    fun gaveUp(id: String) {
        joins.remove(id)
        if (opening == id) opening = null
    }

    /** Signing out: the next account's joins are its own. */
    fun forget() {
        joins.clear()
        opening = null
        email = null
    }
}

/**
 * Create your server: the name asked once the person pauses, then Create,
 * which makes it, marks it created here with its picture (the one picked,
 * else its placeholder's still) for once its creator's profile is saved
 * ([com.slopus.happy.onboarding.CloudOnboardingMarks]), and signs in to it
 * as a join does: its onboarding then walks the creator through, ending in
 * the Chief of Staff.
 */
@Composable
private fun CloudCreate(graph: AppGraph, account: CloudAccount, nav: NavHostController, first: Boolean) {
    var name by remember { mutableStateOf("") }
    var availability by remember { mutableStateOf<CloudName?>(null) }
    var busy by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<CloudException.Reason?>(null) }
    // A new server's own placeholder, as desktop's: not its name, which is still being typed.
    val seed = rememberSaveable { java.util.UUID.randomUUID().toString() }
    var picked by remember { mutableStateOf<ByteArray?>(null) }
    val choose = rememberProfilePhotoPicker(onPicked = { picked = it }, onFailed = {})
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    LaunchedEffect(name) {
        availability = null
        if (!CloudNames.valid(name)) return@LaunchedEffect
        // Asked once the person pauses typing, not per keystroke.
        delay(300)
        availability = try {
            account.availability(name)
        } catch (e: CloudException) {
            if (e.reason == CloudException.Reason.SignInRequired) nav.popBackStack(CloudRoute, inclusive = false)
            null
        }
    }
    CloudCreateScreen(
        name = name,
        availability = availability,
        busy = busy,
        failure = failure,
        onName = { typed -> name = CloudNames.typed(typed); failure = null },
        onCreate = {
            busy = true
            scope.launch {
                try {
                    val server = account.create(name)
                    server.origin?.let { origin ->
                        graph.cloudOnboardingMarks.create(origin, picked ?: placeholderJpeg(context, seed))
                        // New to the phone, as a join is: its walk ends in a landing.
                        com.slopus.happy.ui.gates.CloudOnboardingJoins.add(origin)
                    }
                    nav.openCloudServer(graph, server)
                } catch (e: CancellationException) {
                    throw e
                } catch (e: CloudException) {
                    if (e.reason == CloudException.Reason.SignInRequired) nav.popBackStack(CloudRoute, inclusive = false)
                    failure = e.reason
                    if (e.reason == CloudException.Reason.Taken) availability = CloudName.Taken
                } finally {
                    busy = false
                }
            }
        },
        onBack = { nav.popBackStack() },
        first = first,
        seed = seed,
        picture = rememberPhoto(picked),
        onChoosePicture = choose,
    )
}

/** [seed]'s placeholder as a still JPEG, the picture a server made without one is given. */
private suspend fun placeholderJpeg(context: android.content.Context, seed: String): ByteArray? {
    val pixels = com.slopus.happy.ui.components.avatar.AvatarPlaceholderImages.MAX_PIXELS
    val image = com.slopus.happy.ui.components.avatar.AvatarPlaceholderImages.load(context, com.slopus.happy.ui.components.avatar.AvatarPlaceholder.index(seed), pixels) ?: return null
    return kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Default) {
        java.io.ByteArrayOutputStream().also { image.asAndroidBitmap().compress(android.graphics.Bitmap.CompressFormat.JPEG, 85, it) }.toByteArray()
    }
}

/**
 * The open invite's flow, kept by the invite screen's back stack entry
 * across the sign-in step it may open; a newer link's replaces it.
 *
 * It is told of the back stack as it changes ([destinationChanged], from
 * the app's root: [CloudInviteWatch]), since the screen itself is not on
 * top while its sign-in step is, and acts there and then, before any
 * animation (contract v2 §2):
 * - a newer link waiting ([CloudInvites]) takes the screen, and the old
 *   flow ends with whatever it was doing;
 * - the entry gone from the stack (Back, joined, anything that pops it)
 *   ends the flow: nothing of it runs on, and no consent stands;
 * - the top no longer one of the sign-in step's screens ([signInStep])
 *   tells the flow the step was left ([CloudInviteFlow.signInStepLeft]).
 *
 * It keeps no hold of the navigation itself, which is the activity's and
 * is made anew with it: only which entry is its own.
 */
internal class CloudInviteHolder(private val service: CloudInviteService) : ViewModel() {
    var flow by mutableStateOf<CloudInviteFlow?>(null)
        private set
    private var scope: CoroutineScope? = null
    /** This screen's back stack entry and its destination, by id: both outlive the activity. */
    private var entryId: String? = null
    private var destinationId = 0

    /** Whether the flow has ended ([close]) with no newer link's in its place. */
    val closed: Boolean get() = scope == null

    /** [entry] is this screen's: from here on the back stack's changes are its to hear ([CloudInvites.screen]). */
    fun attach(entry: NavBackStackEntry) {
        entryId = entry.id
        destinationId = entry.destination.id
        CloudInvites.screen = this
    }

    /** [nav]'s back stack changed and [destination] is on top: called inside the `navigate` or `popBackStack` that changed it. */
    fun destinationChanged(nav: NavController, destination: NavDestination) {
        val id = entryId ?: return
        // Asked by the destination's id, which reads the stack itself; the lookup by route type reads `currentBackStack`, which a listener sees a step behind.
        val held = try {
            nav.getBackStackEntry(destinationId).id == id
        } catch (_: IllegalArgumentException) {
            false
        }
        if (!held) return close()
        take()
        if (!destination.signInStep) flow?.signInStepLeft()
    }

    /** The link waiting for this screen, if any, becomes the one it shows. */
    fun take() {
        CloudInvites.take()?.let(::open)
    }

    fun open(invite: CloudInviteLink) {
        close()
        val next = CoroutineScope(viewModelScope.coroutineContext + Job(viewModelScope.coroutineContext[Job]))
        scope = next
        flow = CloudInviteFlow(invite, service, next)
    }

    /** Ends the flow where it is: its calls are dropped unanswered and its consent with them. What it showed stays, for the screen to leave with. */
    fun close() {
        flow?.close()
        scope?.cancel()
        scope = null
    }

    override fun onCleared() {
        if (CloudInvites.screen === this) CloudInvites.screen = null
        close()
    }
}

/**
 * Tells the invite screen of [nav]'s back stack as it changes
 * ([CloudInviteHolder.destinationChanged]), from the app's root, where
 * [nav] is made: a listener there is on the navigation from its first
 * moment, again each time the activity is made anew, whatever is on top.
 * An invite's consent ends with the screen that carried it, not when
 * something is next drawn (contract v2 §2).
 */
@Composable
fun CloudInviteWatch(nav: NavController) {
    DisposableEffect(nav) {
        val watch = NavController.OnDestinationChangedListener { controller, destination, _ -> CloudInvites.screen?.destinationChanged(controller, destination) }
        nav.addOnDestinationChangedListener(watch)
        onDispose { nav.removeOnDestinationChangedListener(watch) }
    }
}

/** The screens of the account's sign-in step: its welcome and providers, and Continue with email's two. */
private val NavDestination.signInStep: Boolean
    get() = hasRoute<CloudRoute>() || hasRoute<CloudEmailRoute>() || hasRoute<CloudEmailCodeRoute>()

/**
 * Adds and opens the server an invite was just accepted for, as the
 * account that accepted it ([signIn]) and nobody else (contract v2 §1):
 * always with a server token of that account's own, through the sign-in
 * that tells people apart ([com.slopus.happy.connection.AgentConnections.addServer]).
 * A connection already on the phone is reused only when it is that
 * member's on that server; one for the same server that is another
 * member's, or signed out, is neither opened in its place nor replaced.
 * A failure there is the server sign-in's to try again, never the accept.
 */
internal fun NavHostController.joinCloudServer(graph: AppGraph, server: CloudServer, signIn: Long) {
    val origin = server.origin ?: return
    graph.startServerSignIn(origin, cloudId = server.id, cloudSignIn = signIn, cloudTitle = server.title)
    navigate(ServerSignInRoute) { popUpTo(CloudRoute); launchSingleTop = true }
}

/**
 * The invite screen's holder, [entry]'s own: it takes the link waiting for
 * the screen ([CloudInvites]), now and whenever a newer one comes, and
 * hears of the back stack from here on ([CloudInviteHolder.attach]). With
 * no link to show (restored after the process went, and the token with it)
 * the screen leaves.
 */
@Composable
internal fun rememberCloudInviteHolder(service: CloudInviteService, nav: NavController, entry: NavBackStackEntry): CloudInviteHolder {
    val holder = viewModel { CloudInviteHolder(service) }
    val incoming by CloudInvites.pending.collectAsStateWithLifecycle()
    DisposableEffect(holder, entry.id) {
        holder.attach(entry)
        onDispose {}
    }
    LaunchedEffect(incoming) {
        holder.take()
        if (holder.flow == null) nav.popBackStack()
    }
    return holder
}

@Composable
private fun CloudInviteEntry(graph: AppGraph, account: CloudAccount, nav: NavHostController, entry: NavBackStackEntry) {
    val holder = rememberCloudInviteHolder(account, nav, entry)
    // A session that is over signs out here, so Join asks for the sign-in rather than failing.
    LaunchedEffect(Unit) { account.signedIn() }
    val flow = holder.flow ?: return
    val state by account.state.collectAsStateWithLifecycle()
    val step = flow.step
    LaunchedEffect(step) {
        val joined = step as? CloudInviteStep.Joined ?: return@LaunchedEffect
        nav.popBackStack<CloudInviteRoute>(inclusive = true)
        nav.joinCloudServer(graph, joined.server, joined.signIn)
    }
    val signIn = { nav.navigate(CloudRoute) { launchSingleTop = true } }
    CloudInviteScreen(
        step = step,
        signedIn = state == CloudAccountState.SignedIn,
        image = { url -> inviteImage(url) ?: account.image(url) },
        onJoin = { flow.join(signIn) },
        onRetry = flow::load,
        onOtherAccount = {
            account.signOut()
            flow.signInAgain(signIn)
        },
        onBack = { nav.popBackStack() },
        failureClosed = flow.failureClosed,
        onCloseFailure = flow::closeFailure,
    )
}

/**
 * Continue with email's first step: Send code mails one to the address and
 * opens its code step. A 429 holds Send code for its `Retry-After`.
 */
@Composable
private fun CloudEmailStart(account: CloudAccount, nav: NavHostController, remembered: String? = null) {
    // The last sign-in's email, filled in; Forget on the welcome drops it.
    var email by rememberSaveable { mutableStateOf(remembered.orEmpty()) }
    var busy by remember { mutableStateOf(false) }
    var outcome by remember { mutableStateOf<EmailSignIn?>(null) }
    var waitUntil by rememberSaveable { mutableLongStateOf(0L) }
    val wait = secondsUntil(waitUntil)
    val scope = rememberCoroutineScope()
    CloudEmailScreen(
        email = email,
        busy = busy,
        outcome = outcome,
        wait = wait,
        onEmail = { email = it; outcome = null },
        onSend = {
            val address = email.trim()
            busy = true
            outcome = null
            scope.launch {
                try {
                    when (val answer = account.startEmail(address)) {
                        EmailSignIn.Sent -> nav.navigate(CloudEmailCodeRoute(address)) { launchSingleTop = true }
                        else -> {
                            if (answer is EmailSignIn.RateLimited) waitUntil = SystemClock.elapsedRealtime() + answer.seconds * 1000
                            outcome = answer
                        }
                    }
                } finally {
                    busy = false
                }
            }
        },
        onBack = { nav.popBackStack() },
        onDismiss = { outcome = null },
    )
}

/**
 * Continue with email's code step, for [email]: the code is checked as its
 * sixth digit comes, typed or arriving whole in the field (the keyboard's
 * clipboard suggestion, Paste, autofill: [CloudEmail.entered]), and the
 * account is signed in as with a password, back to Happy Cloud's servers;
 * a wrong code is cleared. The clipboard is never read here. Resend waits
 * a minute after each code, and a 429 holds Verify and Resend for its
 * `Retry-After`. What an answer says is over the top of the screen until
 * it is closed, or the person types or presses again.
 */
@Composable
private fun CloudEmailCode(account: CloudAccount, nav: NavHostController, email: String) {
    var code by rememberSaveable { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var outcome by remember { mutableStateOf<EmailSignIn?>(null) }
    // The first code was sent on the way here.
    var resendUntil by rememberSaveable { mutableLongStateOf(SystemClock.elapsedRealtime() + CloudEmail.RESEND_SECONDS * 1000) }
    var waitUntil by rememberSaveable { mutableLongStateOf(0L) }
    val wait = secondsUntil(waitUntil)
    val resendWait = secondsUntil(resendUntil)
    val scope = rememberCoroutineScope()
    fun ask(call: suspend () -> EmailSignIn) {
        busy = true
        outcome = null
        scope.launch {
            try {
                when (val answer = call()) {
                    EmailSignIn.SignedIn -> nav.popBackStack(CloudRoute, inclusive = false)
                    else -> {
                        when (answer) {
                            is EmailSignIn.RateLimited -> waitUntil = SystemClock.elapsedRealtime() + answer.seconds * 1000
                            EmailSignIn.Sent -> resendUntil = SystemClock.elapsedRealtime() + CloudEmail.RESEND_SECONDS * 1000
                            // Cleared for the next try, the keyboard still up.
                            EmailSignIn.InvalidCode -> code = ""
                            else -> Unit
                        }
                        outcome = answer
                    }
                }
            } finally {
                busy = false
            }
        }
    }
    val verify = { if (!busy && wait <= 0 && code.length == CloudEmail.CODE_LENGTH) ask { account.verifyEmail(email, code) } }
    CloudEmailCodeScreen(
        email = email,
        code = code,
        busy = busy,
        outcome = outcome,
        wait = wait,
        resendWait = resendWait,
        onCode = onCode@{ entered ->
            if (busy) return@onCode
            // A sixth digit, or another whole code arriving over the one there.
            val complete = entered.length == CloudEmail.CODE_LENGTH && entered != code
            code = entered
            // Typing again puts away what the last try said.
            outcome = null
            // The sixth digit, typed or arriving with the rest, checks it: nothing more to press.
            if (complete) verify()
        },
        onVerify = verify,
        onResend = { ask { account.startEmail(email) } },
        onChangeEmail = { nav.popBackStack() },
        onBack = { nav.popBackStack() },
        onDismiss = { outcome = null },
    )
}

/** Whole seconds left until [until] (elapsed realtime), counting down each second; 0 once it is past. */
@Composable
private fun secondsUntil(until: Long): Long {
    fun left() = ((until - SystemClock.elapsedRealtime() + 999) / 1000).coerceAtLeast(0)
    var seconds by remember(until) { mutableLongStateOf(left()) }
    LaunchedEffect(until) {
        while (seconds > 0) {
            // To the next whole second left.
            delay((until - SystemClock.elapsedRealtime()).mod(1000L).takeIf { it > 0 } ?: 1000L)
            seconds = left()
        }
    }
    return seconds
}

/**
 * Back in the app with the account's browser sign-in still out: given up
 * ([CloudAccount.browserGivenUp]), so the welcome's spinner clears. A
 * closed Custom Tab says nothing, but its redirect (MainActivity's new
 * intent) and the Auth Tab's result both come before the resume: still in
 * the browser on resume is a tab closed, or the app back, with no answer.
 */
@Composable
internal fun CloudBrowserReturn(account: CloudAccount) {
    LifecycleResumeEffect(account) {
        account.browserGivenUp()
        onPauseOrDispose {}
    }
}

/** Server names as typed: lower case, only what a name may hold, at most 32. */
internal object CloudNames {
    private val rule = Regex("^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$")

    fun typed(text: String): String = text.lowercase().filter { it in 'a'..'z' || it in '0'..'9' || it == '-' }.take(32)

    /** 3 to 32 of them, not starting or ending with a dash: the accounts service's rule. */
    fun valid(name: String): Boolean = rule.matches(name)
}

/**
 * The account's sign-in in the app, never the external browser: an Auth Tab,
 * ephemeral (no cookie of the browser's comes in, so after Back signs out
 * the next sign-in can pick another GitHub account), which hands the
 * `happy://` redirect straight back to [launcher]. A browser without Auth
 * Tab opens it as a Custom Tab, whose redirect comes through MainActivity as
 * any sign-in's does. False when no browser here could open it.
 */
internal fun openAuthTab(context: android.content.Context, launcher: ActivityResultLauncher<android.content.Intent>, url: String, dark: Boolean): Boolean {
    val intent = AuthTabIntent.Builder()
        .setEphemeralBrowsingEnabled(true)
        .setColorScheme(if (dark) CustomTabsIntent.COLOR_SCHEME_DARK else CustomTabsIntent.COLOR_SCHEME_LIGHT)
        .build()
    return try {
        intent.launch(launcher, android.net.Uri.parse(url), ServerSignInFlow.REDIRECT_SCHEME)
        true
    } catch (_: android.content.ActivityNotFoundException) {
        android.widget.Toast.makeText(context, R.string.team_server_no_browser, android.widget.Toast.LENGTH_LONG).show()
        false
    }
}
