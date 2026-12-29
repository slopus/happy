package com.slopus.happy.connection

import androidx.lifecycle.Lifecycle
import androidx.lifecycle.repeatOnLifecycle
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.browser.BrowserLink
import com.slopus.happy.media.MediaError
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.mapLatest
import kotlinx.coroutines.launch
import java.io.IOException

/**
 * How long an artifact's page waits between tries while the connection is
 * the trouble: 1, 2, 4 and 8 s, then every [CAP_MILLIS], for as long as
 * anyone looks. There is no last try. [reset] starts quick again: the page
 * is back on screen, the link is back, or it loaded.
 */
class RetryPace {
    private var failures = 0
    private var overdue = 0

    fun next(): Long = QUICK_MILLIS.getOrElse(failures) { CAP_MILLIS }.also { if (failures < QUICK_MILLIS.size) failures++ }

    /** How long the next try may go without an answer before another takes its place, longer each time: a link so slow that none would come is given the time. */
    fun patience(): Long = PATIENCE_MILLIS.getOrElse(overdue) { PATIENCE_MILLIS.last() }

    /** A try went unanswered for its [patience]. */
    fun ranOut() {
        overdue++
    }

    fun reset() {
        failures = 0
        overdue = 0
    }

    companion object {
        private val QUICK_MILLIS = listOf(1_000L, 2_000L, 4_000L, 8_000L)
        const val CAP_MILLIS = 12_000L
        private val PATIENCE_MILLIS = listOf(30_000L, 60_000L, 120_000L)
    }
}

/** A status that says nothing of what was asked for, only that it can't be had now: the same request may be answered later. */
fun transientStatus(status: Int): Boolean = status == 408 || status == 429 || (status in 500..599 && status != 501 && status != 505)

/**
 * Whether a read that failed so may be answered by asking again: the
 * connection's failures and a server's passing ones. What was refused,
 * deleted or can't be shown is an answer, and so is a sign-in that ended.
 */
fun Throwable.mayPass(): Boolean = when (this) {
    is AgentApiException -> transientStatus(status)
    // An answer that makes no sense is as likely something in between (a proxy's page, one cut short) as the server's own.
    is AgentConnectionException -> reason == AgentConnectionException.Reason.Unavailable || reason == AgentConnectionException.Reason.InvalidResponse
    is MediaError.Status -> transientStatus(status)
    is MediaError -> this is MediaError.InvalidResponse
    is IOException -> true
    else -> false
}

/** Whether the way to the computer came back between [before] and [next]. */
fun linkReturned(before: BrowserLink?, next: BrowserLink?): Boolean =
    next != before && (next == BrowserLink.Online || (before == BrowserLink.NoNetwork && next != BrowserLink.NoNetwork))

/** For a caller that hears of no returning link. */
val NoReturns: StateFlow<Int> = MutableStateFlow(0)

/**
 * [read]'s answer, asked for one at a time at [RetryPace] until there is
 * one, however long it takes: a failure that [mayPass] never comes out,
 * any other does. [returns] changing (the link is back) asks at once and
 * drops what was under way, which waited on the old link. [onWaiting] hears
 * of each failure. The caller cancels it when nobody looks ([whileStarted]).
 */
@OptIn(ExperimentalCoroutinesApi::class)
suspend fun <T> untilAnswered(returns: StateFlow<Int> = NoReturns, onWaiting: () -> Unit = {}, read: suspend () -> T): T =
    returns.mapLatest {
        val pace = RetryPace()
        var answer: Result<T>? = null
        while (answer == null) {
            try {
                answer = Result.success(read())
            } catch (e: Exception) {
                // Cancelled itself, it goes; a cancellation from inside the read (a timeout) is a failure like another.
                currentCoroutineContext().ensureActive()
                if (e !is CancellationException && !e.mayPass()) throw e
                onWaiting()
                delay(pace.next())
            }
        }
        answer
    }.first().getOrThrow()

/** [block]'s result, run only while this is started: stopped (another page, the background, the screen off) it is cancelled, and run anew on return. */
suspend fun <T> Lifecycle.whileStarted(block: suspend () -> T): T = coroutineScope {
    val done = CompletableDeferred<Result<T>>()
    val running = launch {
        repeatOnLifecycle(Lifecycle.State.STARTED) {
            val result = try {
                Result.success(block())
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Result.failure(e)
            }
            done.complete(result)
        }
    }
    done.await().also { running.cancel() }.getOrThrow()
}
