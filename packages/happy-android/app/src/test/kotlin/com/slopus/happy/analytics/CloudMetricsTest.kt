package com.slopus.happy.analytics

import com.slopus.happy.analytics.AnalyticsEvent.CloudDeliveryChanged.Outcome
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CloudMetricsTest {
    private val seen = mutableListOf<AnalyticsEvent>()
    private var now = 0L
    private var generation: Int? = 1
    private val metrics = CloudMetrics({ now }) {
        val began = generation
        return@CloudMetrics { if (began != null && began == generation) seen += it }
    }

    @Test fun deliveryTransitionsAreBoundedAndMeasuredFromTheOriginalTap() {
        val send = metrics.delivery()
        now = 1_500
        repeat(4) { send.changed(Outcome.Pending) }
        now = 19_000
        repeat(2) { send.changed(Outcome.Failed) }
        now = 123_456
        repeat(2) { send.changed(Outcome.Confirmed) }
        send.changed(Outcome.Pending)
        assertEquals(listOf(
            AnalyticsEvent.CloudDeliveryChanged(Outcome.Pending, DurationBucket.of(1_500)),
            AnalyticsEvent.CloudDeliveryChanged(Outcome.Failed, DurationBucket.of(19_000)),
            AnalyticsEvent.CloudDeliveryChanged(Outcome.Confirmed, DurationBucket.of(123_456)),
        ), seen)
    }

    @Test fun reconnectExcludesInitialConnectionsAndIntentionalDisconnects() {
        metrics.interrupted()
        metrics.verified()
        metrics.interrupted()
        metrics.paused()
        metrics.verified()
        metrics.interrupted()
        now = 10_000
        metrics.interrupted()
        assertTrue(seen.isEmpty())
        metrics.verified()
        metrics.verified()
        assertEquals(listOf(AnalyticsEvent.CloudRecoveryCompleted(DurationBucket.of(10_000))), seen)
    }

    @Test fun retriesAndNewConsentCannotReplayAnOldEpisode() {
        val chat = metrics.chat()
        val failed = chat.attempt()
        val delivery = metrics.delivery()
        metrics.verified()
        metrics.interrupted()
        generation = null
        val hidden = metrics.delivery()
        generation = 2
        metrics.verified()
        failed()
        delivery.changed(Outcome.Confirmed)
        hidden.changed(Outcome.Failed)
        chat.attempt()()
        assertTrue(seen.isEmpty())
        chat.fresh()
        repeat(3) { chat.attempt()(); metrics.home.attempt()() }
        assertEquals(listOf("chat", "home"), seen.map { it.properties["surface"] })
    }
}
