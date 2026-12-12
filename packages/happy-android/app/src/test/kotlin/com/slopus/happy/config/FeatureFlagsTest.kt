package com.slopus.happy.config

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The flags analytics heard for this install: none until told, and held in memory only. */
class FeatureFlagsTest {
    @Test
    fun everyFlagIsOffUntilAnalyticsSaysAndOffAgainWhenItGoesOff() {
        val flags = FeatureFlags()
        assertEquals(emptyMap<String, String?>(), flags.on.value)
        flags.set(mapOf(FeatureFlags.DIRECT_CONNECTION_MIGRATION_NOTE to null))
        assertEquals(mapOf("direct-connection-migration-note" to null), flags.on.value)
        flags.set(emptyMap())
        assertEquals(emptyMap<String, String?>(), flags.on.value)
        assertEquals(emptyMap<String, String?>(), FeatureFlags().on.value)
    }

    /** A multivariate flag is on in every variant: its variant is the answer, kept as heard. */
    @Test
    fun aFlagsVariantIsKept() {
        val flags = FeatureFlags()
        assertNull(flags.variant(FeatureFlags.MOBILE_CLOUD_DESKTOP_FIRST))
        flags.set(mapOf(FeatureFlags.MOBILE_CLOUD_DESKTOP_FIRST to "control", FeatureFlags.DIRECT_CONNECTION_MIGRATION_NOTE to null))
        assertEquals("control", flags.variant(FeatureFlags.MOBILE_CLOUD_DESKTOP_FIRST))
        assertNull(flags.variant(FeatureFlags.DIRECT_CONNECTION_MIGRATION_NOTE))
        flags.set(emptyMap())
        assertNull(flags.variant(FeatureFlags.MOBILE_CLOUD_DESKTOP_FIRST))
    }

    @Test
    fun theKeysArePostHogs() {
        assertEquals("direct-connection-migration-note", FeatureFlags.DIRECT_CONNECTION_MIGRATION_NOTE)
        assertEquals("mobile-cloud-desktop-first", FeatureFlags.MOBILE_CLOUD_DESKTOP_FIRST)
    }
}
