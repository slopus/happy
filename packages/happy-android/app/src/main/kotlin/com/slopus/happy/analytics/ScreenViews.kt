package com.slopus.happy.analytics

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavController
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.SettingsRoute
import com.slopus.happy.ui.backStackEntries
import com.slopus.happy.ui.artifacts.AgentArtifactsRoute
import com.slopus.happy.ui.artifacts.ArtifactRoute
import com.slopus.happy.ui.chat.SessionRoute
import com.slopus.happy.ui.connection.CloudComputeRoute
import com.slopus.happy.ui.connection.CloudMembersRoute
import com.slopus.happy.ui.connection.CloudProvidersRoute
import com.slopus.happy.ui.connection.CloudTeamsRoute
import com.slopus.happy.ui.connection.ConnectRoute
import com.slopus.happy.ui.connection.ProviderAccountsRoute
import com.slopus.happy.ui.conversation.ChiefOfStaffRoute
import com.slopus.happy.ui.conversation.ConversationRoute
import com.slopus.happy.ui.feed.AgentFeedRoute
import com.slopus.happy.ui.plugins.PluginsRoute
import com.slopus.happy.ui.vaults.VaultFolderRoute

/**
 * `screen_viewed` for the stack's top page: told as a listed screen
 * becomes it, once per arrival. A page is its back stack entry, so a
 * recreated activity (whose entries keep their ids) or a return from the
 * background, which changes no page, tells nothing; the client drops the
 * same screen again within five seconds ([Analytics.screenViewed]). Each
 * goes as the account its route names, else the one on screen. The same
 * listener tells [OnboardingSteps] which page is on top.
 */
@Composable
fun ScreenViewsEffect(graph: AppGraph, nav: NavController) {
    DisposableEffect(graph, nav) {
        val listener = NavController.OnDestinationChangedListener { controller, _, _ ->
            controller.currentBackStackEntry?.let { entry ->
                ScreenViews.arrived(graph, entry)
                // The stack as a listener reads it is one step behind: the top itself is kept too.
                OnboardingSteps.top(entry.id, controller.backStackEntries.value.mapTo(hashSetOf(entry.id)) { it.id })
            }
        }
        nav.addOnDestinationChangedListener(listener)
        onDispose { nav.removeOnDestinationChangedListener(listener) }
    }
}

/** `screen_viewed` once for what isn't a page (the account menu, the invites sheet), as it shows, as [account]'s (else the one on screen); not again after a rotation. */
@Composable
fun ScreenViewedOnce(screen: Screen, account: (() -> AnalyticsAccount)? = null) {
    var told by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        if (told || Analytics.generation() == null) return@LaunchedEffect
        told = true
        Analytics.screenViewed(AnalyticsEvent.ScreenViewed(screen), account?.invoke())
    }
}

internal object ScreenViews {
    /** The last page told, by its entry's id: the same page is never an arrival again. */
    @Volatile private var last: String? = null

    /** Analytics went off: the last arrival is forgotten. */
    fun forget() {
        last = null
    }

    fun arrived(graph: AppGraph, entry: NavBackStackEntry) {
        // Arrivals are kept only while analytics is on.
        if (entry.id == last || Analytics.generation() == null) return
        last = entry.id
        val (event, connectionId) = of(graph, entry) ?: return
        Analytics.screenViewed(event, connectionId?.let(graph::analyticsAccount))
    }

    /** [entry]'s screen and the connection its route names, if it is one `screen_viewed` lists. */
    private fun of(graph: AppGraph, entry: NavBackStackEntry): Pair<AnalyticsEvent.ScreenViewed, String?>? {
        val destination = entry.destination
        fun screen(screen: Screen, connectionId: String? = null) = AnalyticsEvent.ScreenViewed(screen) to connectionId
        return when {
            destination.hasRoute<HomeRoute>() -> screen(Screen.Home)
            destination.hasRoute<ConversationRoute>() -> {
                val route = entry.toRoute<ConversationRoute>()
                // A new chat becomes a task.
                val kind = route.agentId?.let { agentId -> graph.agentSessions.running(route.connectionId)?.let { ChatAddress.of(it.catalog.value, agentId).kind } }
                AnalyticsEvent.ScreenViewed(Screen.Conversation, conversationKind = kind ?: ConversationKind.Task) to route.connectionId
            }
            destination.hasRoute<ChiefOfStaffRoute>() -> {
                val route = entry.toRoute<ChiefOfStaffRoute>()
                AnalyticsEvent.ScreenViewed(Screen.Conversation, conversationKind = ConversationKind.ChiefOfStaff) to route.connectionId
            }
            // A Happy CLI session.
            destination.hasRoute<SessionRoute>() -> AnalyticsEvent.ScreenViewed(Screen.Conversation, conversationKind = ConversationKind.Session) to null
            destination.hasRoute<AgentFeedRoute>() -> screen(Screen.Activity, entry.toRoute<AgentFeedRoute>().connectionId)
            destination.hasRoute<AgentArtifactsRoute>() -> screen(Screen.Artifacts, entry.toRoute<AgentArtifactsRoute>().connectionId)
            destination.hasRoute<ArtifactRoute>() -> {
                val route = entry.toRoute<ArtifactRoute>()
                val type = route.type.ifEmpty {
                    graph.agentSessions.running(route.connectionId)?.artifacts?.state?.value?.items?.firstOrNull { it.id == route.artifactId }?.type.orEmpty()
                }
                AnalyticsEvent.ScreenViewed(Screen.Artifact, artifactType = ArtifactType.of(type)) to route.connectionId
            }
            destination.hasRoute<ConnectRoute>() -> screen(Screen.AccountAdd)
            destination.hasRoute<SettingsRoute>() -> screen(Screen.Settings)
            destination.hasRoute<CloudMembersRoute>() -> screen(Screen.TeamMembers, entry.toRoute<CloudMembersRoute>().connectionId)
            destination.hasRoute<CloudTeamsRoute>() -> screen(Screen.Teams, entry.toRoute<CloudTeamsRoute>().connectionId)
            destination.hasRoute<CloudComputeRoute>() -> screen(Screen.Computers, entry.toRoute<CloudComputeRoute>().connectionId)
            destination.hasRoute<CloudProvidersRoute>() -> screen(Screen.ModelProviders, entry.toRoute<CloudProvidersRoute>().connectionId)
            destination.hasRoute<ProviderAccountsRoute>() -> screen(Screen.ModelProviders, entry.toRoute<ProviderAccountsRoute>().connectionId)
            destination.hasRoute<PluginsRoute>() -> screen(Screen.Plugins, entry.toRoute<PluginsRoute>().connectionId)
            destination.hasRoute<VaultFolderRoute>() -> screen(Screen.Vault, entry.toRoute<VaultFolderRoute>().connectionId)
            else -> null
        }
    }
}
