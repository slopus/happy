package com.slopus.happy.ui.gates

import com.slopus.happy.ui.connection.SetupDesktopRoute

import com.slopus.happy.ui.connection.LocalAgentPictures
import androidx.compose.runtime.CompositionLocalProvider
import androidx.activity.compose.BackHandler
import androidx.annotation.RawRes
import androidx.compose.animation.AnimatedContent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import com.slopus.happy.ui.theme.happyTextStyle
import com.slopus.happy.ui.connection.Spinner
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.NavDestination
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.toRoute
import com.slopus.happy.analytics.AnalyticsReasons
import com.slopus.happy.analytics.InviteSurface
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.Permission
import com.slopus.happy.agent.WireProfileResponse
import com.slopus.happy.agent.decode
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.onboarding.CloudOnboarding
import com.slopus.happy.onboarding.CloudOnboardingMarks
import com.slopus.happy.onboarding.OnboardingApi
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.onboarding.Event
import com.slopus.happy.onboarding.OnboardingFlow
import com.slopus.happy.onboarding.Screen
import com.slopus.happy.onboarding.Top
import com.slopus.happy.onboarding.OnboardingGate
import com.slopus.happy.onboarding.OnboardingPlan
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.conversation.ConversationRoute
import com.slopus.happy.ui.connection.CloudAction
import com.slopus.happy.ui.connection.CloudFrame
import com.slopus.happy.ui.connection.CloudProfileScreen
import com.slopus.happy.ui.connection.NotePill
import com.slopus.happy.ui.connection.rememberPersonSeed
import com.slopus.happy.ui.connection.rememberPhoto
import com.slopus.happy.ui.connection.rememberProfilePhotoPicker
import com.slopus.happy.agent.CloudDestination
import com.slopus.happy.agent.CloudProviders
import com.slopus.happy.plugins.ClusterPlugins
import com.slopus.happy.plugins.InstallationStatus
import com.slopus.happy.plugins.PluginAuthMethod
import com.slopus.happy.plugins.PluginsState
import com.slopus.happy.plugins.PluginsSource
import com.slopus.happy.ui.connection.rememberDestinations
import com.slopus.happy.agent.CloudProvidersSource
import com.slopus.happy.agent.CloudSignInRun
import com.slopus.happy.ui.plugins.PluginRoute
import com.slopus.happy.ui.page
import com.slopus.happy.ui.NavMotion
import com.slopus.happy.ui.start.GrainGradient
import com.slopus.happy.ui.start.StartSpec
import com.slopus.happy.ui.browser.openCustomTab
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.onboarding.TeamInvites
import com.slopus.happy.push.PushServices
import com.slopus.happy.push.rememberNotificationPermission
import com.slopus.happy.push.requestOrOpenSettings
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.Serializable

/** A Happy Cloud server's onboarding over its home, for connection [connectionId]: its [OnboardingFlow]'s walk. */
@Serializable data class CloudOnboardingRoute(val connectionId: String)

object CloudOnboardingTags {
    const val PROGRESS = "cloudOnboarding.progress"
    const val PROBLEM = "cloudOnboarding.problem"
    /** The bar's ✕: Save and exit, or Exit (leaving the server) while a step blocks. */
    const val SAVE_EXIT = "cloudOnboarding.saveExit"
    const val EXIT = "cloudOnboarding.exit"
    fun screen(key: String) = "cloudOnboarding.screen.$key"
}

fun NavGraphBuilder.cloudOnboardingRoutes(graph: AppGraph, nav: NavHostController) {
    page<CloudOnboardingRoute> { entry -> CloudOnboardingPage(graph, nav, entry.toRoute<CloudOnboardingRoute>()) }
}

@Composable
fun rememberCloudOnboarding(graph: AppGraph, connectionId: String?): AgentSession? = remember(connectionId) {
    connectionId?.let(graph.agentSessions::session)?.also { it.onboarding?.send(Event.Opened()) }
}

/**
 * Over home from its first frame while the flow is [OnboardingFlow.covered]:
 * the gradient the steps open on, so home never shows before them. Never a
 * blank wait: a moment on, it says what is opening.
 */
@Composable
fun CloudOnboardingCoverView(session: AgentSession?) {
    val covered = session?.onboarding?.flow?.collectAsStateWithLifecycle()?.value?.covered == true
    val dark = HappyTheme.colors.dark
    AnimatedVisibility(covered, enter = EnterTransition.None, exit = fadeOut(tween(COVER_FADE_MILLIS))) {
        // Nothing under it is touched meanwhile.
        Box(Modifier.fillMaxSize().pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent().changes.forEach { it.consume() } } }) {
            GrainGradient(palette = if (dark) StartSpec.darkPalette else StartSpec.lightPalette, modifier = Modifier.fillMaxSize())
            // Said only once the wait is one: a blink of words would be a flash.
            var says by remember { mutableStateOf(false) }
            LaunchedEffect(Unit) { delay(COVER_SAYS_MILLIS); says = true }
            AnimatedVisibility(says, enter = fadeIn(tween(COVER_FADE_MILLIS)), modifier = Modifier.align(Alignment.Center)) {
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    Spinner()
                    val server = session?.server
                    Text(
                        stringResource(R.string.cloud_connecting, HappyCloud.handle(server) ?: server.orEmpty()),
                        style = happyTextStyle(fontSize = 17, lineHeight = 22, weight = FontWeight.SemiBold),
                        color = if (dark) StartSpec.darkText else StartSpec.lightText,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.padding(horizontal = 32.dp),
                    )
                }
            }
        }
    }
}

/** Setup Desktop's own pages: while one is open it isn't offered again. */
private fun NavDestination.offersDesktop() =
    hasRoute<SetupDesktopRoute>() || hasRoute<com.slopus.happy.ui.start.CloudDesktopRoute>() || hasRoute<com.slopus.happy.ui.connection.DesktopSignInRoute>()

private fun topOf(destination: NavDestination?): Top = when {
    destination?.hasRoute<HomeRoute>() == true -> Top.Home
    destination?.hasRoute<CloudOnboardingRoute>() == true -> Top.Walk
    else -> Top.Other
}

private const val COVER_FADE_MILLIS = 250
private const val COVER_SAYS_MILLIS = 300L
private const val COVER_LIMIT_MILLIS = 3_000L

/** Reconcile against the live stack and flow together, including a restored walk. */
@Composable
fun CloudOnboardingEffect(graph: AppGraph, nav: NavHostController, session: AgentSession?) {
    val driver = session?.onboarding ?: return
    val connectionId = session.connectionId
    val flow by driver.flow.collectAsStateWithLifecycle()
    val entry by nav.currentBackStackEntryAsState()
    val top = topOf(entry?.destination)
    DisposableEffect(driver) { onDispose { driver.send(Event.Shown(Top.Other)) } }
    LaunchedEffect(driver, flow.covered, top, flow.screen is Screen.Finishing) {
        if (!flow.covered) return@LaunchedEffect
        delay(if (top == Top.Home || entry == null) COVER_LIMIT_MILLIS else NavMotion.DURATION_MILLIS.toLong())
        driver.send(Event.Settled)
    }
    LaunchedEffect(driver, flow.screen, entry) {
        val now = topOf(nav.currentBackStackEntry?.destination)
        driver.send(Event.Shown(now))
        val current = driver.flow.value
        val screen = current.screen
        when {
            screen == Screen.Leaving -> leaveServer(graph, connectionId, session.server)
            now == Top.Other -> Unit
            screen is Screen.Landing -> {
                nav.navigate(ConversationRoute(connectionId, screen.agent)) {
                    if (now == Top.Walk) popUpTo<CloudOnboardingRoute> { inclusive = true }
                }
                driver.send(Event.Landed)
            }
            current.walking && now == Top.Home -> nav.navigate(CloudOnboardingRoute(connectionId))
            !current.walking && now == Top.Walk -> nav.popBackStack()
        }
    }
    // Setup Desktop, the walk's last step on this phone: offered once the server's steps are walked here to their end,
    // over whatever the walk lands on, until it is answered (Skip for now, or a computer signed in from here).
    val marks = graph.cloudOnboardingMarks
    val server = session.server?.takeIf { HappyCloud.handle(it) != null }
    LaunchedEffect(server, flow.screen is Screen.Finishing) {
        if (server != null && flow.screen is Screen.Finishing) marks.offerDesktop(server)
    }
    val offers by marks.desktopOffers.collectAsStateWithLifecycle()
    val offered = server != null && server in offers
    LaunchedEffect(offered, flow.screen, flow.walking, entry) {
        if (!offered || flow.walking || flow.screen != Screen.Away) return@LaunchedEffect
        // Once: not over itself, its guide or a computer's sign-in under way, and only over the server's own pages.
        if (nav.currentBackStack.value.any { it.destination.offersDesktop() }) return@LaunchedEffect
        val here = nav.currentBackStackEntry?.destination
        if (here?.hasRoute<HomeRoute>() == true || here?.hasRoute<ConversationRoute>() == true) nav.navigate(SetupDesktopRoute(connectionId))
    }
    val profiled = "profile" in flow.passed || flow.onboarding?.gate("profile")?.status == OnboardingGate.Status.Done
    LaunchedEffect(profiled) {
        if (!profiled) return@LaunchedEffect
        val picture = graph.cloudOnboardingMarks.takePicture(session.server) ?: return@LaunchedEffect
        runCatching { session.client.sendBytes("PUT", "/v0/node/avatar", picture, mapOf("Content-Type" to "image/jpeg")) }
    }
}

/**
 * The walk, desktop's steps in the server's order ([OnboardingPlan],
 * happy-desktop AppCloudOnboarding.tsx), its words and its moves: Back to
 * the step before, Continue once a step is done, Skip for now on an
 * optional one still open, and Save and exit while nothing holds the
 * person. Every move is an [Event] to the flow, which says what is next.
 */
@Composable
private fun CloudOnboardingPage(graph: AppGraph, nav: NavHostController, route: CloudOnboardingRoute) {
    val connectionId = route.connectionId
    val session = remember(connectionId) { graph.agentSessions.session(connectionId) } ?: return
    val driver = session.onboarding ?: return
    val flow by driver.flow.collectAsStateWithLifecycle()
    val onboarding = flow.onboarding ?: return
    // The last step shown stays on screen as the walk leaves.
    val live = flow.plan?.takeIf { it.current != null }
    var last by remember { mutableStateOf(live) }
    if (live != null) SideEffect { last = live }
    val shown = live ?: last ?: return
    val current = shown.current ?: return
    val profile by session.profile.state.collectAsStateWithLifecycle()
    val finishing = flow.screen is Screen.Finishing
    val client = session.client
    // Back to the step before; on the first, Save and exit, or Exit while a step blocks. Held while the walk finishes.
    BackHandler(flow.screen == Screen.Walking || finishing) { driver.send(Event.Back) }
    val context = LocalContext.current
    // Each gate once as it comes to the screen: not again on a re-render, a rotation or a return from the background.
    var viewedGate by rememberSaveable { mutableStateOf<String?>(null) }
    LaunchedEffect(current.id) {
        if (viewedGate == current.id) return@LaunchedEffect
        // Kept only once told: nothing of it while analytics is off.
        if (graph.onboardingWalks.viewed(connectionId, current, System.currentTimeMillis())) viewedGate = current.id
    }
    // Apart from its arrival: a gate on screen may come to hold the person, or let them pass, as the server answers.
    LaunchedEffect(current.id, shown.stance) { graph.onboardingWalks.stance(connectionId, current, shown.stance) }
    // A gate viewed open is done or skipped once the server says so.
    LaunchedEffect(onboarding) { onboarding.gates.forEach { graph.onboardingWalks.changed(connectionId, it, System.currentTimeMillis()) } }
    // Back from the notification settings, the foreground's registration completes the gate.
    if (current.kind is OnboardingGate.Kind.MobileApp) {
        LaunchedEffect(connectionId) { graph.cloudPush.registered.filter { it == connectionId }.collect { runCatching { driver.check() } } }
    }
    // Create your profile prefilled, as iOS: the name the server has, read here when the profile isn't read yet.
    val saved by produceState<String?>(null, connectionId, current.kind == OnboardingGate.Kind.Profile) {
        if (current.kind != OnboardingGate.Kind.Profile || profile.name.isNotEmpty()) return@produceState
        value = try {
            client.decode<WireProfileResponse>("GET", "/v0/profile").profile.name
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            null
        }
    }
    // The tools step wears each plugin's logo, as Plugins does.
    CompositionLocalProvider(LocalAgentPictures provides session.pictures) {
        CloudOnboardingFlow(
            onboarding = onboarding,
            plan = shown,
            server = graph.cloudOnboardingMarks.name(session.server) ?: session.server.orEmpty(),
            seed = rememberPersonSeed(graph, connectionId),
            name = profile.name.ifEmpty { saved.orEmpty() },
            actions = OnboardingActions(
                skip = { id -> driver.skip(id) { OnboardingApi.skip(client, id) } },
                check = driver::check,
                saveName = { name -> session.profile.rename(name); driver.check() },
                savePhoto = { jpeg -> session.profile.setPhoto(jpeg); driver.check() },
                web = HappyCloud.webApp(session.server),
                onBack = shown.previous?.let { { driver.send(Event.Back) } },
                exit = { driver.send(Event.Exit) }.takeUnless { finishing },
                leaves = shown.blocked,
                done = shown.currentDone && shown.stance == OnboardingPlan.Stance.Act,
                skippable = shown.skippable,
                leave = { driver.send(Event.Leave(current.id)) },
                inference = current.takeIf { it.kind is OnboardingGate.Kind.Inference }?.let {
                    // Only where what is added is kept, and whether Bedrock and a custom endpoint show: the step itself is the server's word.
                    val allowed = rememberDestinations(session)
                    val team = CloudDestination.Team in allowed
                    val scope = androidx.compose.runtime.key(session, team) { rememberCoroutineScope() }
                    val providers = remember(scope) {
                        CloudProvidersSource(
                            { CloudProviders.read(client) },
                            { CloudProviders.signIns(client) },
                            session.events,
                            scope,
                            readCustom = if (team) suspend { CloudProviders.customCount(client) } else null,
                        )
                    }
                    remember(providers, allowed) {
                        InferenceHost(
                            providers = providers.connections,
                            capabilities = providers.capabilities,
                            customCount = providers.customCount,
                            allowed = allowed,
                            addCredential = { to, vendor, kind, secret ->
                                CloudProviders.addCredential(client, CloudProviders.container(to, vendor), vendor, kind, secret)
                                graph.onboardingWalks.connected(connectionId, vendor)
                            },
                            signIn = { vendor, to, runScope ->
                                CloudSignInRun(client, runScope, vendor, to, signedIn = { graph.onboardingWalks.connected(connectionId, vendor) })
                            },
                            defineCustom = { draft ->
                                CloudProviders.defineCustom(client, draft)
                                graph.onboardingWalks.connected(connectionId, "custom")
                            },
                            saveBedrockRegion = { region -> CloudProviders.saveBedrockRegion(client, region) },
                            // The connections, and the gate, which a first account completes.
                            changed = {
                                providers.retry()
                                scope.launch { runCatching { driver.check() } }
                            },
                        )
                    }
                },
                plugins = current.takeIf { it.kind is OnboardingGate.Kind.Plugins }?.let {
                    val scope = rememberCoroutineScope()
                    val plugins = remember(session) {
                        PluginsSource(ClusterPlugins(client) { session.permissions.value.allows(Permission.MCP_MANAGE) }, session.events, scope)
                    }
                    val dark = HappyTheme.colors.dark
                    PluginsHost(
                        plugins.state,
                        open = { key ->
                            // A plugin that signs in on the web (GitHub's App) goes straight to that page; any other to its own.
                            val snapshot = (plugins.state.value as? PluginsState.Loaded)?.snapshot
                            val plugin = snapshot?.plugin(key)
                            val method = plugin?.authMethods?.firstOrNull { it is PluginAuthMethod.OAuth }
                            if (snapshot == null || plugin == null || method == null || !snapshot.mayInstall(plugin)) {
                                nav.navigate(PluginRoute(connectionId, key))
                            } else {
                                scope.launch {
                                    runCatching {
                                        plugins.write {
                                            val id = snapshot.installationsOf(key).firstOrNull { it.status != InstallationStatus.Active }?.id ?: install(plugin)
                                            connect(id, method.id)
                                        }
                                    }.onSuccess { openCustomTab(context, it, dark) }.onFailure { nav.navigate(PluginRoute(connectionId, key)) }
                                }
                            }
                        },
                        refresh = plugins::refresh,
                    )
                },
                teammates = current.takeIf { it.kind is OnboardingGate.Kind.Teammates }?.let {
                    TeammatesHost(
                        invite = { email ->
                            val account = graph.analyticsAccount(connectionId)
                            TeamInvites.invite(client, email).also { AnalyticsReasons.inviteCreated(link = email == null, InviteSurface.Onboarding, account) }
                        },
                        share = { link -> shareLink(context, link) },
                    )
                },
                notifications = (current.kind as? OnboardingGate.Kind.MobileApp)?.let { app ->
                    val permission = rememberNotificationPermission()
                    val services = remember(context) { PushServices.get(context) }
                    NotificationsHost(
                        turnOn = {
                            when {
                                !withContext(Dispatchers.IO) { services.fcm.supported } -> PushOutcome.Unsupported
                                !permission.requestOrOpenSettings().granted -> PushOutcome.Denied
                                else -> coroutineScope {
                                    // Listening before asking, so a quick registration isn't missed.
                                    val taken = async(start = CoroutineStart.UNDISPATCHED) { graph.cloudPush.registered.first { it == connectionId } }
                                    graph.cloudPush.refresh()
                                    withTimeoutOrNull(REGISTRATION_WAIT) { taken.await() } ?: run {
                                        taken.cancel()
                                        throw IllegalStateException("push registration not taken")
                                    }
                                    PushOutcome.Registered
                                }
                            }
                        },
                        openSettings = permission::openSettings,
                        store = { openUrl(context, app.playStoreUrl ?: PLAY_STORE) },
                    )
                },
            ),
        )
    }
}

/** What the flow's screens do, each answered by the server's onboarding as it is next. */
class OnboardingActions(
    /** Skips an optional step, then leaves it. */
    val skip: suspend (gateId: String) -> Unit,
    val check: suspend () -> Unit,
    val saveName: suspend (String) -> Unit,
    val savePhoto: suspend (ByteArray) -> Unit,
    /** The server in the web app, for what this server takes only there (invites, where it has no route for them). */
    val web: String?,
    /** Back to the step before; null on the first. */
    val onBack: (() -> Unit)?,
    /** Save and exit, or while a step blocks ([leaves]) Exit; null while the flow finishes. */
    val exit: (() -> Unit)?,
    /** Exit leaves the server ([leaveServer]) rather than putting the flow away. */
    val leaves: Boolean = false,
    /** The step on screen is done: Continue leaves it. */
    val done: Boolean = false,
    /** Skip for now is offered: an optional step still open that the person can do. */
    val skippable: Boolean = false,
    /** Leaves the step on screen for the next one. */
    val leave: () -> Unit = {},
    /** The inference gate's providers; null while it isn't shown. */
    val inference: InferenceHost? = null,
    /** The plugins gate's catalog; null while it isn't shown. */
    val plugins: PluginsHost? = null,
    /** The teammates gate's invites; null while it isn't shown. */
    val teammates: TeammatesHost? = null,
    /** The mobileApp gate's push; null while it isn't shown. */
    val notifications: NotificationsHost? = null,
)

/** The bar's round ✕: Save and exit, or Exit while a step blocks; each its own words for TalkBack and its own tag. */
@Composable
internal fun exitAction(actions: OnboardingActions): CloudAction? = actions.exit?.let {
    if (actions.leaves) CloudAction(stringResource(R.string.cloud_onboarding_leave), it, tag = CloudOnboardingTags.EXIT)
    else CloudAction(stringResource(R.string.cloud_onboarding_save_exit), it, tag = CloudOnboardingTags.SAVE_EXIT)
}

/**
 * Out of a server whose steps block the person (it does nothing for them
 * meanwhile): back to the account that was open when it was joined here,
 * else another that can be read, else the first screen. Its steps show
 * again whenever it is opened again.
 */
private suspend fun leaveServer(graph: AppGraph, connectionId: String, server: String?) {
    val other = graph.usableAccount(excluding = connectionId)
    val next = when (val came = server?.let(graph.cloudOnboardingMarks::cameFrom)) {
        is CloudOnboardingMarks.CameFrom.Account -> came.id.takeIf { id ->
            id != connectionId && (graph.agentConnections.accounts.value.any { it.id == id && !it.waitlisted } ||
                graph.accountStore.registry.value.entry(id)?.let { it.serverConfirmed && graph.accountStore.unreadable.value.readable(it) } == true)
        } ?: other
        CloudOnboardingMarks.CameFrom.Nothing -> null
        null -> other
    }
    if (next != null) graph.open(next).join()
    // A switch can be refused (for example, the account was removed). Never strand the walk in Leaving.
    if (graph.accountStore.registry.value.activeId == connectionId) {
        graph.whileSwitching {
            withContext(Dispatchers.IO) { graph.accountStore.select(null) }
            graph.auth.reload()
        }
    }
}

/** Continue on a step whose gate is done. */
@Composable
internal fun continueAction(actions: OnboardingActions): CloudAction = CloudAction(stringResource(R.string.common_continue), actions.leave)

/** How long Turn on notifications waits for the server to take this phone's registration. */
private const val REGISTRATION_WAIT = 20_000L

/** Google Play's page for Happy, where the server names none. */
internal const val PLAY_STORE = "https://play.google.com/store/apps/details?id=com.ex3ndr.happy"

/**
 * The flow itself, one full screen per step on Happy Cloud's gradient,
 * each taking the last one's place as the person moves on; a short bar at
 * the top fills as steps are done (hidden for a flow of one).
 */
@Composable
internal fun CloudOnboardingFlow(
    onboarding: CloudOnboarding,
    plan: OnboardingPlan,
    server: String,
    seed: String,
    name: String?,
    actions: OnboardingActions,
) {
    val gate = plan.current ?: return
    Box(Modifier.fillMaxSize()) {
        AnimatedContent(
            targetState = gate.id to plan.stance,
            transitionSpec = {
                // Back to an earlier step comes in from the left, as a pop does; anything else from the right.
                val order = plan.gates.map { it.id }
                val to = order.indexOf(targetState.first)
                val back = to >= 0 && to < order.indexOf(initialState.first)
                (slideInHorizontally { if (back) -it / 4 else it / 4 } + fadeIn()) togetherWith fadeOut()
            },
            label = "onboarding",
        ) { (id, stance) ->
            val shown = plan.gates.firstOrNull { it.id == id } ?: gate
            Box(Modifier.fillMaxSize().testTag(CloudOnboardingTags.screen(id))) {
                if (stance == OnboardingPlan.Stance.Act) GateScreen(shown, onboarding, server, seed, name, actions)
                else HeldScreen(shown, stance, plan.owners, onboarding, actions)
            }
        }
        if (plan.sequence.size > 1) Progress(plan.progress, Modifier.align(Alignment.TopCenter))
    }
}

/** A short capsule centred where the bar is, filling as gates are done. */
@Composable
private fun Progress(fraction: Float, modifier: Modifier) {
    val dark = HappyTheme.colors.dark
    val text = if (dark) StartSpec.darkText else StartSpec.lightText
    val label = stringResource(R.string.cloud_onboarding_progress)
    Box(
        modifier
            .windowInsetsPadding(WindowInsets.statusBars)
            .padding(top = 29.dp)
            .size(96.dp, 6.dp)
            .clip(RoundedCornerShape(50))
            .background(text.copy(alpha = 0.18f))
            .semantics {
                contentDescription = label
                progressBarRangeInfo = ProgressBarRangeInfo(fraction, 0f..1f)
            }
            .testTag(CloudOnboardingTags.PROGRESS),
    ) {
        val animated by androidx.compose.animation.core.animateFloatAsState(fraction.coerceIn(0f, 1f), label = "progress")
        Box(Modifier.fillMaxHeight().fillMaxWidth(animated).clip(RoundedCornerShape(50)).background(text))
    }
}

/**
 * One screen with nothing typed: its scene, its words, its action and an
 * optional quieter one (Skip for now); what went wrong shows under the
 * words. An action runs once at a time, its button spinning meanwhile.
 */
@Composable
internal fun Notice(
    @RawRes art: Int,
    title: String,
    body: String,
    primary: Pair<String, suspend () -> Unit>?,
    secondary: Pair<String, suspend () -> Unit>? = null,
    actions: OnboardingActions,
    failure: String = stringResource(R.string.cloud_onboarding_couldnt_check),
    secondaryFailure: String = stringResource(R.string.cloud_onboarding_couldnt_skip),
) {
    val runner = rememberRunner()
    CloudFrame(
        pinActions = true,
        raised = true,
        title = title,
        onBack = actions.onBack,
        closeAction = exitAction(actions),
        body = body,
        art = art,
        primary = primary?.let { (label, act) -> CloudAction(label, { runner.run(0, failure, act) }, enabled = runner.running == null, loading = runner.running == 0) },
        secondary = secondary?.let { (label, act) -> CloudAction(label, { runner.run(1, secondaryFailure, act) }, enabled = runner.running == null) },
    ) {
        Problem(runner.problem)
    }
}

@Composable
private fun GateScreen(gate: OnboardingGate, onboarding: CloudOnboarding, server: String, seed: String, name: String?, actions: OnboardingActions) {
    when (gate.kind) {
        OnboardingGate.Kind.Profile -> ProfileStep(server, seed, name, actions)
        is OnboardingGate.Kind.Inference -> InferenceStep(gate, actions, server)
        is OnboardingGate.Kind.Plugins -> PluginsStep(gate.kind, actions)
        is OnboardingGate.Kind.Teammates -> TeammatesStep(server, actions)
        is OnboardingGate.Kind.MobileApp -> NotificationsStep(actions)
        // Passed over on a phone, or one this app can't show: never the gate on screen while the person can act on it.
        else -> HeldScreen(gate, OnboardingPlan.Stance.Update, emptyList(), onboarding, actions)
    }
}

/** Create your profile: the name and any picture in one step, prefilled with what the server has (another device may have saved it). */
@Composable
private fun ProfileStep(server: String, seed: String, name: String?, actions: OnboardingActions) {
    val scope = rememberCoroutineScope()
    var picked by remember { mutableStateOf<ByteArray?>(null) }
    var saving by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    val choose = rememberProfilePhotoPicker(onPicked = { picked = it }, onFailed = {})
    CloudProfileScreen(
        server = server,
        seed = seed,
        suggested = name,
        photo = rememberPhoto(picked),
        saving = saving,
        failed = failed,
        onChoosePhoto = choose,
        onSubmit = { typed ->
            saving = true
            failed = false
            scope.launch {
                try {
                    actions.saveName(typed.trim())
                    // The picture is optional: one that doesn't go up leaves the name kept.
                    picked?.let { runCatching { actions.savePhoto(it) } }
                    actions.leave()
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    failed = true
                } finally {
                    saving = false
                }
            }
        },
        onBack = actions.onBack,
        closeAction = exitAction(actions),
    )
}

/**
 * What holds the person, in desktop's words: a step this app can't show
 * asks for an update; one only someone else can complete waits for an
 * admin, named; one the server can't tell yet is almost ready. Check
 * again reads the server now.
 */
@Composable
private fun HeldScreen(gate: OnboardingGate, stance: OnboardingPlan.Stance?, owners: List<String>, onboarding: CloudOnboarding, actions: OnboardingActions) {
    val step = stepName(gate)
    val check = stringResource(R.string.cloud_onboarding_check_again) to actions.check
    when (stance) {
        OnboardingPlan.Stance.Unavailable ->
            Notice(R.raw.state_tree, stringResource(R.string.cloud_onboarding_not_ready_title), stringResource(R.string.cloud_onboarding_not_ready_body, step), check, actions = actions)
        OnboardingPlan.Stance.WaitForAdmin ->
            Notice(R.raw.state_owl, stringResource(R.string.cloud_onboarding_waiting_title), waitingBody(step, owners), check, actions = actions)
        else -> {
            val context = LocalContext.current
            val store = (onboarding.gates.firstNotNullOfOrNull { it.kind as? OnboardingGate.Kind.MobileApp })?.playStoreUrl ?: PLAY_STORE
            Notice(
                R.raw.state_magic_wand,
                stringResource(R.string.cloud_onboarding_update_title),
                stringResource(R.string.cloud_onboarding_update_body),
                primary = stringResource(R.string.cloud_onboarding_update_action) to suspend { openUrl(context, store) },
                actions = actions,
            )
        }
    }
}

/** "Olga", "Olga or Sam", "Olga, Sam or Ana": who the person waits on, and what for. */
@Composable
private fun waitingBody(step: String, owners: List<String>): String = when (owners.size) {
    0 -> stringResource(R.string.cloud_onboarding_waiting_body_owner, step)
    1 -> stringResource(R.string.cloud_onboarding_waiting_body_one, owners[0], step)
    else -> stringResource(
        R.string.cloud_onboarding_waiting_body_owners,
        stringResource(R.string.cloud_onboarding_owners_or, owners.dropLast(1).joinToString(", "), owners.last()),
        step,
    )
}

/** A gate, as desktop's step bar names it. */
@Composable
internal fun stepName(gate: OnboardingGate): String = stringResource(
    when (gate.kind) {
        OnboardingGate.Kind.Profile -> R.string.cloud_onboarding_step_profile
        is OnboardingGate.Kind.Inference -> R.string.cloud_onboarding_step_inference
        is OnboardingGate.Kind.Plugins -> R.string.cloud_onboarding_step_plugins
        OnboardingGate.Kind.Computer -> R.string.cloud_onboarding_step_computer
        is OnboardingGate.Kind.Teammates -> R.string.cloud_onboarding_step_teammates
        is OnboardingGate.Kind.MobileApp -> R.string.cloud_onboarding_step_mobile_app
        OnboardingGate.Kind.PaymentMethod -> R.string.cloud_onboarding_step_payment_method
        OnboardingGate.Kind.Payment -> R.string.cloud_onboarding_step_payment
        OnboardingGate.Kind.Unknown -> R.string.cloud_onboarding_step_unknown
    },
)

internal fun openUrl(context: android.content.Context, url: String) {
    // A Happy Cloud invite is the app's own to open, on its invite screen.
    if (com.slopus.happy.ui.connect.DeepLinks.offerCloudInvite(url)) return
    try {
        context.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(url)).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (_: android.content.ActivityNotFoundException) {
    }
}

/** The share sheet with an invite's link. */
private fun shareLink(context: android.content.Context, link: String) {
    val send = android.content.Intent(android.content.Intent.ACTION_SEND).setType("text/plain").putExtra(android.content.Intent.EXTRA_TEXT, link)
    try {
        context.startActivity(android.content.Intent.createChooser(send, null).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (_: android.content.ActivityNotFoundException) {
    }
}
