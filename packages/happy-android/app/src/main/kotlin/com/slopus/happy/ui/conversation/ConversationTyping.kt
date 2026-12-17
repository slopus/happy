package com.slopus.happy.ui.conversation

import androidx.compose.runtime.Composable
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import com.slopus.happy.R
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.chat.str
import com.slopus.happy.conversation.ConversationApi
import com.slopus.happy.conversation.TypingBoard
import com.slopus.happy.messaging.ClusterMessaging
import kotlinx.coroutines.CoroutineScope

/** "Ann is typing…", "Ann and Bo are typing…" or "3 people are typing…" for [names]; null for nobody. */
@Composable
fun typingWords(names: List<String>): String? = when (names.size) {
    0 -> null
    1 -> stringResource(R.string.conversation_typing_one, names[0])
    2 -> stringResource(R.string.conversation_typing_two, names[0], names[1])
    else -> pluralStringResource(R.plurals.conversation_typing_many, names.size, names.size)
}

/** An agent conversation's typing, told through [session]'s client and events. */
internal fun agentTyping(session: AgentSession, agentId: String, scope: CoroutineScope) = TypingBoard(
    "/v0/agents/${ConversationApi.escape(agentId)}",
    { method, path, body -> session.client.send(method, path, body) },
    session.events,
    { it.data["agentId"].str == agentId },
    { session.catalog.value.userId },
    scope,
)

/** A channel's or DM's typing, as [agentTyping]. */
internal fun channelTyping(session: AgentSession, channelId: String, scope: CoroutineScope) = TypingBoard(
    ClusterMessaging.channelPath(channelId),
    { method, path, body -> session.client.send(method, path, body) },
    session.events,
    { it.data["channelId"].str == channelId },
    { session.catalog.value.userId },
    scope,
)
