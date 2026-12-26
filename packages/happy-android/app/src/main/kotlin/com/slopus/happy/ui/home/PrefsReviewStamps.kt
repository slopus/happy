package com.slopus.happy.ui.home

import android.content.SharedPreferences
import androidx.core.content.edit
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
