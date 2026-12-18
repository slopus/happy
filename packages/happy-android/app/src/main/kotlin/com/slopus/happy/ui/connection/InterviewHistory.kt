package com.slopus.happy.ui.connection

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.connection.ChatStatus
import com.slopus.happy.onboarding.OnboardingApi
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.Serializable

@Serializable data class InterviewRoute(val connectionId: String)

/** One read with the workspace credential, no account polling, input or setup controls. */
@Composable
internal fun InterviewHistory(client: AgentClient, onBack: () -> Unit) {
    var attempt by remember(client) { mutableIntStateOf(0) }
    val state by produceState(OnboardingChatState(), client, attempt) {
        value = OnboardingChatState()
        value = try {
            OnboardingChatState(items = OnboardingApi.interview(client), status = ChatStatus.Completed)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            OnboardingChatState(status = ChatStatus.Completed, problem = ChatProblem.Read)
        }
    }
    OnboardingChatScreen(state, onRetry = { attempt++ }, onBack = onBack, history = true)
}
