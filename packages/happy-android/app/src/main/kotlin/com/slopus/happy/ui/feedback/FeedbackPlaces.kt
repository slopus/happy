package com.slopus.happy.ui.feedback

import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.toRoute
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.agent.HappyReferenceKind
import com.slopus.happy.agent.HappyUrls
import com.slopus.happy.connection.AgentConnection
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.ServerAccess
import com.slopus.happy.feedback.FeedbackContext
import com.slopus.happy.feedback.FeedbackPlace
import com.slopus.happy.feedback.FeedbackPlaceKind
import com.slopus.happy.ui.SettingsRoute
import com.slopus.happy.ui.artifacts.ArtifactRoute
import com.slopus.happy.ui.connection.CloudComputerRoute
import com.slopus.happy.ui.content.agentOf
import com.slopus.happy.ui.messaging.ChannelAddPeopleRoute
import com.slopus.happy.ui.messaging.ChannelRoute
import com.slopus.happy.ui.messaging.ChannelSettingsRoute
import com.slopus.happy.ui.quests.QuestRoute
import com.slopus.happy.ui.spaces.SpaceRoute
import com.slopus.happy.ui.surfaces.DocumentHistoryRoute
import com.slopus.happy.ui.surfaces.DocumentVersionRoute
import com.slopus.happy.ui.surfaces.SurfaceRoute
import com.slopus.happy.ui.todos.TodoDeletedRoute
import com.slopus.happy.ui.todos.TodoHistoryRoute
import com.slopus.happy.ui.vaults.VaultFileRoute
import com.slopus.happy.ui.vaults.VaultFolderRoute
import com.slopus.happy.ui.vaults.VaultHistoryRoute
import com.slopus.happy.ui.vaults.VaultPathRoute
import com.slopus.happy.ui.vaults.VaultRoute
import com.slopus.happy.ui.vaults.VaultSettingsRoute
import com.slopus.happy.ui.vaults.VaultTrashRoute

/**
 * What goes along with a report written over [page] on [connection], the open
 * agent connection: null for a Happy CLI account (its pages have no Happy
 * URL) and signed out, where nothing does. Nor from a server the person is
 * signed out of, or that hasn't let them in.
 */
internal fun feedbackContext(connection: AgentConnection?, page: NavBackStackEntry?): FeedbackContext {
    if (connection == null || connection.sessionEnded || connection.access != ServerAccess.Active) return FeedbackContext()
    val cloud = HappyCloud.serverName(connection.server)
    val place = page?.let(::placeOf)?.let { (kind, link) ->
        // A route's id the grammar can't express has no link, and the report goes without a place.
        val url = try {
            HappyUrls.format(link.shared)
        } catch (_: IllegalArgumentException) {
            null
        }
        url?.let { FeedbackPlace(kind, it, serverName = cloud, serverId = connection.instanceId.takeIf { cloud != null }) }
    }
    return FeedbackContext(connection.daemonVersion, place).checked()
}

/**
 * [page] as a link names it: what it shows, never a file's path or a name. A
 * member's profile has none here, whose link would name a person.
 */
private fun placeOf(page: NavBackStackEntry): Pair<FeedbackPlaceKind, HappyLink>? {
    fun chat(kind: HappyReferenceKind, id: String) = FeedbackPlaceKind.Chat to HappyLink.Reference(kind, id)
    fun thing(kind: HappyReferenceKind, id: String) = FeedbackPlaceKind.Page to HappyLink.Reference(kind, id)
    agentOf(page)?.let { return chat(HappyReferenceKind.Agent, it) }
    return with(page.destination) {
        when {
            // A channel or a direct message by its Surface link, the one form that names both on every client.
            hasRoute<ChannelRoute>() -> chat(HappyReferenceKind.Surface, page.toRoute<ChannelRoute>().channelId)
            hasRoute<ChannelSettingsRoute>() -> chat(HappyReferenceKind.Surface, page.toRoute<ChannelSettingsRoute>().channelId)
            hasRoute<ChannelAddPeopleRoute>() -> chat(HappyReferenceKind.Surface, page.toRoute<ChannelAddPeopleRoute>().channelId)
            hasRoute<ArtifactRoute>() -> thing(HappyReferenceKind.Artifact, page.toRoute<ArtifactRoute>().artifactId)
            hasRoute<VaultRoute>() -> thing(HappyReferenceKind.Vault, page.toRoute<VaultRoute>().vaultId)
            hasRoute<VaultFolderRoute>() -> thing(HappyReferenceKind.Vault, page.toRoute<VaultFolderRoute>().vaultId)
            hasRoute<VaultFileRoute>() -> thing(HappyReferenceKind.Vault, page.toRoute<VaultFileRoute>().vaultId)
            hasRoute<VaultHistoryRoute>() -> thing(HappyReferenceKind.Vault, page.toRoute<VaultHistoryRoute>().vaultId)
            hasRoute<VaultPathRoute>() -> thing(HappyReferenceKind.Vault, page.toRoute<VaultPathRoute>().vaultId)
            hasRoute<VaultTrashRoute>() -> thing(HappyReferenceKind.Vault, page.toRoute<VaultTrashRoute>().vaultId)
            hasRoute<VaultSettingsRoute>() -> thing(HappyReferenceKind.Vault, page.toRoute<VaultSettingsRoute>().vaultId)
            hasRoute<SurfaceRoute>() -> thing(HappyReferenceKind.Surface, page.toRoute<SurfaceRoute>().surfaceId)
            hasRoute<DocumentHistoryRoute>() -> thing(HappyReferenceKind.Surface, page.toRoute<DocumentHistoryRoute>().surfaceId)
            hasRoute<DocumentVersionRoute>() -> thing(HappyReferenceKind.Surface, page.toRoute<DocumentVersionRoute>().surfaceId)
            hasRoute<TodoDeletedRoute>() -> thing(HappyReferenceKind.Surface, page.toRoute<TodoDeletedRoute>().surfaceId)
            hasRoute<TodoHistoryRoute>() -> thing(HappyReferenceKind.Surface, page.toRoute<TodoHistoryRoute>().surfaceId)
            hasRoute<QuestRoute>() -> thing(HappyReferenceKind.Quest, page.toRoute<QuestRoute>().id)
            hasRoute<CloudComputerRoute>() -> thing(HappyReferenceKind.Computer, page.toRoute<CloudComputerRoute>().computerId)
            hasRoute<SpaceRoute>() -> page.toRoute<SpaceRoute>().let { FeedbackPlaceKind.Page to HappyLink.Space(it.id, it.preview) }
            hasRoute<SettingsRoute>() -> FeedbackPlaceKind.Page to HappyLink.Settings("general")
            else -> null
        }
    }
}
