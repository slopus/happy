package com.slopus.happy.ui.policies

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.analytics.Analytics
import com.slopus.happy.analytics.Screen
import com.slopus.happy.policies.ApplicablePolicies
import com.slopus.happy.policies.ApplicablePolicy
import com.slopus.happy.policies.PolicyCategories
import com.slopus.happy.policies.PolicyChanges
import com.slopus.happy.policies.PolicyList
import com.slopus.happy.ui.knowledge.KnowledgeSource
import com.slopus.happy.ui.knowledge.Live
import com.slopus.happy.ui.knowledge.rememberLive
import com.slopus.happy.ui.page
import com.slopus.happy.ui.shares.SettingsPageShare
import kotlinx.serialization.Serializable

/** Settings › Policies on a Happy Cloud server: every policy it has. */
@Serializable data class PoliciesRoute(val connectionId: String)

/** One policy. */
@Serializable data class PolicyRoute(val connectionId: String, val policyId: String)

/** The policies that apply to one plugin installation, and its tools to check; [title] names it until it is read. */
@Serializable data class PluginPoliciesRoute(val connectionId: String, val installationId: String, val title: String = "")

/** What the server says of one of the installation's tools. */
@Serializable data class ToolPoliciesRoute(val connectionId: String, val installationId: String, val tool: String)

fun NavGraphBuilder.policyRoutes(graph: AppGraph, nav: NavHostController) = policyRoutes(nav) { connectionId -> KnowledgeSource.remember(graph, connectionId) }

/** The policy pages, each reading through [source], null once the connection is gone (a test passes its own). */
fun NavGraphBuilder.policyRoutes(nav: NavHostController, source: @Composable (connectionId: String) -> KnowledgeSource?) {
    val back = { nav.popBackStack(); Unit }
    fun open(connectionId: String): (String) -> Unit = { id ->
        Analytics.open(Screen.SettingsPolicies)
        nav.navigate(PolicyRoute(connectionId, id))
    }
    page<PoliciesRoute> { entry ->
        val route = entry.toRoute<PoliciesRoute>()
        SettingsPageShare("policy") {
            source(route.connectionId)?.let { from ->
                PoliciesScreen(policies(from), categories(from), onOpen = open(route.connectionId), onBack = back)
            }
        }
    }
    page<PolicyRoute> { entry ->
        val route = entry.toRoute<PolicyRoute>()
        source(route.connectionId)?.let { from ->
            val people by from.people.collectAsStateWithLifecycle()
            PolicyScreen(policies(from), categories(from), route.policyId, people, onBack = back)
        }
    }
    page<PluginPoliciesRoute> { entry ->
        val route = entry.toRoute<PluginPoliciesRoute>()
        source(route.connectionId)?.let { from ->
            PluginPoliciesScreen(
                state = pluginPolicies(from, route.installationId),
                title = route.title,
                onOpen = open(route.connectionId),
                onTool = { tool ->
                    Analytics.open(Screen.SettingsPolicies)
                    nav.navigate(ToolPoliciesRoute(route.connectionId, route.installationId, tool))
                },
                onBack = back,
            )
        }
    }
    page<ToolPoliciesRoute> { entry ->
        val route = entry.toRoute<ToolPoliciesRoute>()
        source(route.connectionId)?.let { from ->
            ToolPoliciesScreen(applicable(from, route.installationId, route.tool), route.tool, onOpen = open(route.connectionId), onBack = back)
        }
    }
}

@Composable
private fun policies(source: KnowledgeSource): Live<PolicyList> =
    rememberLive(source, PolicyList.PATH, keepAs = "policies", changes = PolicyChanges::policies, parse = PolicyList::of).value

@Composable
private fun categories(source: KnowledgeSource): Live<PolicyCategories> =
    rememberLive(source, PolicyCategories.PATH, keepAs = "policies.schema", changes = PolicyChanges::policies, parse = PolicyCategories::of).value

/** Never kept on the phone: what is allowed now is only ever the server's answer now. */
@Composable
private fun applicable(source: KnowledgeSource, installationId: String, tool: String? = null): Live<ApplicablePolicies> =
    rememberLive(source, ApplicablePolicies.path(installationId, tool), keepAs = null, changes = PolicyChanges::applicable, parse = ApplicablePolicies::of, passing = ApplicablePolicies::toolsUnavailable).value

/** What a plugin's page shows: the policies, and its tools; no [tools] from a server that can't check one. */
data class PluginPolicies(val policies: List<ApplicablePolicy>, val applicable: ApplicablePolicies?)

@Composable
private fun pluginPolicies(source: KnowledgeSource, installationId: String): Live<PluginPolicies> = when (val known = categories(source)) {
    Live.Loading -> Live.Loading
    is Live.Failed -> known
    is Live.Ready ->
        if (known.value.documents) {
            applicable(source, installationId).map { PluginPolicies(it.policies, it) }
        } else {
            // FALLBACK (servers deployed before `applicable`): the server's own listing of the policies on this
            // installation, which every one of them has. Delete once every server answers `applicable`.
            rememberLive(source, PolicyList.ofInstallation(installationId), keepAs = null, changes = PolicyChanges::applicable, parse = PolicyList::of).value
                .map { list -> PluginPolicies(list.policies.map { ApplicablePolicy(it, effect = "", appliesToYou = true) }, null) }
        }
}

private fun <T, R> Live<T>.map(change: (T) -> R): Live<R> = when (this) {
    Live.Loading -> Live.Loading
    is Live.Failed -> this
    is Live.Ready -> Live.Ready(change(value), fresh)
}
