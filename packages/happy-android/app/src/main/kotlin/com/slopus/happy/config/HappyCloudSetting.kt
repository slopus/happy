package com.slopus.happy.config

import android.content.SharedPreferences
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Whether the app offers Happy Cloud's ways in (Connect's choice, which the
 * first screen's Start and the account menu's Connect open). It only hides
 * them: an invite link opens the app and its invite whatever it says (the
 * manifest claims the links in every build, and nothing here turns that
 * off), a Cloud flow reached anyway works, and signing out stays. This
 * phone's own, never an account's or a server's; a logout doesn't reset it.
 *
 * Offered when any of these says so (iOS's `HappyCloud.isOffered`): [default], the
 * build's ([com.slopus.happy.connection.HappyCloud.offeredByDefault]);
 * PostHog's `happy-cloud-onboarding` for this install ([remote], from
 * [FeatureFlags], in memory for the launch and off while analytics is); or
 * this phone's override, which ten taps on the first screen turn on
 * ([turnOnFromStart]). Settings' switch, in developer mode, writes that
 * override either way ([set]), and its off wins over the other two and
 * clears what the taps turned on. Nothing is kept until the switch or the
 * taps turn it, so a person who never does gets whatever default the build
 * they run has, update after update. Servers already on the phone keep
 * working either way.
 */
class HappyCloudSetting(private val prefs: SharedPreferences, private val default: Boolean) {
    @Volatile private var override: Boolean? = if (prefs.contains(KEY)) prefs.getBoolean(KEY, default) else null
    @Volatile private var flag = false
    private val state = MutableStateFlow(offered())

    val enabled: StateFlow<Boolean> = state.asStateFlow()

    /** The switch's own change: the one place, with the taps, the override is written. */
    fun set(on: Boolean) {
        if (override == on) return
        prefs.edit().putBoolean(KEY, on).apply()
        override = on
        state.value = offered()
    }

    /** Ten taps on the first screen while Happy Cloud isn't offered: on from now on, until the switch turns it off. */
    fun turnOnFromStart() = set(true)

    /** PostHog's `happy-cloud-onboarding`, as analytics last heard it; false whenever analytics is off. */
    fun remote(on: Boolean) {
        flag = on
        state.value = offered()
    }

    private fun offered(): Boolean = override ?: (default || flag)

    companion object {
        const val PREFS_NAME = "happy-cloud"
        private const val KEY = "offered"
    }
}
