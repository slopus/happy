package com.slopus.happy.config

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * PostHog's feature flags for this install, as analytics last heard them
 * (`Analytics.start`'s `flags`): held in memory for the launch, none until
 * asked, and none whenever analytics is off. Nothing here asks PostHog;
 * without the analytics module every flag reads as off.
 */
class FeatureFlags {
    private val state = MutableStateFlow<Map<String, String?>>(emptyMap())

    /** The flags on, each with its variant: null for a boolean flag. */
    val on: StateFlow<Map<String, String?>> = state.asStateFlow()

    fun set(flags: Map<String, String?>) {
        state.value = flags
    }

    /** [key]'s variant, as last heard; null when it is off, boolean, or not answered. */
    fun variant(key: String): String? = state.value[key]

    companion object {
        /** Where older builds kept each account's answer; deleted at start. */
        const val RETIRED_PREFS_NAME = "feature-flags"

        /** The Happy CLI home's migration card (ui/migration). */
        const val DIRECT_CONNECTION_MIGRATION_NOTE = "direct-connection-migration-note"

        /** Happy Cloud from Start: control goes to its sign-in, test first to how to start it on a computer (ui/start). */
        const val MOBILE_CLOUD_DESKTOP_FIRST = "mobile-cloud-desktop-first"
    }
}
