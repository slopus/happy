package com.slopus.happy.ui.connection

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Both ways to Create (no server, and Your servers' +) pick the waitlist or
 * plain Create from this showing's `GET /v1/me`, waited for briefly: a slow
 * read is plain Create, never a spinner held for the read's own timeout, and
 * never an earlier read's answer.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class CloudWaitlistReadTest {
    @Test
    fun aReadInFlightIsWaitedForAndItsAnswerTaken() = runTest(UnconfinedTestDispatcher()) {
        // An earlier read said false; this one is on its way with true.
        val flag = MutableStateFlow(false)
        val read = Job()
        val picked = async { waitlistWithin(read, flag) }
        advanceTimeBy(WAITLIST_READ_MILLIS - 1)
        assertFalse(picked.isCompleted)
        flag.value = true
        read.complete()
        assertTrue(picked.await())
    }

    @Test
    fun aSlowReadIsPlainCreateOnceTheWaitIsOver() = runTest(UnconfinedTestDispatcher()) {
        // A stale true from an earlier read, and this one stalled.
        val flag = MutableStateFlow(true)
        val read = CompletableDeferred<Unit>()
        val picked = async { waitlistWithin(read, flag) }
        advanceTimeBy(WAITLIST_READ_MILLIS + 1)
        assertTrue(picked.isCompleted)
        assertEquals(false, picked.await())
    }

    @Test
    fun aReadDoneIsTakenAtOnce() = runTest(UnconfinedTestDispatcher()) {
        val done = Job().apply { complete() }
        assertTrue(waitlistWithin(done, MutableStateFlow(true)))
        assertFalse(waitlistWithin(done, MutableStateFlow(false)))
        // Nothing read this showing: the flag as it stands.
        assertFalse(waitlistWithin(null, MutableStateFlow(false)))
    }
}
