package com.slopus.happy.analytics

import com.slopus.happy.analytics.AnalyticsEvent.CloudDeliveryChanged
import com.slopus.happy.analytics.AnalyticsEvent.CloudDeliveryChanged.Outcome
import com.slopus.happy.analytics.AnalyticsEvent.CloudRecoveryCompleted
import com.slopus.happy.analytics.AnalyticsEvent.CloudSyncFailed

/** One Cloud session. Each operation captures the consent generation and the account it began on.
 * No analytics state is kept on disk or reconstructed from the outbox. */
class CloudMetrics internal constructor(
    private val clock: () -> Long,
    private val begin: () -> (AnalyticsEvent) -> Unit,
) {
    internal inner class Delivery {
        private val start = clock()
        private val record = begin()
        private val seen = mutableSetOf<Outcome>()

        /** Accessed serially on the conversation's lane. */
        fun changed(outcome: Outcome) {
            if (Outcome.Confirmed !in seen && seen.add(outcome)) {
                record(CloudDeliveryChanged(outcome, DurationBucket.of(clock() - start)))
            }
        }
    }

    internal inner class Refresh(private val surface: CloudSyncFailed.Surface) {
        private var stale = false

        /** Capture at request start so opting back in never revives an old failure. */
        fun attempt(): () -> Unit {
            val record = begin()
            return {
                synchronized(this) {
                    if (!stale) {
                        stale = true
                        record(CloudSyncFailed(surface))
                    }
                }
            }
        }

        fun fresh() { synchronized(this) { stale = false } }
    }

    internal val home = Refresh(CloudSyncFailed.Surface.Home)
    internal fun chat() = Refresh(CloudSyncFailed.Surface.Chat)
    internal fun delivery() = Delivery()
    private var connected = false
    private var complete: (() -> Unit)? = null

    internal fun interrupted() = synchronized(this) {
        if (connected) {
            connected = false
            val start = clock()
            val record = begin()
            complete = { record(CloudRecoveryCompleted(DurationBucket.of(clock() - start))) }
        }
    }

    internal fun verified() = synchronized(this) {
        connected = true
        complete?.invoke()
        complete = null
    }

    internal fun paused() = synchronized(this) {
        connected = false
        complete = null
    }
}
