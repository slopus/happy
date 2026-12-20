package com.slopus.happy.config

import android.content.SharedPreferences
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/** What the New Tab page starts: a thread, a channel's message or a DM's. */
enum class NewTabStart { Thread, Channel, Dm }

/**
 * The New Tab page's last pick of Thread, Channel or DM, picked again the
 * next time it opens. Kept on this phone for every connection; Thread
 * until one is picked.
 */
class NewTabStartSetting(private val prefs: SharedPreferences) {
    private val state = MutableStateFlow(read(prefs.getString(KEY, null)))

    val start: StateFlow<NewTabStart> = state.asStateFlow()

    fun set(start: NewTabStart) {
        if (start == state.value) return
        prefs.edit().putString(KEY, start.name).apply()
        state.value = start
    }

    companion object {
        const val PREFS_NAME = "new-tab"
        private const val KEY = "start"

        internal fun read(saved: String?): NewTabStart = NewTabStart.entries.firstOrNull { it.name == saved } ?: NewTabStart.Thread
    }
}
