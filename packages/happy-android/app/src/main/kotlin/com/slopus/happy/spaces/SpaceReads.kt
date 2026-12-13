package com.slopus.happy.spaces

import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.connection.AgentConnectionException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import java.io.IOException

/** Only idempotent reads use this policy. An authorization refusal must never be retried. */
internal fun Exception.transientSpaceRead(): Boolean = when (this) {
    is AgentApiException -> status == 408 || status == 429 || status in 500..599
    is AgentConnectionException -> reason == AgentConnectionException.Reason.Unavailable
    is IOException -> true
    else -> false
}

internal val spaceReadBackoff = listOf(500L, 1_500L, 4_000L)

/** Visible reads keep trying while STARTED. Cap the delay, so a long outage still recovers automatically. */
internal fun visibleRetryDelay(attempt: Int): Long = spaceReadBackoff.getOrNull(attempt) ?: when (attempt) {
    3 -> 8_000L
    4 -> 16_000L
    else -> 30_000L
}

internal suspend fun <T> visibleSpaceRead(
    onRetry: () -> Unit, pause: suspend (Long) -> Unit = { delay(it) }, read: suspend () -> T,
): T {
    var attempt = 0
    while (true) {
        currentCoroutineContext().ensureActive()
        try {
            val result = read()
            currentCoroutineContext().ensureActive()
            return result
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            currentCoroutineContext().ensureActive()
            if (!e.transientSpaceRead()) throw e
            onRetry()
            pause(visibleRetryDelay(attempt++))
        }
    }
}

internal suspend fun <T> retrySpaceRead(pause: suspend (Long) -> Unit = { delay(it) }, read: suspend () -> T): T {
    var failures = 0
    while (true) {
        currentCoroutineContext().ensureActive()
        try {
            val value = read()
            currentCoroutineContext().ensureActive()
            return value
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            currentCoroutineContext().ensureActive()
            if (!e.transientSpaceRead() || failures == spaceReadBackoff.size) throw e
            pause(spaceReadBackoff[failures++])
        }
    }
}

/** A failed recheck leaves a running document intact only on a transient failure. A preview never follows live. */
internal data class SpaceReadState(val page: SpacePage? = null, val unavailable: Boolean = false, val previewEnded: Boolean = false) {
    fun failed(preview: Boolean, error: Exception): SpaceReadState = when {
        error.transientSpaceRead() && (page != null || previewEnded) -> this
        preview && error is AgentApiException && error.status in setOf(404, 410) -> SpaceReadState(previewEnded = true)
        else -> SpaceReadState(unavailable = true)
    }
}

/** Rewalk the same depth using fresh cursors. Server changes can invalidate earlier cursors and shift rows. */
internal suspend fun spacePages(depth: Int, read: suspend (String?) -> SpacesPage): SpacesPage {
    val items = linkedMapOf<String, Space>()
    val seen = mutableSetOf<String>()
    var cursor: String? = null
    repeat(depth) {
        val page = read(cursor)
        page.spaces.forEach { items[it.id] = it }
        cursor = page.nextPageCursor?.takeIf { seen.add(it) }
        if (cursor == null) return SpacesPage(items.values.toList())
    }
    return SpacesPage(items.values.toList(), cursor)
}
