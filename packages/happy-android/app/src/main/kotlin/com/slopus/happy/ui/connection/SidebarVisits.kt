package com.slopus.happy.ui.connection

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavHostController
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.toRoute
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.automata.AgentKind
import com.slopus.happy.sidebar.SidebarItem
import com.slopus.happy.ui.tablet.MainPanelKey
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Steve's unified visit: whatever the person opens, from any way in (a
 * sidebar row or tile, the drawer, search, a link in a message, a push, a
 * link from outside, New Tab's Go to, a client tool), tells the server once,
 * naming its item key (`POST /v0/sidebar/entries/open` without a space), and
 * the server adds it to every space where it stands nowhere. Read from the
 * stack itself, so no way in can forget it: each page entering the stack is
 * visited once ([NavBackStackEntry.id]); coming back to it is no visit.
 */
object SidebarVisits {
    /**
     * The item key the page [entry] is, with home's [feed] and the [kinds]
     * known to say whose conversation an agent's is; null for a page no key
     * names (Settings, a session of Happy Agent's).
     */
    fun itemOf(entry: NavBackStackEntry, feed: AgentFeed, kinds: Map<String, AgentKind>): String? {
        val destination = entry.destination
        return when {
            destination.hasRoute<com.slopus.happy.ui.artifacts.ArtifactRoute>() -> SidebarItem.artifact(entry.toRoute<com.slopus.happy.ui.artifacts.ArtifactRoute>().artifactId)
            // The Spaces catalog is its own page, though Artifacts shows it.
            destination.hasRoute<com.slopus.happy.ui.artifacts.AgentArtifactsRoute>() ->
                if (entry.toRoute<com.slopus.happy.ui.artifacts.AgentArtifactsRoute>().spaces) SidebarItem.SPACES else SidebarItem.ARTIFACTS
            destination.hasRoute<com.slopus.happy.ui.vaults.VaultFolderRoute>() -> SidebarItem.vault(entry.toRoute<com.slopus.happy.ui.vaults.VaultFolderRoute>().vaultId)
            destination.hasRoute<com.slopus.happy.ui.vaults.VaultFileRoute>() -> SidebarItem.vault(entry.toRoute<com.slopus.happy.ui.vaults.VaultFileRoute>().vaultId)
            destination.hasRoute<com.slopus.happy.ui.vaults.VaultPathRoute>() -> SidebarItem.vault(entry.toRoute<com.slopus.happy.ui.vaults.VaultPathRoute>().vaultId)
            destination.hasRoute<com.slopus.happy.ui.vaults.VaultHistoryRoute>() -> SidebarItem.vault(entry.toRoute<com.slopus.happy.ui.vaults.VaultHistoryRoute>().vaultId)
            destination.hasRoute<com.slopus.happy.ui.vaults.VaultTrashRoute>() -> SidebarItem.vault(entry.toRoute<com.slopus.happy.ui.vaults.VaultTrashRoute>().vaultId)
            destination.hasRoute<com.slopus.happy.ui.surfaces.DocumentHistoryRoute>() -> SidebarItem.artifact(entry.toRoute<com.slopus.happy.ui.surfaces.DocumentHistoryRoute>().surfaceId)
            destination.hasRoute<com.slopus.happy.ui.surfaces.DocumentVersionRoute>() -> SidebarItem.artifact(entry.toRoute<com.slopus.happy.ui.surfaces.DocumentVersionRoute>().surfaceId)
            destination.hasRoute<com.slopus.happy.ui.todos.TodoDeletedRoute>() -> SidebarItem.artifact(entry.toRoute<com.slopus.happy.ui.todos.TodoDeletedRoute>().surfaceId)
            destination.hasRoute<com.slopus.happy.ui.todos.TodoHistoryRoute>() -> SidebarItem.artifact(entry.toRoute<com.slopus.happy.ui.todos.TodoHistoryRoute>().surfaceId)
            // A page within one of the app's pages (a pipeline, a plugin, a handbook page, a memory entity) is that page.
            destination.hasRoute<com.slopus.happy.ui.pipelines.PipelineRoute>() || destination.hasRoute<com.slopus.happy.ui.pipelines.PipelineRunRoute>() ||
                destination.hasRoute<com.slopus.happy.ui.pipelines.PipelineNodeRoute>() || destination.hasRoute<com.slopus.happy.ui.pipelines.PipelineVersionRoute>() ||
                destination.hasRoute<com.slopus.happy.ui.pipelines.PipelineVersionNodeRoute>() -> SidebarItem.PIPELINES
            destination.hasRoute<com.slopus.happy.ui.plugins.PluginRoute>() || destination.hasRoute<com.slopus.happy.ui.plugins.PluginInstallationRoute>() ||
                destination.hasRoute<com.slopus.happy.ui.plugins.PluginSetupRoute>() -> SidebarItem.PLUGINS
            destination.hasRoute<com.slopus.happy.ui.knowledge.HandbookPageRoute>() -> SidebarItem.HANDBOOK
            destination.hasRoute<com.slopus.happy.ui.knowledge.MemoryEntityRoute>() -> SidebarItem.MEMORY
            // The Widgets page opened on one widget is that widget.
            destination.hasRoute<com.slopus.happy.ui.widgets.WidgetsRoute>() ->
                entry.toRoute<com.slopus.happy.ui.widgets.WidgetsRoute>().focus?.let(SidebarItem::widget) ?: SidebarItem.WIDGETS
            else -> itemOf(MainPanelKey.of(entry), feed, kinds)
        }
    }

    /** The item key of the page [key] ([MainPanelKey.of]) names. */
    fun itemOf(key: String?, feed: AgentFeed, kinds: Map<String, AgentKind> = emptyMap()): String? {
        key ?: return null
        val (kind, id) = key.substringBefore(':') to key.substringAfter(':', "")
        return when {
            kind == "conversation" -> conversationItem(id, feed, kinds)
            kind == "space" -> SidebarItem.space(id)
            kind == "channel" -> SidebarItem.channel(id)
            kind == "vault" -> SidebarItem.vault(id)
            kind == "quest" -> SidebarItem.quest(id).takeIf { feed.quests }
            key == MainPanelKey.ARTIFACTS -> SidebarItem.ARTIFACTS
            key == MainPanelKey.PLUGINS -> SidebarItem.PLUGINS
            key == MainPanelKey.PIPELINES -> SidebarItem.PIPELINES
            key == MainPanelKey.AUTOMATIONS -> SidebarItem.AUTOMATIONS
            key == MainPanelKey.WIDGETS -> SidebarItem.WIDGETS
            key == MainPanelKey.QUESTS -> SidebarItem.QUESTS.takeIf { feed.quests }
            key == MainPanelKey.HANDBOOK -> SidebarItem.HANDBOOK
            key == MainPanelKey.MEMORY -> SidebarItem.MEMORY
            key == MainPanelKey.FILES -> SidebarItem.FILES
            key == MainPanelKey.INBOX -> SidebarItem.INBOX
            key == MainPanelKey.FEED -> SidebarItem.ACTIVITY
            else -> null
        }
    }

    /**
     * A bot's, a task's or an automaton's conversation by its own key; any
     * other (a subtask, a helper, one home doesn't know yet) as `agent:`,
     * which the server turns into a root conversation's own item.
     */
    private fun conversationItem(agentId: String, feed: AgentFeed, kinds: Map<String, AgentKind>): String {
        known(agentId, feed)?.let { return it }
        (kinds[agentId] as? AgentKind.Automaton)?.let { return SidebarItem.automaton(it.id) }
        return SidebarItem.agent(agentId)
    }

    /** What home's [feed] says [agentId]'s conversation is, if it lists it. */
    private fun known(agentId: String, feed: AgentFeed): String? {
        for (row in feed.rows) when (row) {
            is AgentFeedRow.Conversation -> if (row.agentId == agentId && row.depth == 0) {
                row.botId?.let { return SidebarItem.bot(it) }
                row.taskId?.let { return SidebarItem.task(it) }
            }
            is AgentFeedRow.Shared -> if (row.agentId == agentId) return row.item.wire
            else -> Unit
        }
        return null
    }
}

/**
 * Visits ([SidebarVisits]) each page of [session]'s stack [nav] as it enters,
 * where the server lays out the new sidebar. A page opened before the server
 * said so (a push or a link opening the app) waits for it a while.
 */
@Composable
fun SidebarVisitsEffect(nav: NavHostController, session: AgentSession?) {
    session ?: return
    val seen = remember(nav, session) { HashSet<String>() }
    LaunchedEffect(nav, session) {
        nav.currentBackStackEntryFlow.collect { entry ->
            if (!seen.add(entry.id)) return@collect
            launch {
                withTimeoutOrNull(VISIT_WAIT) { session.sidebarLayoutAvailable.first { it } } ?: return@launch
                val item = SidebarVisits.itemOf(entry, session.feed.value, session.agentKinds.state.value) ?: return@launch
                session.sidebarLayout.visited(item)
            }
        }
    }
}

private const val VISIT_WAIT = 10_000L
