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
 */
@Composable
internal fun rememberShareChats(session: AgentSession): ChatPickerContent {
    val permissions by session.permissions.collectAsStateWithLifecycle()
    val agents = permissions.allows(Permission.CONTENT_WRITE)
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
            val open = nav.currentBackStackEntry?.takeIf { it.destination.hasRoute<ConversationRoute>() }?.toRoute<ConversationRoute>()
            if (open?.agentId != destination.agentId) nav.openConversation(connectionId, destination.agentId)
        }
        is ChatDestination.Channel, is ChatDestination.Person -> {
            val messaging = session.messaging ?: return null
            val channelId = if (destination is ChatDestination.Channel) destination.channelId else messaging.openDm(listOf((destination as ChatDestination.Person).userId)).id
            if (!messaging.drafts.append(channelId, words)) return notKept
            // Its composer takes the focus as it opens, the caret at the end of the words set.
            messaging.compose(context, channelId, emptyList())
            val open = nav.currentBackStackEntry?.takeIf { it.destination.hasRoute<ChannelRoute>() }?.toRoute<ChannelRoute>()
            if (open?.channelId != channelId) nav.openChannel(connectionId, channelId)
        }
        // Another account's kind: a server's link stays on its server.
        is ChatDestination.Session -> Unit
    }
    return null
}
