package com.slopus.happy

import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.analytics.WelcomeVariant
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class WelcomeAssignmentTest {
    @get:Rule val files = TemporaryFolder()

    @Test fun bothDrawsPersistOnlyTheirVariantAndNeverDrawAgainOnRelaunch() {
        for (variant in WelcomeVariant.entries) {
            val installation = files.newFolder()
            assertEquals(variant, welcomeAssignment(installation) { variant == WelcomeVariant.QrFirst })
            assertEquals(variant.wire, installation.listFiles()!!.single().readText())
            assertEquals(variant, welcomeAssignment(installation) { error("Redrew an existing assignment") })
        }
    }
}
