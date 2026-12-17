package com.slopus.happy.ui.inbox

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.inbox.InboxEntry
import com.slopus.happy.inbox.InboxPlace
import com.slopus.happy.inbox.InboxStore
import com.slopus.happy.references.HappyReferences
import com.slopus.happy.ui.artifacts.rememberArtifactListWords
import com.slopus.happy.ui.conversation.openConversation
import com.slopus.happy.ui.conversation.openMessage
import com.slopus.happy.ui.feed.WithPictures
import com.slopus.happy.ui.messaging.openChannel
import com.slopus.happy.ui.page
import kotlinx.serialization.Serializable

/** The person's inbox on one agent connection, home's Inbox row (§12). */
@Serializable data class InboxRoute(val connectionId: String)

/** The inbox's screen. AgentConnectionRoutes registers it with the agent's other places. */
fun NavGraphBuilder.inboxRoutes(graph: AppGraph, nav: NavHostController) {
    page<InboxRoute> { entry ->
        val route = entry.toRoute<InboxRoute>()
        WithPictures(graph, route.connectionId) { Inbox(graph, nav, route) }
    }
}

@Composable
private fun Inbox(graph: AppGraph, nav: NavHostController, route: InboxRoute) {
    val session = remember(route.connectionId) { graph.agentSessions.session(route.connectionId) }
    val store = session?.inbox
    if (session == null || store == null) {
        InboxScreen(InboxStore.State(loaded = true), rememberInboxWords(null), onBack = { nav.popBackStack() }, onOpen = {}, onMarkAllRead = {}, onLoadMore = {})
        return
    }
    val state by store.state.collectAsStateWithLifecycle()
    val words = rememberInboxWords(session)
    // The excerpts' mentions read as "@Name", once their names are read.
    LaunchedEffect(state.entries) { state.entries.forEach { entry -> entry.excerpt?.let { session.references.read(HappyReferences.linkTags(it, null)) } } }
    InboxScreen(
        state = state,
        words = words,
        onBack = { nav.popBackStack() },
        onOpen = { entry ->
            store.markRead(listOf(entry.id))
            nav.openInboxEntry(session, entry)
        },
        onMarkAllRead = store::markAllRead,
        onLoadMore = { store.loadMore() },
    )
}

/**
 * Where an entry opens (iOS `InboxViewController.open`): its conversation on its message, lit,
 * where the server reads a window around one; a shared folder on home, brought into view.
 */
private fun NavHostController.openInboxEntry(session: AgentSession, entry: InboxEntry) {
    val connectionId = session.connectionId
    val messageId = entry.messageId?.takeIf { session.client.conversationFeatures.value.messageWindow }
    when (val place = entry.place) {
        is InboxPlace.Channel -> openChannel(connectionId, place.channelId, messageId)
        is InboxPlace.Agent ->
            if (messageId != null) openMessage(connectionId, HappyLink.Message(HappyLink.MessagePlace.Agent(place.agentId), messageId))
            else openConversation(connectionId, place.agentId)
        null -> entry.folderId?.let { folderId ->
            popBackStack()
            session.revealFolder(folderId)
        }
    }
}

/** The inbox's words, its entries' sentences named from what [session] holds: people, conversations, channels, folders. */
@Composable
private fun rememberInboxWords(session: AgentSession?): InboxWords {
    val users = session?.team?.users?.collectAsStateWithLifecycle()?.value.orEmpty()
    val feed = session?.feed?.collectAsStateWithLifecycle()?.value
    val channels = session?.messaging?.list?.collectAsStateWithLifecycle()?.value
    val references = session?.references?.references?.collectAsStateWithLifecycle()?.value
    val dates = rememberArtifactListWords()
    val someone = stringResource(R.string.viewers_someone)
    val anAgent = stringResource(R.string.inbox_an_agent)
    val new = stringResource(R.string.inbox_new)
    val earlier = stringResource(R.string.inbox_earlier)
    val loading = stringResource(R.string.inbox_loading)
    val failed = stringResource(R.string.inbox_failed)
    val empty = stringResource(R.string.inbox_empty)
    val more = stringResource(R.string.inbox_more)
    val resources = androidx.compose.ui.platform.LocalResources.current
    return remember(users, feed, channels, references, dates, resources, more) {
        val conversations = feed?.rows.orEmpty().filterIsInstance<AgentFeedRow.Conversation>().mapNotNull { row -> row.title?.let { row.agentId to it } }.toMap()
        val folders = feed?.rows.orEmpty().filterIsInstance<AgentFeedRow.PinGroupHeader>().filter { it.folder }.associate { it.id to it.name }
        fun actor(entry: InboxEntry): String =
            if (entry.actor.agent) conversations[entry.actor.id] ?: anAgent
            else users[entry.actor.id]?.name?.takeIf(String::isNotBlank) ?: someone
        fun place(entry: InboxEntry): String? = when (val place = entry.place) {
            // "#design" in a sentence; a DM says nothing more than who wrote ("Mia mentioned you", not "… in Mia").
            is InboxPlace.Channel -> channels?.get(place.channelId)?.channel?.takeIf { !it.isDm }?.name?.let { "#$it" }
            is InboxPlace.Agent -> conversations[place.agentId]
            null -> null
        }
        InboxWords(
            new = new,
            earlier = earlier,
            loading = loading,
            failed = failed,
            empty = empty,
            more = more,
            title = { entry ->
                val who = actor(entry)
                val where = place(entry)
                when (entry.kind) {
                    InboxEntry.Kind.Mention -> if (where != null) resources.getString(R.string.inbox_mentioned_in, who, where) else resources.getString(R.string.inbox_mentioned, who)
                    InboxEntry.Kind.Reaction -> {
                        val emoji = entry.emoji.orEmpty()
                        if (where != null) resources.getString(R.string.inbox_reacted_in, who, emoji, where) else resources.getString(R.string.inbox_reacted, who, emoji)
                    }
                    InboxEntry.Kind.Pin -> if (where != null) resources.getString(R.string.inbox_pinned_in, who, where) else resources.getString(R.string.inbox_pinned, who)
                    InboxEntry.Kind.FolderShared -> entry.folderId?.let(folders::get)?.let { resources.getString(R.string.inbox_shared_folder, who, it) }
                        ?: resources.getString(R.string.inbox_shared_a_folder, who)
                }
            },
            excerpt = { entry ->
                entry.excerpt?.let { text ->
                    val shown = if (references != null) HappyReferences.plain(HappyReferences.linkTags(text, null), references) else text
                    shown.replace(Regex("\\s+"), " ").trim().ifEmpty { null }
                }
            },
            time = { millis -> dates.time(millis, System.currentTimeMillis()) },
        )
    }
}
