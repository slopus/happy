package com.slopus.happy

import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.analytics.FlagsNews
import com.slopus.happy.analytics.WelcomeVariant
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith

/** The welcome PostHog's `mobile-welcome` gives: kept across launches, one per launch, and none without an answer. */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(AndroidJUnit4::class)
class WelcomeAssignmentTest {
    @get:Rule val files = TemporaryFolder()

    private fun on(variant: String?) = FlagsNews.Answer(mapOf("mobile-welcome" to variant))

    @Test fun everyVariantIsKeptForTheNextLaunch() {
        for (variant in WelcomeVariant.entries) {
            val install = files.newFolder()
            val first = WelcomeAssignment.kept(install)
            assertTrue(first.isWaiting)
            first.heard(on(variant.wire))
            assertFalse(first.isWaiting)
            assertEquals(variant, first.variant)
            assertEquals(variant.wire, install.listFiles()!!.single().readText())
            val next = WelcomeAssignment.kept(install)
            assertFalse("a kept welcome needs no answer", next.isWaiting)
            assertEquals(variant, next.variant)
        }
    }

    @Test fun aNewAnswerIsTheNextLaunchs() {
        val install = files.newFolder()
        WelcomeAssignment.kept(install).heard(on("account-first-then-computer"))
        val shown = WelcomeAssignment.kept(install)
        assertEquals(WelcomeVariant.AccountFirstThenComputer, shown.variant)
        shown.heard(on("computer-first"))
        assertEquals("never changes under the person", WelcomeVariant.AccountFirstThenComputer, shown.variant)
        assertEquals(WelcomeVariant.ComputerFirst, WelcomeAssignment.kept(install).variant)
    }

    @Test fun offUnknownAndOptedOutKeepNothing() {
        for (news in listOf(FlagsNews.Answer(emptyMap()), on(null), on("a_later_builds"), FlagsNews.Off)) {
            val install = files.newFolder()
            WelcomeAssignment.kept(install).heard(on("account-first-then-computer"))
            WelcomeAssignment.kept(install).heard(news)
            assertNull("$news", WelcomeAssignment.kept(install).variant)
        }
    }

    @Test fun aFailureOrAnAnswerWithoutItKeepsTheLast() {
        for (news in listOf(FlagsNews.Failed, FlagsNews.Answer(emptyMap(), whole = false))) {
            val install = files.newFolder()
            WelcomeAssignment.kept(install).heard(on("account-first-then-computer"))
            WelcomeAssignment.kept(install).heard(news)
            assertEquals("$news", WelcomeVariant.AccountFirstThenComputer, WelcomeAssignment.kept(install).variant)
        }
    }

    @Test fun aFirstLaunchWaitsForAnAnswerAndNoLongerThanTheLimit() = runTest {
        val answered = WelcomeAssignment.kept(files.newFolder())
        val waiting = launch { answered.awaitDecision() }
        runCurrent()
        assertTrue(waiting.isActive)
        answered.heard(on("computer-first"))
        waiting.join()
        assertEquals(0, currentTime)
        assertEquals(WelcomeVariant.ComputerFirst, answered.variant)

        val silent = WelcomeAssignment.kept(files.newFolder())
        silent.awaitDecision()
        assertEquals(WelcomeAssignment.WAIT_MS, currentTime)
        assertNull(silent.variant)
        silent.awaitDecision()
        assertEquals("waited for once", WelcomeAssignment.WAIT_MS, currentTime)

        WelcomeAssignment.kept(files.newFolder()).run { notAsked(); awaitDecision() }
        assertEquals("a build that asks nothing", WelcomeAssignment.WAIT_MS, currentTime)
    }
}
