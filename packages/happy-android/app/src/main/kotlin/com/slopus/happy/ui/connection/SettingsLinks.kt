package com.slopus.happy.ui.connection

import androidx.navigation.NavHostController
import com.slopus.happy.AppGraph
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.ui.SettingsRoute
import com.slopus.happy.ui.plugins.PluginsRoute
import com.slopus.happy.ui.policies.PoliciesRoute
import kotlinx.coroutines.CoroutineScope

/**
 * Where a settings link (`happy://settings/<page>`, API.md "Settings
 * links") goes on this phone, as iOS maps it: the app's own page where it
 * has one, a Happy Cloud server's web settings for the rest, and nothing
 * on any other connection. Opening one only navigates.
 */
sealed interface SettingsPlace {
    /** The connection's Settings, which lists every account on the phone too. */
    data object General : SettingsPlace
    data object Profile : SettingsPlace
    data object Sharing : SettingsPlace
    data object Voice : SettingsPlace
    /** Happy Cloud's servers. */
    data object Servers : SettingsPlace
    data object Members : SettingsPlace
    data object Teams : SettingsPlace
    /** A Happy Cloud server's instructions, a document in its settings. */
    data object Instructions : SettingsPlace
    data object Compute : SettingsPlace
    /** Everywhere the person's Happy account is signed in, on Happy Cloud. */
    data object Devices : SettingsPlace
    /** What the accounts spent; every agent connection has it. */
    data object Usage : SettingsPlace
    /** The plugins store, where the server serves plugins. */
    data object Plugins : SettingsPlace
    /** The server's own settings, for its owner (desktop's Administration). */
    data object Administration : SettingsPlace
    /** Billing (desktop's `payments`), for who may manage payments; [openBilling] says where it goes for anyone else. */
    data object Billing : SettingsPlace
    data object Secrets : SettingsPlace
    /** A Happy Cloud server's policies, read-only. */
    data object Policies : SettingsPlace
    /**
     * Happy Cloud's AI providers: the list, with [add]'s flow over it when a
     * link asks for one ([CloudProviderFlow]), kept in [destination] when it says.
     */
    data class Providers(val add: CloudProviderFlow? = null, val destination: com.slopus.happy.agent.CloudDestination? = null) : SettingsPlace
    /** The page in the web app, in a Custom Tab. */
    data class Web(val url: String) : SettingsPlace
}

object SettingsLinks {
    /**
     * [page] on a connection to [server]; [cloud] when that is a Happy Cloud
     * server this build signs in to. Null where it's inert. [setting], the
     * one the link names, goes along to the web app; the app's own pages
     * find their row for it.
     */
    fun place(page: String, server: String?, cloud: Boolean, query: Map<String, String> = emptyMap(), setting: String? = null): SettingsPlace? = when (page) {
        "general" -> SettingsPlace.General
        "account" -> SettingsPlace.Profile
        "sharing" -> SettingsPlace.Sharing
        "voice" -> SettingsPlace.Voice
        "servers" -> if (cloud) SettingsPlace.Servers else SettingsPlace.General
        "members" -> if (cloud) SettingsPlace.Members else null
        "teams", "roles" -> if (cloud) SettingsPlace.Teams else null
        "instructions" -> if (cloud) SettingsPlace.Instructions else null
        "mobile-access", "experimental", "dev", "server" -> null
        "compute", "computes" -> if (cloud) SettingsPlace.Compute else null
        "secrets" -> if (cloud) SettingsPlace.Secrets else null
        "policies", "policy" -> if (cloud) SettingsPlace.Policies else null
        "devices" -> if (cloud) SettingsPlace.Devices else null
        "usage" -> SettingsPlace.Usage
        "plugins" -> SettingsPlace.Plugins
        "administration" -> SettingsPlace.Administration
        "payments" -> SettingsPlace.Billing
        // The shared targets (w8548): the list, the chooser, each flow. Import is the desktop's; here it is the chooser.
        "providers", "providers/add", "providers/import", "providers/add/openai", "providers/add/anthropic", "providers/add/api-key" ->
            if (!cloud) null else SettingsPlace.Providers(
                add = when (page) {
                    "providers" -> null
                    "providers/add/openai" -> CloudProviderFlow.ChatGpt
                    "providers/add/anthropic" -> CloudProviderFlow.Claude
                    "providers/add/api-key" -> CloudProviderFlow.ApiKey(query["vendor"])
                    else -> CloudProviderFlow.Choose
                },
                destination = com.slopus.happy.agent.CloudDestination.of(query["to"]),
            )
        else -> if (cloud) HappyCloud.webSettings(server, page, setting = setting)?.let(SettingsPlace::Web) else null
    }

    /** [page] on agent connection [connectionId]. */
    fun place(graph: AppGraph, connectionId: String, page: String, query: Map<String, String> = emptyMap(), setting: String? = null): SettingsPlace? {
        val server = graph.agentConnections.accounts.value.firstOrNull { it.id == connectionId }?.server
        return place(page, server, cloud = graph.cloudAccount != null && HappyCloud.isServer(server), query, setting)
    }
}

/** Opens [link] in [connectionId]'s settings, a web page through [openWeb], or nothing where the phone has no such page. */
fun NavHostController.openSettingsLink(graph: AppGraph, connectionId: String, link: HappyLink.Settings, scope: CoroutineScope, openWeb: (String) -> Unit) {
    val session = graph.agentSessions.session(connectionId)
    // A page the app has, but not for this person or on this server: the web app's on Happy Cloud, which says so itself, else Settings.
    fun unavailable() {
        val server = graph.agentConnections.accounts.value.firstOrNull { it.id == connectionId }?.server
        HappyCloud.webSettings(server, link.page, setting = link.setting)?.let(openWeb) ?: navigate(SettingsRoute())
    }
    when (val place = SettingsLinks.place(graph, connectionId, link.page, link.query, link.setting)) {
        SettingsPlace.General -> navigate(SettingsRoute())
        SettingsPlace.Profile -> navigate(AgentProfileRoute(connectionId))
        SettingsPlace.Sharing -> navigate(AgentSharingRoute(connectionId))
        SettingsPlace.Voice -> navigate(AgentVoiceRoute(connectionId))
        SettingsPlace.Members -> navigate(CloudMembersRoute(connectionId))
        SettingsPlace.Teams -> navigate(CloudTeamsRoute(connectionId))
        SettingsPlace.Instructions -> navigate(CloudInstructionsRoute(connectionId))
        SettingsPlace.Compute -> navigate(CloudComputeRoute(connectionId))
        SettingsPlace.Secrets -> navigate(CloudSecretsRoute(connectionId))
        SettingsPlace.Policies -> navigate(PoliciesRoute(connectionId))
        SettingsPlace.Devices -> navigate(AccountDevicesRoute(connectionId))
        SettingsPlace.Usage -> navigate(AgentUsageRoute(connectionId))
        SettingsPlace.Plugins -> if (session?.pluginsAvailable?.value == true) navigate(PluginsRoute(connectionId)) else unavailable()
        SettingsPlace.Administration ->
            if (session?.client?.conversationFeatures?.value?.readReceipts == true && session.permissions.value.owner) navigate(AgentServerRoute(connectionId))
            else unavailable()
        SettingsPlace.Billing -> openBilling(graph, connectionId, scope)
        is SettingsPlace.Providers -> openCloudProviders(connectionId, place.add, place.destination)
        SettingsPlace.Servers -> {
            // As the account menu's Connect: a pass whose hour is up opens on the sign-in.
            graph.cloudAccount?.signedIn()
            navigate(CloudRoute) { launchSingleTop = true }
        }
        is SettingsPlace.Web -> openWeb(place.url)
        null -> Unit
    }
}
