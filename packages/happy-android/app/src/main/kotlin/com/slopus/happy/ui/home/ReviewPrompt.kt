package com.slopus.happy.ui.home

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.widget.Toast
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.edit
import androidx.core.net.toUri
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.OpenAccount
import com.slopus.happy.R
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
import com.slopus.happy.ui.gates.PLAY_STORE
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.first
import java.time.LocalDate
import java.util.concurrent.TimeUnit

/** Bounded local history. Keep the old stamps so an upgrade never re-prompts a past respondent. */
class PrefsReviewStamps(private val prefs: SharedPreferences) {
    var declinedAt: Long?
        get() = prefs.getLong(DECLINED, 0).takeIf { it > 0 }
        set(value) = prefs.edit { if (value == null) remove(DECLINED) else putLong(DECLINED, value) }

    /** On the UI thread, once per return. Account-specific progress, device-wide quiet period. */
    internal fun eligible(account: String, id: String, today: Long, now: Long): Boolean {
        if (prefs.contains(OPENED)) return false
        val last = maxOf(declinedAt ?: 0, prefs.getLong(SHOWN, 0))
        if (last > 0 && now - last < TimeUnit.DAYS.toMillis(90)) return false
        val sessions = "sessions:$account"
        val day = "day:$account"
        val seen = prefs.getStringSet(sessions, emptySet()).orEmpty()
        val firstDay = prefs.getLong(day, today)
        val next = if (seen.size < 3) seen + id else seen
        if (seen != next) prefs.edit { putStringSet(sessions, next); putLong(day, firstDay) }
        return next.size >= 3 && today > firstDay
    }

    internal fun shown() = prefs.edit { putLong(SHOWN, System.currentTimeMillis()) }
    internal fun opened() = prefs.edit { putLong(OPENED, System.currentTimeMillis()) }

    companion object {
        const val PREFS_NAME = "review"
        private const val OPENED = "review_store_last_shown"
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

private fun listing() = Intent(Intent.ACTION_VIEW, PLAY_STORE.toUri()).setPackage("com.android.vending")

/** A button always opens the listing. Play's quota-limited in-app sheet cannot guarantee a visible response. */
internal fun openPlayListing(context: Context): Boolean {
    for (intent in listOf(listing(), listing().setPackage(null))) {
        try {
            context.startActivity(intent)
            return true
        } catch (_: ActivityNotFoundException) {
            // Play was disabled after the dialog appeared. Try the browser.
        } catch (_: SecurityException) {
            // Managed profiles may block the Play activity.
        }
    }
    return false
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
    val context = LocalContext.current
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val overlays = LocalOverlays.current
    var visible by rememberSaveable(account.key) { mutableStateOf(false) }
    val stamps = remember(context) {
        PrefsReviewStamps(context.getSharedPreferences(PrefsReviewStamps.PREFS_NAME, Context.MODE_PRIVATE))
    }
    LaunchedEffect(nav, account) {
        nav.onReviewReturn(onLeaveHome = { visible = false }, visit = { it.visit(graph, account) }) { id ->
            if (graph.openAccount.value != account || lifecycle.currentState != Lifecycle.State.RESUMED ||
                overlays?.isEmpty == false || graph.calls.state.value != CallState.Idle ||
                (account is OpenAccount.Happy && graph.settings.settings.value.reviewPromptAnswered) ||
                (account is OpenAccount.Agent && graph.agentSessions.running(account.id)?.onboarding?.flow?.value?.covered == true)
            ) return@onReviewReturn
            if (stamps.eligible(account.key, id, LocalDate.now().toEpochDay(), System.currentTimeMillis()) &&
                listing().resolveActivity(context.packageManager) != null
            ) {
                stamps.shown()
                visible = true
            }
        }
    }
    if (visible) ReviewDialog(
        onDismiss = { visible = false },
        onRate = {
            visible = false
            if (openPlayListing(context)) {
                stamps.opened()
                if (account is OpenAccount.Happy) graph.settings.change { it.copy(reviewPromptAnswered = true) }
            } else Toast.makeText(context, R.string.browser_problem_unsupported_title, Toast.LENGTH_SHORT).show()
        },
    )
}
