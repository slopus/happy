package com.slopus.happy.ui.conversation

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.slopus.happy.R
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.TaskAccess
import com.slopus.happy.agent.botName
import com.slopus.happy.agent.string
import com.slopus.happy.conversation.Conversation
import com.slopus.happy.messaging.MessageAgent
import com.slopus.happy.ui.chat.CopyMenuAction
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.shares.LocalShareSheet
import com.slopus.happy.ui.shares.Shareable
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

/**
 * What a forward will say of agent [agentId], as far as this phone knows until the server does: a
 * bot's name, or an automaton's everyone sees; of a task or a subtask only whom it acts for.
 */
internal fun AgentSession.writer(agentId: String): MessageAgent {
    val catalog = catalog.value
    val name = feed.value.botName(agentId)
        ?: shares.state.value.listed?.firstOrNull { it.agentId == agentId }?.takeUnless { it.restricted }?.name?.takeIf { it.isNotBlank() }
    val owner = TaskAccess.of(catalog, agentId)?.taskId?.let(catalog.tasks::get)?.string("ownerUserId") ?: catalog.userId.orEmpty()
    return MessageAgent(null, owner, name)
}

/**
 * "Forward" for a message of [conversation], by its ID: the share sheet, whose chat chosen opens
 * with the message over its composer. Null for one that can't be forwarded
 * ([com.slopus.happy.conversation.ConversationState.forwardable]) and where the server forwards no
 * agent's message (`capabilities.agentMessageForwards`).
 */
@Composable
internal fun forwardMessageAction(session: AgentSession, conversation: Conversation, messageId: String, nameOf: (String) -> String, scope: CoroutineScope): CopyMenuAction? {
    val features = LocalConversationFeatures.current
    val sheet = LocalShareSheet.current
    if (!features.agentMessageForwards || sheet == null || session.messaging == null) return null
    // Only its own answer: a row is not drawn again for every change of the conversation.
    val offered by remember(conversation, messageId) { conversation.state.map { messageId in it.forwardable }.distinctUntilChanged() }
        .collectAsStateWithLifecycle(messageId in conversation.state.value.forwardable)
    if (!offered) return null
    return CopyMenuAction(stringResource(R.string.messaging_forward), Ionicon.ArrowRedoOutline, ConversationScreenTags.MENU_FORWARD) {
        scope.launch {
            conversation.forward(messageId, nameOf, session::writer)?.let { sheet.open(Shareable.forward(it, linked = features.messageWindow)) }
        }
    }
}
