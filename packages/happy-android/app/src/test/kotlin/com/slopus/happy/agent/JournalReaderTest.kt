package com.slopus.happy.agent

import com.slopus.happy.connection.AgentConnectionException
import com.slopus.happy.connection.ByteSource
import com.slopus.happy.connection.FreshCloudConnection
import com.slopus.happy.connection.TransportStream
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runTest
import org.junit.Assert.*
import org.junit.Test
import kotlin.random.Random

@OptIn(ExperimentalCoroutinesApi::class)
class JournalReaderTest {
    private class Wire : ByteSource {
        private val data = Channel<ByteArray>(Channel.UNLIMITED)
        var closed = false
        init { put("HTTP/1.1 200 OK\r\n\r\n") }
        fun put(text: String) { data.trySend(text.encodeToByteArray()).getOrThrow() }
        override suspend fun read() = data.receive()
        override fun close() { closed = true; data.close() }
    }

    @Test fun oneFastRetryPerCloudOutageEvenIfEveryAttemptGreetsThenCloses() {
        val policy = LinkRetry(true, Random(1))
        assertTrue(policy.next(0) in 75L..125L)
        policy.verified(100)
        assertTrue(policy.next(101) in 500L..1500L)
        assertTrue(policy.next(102) in 1000L..3000L)
        policy.verified(200)
        assertTrue(policy.next(1_200) in 75L..125L)
        val local = LinkRetry(false, Random(1))
        assertTrue(local.next(0) in 500L..1500L)
        local.verified(1)
        assertTrue(local.next(2) in 500L..1500L)
    }

    @Test fun healthyBytesResetTheProbeAndPartialFramesStayOnTheirOwnStream() = runTest {
        val old = Wire()
        val new = Wire()
        val reader = JournalReader(TransportStream.open(old)) { cursor ->
            assertEquals("last", cursor)
            assertSame(FreshCloudConnection, currentCoroutineContext()[FreshCloudConnection.Key])
            new.put(": warming\n\nevent: he")
            new.put("llo\ndata: {\"cursor\":\"last\",\"resumed\":true}\n\nevent: task.updated\ndata: {}\n\nevent: nex")
            TransportStream.open(new)
        }
        val heartbeat = async { reader.read { "last" } }
        advanceTimeBy(15_000)
        old.put(": beat\n\nevent: stale")
        assertTrue(heartbeat.await().isEmpty())
        val frames = reader.read { "last" }
        assertEquals(35_000L, currentTime)
        assertEquals(listOf("hello", "task.updated"), frames.map { it.event })
        assertTrue(old.closed)
        assertFalse(new.closed)
        new.put("t\ndata: {}\n\n")
        assertEquals("next", reader.read { "last" }.single().event)
        reader.close()
        assertTrue(new.closed)
    }

    @Test fun aLateHeartbeatKeepsTheOriginalAndClosesTheUnverifiedReader() = runTest {
        val old = Wire()
        val new = Wire()
        val reader = JournalReader(TransportStream.open(old)) {
            new.put(": no greeting yet\n\n")
            TransportStream.open(new)
        }
        val next = async { reader.read { "last" } }
        advanceTimeBy(22_500)
        old.put(": late\n\n")
        assertTrue(next.await().isEmpty())
        assertTrue(new.closed)
        assertFalse(old.closed)
        old.put("event: replay\ndata: {}\n\n")
        assertEquals("replay", reader.read { "last" }.single().event)
        reader.close()
    }

    @Test fun aFailedProbeDoesNotKillTheLiveReaderOrExtendTheHardDeadline() = runTest {
        val old = Wire()
        val reader = JournalReader(TransportStream.open(old)) { throw AgentApiException(503, null, null) }
        val result = runCatching { reader.read { "last" } }
        assertEquals(25_000L, currentTime)
        assertEquals(AgentConnectionException.Reason.Unavailable, (result.exceptionOrNull() as AgentConnectionException).reason)
        reader.close()
    }

    @Test fun gapIsPassedToTheNormalSnapshotGate() = runTest {
        val old = Wire()
        val fresh = Wire()
        val reader = JournalReader(TransportStream.open(old)) {
            fresh.put("event: hello\ndata: {\"cursor\":\"new\",\"gap\":true,\"resumed\":false}\n\n")
            TransportStream.open(fresh)
        }
        val hello = AgentHello.of(reader.read { "last" }.single().toAgentEvent()!!)
        assertTrue(hello.gap)
        assertFalse(hello.resumed)
        assertTrue(old.closed)
        reader.close()
    }

    /** Whether there is a cursor to go on from is asked when the stream is late, not when it was fine. */
    @Test fun withoutACursorOnceItIsLateTheOriginalIsKept() = runTest {
        val old = Wire()
        val reader = JournalReader(TransportStream.open(old)) { error("no second path") }
        val asked = mutableListOf<Long>()
        val next = async { reader.read { asked += currentTime; null } }
        advanceTimeBy(40_000)
        old.put("event: late\ndata: {}\n\n")
        assertEquals("late", next.await().single().event)
        assertEquals(listOf(20_000L), asked)
        reader.close()
    }

    @Test fun cancellationRetiresBothReaders() = runTest {
        val old = Wire()
        val fresh = Wire()
        val reader = JournalReader(TransportStream.open(old)) { TransportStream.open(fresh) }
        val job = async { try { reader.read { "last" } } finally { reader.close() } }
        advanceTimeBy(20_001)
        job.cancelAndJoin()
        assertTrue(fresh.closed)
        assertTrue(old.closed)
    }
}
