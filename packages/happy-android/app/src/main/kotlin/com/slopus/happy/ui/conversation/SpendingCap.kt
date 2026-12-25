package com.slopus.happy.ui.conversation

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.agent.ClusterPayments
import com.slopus.happy.agent.PaymentsSource
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.FailureReason
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.conflate
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.onSubscription
import kotlinx.serialization.json.JsonObject

/** The newest turn that failed for want of Happy credits and wasn't tried again, by its message; null with none. */
internal fun spentFailure(rows: List<ConversationRow>): String? =
    rows.filterIsInstance<ConversationRow.Failure>().filter { it.reason == FailureReason.CreditsSpent && !it.resolved }.maxByOrNull { it.createdAt }?.messageId

/**
 * Whether the team's monthly spending cap has nothing left, read from its
 * account since [failure]: the server fails a turn alike for no credit and
 * for the cap. Asked while [failure] waits and its page is in front, and
 * again as payments change. False with no [failure] (or for a reader who
 * can't see the account), and until the server has answered.
 */
@Composable
internal fun rememberCapReached(client: AgentClient, events: SharedFlow<AgentEvent>, failure: String?): Boolean {
    // Each failure starts unread: what the account had before it says nothing about now.
    var reached by remember(client, failure) { mutableStateOf(false) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    if (failure != null) LaunchedEffect(client, events, failure, lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            // The first read once subscribed, so a change between the two is read too.
            events.onSubscription { emit(AgentEvent(null, PaymentsSource.EVENT, JsonObject(emptyMap()))) }
                .filter { it.type == PaymentsSource.EVENT || it.type == AgentEvent.HELLO }
                .conflate()
                .collect {
                    try {
                        reached = ClusterPayments(client).account().capReached
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        // Refused, it can't be told any more; out of reach, it is as last read.
                        if (e is AgentApiException && (e.status == 401 || e.status == 403)) reached = false
                    }
                }
        }
    }
    return reached
}
