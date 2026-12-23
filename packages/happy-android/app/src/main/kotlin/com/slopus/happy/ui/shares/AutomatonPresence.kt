package com.slopus.happy.ui.shares

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import com.slopus.happy.R
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.shares.ShareItem
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.connection.BarIconButton
import com.slopus.happy.viewers.ViewerTarget

/**
 * An automaton's side of its conversation's bar, after the viewers slot: while the conversation of an
 * automaton the reader sees ([com.slopus.happy.shares.SharesStore.State.automatonOf]) is on screen,
 * the viewers stream names the automaton beside the conversation, and a new share of it stops being
 * new; Share… where the reader may share it. Nothing on any other conversation, or where the server
 * has no shares.
 */
@Composable
fun AutomatonBarActions(session: AgentSession, agentId: String) {
    val available by session.sharesAvailable.collectAsStateWithLifecycle()
    if (!available) return
    val state by session.shares.state.collectAsStateWithLifecycle()
    val automaton = state.automatonOf(agentId) ?: return
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(session, automaton.id, lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) { session.viewers.view(ViewerTarget.automaton(automaton.id)) }
    }
    LaunchedEffect(session, automaton.id) { session.shares.seen(ShareItem.Automaton(automaton.id)) }
    if (!automaton.canShare) return
    val launcher = rememberShareLauncher(session)
    BarIconButton(Ionicon.ShareOutline, stringResource(R.string.shares_share), { launcher.open(ShareTarget(ShareItem.Automaton(automaton.id), automaton.name, com.slopus.happy.agent.HappyLink.Reference(com.slopus.happy.agent.HappyReferenceKind.Agent, agentId))) })
}
