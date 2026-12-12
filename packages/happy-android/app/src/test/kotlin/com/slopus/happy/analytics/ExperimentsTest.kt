package com.slopus.happy.analytics

import com.slopus.happy.config.FeatureFlags
import com.slopus.happy.model.settings.LocalSettingsValues
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** An experiment's variant as the app acts on it, and its exposure: once per launch, and only for an answer PostHog gave. */
class ExperimentsTest {
    private val flags = FeatureFlags()
    private var override: ExperimentVariant? = null
    private val told = mutableListOf<AnalyticsEvent>()
    private val experiments = Experiments(flags, override = { override }, record = { told += it })

    @Test
    fun noAnswerIsControlAndTellsNothing() {
        assertFalse(experiments.cloudDesktopFirst())
        flags.set(mapOf("other" to null))
        assertFalse(experiments.cloudDesktopFirst())
        // A variant this build doesn't know is no answer.
        flags.set(mapOf(FeatureFlags.MOBILE_CLOUD_DESKTOP_FIRST to "test-2"))
        assertFalse(experiments.cloudDesktopFirst())
        assertEquals(emptyList<AnalyticsEvent>(), told)
    }

    @Test
    fun testIsTheDesktopFirstScreenToldOncePerLaunch() {
        flags.set(mapOf(FeatureFlags.MOBILE_CLOUD_DESKTOP_FIRST to "test"))
        assertTrue(experiments.cloudDesktopFirst())
        assertTrue(experiments.cloudDesktopFirst())
        assertEquals(listOf(AnalyticsEvent.FeatureFlagCalled(ExperimentFlag.MobileCloudDesktopFirst, ExperimentVariant.Test)), told)
        val sent = told.single()
        assertEquals(
            mapOf("\$feature_flag" to "mobile-cloud-desktop-first", "\$feature_flag_response" to "test"),
            AnalyticsSchema.check(sent.name, sent.properties),
        )
        assertEquals("\$feature_flag_called", sent.name)
    }

    @Test
    fun controlIsToldToo() {
        flags.set(mapOf(FeatureFlags.MOBILE_CLOUD_DESKTOP_FIRST to "control"))
        assertFalse(experiments.cloudDesktopFirst())
        assertEquals(listOf(AnalyticsEvent.FeatureFlagCalled(ExperimentFlag.MobileCloudDesktopFirst, ExperimentVariant.Control)), told)
    }

    /** Only the first answer acted on in a launch is told, as PostHog counts exposures by person anyway. */
    @Test
    fun aLaterAnswerIsActedOnButNotToldAgain() {
        flags.set(mapOf(FeatureFlags.MOBILE_CLOUD_DESKTOP_FIRST to "control"))
        assertFalse(experiments.cloudDesktopFirst())
        flags.set(mapOf(FeatureFlags.MOBILE_CLOUD_DESKTOP_FIRST to "test"))
        assertTrue(experiments.cloudDesktopFirst())
        assertEquals(1, told.size)
    }

    @Test
    fun qasOverrideWinsAndTellsNothing() {
        flags.set(mapOf(FeatureFlags.MOBILE_CLOUD_DESKTOP_FIRST to "control"))
        override = ExperimentVariant.Test
        assertTrue(experiments.cloudDesktopFirst())
        override = ExperimentVariant.Control
        flags.set(mapOf(FeatureFlags.MOBILE_CLOUD_DESKTOP_FIRST to "test"))
        assertFalse(experiments.cloudDesktopFirst())
        assertEquals(emptyList<AnalyticsEvent>(), told)
    }

    @Test
    fun theFlagsKeyIsFeatureFlags() {
        assertEquals(FeatureFlags.MOBILE_CLOUD_DESKTOP_FIRST, ExperimentFlag.MobileCloudDesktopFirst.wire)
    }

    /** Local settings keep the override as control, test or none; anything else is none. */
    @Test
    fun theOverrideIsALocalSetting() {
        fun parse(json: String) = LocalSettingsValues.parse(Json.parseToJsonElement(json)).cloudDesktopFirstOverride
        assertEquals(null, parse("{}"))
        assertEquals("test", parse("""{"cloudDesktopFirstOverride":"test"}"""))
        assertEquals("control", parse("""{"cloudDesktopFirstOverride":"control"}"""))
        assertEquals(null, parse("""{"cloudDesktopFirstOverride":null}"""))
        val kept = LocalSettingsValues(cloudDesktopFirstOverride = "test")
        assertEquals(kept, LocalSettingsValues.parse(kept.toJson()))
        assertEquals(ExperimentVariant.Test, ExperimentVariant.of(kept.cloudDesktopFirstOverride))
    }
}
