package com.slopus.happy.push

import android.content.Context
import android.os.SystemClock
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import com.slopus.happy.AppGraph
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.analytics.PermissionSurface
import com.slopus.happy.connection.AgentConnectionException
import com.slopus.happy.model.settings.PushPermissionStatus
import com.slopus.happy.onboarding.NotificationConsent
import com.slopus.happy.onboarding.OnboardingApi
import com.slopus.happy.ui.connection.StepAnsweredHere
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update

/**
 * The Happy Cloud servers whose person consented to notifications ([NotificationConsent]), by connection, as this
 * phone last heard: from a server's onboarding, its consent event, or the chat's card tapped here. Consent is the
 * server's and shared by every device of the person's; this phone follows it, it never decides it.
 */
class NotificationConsents {
    private val granted = MutableStateFlow(emptySet<String>())

    // A new card can appear while the app stays resumed with consent already granted.
    internal val cards = MutableStateFlow(emptyMap<String, String>())

    /** The notifications cards this phone answered as Android decided, by connection: the last one of each. */
    internal val answered = MutableStateFlow(emptyMap<String, StepAnsweredHere>())

    /** Some server this phone is signed in to has the person's consent. */
    val any: StateFlow<Set<String>> get() = granted

    fun take(connectionId: String, consent: NotificationConsent?) {
        if (consent == null) return
        granted.update { if (consent == NotificationConsent.Granted) it + connectionId else it - connectionId }
    }
}

/** Transcript ids are local to one connection. Remember a reply only after the server took it. */
internal class NotificationReplies {
    private val sent = mutableSetOf<Pair<String, String>>()
    private val sending = mutableSetOf<Pair<String, String>>()

    suspend fun deliver(
        connection: String,
        consented: () -> Boolean,
        status: () -> PushPermissionStatus,
        awaiting: suspend () -> Pair<String, String>?,
        answer: suspend (String, Boolean) -> Unit,
    ) {
        val decision = status()
        val installed = when (decision) {
            PushPermissionStatus.Granted -> true
            PushPermissionStatus.Denied -> false
            else -> return
        }
        var target: String? = null
        var backoff = 1_000L
        // repeatOnLifecycle cancels this loop on pause. Always re-read before retrying a lost response.
        while (consented() && status() == decision) {
            try {
                val (item, step) = awaiting() ?: return
                if (step != "notifications" || target != null && target != item) return
                target = item
                currentCoroutineContext().ensureActive()
                if (!consented() || status() != decision) return
                val key = connection to item
                if (key in sent || !sending.add(key)) return
                try {
                    answer(item, installed)
                    sent += key
                } finally {
                    sending -= key
                }
                return
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val transient = when (e) {
                    is AgentApiException -> e.status == 408 || e.status == 429 || e.status in 500..599
                    is AgentConnectionException -> e.reason == AgentConnectionException.Reason.Unavailable
                    else -> e is java.io.IOException
                }
                if (!transient) return
                delay(backoff)
                backoff = (backoff * 2).coerceAtMost(30_000L)
            }
        }
    }
}

/**
 * The one way this phone asks Android for notifications on a Happy Cloud server: the person consented there (on any
 * of their devices, the chat's card included) and the app is showing, with the system never asked. It asks once,
 * as the app starts or comes back to the front, or at once when consent comes while it shows, so on a phone the
 * prompt follows a tap on the card and the person stays where they were. A yes registers; a registration completes
 * nothing (Steve, 2026-12-21). Nothing asks from a card's tap itself. Once Android has decided, the phone answers each
 * consenting server's chat where the agent waits on its notifications card, offered here or on a computer: allowed is
 * the step done, denied skipped.
 */
@Composable
fun NotificationConsentPromptEffect(graph: AppGraph) {
    val context: Context = LocalContext.current
    val consented by graph.notificationConsents.any.collectAsStateWithLifecycle()
    val services = remember(context) { PushServices.get(context) }
    val permission = rememberNotificationPermission(PermissionSurface.Onboarding)
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val replies = remember(graph) { NotificationReplies() }
    // When each card's answer was first given: a retry is the same answer.
    val gave = remember(graph) { HashMap<Pair<String, String>, Long>() }
    val cards by graph.notificationConsents.cards.collectAsStateWithLifecycle()
    LaunchedEffect(consented, cards, permission, lifecycle) {
        if (consented.isEmpty()) return@LaunchedEffect
        // Resumed: again once the system's prompt is gone, with its answer.
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            val status = permission.info().status
            if (status != PushPermissionStatus.Granted && status != PushPermissionStatus.Denied) return@repeatOnLifecycle
            for (connectionId in consented) launch {
                val client = graph.agentSessions.session(connectionId)?.client ?: return@launch
                replies.deliver(
                    connectionId,
                    consented = { connectionId in graph.notificationConsents.any.value },
                    status = { permission.info().status },
                    awaiting = { OnboardingApi.awaitedStep(client) },
                    answer = { item, installed ->
                        val at = gave.getOrPut(connectionId to item) { SystemClock.elapsedRealtime() }
                        OnboardingApi.answerStep(client, item, "notifications", installed)
                        graph.notificationConsents.answered.update { it + (connectionId to StepAnsweredHere(item, installed, at)) }
                    },
                )
            }
        }
    }
    PushPermissionPromptEffect(
        asks = consented.isNotEmpty(),
        supported = { services.fcm.supported },
        permission = permission,
        onGranted = graph.cloudPush::refresh,
    )
}
