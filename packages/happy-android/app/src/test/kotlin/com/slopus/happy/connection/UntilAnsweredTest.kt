package com.slopus.happy.connection

import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.artifacts.ArtifactGoneException
import com.slopus.happy.artifacts.ArtifactUnreadableException
import com.slopus.happy.browser.BrowserLink
import com.slopus.happy.media.MediaError
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

/** How an artifact's reads wait their connection out: the pace, what is an answer, the link's return, and only while someone looks. */
@OptIn(ExperimentalCoroutinesApi::class)
class UntilAnsweredTest {
    @Test fun thePaceIsQuickThenSteadyAndNeverEnds() {
        val pace = RetryPace()
        assertEquals(listOf(1_000L, 2_000L, 4_000L, 8_000L, 12_000L, 12_000L), List(6) { pace.next() })
        repeat(10_000) { assertEquals(RetryPace.CAP_MILLIS, pace.next()) }
        pace.reset()
        assertEquals(1_000L, pace.next())
    }

    @Test fun onlyTheConnectionsFailuresMayPass() {
        val pass = listOf(408, 429, 500, 502, 503, 504).map { AgentApiException(it, null, null) } + listOf(
            AgentConnectionException(AgentConnectionException.Reason.Unavailable), AgentConnectionException(AgentConnectionException.Reason.InvalidResponse),
            IOException(), MediaError.Status(503), MediaError.InvalidResponse(),
        )
        pass.forEach { assertTrue("$it", it.mayPass()) }
        val stand = listOf(400, 401, 403, 404, 409, 410, 501).map { AgentApiException(it, null, null) } + listOf(
            AgentConnectionException(AgentConnectionException.Reason.Revoked), AgentConnectionException(AgentConnectionException.Reason.SignInRequired),
            AgentConnectionException(AgentConnectionException.Reason.ServerWaitlisted), ArtifactGoneException(), ArtifactUnreadableException(), MediaError.Status(404), MediaError.Stopped(),
        )
        stand.forEach { assertFalse("$it", it.mayPass()) }
    }

    @Test fun theLinkReturnsFromNoNetworkOrOnceOnline() {
        assertTrue(linkReturned(null, BrowserLink.Online))
        assertTrue(linkReturned(BrowserLink.NoNetwork, null))
        assertTrue(linkReturned(BrowserLink.NoNetwork, BrowserLink.Online))
        assertFalse(linkReturned(BrowserLink.Online, BrowserLink.Online))
        assertFalse(linkReturned(BrowserLink.Online, null))
        assertFalse(linkReturned(null, BrowserLink.NoNetwork))
    }

    @Test fun itAsksUntilAnsweredHoweverLongThatTakes() = runTest {
        var asks = 0
        var waits = 0
        val answer = untilAnswered(onWaiting = { waits++ }) { if (++asks <= 500) throw IOException() else "here" }
        assertEquals("here", answer)
        assertEquals(500, waits)
        assertEquals(15_000L + 496 * RetryPace.CAP_MILLIS, currentTime)
    }

    @Test fun anAnswerIsNotAskedForAgain() = runTest {
        var asks = 0
        val failure = runCatching { untilAnswered<Unit> { asks++; throw ArtifactGoneException() } }.exceptionOrNull()
        assertTrue("$failure", failure is ArtifactGoneException)
        assertEquals(1, asks)
    }

    @Test fun aTimeoutInsideTheReadIsAFailureLikeAnother() = runTest {
        var asks = 0
        assertEquals("here", untilAnswered { if (++asks == 1) withTimeout(10) { awaitCancellation() } else "here" })
    }

    @Test fun theLinksReturnAsksAtOnceInPlaceOfWhatWaited() = runTest {
        val returns = MutableStateFlow(0)
        var asks = 0
        var under = 0
        var most = 0
        var hangs = false
        val answer = async {
            untilAnswered(returns) {
                asks++
                most = maxOf(most, ++under)
                try {
                    if (hangs) awaitCancellation()
                    if (asks < 20) throw IOException() else "here"
                } finally {
                    under--
                }
            }
        }
        advanceTimeBy(100_000)
        val before = asks
        // Between tries: at once, and quick again.
        returns.value++
        runCurrent()
        assertEquals(before + 1, asks)
        advanceTimeBy(1_001)
        assertEquals(before + 2, asks)
        // Under way on a link that is gone: dropped for a new one, never two together.
        hangs = true
        advanceTimeBy(12_000)
        val hung = asks
        advanceTimeBy(60_000)
        assertEquals(hung, asks)
        hangs = false
        returns.value++
        runCurrent()
        assertEquals(hung + 1, asks)
        assertEquals("here", answer.await())
        assertEquals(1, most)
    }

    @Test fun nothingIsAskedWhileStopped() = runTest {
        Dispatchers.setMain(StandardTestDispatcher(testScheduler))
        try {
            val owner = object : LifecycleOwner {
                val registry = LifecycleRegistry.createUnsafe(this)
                override val lifecycle: Lifecycle get() = registry
            }
            owner.registry.currentState = Lifecycle.State.RESUMED
            var asks = 0
            var there = false
            val reading = launch { owner.lifecycle.whileStarted { untilAnswered { asks++; if (!there) throw IOException() } } }
            advanceTimeBy(60_000)
            val before = asks
            assertTrue(before > 4)
            owner.registry.currentState = Lifecycle.State.CREATED
            advanceTimeBy(3_600_000)
            assertEquals(before, asks)
            // Back: at once.
            there = true
            owner.registry.currentState = Lifecycle.State.STARTED
            runCurrent()
            assertEquals(before + 1, asks)
            assertTrue(reading.isCompleted)
        } finally {
            Dispatchers.resetMain()
        }
    }
}
