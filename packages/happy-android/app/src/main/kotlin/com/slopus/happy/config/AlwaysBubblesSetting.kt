package com.slopus.happy.config

import android.content.SharedPreferences
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * An agent connection's Appearance › Always use bubbles (iOS's
 * `LocalSettings.alwaysBubbles`): a Happy Agent chat is drawn as a channel
 * is, the agent's words in another person's bubble and its tool calls in
 * quieter ones, over the channels' wallpaper
 * ([com.slopus.happy.ui.conversation.AgentBubbles]). Kept on this phone for
 * every connection, so a logout doesn't reset it; on unless turned off.
 */
class AlwaysBubblesSetting(private val prefs: SharedPreferences) {
    private val state = MutableStateFlow(prefs.getBoolean(KEY, true))

    val enabled: StateFlow<Boolean> = state.asStateFlow()

    fun set(on: Boolean) {
        if (on == state.value) return
        prefs.edit().putBoolean(KEY, on).apply()
        state.value = on
    }

    companion object {
        const val PREFS_NAME = "transcript"
        private const val KEY = "always-bubbles"
    }
}
