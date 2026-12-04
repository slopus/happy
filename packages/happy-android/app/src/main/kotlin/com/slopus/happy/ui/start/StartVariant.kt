package com.slopus.happy.ui.start

import androidx.annotation.StringRes
import com.slopus.happy.BuildConfig
import com.slopus.happy.R

/**
 * The first screen's Happy Cloud wordings under comparison (Kirill, for
 * review on screenshots). Release builds are always [P]; debug builds take
 * [StartVariants.debug], which the screenshot tests set. Every variant keeps
 * the toggle, Start, "or" and Scan where they are without Happy Cloud's
 * paragraph, and Start one width either way.
 *
 * - [P]: Join the Happy Cloud waitlist, the Waitlist pill, Happy Cloud's
 *   paragraph over the toggle; Start opens the welcome on the ways to sign in.
 * - [A]: Tell me more, the Waitlist pill, no paragraph; Start opens the
 *   welcome on its offer (Join waitlist), Back coming here.
 * - [B]: [A], the welcome's slides leading with what the paragraph says
 *   ([com.slopus.happy.ui.connection.CloudSellingSlides]).
 * - [C]: [B], Explore Happy Cloud and the Beta pill.
 */
enum class StartVariant(
    @StringRes val cloudAction: Int,
    @StringRes val badge: Int,
    /** Happy Cloud's paragraph over the toggle ([CloudNote]). */
    val paragraph: Boolean,
    /** Start opens Happy Cloud's welcome on its offer, not on the ways to sign in. */
    val opensOnOffer: Boolean,
    /** The welcome's slides lead with the paragraph's two points. */
    val sellingSlides: Boolean,
) {
    P(R.string.start_cloud_action, R.string.start_toggle_waitlist, paragraph = true, opensOnOffer = false, sellingSlides = false),
    A(R.string.start_variant_tell_me_more, R.string.start_toggle_waitlist, paragraph = false, opensOnOffer = true, sellingSlides = false),
    B(R.string.start_variant_tell_me_more, R.string.start_toggle_waitlist, paragraph = false, opensOnOffer = true, sellingSlides = true),
    C(R.string.start_variant_explore, R.string.start_variant_beta, paragraph = false, opensOnOffer = true, sellingSlides = true),
}

object StartVariants {
    /** Debug builds only: the wording shown. Set it before the screen is composed. */
    @Volatile var debug: StartVariant = StartVariant.P

    val current: StartVariant get() = if (BuildConfig.DEBUG) debug else StartVariant.P
}
