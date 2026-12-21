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

    /** Some server this phone is signed in to has the person's consent. */
    val any: StateFlow<Set<String>> get() = granted

    fun take(connectionId: String, consent: NotificationConsent?) {
        if (consent == null) return
        granted.update { if (consent == NotificationConsent.Granted) it + connectionId else it - connectionId }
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
    val answered = remember { HashSet<String>() }
    LaunchedEffect(consented, permission, lifecycle) {
        if (consented.isEmpty()) return@LaunchedEffect
        // Resumed: again once the system's prompt is gone, with its answer.
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            val status = permission.info().status
            if (status != PushPermissionStatus.Granted && status != PushPermissionStatus.Denied) return@repeatOnLifecycle
            for (connectionId in consented) {
                val client = graph.agentSessions.session(connectionId)?.client ?: continue
                runCatching {
                    val (item, step) = OnboardingApi.awaitedStep(client) ?: return@runCatching
                    if (step != "notifications" || !answered.add(item)) return@runCatching
                    OnboardingApi.answerStep(client, item, step, installed = status == PushPermissionStatus.Granted)
                }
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
