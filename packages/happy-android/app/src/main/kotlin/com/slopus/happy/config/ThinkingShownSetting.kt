package com.slopus.happy.config

import android.content.SharedPreferences
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * An agent connection's Appearance › Show thinking (iOS's `thinkingShown`):
 * a Happy Agent chat draws the agent's thinking as a "Thinking" line over
 * its words, always open. Kept on this phone for every connection; off
 * unless turned on, so a chat holds no thinking rows at all.
 */
class ThinkingShownSetting(private val prefs: SharedPreferences) {
    private val state = MutableStateFlow(prefs.getBoolean(KEY, false))

    val enabled: StateFlow<Boolean> = state.asStateFlow()

    fun set(on: Boolean) {
        if (on == state.value) return
        prefs.edit().putBoolean(KEY, on).apply()
        state.value = on
    }

    companion object {
        const val PREFS_NAME = "transcript"
        private const val KEY = "thinking-shown"
    }
}
