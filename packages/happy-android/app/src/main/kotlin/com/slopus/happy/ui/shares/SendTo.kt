package com.slopus.happy.ui.shares

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.Permission
import com.slopus.happy.ui.connection.LocalAgentPictures
import com.slopus.happy.ui.conversation.ConversationRoute
import com.slopus.happy.ui.conversation.openConversation
import com.slopus.happy.ui.messaging.ChannelRoute
import com.slopus.happy.ui.messaging.WorkHolder
import com.slopus.happy.ui.share.compose
import com.slopus.happy.ui.messaging.openChannel
import com.slopus.happy.ui.picker.ChatDestination
import com.slopus.happy.ui.picker.ChatPickerKinds
import com.slopus.happy.ui.picker.ChatPickerScreen
import com.slopus.happy.ui.picker.rememberChatPickerContent
import kotlinx.serialization.Serializable

/** The share sheet's Send to…: one chat of [connectionId] to put [words] (`[Title](link)`) at the end of the draft of. */
@Serializable data class SendToRoute(val connectionId: String, val words: String)

/** Whether [session] has a chat to send a link to: Happy Messaging's, or agents the person's role writes to. */
internal fun canSendTo(session: AgentSession): Boolean =
    session.messaging != null || session.permissions.value.allows(Permission.CONTENT_WRITE)

/**
 * The share sheet's Send to…, a page: the chat picker over the person's channels, direct messages
 * and people, and the bots, tasks, automata and subtasks their role writes to, recent first. The
 * chat tapped opens in the picker's place with the link at the end of its draft (a person's DM is
 * opened, or made, first), the caret after it and the keyboard up. Nothing is sent: the person
 * sends it themselves. Back leaves with nothing changed.
 */
@Composable
internal fun SendToPage(graph: AppGraph, nav: NavHostController, route: SendToRoute) {
    val session = remember(route.connectionId) { graph.agentSessions.session(route.connectionId) }
    if (session == null) {
        androidx.compose.runtime.LaunchedEffect(Unit) { nav.popBackStack() }
        return
    }
    val context = LocalContext.current
    val source = session.messaging
    val permissions by session.permissions.collectAsStateWithLifecycle()
    val agents = permissions.allows(Permission.CONTENT_WRITE)
    val kinds = if (source == null) ChatPickerKinds.Agents else if (agents) ChatPickerKinds.MessagingAndAgents else ChatPickerKinds.Messaging
    val content = rememberChatPickerContent(session, kinds, subtasks = true)
    val work = viewModel(key = "sendTo") { WorkHolder() }.work
    var working by remember { mutableStateOf<ChatDestination?>(null) }
    val notKept = stringResource(R.string.share_not_kept)
    CompositionLocalProvider(LocalAgentPictures provides session.pictures) {
        ChatPickerScreen(
            title = stringResource(R.string.share_title),
            content = content,
            working = working.takeIf { work.busy },
            notice = work.notice,
            onNoticeClosed = { work.notice = null },
            onPick = { destination ->
                working = destination
                work.run(context) {
                    when (destination) {
                        is ChatDestination.Agent -> {
                            if (!session.sharedLinks.append(destination.agentId, route.words)) return@run run { work.notice = notKept }
                            nav.popBackStack()
                            val under = nav.currentBackStackEntry?.takeIf { it.destination.hasRoute<ConversationRoute>() }?.toRoute<ConversationRoute>()
                            if (under?.agentId != destination.agentId) nav.openConversation(route.connectionId, destination.agentId)
                        }
                        is ChatDestination.Channel, is ChatDestination.Person -> {
                            val messaging = source ?: return@run
                            val channelId = if (destination is ChatDestination.Channel) destination.channelId else messaging.openDm(listOf((destination as ChatDestination.Person).userId)).id
                            if (!messaging.drafts.append(channelId, route.words)) return@run run { work.notice = notKept }
                            // Its composer takes the focus as it opens, the caret at the end of the words set.
                            messaging.compose(context, channelId, emptyList())
                            nav.popBackStack()
                            val under = nav.currentBackStackEntry?.takeIf { it.destination.hasRoute<ChannelRoute>() }?.toRoute<ChannelRoute>()
                            if (under?.channelId != channelId) nav.openChannel(route.connectionId, channelId)
                        }
                        // Another account's kind: a server's link stays on its server.
                        is ChatDestination.Session -> Unit
                    }
                }
            },
            onBack = { nav.popBackStack() },
        )
    }
}
