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
 * The welcome PostHog's `mobile-welcome` flag gives this install, shared by
 * first launch and Add. Its last answer is kept in [file], so the same
 * welcome is there at once on every launch and without a network; a new
 * answer replaces it for the next one. The flag off, a variant this build
 * doesn't know, and analytics turned off leave nothing kept.
 */
class WelcomeAssignment private constructor(private val file: AtomicFile?, kept: WelcomeVariant?) {
    @Volatile private var kept = kept
    private val decided = CompletableDeferred<Unit>().apply { if (kept != null) complete(Unit) }

    /**
     * The welcome this process shows, the same from the first time it is
     * read. Null draws the classic one outside the experiment: its arrival
     * carries no `welcome_variant`.
     */
    val variant: WelcomeVariant? by lazy { this.kept }

    /** Nothing is kept and PostHog may still answer: a first launch waits for it ([awaitDecision]). */
    val isWaiting: Boolean get() = !decided.isCompleted

    /** Until PostHog answered or won't, at most [WAIT_MS]; the first launch goes on without it then. */
    suspend fun awaitDecision() {
        withTimeoutOrNull(WAIT_MS) { decided.await() }
        decided.complete(Unit)
    }

    /** This build never asks PostHog. */
    fun notAsked() {
        decided.complete(Unit)
    }

    /** What PostHog said, in the order it came (analytics' lane). */
    fun heard(news: FlagsNews) {
        when (news) {
            // Missing from an answer with errors, it may still be on: what is kept stands.
            is FlagsNews.Answer -> if (news.whole || FeatureFlags.MOBILE_WELCOME in news.on) {
                val name = news.on[FeatureFlags.MOBILE_WELCOME]
                keep(WelcomeVariant.entries.firstOrNull { it.wire == name })
            }
            FlagsNews.Failed -> Unit
            FlagsNews.Off -> keep(null)
        }
        decided.complete(Unit)
    }

    private fun keep(next: WelcomeVariant?) {
        if (next == kept) return
        kept = next
        try {
            if (next == null) file?.delete() else file?.writeText(next.wire)
        } catch (e: IOException) {
            // The next launch asks again, or shows what was kept before.
            Log.w("WelcomeAssignment", "Not kept: ${e.javaClass.simpleName}")
        }
    }

    companion object {
        /** How long a first launch waits for the flag before it goes on without. */
        const val WAIT_MS = 2_000L

        /** What this install was last given, from [noBackupDir]. Read off the UI thread, while building the application graph. */
        fun kept(noBackupDir: File): WelcomeAssignment {
            val file = AtomicFile(File(noBackupDir, "welcome-variant"))
            val saved = try {
                file.readText()
            } catch (_: FileNotFoundException) {
                null
            } catch (_: IOException) {
                null
            }
            return WelcomeAssignment(file, WelcomeVariant.entries.firstOrNull { it.wire == saved })
        }

        /** Always [variant], for tests and fixtures. */
        fun fixed(variant: WelcomeVariant?) = WelcomeAssignment(null, variant).also { it.notAsked() }
    }
}
