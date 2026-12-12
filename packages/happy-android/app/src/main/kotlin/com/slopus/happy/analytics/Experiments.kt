package com.slopus.happy.analytics

import com.slopus.happy.config.FeatureFlags
import java.util.concurrent.ConcurrentHashMap

/**
 * PostHog experiments as the app acts on them: the variant a multivariate
 * flag answered ([FeatureFlags], in memory, only while analytics is on),
 * and its exposure, `$feature_flag_called`, told the first time in a
 * launch the app acts on that answer. No answer (analytics off, not asked,
 * not answered yet, or a variant this build doesn't know) is control and
 * tells nothing. QA's override ([override], local settings) wins and tells
 * nothing either.
 */
class Experiments(
    private val flags: FeatureFlags,
    private val override: (ExperimentFlag) -> ExperimentVariant?,
    private val record: (AnalyticsEvent) -> Unit = { Analytics.record(it) },
) {
    private val told: MutableSet<ExperimentFlag> = ConcurrentHashMap.newKeySet()

    /** [flag]'s variant, as the app is about to act on it. */
    fun act(flag: ExperimentFlag): ExperimentVariant {
        override(flag)?.let { return it }
        val variant = ExperimentVariant.of(flags.variant(flag.wire)) ?: return ExperimentVariant.Control
        if (told.add(flag)) record(AnalyticsEvent.FeatureFlagCalled(flag, variant))
        return variant
    }

    /**
     * mobile-cloud-desktop-first, as Start continues with Happy Cloud: true
     * shows how to start Happy Cloud on a computer before its sign-in.
     */
    fun cloudDesktopFirst(): Boolean = act(ExperimentFlag.MobileCloudDesktopFirst) == ExperimentVariant.Test
}
