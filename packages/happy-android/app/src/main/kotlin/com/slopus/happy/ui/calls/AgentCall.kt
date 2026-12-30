package com.slopus.happy.ui.calls

import android.widget.Toast
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import androidx.navigation.NavController
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.calls.AgentCallFocus
import com.slopus.happy.calls.CallAgent
import com.slopus.happy.calls.CallsStore
import com.slopus.happy.sidebar.SidebarOp
import com.slopus.happy.ui.call.rememberMicrophonePermission
import com.slopus.happy.ui.components.Toast
import com.slopus.happy.ui.conversation.ConversationRoute
import com.slopus.happy.ui.conversation.shownConversation
import com.slopus.happy.ui.messaging.ChannelCallActions
import com.slopus.happy.ui.messaging.HappyCallPanel
import com.slopus.happy.ui.messaging.callRefusalWords
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

private fun AgentSession.callSpace() = sidebarLayout.state.value.takeIf { it.loaded && sidebarLayoutAvailable.value }
    ?.space?.id?.takeUnless { it.startsWith(SidebarOp.LOCAL) }

/** Observe the visible page on this connection only. Leaving the foreground suspends reporting without clearing focus. */
@Composable
internal fun AgentCallFocusEffect(graph: AppGraph, nav: NavController, connectionId: String?) {
    val session = connectionId?.let(graph.agentSessions::session) ?: return
    val store = session.calls ?: return
    val callId by remember(store) {
        store.snapshot.map { it.active?.takeIf { active -> active.agent != null }?.callId }.distinctUntilChanged()
    }.collectAsStateWithLifecycle(initialValue = null)
    val id = callId ?: return
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(nav, store, id, lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            try {
                combine(nav.currentBackStackEntryFlow, session.sidebarLayout.state, session.sidebarLayoutAvailable, graph.isForeground) { entry, _, _, front ->
                    if (!front || graph.openAgentId.value != connectionId || !session.client.clientTools) return@combine null
                    val agent = if (entry.destination.hasRoute<ConversationRoute>()) {
                        val route = entry.toRoute<ConversationRoute>()
                        if (route.connectionId != connectionId) return@combine null
                        val chat = entry.shownConversation()
                        val target = route.agentId ?: chat?.agentId
                        target?.takeUnless { chat?.state?.value?.created == false || session.catalog.value.isDraft(it) }
                    } else null
                    AgentCallFocus(agent, session.callSpace())
                }.distinctUntilChanged().collect { store.viewChanged(id, it) }
            } finally {
                store.viewChanged(id, null)
            }
        }
    }
}

/** Home calls the member's Happy. Inside an existing conversation the button calls that agent. */
@Composable
internal fun rememberAgentCall(graph: AppGraph, session: AgentSession, agent: CallAgent): (() -> Unit)? {
    val store = session.calls ?: return null
    val enabled by remember(store) {
        store.snapshot.map { it.agentsOffered && it.active == null }.distinctUntilChanged()
    }.collectAsStateWithLifecycle(initialValue = store.snapshot.value.let { it.agentsOffered && it.active == null })
    if (!enabled) return null
    return rememberAgentCallAction(store, agent, busy = { graph.callSystem.ongoing.value != null || graph.calls.state.value.isLive }) {
        session.callSpace()
    }
}

/** The start belongs to the account once permission is granted, including while the initiating screen goes away. */
@Composable
internal fun rememberAgentCallAction(store: CallsStore, agent: CallAgent, busy: () -> Boolean, space: () -> String?): () -> Unit {
    val context = LocalContext.current
    val permission = rememberMicrophonePermission()
    val scope = rememberCoroutineScope()
    return remember(store, agent, permission, busy, space) {
        {
            scope.launch {
                when {
                    busy() -> Toast.makeText(context, R.string.call_busy, Toast.LENGTH_SHORT).show()
                    !permission.request().granted -> Toast.makeText(context, R.string.call_microphone, Toast.LENGTH_LONG).show()
                    !busy() -> store.placeAgentCall(agent, space())
                }
            }
            Unit
        }
    }
}

/** A direct call stays above the current page as the person moves around. It has no channel page. */
@Composable
internal fun AgentCallFrame(store: CallsStore?, content: @Composable () -> Unit) {
    val shown = store?.let { calls ->
        remember(calls) {
            calls.snapshot.map { it.active?.takeIf { active -> active.agent != null } to it.agentFailure }.distinctUntilChanged()
        }.collectAsStateWithLifecycle(initialValue = null).value
    }
    val active = shown?.first
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            if (store != null && active != null) {
                val permission = rememberMicrophonePermission()
                val scope = rememberCoroutineScope()
                val actions = remember(store, permission) {
                    ChannelCallActions(
                        onLeave = store::leave, onMuted = store::muted, onSpeaker = store::speaker,
                        onMicrophoneRetry = { scope.launch { if (permission.request().granted) store.microphoneRetry() } },
                    )
                }
                HappyCallPanel(active, active.call, emptyMap(), isDm = false, busyElsewhere = false, actions, Modifier.statusBarsPadding())
            }
            Box(Modifier.weight(1f).then(if (active != null) Modifier.consumeWindowInsets(WindowInsets.statusBars) else Modifier)) {
                content()
            }
        }
        if (store != null) shown?.second?.let { failure -> Toast(callRefusalWords(failure), store::agentFailureDismiss) }
    }
}
