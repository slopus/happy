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
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.withFrameNanos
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
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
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
import com.slopus.happy.analytics.Analytics
import com.slopus.happy.analytics.ConfigAction
import com.slopus.happy.analytics.ConfigAttempt
import com.slopus.happy.analytics.ConfigError
import com.slopus.happy.analytics.configError
import com.slopus.happy.agent.PaymentsUnavailable
import com.slopus.happy.onboarding.OnboardingDriver
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.Permission
import com.slopus.happy.agent.WireProfileResponse
import com.slopus.happy.agent.decode
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.onboarding.CloudOnboarding
import com.slopus.happy.onboarding.OnboardingApi
import com.slopus.happy.onboarding.NotificationConsent
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.onboarding.Event
import com.slopus.happy.onboarding.OnboardingFlow
import com.slopus.happy.onboarding.Screen
import com.slopus.happy.onboarding.Top
import com.slopus.happy.onboarding.OnboardingGate
import com.slopus.happy.onboarding.OnboardingPlan
import com.slopus.happy.onboarding.playStoreUrl
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.home.rememberAccountMenu
import com.slopus.happy.ui.rememberHomeAccountSwitch
import com.slopus.happy.ui.conversation.ConversationRoute
import com.slopus.happy.ui.connection.CloudAction
import com.slopus.happy.ui.connection.BarTextControl
import com.slopus.happy.ui.connection.glass
import androidx.compose.foundation.shape.RoundedCornerShape
import com.slopus.happy.ui.connection.CloudFrame
import com.slopus.happy.ui.connection.CloudProfileScreen
import com.slopus.happy.ui.connection.openComputerSignIn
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
import com.slopus.happy.agent.CardSetup
import com.slopus.happy.agent.TopUp
import com.slopus.happy.agent.PaymentsSource
import com.slopus.happy.agent.Promotion
import com.slopus.happy.ui.plugins.PluginRoute
import com.slopus.happy.ui.page
import com.slopus.happy.ui.NavMotion
import com.slopus.happy.ui.start.GrainGradient
import com.slopus.happy.ui.start.StartSpec
import com.slopus.happy.ui.browser.openCustomTab
import com.slopus.happy.ui.browser.StripePage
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
    const val PROBLEM = "cloudOnboarding.problem"
    /** The bar's account and server name, as home's ([OnboardingAccountBar]). */
    const val ACCOUNT_BAR = "cloudOnboarding.accountBar"
    /** The bar's ground, home's surface up under the status bar. */
    const val ACCOUNT_BAR_GROUND = "cloudOnboarding.accountBarGround"
    const val SERVER_NAME = "cloudOnboarding.serverName"
    /** The gradient over home while a step is on its way ([CloudOnboardingCoverView]). */
    const val COVER = "cloudOnboarding.cover"
    fun screen(key: String) = "cloudOnboarding.screen.$key"
}

fun NavGraphBuilder.cloudOnboardingRoutes(graph: AppGraph, nav: NavHostController) {
    page<CloudOnboardingRoute> { entry -> CloudOnboardingPage(graph, nav, entry.toRoute<CloudOnboardingRoute>()) }
}

@Composable
fun rememberCloudOnboarding(graph: AppGraph, connectionId: String?): AgentSession? = remember(connectionId) {
    connectionId?.let(graph.agentSessions::session)?.also { session ->
        // A walk left under way: the cover from home's first frame, not home (Steve, 2026-12-15).
        val resumed = session.onboardingKey?.let(graph.cloudOnboardingMarks::walking) == true
        session.onboarding?.send(Event.Opened(resumed = resumed))
    }
}

/**
 * Over home from its first frame while the flow is [OnboardingFlow.covered]:
 * the gradient the steps open on, so home never shows before them. Never a
 * blank wait: a moment on, it says what is opening.
 */
@Composable
fun CloudOnboardingCoverView(graph: AppGraph, session: AgentSession?, dissolving: Boolean = false) {
    val flow = session?.onboarding?.flow?.collectAsStateWithLifecycle()?.value
    // From the chat ([OnboardingFlow.chatted]) the chat's own gradient, over everything, the picture of the chat
    // dissolving into it: never home, even once the picture has gone and the Chief of Staff isn't there yet.
    val chatted = flow?.chatted == true && flow.covered
    // Under a dissolve the picture of the last screen covers home instead: the step comes straight out of it.
    val covered = flow?.covered == true && (!dissolving || chatted)
    val dark = HappyTheme.colors.dark
    // Nor does back take the person out from under it to home.
    BackHandler(enabled = chatted) {}
    AnimatedVisibility(covered, enter = EnterTransition.None, exit = fadeOut(tween(COVER_FADE_MILLIS))) {
        // Nothing under it is touched meanwhile.
        Box(Modifier.fillMaxSize().testTag(CloudOnboardingTags.COVER).pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent().changes.forEach { it.consume() } } }) {
            // With the header ([showsOnboardingHeader]) the cover is under the bar's room, so home's bar and then the
            // walk's ([OnboardingAccountBar]), on the same pixels, show over it. Still nothing is touched.
            val keepsBar = session != null && !chatted && showsOnboardingHeader(rememberAccountMenu(graph), session.connectionId)
            GrainGradient(
                palette = if (dark) StartSpec.darkPalette else StartSpec.lightPalette,
                modifier = if (!keepsBar) Modifier.fillMaxSize() else Modifier
                    .fillMaxSize()
                    .windowInsetsPadding(WindowInsets.systemBars.union(WindowInsets.displayCutout).only(WindowInsetsSides.Top))
                    .padding(top = com.slopus.happy.ui.connection.CloudSpec.barHeight),
            )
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

private fun topOf(destination: NavDestination?): Top = when {
    destination?.hasRoute<HomeRoute>() == true -> Top.Home
    destination?.hasRoute<CloudOnboardingRoute>() == true -> Top.Walk
    else -> Top.Other
}

private const val COVER_FADE_MILLIS = 250
private const val COVER_SAYS_MILLIS = 300L
private const val COVER_LIMIT_MILLIS = 3_000L
/** The cover's limit while no gates are read yet: a launch into a walk left under way waits for the server this long. */
private const val COVER_UNREAD_LIMIT_MILLIS = 6_000L
/** The chat's cover ([OnboardingFlow.chatted]) goes after this whatever happens, as on iOS: a server that says nothing owes nothing. */
internal const val CHAT_COVER_LIMIT_MILLIS = 10_000L

/**
 * [motion], except that a step pushed while home is covered comes in at once:
 * nobody sees a slide under the gradient, and the cover can go as soon as the step is drawn.
 * So does the landing in the Chief of Staff from home (Kirill: the onboarding chat's Complete into the Chief of Staff
 * was a dissolve to home, then a slide): it is in place under the cover, or under the picture of the page the person
 * left ([AccountSwitcher.fromCloud]), which then dissolves straight into it.
 */
@Composable
fun coveredMotion(motion: NavMotion, session: AgentSession?): NavMotion {
    val driver = session?.onboarding ?: return motion
    return remember(motion, driver) {
        motion.cutting { from, to ->
            val flow = driver.flow.value
            to.destination.hasRoute<CloudOnboardingRoute>() && flow.covered ||
                flow.screen is Screen.Landing && from.destination.hasRoute<HomeRoute>() && to.destination.hasRoute<ConversationRoute>()
        }
    }
}

/** Reconcile against the live stack and flow together, including a restored walk. */
@Composable
fun CloudOnboardingEffect(graph: AppGraph, nav: NavHostController, session: AgentSession?) {
    val driver = session?.onboarding
    if (driver == null) {
        // An authoritative pending/waiting answer can arrive while a walk is on top or being restored.
        // Leave a grant in progress alone. Its entry will pop itself after relay delivery.
        val entry by nav.currentBackStackEntryAsState()
        LaunchedEffect(entry) {
            if (topOf(entry?.destination) == Top.Walk) {
                val id = entry?.toRoute<CloudOnboardingRoute>()?.connectionId
                if (graph.agentConnections.accounts.value.any { it.id == id && it.awaitsSetup }) nav.popBackStack()
            }
        }
        return
    }
    val connectionId = session.connectionId
    val flow by driver.flow.collectAsStateWithLifecycle()
    val entry by nav.currentBackStackEntryAsState()
    val top = topOf(entry?.destination)
    DisposableEffect(driver) { onDispose { driver.send(Event.Shown(Top.Other)) } }
    LaunchedEffect(driver, flow.covered, top, flow.screen is Screen.Finishing) {
        if (!flow.covered) return@LaunchedEffect
        val limit = if (driver.flow.value.onboarding == null) COVER_UNREAD_LIMIT_MILLIS else COVER_LIMIT_MILLIS
        when {
            top == Top.Home || entry == null -> delay(limit)
            // Cut in under the cover ([coveredMotion]): drawn by the next frames, so the cover goes before it says anything.
            top == Top.Walk -> repeat(2) { withFrameNanos {} }
            else -> delay(NavMotion.DURATION_MILLIS.toLong())
        }
        driver.send(Event.Settled)
    }
    // From the chat: its cover goes after its limit, a first prompt on its way given its own end first.
    LaunchedEffect(driver, flow.chatted) {
        if (!flow.chatted) return@LaunchedEffect
        delay(CHAT_COVER_LIMIT_MILLIS)
        driver.flow.first { !it.startsChief }
        if (driver.flow.value.chatted) driver.send(Event.Unchat)
    }
    // From the chat, the Chief of Staff's first prompt owed: sent at once, its conversation coming under the cover
    // ([Event.Started], then the landing below). Only a failure shows the intro, with its Start (iOS startDirectly).
    LaunchedEffect(driver, flow.startsChief) {
        if (!flow.startsChief) return@LaunchedEffect
        try {
            driver.startChief { grant -> OnboardingApi.startChief(session.onboardingClient(grant.generation), grant.binding) }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // Said by the intro, whose Start tries again.
        }
        if (driver.flow.value.startsChief) driver.send(Event.Unchat)
    }
    LaunchedEffect(driver, flow.screen, flow.stepping, entry) {
        val now = topOf(nav.currentBackStackEntry?.destination)
        driver.send(Event.Shown(now))
        val current = driver.flow.value
        val screen = current.screen
        when {
            now == Top.Other -> Unit
            screen is Screen.Landing -> {
                nav.navigate(ConversationRoute(connectionId, screen.agent)) {
                    if (now == Top.Walk) popUpTo<CloudOnboardingRoute> { inclusive = true }
                }
                driver.send(Event.Landed)
            }
            current.stepping && now == Top.Home -> nav.navigate(CloudOnboardingRoute(connectionId))
            !current.stepping && now == Top.Walk -> nav.popBackStack()
        }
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
 * happy-desktop AppCloudOnboarding.tsx), its words and its moves: Continue
 * once a step is done and Skip on an optional one still open. No step
 * offers Back or Save and exit, even on resume. Every move is an
 * [Event] to the flow, which says what is next.
 */
@Composable
private fun CloudOnboardingPage(graph: AppGraph, nav: NavHostController, route: CloudOnboardingRoute) {
    val connectionId = route.connectionId
    val session = remember(connectionId) { graph.agentSessions.session(connectionId) } ?: return
    val driver = session.onboarding ?: return
    val flow by driver.flow.collectAsStateWithLifecycle()
    val chiefName by session.chiefOfStaffName.collectAsStateWithLifecycle()
    val onboarding = flow.onboarding ?: return
    // The last step shown stays on screen as the walk leaves, and the intro as it lands in the Chief of Staff.
    val live = flow.plan?.takeIf { it.current != null }
    var last by remember { mutableStateOf(live) }
    if (live != null) SideEffect { last = live }
    var introduced by remember { mutableStateOf(false) }
    if (flow.screen == Screen.Intro || flow.screen == Screen.Walking) SideEffect { introduced = flow.screen == Screen.Intro }
    val introducing = flow.screen == Screen.Intro || introduced && flow.screen is Screen.Landing
    val shown = live ?: last ?: flow.plan?.takeIf { introducing } ?: return
    // Null on the intro alone, with no step before it here (opened again after finishing).
    val current = shown.current
    if (current == null && !introducing) return
    val profile by session.profile.state.collectAsStateWithLifecycle()
    val finishing = flow.screen is Screen.Finishing
    val client = session.client
    // The card bonus, read as soon as the walk has a payment step, so Add a card and Add credit open with their perks.
    if (current?.payment == true) {
        LaunchedEffect(session, current.id) {
            session.events.filter { it.type == PaymentsSource.EVENT }.collect {
                runCatching { CardSetup.sync(client) }
                runCatching { driver.check() }
            }
        }
    }
    val paying = shown.gates.any { it.payment }
    val bonus by produceState<Pair<Boolean, Promotion?>>(false to null, connectionId, paying) {
        if (paying) value = true to Promotion.read(client, Promotion.CARD_BONUS)
    }
    // System back closes the walk onto home, never steps back to an earlier step. Held while the walk finishes.
    BackHandler(flow.screen == Screen.Walking || finishing || flow.screen == Screen.Intro) {
        // Leaving the gate on screen: its onboarding_left, the walk ended.
        com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.Back)
        driver.send(Event.Exit)
    }
    val context = LocalContext.current
    // Each gate once as it comes to the screen: not again on a re-render, a rotation or a return from the background.
    var viewedGate by rememberSaveable { mutableStateOf<String?>(null) }
    LaunchedEffect(current?.id) {
        if (current == null || viewedGate == current.id) return@LaunchedEffect
        // Kept only once told: nothing of it while analytics is off.
        if (graph.onboardingWalks.viewed(connectionId, current, System.currentTimeMillis())) viewedGate = current.id
    }
    // Apart from its arrival: a gate on screen may come to hold the person, or let them pass, as the server answers.
    LaunchedEffect(current?.id, shown.stance) { current?.let { graph.onboardingWalks.stance(connectionId, it, shown.stance) } }
    // A gate viewed open is done or skipped once the server says so.
    LaunchedEffect(onboarding) { onboarding.gates.forEach { graph.onboardingWalks.changed(connectionId, it, System.currentTimeMillis()) } }
    // Create your profile prefilled, as iOS: the name the server has, read here when the profile isn't read yet.
    val saved by produceState<String?>(null, connectionId, current?.kind == OnboardingGate.Kind.Profile) {
        if (current?.kind != OnboardingGate.Kind.Profile || profile.name.isNotEmpty()) return@produceState
        value = try {
            client.decode<WireProfileResponse>("GET", "/v0/profile").profile.name
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            null
        }
    }
    // The AI step's providers and the permissions, read as the walk opens rather than as the step comes: by then the rows are known.
    LaunchedEffect(session) { session.refreshPermissions() }
    val inferenceScope = rememberCoroutineScope()
    val providers = remember(session, inferenceScope) {
        CloudProvidersSource(
            { CloudProviders.read(client) },
            session.events,
            inferenceScope,
            // Asked as each read is, so a change of permissions never starts the reads again.
            readCustom = suspend { if (CloudDestination.Team in com.slopus.happy.ui.connection.destinations(session)) CloudProviders.customCount(client) else 0 },
        )
    }
    val serverName = graph.cloudOnboardingMarks.name(session.server) ?: session.server.orEmpty()
    val accounts = rememberAccountMenu(graph).shownAs(connectionId)
    val header = showsOnboardingHeader(accounts, connectionId)
    // The tools step wears each plugin's logo, as Plugins does.
    CompositionLocalProvider(LocalAgentPictures provides session.pictures) {
        CloudOnboardingFlow(
            onboarding = onboarding,
            plan = shown,
            server = serverName,
            seed = rememberPersonSeed(graph, connectionId),
            name = profile.name.ifEmpty { saved.orEmpty() },
            actions = OnboardingActions(
                skip = { id ->
                    // The phone's own step: the server never hears of it, so its skip is kept here.
                    if (id == OnboardingGate.CONTINUE_ON_COMPUTER) {
                        if (driver.flow.value.plan?.skippable == true) {
                            if (onboarding.desktopHandoff == null) session.onboardingKey?.let(graph.cloudOnboardingMarks::computerSkipped)
                            driver.send(Event.Leave(id))
                        }
                    } else {
                        driver.skip(id) { grant -> OnboardingApi.skip(session.onboardingClient(grant.generation), id, grant.binding) }
                    }
                },
                check = driver::check,
                saveName = { name ->
                    com.slopus.happy.analytics.configuring(com.slopus.happy.analytics.ConfigAction.ProfileSave) { session.profile.rename(name) }
                    // The server took the profile: its gate is done, whether or not a read says so before the step leaves.
                    current?.takeIf { it.kind == OnboardingGate.Kind.Profile }?.let { graph.onboardingWalks.done(connectionId, it, System.currentTimeMillis()) }
                    driver.check()
                },
                savePhoto = { jpeg -> com.slopus.happy.analytics.configuring(com.slopus.happy.analytics.ConfigAction.ProfilePhotoChange) { session.profile.setPhoto(jpeg) }; driver.check() },
                web = HappyCloud.webApp(session.server),
                done = shown.currentDone && shown.stance == OnboardingPlan.Stance.Act,
                skippable = shown.skippable,
                leave = { current?.let { driver.send(Event.Leave(it.id)) } },
                signInComputer = { code: com.slopus.happy.connection.ComputerCode? ->
                    nav.openComputerSignIn(code, connectionId, onboarding = true)
                }.takeUnless { finishing },
                inference = current?.takeIf { it.kind is OnboardingGate.Kind.Inference }?.let {
                    // Only where what is added is kept, and whether Bedrock and a custom endpoint show: the step itself is the server's word.
                    val allowed = rememberDestinations(session)
                    val scope = inferenceScope
                    remember(providers, allowed) {
                        InferenceHost(
                            providers = providers.connections,
                            capabilities = providers.capabilities,
                            customCount = providers.customCount,
                            allowed = allowed,
                            addCredential = { to, vendor, kind, secret ->
                                com.slopus.happy.analytics.configuring(com.slopus.happy.analytics.ConfigAction.ProviderConnect, com.slopus.happy.analytics.providerKind(vendor)) {
                                    CloudProviders.addCredential(client, CloudProviders.container(to, vendor), vendor, kind, secret)
                                }
                                graph.onboardingWalks.connected(connectionId, vendor)
                            },
                            signIn = { to, runScope ->
                                CloudSignInRun(
                                    client, runScope, to,
                                    signedIn = { graph.onboardingWalks.connected(connectionId, CloudProviders.OPENAI) },
                                    callbacks = com.slopus.happy.agent.AndroidLoopbackCallbacks(context),
                                )
                            },
                            defineCustom = { draft ->
                                com.slopus.happy.analytics.configuring(com.slopus.happy.analytics.ConfigAction.ProviderConnect, com.slopus.happy.analytics.ProviderKind.Other) {
                                    CloudProviders.defineCustom(client, draft)
                                }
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
                plugins = current?.takeIf { it.kind is OnboardingGate.Kind.Plugins }?.let {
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
                teammates = current?.takeIf { it.kind is OnboardingGate.Kind.Teammates }?.let {
                    TeammatesHost(
                        invite = { email ->
                            val account = graph.analyticsAccount(connectionId)
                            val action = if (email == null) ConfigAction.InviteLinkCreate else ConfigAction.InviteEmailSend
                            com.slopus.happy.analytics.configuring(action) { TeamInvites.invite(client, email) }.also { AnalyticsReasons.inviteCreated(link = email == null, InviteSurface.Onboarding, account) }
                        },
                        share = { link -> shareLink(context, link) },
                    )
                },
                card = current?.takeIf { it.kind == OnboardingGate.Kind.PaymentMethod }?.let { gate -> rememberCardHost(session, driver, gate.id, bonus) },
                credit = current?.takeIf { it.kind is OnboardingGate.Kind.Payment }?.let { gate -> rememberCreditHost(session, driver, gate.id, bonus) },
                notifications = current?.takeIf { it.kind is OnboardingGate.Kind.Notifications }?.let { rememberNotificationsHost(graph, connectionId, onboarding.playStoreUrl) },
            ),
            switcher = if (header) { { WalkAccountBar(graph, session, accounts, barAction = it) } } else null,
            intro = if (!introducing) null else {
                ChiefIntro(
                    start = { driver.startChief { grant -> OnboardingApi.startChief(session.onboardingClient(grant.generation), grant.binding) } },
                    name = chiefName,
                )
            },
        )
    }
}

/** Add a card's Stripe page for [gateId] ([CardStep]), the walk's and the onboarding chat's ([ChatGatePage]). */
@Composable
internal fun rememberCardHost(session: AgentSession, driver: OnboardingDriver, gateId: String, bonus: Pair<Boolean, Promotion?>): CardHost {
    val client = session.client
    return rememberCardHost(client, rememberCheckout(driver, gateId, ConfigAction.PaymentMethodAdd) { CardSetup.sync(client) }, bonus)
}

/** Add a card's Stripe page, [checkout] saying when the card is there. */
@Composable
internal fun rememberCardHost(client: AgentClient, checkout: Checkout, bonus: Pair<Boolean, Promotion?>, control: com.slopus.happy.analytics.Control = com.slopus.happy.analytics.Control.GatePaymentMethodAdd): CardHost {
    val context = LocalContext.current
    val dark = HappyTheme.colors.dark
    val scope = rememberCoroutineScope()
    return CardHost(
        promotion = bonus.second,
        promotionRead = bonus.first,
        start = { checkout.start { CardSetup.start(client) } },
        // Closes by itself once the card is there ([StripePage]).
        open = { url -> checkout.open { StripePage.open(context, url, dark, scope, checkout::done) } },
        sync = checkout::refresh,
        control = control,
    )
}

/** Add credit's Stripe page for [gateId] ([CreditStep]), the walk's and the onboarding chat's. */
@Composable
internal fun rememberCreditHost(session: AgentSession, driver: OnboardingDriver, gateId: String, bonus: Pair<Boolean, Promotion?>): CreditHost {
    val client = session.client
    val checkout = rememberCheckout(driver, gateId, ConfigAction.CreditPurchase) { CardSetup.sync(client) }
    // One per visit, so a repeated Add for the same amount answers the same top-up and page.
    val visit = rememberSaveable { java.util.UUID.randomUUID().toString() }
    return rememberCreditHost(checkout, bonus, start = { amount -> TopUp.start(client, amount, "$visit-${amount.minor}") })
}

/** Add credit's Stripe page, which [start] answers for an amount; [checkout] says when it was paid. The rest as [CreditHost] has it. */
@Composable
internal fun rememberCreditHost(
    checkout: Checkout,
    bonus: Pair<Boolean, Promotion?>,
    start: suspend (com.slopus.happy.agent.Money) -> String?,
    control: com.slopus.happy.analytics.Control = com.slopus.happy.analytics.Control.GatePaymentBuy,
    body: String? = null,
    pending: Boolean = false,
): CreditHost {
    val context = LocalContext.current
    val dark = HappyTheme.colors.dark
    val scope = rememberCoroutineScope()
    return CreditHost(
        promotion = bonus.second,
        promotionRead = bonus.first,
        start = { amount -> checkout.start { start(amount) } },
        // Closes by itself once it was paid ([StripePage]).
        open = { url -> checkout.open { StripePage.open(context, url, dark, scope, checkout::done) } },
        sync = checkout::refresh,
        control = control,
        body = body,
        pending = pending,
    )
}

/**
 * Turn on notifications for [connectionId]'s server ([NotificationsStep], where the gate holds the person): the
 * person's consent, recorded, as the chat's card records it, which is the gate done. Android is asked as the consent
 * is followed while the app shows ([com.slopus.happy.push.NotificationConsentPromptEffect]), never from here.
 * [playStoreUrl]: Google Play's page as the server names it.
 */
@Composable
internal fun rememberNotificationsHost(graph: AppGraph, connectionId: String, playStoreUrl: String?): NotificationsHost {
    val context = LocalContext.current
    val permission = rememberNotificationPermission(com.slopus.happy.analytics.PermissionSurface.Onboarding)
    val services = remember(context) { PushServices.get(context) }
    return NotificationsHost(
        turnOn = {
            if (!withContext(Dispatchers.IO) { services.fcm.supported }) {
                PushOutcome.Unsupported
            } else {
                val session = graph.agentSessions.session(connectionId) ?: throw IllegalStateException("no session")
                val consent = OnboardingApi.setConsent(session.onboardingClient(graph.agentConnections.grant(connectionId)), NotificationConsent.Granted)
                graph.notificationConsents.take(connectionId, consent)
                session.onboarding?.refresh()
                PushOutcome.Registered
            }
        },
        openSettings = permission::openSettings,
        store = { openUrl(context, playStoreUrl ?: PLAY_STORE) },
        // Shown while turned off only when it holds the person: the settings from the first frame.
        off = permission.info().let { !it.granted && !it.canAskAgain },
    )
}

/** [OnboardingAccountBar] for [session]'s walk, the same over the cover and over the steps. */
@Composable
private fun WalkAccountBar(graph: AppGraph, session: AgentSession, accounts: com.slopus.happy.ui.home.AccountMenu, barAction: CloudAction? = null) {
    val serverName = graph.cloudOnboardingMarks.name(session.server) ?: session.server.orEmpty()
    OnboardingAccountBar(accounts, serverName, rememberHomeAccountSwitch(graph), barAction = barAction)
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
    /** The notifications gate's push; null while it isn't shown. */
    val notifications: NotificationsHost? = null,
    /** The paymentMethod gate's card; null while it isn't shown. */
    val card: CardHost? = null,
    /** The payment gate's top-up; null while it isn't shown. */
    val credit: CreditHost? = null,
    /**
     * Continue on your computer's scanned code: signs that computer in to
     * this server ([com.slopus.happy.ui.connection.ComputerSignInRoute]);
     * null while the walk finishes.
     */
    val signInComputer: ((com.slopus.happy.connection.ComputerCode?) -> Unit)? = null,
)

/** Continue on a step whose gate is done. */
@Composable
internal fun continueAction(actions: OnboardingActions): CloudAction = CloudAction(stringResource(R.string.common_continue), actions.leave, control = com.slopus.happy.analytics.Control.GateContinue)

/** The intro's page key ([CloudOnboardingTags.screen]): no gate has it. */
internal const val INTRO_PAGE = "chiefIntro"

/** Google Play's page for Happy, where the server names none. */
internal const val PLAY_STORE = "https://play.google.com/store/apps/details?id=com.ex3ndr.happy"

/**
 * The flow itself, one full screen per step on Happy Cloud's gradient,
 * each taking the last one's place as the person moves on; [switcher]
 * in the bar over them all, steady as the steps change (iOS's 176784697:
 * which server is being onboarded, in place of a progress bar).
 */
@Composable
internal fun CloudOnboardingFlow(
    onboarding: CloudOnboarding,
    plan: OnboardingPlan,
    server: String,
    seed: String,
    name: String?,
    actions: OnboardingActions,
    /**
     * The header ([OnboardingAccountBar]) where [showsOnboardingHeader] says so; null: the steps' own clear bar
     * ([com.slopus.happy.ui.connection.CloudBar]), Get help's ⋮ and the step's bar action alone.
     */
    switcher: (@Composable (CloudAction?) -> Unit)? = null,
    /** The Chief of Staff's intro, the page after the last step, in its place; null while a step shows. */
    intro: ChiefIntro? = null,
) {
    val gate = plan.current?.takeIf { intro == null }
    if (gate == null && intro == null) return
    // The top bar intercepts touches across its width, so a step's Skip is put in its action slot ([StepBarAction]).
    val bar = remember { OnboardingBarActions() }
    val barAction = bar.action(gate?.id.takeIf { plan.stance == OnboardingPlan.Stance.Act })
    // Kept for the intro's way out, as a step's last frame is.
    var lastIntro by remember { mutableStateOf(intro) }
    if (intro != null) SideEffect { lastIntro = intro }
    Box(Modifier.fillMaxSize()) {
        AnimatedContent(
            targetState = (gate?.id ?: INTRO_PAGE) to plan.stance.takeIf { gate != null },
            transitionSpec = { (slideInHorizontally { it / 4 } + fadeIn()) togetherWith fadeOut() },
            label = "onboarding",
        ) { (id, stance) ->
            val shown = plan.gates.firstOrNull { it.id == id } ?: gate
            // The walk's one bar ([switcher], else the clear one) is over every step, its ⋮ with it: the steps' frames draw
            // none of their own, and scroll under it only where it is the header.
            Box(Modifier.fillMaxSize().testTag(CloudOnboardingTags.screen(id))) { CompositionLocalProvider(
                com.slopus.happy.ui.connection.LocalOnboardingHeader provides { _ -> },
                com.slopus.happy.ui.connection.LocalHeaderOver provides (switcher != null),
                LocalOnboardingBarSlot provides OnboardingBarSlot(bar, id),
            ) {
                when {
                    id == INTRO_PAGE -> (intro ?: lastIntro)?.let { ChiefIntroStep(it) }
                    shown == null -> Unit
                    stance == OnboardingPlan.Stance.Act -> GateScreen(shown, onboarding, server, seed, name, actions)
                    else -> HeldScreen(shown, stance, plan.owners, onboarding, actions)
                }
            } }
        }
        if (switcher != null) {
            switcher(barAction)
        } else {
            val ink = if (HappyTheme.colors.dark) StartSpec.darkText else StartSpec.lightText
            Box(Modifier.windowInsetsPadding(WindowInsets.systemBars.union(WindowInsets.displayCutout).only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal))) {
                com.slopus.happy.ui.connection.CloudBar(ink, onBack = null) {
                    // Skip takes the ⋮'s place where it is shown (Kirill, 2026-12-15).
                    if (barAction != null) BarTextControl(barAction, ink)
                    else com.slopus.happy.ui.connection.GetHelpMenu(ink)
                }
            }
        }
    }
}

/**
 * What each step puts in the walk's one bar, at its end in the ⋮'s place:
 * Skip, on every step that has it (iOS's, Kirill 2026-12-16). The bar is
 * over every step and takes touches across its width, so a step publishes
 * its action here ([StepBarAction]) rather than drawing it. Only what the
 * bar shows is state, so a step's new click lambdas don't redraw the walk.
 */
@androidx.compose.runtime.Stable
internal class OnboardingBarActions {
    private data class Shown(val title: String, val enabled: Boolean)

    private val shown = androidx.compose.runtime.mutableStateMapOf<String, Shown>()
    private val clicks = HashMap<String, () -> Unit>()

    fun publish(page: String, action: CloudAction?) {
        if (action == null) return clear(page)
        clicks[page] = action.onClick
        val next = Shown(action.title, action.enabled)
        if (shown[page] != next) shown[page] = next
    }

    fun clear(page: String) {
        clicks.remove(page)
        if (page in shown) shown.remove(page)
    }

    /** The bar's action for the step on [page]; null leaves the ⋮. */
    fun action(page: String?): CloudAction? {
        val it = page?.let { shown[it] } ?: return null
        return CloudAction(it.title, { clicks[page]?.invoke() }, enabled = it.enabled)
    }
}

/** A step's page in the walk, where [StepBarAction] puts its action. */
internal data class OnboardingBarSlot(val bar: OnboardingBarActions, val page: String)

internal val LocalOnboardingBarSlot = androidx.compose.runtime.compositionLocalOf<OnboardingBarSlot?> { null }

/** [action] in the walk's bar while this step is on screen; null leaves the ⋮ there. */
@Composable
internal fun StepBarAction(action: CloudAction?) {
    val slot = LocalOnboardingBarSlot.current ?: return
    SideEffect { slot.bar.publish(slot.page, action) }
    DisposableEffect(slot) { onDispose { slot.bar.clear(slot.page) } }
}

/**
 * Onboarding's bar start, so the person can switch servers mid-walk
 * (Kirill, iOS's 176784697): home's own bar, where and as home has it
 * ([AgentTopBar] with home's [HomeCardSpec.inset]): the open account's
 * avatar ([AccountMenuButton], its menu home's: every account, the open
 * one checked, a pick switching, then Add), and the account's name as
 * the title, in the gradient's ink. No glass. Where home has the
 * drawer's ☰ before the avatar (a phone, [drawer]) it is here too, so the
 * avatar and the name are on home's pixels and nothing moves as a switch
 * dissolves home in; its drawer over the walk holds only Logout. The title leaves room for [barAction]. [name] is said where the open account has
 * none of its own yet.
 *
 * Home's bar as home has it, on the theme's surface up under the status
 * bar and in its ink, over the cover and every step, so the steps scroll
 * under it. Shown only where [showsOnboardingHeader] says so.
 */
@Composable
internal fun OnboardingAccountBar(
    menu: com.slopus.happy.ui.home.AccountMenu,
    name: String,
    onSwitch: (String) -> Unit,
    onConnect: () -> Unit = com.slopus.happy.ui.home.rememberConnectAction(),
    drawer: Boolean = com.slopus.happy.ui.tablet.LocalMainPanel.current?.drawer == true,
    barAction: CloudAction? = null,
) {
    val colors = HappyTheme.colors
    val ink = colors.text
    val shown = menu.active?.name?.takeIf { it.isNotBlank() } ?: name
    Box(
        Modifier
            .fillMaxWidth()
            .testTag(CloudOnboardingTags.ACCOUNT_BAR_GROUND)
            .background(colors.surface)
            .windowInsetsPadding(WindowInsets.systemBars.union(WindowInsets.displayCutout).only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal)),
    ) {
        com.slopus.happy.ui.connection.AgentTopBar(
            tag = CloudOnboardingTags.ACCOUNT_BAR,
            container = androidx.compose.ui.graphics.Color.Transparent,
            navigationIcon = {
                androidx.compose.foundation.layout.Row(verticalAlignment = Alignment.CenterVertically) {
                    // The drawer's own ☰ where home has it: its drawer, over the walk, holds only Logout.
                    if (drawer) com.slopus.happy.ui.tablet.DrawerButton(ink)
                    com.slopus.happy.ui.home.AccountMenuButton(menu, onSwitch, onConnect)
                }
            },
            title = {
                Text(
                    shown,
                    style = com.slopus.happy.ui.connection.AgentHomeSpec.barTitle,
                    color = ink,
                    maxLines = 1,
                    overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
                    modifier = Modifier.testTag(CloudOnboardingTags.SERVER_NAME),
                )
            },
            actions = {
                // Every step's ⋮, with Get help, save where Skip takes its place (Kirill, 2026-12-15).
                if (barAction != null) Box(Modifier.glass(RoundedCornerShape(percent = 50))) {
                    BarTextControl(barAction, ink)
                } else {
                    com.slopus.happy.ui.connection.GetHelpMenu(ink)
                }
            },
            inset = com.slopus.happy.ui.components.HomeCardSpec.inset,
        )
    }
}

/**
 * Whether a server's walk shows onboarding's header ([OnboardingAccountBar])
 * on a phone with [menu]'s accounts while [onboarding] is walked (Kirill,
 * 2026-12-15): only with more than one account, the walked one counted
 * whether or not the menu lists it yet. A phone's only account is
 * onboarded with no header; the one rule for the walk and its cover. The
 * steps before a server exists (Connect, the pairing, Happy Cloud's
 * sign-in) never show it.
 */
internal fun showsOnboardingHeader(menu: com.slopus.happy.ui.home.AccountMenu, onboarding: String): Boolean =
    (menu.entries.mapTo(mutableSetOf()) { it.id } + onboarding).size > 1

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
    failure: String = com.slopus.happy.ui.connection.networkProblem(R.string.cloud_onboarding_couldnt_check),
    secondaryFailure: String = stringResource(R.string.cloud_onboarding_couldnt_skip),
    primaryControl: com.slopus.happy.analytics.Control = com.slopus.happy.analytics.Control.Refresh,
    secondaryControl: com.slopus.happy.analytics.Control = com.slopus.happy.analytics.Control.Skip,
) {
    val runner = rememberRunner()
    CloudFrame(
        pinActions = true,
        raised = true,
        title = title,
        onBack = null,
        body = body,
        art = art,
        primary = primary?.let { (label, act) -> CloudAction(label, { runner.run(0, failure, act) }, enabled = runner.running == null, loading = runner.running == 0, control = primaryControl) },
        secondary = secondary?.let { (label, act) -> CloudAction(label, { runner.run(1, secondaryFailure, act) }, enabled = runner.running == null, control = secondaryControl) },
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
        is OnboardingGate.Kind.Notifications -> NotificationsStep(actions)
        OnboardingGate.Kind.PaymentMethod -> CardStep(actions)
        is OnboardingGate.Kind.Payment -> CreditStep(gate.kind, actions, gate.id)
        is OnboardingGate.Kind.ContinueOnComputer -> ContinueOnComputerStep(gate, server, actions)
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
    val pick = rememberProfilePhotoPicker(onPicked = { picked = it }, onFailed = {})
    val choose = { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.GateProfilePhoto); pick() }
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
        onBack = null,
        saveControl = com.slopus.happy.analytics.Control.GateProfileSave,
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
            Notice(R.raw.state_tree, stringResource(R.string.cloud_onboarding_not_ready_title), stringResource(R.string.cloud_onboarding_not_ready_body, step), check)
        OnboardingPlan.Stance.WaitForAdmin ->
            Notice(R.raw.state_owl, stringResource(R.string.cloud_onboarding_waiting_title), waitingBody(step, owners), check)
        else -> {
            val context = LocalContext.current
            val store = onboarding.playStoreUrl ?: PLAY_STORE
            Notice(
                R.raw.state_magic_wand,
                stringResource(R.string.cloud_onboarding_update_title),
                stringResource(R.string.cloud_onboarding_update_body),
                primary = stringResource(R.string.cloud_onboarding_update_action) to suspend { openUrl(context, store) },
                primaryControl = com.slopus.happy.analytics.Control.Open,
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
        is OnboardingGate.Kind.Computer, is OnboardingGate.Kind.ContinueOnComputer -> R.string.cloud_onboarding_step_computer
        is OnboardingGate.Kind.Teammates -> R.string.cloud_onboarding_step_teammates
        is OnboardingGate.Kind.MobileApp -> R.string.cloud_onboarding_step_mobile_app
        is OnboardingGate.Kind.Notifications -> R.string.cloud_onboarding_step_notifications
        OnboardingGate.Kind.PaymentMethod -> R.string.cloud_onboarding_step_payment_method
        is OnboardingGate.Kind.Payment -> R.string.cloud_onboarding_step_payment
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
internal fun shareLink(context: android.content.Context, link: String) {
    val send = android.content.Intent(android.content.Intent.ACTION_SEND).setType("text/plain").putExtra(android.content.Intent.EXTRA_TEXT, link)
    try {
        context.startActivity(android.content.Intent.createChooser(send, null).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (_: android.content.ActivityNotFoundException) {
    }
}


/** A payment event can finish the gate while the browser is still on top. */
@Composable
private fun rememberCheckout(driver: OnboardingDriver, id: String, action: ConfigAction, sync: suspend () -> Unit): Checkout =
    rememberCheckout(driver to id) {
        Checkout(action, sync, check = driver::check) {
            when (driver.flow.value.onboarding?.gate(id)?.status) {
                OnboardingGate.Status.Done -> Checkout.Status.Done
                OnboardingGate.Status.Open -> Checkout.Status.Open
                else -> null
            }
        }
    }

/** [make]'s checkout for as long as [key] holds, its attempt ended as the step leaves. */
@Composable
internal fun rememberCheckout(key: Any, make: () -> Checkout): Checkout {
    val checkout = remember(key) { make() }
    DisposableEffect(checkout) { onDispose { checkout.leave() } }
    return checkout
}

/**
 * One of Stripe's pages opened from a step, and how it ended for analytics.
 * [sync] has the server ask Stripe, [check] reads what the step waits for,
 * and [status] is that as last read; null where it can't be told.
 */
internal class Checkout(
    private val action: ConfigAction,
    private val sync: suspend () -> Unit,
    private val check: suspend () -> Unit,
    private val status: () -> Status?,
) {
    /** [Pending]: paid on Stripe's page, and the server hasn't heard. */
    enum class Status { Done, Open, Pending }

    private var attempt: ConfigAttempt? = null
    private var opened = false

    suspend fun <T> start(request: suspend () -> T): T {
        opened = false
        attempt = Analytics.config(action)
        return try {
            request()
        } catch (error: Exception) {
            attempt?.failed(if (error is PaymentsUnavailable) ConfigError.Unsupported else configError(error))
            throw error
        }
    }

    fun open(launch: () -> Boolean) {
        try {
            check(launch())
            opened = true
        } catch (error: Exception) {
            attempt?.failed(ConfigError.BrowserFailed)
            throw error
        }
    }

    suspend fun refresh() {
        // The page come back from: another may be opened before this ends.
        val attempt = attempt
        val opened = opened
        // A failed sync still allows the gate to confirm a webhook. It cannot confirm dismissal.
        val failure = runCatching { sync() }.exceptionOrNull()
        try {
            check()
        } catch (error: Exception) {
            attempt?.failed(configError(error))
            throw error
        }
        when {
            status() == Status.Done -> attempt?.ok()
            status() == Status.Pending -> Unit
            failure != null -> attempt?.failed(configError(failure))
            opened && status() == Status.Open -> attempt?.cancelled()
            else -> attempt?.failed(ConfigError.InvalidResponse)
        }
    }

    /** While Stripe's page shows: Stripe asked again and the step read; true once it is done. */
    suspend fun done(): Boolean {
        runCatching { sync() }
        runCatching { check() }
        return status() == Status.Done
    }

    fun leave() {
        if (status() == Status.Done) attempt?.ok() else attempt?.cancelled()
    }
}
