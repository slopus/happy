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
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import com.slopus.happy.calls.VoicePlugin
import com.slopus.happy.calls.CallRefusal
import com.slopus.happy.calls.voiceMember
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.HappyAlert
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

/** Local connections keep the original hosted route. On Cloud it requires an explicit member preference. */
@Composable
internal fun rememberAgentCall(graph: AppGraph, session: AgentSession, agent: CallAgent, legacy: (() -> Unit)? = null): (() -> Unit)? {
    if (!session.client.cloud) return legacy
    val accounts by graph.agentConnections.accounts.collectAsStateWithLifecycle()
    val member = accounts.firstOrNull { it.id == session.connectionId }?.voiceMember() ?: return null
    val overrides by graph.voicePreferences.legacy.collectAsStateWithLifecycle()
    return rememberCloudAgentCall(session.calls, agent, member in overrides, legacy,
        busy = { graph.callSystem.ongoing.value != null || graph.calls.state.value.isLive },
        refresh = session::freshVoiceOffer, current = { useLegacy ->
            graph.openAgentId.value == session.connectionId && session.connection?.voiceMember() == member &&
                (member in graph.voicePreferences.legacy.value) == useLegacy && graph.isForeground.value
        }) { session.callSpace() }
}

/** Cloud never falls through to the hosted action just because an offer is missing. */
@Composable
internal fun rememberCloudAgentCall(
    store: CallsStore?,
    agent: CallAgent,
    legacyEnabled: Boolean,
    legacy: (() -> Unit)?,
    busy: () -> Boolean,
    refresh: suspend () -> VoicePlugin?,
    current: (Boolean) -> Boolean,
    space: () -> String?,
): (() -> Unit)? {
    if (legacyEnabled) return legacy?.let { start -> { if (current(true)) start() } }
    if (store == null) return null
    val quote by remember(store) {
        store.snapshot.map { snapshot -> snapshot.voice.offer.takeIf { snapshot.active == null } }.distinctUntilChanged()
    }.collectAsStateWithLifecycle(initialValue = null)
    val offer = quote ?: return null
    return rememberAgentCallAction(store, agent, offer, busy, refresh, current = { current(false) }, space = space)
}

@Composable
internal fun VoiceConfirmation(offer: VoicePlugin, onConfirm: () -> Unit, onDismiss: () -> Unit) {
    HappyAlert(Alert(
        title = stringResource(R.string.calls_voice_confirm),
        message = offer.name + "\n\n" + stringResource(R.string.calls_voice_rate, offer.price(LocalConfiguration.current.locales[0])),
        buttons = listOf(AlertButton(stringResource(R.string.common_cancel)), AlertButton(stringResource(R.string.calls_start), onClick = onConfirm)),
    ), onDismiss)
}

/** Keep permission and the fresh quote check bound to this screen. Only the confirmed POST belongs to the account. */
@Composable
internal fun rememberAgentCallAction(
    store: CallsStore,
    agent: CallAgent,
    offer: VoicePlugin,
    busy: () -> Boolean,
    refresh: suspend () -> VoicePlugin?,
    current: () -> Boolean = { true },
    space: () -> String?,
): () -> Unit {
    val context = LocalContext.current
    val permission = rememberMicrophonePermission()
    val scope = rememberCoroutineScope()
    var confirming by remember(store, agent.id, offer) { mutableStateOf(false) }
    var checking by remember(store, agent.id) { mutableStateOf(false) }
    if (confirming) VoiceConfirmation(offer, onConfirm = {
        confirming = false
        if (!checking) {
            checking = true
            scope.launch {
                try {
                    when {
                        busy() -> Toast.makeText(context, R.string.call_busy, Toast.LENGTH_SHORT).show()
                        !current() -> Unit
                        !permission.request().granted -> Toast.makeText(context, R.string.call_microphone, Toast.LENGTH_LONG).show()
                        else -> {
                            val fresh = refresh()
                            when {
                                !current() || busy() -> Unit
                                fresh == null -> store.voiceFailure(CallRefusal.VoiceDisabled)
                                fresh != offer -> store.voiceFailure(CallRefusal.VoiceChanged)
                                else -> store.placeAgentCall(agent, space(), offer)
                            }
                        }
                    }
                } finally {
                    checking = false
                }
            }
        }
    }, onDismiss = { confirming = false })
    return remember(store, agent.id, offer) { { if (!checking) confirming = true } }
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
