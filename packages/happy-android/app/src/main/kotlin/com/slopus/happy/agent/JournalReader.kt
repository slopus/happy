package com.slopus.happy.agent

import com.slopus.happy.connection.AgentConnectionException
import com.slopus.happy.connection.FreshCloudConnection
import com.slopus.happy.connection.TransportStream
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.selects.select
import kotlinx.coroutines.supervisorScope
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.random.Random

/** One fast retry per outage. A loop of hello followed immediately by EOF must still back off. */
internal class LinkRetry(private val cloud: Boolean, private val random: Random) {
    private var fast = cloud
    private var base = 1_000L
    private var verifiedAt: Long? = null

    fun verified(now: Long) { verifiedAt = now }

    fun next(now: Long): Long {
        val since = verifiedAt
        verifiedAt = null
        if (since != null && (!cloud || now - since >= 1_000)) {
            base = 1_000L
            fast = cloud
        }
        if (fast) {
            fast = false
            return random.nextLong(75, 126)
        }
        val wait = base + (base * (random.nextDouble() - 0.5)).toLong()
        base = (base * 2).coerceAtMost(5_000L)
        return wait
    }
}

/** A single consumer. Until the replacement has a greeting, the original can still win with
 * any bytes, even a delayed comment. Only the winning parser ever reaches the catalog. */
internal class JournalReader(
    private var stream: TransportStream,
    private val open: suspend (String) -> TransportStream,
) {
    private var parser = ServerSentEventParser()

    suspend fun close() = stream.close()

    /** The next bytes' frames. [resume] is asked only once they are late: the cursor a second path may go on from, or null for none. */
    suspend fun read(resume: () -> String?): List<ServerSentEventParser.Frame> {
        val current = stream
        var candidate: TransportStream? = null
        try {
            return supervisorScope {
                val original = async(start = CoroutineStart.UNDISPATCHED) { current.nextBytes() }
                val bytes = withTimeoutOrNull(PROBE_AFTER) { original.await() }
                if (bytes != null) return@supervisorScope parser.append(bytes)
                val cursor = resume() ?: return@supervisorScope parser.append(original.await())

                // Cloud heartbeats are 15 seconds apart. Use the final five seconds of the
                // normal silence deadline to try a second path, never a stream on the stuck socket.
                val replacement = ServerSentEventParser()
                val probe = async(FreshCloudConnection) {
                    try {
                        val fresh = open(cursor).also { candidate = it }
                        var frames = replacement.append(fresh.nextBytes())
                        while (frames.isEmpty()) frames = replacement.append(fresh.nextBytes())
                        val hello = frames.first().takeIf { it.event == AgentEvent.HELLO }?.toAgentEvent()
                        frames.takeIf { hello != null && !AgentHello.of(hello).cursor.isNullOrEmpty() }
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: AgentConnectionException) {
                        if (e.reason != AgentConnectionException.Reason.Unavailable &&
                            e.reason != AgentConnectionException.Reason.InvalidResponse) throw e
                        null
                    } catch (_: AgentApiException) { null }
                    catch (_: java.io.IOException) { null }
                }
                try {
                    withTimeoutOrNull(SILENCE_LIMIT - PROBE_AFTER) {
                        select<List<ServerSentEventParser.Frame>> {
                            original.onAwait { parser.append(it) }
                            probe.onAwait { frames ->
                                if (frames == null) return@onAwait parser.append(original.await())
                                original.cancel()
                                stream = checkNotNull(candidate)
                                parser = replacement
                                frames
                            }
                        }
                    } ?: unavailable()
                } finally {
                    probe.cancel()
                    original.cancel()
                    // The deadline decides which stream responded. Closing the loser may
                    // suspend on IO, but cannot turn a greeting already received into a timeout.
                    if (stream !== current) current.close()
                }
            }
        } finally {
            // The structured scope has joined the probe, including cancellation during handoff.
            candidate?.takeUnless { it === stream }?.close()
        }
    }

    private suspend fun TransportStream.nextBytes(): ByteArray = read() ?: unavailable()
    private fun unavailable(): Nothing = throw AgentConnectionException(AgentConnectionException.Reason.Unavailable)

    companion object {
        const val SILENCE_LIMIT = 25_000L
        private const val PROBE_AFTER = 20_000L
    }
}
