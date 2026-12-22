package com.slopus.happy.ui.browser

import android.content.Context
import android.content.Intent
import com.slopus.happy.MainActivity
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

/**
 * Stripe's page in a Custom Tab over the app (adding a card, paying a top-up), as iOS shows it in its own browser
 * over the screen: from the onboarding chat's cards and the gate screens. It closes by itself once it is done
 * (Steve, 2026-12-21), whichever says so first:
 * - Stripe sends the person back to the app (`happy://payments/…`, where `returnTo: mobile` ends): [returned], from
 *   [MainActivity]'s intents; the activity coming up closes the tab above it (singleTask).
 * - The server says so: while the page shows, [open]'s `done` is asked every few seconds (Stripe asked again, the
 *   step read), and once it is, the app comes back over the page ([close]).
 */
object StripePage {
    private val shown = MutableStateFlow(false)
    private var watching: Job? = null

    /** The page is over the app now. */
    val showing: StateFlow<Boolean> get() = shown

    /** How often the server is asked while the page shows. */
    var everyMs = 3_000L

    /** Opens [url] over the app; false where no browser could. [done] is asked while it shows, in [scope]. */
    fun open(context: Context, url: String, dark: Boolean, scope: CoroutineScope, done: suspend () -> Boolean): Boolean {
        if (!tryOpenCustomTab(context, url, dark)) return false
        shown.value = true
        watching?.cancel()
        watching = scope.launch {
            while (shown.value) {
                delay(everyMs)
                if (!shown.value) break
                if (runCatching { done() }.getOrDefault(false)) close(context)
            }
        }
        return true
    }

    /** Done: the app comes back over the page, which closes it. */
    fun close(context: Context) {
        if (!shown.value) return
        shown.value = false
        context.startActivity(Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
    }

    /** Stripe's way back to the app; true where [uri] was it. The app is in front again already. */
    fun returned(uri: String?): Boolean {
        if (uri == null || !uri.startsWith(RETURN, ignoreCase = true)) return false
        shown.value = false
        return true
    }

    /** The app is in front again (closed by hand, or come back): nothing to watch. */
    fun back() {
        shown.value = false
    }

    private const val RETURN = "happy://payments"
}
