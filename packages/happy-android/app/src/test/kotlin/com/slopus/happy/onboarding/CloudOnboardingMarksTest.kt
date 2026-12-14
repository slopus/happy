package com.slopus.happy.onboarding

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith

/** Setup desktop app's offer as the phone keeps it: once per server, until answered, and across launches. */
@RunWith(AndroidJUnit4::class)
class CloudOnboardingMarksTest {
    private val prefs = ApplicationProvider.getApplicationContext<Context>().getSharedPreferences("marks-test", Context.MODE_PRIVATE)
    private val acme = "https://acme.happy-clusters.com"

    @Test fun anOfferWaitsUntilAnsweredAndALaunchStillHasIt() {
        val marks = CloudOnboardingMarks(prefs)
        marks.offerDesktop(acme)
        assertEquals(setOf(acme), marks.desktopOffers.value)
        // Closed on it: the next launch offers it again.
        assertEquals(setOf(acme), CloudOnboardingMarks(prefs).desktopOffers.value)
    }

    @Test fun skippedOrSignedInItIsNeverOfferedAgain() {
        val marks = CloudOnboardingMarks(prefs)
        marks.offerDesktop(acme)
        marks.desktopSettled(acme)
        assertEquals(emptySet<String>(), marks.desktopOffers.value)
        marks.offerDesktop(acme)
        assertEquals(emptySet<String>(), marks.desktopOffers.value)
        assertEquals(emptySet<String>(), CloudOnboardingMarks(prefs).desktopOffers.value)
    }

    /** A phone a computer signed in settles the server before its walk ends: nothing is offered then. */
    @Test fun settledBeforeTheWalkEndsNothingIsOffered() {
        val marks = CloudOnboardingMarks(prefs)
        marks.desktopSettled(acme)
        marks.offerDesktop(acme)
        assertEquals(emptySet<String>(), marks.desktopOffers.value)
    }
}
