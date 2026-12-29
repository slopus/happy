package com.slopus.happy.ui.share

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import com.slopus.happy.AppGraph
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.connection.AgentConnection
import com.slopus.happy.messaging.MessagingList
import com.slopus.happy.share.ShareTargets
import com.slopus.happy.ui.picker.ChatDestination
import com.slopus.happy.ui.picker.ChatPickerContent
import com.slopus.happy.ui.picker.ChatPickerKinds
import com.slopus.happy.ui.picker.ChatPickerWords
import com.slopus.happy.ui.picker.chatPickerContent
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Keeps the system's share sheet to the open server's own chats
 * ([ShareTargets]): each one sent to is offered there from then on; every
 * other account's go as soon as it isn't the open one, or its session ends;
 * and one left or archived goes with it.
 */
@OptIn(FlowPreview::class)
@Composable
internal fun ShareTargetsEffect(graph: AppGraph, opened: AgentConnection?) {
    val context = LocalContext.current.applicationContext
    val resources = rememberUpdatedState(LocalResources.current)
    val connectionId = opened?.takeUnless { it.sessionEnded || it.revoked || it.waitlisted }?.id
    LaunchedEffect(connectionId) {
        val targets = ShareTargets(context)
        withContext(Dispatchers.IO) {
            targets.keepOnly { of, _ -> of != null && of == connectionId }
            val session = connectionId?.let(graph.agentSessions::session) ?: return@withContext
            fun chats(): ChatPickerContent {
                val people = session.people.value
                val me = session.catalog.value.userId
                return chatPickerContent(ChatPickerKinds.MessagingAndAgents, session.feed.value, session.messagingList(), null, people, me, ChatPickerWords(resources.value, me, people, agentName = session.chiefOfStaffName.value ?: com.slopus.happy.messaging.HappyAgent.NAME))
            }
            launch {
                merge(session.messaging?.sentTo?.map(ChatDestination::Channel) ?: emptyFlow(), session.sentToAgents.map(ChatDestination::Agent)).collect { sent ->
                    val chat = chats().chats[sent] ?: return@collect
                    val instance = graph.agentConnections.accounts.value.firstOrNull { it.id == connectionId }?.instanceId
                    targets.publish(connectionId, instance, chat, session.pictures)
                }
            }
            combine(session.feed, session.messaging?.list ?: MutableStateFlow(MessagingList(available = false, loaded = true)), ::Pair).debounce(1_000).collect {
                if (targets.published().isEmpty()) return@collect
                val now = chats()
                if (!now.settled) return@collect
                val here = now.chats.keys.mapTo(HashSet()) { ShareTargets.idOf(connectionId, it) }
                targets.keepOnly { of, id -> of == connectionId && id in here }
            }
        }
    }
}

private fun AgentSession.messagingList(): MessagingList = messaging?.list?.value ?: MessagingList(available = false, loaded = true)
