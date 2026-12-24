package com.slopus.happy.config

import android.content.Context
import android.content.SharedPreferences
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Appearance › Message sound: whether a message from a person (a channel,
 * a DM) is heard ([com.slopus.happy.messaging.HumanSound]), in the app and
 * on its notification. Kept on this phone for every connection; on unless
 * turned off.
 */
class MessageSoundSetting(private val prefs: SharedPreferences) {
    private val state = MutableStateFlow(prefs.getBoolean(KEY, true))

    val enabled: StateFlow<Boolean> = state.asStateFlow()

    fun set(on: Boolean) {
        if (on == state.value) return
        prefs.edit().putBoolean(KEY, on).apply()
        state.value = on
    }

    companion object {
        const val PREFS_NAME = "messaging-sound"
        private const val KEY = "message-sound"

        /** As last set, for whoever has no graph (a push shown while the app isn't running). */
        fun isOn(context: Context): Boolean = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).getBoolean(KEY, true)
    }
}
