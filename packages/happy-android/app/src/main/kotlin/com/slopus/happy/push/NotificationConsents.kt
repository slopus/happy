package com.slopus.happy.push

import android.content.Context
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
import com.slopus.happy.analytics.PermissionSurface
import com.slopus.happy.model.settings.PushPermissionStatus
import com.slopus.happy.onboarding.NotificationConsent
import com.slopus.happy.onboarding.OnboardingApi
import kotlinx.coroutines.CancellationException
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

    /** Some server this phone is signed in to has the person's consent. */
    val any: StateFlow<Set<String>> get() = granted

    fun take(connectionId: String, consent: NotificationConsent?) {
        if (consent == null) return
        granted.update { if (consent == NotificationConsent.Granted) it + connectionId else it - connectionId }
    }
}

/** Transcript ids are local to one connection. Remember a reply only after the server took it. */
internal class NotificationReplies {
    private val sent = mutableMapOf<String, String>()

    suspend fun deliver(
        connection: String,
        consented: () -> Boolean,
        status: () -> PushPermissionStatus,
        awaiting: suspend () -> Pair<String, String>?,
        answer: suspend (String, Boolean) -> Unit,
    ) {
        // A lost response may already have advanced this chat. Read again before every retry.
        repeat(4) { attempt ->
            if (!consented()) return
            try {
                val (item, step) = awaiting() ?: return
                if (step != "notifications" || sent[connection] == item || !consented()) return
                val installed = when (status()) {
                    PushPermissionStatus.Granted -> true
                    PushPermissionStatus.Denied -> false
                    else -> return
                }
                answer(item, installed)
                sent[connection] = item
                return
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // Still eligible on the next resume even if this burst runs out.
                if (attempt < 3) delay(1_000L shl attempt)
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
                    answer = { item, installed -> OnboardingApi.answerStep(client, item, "notifications", installed) },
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
