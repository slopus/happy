package com.slopus.happy

import android.util.AtomicFile
import android.util.Log
import androidx.core.util.readText
import androidx.core.util.writeText
import com.slopus.happy.analytics.FlagsNews
import com.slopus.happy.analytics.WelcomeVariant
import com.slopus.happy.config.FeatureFlags
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeoutOrNull
import java.io.File
import java.io.FileNotFoundException
import java.io.IOException

/**
 * The first screen PostHog's `mobile-onboarding` flag gives this install,
 * decided once and kept on the phone for good (iOS's WelcomeAssignment).
 *
 * Only a new install is asked for. No answer in time, an opt-out and a
 * variant this build doesn't know are decided too, as outside the
 * experiment, so a later answer never changes what somebody has already
 * seen. Outside it the first screen is [WelcomeVariant.ComputerFirst] and
 * its arrival carries no `welcome_variant`.
 */
class WelcomeAssignment private constructor(
    private val file: AtomicFile?,
    kept: String?,
    /** Nothing of an earlier launch was on the phone as this one started. */
    private val isNewInstall: Boolean,
) {
    @Volatile private var kept = kept
    private val answer = CompletableDeferred<WelcomeVariant?>()

    /** The variant this install is in; null outside the experiment. */
    val variant: WelcomeVariant? get() = known(kept)

    /** The first screen this install shows. */
    val firstScreen: WelcomeVariant get() = variant ?: WelcomeVariant.ComputerFirst

    /** A new install whose first screen is still to be decided. */
    val isWaiting: Boolean get() = isNewInstall && kept == null

    /** The first screen is about to show: decided by PostHog's answer, waited for [WAIT_MS] at most. */
    suspend fun awaitDecision() {
        if (isWaiting) settle(withTimeoutOrNull(WAIT_MS) { answer.await() })
    }

    /** Decided for good, outside the experiment without an [answer]: also where somebody is signed in already, and a first screen isn't what comes. */
    fun settle(answer: WelcomeVariant? = null) {
        if (isWaiting) keep(answer?.wire ?: OUTSIDE)
    }

    /** This build never asks PostHog. */
    fun notAsked() {
        answer.complete(null)
    }

    /** What PostHog said, in the order it came (analytics' lane). Only the first launch, waiting, listens. */
    fun heard(news: FlagsNews) {
        when (news) {
            // Missing from an answer with errors, it may still be on: a later answer in time may say.
            is FlagsNews.Answer -> if (news.whole || FeatureFlags.MOBILE_ONBOARDING in news.on) answer.complete(known(news.on[FeatureFlags.MOBILE_ONBOARDING]))
            FlagsNews.Failed, FlagsNews.Off -> answer.complete(null)
        }
    }

    /** The debug and preview builds' switch ([com.slopus.happy.ui.start.FirstScreenTest]). */
    fun choose(variant: WelcomeVariant) = keep(variant.wire)

    private fun keep(next: String) {
        kept = next
        try {
            file?.writeText(next)
        } catch (e: IOException) {
            // Decided for this launch; the next one, no longer a new install, is outside the experiment.
            Log.w("WelcomeAssignment", "Not kept: ${e.javaClass.simpleName}")
        }
    }

    companion object {
        /** How long a first launch waits for the flag before it goes on without. */
        const val WAIT_MS = 2_000L
        private const val OUTSIDE = "none"

        private fun known(name: String?) = listOf(WelcomeVariant.ComputerFirst, WelcomeVariant.LoginFirst).firstOrNull { it.wire == name }

        /** What this install was given, from [noBackupDir]. Read off the UI thread, while building the application graph. */
        fun kept(noBackupDir: File, isNewInstall: Boolean): WelcomeAssignment {
            // `mobile-welcome`'s answer, which the flag before this one gave.
            File(noBackupDir, "welcome-variant").delete()
            val file = AtomicFile(File(noBackupDir, "mobile-onboarding"))
            val saved = try {
                file.readText()
            } catch (_: FileNotFoundException) {
                null
            } catch (_: IOException) {
                null
            }
            return WelcomeAssignment(file, saved, isNewInstall)
        }

        /** Always [variant], for tests and fixtures; null is outside the experiment. */
        fun fixed(variant: WelcomeVariant?) = WelcomeAssignment(null, variant?.wire ?: OUTSIDE, isNewInstall = false)
    }
}
