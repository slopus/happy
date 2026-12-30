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
import java.io.File

/** The first screen PostHog's `mobile-onboarding` gives a new install: decided once and kept, and never for anybody else. */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(AndroidJUnit4::class)
class WelcomeAssignmentTest {
    @get:Rule val files = TemporaryFolder()

    private fun on(variant: String?) = FlagsNews.Answer(mapOf("mobile-onboarding" to variant))
    private fun first(install: File) = WelcomeAssignment.kept(install, isNewInstall = true)
    private fun next(install: File) = WelcomeAssignment.kept(install, isNewInstall = false)

    @Test fun eachVariantIsDecidedOnceAndKeptForGood() = runTest {
        for (variant in listOf(WelcomeVariant.ComputerFirst, WelcomeVariant.LoginFirst)) {
            val install = files.newFolder()
            val first = first(install)
            assertTrue(first.isWaiting)
            first.heard(on(variant.wire))
            first.awaitDecision()
            assertFalse(first.isWaiting)
            assertEquals(variant, first.variant)
            assertEquals(variant, first.firstScreen)
            // A later answer, in this launch or the next, changes nothing.
            val other = on(WelcomeVariant.entries.first { it != variant }.wire)
            first.heard(other)
            assertEquals(variant, first.variant)
            for (launch in listOf(next(install), first(install))) {
                assertFalse("a kept one needs no answer", launch.isWaiting)
                launch.heard(other)
                launch.awaitDecision()
                launch.settle()
                assertEquals(variant, launch.variant)
            }
        }
    }

    /** None of these is in the experiment, and none is asked again. */
    @Test fun offUnknownFailedAndOptedOutAreComputerFirstForGoodOutsideIt() = runTest {
        for (news in listOf(FlagsNews.Answer(emptyMap()), on(null), on("a_later_builds"), on("toggle"), on("account-first-then-computer"), FlagsNews.Failed, FlagsNews.Off)) {
            val install = files.newFolder()
            first(install).run {
                heard(news)
                awaitDecision()
                assertNull("$news", variant)
                assertEquals("$news", WelcomeVariant.ComputerFirst, firstScreen)
            }
            next(install).run {
                heard(on("login-first"))
                awaitDecision()
                assertNull("$news", variant)
                assertEquals("$news", WelcomeVariant.ComputerFirst, firstScreen)
            }
        }
    }

    @Test fun anAnswerWithoutItThatWasNotWholeWaitsForTheNext() = runTest {
        val first = first(files.newFolder())
        first.heard(FlagsNews.Answer(emptyMap(), whole = false))
        first.heard(on("login-first"))
        first.awaitDecision()
        assertEquals(WelcomeVariant.LoginFirst, first.variant)
    }

    @Test fun aFirstLaunchWaitsForAnAnswerAndNoLongerThanTheLimit() = runTest {
        val answered = first(files.newFolder())
        val waiting = launch { answered.awaitDecision() }
        runCurrent()
        assertTrue(waiting.isActive)
        answered.heard(on("computer-first"))
        waiting.join()
        assertEquals(0, currentTime)
        assertEquals(WelcomeVariant.ComputerFirst, answered.variant)

        val install = files.newFolder()
        val silent = first(install)
        silent.awaitDecision()
        assertEquals(2_000, currentTime)
        assertNull(silent.variant)
        // Late: what the person has seen stays theirs.
        silent.heard(on("login-first"))
        silent.awaitDecision()
        assertEquals("waited for once", 2_000, currentTime)
        assertEquals(WelcomeVariant.ComputerFirst, silent.firstScreen)
        assertNull(next(install).variant)

        first(files.newFolder()).run { notAsked(); awaitDecision(); assertNull(variant) }
        assertEquals("a build that asks nothing", 2_000, currentTime)
    }

    @Test fun anInstallThatIsNotNewIsNeverAskedFor() = runTest {
        val install = files.newFolder()
        next(install).run {
            assertFalse(isWaiting)
            heard(on("login-first"))
            awaitDecision()
            assertNull(variant)
            assertEquals(WelcomeVariant.ComputerFirst, firstScreen)
        }
        assertNull(next(install).variant)
    }

    /** Somebody signed in already: no first screen is what comes, and a sign-out later is no first launch. */
    @Test fun settledWithNoAnswerItIsOutsideForGood() = runTest {
        val install = files.newFolder()
        first(install).run {
            settle()
            heard(on("login-first"))
            awaitDecision()
            assertNull(variant)
        }
        assertNull(first(install).variant)
    }

    /** `mobile-welcome`'s kept answer isn't this flag's, whatever it says. */
    @Test fun theOldFlagsAnswerCountsForNothing() = runTest {
        val install = files.newFolder()
        val old = File(install, "welcome-variant").apply { writeText("login-first") }
        assertNull(next(install).variant)
        assertFalse(old.exists())
        old.writeText("login-first")
        first(install).run {
            assertTrue(isWaiting)
            heard(on("computer-first"))
            awaitDecision()
            assertEquals(WelcomeVariant.ComputerFirst, variant)
        }
    }

    @Test fun theTestSwitchKeepsItsChoice() {
        val install = files.newFolder()
        val launch = next(install)
        launch.choose(WelcomeVariant.LoginFirst)
        assertEquals(WelcomeVariant.LoginFirst, launch.firstScreen)
        assertEquals(WelcomeVariant.LoginFirst, next(install).firstScreen)
        launch.choose(WelcomeVariant.ComputerFirst)
        assertEquals(WelcomeVariant.ComputerFirst, next(install).firstScreen)
    }
}
