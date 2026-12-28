package com.slopus.happy.analytics

/** What [Analytics.start]'s `flags` is told of PostHog's flags for this install. */
sealed interface FlagsNews {
    /**
     * The flags [on], each with the name of the variant this install has
     * (null for a flag without variants). Not [whole]: PostHog couldn't
     * work every flag out, so one missing here may still be on.
     */
    data class Answer(val on: Map<String, String?>, val whole: Boolean = true) : FlagsNews

    /** PostHog didn't answer: what it last said stands. */
    data object Failed : FlagsNews

    /** Analytics is off, and every flag with it. */
    data object Off : FlagsNews
}
