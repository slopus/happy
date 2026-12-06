package com.slopus.happy.config

import android.content.SharedPreferences
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * An agent connection's Appearance › Highlight unread subtasks: a
 * subtask's row on home wears the unread dot as a task's does. Kept on
 * this phone for every connection; off unless turned on, so only tasks
 * and bots stand out.
 */
class SubtasksHighlightedSetting(private val prefs: SharedPreferences) {
    private val state = MutableStateFlow(prefs.getBoolean(KEY, false))

    val enabled: StateFlow<Boolean> = state.asStateFlow()

    fun set(on: Boolean) {
        if (on == state.value) return
        prefs.edit().putBoolean(KEY, on).apply()
        state.value = on
    }

    companion object {
        const val PREFS_NAME = "home-rows"
        private const val KEY = "subtasks-highlighted"
    }
}
