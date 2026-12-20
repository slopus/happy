package com.slopus.happy.ui.conversation

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavHostController
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.attachments.AttachmentPreview
import com.slopus.happy.config.NewTabStart
import com.slopus.happy.messaging.ChannelNames
import com.slopus.happy.messaging.ChannelVisibility
import com.slopus.happy.messaging.MessagingException
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.connection.PersonMark
import com.slopus.happy.ui.connection.RowTile
import com.slopus.happy.ui.messaging.ChannelRoute
import com.slopus.happy.ui.messaging.CreateChannelRoute
import com.slopus.happy.ui.messaging.NewDirectMessageRoute
import com.slopus.happy.ui.messaging.dmTitle
import com.slopus.happy.ui.messaging.mayCreateChannels
import com.slopus.happy.ui.messaging.messagingRefusalText
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow

/**
 * The New Tab page's cards and sends for new work opened at [entry]: the
 * connection's channels, DMs with people and team, Go to's sections where the
 * connection has them, and Thread, Channel or DM as this phone last picked
 * ([AppGraph.newTabStart]). Whatever the page leads to takes its place on
 * the stack ([replace]): Back from there goes where the New Tab came from.
 */
@Composable
internal fun rememberNewTab(
    graph: AppGraph,
    nav: NavHostController,
    session: AgentSession,
    entry: NavBackStackEntry,
    connectionId: String,
): NewTabShown {
    val context = LocalContext.current
    val saved by graph.newTabStart.start.collectAsStateWithLifecycle()
    val source = session.messaging
    val list by remember(source) { source?.list ?: MutableStateFlow(null) }.collectAsStateWithLifecycle()
    val messaging = source != null && list?.available != false
    val start = if (messaging) saved else NewTabStart.Thread
    val feed by session.feed.collectAsStateWithLifecycle()
    val people by session.people.collectAsStateWithLifecycle()
    val catalog by session.catalog.collectAsStateWithLifecycle()
    val permissions by session.permissions.collectAsStateWithLifecycle()
    val spaces by session.spacesAvailable.collectAsStateWithLifecycle()
    val me = catalog.userId
    var channelTarget by rememberSaveable(stateSaver = NewTabTarget.saver) { mutableStateOf<NewTabTarget?>(null) }
    var dmTarget by rememberSaveable(stateSaver = NewTabTarget.saver) { mutableStateOf<NewTabTarget?>(null) }
    var sending by remember { mutableStateOf(false) }
    var notice by remember { mutableStateOf<String?>(null) }
    // One channel per name for this page: a send tried again after a lost answer makes no second one.
    val mutations = remember { HashMap<String, String>() }

    /** [route] in the New Tab's place, if the New Tab is still on top. */
    fun replace(route: Any) {
        if (nav.currentBackStackEntry !== entry) return
        nav.navigate(route) { popUpTo(entry.destination.id) { inclusive = true } }
    }

    val canCreate = permissions.mayCreateChannels()
    val lastMessage: (String) -> Long = { id -> list?.get(id)?.channel?.lastMessageAt ?: 0L }
    val channelRows = feed.rows.filterIsInstance<AgentFeedRow.Channel>().sortedByDescending { lastMessage(it.channelId) }
    val dmRows = feed.rows.filterIsInstance<AgentFeedRow.DirectMessage>().sortedByDescending { lastMessage(it.channelId) }

    val channelItems = channelRows.map { row ->
        NewTabItem("channel-${row.channelId}", row.name, NewTabTarget.Existing(row.channelId, "#${row.name}", dm = false)) { NewTabChannelMark(row.private) }
    }
    val dmItems = dmRows.map { row ->
        val title = dmTitle(row.people)
        NewTabItem("dm-${row.channelId}", title, NewTabTarget.Existing(row.channelId, title, dm = true)) {
            val first = row.people.firstOrNull()
            if (first == null || row.people.size > 1) com.slopus.happy.ui.connection.TileMark(Ionicon.PeopleOutline, RowTile.Teal, NewTabSpec.rowMark)
            else PersonMark(first.id, first.photo, NewTabSpec.rowMark)
        }
    }
    // A person with a DM of their own is found by it; everyone else by their name, their DM opened as it goes.
    val alone = dmRows.filter { it.people.size == 1 }.mapTo(HashSet()) { it.people.single().id }
    val someone = stringResource(R.string.messaging_someone)
    val personItems = people.values.filter { it.id != me && it.id !in alone }.sortedBy { it.name.lowercase() }.map { user ->
        val name = user.name.ifBlank { someone }
        NewTabItem("person-${user.id}", name, NewTabTarget.Person(user.id, name)) { PersonMark(user.id, user.photo, NewTabSpec.rowMark) }
    }
    val names = channelRows.mapTo(HashSet()) { it.name }

    val channels = NewTabFinder(
        placeholder = stringResource(R.string.new_tab_find_channel),
        newLabel = stringResource(R.string.new_tab_new_channel).takeIf { canCreate },
        onNew = { replace(CreateChannelRoute(connectionId)) }.takeIf { canCreate },
        recent = channelItems,
        all = channelItems,
        create = if (!canCreate) null else { typed ->
            ChannelNames.normalize(typed.removePrefix("#")).takeIf { ChannelNames.valid(it) && it !in names }?.let { NewTabTarget.NewChannel(it) }
        },
    )
    val dms = NewTabFinder(
        placeholder = stringResource(R.string.new_tab_find_dm),
        newLabel = stringResource(R.string.new_tab_new_group_dm),
        onNew = { replace(NewDirectMessageRoute(connectionId)) },
        recent = dmItems,
        // People only: their DMs, and teammates by name. No bots or agents.
        all = dmItems + personItems,
    )

    val goTo = listOf(
        NewTabGoTo("spaces", stringResource(R.string.spaces_title), stringResource(R.string.new_tab_spaces_description), NewTabAnimation.Spaces, spaces) {
            replace(com.slopus.happy.ui.artifacts.AgentArtifactsRoute(connectionId, spaces = true))
        },
        NewTabGoTo("plugins", stringResource(R.string.plugins_title), stringResource(R.string.new_tab_plugins_description), NewTabAnimation.Plugins, AgentFeedRow.Plugins in feed.rows) {
            replace(com.slopus.happy.ui.plugins.PluginsRoute(connectionId))
        },
        NewTabGoTo("automations", stringResource(R.string.automations_title), stringResource(R.string.new_tab_automations_description), NewTabAnimation.Automations, AgentFeedRow.Automations in feed.rows) {
            replace(com.slopus.happy.ui.automations.AutomationsRoute(connectionId))
        },
        // Each as home's drawer opens it, dimmed where the connection has no such place.
        NewTabGoTo("widgets", stringResource(R.string.widgets_title), stringResource(R.string.new_tab_widgets_description), NewTabAnimation.Widgets, AgentFeedRow.Widgets in feed.rows) {
            replace(com.slopus.happy.ui.widgets.WidgetsRoute(connectionId))
        },
        NewTabGoTo("artifacts", stringResource(R.string.artifacts_title), stringResource(R.string.new_tab_artifacts_description), NewTabAnimation.Artifacts, AgentFeedRow.Artifacts in feed.rows) {
            replace(com.slopus.happy.ui.artifacts.AgentArtifactsRoute(connectionId))
        },
        NewTabGoTo("activity", stringResource(R.string.feed_title), stringResource(R.string.new_tab_activity_description), NewTabAnimation.Activity, feed.rows.any { it is AgentFeedRow.Feed }) {
            replace(com.slopus.happy.ui.feed.AgentFeedRoute(connectionId))
        },
        // The team's own pages, a row of their own under the rest.
        NewTabGoTo("handbook", stringResource(R.string.handbook_title), stringResource(R.string.new_tab_handbook_description), NewTabAnimation.Handbook, AgentFeedRow.Handbook in feed.rows) {
            replace(com.slopus.happy.ui.knowledge.HandbookRoute(connectionId))
        },
        NewTabGoTo("memory", stringResource(R.string.memory_title), stringResource(R.string.new_tab_memory_description), NewTabAnimation.Memory, AgentFeedRow.Memory in feed.rows) {
            replace(com.slopus.happy.ui.knowledge.MemoryRoute(connectionId))
        },
        NewTabGoTo("files", stringResource(R.string.vaults_files_title), stringResource(R.string.new_tab_files_description), NewTabAnimation.Files, AgentFeedRow.Files in feed.rows) {
            replace(com.slopus.happy.ui.vaults.FilesRoute(connectionId))
        },
    )

    val target = if (start == NewTabStart.Dm) dmTarget else channelTarget
    // The words go once the channel or DM they go to exists; the page then opens it in the New Tab's place, where they
    // are sent as its own composer sends them. Pictures wait in its composer with the words, to send from there.
    val handOff: (String, String, List<AttachmentPreview>) -> Unit = { channelId, words, attachments ->
        if (attachments.isNotEmpty() && source != null) {
            source.attachmentDraft(channelId)?.add(context, emptyList(), staged = attachments)
            source.drafts.change(channelId, words)
            replace(ChannelRoute(connectionId, channelId))
        } else {
            replace(ChannelRoute(connectionId, channelId, send = words.takeIf { it.isNotBlank() }))
        }
    }
    val send: suspend (String, List<AttachmentPreview>) -> Boolean = send@{ words, attachments ->
        val to = target ?: return@send false
        if (sending) return@send false
        sending = true
        notice = null
        try {
            when (to) {
                is NewTabTarget.Existing -> handOff(to.channelId, words, attachments)
                is NewTabTarget.NewChannel -> {
                    val mutationId = mutations.getOrPut(to.name) { AgentClient.newId() }
                    val made = source?.create(to.name, "", ChannelVisibility.Public, emptyList(), mutationId) ?: return@send false
                    handOff(made.id, words, attachments)
                }
                is NewTabTarget.Person -> {
                    val dm = source?.openDm(listOf(to.userId)) ?: return@send false
                    handOff(dm.id, words, attachments)
                }
            }
            true
        } catch (e: CancellationException) {
            throw e
        } catch (e: MessagingException) {
            notice = context.messagingRefusalText(e.refusal)
            false
        } catch (e: Exception) {
            android.util.Log.w("NewTab", "Couldn't send: ${e.javaClass.simpleName}")
            notice = context.getString(R.string.messaging_error_failed)
            false
        } finally {
            sending = false
        }
    }

    return NewTabShown(
        start = start,
        onStart = { picked ->
            notice = null
            graph.newTabStart.set(picked)
        },
        messaging = messaging,
        goTo = goTo,
        channels = channels,
        dms = dms,
        target = target,
        onTarget = { picked ->
            notice = null
            if (start == NewTabStart.Dm) dmTarget = picked else channelTarget = picked
        },
        sending = sending,
        notice = notice,
        onSend = send,
    )
}
