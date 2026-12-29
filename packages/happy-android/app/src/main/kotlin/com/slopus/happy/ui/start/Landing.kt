package com.slopus.happy.ui.start

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.withResumed
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavGraph
import androidx.navigation.NavHostController
import androidx.navigation.NavOptionsBuilder
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.LAND_MILLIS
import com.slopus.happy.analytics.WelcomeVariant
import com.slopus.happy.connection.Landed
import com.slopus.happy.connection.OnboardingPlace
import com.slopus.happy.ui.NavMotion
import com.slopus.happy.ui.StartRoute
import com.slopus.happy.ui.backStackEntries
import com.slopus.happy.ui.components.Overlays
import com.slopus.happy.ui.connect.DeepLink
import com.slopus.happy.ui.connect.DeepLinks
import com.slopus.happy.ui.connection.CloudEmailCodeRoute
import com.slopus.happy.ui.connection.CloudEmailRoute
import com.slopus.happy.ui.connection.CloudInviteRoute
import com.slopus.happy.ui.connection.CloudRoute
import com.slopus.happy.ui.connection.CloudSetupRoute
import com.slopus.happy.ui.connection.ConnectRoute
import com.slopus.happy.ui.connection.keptServer
import com.slopus.happy.ui.passOnBack
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable

/** Your servers ([com.slopus.happy.ui.connection.Servers]). */
@Serializable data object ServersRoute

/**
 * Open Happy on your computer ([Computer]). [signedIn]: someone was as it
 * opened, which its second button follows for good. [known]: the servers
 * there were, by id, as Your servers opened it; none where it is the root.
 */
@Serializable data class ComputerRoute(val signedIn: Boolean, val known: List<String> = emptyList())

/** Earlier builds' pages, kept so the back stacks they saved restore ([com.slopus.happy.ui.connection.retired]). Never change them. */
@Serializable data object ServerSetupRoute
@Serializable data object InstallDesktopRoute
@Serializable data object InstallDesktopNeutralRoute
@Serializable data object WelcomeSignInRoute

/** How long the lists may take where the button pressed spins: the end of a sign-in, Continue on mobile, Create from this phone. */
internal const val SPIN_MILLIS = 10_000L

/** Every page of the stack, bottom first. */
internal val NavHostController.pages: List<NavBackStackEntry> get() = backStackEntries.value.filter { it.destination !is NavGraph }

/** The page under [entry]; null for the root. */
internal fun NavHostController.under(entry: NavBackStackEntry): NavBackStackEntry? = pages.let { it.getOrNull(it.indexOfFirst { page -> page.id == entry.id } - 1) }

/** One of the screens before a server opens, which the place they lead to takes the place of. */
private fun NavBackStackEntry.isOnboarding(graph: AppGraph): Boolean = with(destination) {
    // The first screen's route also shows an account that can't be unlocked, which stays under what is added beside it.
    hasRoute<StartRoute>() && graph.locked.value == null || hasRoute<ConnectRoute>() || hasRoute<ServersRoute>() || hasRoute<ComputerRoute>() ||
        hasRoute<CloudRoute>() || hasRoute<CloudEmailRoute>() || hasRoute<CloudEmailCodeRoute>() || hasRoute<CloudSetupRoute>() || hasRoute<CloudInviteRoute>()
}

/** Whether [entry] is the first of the stack's onboarding screens, with Close over the app or nothing under it, and not a step of them, with Back. */
internal fun NavHostController.isFirstStep(graph: AppGraph, entry: NavBackStackEntry): Boolean = under(entry)?.isOnboarding(graph) != true

/** Every page over [below], which stays, goes; all of them with none below. */
private fun NavOptionsBuilder.over(nav: NavHostController, below: NavBackStackEntry?) {
    if (below == null) popUpTo(nav.graph.id) { inclusive = true } else popUpTo(below.destination.id)
}

/**
 * [landed]'s screen takes the place of every onboarding screen on the
 * stack, in one change of it, so nothing goes Back to the slides or a
 * sign-in. Over a server or a Happy CLI account open already it has a
 * Close. The one screen there already stays, and takes the lists
 * ([AppGraph.landed]).
 */
internal fun NavHostController.land(graph: AppGraph, landed: Landed) {
    graph.landed(landed)
    val (below, steps) = pages.let { pages ->
        val first = pages.indexOfFirst { it.isOnboarding(graph) }.takeIf { it >= 0 } ?: pages.size
        pages.getOrNull(first - 1) to pages.drop(first)
    }
    val to: Any = when (landed.place) {
        OnboardingPlace.Servers -> ServersRoute
        OnboardingPlace.Computer -> ComputerRoute(signedIn = true)
        OnboardingPlace.First -> when {
            below == null -> StartRoute
            graph.welcome.firstScreen == WelcomeVariant.LoginFirst -> ConnectRoute
            // Beside an account the slides have nothing to introduce.
            else -> ComputerRoute(signedIn = false)
        }
    }
    if (steps.singleOrNull()?.shows(to) == true) return
    navigate(to) { over(this@land, below) }
}

private fun NavBackStackEntry.shows(route: Any): Boolean = when (route) {
    ServersRoute -> isServers
    is ComputerRoute -> !isServers && destination.hasRoute<ComputerRoute>() && toRoute<ComputerRoute>() == route
    else -> destination.hasRoute(route::class)
}

private const val SERVERS = "computer.servers"

private val NavBackStackEntry.isServers: Boolean get() = destination.hasRoute<ServersRoute>() || savedStateHandle.get<Boolean>(SERVERS) == true

/** Whether [ComputerRoute]'s page, a server made from it, is Your servers now ([serversUnder]). */
@Composable
internal fun NavBackStackEntry.becameServers(): Boolean = savedStateHandle.getStateFlow(SERVERS, false).collectAsStateWithLifecycle().value

/** Your servers is what Back from [entry]'s page goes to, in place of the computer's screen it was opened from, while that is covered. */
internal fun NavHostController.serversUnder(entry: NavBackStackEntry) {
    val computer = under(entry)?.takeUnless { it.isServers } ?: return
    if (under(computer)?.isServers == true) computer.passOnBack() else computer.savedStateHandle[SERVERS] = true
}

/** [land] from [entry], once no move is under way; false where the person has gone elsewhere meanwhile. */
internal suspend fun NavHostController.landFrom(entry: NavBackStackEntry, graph: AppGraph, landed: Landed): Boolean =
    entry.lifecycle.withResumed { (currentBackStackEntry?.id == entry.id).also { if (it) land(graph, landed) } }

/** Reads where the phone stands, what is on screen staying meanwhile, then goes there once. */
internal suspend fun NavHostController.land(graph: AppGraph, limit: Long) {
    val from = currentBackStackEntry ?: return
    landFrom(from, graph, graph.stand(limit))
}

/** A press that reads before it moves: its button spins, and the screen's others are off, until the next screen has fully replaced this one. */
internal class Wait(private val nav: NavHostController, private val entry: NavBackStackEntry, private val leaves: () -> Unit) {
    var on by mutableStateOf(false)
        private set

    /** [move] answers whether it moved. */
    fun launch(scope: CoroutineScope, move: suspend () -> Boolean) {
        if (on) return
        on = true
        leaves()
        scope.launch {
            try {
                if (move()) combine(nav.currentBackStackEntryFlow, nav.visibleEntries) { top, visible ->
                    // Gone once the slide is over, or come Back to on the way. Its lifecycle says neither: it stops as the slide begins.
                    top.id == entry.id || visible.none { it.id == entry.id }
                }.first { it }
            } finally {
                on = false
            }
        }
    }
}

@Composable
internal fun rememberWait(nav: NavHostController, entry: NavBackStackEntry): Wait {
    val leaves = LocalLeavesLanding.current
    return remember(nav, entry.id) { Wait(nav, entry, leaves) }
}

/** The sign-in, over what is on screen: one more account, or one whose session ended. */
internal fun NavHostController.signIn(graph: AppGraph) {
    graph.cloudAccount?.leavePicker() ?: return
    navigate(CloudRoute) { launchSingleTop = true }
}

/** Nobody is signed in and a link needs an account: the sign-in over the first screen, which `login-first`'s is already. */
private fun NavHostController.signInFromLink(graph: AppGraph) {
    val pages = pages
    val first = pages.indexOfFirst { it.isOnboarding(graph) }.takeIf { it >= 0 } ?: pages.size
    val isFirst = { page: NavBackStackEntry -> page.destination.hasRoute<StartRoute>() || page.destination.hasRoute<ConnectRoute>() }
    val signsIn = graph.welcome.firstScreen == WelcomeVariant.LoginFirst
    val kept = pages.drop(first).takeWhile { isFirst(it) || !signsIn && it.destination.hasRoute<ComputerRoute>() }.lastOrNull()
    val below = kept ?: pages.getOrNull(first - 1)
    when {
        signsIn && kept != null -> popBackStack(kept.destination.id, inclusive = false)
        signsIn -> navigate(ConnectRoute) { over(this@signInFromLink, below) }
        currentDestination?.hasRoute<CloudRoute>() == true && under(currentBackStackEntry!!)?.id == below?.id -> Unit
        else -> {
            graph.cloudAccount?.leavePicker()
            navigate(CloudRoute) { over(this@signInFromLink, below) }
        }
    }
}

/**
 * Add (the account menu's, Settings') and `happy://cloud/servers`: they read
 * first, with the screen they were asked for from staying, then move once.
 * What the person does meanwhile is newer: the answer then does nothing
 * ([leave], or a menu, sheet or dialog up over the screen since).
 */
internal class Landing(private val graph: AppGraph, private val nav: NavHostController, private val scope: CoroutineScope, private val overlays: Overlays) {
    private var reading: Job? = null

    init {
        // Another page opened over the one it is read from, or that one left: not what Back returns to either.
        nav.addOnDestinationChangedListener { _, _, _ -> leave() }
    }

    /** Pressed again while it reads, nothing more; nor on a home that is closing, whose place is being read. */
    fun add() {
        if (reading?.isActive != true && !graph.closes.value) reading = scope.launch { land() }
    }

    private suspend fun land() {
        val from = nav.currentBackStackEntry ?: return
        // The menu Add was pressed in may still be on its way out.
        val before = overlays.up
        val landed = graph.stand(LAND_MILLIS)
        from.lifecycle.withResumed {
            if (nav.currentBackStackEntry?.id == from.id && !graph.closes.value && (overlays.up - before).isEmpty()) nav.land(graph, landed)
        }
    }

    /** A newer link takes an older one's place. */
    fun servers() {
        val account = graph.cloudAccount ?: return
        leave()
        reading = scope.launch {
            // An account whose session is over is signed out here.
            account.signedIn()
            if (!account.locked.value && account.profiles.value.isEmpty()) nav.currentBackStackEntry?.lifecycle?.withResumed { nav.signInFromLink(graph) }
            else land()
        }
    }

    /** A page, the scanner, a newer link or another press came after what is being read: its answer moves nothing. */
    fun leave() {
        reading?.cancel()
        reading = null
    }
}

/** [Landing.leave] of the stack this is in, for what opens with no page of its own: the scanner, its link prompt, a press that reads. */
internal val LocalLeavesLanding = staticCompositionLocalOf<() -> Unit> { {} }

/**
 * [AppGraph.land] for a launch, whose stack begins where it says. A link to
 * the servers it was launched with asks for just that, so it is done: it
 * never moves what the launch decided. Signed out, it goes on to the
 * sign-in.
 */
internal suspend fun AppGraph.landAtLaunch() = answersLink(landForLink())

/**
 * [AppGraph.land] before a stack begins, and how many links had come
 * ([DeepLinks.arrivals]) as its lists began to be read. A link to the servers
 * that came while they were may be for one they don't have: they are read
 * again, once.
 */
internal suspend fun AppGraph.landForLink(): Int {
    val before = DeepLinks.arrivals
    land()
    val after = DeepLinks.arrivals
    if (after == before || serversLink() == null) return before
    land()
    return after
}

/** What [landForLink] read answers the link to the servers that was there by then, [arrivals]. One since then is the new stack's. */
internal fun AppGraph.answersLink(arrivals: Int) {
    val link = serversLink() ?: return
    if (DeepLinks.arrivals == arrivals) DeepLinks.consume(link)
}

/** The waiting link, where it asks for Your servers of somebody signed in. */
private fun AppGraph.serversLink(): DeepLink? = DeepLinks.pending.value?.takeIf { link ->
    landed.value?.place != OnboardingPlace.First && (link is DeepLink.CloudServers || link is DeepLink.CloudServer && keptServer(link.name) == null)
}

private const val CUT_FROM = "start.cutFrom"

/** The first screen, whichever the experiment gives, in place of every onboarding screen or over what is open, at once: the debug and preview builds' switch. */
internal fun NavHostController.showFirst(graph: AppGraph, variant: WelcomeVariant) {
    val from = currentBackStackEntry ?: return
    graph.welcome.choose(variant)
    graph.landFirst()
    // Shown to somebody signed in too, whose session is not the sign-in it waits for.
    graph.cloudAccount?.leavePicker()
    val first = pages.indexOfFirst { it.isOnboarding(graph) }.takeIf { it >= 0 } ?: pages.size
    val below = pages.getOrNull(first - 1)
    navigate(if (below == null) StartRoute else ConnectRoute) { over(this@showFirst, below) }
    currentBackStackEntry?.savedStateHandle?.set(CUT_FROM, from.id)
}

/** This motion, but [showFirst]'s screen is there at once. */
internal fun NavMotion.cuttingToFirst(): NavMotion =
    if (this === NavMotion.None) this else cutting { from, to -> to.savedStateHandle.get<String>(CUT_FROM) == from.id }
