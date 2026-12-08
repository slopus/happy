package com.slopus.happy.analytics

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.lifecycle.viewmodel.compose.LocalViewModelStoreOwner
import androidx.navigation.NavBackStackEntry

/**
 * `onboarding_step_viewed` for this page while it shows [step] (null: none
 * of the getting-in steps, or not yet, such as Your servers still loading),
 * once per arrival ([OnboardingSteps]). [surface] and [account] are read as
 * each arrival is told; [account] null is the one on screen.
 */
@Composable
fun OnboardingStepShown(step: OnboardingStep?, surface: () -> OnboardingSurface, account: (() -> AnalyticsAccount)? = null) {
    val entry = LocalViewModelStoreOwner.current as? NavBackStackEntry ?: return
    val currentSurface by rememberUpdatedState(surface)
    val currentAccount by rememberUpdatedState(account)
    LaunchedEffect(entry.id, step) {
        OnboardingSteps.page(entry.id, step?.let { OnboardingSteps.Shown(it, { currentSurface() }, { currentAccount?.invoke() }) })
    }
}

/**
 * The getting-in step on screen, as `onboarding_step_viewed` tells it:
 * once as a step becomes the top of the screen. A page is its back stack
 * entry, told of by [ScreenViewsEffect]'s listener as it comes to the top
 * ([top]) and by the page itself as its step changes ([page]): so a
 * re-render, a rotation (entries keep their ids) or a return from the
 * background tells nothing, while another page over it and back, or the
 * page going from one step to another and back, is a new arrival. The
 * scanner and the link prompt opened from Start or Add are no pages: they
 * tell `pair` as they open ([pairOpened]), and the page under them is
 * arrived at again only when they close with nothing read ([pairClosed]);
 * what a code opens tells its own. Kept only while analytics is on, and
 * forgotten as it goes off.
 */
internal object OnboardingSteps {
    class Shown(val step: OnboardingStep, val surface: () -> OnboardingSurface, val account: () -> AnalyticsAccount?)

    /** Each page's step as it shows now, by its entry's id; a page with none isn't here. */
    private val pages = HashMap<String, Shown>()

    /** The stack's top page, by its entry's id. */
    private var top: String? = null

    /** The arrival last told: a page's id, or the pair step's, with its step. Null once another page is on top. */
    private var told: Pair<String, OnboardingStep>? = null

    /** The pair step opened over [top], and how many times one was: each its own arrival. */
    private var pairing = false
    private var pairs = 0

    /** Analytics went off: every page and arrival is forgotten. */
    @Synchronized
    fun forget() {
        pages.clear()
        top = null
        told = null
        pairing = false
    }

    /** [entry] is the stack's top now; [live], every entry still on it. */
    @Synchronized
    fun top(entry: String, live: Set<String>) {
        if (Analytics.generation() == null) return forget()
        pages.keys.retainAll(live)
        if (entry == top) return
        top = entry
        told = null
        pairing = false
        pages[entry]?.let { arrive(entry, it) }
    }

    /** [entry]'s page shows [shown] now. */
    @Synchronized
    fun page(entry: String, shown: Shown?) {
        if (Analytics.generation() == null) return forget()
        if (shown == null) {
            pages.remove(entry)
            return
        }
        pages[entry] = shown
        if (entry == top && !pairing) arrive(entry, shown)
    }

    /** The scanner or the link prompt opened from Start or Add, over the top page. */
    @Synchronized
    fun pairOpened(surface: OnboardingSurface) {
        if (Analytics.generation() == null) return forget()
        pairing = true
        pairs++
        arrive("pair-$pairs", Shown(OnboardingStep.Pair, { surface }, { null }))
    }

    /** The scanner or the link prompt closed with nothing read: the page under it is arrived at again. */
    @Synchronized
    fun pairClosed() {
        if (!pairing) return
        pairing = false
        val entry = top ?: return
        pages[entry]?.let { arrive(entry, it) }
    }

    private fun arrive(key: String, shown: Shown) {
        if (told == key to shown.step) return
        told = key to shown.step
        Analytics.record(AnalyticsEvent.OnboardingStepViewed(shown.step, shown.surface()), shown.account())
    }
}
