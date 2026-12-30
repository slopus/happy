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
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.calls.CallAgent
import com.slopus.happy.calls.CallsStore
import com.slopus.happy.sidebar.SidebarOp
import com.slopus.happy.ui.call.rememberMicrophonePermission
import com.slopus.happy.ui.components.Toast
import com.slopus.happy.ui.messaging.ChannelCallActions
import com.slopus.happy.ui.messaging.HappyCallPanel
import com.slopus.happy.ui.messaging.callRefusalWords
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

/** Home calls the member's Happy. Inside an existing conversation the button calls that agent. */
@Composable
internal fun rememberAgentCall(graph: AppGraph, session: AgentSession, agent: CallAgent): (() -> Unit)? {
    val store = session.calls ?: return null
    val enabled by remember(store) {
        store.snapshot.map { it.agentsOffered && it.active == null }.distinctUntilChanged()
    }.collectAsStateWithLifecycle(initialValue = store.snapshot.value.let { it.agentsOffered && it.active == null })
    if (!enabled) return null
    return rememberAgentCallAction(store, agent, busy = { graph.callSystem.ongoing.value != null || graph.calls.state.value.isLive }) {
        session.sidebarLayout.state.value.takeIf { it.loaded && session.sidebarLayoutAvailable.value }
            ?.space?.id?.takeUnless { it.startsWith(SidebarOp.LOCAL) }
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
