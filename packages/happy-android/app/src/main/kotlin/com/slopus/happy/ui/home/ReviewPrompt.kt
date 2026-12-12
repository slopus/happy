package com.slopus.happy.ui.home

import android.app.Activity
import android.content.SharedPreferences
import android.content.pm.PackageManager
import androidx.activity.compose.LocalActivity
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.core.content.edit
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.google.android.play.core.review.ReviewManager
import com.google.android.play.core.review.ReviewManagerFactory
import com.slopus.happy.AppGraph
import com.slopus.happy.OpenAccount
import com.slopus.happy.call.CallState
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.model.Session
import com.slopus.happy.model.SessionState
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.chat.SHOWN_CHAT
import com.slopus.happy.ui.chat.SessionRoute
import com.slopus.happy.ui.components.LocalOverlays
import com.slopus.happy.ui.conversation.shownConversation
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.first
import java.util.concurrent.TimeUnit

/** Bounded local history. Keep the old stamps so an upgrade never re-prompts a past respondent. */
class PrefsReviewStamps(private val prefs: SharedPreferences, private val clock: () -> Long = System::currentTimeMillis) {
    init {
        // Remove the retired per-account list of conversation IDs and first-visit dates.
        val obsolete = prefs.all.keys.filter { it.startsWith("sessions:") || it.startsWith("day:") }
        if (obsolete.isNotEmpty()) prefs.edit { obsolete.forEach { remove(it) } }
    }

    var declinedAt: Long?
        get() = prefs.getLong(DECLINED, 0).takeIf { it > 0 }
        set(value) = prefs.edit { if (value == null) remove(DECLINED) else putLong(DECLINED, value) }

    /** A new user send, once when queued. Chat retries and incoming history never get here. */
    @Synchronized
    internal fun messageSent() {
        if (prefs.contains(LEGACY_OPENED) || coolingDown(clock())) return
        val count = prefs.getInt(SENDS, 0)
        if (count < THRESHOLD) prefs.edit { putInt(SENDS, count + 1) }
    }

    internal fun eligible(now: Long): Boolean {
        return !prefs.contains(LEGACY_OPENED) && prefs.getInt(SENDS, 0) >= THRESHOLD && !coolingDown(now)
    }

    private fun coolingDown(now: Long): Boolean {
        val last = maxOf(declinedAt ?: 0, prefs.getLong(SHOWN, 0))
        return last > 0L && now - last < TimeUnit.DAYS.toMillis(90)
    }

    @Synchronized
    internal fun shown() = prefs.edit {
        putLong(SHOWN, clock())
        remove(SENDS)
    }

    companion object {
        const val PREFS_NAME = "review"
        private const val SENDS = "review_user_sends"
        private const val THRESHOLD = 5
        private const val LEGACY_OPENED = "review_store_last_shown"
        private const val DECLINED = "review_declined_at"
        private const val SHOWN = "review_boba_shown"
    }
}

internal fun ConversationState.finishedForReview(): Boolean {
    if (!loaded || working || question != null || error != null || unsettledSends || stopping || draft.isNotBlank()) return false
    val end = rows.lastOrNull { it is ConversationRow.TurnEnd || it is ConversationRow.User }
    return end is ConversationRow.TurnEnd && end.reason == "completed"
}

internal fun Session.finishedForReview() = state == SessionState.Waiting && lastMessageSentAt != null && seq > 0 && draft.isNullOrBlank()

/** Capture the displayed chat while its entry still has a holder, then read its latest state at exit. */
private fun NavBackStackEntry.visit(graph: AppGraph, account: OpenAccount): (() -> String?)? {
    if (account is OpenAccount.Agent) {
        val conversation = shownConversation() ?: return null
        return { conversation.agentId.takeIf { conversation.state.value.finishedForReview() } }
    }
    if (account is OpenAccount.Happy && destination.hasRoute<SessionRoute>()) {
        val id = toRoute<SessionRoute>().id
        val shown = savedStateHandle.getStateFlow<String?>(SHOWN_CHAT, null)
        return { HomeServices.of(graph).session(shown.value ?: id)?.takeIf { it.finishedForReview() }?.id }
    }
    return null
}

private fun Activity.playEnabled(): Boolean = try {
    packageManager.getApplicationInfo("com.android.vending", 0).enabled
} catch (_: PackageManager.NameNotFoundException) {
    false
}

/** Play may suppress a review. Neither completion nor failure tells us whether anyone rated. */
internal fun requestPlayReview(
    activity: Activity,
    manager: ReviewManager,
    stillOnHome: () -> Boolean,
) {
    manager.requestReviewFlow().addOnSuccessListener(activity) { info ->
        if (!activity.isFinishing && !activity.isDestroyed && stillOnHome()) {
            manager.launchReviewFlow(activity, info)
        }
    }
}

/** A page must finish entering before we take its holder, and Home must settle before a prompt. */
internal suspend fun NavHostController.onReviewReturn(
    onLeaveHome: () -> Unit,
    visit: (NavBackStackEntry) -> (() -> String?)?,
    onHome: (String) -> Unit,
) {
    var leaving: (() -> String?)? = null
    currentBackStackEntryFlow.collectLatest { entry ->
        val previous = leaving
        leaving = null
        if (!entry.destination.hasRoute<HomeRoute>()) {
            onLeaveHome()
            entry.lifecycle.currentStateFlow.first { it == Lifecycle.State.RESUMED }
            leaving = visit(entry)
            return@collectLatest
        }
        val id = previous?.invoke() ?: return@collectLatest
        entry.lifecycle.currentStateFlow.first { it == Lifecycle.State.RESUMED }
        onHome(id)
    }
}

/** Only on a chat → home transition. A retained home or a tablet sidebar is never a trigger. */
@Composable
internal fun ReviewOnReturn(graph: AppGraph, nav: NavHostController, account: OpenAccount) {
    if (account == OpenAccount.None) return
    val activity = LocalActivity.current ?: return
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val overlays = LocalOverlays.current
    var visible by rememberSaveable(account.key) { mutableStateOf(false) }
    val stamps = graph.reviewStamps
    fun ready() = graph.openAccount.value == account && lifecycle.currentState == Lifecycle.State.RESUMED &&
        overlays?.isEmpty != false && graph.calls.state.value == CallState.Idle &&
        (account !is OpenAccount.Happy || !graph.settings.settings.value.reviewPromptAnswered) &&
        (account !is OpenAccount.Agent || graph.agentSessions.running(account.id)?.onboarding?.flow?.value?.covered != true)
    LaunchedEffect(nav, account) {
        nav.onReviewReturn(onLeaveHome = { visible = false }, visit = { it.visit(graph, account) }) {
            if (ready() && stamps.eligible(System.currentTimeMillis()) && activity.playEnabled()) {
                stamps.shown()
                visible = true
            }
        }
    }
    // Start only after the dialog has left composition. Never restore a pending Yes across rotation.
    var acceptedHome by remember(account.key) { mutableStateOf<NavBackStackEntry?>(null) }
    if (visible) ReviewDialog(
        onDismiss = { visible = false },
        onRate = {
            if (visible) {
                visible = false
                acceptedHome = nav.currentBackStackEntry
            }
        },
    )
    acceptedHome?.let { home ->
        LaunchedEffect(home) {
            acceptedHome = null
            fun stillOnHome() = nav.currentBackStackEntry === home && home.destination.hasRoute<HomeRoute>() &&
                home.lifecycle.currentState == Lifecycle.State.RESUMED && ready()
            if (stillOnHome()) requestPlayReview(activity, ReviewManagerFactory.create(activity), ::stillOnHome)
        }
    }
}
