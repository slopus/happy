package com.slopus.happy.ui.gates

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
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.toRoute
import com.slopus.happy.analytics.AnalyticsReasons
import com.slopus.happy.analytics.LandsOn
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
import com.slopus.happy.ui.connection.destinations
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

/**
 * A Happy Cloud server's onboarding over its home, for connection
 * [connectionId]; [profiled]: its profile was made as it was joined
 * (Create your profile at sign-in), so the walk starts past it.
 */
@Serializable data class CloudOnboardingRoute(val connectionId: String, val profiled: Boolean = false)

object CloudOnboardingTags {
    const val PROGRESS = "cloudOnboarding.progress"
    const val PROBLEM = "cloudOnboarding.problem"
    /** The bar's ✕: Save and exit, or Exit (leaving the server) while a step blocks. */
    const val SAVE_EXIT = "cloudOnboarding.saveExit"
    const val EXIT = "cloudOnboarding.exit"
    fun screen(key: String) = "cloudOnboarding.screen.$key"
}

/**
 * Servers, by address, whose profile was made as they were joined (Create
 * your profile before the server is kept): their walk starts past it, so
 * the profile is never asked twice. Taken once, by the first home.
 */
object CloudOnboardingProfiled {
    private val servers = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()

    fun add(server: String) {
        servers += server
    }

    fun take(server: String?): Boolean = server != null && servers.remove(server)
}

/**
 * Servers, by address, joined on this phone (new to it) and not yet landed
 * in: every joiner, member or owner, ends where the server lands them
 * ([land]), whether there were steps to walk or not.
 */
object CloudOnboardingJoins {
    private val servers = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()

    fun add(server: String) {
        servers += server
    }

    operator fun contains(server: String?): Boolean = server != null && server in servers

    /** Landed (or gone home): the join is over. */
    fun landed(server: String?) {
        server?.let(servers::remove)
    }
}

fun NavGraphBuilder.cloudOnboardingRoutes(graph: AppGraph, nav: NavHostController) {
    page<CloudOnboardingRoute> { entry -> CloudOnboardingPage(graph, nav, entry.toRoute<CloudOnboardingRoute>(), entry.id) }
}

/**
 * Over home from its first frame when its flow will show a step, as
 * onboarding stands (the server's last answer kept on this phone, or read),
 * or when it was just joined ([CloudOnboardingJoins]: it lands, [land]):
 * the gradient the steps open on, until they, or where it lands, have slid
 * over home, so home never shows before them. Never a wait on the network,
 * and never a blank one: a moment on, it says what is opening ([server]).
 * Gone (fading) as soon as there is nothing to show, and within a few
 * seconds whatever happens; a join's, once its wait for the landing is over.
 */
class CloudOnboardingCover(shown: Boolean, val server: String) {
    var shown by mutableStateOf(shown)
}

@Composable
fun rememberCloudOnboardingCover(graph: AppGraph, connectionId: String?): CloudOnboardingCover = remember(connectionId) {
    val session = connectionId?.let { graph.agentSessions.session(it) }
    val source = session?.onboarding
    val now = source?.current?.value
    val plan = now?.let { OnboardingPlan.of(it, emptySet()) }
    val steps = plan?.current != null && (!source.later.value || plan.blocked)
    CloudOnboardingCover(steps || session?.server in CloudOnboardingJoins, HappyCloud.handle(session?.server) ?: session?.server.orEmpty())
}

/** [cover], drawn over everything under it. */
@Composable
fun CloudOnboardingCoverView(cover: CloudOnboardingCover) {
    val dark = HappyTheme.colors.dark
    AnimatedVisibility(cover.shown, enter = EnterTransition.None, exit = fadeOut(tween(COVER_FADE_MILLIS))) {
        // Nothing under it is touched meanwhile.
        Box(Modifier.fillMaxSize().pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent().changes.forEach { it.consume() } } }) {
            GrainGradient(palette = if (dark) StartSpec.darkPalette else StartSpec.lightPalette, modifier = Modifier.fillMaxSize())
            // Said only once the wait is one: a blink of words would be a flash.
            var says by remember { mutableStateOf(false) }
            LaunchedEffect(Unit) { delay(COVER_SAYS_MILLIS); says = true }
            AnimatedVisibility(says, enter = fadeIn(tween(COVER_FADE_MILLIS)), modifier = Modifier.align(Alignment.Center)) {
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    Spinner()
                    Text(
                        stringResource(R.string.cloud_connecting, cover.server),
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

private const val COVER_FADE_MILLIS = 250
private const val COVER_SAYS_MILLIS = 300L
private const val COVER_GIVE_UP_MILLIS = 3_000L

/**
 * Shows the open connection's onboarding over its home whenever the server
 * says a step is left for the person ([OnboardingPlan]) and home is on
 * screen: again whenever it stops being finished (nothing latches), and
 * after Save and exit only while a step blocks. With nothing a phone shows
 * left but onboarding not finished (only what is done on a computer),
 * it is completed once, quietly. A server just joined with nothing to walk
 * ([CloudOnboardingJoins]) is completed the same way, and lands ([land]).
 * The picture Create your server was given becomes the server's once its
 * creator's profile is saved (desktop's order).
 */
@Composable
fun CloudOnboardingEffect(graph: AppGraph, nav: NavHostController, connectionId: String?, cover: CloudOnboardingCover) {
    val session = remember(connectionId) { connectionId?.let { graph.agentSessions.session(it) } }
    val source = session?.onboarding
    LaunchedEffect(cover, source) {
        // A join's waits as long as its landing may (LANDING_WAIT).
        if (source == null) cover.shown = false else delay(if (session.server in CloudOnboardingJoins) LANDING_WAIT + COVER_GIVE_UP_MILLIS else COVER_GIVE_UP_MILLIS)
        cover.shown = false
    }
    if (session == null || source == null) return
    val onboarding by source.current.collectAsStateWithLifecycle()
    val later by source.later.collectAsStateWithLifecycle()
    val entry by nav.currentBackStackEntryAsState()
    val home = entry?.destination?.hasRoute<HomeRoute>() == true
    // What opened over home has slid into place: the cover goes.
    LaunchedEffect(home, entry != null) {
        if (home || entry == null) return@LaunchedEffect
        delay(NavMotion.DURATION_MILLIS.toLong())
        cover.shown = false
    }
    val profiled = remember(connectionId) { CloudOnboardingProfiled.take(session.server) }
    var completedQuietly by remember(connectionId) { mutableStateOf(false) }
    var landing by remember(connectionId) { mutableStateOf(false) }
    LaunchedEffect(onboarding?.gate("profile")?.status) {
        if (!profiled && onboarding?.gate("profile")?.status != com.slopus.happy.onboarding.OnboardingGate.Status.Done) return@LaunchedEffect
        val picture = graph.cloudOnboardingMarks.takePicture(session.server) ?: return@LaunchedEffect
        runCatching { session.client.sendBytes("PUT", "/v0/node/avatar", picture, mapOf("Content-Type" to "image/jpeg")) }
    }
    LaunchedEffect(onboarding, later, home) {
        val now = onboarding ?: return@LaunchedEffect
        if (!home) return@LaunchedEffect
        val plan = OnboardingPlan.of(now, if (profiled) setOf("profile") else emptySet())
        if (plan.current == null) {
            if (session.server in CloudOnboardingJoins) {
                landing = true
            } else {
                cover.shown = false
                if (!now.finished && !now.legacy && !completedQuietly) {
                    completedQuietly = true
                    complete(graph, session, source)
                }
            }
            return@LaunchedEffect
        }
        if (later && !plan.blocked) return@LaunchedEffect cover.run { shown = false }
        nav.navigate(CloudOnboardingRoute(connectionId!!, profiled)) { launchSingleTop = true }
    }
    // Apart from the effect above, which each read of the onboarding restarts: the landing outlives them.
    LaunchedEffect(landing) {
        if (!landing) return@LaunchedEffect
        completedQuietly = true
        val agent = land(graph, session, source)
        if (agent != null && nav.currentBackStackEntry?.destination?.hasRoute<HomeRoute>() == true) nav.navigate(ConversationRoute(connectionId!!, agent))
        else cover.shown = false
    }
}

/**
 * Where a walk ends, as the server answers completing it (`landingAgentId`,
 * desktop's landing): the person's own Chief of Staff conversation, owner
 * or member; null, home, when it says `home`, for a server with no gates,
 * or with no answer within [LANDING_WAIT]. The join and the creation are over either way.
 */
private suspend fun land(graph: AppGraph, session: com.slopus.happy.agent.AgentSession, source: com.slopus.happy.onboarding.OnboardingSource): String? {
    val agent = if (source.current.value?.legacy == true) null else withTimeoutOrNull(LANDING_WAIT) { complete(graph, session, source) }
    CloudOnboardingJoins.landed(session.server)
    return agent
}

/**
 * `POST /v0/onboarding/complete`, then read again; where it lands the
 * person ([OnboardingApi.complete]). Refused while a gate a phone passes
 * over is required (a computer, payment): that one is done on a computer,
 * and the person isn't held here for it. Its `onboarding_completed` goes
 * as it answers, landing on the Chief of Staff when the answer names a
 * `landingAgentId`, else home, whether or not this path opens it.
 */
private suspend fun complete(graph: AppGraph, session: com.slopus.happy.agent.AgentSession, source: com.slopus.happy.onboarding.OnboardingSource): String? {
    val agent = try {
        val agent = OnboardingApi.complete(session.client)
        // The server lands people only on their own Chief of Staff (`landOn: "chief"`).
        graph.onboardingWalks.completed(session.connectionId, if (agent != null) LandsOn.ChiefOfStaff else LandsOn.Home, System.currentTimeMillis())
        agent
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        null
    }
    source.refresh()
    return agent
}

/**
 * The flow, desktop's steps in the server's order ([OnboardingPlan],
 * happy-desktop AppCloudOnboarding.tsx), its words and its moves: Back to
 * the step before, Continue once a step is done, Skip for now on an
 * optional one still open, and Save and exit while nothing holds the
 * person. Once nothing is left onboarding is completed and, for someone
 * who walked the steps here or just joined, where the server lands them
 * takes the flow's place ([land]): their own Chief of Staff.
 */
@Composable
private fun CloudOnboardingPage(graph: AppGraph, nav: NavHostController, route: CloudOnboardingRoute, entryId: String) {
    val connectionId = route.connectionId
    val session = remember(connectionId) { graph.agentSessions.session(connectionId) } ?: return
    val source = session.onboarding ?: return
    val onboarding = source.current.collectAsStateWithLifecycle().value ?: return
    val profile by session.profile.state.collectAsStateWithLifecycle()
    // Steps the person has left behind on this walk, and the one on screen, kept there until they leave it.
    var passed by rememberSaveable { mutableStateOf(if (route.profiled) listOf("profile") else emptyList()) }
    var pinned by rememberSaveable { mutableStateOf<String?>(null) }
    var finishing by remember { mutableStateOf(false) }
    val plan = OnboardingPlan.of(onboarding, passed.toSet(), pinned)
    val gate = plan.current
    if (gate != null && gate.id != pinned) SideEffect { pinned = gate.id }
    // The last step shown stays on screen while the finish is under way.
    var last by remember { mutableStateOf<OnboardingPlan?>(null) }
    if (gate != null) SideEffect { last = plan }
    val leave = { id: String ->
        if (id !in passed) passed = passed + id
        if (pinned == id) pinned = null
    }
    val client = session.client
    // Only the page on top finishes: drawn again as it leaves, it has already, and would pop what is under it.
    val onTop = { nav.currentBackStackEntry?.id == entryId }
    LaunchedEffect(gate == null) {
        if (gate != null || finishing || !onTop()) return@LaunchedEffect
        finishing = true
        val agent = if (session.server in CloudOnboardingJoins || passed.isNotEmpty()) {
            land(graph, session, source)
        } else {
            if (!onboarding.legacy) complete(graph, session, source)
            null
        }
        CloudOnboardingJoins.landed(session.server)
        if (!onTop()) return@LaunchedEffect
        if (agent != null) {
            nav.navigate(ConversationRoute(connectionId, agent)) { popUpTo<CloudOnboardingRoute> { inclusive = true } }
        } else {
            nav.popBackStack()
        }
    }
    val shown = if (gate != null) plan else last ?: return
    val scope = rememberCoroutineScope()
    // Save and exit to the server's home; while a step blocks, out of the server altogether: never a step with no way out.
    val exit = if (shown.blocked) {
        { scope.launch { leaveServer(graph, connectionId, session.server) }; Unit }
    } else {
        { source.putAway(); nav.popBackStack(); Unit }
    }
    val back = shown.previous?.let { previous -> { pinned = previous } }
    // Back to the step before; on the first, Save and exit, or Exit while a step blocks.
    BackHandler { back?.invoke() ?: exit() }
    val context = LocalContext.current
    val current = shown.current ?: return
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
        LaunchedEffect(connectionId) { graph.cloudPush.registered.filter { it == connectionId }.collect { runCatching { source.check() } } }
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
                skip = { id ->
                    // A step done meanwhile just goes.
                    val now = source.current.value?.gate(id)
                    if (now?.status != OnboardingGate.Status.Done && now?.status != OnboardingGate.Status.Skipped) source.took(OnboardingApi.skip(client, id))
                    leave(id)
                },
                check = { source.check() },
                saveName = { name -> session.profile.rename(name); source.check() },
                savePhoto = { jpeg -> session.profile.setPhoto(jpeg); source.check() },
                web = HappyCloud.webApp(session.server),
                onBack = back,
                exit = exit.takeUnless { finishing },
                leaves = shown.blocked,
                done = shown.currentDone && shown.stance == OnboardingPlan.Stance.Act,
                skippable = shown.skippable,
                leave = { leave(current.id) },
                inference = current.takeIf { it.kind is OnboardingGate.Kind.Inference }?.let {
                    val scope = rememberCoroutineScope()
                    val allowed = remember(session) { destinations(session) }
                    val providers = remember(session) {
                        CloudProvidersSource(
                            { CloudProviders.read(client) },
                            { CloudProviders.signIns(client) },
                            session.events,
                            scope,
                            readCustom = if (CloudDestination.Team in allowed) suspend { CloudProviders.customCount(client) } else null,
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
                                scope.launch { runCatching { source.check() } }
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

/** How long the finish waits for where the server lands the person before it goes home instead. */
private const val LANDING_WAIT = 10_000L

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
            id != connectionId && (graph.agentConnections.accounts.value.any { it.id == id } || graph.accountStore.registry.value.entry(id) != null)
        } ?: other
        CloudOnboardingMarks.CameFrom.Nothing -> null
        null -> other
    }
    if (next != null) {
        graph.open(next).join()
    } else {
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
            transitionSpec = { (slideInHorizontally { it / 4 } + fadeIn()) togetherWith fadeOut() },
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
    val scope = rememberCoroutineScope()
    var running by remember { mutableStateOf<Int?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }
    fun run(which: Int, failed: String, act: suspend () -> Unit) {
        if (running != null) return
        running = which
        problem = null
        scope.launch {
            try {
                act()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                problem = failed
            } finally {
                running = null
            }
        }
    }
    CloudFrame(
        pinActions = true,
        raised = true,
        title = title,
        onBack = actions.onBack,
        closeAction = exitAction(actions),
        body = body,
        art = art,
        primary = primary?.let { (label, act) -> CloudAction(label, { run(0, failure, act) }, enabled = running == null, loading = running == 0) },
        secondary = secondary?.let { (label, act) -> CloudAction(label, { run(1, secondaryFailure, act) }, enabled = running == null) },
    ) {
        problem?.let { Box(Modifier.testTag(CloudOnboardingTags.PROBLEM)) { NotePill(it, HappyTheme.colors.textDestructive) } }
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
