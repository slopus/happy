package com.slopus.happy.ui.shares

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.R
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.Permission
import com.slopus.happy.messaging.MessagingSource
import com.slopus.happy.messaging.PendingForward
import com.slopus.happy.ui.conversation.ConversationRoute
import com.slopus.happy.ui.conversation.openConversation
import com.slopus.happy.ui.messaging.ChannelRoute
import com.slopus.happy.ui.messaging.openChannel
import com.slopus.happy.ui.picker.ChatDestination
import com.slopus.happy.ui.picker.ChatPickerContent
import com.slopus.happy.ui.picker.ChatPickerKinds
import com.slopus.happy.ui.picker.rememberChatPickerContent
import com.slopus.happy.ui.share.compose

/** Whether [session] has a chat to send a link to: Happy Messaging's, or agents the person's role writes to. */
internal fun canSendTo(session: AgentSession): Boolean =
    session.messaging != null || session.permissions.value.allows(Permission.CONTENT_WRITE)

/**
 * The chats the share sheet offers on [session], the one place they come from, whatever Share
 * opened it: the person's channels, direct messages and people, and the bots, tasks, automata and
 * subtasks their role writes to, recent first. What opens the sheet says only what it shares.
 * With [forwards], agents only where the server forwards to them (`capabilities.agentForwards`).
 */
@Composable
internal fun rememberShareChats(session: AgentSession, forwards: Boolean = false): ChatPickerContent {
    val permissions by session.permissions.collectAsStateWithLifecycle()
    val features by session.client.conversationFeatures.collectAsStateWithLifecycle()
    val agents = permissions.allows(Permission.CONTENT_WRITE) && (!forwards || features.agentForwards)
    val kinds = if (session.messaging == null) ChatPickerKinds.Agents else if (agents) ChatPickerKinds.MessagingAndAgents else ChatPickerKinds.Messaging
    return rememberChatPickerContent(session, kinds, subtasks = true)
}

/**
 * The chat picked in the share sheet, opened in the stack with [words] (`[Title](link)`) at the end
 * of its draft (a person's DM is opened, or made, first), the caret after it and the keyboard up.
 * Nothing is sent: the person sends it themselves. Null when done, else what to say.
 */
internal suspend fun sendLinkTo(
    context: Context,
    session: AgentSession,
    nav: NavHostController,
    connectionId: String,
    words: String,
    destination: ChatDestination,
): String? {
    val notKept = context.getString(R.string.share_not_kept)
    when (destination) {
        is ChatDestination.Agent -> {
            if (!session.sharedLinks.append(destination.agentId, words)) return notKept
            nav.showAgent(connectionId, destination.agentId)
        }
        is ChatDestination.Channel, is ChatDestination.Person -> {
            val messaging = session.messaging ?: return null
            val channelId = messaging.channelOf(destination)
            if (!messaging.drafts.append(channelId, words)) return notKept
            // Its composer takes the focus as it opens, the caret at the end of the words set.
            messaging.compose(context, channelId, emptyList())
            nav.showChannel(connectionId, channelId)
        }
        // Another account's kind: a server's link stays on its server.
        is ChatDestination.Session -> Unit
    }
    return null
}

/**
 * The chat picked for [forward], opened in the stack with the message over its composer, which
 * takes the focus, its draft as it was; the chat on top already, the one the message is in among
 * them, just gets it. Nothing is sent.
 */
internal suspend fun forwardTo(session: AgentSession, nav: NavHostController, connectionId: String, forward: PendingForward, destination: ChatDestination) {
    val messaging = session.messaging ?: return
    when (destination) {
        is ChatDestination.Agent -> {
            messaging.attachForward(MessagingSource.agentDraft(destination.agentId), forward)
            nav.showAgent(connectionId, destination.agentId)
        }
        is ChatDestination.Channel, is ChatDestination.Person -> {
            val channelId = messaging.channelOf(destination)
            messaging.attachForward(channelId, forward)
            nav.showChannel(connectionId, channelId)
        }
        // Another account's kind: a forward stays on its own server.
        is ChatDestination.Session -> Unit
    }
}

/** The channel picked, or the DM of the person picked, found or made. */
private suspend fun MessagingSource.channelOf(destination: ChatDestination): String =
    if (destination is ChatDestination.Channel) destination.channelId else openDm(listOf((destination as ChatDestination.Person).userId)).id

private fun NavHostController.showAgent(connectionId: String, agentId: String) {
    val open = currentBackStackEntry?.takeIf { it.destination.hasRoute<ConversationRoute>() }?.toRoute<ConversationRoute>()
    if (open?.agentId != agentId) openConversation(connectionId, agentId)
}

private fun NavHostController.showChannel(connectionId: String, channelId: String) {
    val open = currentBackStackEntry?.takeIf { it.destination.hasRoute<ChannelRoute>() }?.toRoute<ChannelRoute>()
    if (open?.channelId != channelId) openChannel(connectionId, channelId)
}
