package com.slopus.happy.analytics

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.currentStateAsState
import androidx.lifecycle.viewmodel.compose.LocalViewModelStoreOwner
import androidx.navigation.NavBackStackEntry

/**
 * `onboarding_step_viewed` for this page while it shows [step] (null: none
 * of the getting-in steps, or not yet, such as Your servers still loading),
 * once per arrival ([OnboardingSteps]). Told only while the page is resumed,
 * so a page coming back on top tells the step it shows then, not the one it
 * showed as it was covered. [surface] and [account] are read as each arrival
 * is told; [account] null is the one on screen.
 */
@Composable
fun OnboardingStepShown(
    step: OnboardingStep?,
    surface: () -> OnboardingSurface,
    account: (() -> AnalyticsAccount)? = null,
    avatar: InterviewAvatar? = null,
    welcomeVariant: WelcomeVariant? = null,
) {
    val entry = LocalViewModelStoreOwner.current as? NavBackStackEntry ?: return
    val resumed = entry.lifecycle.currentStateAsState().value.isAtLeast(Lifecycle.State.RESUMED)
    val currentSurface by rememberUpdatedState(surface)
    val currentAccount by rememberUpdatedState(account)
    LaunchedEffect(entry.id, step, resumed) {
        if (resumed) OnboardingSteps.page(entry.id, step?.let { OnboardingSteps.Shown(it, { currentSurface() }, { currentAccount?.invoke() }, avatar, welcomeVariant) })
    }
}

/**
 * The getting-in step on screen, as `onboarding_step_viewed` tells it:
 * once as a step becomes the top of the screen. [ScreenViewsEffect]'s
 * listener says which back stack entry is on top ([top]); the page on top
 * says, as it is resumed and as its step changes, which step it shows
 * ([page]). An arrival is told once until another page comes on top or the
 * page shows no step: a re-render, a rotation (entries keep their ids) or a
 * return from the background tells nothing, while another page over it and
 * back, or the page going from one step to another and back, is a new
 * arrival. The scanner and the link prompt opened from Start or Add are no
 * pages: they tell `pair` as they open ([pairOpened]), and the page under
 * them is arrived at again when they close with nothing opened over it
 * ([pairClosed]: cancelled, or an error alert closed). Arrivals are kept
 * only while analytics is on, and forgotten as it goes off; which entry is
 * on top and the step it shows are navigation's, followed either way, but
 * a step shown while analytics was off is never told late.
 */
internal object OnboardingSteps {
    class Shown(
        val step: OnboardingStep,
        val surface: () -> OnboardingSurface,
        val account: () -> AnalyticsAccount?,
        val avatar: InterviewAvatar? = null,
        val welcomeVariant: WelcomeVariant? = null,
    )

    /** The stack's top page, by its entry's id. */
    private var top: String? = null

    /** The step [top] shows, as it last said; null for none. */
    private var shown: Shown? = null

    /** The arrival last told: a page's id, or the pair step's, with its step. Null once another page is on top. */
    private var told: Pair<String, OnboardingStep>? = null

    /** The pair step opened over [top], and how many times one was: each its own arrival. */
    private var pairing = false
    private var pairs = 0

    /** Analytics went off: every arrival is forgotten. */
    @Synchronized
    fun forget() {
        told = null
        pairing = false
    }

    /** [entry] is the stack's top now: its step is told as it says it ([page]). */
    @Synchronized
    fun top(entry: String) {
        if (entry == top) return
        top = entry
        shown = null
        forget()
    }

    /** [entry]'s page, resumed, shows [step] (null: none). */
    @Synchronized
    fun page(entry: String, step: Shown?) {
        if (entry != top) return
        // Followed while off too, as navigation's: a scan cancelled after analytics goes on returns to it.
        shown = step
        if (Analytics.generation() == null) return forget()
        if (step == null) told = null else if (!pairing) arrive(entry, step)
    }

    /** The scanner or the link prompt opened from Start or Add, over the top page; once until it closes, however often it is pressed. */
    @Synchronized
    fun pairOpened(surface: OnboardingSurface) {
        if (Analytics.generation() == null) return forget()
        if (pairing) return
        pairing = true
        pairs++
        arrive("pair-$pairs", Shown(OnboardingStep.Pair, { surface }, { null }))
    }

    /** The scanner or the link prompt closed, and nothing opened over the page under it: that page is arrived at again. */
    @Synchronized
    fun pairClosed() {
        if (!pairing) return
        pairing = false
        if (Analytics.generation() == null) return forget()
        val entry = top ?: return
        shown?.let { arrive(entry, it) }
    }

    private fun arrive(key: String, shown: Shown) {
        if (told == key to shown.step) return
        told = key to shown.step
        Analytics.record(
            AnalyticsEvent.OnboardingStepViewed(shown.step, shown.surface(), avatar = shown.avatar, welcomeVariant = shown.welcomeVariant),
            shown.account(),
        )
    }
}
